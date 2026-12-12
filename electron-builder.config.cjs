const pkg = require('./package.json')
const { getChannelBrandConfig, getChannelBrandKey } = require('./channel-branding/index.cjs')

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

const buildConfig = clone(pkg.build || {})
const channelBrand = getChannelBrandConfig(getChannelBrandKey())

buildConfig.productName = channelBrand.productName
if (channelBrand.build.icon) {
  buildConfig.icon = channelBrand.build.icon
}
if (channelBrand.build.macIcon) {
  buildConfig.mac = buildConfig.mac || {}
  buildConfig.mac.icon = channelBrand.build.macIcon
}
if (channelBrand.build.winIcon) {
  buildConfig.win = buildConfig.win || {}
  buildConfig.win.icon = channelBrand.build.winIcon
}
if (channelBrand.build.winArtifactName) {
  buildConfig.win = buildConfig.win || {}
  buildConfig.win.artifactName = channelBrand.build.winArtifactName
}
if (channelBrand.build.winExecutableName) {
  buildConfig.win = buildConfig.win || {}
  buildConfig.win.executableName = channelBrand.build.winExecutableName
}
if (channelBrand.build.shortcutName || channelBrand.build.uninstallDisplayName || channelBrand.build.winIcon) {
  buildConfig.nsis = buildConfig.nsis || {}
  if (channelBrand.build.shortcutName) {
    buildConfig.nsis.shortcutName = channelBrand.build.shortcutName
  }
  if (channelBrand.build.uninstallDisplayName) {
    buildConfig.nsis.uninstallDisplayName = channelBrand.build.uninstallDisplayName
  }
  if (channelBrand.build.winIcon) {
    buildConfig.nsis.installerIcon = channelBrand.build.winIcon
    buildConfig.nsis.uninstallerIcon = channelBrand.build.winIcon
    buildConfig.nsis.installerHeaderIcon = channelBrand.build.winIcon
  }
}

// Portable ffprobe is pinned and validated independently of ffprobe-static.
// Do not bundle the old x64-only dependency executable or a second unsigned
// copy via resources/ffmpeg. The hooks stage only validated release bytes.
const ffprobeHooks = require('./util/ffprobe-builder-hooks')
function isManagedFfprobeMapping(entry) {
  const normalize = value => String(value || '').replace(/\\/g, '/').replace(/^\.\//, '')
  const from = normalize(typeof entry === 'string' ? entry : entry.from)
  const to = normalize(typeof entry === 'string' ? '' : entry.to)
  if (/(^|\/)ffprobe-static(\/|$)/.test(from) || /(^|\/)ffprobe(\/|$)/.test(to)) return true
  // New package.json mappings share their source directory with ffmpeg; remove
  // only ffprobe selections, not unrelated ffmpeg extraFiles in that directory.
  return /^resources\/ffmpeg\//.test(from) && (
    /(^|\/)ffprobe(?:\.exe)?$/.test(from) ||
    (Array.isArray(entry.filter) && entry.filter.some(pattern => !pattern.startsWith('!') && /(^|\/)ffprobe(?:[.*]|$)/.test(pattern)))
  )
}
for (const scope of [buildConfig, buildConfig.mac, buildConfig.win]) {
  if (!scope) continue
  for (const key of ['extraFiles', 'extraResources']) {
    if (scope[key]) scope[key] = scope[key].filter(entry => !isManagedFfprobeMapping(entry))
  }
}
buildConfig.extraResources = (buildConfig.extraResources || [])
  .map(entry => {
    if (typeof entry !== 'object' || !['./resources', 'resources'].includes(entry.from)) return entry
    return { ...entry, filter: [...(entry.filter || ['**/*']), '!ffmpeg/**/ffprobe*'] }
  })
