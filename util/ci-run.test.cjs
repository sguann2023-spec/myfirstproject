const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isNoise, redact } = require('./ci-run.cjs')

test('filters only known repetitive lines and keeps warnings and validation', () => {
  for (const line of [
    '../../out/renderer/assets/index.js    46.84 kB',
    'Progress: resolved 40, reused 20, downloaded 20, added 40, done',
    '+ @scope/package 1.2.3',
    '  \u2022 signing with signtool.exe  path=build/test.exe',
    '[evsign-detail] Preserving valid signature: test.exe'
  ]) assert.equal(isNoise(line), true, line)
  for (const line of [
    'Warning: large chunks', 'ERR_PNPM_INSTALL_FAILED', 'Verified: VectCut.exe',
    'EVSign signing: VectCut.exe', 'Signature verification failed',
    '[evsign-error] Target: BingoCut.exe; client exit code: 1; Authenticode status: NotSigned',
    '[evsign-error] First signature requires approval',
    '[vite:reporter] dynamic import will not move module into another chunk'
  ]) assert.equal(isNoise(line), false, line)
  assert.equal(redact('license=123456 token=abcdef', { EVSIGN_LICENSE: '123456', GH_TOKEN: 'abcdef' }), 'license=*** token=***')
  const password = 'quote"slash\\newline\nsecret-line'
  const env = { FEEDBACK_SMTP_PASS: password, FEEDBACK_SMTP_USER: 'mail-user', APPLE_ID: 'private@example.com' }
  for (const value of [
    JSON.stringify(password).slice(1, -1), encodeURIComponent(password),
    Buffer.from(password).toString('base64'), 'secret-line', env.APPLE_ID,
    Buffer.from(`${env.FEEDBACK_SMTP_USER}:${password}`).toString('base64')
  ]) assert.equal(redact(value, env), '***')
})

test('stores detailed logs, keeps stderr, and propagates failure with full replay', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-run-'))
  const runner = path.join(__dirname, 'ci-run.cjs')
  try {
    const script = "console.log('+ example 1.2.3'); console.error('Warning: retained'); process.exit(Number(process.env.TEST_EXIT))"
    const success = spawnSync(process.execPath, [runner, 'success', process.execPath, '-e', script], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, TEST_EXIT: '0' }
    })
    assert.equal(success.status, 0)
    assert.ok(!success.stdout.includes('+ example 1.2.3'))
    assert.match(success.stderr, /Warning: retained/)
    assert.match(fs.readFileSync(path.join(directory, '.ci-logs/success.log'), 'utf8'), /\+ example 1.2.3/)
    const failure = spawnSync(process.execPath, [runner, 'failure', process.execPath, '-e', script], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, TEST_EXIT: '7' }
    })
    assert.equal(failure.status, 7)
    assert.match(failure.stdout, /\+ example 1.2.3/)
    assert.match(failure.stderr, /failed \(exit 7\)/)
    const sensitive = spawnSync(process.execPath, [runner, 'redacted', process.execPath, '-e', "console.log(JSON.stringify(process.env.FEEDBACK_SMTP_PASS)); console.error(process.env.APPLE_ID)"], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, FEEDBACK_SMTP_PASS: 'quote"secret', APPLE_ID: 'private@example.com' }
    })
    assert.equal(sensitive.status, 0)
    const log = fs.readFileSync(path.join(directory, '.ci-logs/redacted.log'), 'utf8')
    assert.ok(!log.includes('secret') && !log.includes('private@example.com'))
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
