import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import sharp from 'sharp'
import { captureWindow } from '../src/main/mcpServers/vectcut-project/capture-window.cjs'

const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('vite'))('esbuild')
const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = path.join(root, 'resources/vectcut-project/bundle')
const results = path.join(root, 'resources/text-template/previews')
const args = process.argv.slice(2)
const flag = key => args.find(item => item.startsWith(`--${key}=`))?.slice(key.length + 3)
const reel = flag('reel')
const selected = new Set(args.filter(arg => arg.startsWith('--id=')).map(arg => arg.slice(5)))
const onlyMissing = args.includes('--missing-only')
const fps = 30, width = 960, height = 540, period = 3
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'text-template-bundle-'))
let browser
try {
  await fs.access(path.join(bundle, 'index.html'))
  const script = path.join(temp, 'catalog.mjs')
  await esbuild.build({ entryPoints: [path.join(root, 'src/main/mcpServers/title-templates/model.ts')], outfile: script, bundle: true, platform: 'node', format: 'esm' })
  const { TITLE_TEMPLATE_PRESETS, titlePreviewFrames, TITLE_TEMPLATE_FONT_PATHS } = await import(pathToFileURL(script).href)
  // Reference reels preserve source numbering, including the blank slot. Only
  // reviewed templates should produce packaged MCP contact sheets.
  const { title } = JSON.parse(await fs.readFile(path.join(root, 'src/main/mcpServers/preset-review-allowlist.json'), 'utf8'))
  const presets = TITLE_TEMPLATE_PRESETS.filter(preset => (reel || title.includes(preset.id)) && (!flag('source') || flag('source') === preset.source) && (!selected.size || selected.has(preset.id)))
  if (!presets.length || (selected.size && presets.length !== selected.size)) throw new Error('Unknown --id')
  const candidates = [process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE, ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32' ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map(p => path.join(p, 'Google/Chrome/Application/chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'])]
  let browserExecutable
  for (const bin of candidates) if (bin && await fs.access(bin).then(() => true, () => false)) { browserExecutable = bin; break }
  if (!browserExecutable) throw new Error('Local Chrome or Chromium required; set CAPTION_TEMPLATE_BROWSER_EXECUTABLE')
  const rendererRequire = createRequire(require.resolve('@remotion/renderer'))
  const binariesDirectory = process.platform === 'darwin' ? rendererRequire(`@remotion/compositor-darwin-${process.arch}`).dir
    : process.platform === 'win32' ? rendererRequire('@remotion/compositor-win32-x64-msvc').dir : undefined
  browser = await openBrowser('chrome', { browserExecutable, chromiumOptions: captureWindow(width, height), logLevel: 'error' })
  const used = new Set(presets.flatMap(preset => preset.layout.map(slot => slot.font).filter(Boolean)))
  const fonts = { '/sans.otf': await fs.readFile(path.join(root, 'resources/fonts/noto-sans-sc/NotoSansCJKsc-Regular.otf')) }
  const paths = [...used].map(name => [name, `/${name}${path.extname(TITLE_TEMPLATE_FONT_PATHS[name])}`])
  await Promise.all(paths.map(async ([name, url]) => {
    fonts[url] = await fs.readFile(path.join(root, 'resources/fonts', TITLE_TEMPLATE_FONT_PATHS[name]))
  }))
  // The project composition already awaits these fonts; loopback keeps their bytes out of inputProps.
  const { createServer } = await import('node:http')
  const assets = createServer((req, res) => {
    const font = Object.hasOwn(fonts, req.url) ? fonts[req.url] : undefined
    if (!font || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': req.url.endsWith('.ttf') ? 'font/ttf' : 'font/otf', 'Content-Length': font.length, 'Access-Control-Allow-Origin': '*' })
    res.end(req.method === 'HEAD' ? undefined : font)
  })
  await new Promise(resolve => assets.listen(0, '127.0.0.1', resolve))
  const fontOrigin = `http://127.0.0.1:${assets.address().port}`
  const fallbackFont = `${fontOrigin}/sans.otf`
  const titleTemplateFonts = Object.fromEntries(paths.map(([font, url]) => [font, `${fontOrigin}${url}`]))
  const base = { serveUrl: bundle, puppeteerInstance: browser, binariesDirectory, logLevel: 'error' }
  const us = seconds => seconds * 1_000_000
  const make = choices => {
    const restoreGap = reel && flag('source') === 'video' && !selected.size
    const count = choices.length + (restoreGap ? 1 : 0)
    const durationInFrames = count * period * fps
    const segments = choices.map((preset, index) => ({ id: `segment-${index}`, material_id: preset.id, source_timerange: { start: 0, duration: us(period) }, target_timerange: { start: us((restoreGap ? preset.number - 1 : index) * period), duration: us(period) },
      clip: { alpha: 1, transform: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, flip: { horizontal: false, vertical: false } }, speed: 1, volume: 1, render_index: 16000, track_render_index: 0, common_keyframes: [], extra_material_refs: [] }))
    const project = { version: 1, id: 'text-template-preview', name: 'Text templates', width, height, fps, canvas_config: { width, height, ratio: 'original' }, duration: us(period * count),
      materials: { videos: [], audios: [], texts: [], codes: choices.map(preset => ({ id: preset.id, type: 'code', code: '', name: preset.name, props: { texts: preset.slots, x: .5, y: .5, size: 1 }, title_template_preset_id: preset.id })), captions: [], textAnimations: [] },
      tracks: [{ id: 'templates', type: 'code', name: 'Text templates', attribute: 0, flag: 0, render_index: 16000, segments }] }
    return { ...base, inputProps: { project, width, height, fps, durationInFrames, fallbackFont, titleTemplateFonts, fonts: {}, assets: {}, codes: {}, layerAssets: {}, registryFonts: [], captions: {}, captionFonts: {}, textAnimations: {}, textAnimationFonts: {} } }
  }
  try {
    if (reel) {
      await fs.access(reel).then(() => { throw new Error('Reel output already exists') }, error => { if (error.code !== 'ENOENT') throw error })
      const common = make(presets)
      const composition = await selectComposition({ ...common, id: 'VectCutProject' })
      // Keep the 15 fps proof format by default. Fast particle bursts need all
      // 90 reference frames to check that a flash is not one frame early or late.
      const fullMotion = args.includes('--full-motion')
      await renderMedia({ ...common, composition, codec: 'h264', crf: fullMotion ? 16 : 19, pixelFormat: 'yuv420p', scale: fullMotion ? 1 : .5, muted: true, concurrency: 4, everyNthFrame: fullMotion ? 1 : 2, outputLocation: path.resolve(reel) })
      console.log(`Reel: ${reel} (${presets.length})`)
    } else {
      await fs.mkdir(results, { recursive: true })
      // No per-preset browser restart: random seek in the one project used to produce the catalog.
      const common = make(presets)
      const composition = await selectComposition({ ...common, id: 'VectCutProject' })
      for (const [position, preset] of presets.entries()) {
        const output = path.join(results, `${preset.id}.jpg`)
        if (onlyMissing && await fs.access(output).then(() => true, () => false)) continue
        const cells = []
        for (const [index, frame] of titlePreviewFrames(period * fps, fps).entries()) {
          const image = await renderStill({ ...common, composition, imageFormat: 'png', frame: position * period * fps + frame, scale: .5 })
          const cell = await sharp(image.buffer).resize(288, 176, { fit: 'contain', background: '#000000' }).png().toBuffer()
          const left = index % 3 * 288, top = Math.floor(index / 3) * 196
          const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${(frame / fps).toFixed(2)} s</text></svg>`)
          cells.push({ input: cell, top, left }, { input: stamp, top: top + 176, left })
        }
        await sharp({ create: { width: 864, height: 588, channels: 3, background: '#151821' } }).composite(cells).jpeg({ quality: 87 }).toFile(output)
        console.log(`${preset.id} ${preset.name}`)
      }
    }
  } finally { assets.closeAllConnections(); await new Promise(resolve => assets.close(resolve)) }
} finally {
  await browser?.close({ silent: true })
  await fs.rm(temp, { recursive: true, force: true })
}
