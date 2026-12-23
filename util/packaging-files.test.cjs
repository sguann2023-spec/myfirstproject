const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { createRequire } = require('node:module')
const builderRequire = createRequire(require.resolve('electron-builder'))
const { getFileMatchers, getMainFileMatchers, getNodeModuleFileMatcher } = builderRequire('app-builder-lib/out/fileMatcher')
const { doMergeConfigs } = builderRequire('app-builder-lib/out/util/config/config')
const rawConfig = require('../electron-builder.config.cjs')
// Exercise the same normalization as getConfig, not just the raw exported arrays.
const config = doMergeConfigs([{
  ...rawConfig,
  files: rawConfig.files && [...rawConfig.files],
  extraResources: rawConfig.extraResources.map(entry => ({ ...entry, filter: entry.filter && [...entry.filter] }))
}])
const root = path.resolve(__dirname, '..')
const destination = path.join(root, 'build/win-unpacked/resources')
const options = {
  defaultSrc: root,
  globalOutDir: path.join(root, 'build'),
  customBuildOptions: config.win,
  macroExpander: value => value.replace(/\$\{arch\}/g, 'x64')
}
const fileStat = { isDirectory: () => false }

test('DMG capacity is automatically sized for the bundled offline resources', () => {
  assert.equal(Object.hasOwn(config.dmg, 'size'), false)
  assert.equal(config.dmg.shrink, false)
})

test('post-pack audit rejects resource copies inside the actual ASAR header on Windows and Mac', t => {
  const { auditAppAsar } = require('./packaging-audit.cjs')
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vectcut-packaging-audit-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  for (const platform of ['win32', 'darwin']) {
    const resources = platform === 'darwin'
      ? path.join(directory, 'VectCut.app', 'Contents', 'Resources')
      : path.join(directory, 'resources')
    fs.mkdirSync(resources, { recursive: true })
    const context = {
      appOutDir: directory, electronPlatformName: platform,
      packager: { appInfo: { productFilename: 'VectCut' } }
    }
    function writeHeader(files) {
      const json = Buffer.from(JSON.stringify({ files }))
      const prefix = Buffer.alloc(16)
      prefix.writeUInt32LE(json.length, 12)
      fs.writeFileSync(path.join(resources, 'app.asar'), Buffer.concat([prefix, json]))
    }
    writeHeader({ out: { files: { 'index.js': { size: 1 } } } })
    assert.doesNotThrow(() => auditAppAsar(context))
    writeHeader({ resources: { files: {} }, src: { files: {} } })
    assert.throws(() => auditAppAsar(context), /Packaging whitelist failed.*resources, src/)
  }
})

function accepts(matcher, relative) {
  return matcher.createFilter()(path.join(matcher.from, relative), fileStat)
}

function macroExpanderFor(arch) {
  return value => value.replace(/\$\{arch\}/g, arch)
}

function appMatchers(platform, arch = 'x64') {
  return getMainFileMatchers(root, destination, macroExpanderFor(arch), config[platform], {
    info: {
      config, projectDir: root, buildResourcesDir: 'build-resources',
      debugLogger: { isEnabled: false }
    }
  }, options.globalOutDir, false)
}

for (const platform of ['win', 'mac']) {
  test(`${platform} normalized build has one app matcher and cannot fall back to the whole repository`, () => {
    const matchers = appMatchers(platform)
    assert.equal(matchers.length, 1)
    assert.ok(accepts(matchers[0], 'out/main/index.js'))
    for (const file of ['resources/fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf',
      'resources/gitbash/arm64/PortableGit-2.54.0-arm64.7z.exe',
      'resources/ffmpeg/.downloads/win32/x64/ffmpeg.zip',
      'resources/python/x64/python/python.exe', 'src/main/index.ts',
      'pi-main/packages/example.ts', 'browser-use-main/tests/test.py',
      '.context/session.json', 'build-resources/windows/vc_redist.x64.exe',
      'electron-builder.config.cjs', 'out/renderer/assets/index.js.map']) {
      for (const matcher of matchers) assert.equal(accepts(matcher, file), false, file)
    }
  })
}

