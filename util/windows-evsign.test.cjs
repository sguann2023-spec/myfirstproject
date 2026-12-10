const { test, mock } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const childProcess = require('node:child_process')
const fs = require('node:fs/promises')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { isOwnExecutable } = require('./windows-signing-policy.cjs')

test('defers resources, serializes signing, and propagates verification failures', async () => {
  const saved = { ...process.env }
  const calls = []
  let active = 0
  let peak = 0
  let exitCode = 0
  mock.method(childProcess, 'spawn', (command, args, options) => {
    calls.push({ command, args, options })
    active++
    peak = Math.max(peak, active)
    const child = new EventEmitter()
    child.kill = () => {}
    setImmediate(() => {
      active--
      child.emit('close', exitCode)
    })
    return child
  })
  delete require.cache[require.resolve('./windows-evsign.cjs')]
  const sign = require('./windows-evsign.cjs')
  try {
    delete process.env.EVSIGN_LICENSE
    delete process.env.EVSIGN_CLIENT_PATH
    await sign({ path: 'build/win-unpacked/resources/ffmpeg.exe' })
    assert.equal(calls.length, 0)
    await assert.rejects(sign({ path: 'build/win-unpacked/VectCut.exe' }), /Missing EVSIGN/)
    process.env.EVSIGN_LICENSE = 'test-license'
    process.env.EVSIGN_CLIENT_PATH = 'test-client.exe'
    await Promise.all([
      sign({ path: 'build/win-unpacked/VectCut.exe' }),
      sign({ path: 'build/VectCut-Setup-1.7.48-x64.exe' })
    ])
    assert.equal(peak, 1)
    assert.equal(calls[0].command, 'powershell.exe')
    assert.equal(calls[0].options.env.EVSIGN_FILE_PATH, path.resolve('build/win-unpacked/VectCut.exe'))
    assert.equal(calls[0].options.env.EVSIGN_REQUIRE_TIMESTAMP, '1')
    assert.ok(!calls[0].args.includes('test-license'))

    await sign({ path: 'build/win-unpacked/resources/app.asar.unpacked/node_modules/sdk/binding.node' })
    await sign({ path: 'build/win-unpacked/resources/git/bin/git.exe', resourcesReady: true })
    await sign({ path: 'build/win-unpacked/libEGL.dll' })
    await sign.signResources('build/win-unpacked/resources')
    assert.equal(calls.length, 2, 'unapproved third-party files must never call EVSign')
    exitCode = 1
    await assert.rejects(sign({ path: 'build/VectCut-Setup-1.7.48-x64.exe' }), /verification failed/)
  } finally {
    mock.restoreAll()
    for (const key of ['EVSIGN_LICENSE', 'EVSIGN_CLIENT_PATH']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    delete require.cache[require.resolve('./windows-evsign.cjs')]
  }
})

test('own executable policy includes both brands and NSIS uninstallers, not vendor lookalikes', () => {
  for (const file of [
    'build/win-unpacked/VectCut.exe',
    'build\\win-unpacked\\BingoCut.exe',
    'build/VectCut-Setup-1.7.48-x64.exe',
    'build/BingoCut-Setup-1.7.48-x64.__uninstaller.exe'
  ]) assert.equal(isOwnExecutable(file), true, file)
  for (const file of [
    'build/win-unpacked/resources/tools/VectCut.exe',
    'build/win-unpacked/node_modules/vendor/BingoCut.exe',
    'build/win-unpacked/vendor/VectCut.exe',
    'build/win-unpacked/VectCut-Setup-vendor.exe',
    'build/win-unpacked/libEGL.dll',
    'build/win-unpacked/ffprobe.exe'
  ]) assert.equal(isOwnExecutable(file), false, file)
})

test('approved resources require matching SHA256 and cannot escape resources', async () => {
  const policy = require('./windows-signing-policy.cjs')
  const original = policy.approvedResourceSha256
  const saved = { ...process.env }
  const bytes = Buffer.from('pinned fixture')
  const digest = createHash('sha256').update(bytes).digest('hex')
  const approvals = { 'tools/ffprobe.exe': digest }
  const calls = []
  policy.approvedResourceSha256 = approvals
  mock.method(fs, 'readFile', async () => bytes)
  mock.method(childProcess, 'spawn', (command, args, options) => {
    calls.push(options.env)
    const child = new EventEmitter()
    child.kill = () => {}
    setImmediate(() => child.emit('close', 0))
    return child
  })
  delete require.cache[require.resolve('./windows-evsign.cjs')]
  const sign = require('./windows-evsign.cjs')
  process.env.EVSIGN_LICENSE = 'test-license'
  process.env.EVSIGN_CLIENT_PATH = 'test-client.exe'
  try {
    await sign.signResources('build/win-unpacked/resources')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].EVSIGN_REQUIRE_TIMESTAMP, '0')
    mock.method(fs, 'readFile', async () => Buffer.from('tampered'))
    await assert.rejects(sign.signResources('build/win-unpacked/resources'), /hash mismatch/)
    delete approvals['tools/ffprobe.exe']
    approvals['../VectCut.exe'] = digest
    await assert.rejects(sign.signResources('build/win-unpacked/resources'), /Invalid approved resource/)
    assert.equal(calls.length, 1, 'invalid entries must not reach the signing client')
  } finally {
    policy.approvedResourceSha256 = original
    mock.restoreAll()
    for (const key of ['EVSIGN_LICENSE', 'EVSIGN_CLIENT_PATH']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    delete require.cache[require.resolve('./windows-evsign.cjs')]
  }
})

test('Windows packaging excludes optional SDK voice binaries', () => {
  const config = require('../electron-builder.config.cjs')
  assert.ok(config.win.files.includes('!**/node_modules/@anthropic-ai/claude-agent-sdk/vendor/audio-capture/**/*'))
})
