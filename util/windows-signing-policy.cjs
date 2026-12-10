const path = require('node:path')

// Only add third-party files after reviewing their provenance and EVSign approval.
// Keys are paths relative to win-unpacked/resources; values are pinned SHA-256s.
const approvedResourceSha256 = Object.freeze({})

function isOwnExecutable(file) {
  const normalized = String(file).replace(/\\/g, '/')
  if (/(^|\/)(resources|node_modules|app\.asar\.unpacked)(\/|$)/i.test(normalized)) return false
  const name = path.posix.basename(normalized)
  const directory = path.posix.dirname(normalized)
  return (/(^|\/)win-unpacked$/i.test(directory) && /^(VectCut|BingoCut)\.exe$/i.test(name)) ||
    (/(^|\/)build$/i.test(directory) && /^(VectCut|BingoCut)-Setup-[^/]+\.exe$/i.test(name))
}

module.exports = { approvedResourceSha256, isOwnExecutable }
