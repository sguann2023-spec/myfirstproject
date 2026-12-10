const fs = require('node:fs')
const path = require('node:path')
const { DOWNLOADS, sha256, binaryNameFor, prepareTarget } = require('./prepare-douyin-open-cli')
const { archesFor } = require('./ffprobe-builder-hooks')

function platformOf(c) {
  return c.electronPlatformName === 'mas' ? 'darwin' : c.electronPlatformName || c.packager.platform.nodeName
}

function verify(binary, platform, arch, checkHash = true) {
  const config = DOWNLOADS[platform]?.[arch]
  if (!config || !fs.existsSync(binary)) throw new Error(`Missing bundled douyin-open-cli: ${platform}/${arch} ${binary}`)
  if (checkHash && sha256(binary) !== config.binarySha256) throw new Error(`douyin-open-cli SHA256 mismatch: ${binary}`)
}

async function beforePack(c) {
  const platform = platformOf(c)
  if (!DOWNLOADS[platform]) return
  for (const arch of archesFor(c)) {
    // Idempotent: downloads and verifies only when the staged binary is missing or stale.
    await prepareTarget(platform, arch, DOWNLOADS[platform][arch])
    verify(path.join(c.packager.projectDir, 'resources', 'douyin-open-cli', platform, arch, binaryNameFor(platform)), platform, arch)
  }
}

async function afterPack(c) {
  const platform = platformOf(c)
  if (!DOWNLOADS[platform]) return
  const base = platform === 'darwin'
    ? path.join(c.appOutDir, `${c.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'resources', 'douyin-open-cli', platform)
    : path.join(c.appOutDir, 'resources', 'resources', 'douyin-open-cli', platform)
  for (const arch of archesFor(c)) {
    // codesign may change binary bytes in universal merges; source hashes were
    // already enforced in beforePack.
    verify(path.join(base, arch, binaryNameFor(platform)), platform, arch, c.arch !== 4 && c.arch !== 'universal')
  }
}

module.exports = { beforePack, afterPack, verify }