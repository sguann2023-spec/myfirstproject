const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const builderRequire = createRequire(require.resolve('electron-builder'))
const { getFileMatchers } = builderRequire('app-builder-lib/out/fileMatcher')
const { FILES, REVISION, REPOSITORY, digest } = require('./prepare-slimsam')
const info = require('../resources/slimsam/MODEL_INFO.json')
const config = require('../electron-builder.config.cjs')

test('SlimSAM model metadata pins the same upstream revision and hashes as the downloader', () => {
  assert.equal(info.revision, REVISION)
  assert.equal(info.repository, REPOSITORY)
  assert.deepEqual(info.files, FILES)
  assert.equal(info.license, 'Apache-2.0')
})

test('Windows and Mac retain common model/script/license files but exclude partial downloads', () => {
  for (const platform of ['win', 'mac']) {
    const root = path.resolve(__dirname, '..')
    const matchers = getFileMatchers(config, 'extraResources', path.join(root, 'build/resources'), {
      defaultSrc: root, globalOutDir: path.join(root, 'build'), customBuildOptions: config[platform],
      macroExpander: value => value.replace(/\$\{arch\}/g, 'x64')
    })
    const matcher = matchers.find(entry => entry.from === path.join(root, 'resources'))
    const included = file => matcher.createFilter()(path.join(matcher.from, file), { isDirectory: () => false })
    for (const file of ['opencv/worker.py', 'slimsam/segment.py', 'slimsam/MODEL_INFO.json', 'slimsam/LICENSE-2.0.txt',
      ...Object.keys(FILES).map(name => `slimsam/models/${name}`)]) assert.ok(included(file), `${platform}: ${file}`)
    assert.equal(included('slimsam/models/vision_encoder.onnx.download'), false)
  }
})

test('prepared SlimSAM model files match pinned hashes', {
  skip: !fs.existsSync(path.resolve(__dirname, '../resources/slimsam/models/vision_encoder.onnx'))
}, async () => {
  for (const [name, hash] of Object.entries(FILES)) {
    assert.equal(await digest(path.resolve(__dirname, '../resources/slimsam/models', name)), hash)
  }
})
