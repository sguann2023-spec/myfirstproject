const fs = require('node:fs')
const path = require('node:path')

function auditAppAsar(context) {
  const resources = ['darwin', 'mas'].includes(context.electronPlatformName)
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  const archive = path.join(resources, 'app.asar')
  const fd = fs.openSync(archive, 'r')
  let header
  try {
    const prefix = Buffer.alloc(16)
    if (fs.readSync(fd, prefix, 0, 16, 0) !== 16) throw new Error('Truncated ASAR header')
    const length = prefix.readUInt32LE(12)
    if (!length || length > 64 * 1024 * 1024) throw new Error('Invalid ASAR header length')
    const bytes = Buffer.alloc(length)
    if (fs.readSync(fd, bytes, 0, length, 16) !== length) throw new Error('Truncated ASAR metadata')
    header = JSON.parse(bytes.toString('utf8'))
  } finally {
    fs.closeSync(fd)
  }
  const forbidden = ['resources', 'src', 'pi-main', 'browser-use-main', 'build-resources', '.context', '.ci-logs']
  const found = forbidden.filter(name => Object.hasOwn(header.files, name))
  if (found.length) throw new Error(`Packaging whitelist failed: app.asar contains repository/resource directories: ${found.join(', ')}`)
  const mib = (fs.statSync(archive).size / 1024 / 1024).toFixed(1)
  console.log(`[packaging-audit] ${context.electronPlatformName}: app.asar ${mib} MiB; repository/resource exclusion verified`)
}

module.exports = { auditAppAsar }
