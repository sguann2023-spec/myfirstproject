const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')
const builderRequire = createRequire(require.resolve('electron-builder'))
const { getFileMatchers } = builderRequire('app-builder-lib/out/fileMatcher')
const config = require('../electron-builder.config.cjs')

const root = path.resolve(__dirname, '..')
const prefix = 'opencv/beauty/'

test('packages retouching code, YuNet and its notices on each desktop target', () => {
  for (const [platform, arch] of [['win', 'x64'], ['mac', 'x64'], ['mac', 'arm64']]) {
    const matchers = getFileMatchers(config, 'extraResources', path.join(root, 'build/resources'), {
      defaultSrc: root, globalOutDir: path.join(root, 'build'), customBuildOptions: config[platform],
      macroExpander: value => value.replace(/\$\{arch\}/g, arch)
    })
    const matcher = matchers.find(entry => entry.from === path.join(root, 'resources'))
    assert.ok(matcher, `${platform}/${arch}: missing shared resource matcher`)
    const matches = matcher.createFilter()
    for (const filename of ['retouch.py', 'face_anchors.py', 'yunet.onnx', 'LICENSE-GPUPixel.txt', 'LICENSE-YuNet.txt', 'THIRD_PARTY_NOTICES.txt']) {
      const file = path.join(matcher.from, prefix, filename)
      assert.ok(matches(file, fs.statSync(file)), `${platform}/${arch}: missing ${filename}`)
    }
  }
})

test('bundled YuNet is the pinned MIT-licensed model, not an LFS placeholder', () => {
  const bytes = fs.readFileSync(path.join(root, 'resources', prefix, 'yunet.onnx'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4')
})
