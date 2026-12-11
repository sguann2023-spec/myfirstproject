const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { createMacDmg } = require('./create-mac-dmg.cjs')

function fixture(t, mode) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-dmg-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const appOutDir = path.join(directory, 'mac-arm64')
  const app = path.join(appOutDir, 'Example.app')
  fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true })
  fs.writeFileSync(path.join(app, 'Contents/MacOS/Example'), 'signed executable')
  const calls = []
  const execute = (command, args) => {
    calls.push([command, args])
    if (command.endsWith('PlistBuddy')) return 'Example\n'
    if (command === 'codesign' && mode === 'invalid-source') throw new Error('Invalid source signature')
    if (command === 'codesign' && args.at(-1) !== app && mode === 'invalid-image') throw new Error('Invalid image signature')
    if (command === 'hdiutil' && args[0] === 'create' && mode === 'copy-error') throw new Error('Copy failed')
    if (command === 'hdiutil' && args[0] === 'attach') {
      const mount = args[args.indexOf('-mountpoint') + 1]
      fs.cpSync(app, path.join(mount, 'Example.app'), { recursive: true })
      if (mode === 'changed-image') fs.writeFileSync(path.join(mount, 'Example.app/Contents/MacOS/Example'), 'corrupt')
    }
    if (command === 'hdiutil' && args[0] === 'detach') fs.rmSync(path.join(args[1], 'Example.app'), { recursive: true })
  }
  return { execute, calls, options: { appOutDir, artifactPath: path.join(directory, 'Example.dmg'), volumeName: 'Example arm64' } }
}

test('native DMG verifies source and mounted signatures and detaches on success', t => {
  const { execute, calls, options } = fixture(t)
  createMacDmg(options, execute)
  assert.equal(calls.filter(([command]) => command === 'codesign').length, 2)
  const create = calls.find(([command, args]) => command === 'hdiutil' && args[0] === 'create')[1]
  assert.ok(create.includes('-srcfolder'))
  assert.equal(create.includes('-size'), false)
  assert.deepEqual(calls.at(-1)[1].slice(0, 1), ['detach'])
})

for (const [mode, message] of [['invalid-source', /Invalid source/], ['copy-error', /Copy failed/]]) {
  test(`DMG aborts before mounting on ${mode}`, t => {
    const { execute, calls, options } = fixture(t, mode)
    assert.throws(() => createMacDmg(options, execute), message)
    assert.equal(calls.some(([command, args]) => command === 'hdiutil' && args[0] === 'attach'), false)
  })
}

for (const [mode, message] of [['changed-image', /differs from signed source/], ['invalid-image', /Invalid image signature/]]) {
  test(`DMG rejects ${mode} and still detaches`, t => {
    const { execute, calls, options } = fixture(t, mode)
    assert.throws(() => createMacDmg(options, execute), message)
    assert.equal(calls.at(-1)[1][0], 'detach')
  })
}

test('native tools preserve a real signed app through a DMG round trip', {
  skip: process.platform !== 'darwin' || process.env.MAC_DMG_INTEGRATION !== '1'
}, t => {
  const { options } = fixture(t)
  const app = path.join(options.appOutDir, 'Example.app')
  fs.writeFileSync(path.join(app, 'Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Example</string><key>CFBundleIdentifier</key><string>com.vectcut.dmg-test</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>')
  execFileSync('clang', ['-x', 'c', '-o', path.join(app, 'Contents/MacOS/Example'), '-'], { input: 'int main(void) { return 0; }' })
  execFileSync('codesign', ['--force', '--sign', '-', app])
  createMacDmg(options)
  assert.ok(fs.statSync(options.artifactPath).size > 0)
})
