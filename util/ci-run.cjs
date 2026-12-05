const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { stripVTControlCharacters } = require('node:util')

function isNoise(line) {
  return /^\s*(?:\.\.\/)*out\/(?:main|preload|renderer)\/.*\s[\d,.]+\s+kB(?:\s|$)/.test(line) ||
    /^Progress: resolved \d+, reused \d+, downloaded \d+, added \d+/.test(line) ||
    /^\+ (?:@[^\s/]+\/)?[^\s]+ \d[^\s]*(?: \([^\r\n]*\))?$/.test(line) ||
    /^\s*\u2022 signing with signtool\.exe\s+path=/.test(line) ||
    /^\[evsign-detail\]/.test(line)
}

function redact(line, env = process.env) {
  const secrets = []
  for (const [key, value] of Object.entries(env)) {
    if (value && /TOKEN|PASSWORD|PASS|SECRET|LICENSE|ACCESS_KEY|^APPLE_(ID|TEAM_ID)$|^FEEDBACK_(SMTP_(HOST|PORT|USER)|TO_EMAIL)$/i.test(key)) {
      secrets.push(value, ...value.split(/\r?\n/).filter(Boolean))
    }
  }
  if (env.FEEDBACK_SMTP_USER && env.FEEDBACK_SMTP_PASS) {
    secrets.push(`${env.FEEDBACK_SMTP_USER}:${env.FEEDBACK_SMTP_PASS}`)
  }
  const variants = new Set()
  for (const value of secrets) {
    variants.add(value)
    variants.add(JSON.stringify(value).slice(1, -1))
    variants.add(encodeURIComponent(value))
    variants.add(Buffer.from(value).toString('base64'))
  }
  for (const value of [...variants].filter(Boolean).sort((a, b) => b.length - a.length)) {
    line = line.split(value).join('***')
  }
  return line
}

function run(label, command, args) {
  if (!label || !/^[a-zA-Z0-9_-]+$/.test(label) || !command) {
    console.error('Usage: node util/ci-run.cjs <label> <command> [args...]')
    process.exitCode = 1
    return
  }
  fs.mkdirSync('.ci-logs', { recursive: true })
  const logfile = path.resolve('.ci-logs', `${label}.log`)
  fs.writeFileSync(logfile, '')
  let hidden = 0
  let finished = false
  const start = Date.now()
  console.log(`[ci] ${label}: started; detailed log: .ci-logs/${label}.log`)
  const heartbeat = setInterval(() => {
    console.log(`[ci] ${label}: running (${Math.round((Date.now() - start) / 1000)}s)`)
  }, 60_000)
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    // Windows cannot execute pnpm.cmd directly without cmd.exe.
    shell: process.platform === 'win32' && /^(pnpm|pnpm\.cmd)$/.test(command)
  })
  for (const [stream, output, filter] of [[child.stdout, process.stdout, true], [child.stderr, process.stderr, false]]) {
    createInterface({ input: stream, crlfDelay: Infinity }).on('line', raw => {
      const line = redact(stripVTControlCharacters(raw))
      fs.appendFileSync(logfile, `${line}\n`)
      if (filter && isNoise(line)) hidden++
      else output.write(`${line}\n`)
    })
  }
  function finish(code) {
    if (finished) return
    finished = true
    clearInterval(heartbeat)
    if (code !== 0) {
      console.error(`[ci] ${label}: failed (exit ${code}); full diagnostic log follows`)
      if (process.env.GITHUB_ACTIONS === 'true') console.log(`::group::${label} full log`)
      process.stdout.write(fs.readFileSync(logfile, 'utf8'))
      if (process.env.GITHUB_ACTIONS === 'true') console.log('::endgroup::')
    }
    console.log(`[ci] ${label}: exit ${code}, ${Math.round((Date.now() - start) / 1000)}s; ${hidden} repetitive lines saved to log`)
    process.exitCode = code
  }
  child.on('error', error => {
    console.error(`[ci] ${label}: ${redact(error.message)}`)
    finish(1)
  })
  child.on('close', code => finish(code ?? 1))
}

module.exports = { isNoise, redact }
if (require.main === module) run(...process.argv.slice(2, 4), process.argv.slice(4))
