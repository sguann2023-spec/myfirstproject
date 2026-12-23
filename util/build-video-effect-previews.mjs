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
const results = path.join(root, 'resources/video-effect/previews')
const args = process.argv.slice(2)
const flag = key => args.find(item => item.startsWith(`--${key}=`))?.slice(key.length + 3)
const reel = flag('reel')
const selected = new Set(args.filter(arg => arg.startsWith('--id=')).map(arg => arg.slice(5)))
const onlyMissing = args.includes('--missing-only')
const fps = 30, width = 960, height = 540, period = 3
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'video-effect-bundle-'))
let browser
try {
  await fs.access(path.join(bundle, 'index.html'))
  const script = path.join(temp, 'catalog.mjs')
  await esbuild.build({ entryPoints: [path.join(root, 'src/main/mcpServers/video-effects/model.ts')], outfile: script, bundle: true, jsx: 'automatic', platform: 'node', format: 'esm' })
  const { VIDEO_EFFECTS, normalizeVideoEffects } = await import(pathToFileURL(script).href)
  const presets = VIDEO_EFFECTS.filter(preset => (!selected.size || selected.has(preset.id)))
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
  const demo = await fs.readFile(path.join(root, 'resources/video-effect/demo.png'))
  const sourceUrl = `data:image/png;base64,${demo.toString('base64')}`
  const base = { serveUrl: bundle, puppeteerInstance: browser, binariesDirectory, logLevel: 'error' }
  const us = seconds => seconds * 1_000_000
  const make = choices => {
    const count = choices.length
    const durationInFrames = count * period * fps
    const segments = choices.map((preset, index) => ({ id: `segment-${index}`, material_id: 'demo', source_timerange: { start: 0, duration: us(period) }, target_timerange: { start: us(index * period), duration: us(period) },
      clip: { alpha: 1, transform: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, flip: { horizontal: false, vertical: false } }, speed: 1, volume: 0, render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [],
      video_effects: normalizeVideoEffects([{ id: preset.id }], 'video', period) }))
    const project = { version: 1, id: 'effects-preview', name: 'Video effects', canvas_config: { width, height, ratio: 'original' }, duration: us(period * count), fps,
      materials: { videos: [{ id: 'demo', type: 'photo', path: '', width, height, duration: us(period) }], audios: [], texts: [], codes: [], captions: [], textAnimations: [] },
      tracks: [{ id: 'effects', type: 'video', name: 'Effects', attribute: 0, flag: 0, render_index: 0, segments }] }
    return { ...base, inputProps: { project, width, height, fps, durationInFrames, fallbackFont: '', fonts: {}, assets: { demo: sourceUrl }, codes: {}, layerAssets: {}, registryFonts: [], captions: {}, captionFonts: {}, textAnimations: {}, textAnimationFonts: {} } }
  }
  {
    if (reel) {
      await fs.access(reel).then(() => { throw new Error('Reel output already exists') }, error => { if (error.code !== 'ENOENT') throw error })
      const common = make(presets)
      const composition = await selectComposition({ ...common, id: 'VectCutProject' })
      await renderMedia({ ...common, composition, codec: 'h264', crf: 19, pixelFormat: 'yuv420p', scale: .5, muted: true, concurrency: 4, everyNthFrame: 2, outputLocation: path.resolve(reel) })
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
        for (let index = 0; index < 9; index++) {
          const frame = Math.round((period * fps - 1) * index / 8)
          const image = await renderStill({ ...common, composition, imageFormat: 'png', frame: position * period * fps + frame, scale: .5 })
          const cell = await sharp(image.buffer).resize(288, 164, { fit: 'contain', background: '#000000' }).png().toBuffer()
          const left = index % 3 * 288, top = Math.floor(index / 3) * 184
          const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${(frame / fps).toFixed(2)} s</text></svg>`)
          cells.push({ input: cell, top, left }, { input: stamp, top: top + 164, left })
        }
        await sharp({ create: { width: 864, height: 552, channels: 3, background: '#151821' } }).composite(cells).jpeg({ quality: 87 }).toFile(output)
        console.log(`${preset.id} ${preset.name}`)
      }
    }
  }
} finally {
  await browser?.close({ silent: true })
  await fs.rm(temp, { recursive: true, force: true })
}
