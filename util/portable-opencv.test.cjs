const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { targetFor, installArgs, validateInstall, verify, assertExtensionArchitecture } = require('./portable-opencv')
const config = require('../electron-builder.config.cjs')
const pkg = require('../package.json')

test('Mac extension validation accepts dynamic bundles but rejects wrong CPUs and executables', () => {
  const data = Buffer.alloc(32)
  data.writeUInt32LE(0xfeedfacf, 0)
  data.writeUInt32LE(0x0100000c, 4)
  data.writeUInt32LE(8, 12)
  assertExtensionArchitecture(data, 'darwin', 'arm64')
  assert.throws(() => assertExtensionArchitecture(data, 'darwin', 'x64'), /mismatch/)
  data.writeUInt32LE(2, 12)
  assert.throws(() => assertExtensionArchitecture(data, 'darwin', 'arm64'), /dynamic extension/)
  assert.throws(() => assertExtensionArchitecture(Buffer.alloc(4), 'darwin', 'arm64'), /Invalid/)
})

test('OpenCV wheel targets are pinned independently for Windows and both Mac architectures', () => {
  for (const [platform, arch, wheel, python] of [
    ['win32', 'x64', 'win_amd64', '3.14'],
    ['darwin', 'x64', 'macosx_13_0_x86_64', '3.12'],
    ['darwin', 'arm64', 'macosx_13_0_arm64', '3.12']
  ]) {
    const target = targetFor(platform, arch)
    const args = installArgs(target, '/portable/site-packages')
    assert.equal(target.platform, wheel)
    assert.equal(target.python, python)
    assert.ok(args.includes('--only-binary=:all:'))
    assert.ok(args.includes('--no-deps'))
    assert.ok(args.includes('--no-cache-dir'))
    assert.ok(args.includes(`opencv-python-headless==${target.opencv}`))
    assert.ok(args.includes(`numpy==${target.numpy}`))
    assert.ok(args.includes(`onnxruntime==${platform === 'win32' ? '1.32.0' : '1.23.2'}`))
    assert.ok(args.includes('/portable/site-packages'))
  }
  assert.throws(() => targetFor('win32', 'arm64'), /Unsupported/)
  assert.throws(() => targetFor('linux', 'x64'), /Unsupported/)
})

test('OpenCV preparation is included in the platform build pipelines and Python slices follow the target arch', () => {
  assert.equal(pkg.scripts['prepare:portable-opencv:win'], 'pnpm run prepare:portable-python:win')
  assert.equal(pkg.scripts['prepare:portable-opencv:mac'], 'pnpm run prepare:portable-python:mac')
  for (const platform of ['win', 'mac']) {
    assert.ok(pkg.scripts[`build:${platform}`].includes(`prepare:portable-python:${platform}`))
    assert.ok(config[platform].extraResources.some(entry => entry.from === './resources'))
  }
  assert.ok(config.mac.extraResources.some(entry => entry.from === 'resources/python/darwin/${arch}' && entry.to === 'resources/python/darwin/${arch}'))
})

for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'x64'], ['darwin', 'arm64']]) {
  const root = path.resolve(__dirname, '..', 'resources/python')
  const runtime = platform === 'win32' ? path.join(root, arch, 'python') : path.join(root, 'darwin', arch, 'python')
  const sitePackages = platform === 'win32' ? path.join(runtime, 'Lib/site-packages') : path.join(runtime, 'lib/python3.12/site-packages')
  test(`prepared ${platform}/${arch} OpenCV and NumPy have the expected versions and native architectures`, {
    skip: !fs.existsSync(path.join(sitePackages, 'vectcut-opencv.json'))
  }, () => {
    validateInstall(sitePackages, platform, arch)
    if (process.platform === platform && process.arch === arch) {
      verify(path.join(runtime, platform === 'win32' ? 'python.exe' : 'bin/python3'), targetFor(platform, arch))
    }
  })
}