test('Windows app whitelist retains runtime files without embedding resource copies or repository assets', () => {
  const matcher = getFileMatchers(config, 'files', destination, options)[0]
  for (const file of [
    'out/main/index.js', 'out/main/databaseWorker.js', 'out/preload/index.js',
    'out/renderer/index.html', 'out/renderer/assets/guide.gif',
    'out/util/update_media_metadata.js', 'public/logo.png', 'locales/zh/translation.json',
    'util/downloadWorker.js', 'util/saveDraftBackground.js', 'util/downloader.js',
    'util/draftAssetPaths.js', 'util/mediaAssetFormat.js', 'util/loggerBridge.js',
    'util/update_media_metadata.js', 'template/draft_cover.jpg', 'template/template.tmp',
    'template_jianying/draft_info.json', 'package.json'
  ]) assert.ok(accepts(matcher, file), file)
  for (const file of [
    'resources/fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf', 'resources/gitbash/x64/PortableGit/bin/git.exe',
    'resources/ffmpeg/.downloads/win32/x64/ffmpeg.zip', 'src/main/index.ts',
    'src/renderer/src/assets/images/logo.png', 'public/workbuddy_switch_example.gif',
    'pi-main/examples/demo.mp4', 'browser-use-main/static/example.png',
    '.qoder-input-images/upload.png', 'build-resources/windows/vc_redist.x64.exe',
    'util/prepare-portable-git.js', 'out/renderer/assets/index.js.map',
    'out/main/__tests__/index.test.js', 'out/main/index.spec.js', 'src/logo.png'
  ]) assert.equal(accepts(matcher, file), false, file)
})

test('extra resources retain offline assets but exclude downloads, archives and debugging files', () => {
  const matchers = getFileMatchers(config, 'extraResources', destination, options)
  const matcher = matchers.find(entry => entry.from === path.join(root, 'resources'))
  assert.ok(matcher)
  for (const file of [
    'fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf', 'fonts/bundled_font.py',
    'gitbash/x64/PortableGit/bin/git.exe', 'python/x64/python/python.exe',
    'ffmpeg/win32/x64/ffmpeg.exe',
    'caption-templates/bundle/bundle.js', 'caption-templates/bundle/public/NotoSansCJKsc-Regular.otf',
    'caption-templates/previews/example.jpg', 'remocn/previews/example.jpg',
    'media-animation/demo.png', 'media-animation/previews/in%3Aexample.jpg',
    'flower-text/previews/flower-v1-01.jpg', 'fonts/zhuque-fangsong/ZhuqueFangsong-Regular.ttf',
    'text-template/previews/title-v1-001.jpg', 'fonts/ma-shan-zheng/MaShanZheng-Regular.ttf', 'fonts/wenyuan-rounded/WenYuanRoundedSC-Regular.ttf',
    'fonts/jingnan-bobohei/荆南波波黑-Bold.ttf', 'fonts/hunter-narrow/HunterNarrowCN-Heavy.ttf',
    'fonts/long-cang/LongCang-Regular.ttf', 'fonts/smiley-sans/SmileySans-Oblique.otf',
    'video-effect/demo.mp4', 'video-effect/previews/scene-ref-010.jpg', 'video-effect/previews/character-ref-001.jpg',
    'video-transition/first.png', 'video-transition/second.png', 'video-transition/previews/transition-ref-001.jpg',
    'remocn/sources/example.tsx.gz', 'template-presets/personalized-welcome/logo/vectcut.png',
    'database/drizzle/0000.sql', 'skills/manifest.json'
  ]) assert.ok(accepts(matcher, file), file)
  for (const file of [
    'ffmpeg/.downloads/win32/x64/ffmpeg.zip',
    'gitbash/x64/PortableGit-2.54.0-64-bit.7z.exe',
    'python/x64/python-3.14.5-embed-amd64.zip', 'python/arm64/python-3.15.0-embed-arm64.zip',
    'python/x64/python/__pycache__/example.pyc', 'skills/\u5f52\u6863.zip',
    'caption-templates/bundle/bundle.js.map', 'caption-templates/bundle/public/workbuddy_switch_example.gif',
    'caption-templates/bundle/public/provider-icons/example.png', 'fonts/.DS_Store',
    'ffmpeg/win32/x64/ffprobe.exe', 'video_template/publish.py',
    'skills/publish_skill.py', 'quick/skills/publish_quick_skill_manifest.py'
  ]) assert.equal(accepts(matcher, file), false, file)
  assert.ok(matchers.some(entry => entry.to === path.join(destination, 'redist')))
  assert.equal(typeof config.beforePack, 'function')
  assert.equal(typeof config.afterPack, 'function')
})

