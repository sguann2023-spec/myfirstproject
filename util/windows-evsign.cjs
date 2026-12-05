const { spawn } = require('node:child_process')
const path = require('node:path')

// electron-builder signs files concurrently; serialize access to the cloud CLI.
let pending = Promise.resolve()
module.exports = function sign(configuration) {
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
      env: { ...process.env, EVSIGN_FILE_PATH: path.resolve(configuration.path) }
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
  const { readdir } = require('node:fs/promises')
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) await module.exports.signResources(target)
    else if (entry.isFile() && /\.(exe|dll|node)$/i.test(entry.name)) {
      await module.exports({ path: target, resourcesReady: true })
    }
  }
}
