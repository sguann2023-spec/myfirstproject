const { spawn } = require('node:child_process')
const path = require('node:path')
const { approvedResourceSha256, isOwnExecutable } = require('./windows-signing-policy.cjs')

// electron-builder signs files concurrently; serialize access to the cloud CLI.
let pending = Promise.resolve()
module.exports = function sign(configuration) {
  // Third-party binaries are inventoried by the release verifier, not silently
  // re-signed with our identity. Only hash-pinned approved resources opt in.
  if (!isOwnExecutable(configuration.path) && !configuration.approvedResource) {
    return Promise.resolve()
  }
  // Resource hooks verify pinned upstream hashes in afterPack. Defer signing
  // resources until those checks and hook-staged files are complete.
  if (!configuration.resourcesReady && /[\\/]resources[\\/]/i.test(configuration.path)) {
    return Promise.resolve()
  }
  const task = pending.then(() => new Promise((resolve, reject) => {
    if (!process.env.EVSIGN_LICENSE || !process.env.EVSIGN_CLIENT_PATH) {
      reject(new Error('Missing EVSIGN_LICENSE or EVSIGN_CLIENT_PATH'))
      return
    }
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'windows-evsign.ps1')
    ], {
      stdio: 'inherit',
      env: {
        ...process.env,
        EVSIGN_FILE_PATH: path.resolve(configuration.path),
        EVSIGN_REQUIRE_TIMESTAMP: isOwnExecutable(configuration.path) ? '1' : '0'
      }
    })
    const timeout = setTimeout(() => child.kill(), 5 * 60 * 1000)
    child.on('error', error => {
      clearTimeout(timeout)
      reject(error)
    })
    child.on('close', code => {
      clearTimeout(timeout)
      if (code === 0) resolve()
      else reject(new Error(`EVSign verification failed for ${configuration.path} (exit ${code})`))
    })
  }))
  pending = task.catch(() => {})
  return task
}

module.exports.signResources = async function signResources(directory) {
  const { readFile } = require('node:fs/promises')
  const { createHash } = require('node:crypto')
  const root = path.resolve(directory)
  for (const [relative, expected] of Object.entries(approvedResourceSha256)) {
    const target = path.resolve(root, relative)
    if (!target.startsWith(root + path.sep) || !/^[a-f0-9]{64}$/i.test(expected)) {
      throw new Error(`Invalid approved resource entry: ${relative}`)
    }
    const actual = createHash('sha256').update(await readFile(target)).digest('hex')
    if (actual !== expected.toLowerCase()) throw new Error(`Approved resource hash mismatch: ${relative}`)
    await module.exports({ path: target, resourcesReady: true, approvedResource: true })
  }
}
