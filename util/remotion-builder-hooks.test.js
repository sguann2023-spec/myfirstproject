const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const hooks = require('./remotion-builder-hooks')

function executable(platform, arch) {
  const bytes = Buffer.alloc(128)
  if (platform === 'darwin') {
    bytes.writeUInt32LE(0xfeedfacf)
    bytes.writeUInt32LE(arch === 'x64' ? 0x01000007 : 0x0100000c, 4)
    bytes.writeUInt32LE(2, 12)
  } else {
    bytes.write('MZ')
    bytes.writeUInt32LE(64, 0x3c)
    bytes.writeUInt32LE(0x4550, 64)
    bytes.writeUInt16LE(0x8664, 68)
    bytes.writeUInt16LE(0x20b, 88)
  }
  return bytes
}

function fixture(t, platform, arch) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'remotion-hooks-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { '@remotion/renderer': '4.0.547' } }))
  const context = { electronPlatformName: platform, arch, appOutDir: path.join(root, 'out'), packager: { projectDir: root, appInfo: { productFilename: 'Test' } } }
  const directories = []
  for (const cpu of platform === 'darwin' ? ['x64', 'arm64'] : ['x64']) {
    const source = path.join(root, 'node_modules', hooks.packageName(platform, cpu))
    const resources = platform === 'darwin' ? 'Test.app/Contents/Resources' : 'resources'
    const destination = path.join(context.appOutDir, resources, 'resources/remotion/compositor', platform, cpu)
    fs.mkdirSync(source, { recursive: true })
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: hooks.packageName(platform, cpu), version: '4.0.547' }))
    const files = hooks.requiredFiles(platform)
    for (const name of files.executables) fs.writeFileSync(path.join(source, name), executable(platform, cpu), { mode: 0o755 })
    for (const name of [...files.libraries, 'LICENSE.md']) fs.writeFileSync(path.join(source, name), 'fixture')
    fs.cpSync(source, destination, { recursive: true })
    directories.push({ source, destination, cpu })
  }
  return { context, directories }
}

for (const [platform, arch] of [['darwin', 1], ['darwin', 3], ['darwin', 4], ['darwin', 'universal'], ['win32', 1]]) {
  test(`validates explicit source and output for ${platform}/${arch}`, async t => {
    const { context, directories } = fixture(t, platform, arch)
    await hooks.beforePack(context)
    await hooks.afterPack(context)
    fs.unlinkSync(path.join(directories.at(-1).destination, hooks.requiredFiles(platform).executables[0]))
    await assert.rejects(hooks.afterPack(context), /Invalid Remotion compositor/)
  })
}

test('rejects missing source, wrong version, wrong CPU and non-executable Mac files', async t => {
  const { context, directories } = fixture(t, 'darwin', 3)
  const source = directories[0].source
  const binary = path.join(source, 'remotion')
  fs.writeFileSync(binary, executable('darwin', 'arm64'))
  await assert.rejects(hooks.beforePack(context), /Architecture mismatch/)
  fs.writeFileSync(binary, executable('darwin', 'x64'))
  fs.chmodSync(binary, 0o644)
  await assert.rejects(hooks.beforePack(context), /Not executable/)
  fs.chmodSync(binary, 0o755)
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: hooks.packageName('darwin', 'x64'), version: '4.0.546' }))
  await assert.rejects(hooks.beforePack(context), /Package\/version mismatch/)
  fs.unlinkSync(path.join(source, 'package.json'))
  await assert.rejects(hooks.beforePack(context), /Invalid Remotion compositor/)
})

test('rejects missing, empty or changed companion libraries', async t => {
  const { context, directories } = fixture(t, 'win32', 1)
  const library = path.join(directories[0].destination, 'avcodec-61.dll')
  fs.writeFileSync(library, 'changed')
  await assert.rejects(hooks.afterPack(context), /SHA256 mismatch/)
  fs.writeFileSync(library, '')
  await assert.rejects(hooks.afterPack(context), /Empty file/)
  fs.unlinkSync(library)
  await assert.rejects(hooks.afterPack(context), /Invalid Remotion compositor/)
})

test('universal accepts signing changes but still checks executable architectures', async t => {
  const { context, directories } = fixture(t, 'darwin', 4)
  const binary = path.join(directories[0].destination, 'remotion')
  fs.appendFileSync(binary, 'signature')
  await hooks.afterPack(context)
  fs.writeFileSync(binary, executable('darwin', 'arm64'))
  await assert.rejects(hooks.afterPack(context), /Architecture mismatch/)
})

test('rejects unsupported Windows CPUs rather than shipping x64 for ARM64', async t => {
  const { context } = fixture(t, 'win32', 3)
  await assert.rejects(hooks.beforePack(context), /Unsupported Remotion target/)
})

test('package and lock pin all shipped compositors and config preserves other resources', () => {
  const pkg = require('../package.json')
  const lock = require('yaml').parse(fs.readFileSync(path.join(__dirname, '../pnpm-lock.yaml'), 'utf8'))
  const config = require('../electron-builder.config.cjs')
  for (const [platform, arch] of [['darwin', 'x64'], ['darwin', 'arm64'], ['win32', 'x64']]) {
    const name = hooks.packageName(platform, arch)
    assert.equal(pkg.optionalDependencies[name], pkg.dependencies['@remotion/renderer'])
    assert.deepEqual(lock.importers['.'].optionalDependencies[name], { specifier: '4.0.547', version: '4.0.547' })
    const scope = platform === 'darwin' ? config.mac : config.win
    assert.ok(scope.extraResources.some(entry => entry.from === `node_modules/${name}` && entry.to === `resources/remotion/compositor/${platform}/${arch}`))
  }
  assert.match(config.mac.x64ArchFiles, /resources\/remotion\/compositor\/darwin/)
  for (const scope of [config.mac, config.win]) {
    assert.ok(scope.extraResources.some(entry => entry.from === './resources'))
  }
  assert.ok(config.win.extraResources.some(entry => entry.to === 'locales'))
})
