const fs = require('node:fs')
const path = require('node:path')
const { binaryName, targetDir, verifyDirectory } = require('./prepare-portable-ffprobe')

function platformOf(context) {
  const platform = context.electronPlatformName || context.packager.platform.nodeName
  if (platform === 'mas') return 'darwin'
  return platform
}
function archesFor(context) {
  const platform = platformOf(context)
  // Each Mac app carries only the slice matching its own architecture.
  if (platform === 'darwin') {
    if ([1, 'x64'].includes(context.arch)) return ['x64']
    if ([3, 'arm64'].includes(context.arch)) return ['arm64']
    throw new Error('Unsupported macOS ffprobe architecture')
  }
  if (platform === 'win32') {
    if (![1, 'x64'].includes(context.arch)) throw new Error('Only win32/x64 ffprobe is supported')
    return ['x64']
  }
  throw new Error(`Unsupported ffprobe package platform: ${platform}`)
}
function sourceRoot(context) { return context.packager.projectDir }
function packagedDir(context, arch) {
  const platform = platformOf(context)
  if (platform === 'darwin') {
    return path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Frameworks', 'ffprobe', 'darwin', arch)
  }
  return path.join(context.appOutDir, 'resources', 'ffprobe', 'win32', arch)
}
function packagedSidecarDir(context, arch) {
  if (platformOf(context) === 'darwin') {
    return path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'ffprobe', 'darwin', arch)
  }
  return packagedDir(context, arch)
}
async function beforePack(context) {
  const platform = platformOf(context)
  for (const arch of archesFor(context)) {
    verifyDirectory(targetDir(sourceRoot(context), platform, arch), platform, arch)
    // Mac verification requires exact source/flags provenance and LGPL config.
  }
}
async function afterPack(context) {
  await beforePack(context)
  const platform = platformOf(context)
  for (const arch of archesFor(context)) {
    const source = targetDir(sourceRoot(context), platform, arch)
    const destination = packagedDir(context, arch)
    const sidecarDir = packagedSidecarDir(context, arch)
    if (fs.existsSync(destination)) verifyDirectory(destination, platform, arch, sidecarDir)
    fs.mkdirSync(destination, { recursive: true })
    fs.mkdirSync(sidecarDir, { recursive: true })
    fs.copyFileSync(path.join(source, binaryName(platform)), path.join(destination, binaryName(platform)))
    // Frameworks is a nested-code location: keep ordinary text in Resources.
    const files = ['ffprobe.LICENSE', 'ffprobe.README']
    if (platform === 'darwin') files.push('ffprobe.build.json', 'ffprobe.config.h')
    for (const name of files) {
      fs.copyFileSync(path.join(source, name), path.join(sidecarDir, name))
    }
    if (platform === 'darwin') fs.chmodSync(path.join(destination, 'ffprobe'), 0o755)
    verifyDirectory(destination, platform, arch, sidecarDir)
  }
}
module.exports = { beforePack, afterPack, packagedDir, packagedSidecarDir, archesFor }