// Resource mappings need their own platform filters; files only governs ASAR.
const platformResourceFilters = {
  win: [
    '!{ffmpeg,douyin-open-cli,remotion/compositor}/linux{,/**/*}',
    '!{ffmpeg,douyin-open-cli,remotion/compositor}/win32/{arm64,ia32}{,/**/*}',
    '!ffmpeg/darwin{,/**/*}',
    '!douyin-open-cli/darwin{,/**/*}',
    '!remotion/compositor/darwin{,/**/*}',
    '!python/darwin{,/**/*}',
    '!python/arm64{,/**/*}',
    '!gitbash/arm64{,/**/*}',
    '!**/*.map',
    '!**/__pycache__{,/**/*}',
    '!**/*.{pyc,pyo}',
    '!**/.DS_Store',
    '!**/._*'
  ],
  mac: [
    '!{ffmpeg,douyin-open-cli,remotion/compositor}/linux{,/**/*}',
    '!python/linux{,/**/*}',
    '!ffmpeg/win32{,/**/*}',
    '!douyin-open-cli/win32{,/**/*}',
    '!remotion/compositor/win32{,/**/*}',
    '!python/x64{,/**/*}',
    '!python/arm64{,/**/*}',
    '!python/win32{,/**/*}',
    '!gitbash{,/**/*}',
    // Per-arch slices are re-added by mac.extraResources using ${arch}.
    '!{python,ffmpeg,douyin-open-cli}/darwin{,/**/*}',
    '!**/*.map',
    '!**/__pycache__{,/**/*}',
    '!**/*.{pyc,pyo}',
    '!**/.DS_Store',
    '!**/._*'
  ]
}
const sharedResources = buildConfig.extraResources.filter(entry =>
  typeof entry === 'object' && ['./resources', 'resources'].includes(entry.from))
buildConfig.extraResources = buildConfig.extraResources.filter(entry => !sharedResources.includes(entry))
for (const [platform, filters] of Object.entries(platformResourceFilters)) {
  const scope = buildConfig[platform] = buildConfig[platform] || {}
  scope.extraResources = [
    ...sharedResources.map(entry => ({ ...entry, filter: [...entry.filter, ...filters] })),
    ...(scope.extraResources || [])
  ]
}
buildConfig.files = [...(buildConfig.files || []), '!node_modules/ffprobe-static/bin/**/*']
// Top-level files are normalized into FileSets, but platform strings are not.
// Mixing them creates a second, ignore-only matcher that defaults to **/*.
// Keep the whitelist and platform exclusions in one matcher per platform.
const sharedFiles = [...buildConfig.files, '!resources{,/**/*}']
for (const platform of ['win', 'mac', 'linux']) {
  const scope = buildConfig[platform] = buildConfig[platform] || {}
  scope.files = [...sharedFiles, ...(scope.files || [])]
}
delete buildConfig.files
buildConfig.mac = buildConfig.mac || {}
buildConfig.mac.extraFiles = buildConfig.mac.extraFiles || []
const ffmpegHooks = require('./util/ffmpeg-builder-hooks')
const douyinOpenCliHooks = require('./util/douyin-open-cli-builder-hooks')
const remotionHooks = require('./util/remotion-builder-hooks')
buildConfig.beforePack = async context => {
  await remotionHooks.beforePack(context)
  await ffprobeHooks.beforePack(context)
  await ffmpegHooks.beforePack(context)
  await douyinOpenCliHooks.beforePack(context)
}
buildConfig.afterPack = async context => {
  await remotionHooks.afterPack(context)
  await ffprobeHooks.afterPack(context)
  await ffmpegHooks.afterPack(context)
  await douyinOpenCliHooks.afterPack(context)
  require('./util/packaging-audit.cjs').auditAppAsar(context)
  if (process.env.EVSIGN_REQUIRED === '1' && context.electronPlatformName === 'win32') {
    const path = require('node:path')
    await require('./util/windows-evsign.cjs').signResources(path.join(context.appOutDir, 'resources'))
  }
}

if (process.env.EVSIGN_REQUIRED === '1') {
  if (!process.env.EVSIGN_LICENSE || !process.env.EVSIGN_CLIENT_PATH) {
    throw new Error('Windows release requires EVSIGN_LICENSE and EVSIGN_CLIENT_PATH')
  }
  buildConfig.win = buildConfig.win || {}
  buildConfig.win.signExts = ['.exe']
  buildConfig.win.signtoolOptions = {
    ...buildConfig.win.signtoolOptions,
    signingHashAlgorithms: ['sha256'],
    sign: require('./util/windows-evsign.cjs')
  }
  buildConfig.forceCodeSigning = true
}

module.exports = buildConfig