test('caption template bundle drops source map references that packaged builds never ship', async () => {
  const { stripSourceMapReferences } = await import('./caption-template-sourcemap.mjs')
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vectcut-caption-sourcemap-'))
  try {
    const bundle = path.join(directory, 'bundle.js')
    fs.writeFileSync(bundle, 'const value = 1\n//# sourceMappingURL=bundle.js.map\n')
    await stripSourceMapReferences(directory)
    const stripped = fs.readFileSync(bundle, 'utf8')
    assert.ok(stripped.startsWith('const value = 1'))
    assert.equal(/sourceMappingURL/.test(stripped), false)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('production dependency matcher excludes source maps without removing executable code', () => {
  const matcher = getNodeModuleFileMatcher(root, destination, options.macroExpander, config.win, {
    config, debugLogger: { isEnabled: false }
  })
  assert.ok(accepts(matcher, 'node_modules/dashjs/dist/modern/esm/dash.all.min.js'))
  assert.equal(accepts(matcher, 'node_modules/dashjs/dist/modern/esm/dash.all.min.js.map'), false)
  assert.equal(accepts(matcher, 'node_modules/mermaid/dist/mermaid.js.map'), false)
  assert.ok(accepts(matcher, 'node_modules/@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node'))
  assert.equal(accepts(matcher, 'node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe'), false)
})

const winKeep = [
  '@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node',
  '@img/sharp-win32-x64/lib/libvips-42.dll', '@libsql/win32-x64-msvc/index.node',
  '@strongtz/win32-x64-msvc/index.node', '@remotion/compositor-win32-x64-msvc/avcodec-61.dll',
  'selection-hook/prebuilds/win32-x64/selection.node',
  '@anthropic-ai/claude-agent-sdk/vendor/ripgrep/x64-win32/rg.exe', 'font-list/libs/win32/index.js'
]
const winReject = [
  '@napi-rs/canvas-darwin-x64/skia.darwin-x64.node', '@napi-rs/canvas-win32-arm64-msvc/skia.node',
  '@img/sharp-libvips-darwin-arm64/lib/libvips.dylib', '@img/sharp-win32-arm64/lib/libvips.dll',
  '@libsql/darwin-x64/index.node', '@strongtz/win32-arm64-msvc/index.node',
  '@remotion/compositor-darwin-x64/remotion', 'selection-hook/prebuilds/linux-x64/selection.node',
  '@anthropic-ai/claude-agent-sdk/vendor/ripgrep/x64-darwin/rg',
  '@anthropic-ai/claude-agent-sdk/vendor/ripgrep/arm64-win32/rg.exe', 'font-list/libs/darwin/fontlist'
]
// node_modules is copied through the ignore-only matcher, so both Mac architectures stay.
const macKeep = [
  '@napi-rs/canvas-darwin-x64/skia.darwin-x64.node',
  '@napi-rs/canvas-darwin-arm64/skia.darwin-arm64.node',
  '@img/sharp-libvips-darwin-arm64/lib/libvips.dylib', '@libsql/darwin-x64/index.node',
  '@remotion/compositor-darwin-arm64/libavcodec.dylib',
  'selection-hook/prebuilds/darwin-x64/selection.node',
  'selection-hook/prebuilds/darwin-arm64/selection.node',
  '@anthropic-ai/claude-agent-sdk/vendor/ripgrep/arm64-darwin/rg',
  '@anthropic-ai/claude-agent-sdk/vendor/tree-sitter-bash/x64-darwin/parser.node', 'font-list/libs/darwin/fontlist'
]
const macReject = [
  '@napi-rs/canvas-win32-x64-msvc/skia.node', '@img/sharp-win32-x64/lib/libvips.dll',
  '@libsql/linux-x64-musl/index.node', '@strongtz/win32-x64-msvc/index.node',
  '@remotion/compositor-win32-x64-msvc/remotion.exe',
  'selection-hook/prebuilds/win32-x64/selection.node',
  '@anthropic-ai/claude-agent-sdk/vendor/ripgrep/x64-win32/rg.exe',
  '@anthropic-ai/claude-agent-sdk/vendor/tree-sitter-bash/arm64-linux/parser.node', 'font-list/libs/win32/index.js'
]

for (const platform of ['win', 'mac']) {
  test(`${platform} native dependencies retain supported binaries and exclude other platforms and development files`, () => {
    const matcher = getNodeModuleFileMatcher(root, destination, options.macroExpander, config[platform], {
      config, debugLogger: { isEnabled: false }
    })
    const keep = platform === 'win' ? winKeep : macKeep
    const reject = platform === 'win' ? winReject : macReject
    for (const prefix of ['node_modules/', 'node_modules/pdf-parse/node_modules/']) {
      for (const file of keep) assert.ok(accepts(matcher, prefix + file), prefix + file)
      for (const file of reject) assert.equal(accepts(matcher, prefix + file), false, prefix + file)
    }
    for (const file of ['example/tests/fixture.js', 'example/__tests__/fixture.json',
      'example/examples/demo.mp4', 'example/demo/index.js', 'example/index.test.js']) {
      assert.equal(accepts(matcher, 'node_modules/' + file), false, file)
    }
    for (const file of ['example/src/index.js', 'example/build/Release/runtime.node',
      'example/LICENSE', 'example/README.md', 'example/dist/runtime.js']) {
      assert.ok(accepts(matcher, 'node_modules/' + file), file)
    }
  })
}

test('Mac resource filtering stages each tool slice for its own architecture only', () => {
  assert.equal(config.extraResources.some(entry => entry.from === './resources'), false)
  for (const arch of ['x64', 'arm64']) {
    const otherArch = arch === 'x64' ? 'arm64' : 'x64'
    const matchers = getFileMatchers(config, 'extraResources', destination, {
      ...options, customBuildOptions: config.mac, macroExpander: macroExpanderFor(arch)
    })
    const resources = matchers.filter(entry => entry.from === path.join(root, 'resources'))
    assert.equal(resources.length, 1)
    const matcher = resources[0]
    // Per-arch slices come from their own matchers, never from the shared resource tree.
    for (const file of [`ffmpeg/darwin/${arch}/ffmpeg`,
      `python/darwin/${arch}/python/bin/python3`,
      `python/darwin/${arch}/python/lib/python3.12/site-packages/cv2/cv2.abi3.so`,
      `python/darwin/${arch}/python/lib/python3.12/site-packages/numpy/.dylibs/libopenblas.dylib`]) {
      assert.equal(accepts(matcher, file), false, file)
    }
    for (const file of ['ffmpeg/win32/x64/ffmpeg.exe',
      'python/x64/python/python.exe', 'python/arm64/python/python.exe', 'gitbash/x64/PortableGit/bin/git.exe']) {
      assert.equal(accepts(matcher, file), false, file)
    }
    for (const [tool, file] of [['ffmpeg', 'ffmpeg'],
      ['python', 'python/bin/python3'],
      ['python', 'python/lib/python3.12/site-packages/cv2/cv2.abi3.so']]) {
      const slice = matchers.find(entry => entry.from === path.join(root, 'resources', tool, 'darwin', arch))
      assert.ok(slice, `${tool}/darwin/${arch}`)
      assert.ok(accepts(slice, file), `${tool}/${arch}/${file}`)
      assert.equal(matchers.some(entry => entry.from === path.join(root, 'resources', tool, 'darwin', otherArch)), false, `${tool}/darwin/${otherArch}`)
    }
    const compositor = matchers.find(entry => entry.from === path.join(root, 'node_modules', `@remotion/compositor-darwin-${arch}`))
    assert.ok(compositor)
    assert.ok(accepts(compositor, 'libavcodec.dylib'))
  }
  const winMatchers = getFileMatchers(config, 'extraResources', destination, options)
  const winResource = winMatchers.find(entry => entry.from === path.join(root, 'resources'))
  for (const file of ['ffmpeg/darwin/x64/ffmpeg', 'python/darwin/arm64/python/bin/python3',
    'python/arm64/python/python.exe', 'gitbash/arm64/PortableGit/bin/git.exe']) {
    assert.equal(accepts(winResource, file), false, file)
  }
  const appMatcher = appMatchers('mac')[0]
  assert.ok(accepts(appMatcher, 'out/main/index.js'))
  assert.ok(accepts(appMatcher, 'public/logo.png'))
  assert.equal(accepts(appMatcher, 'src/main/index.ts'), false)
  assert.equal(accepts(appMatcher, 'pi-main/packages/example.ts'), false)
})
