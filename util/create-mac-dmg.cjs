const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')

function run(command, args, capture = false) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })
}

function createMacDmg({ appOutDir, artifactPath, volumeName }, execute = run) {
  const apps = fs.readdirSync(appOutDir).filter(name => name.endsWith('.app'))
  if (apps.length !== 1) throw new Error(`Expected one app in ${appOutDir}, found ${apps.length}`)
  const app = path.join(appOutDir, apps[0])
  const verify = target => execute('codesign', ['--verify', '--deep', '--strict', '--verbose=4', target])
  const executable = execute('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', path.join(app, 'Contents/Info.plist')], true).trim()
  if (!executable || path.basename(executable) !== executable) throw new Error('Invalid CFBundleExecutable')
  const hash = target => createHash('sha256').update(fs.readFileSync(path.join(target, 'Contents/MacOS', executable))).digest('hex')
  verify(app)
  const sourceHash = hash(app)
  const applications = path.join(appOutDir, 'Applications')
  if (!fs.existsSync(applications)) fs.symlinkSync('/Applications', applications)
  if (!fs.lstatSync(applications).isSymbolicLink() || fs.readlinkSync(applications) !== '/Applications') {
    throw new Error(`Unexpected Applications entry in ${appOutDir}`)
  }
  // Native -srcfolder calculates capacity and fails on copy errors; do not
  // re-sign the app to conceal corruption introduced while making an image.
  execute('hdiutil', ['create', '-ov', '-format', 'UDZO', '-volname', volumeName, '-srcfolder', appOutDir, artifactPath])
  const mountPoint = fs.mkdtempSync(path.join(os.tmpdir(), 'vectcut-dmg-'))
  let attached = false
  try {
    execute('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mountPoint, artifactPath])
    attached = true
    const imageApp = path.join(mountPoint, apps[0])
    if (hash(imageApp) !== sourceHash) throw new Error(`DMG main executable differs from signed source: ${artifactPath}`)
    verify(imageApp)
    console.log(`[mac-dmg] Verified source and image signatures; main executable SHA-256: ${sourceHash}`)
  } finally {
    if (attached) execute('hdiutil', ['detach', mountPoint])
    fs.rmdirSync(mountPoint)
  }
}

if (require.main === module) {
  if (process.platform !== 'darwin') throw new Error('DMG creation requires macOS')
  const pkg = require('../package.json')
  const { getChannelBrandConfig, getChannelBrandKey } = require('../channel-branding/index.cjs')
  const brand = getChannelBrandConfig(getChannelBrandKey())
  const prefix = getChannelBrandKey() === 'bingo' ? 'BingoCut' : 'VectCut'
  for (const arch of ['x64', 'arm64']) {
    createMacDmg({
      appOutDir: path.resolve('build', arch === 'x64' ? 'mac' : 'mac-arm64'),
      artifactPath: path.resolve('build', `${prefix}-${pkg.version}-${arch}.dmg`),
      volumeName: `${brand.productName} ${pkg.version} ${arch}`
    })
  }
}

module.exports = { createMacDmg }
