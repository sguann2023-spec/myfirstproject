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
const results = path.join(root, 'resources/video-transition/previews')
const args = process.argv.slice(2)
const flag = key => args.find(item => item.startsWith(`--${key}=`))?.slice(key.length + 3)
const reel = flag('reel')
const selected = new Set(args.filter(arg => arg.startsWith('--id=')).map(arg => arg.slice(5)))
const onlyMissing = args.includes('--missing-only')
const fps = 30, width = 960, height = 540, period = 3
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'video-transition-bundle-'))
let browser
try {
  await fs.access(path.join(bundle, 'index.html'))
  const script = path.join(temp, 'catalog.mjs')
  await esbuild.build({ entryPoints: [path.join(root, 'src/main/mcpServers/video-transitions/model.ts')], outfile: script, bundle: true, jsx: 'automatic', platform: 'node', format: 'esm' })
  const { VIDEO_TRANSITIONS } = await import(pathToFileURL(script).href)
  const presets = VIDEO_TRANSITIONS.filter(preset => (!selected.size || selected.has(preset.id)))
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
  const assets = Object.fromEntries(await Promise.all(['first', 'second'].map(async id => [id, `data:image/png;base64,${(await fs.readFile(path.join(root, `resources/video-transition/${id}.png`))).toString('base64')}`])))
  const base = { serveUrl: bundle, puppeteerInstance: browser, binariesDirectory, logLevel: 'error' }
  const us = seconds => seconds * 1_000_000
  const make = choices => {
    const count = choices.length
    const durationInFrames = count * period * fps
    const segments = choices.flatMap((preset, index) => ['first','second'].map((id, side) => ({
      id: `${id}-${index}`, material_id: id,
      source_timerange: { start: 0, duration: us(period / 2) }, target_timerange: { start: us((index + side / 2) * period), duration: us(period / 2) },
      clip: { alpha: 1, transform: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, flip: { horizontal: false, vertical: false } }, speed: 1, volume: 0,
      render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [],
      ...(side ? { transition_in: { id: preset.id, duration: preset.duration, from_segment_id: `first-${index}` } } : {})
    })))
    const project = { version: 1, id: 'transitions-preview', name: 'Video transitions', canvas_config: { width, height, ratio: 'original' }, duration: us(period * count), fps,
      materials: { videos: ['first', 'second'].map(id => ({ id, type: 'photo', path: '', width, height, duration: us(period / 2) })), audios: [], texts: [], codes: [], captions: [], textAnimations: [] },
      tracks: [{ id: 'picture', type: 'video', name: 'Picture', attribute: 0, flag: 0, render_index: 0, segments }] }
    return { ...base, inputProps: { project, width, height, fps, durationInFrames, fallbackFont: '', fonts: {}, assets, codes: {}, layerAssets: {}, registryFonts: [], captions: {}, captionFonts: {}, textAnimations: {}, textAnimationFonts: {} } }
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
          const cut = period * fps / 2
          const half = Math.ceil(preset.duration * fps / 2) + 1
          const frame = cut + Math.round((index - 4) / 4 * half)
          const image = await renderStill({ ...common, composition, imageFormat: 'png', frame: position * period * fps + frame, scale: .5 })
          const cell = await sharp(image.buffer).resize(288, 164, { fit: 'contain', background: '#000000' }).png().toBuffer()
          const left = index % 3 * 288, top = Math.floor(index / 3) * 184
          const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${((frame - cut) / fps).toFixed(2)} s from cut</text></svg>`)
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
