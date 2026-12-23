import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import sharp from 'sharp'

const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('vite'))('esbuild')
const root = fileURLToPath(new URL('../', import.meta.url))
const resources = path.join(root, 'resources')
const bundle = path.join(resources, 'vectcut-project', 'bundle')
const dir = path.join(resources, 'media-animation')
const previews = path.join(dir, 'previews')
const demo = path.join(dir, 'demo.png')
const width = 480
const height = 270
const fps = 30
const cellW = 240
const cellH = 135
const flags = new Set(process.argv.slice(2))
const filter = [...flags].filter((flag) => flag.startsWith('--id=')).map((flag) => flag.slice(5))
const reelArg = [...flags].find((flag) => flag.startsWith('--reel-dir='))
const reelDir = reelArg ? path.resolve(reelArg.slice('--reel-dir='.length)) : undefined
const demoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 480 270">
  <defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#93afd0" opacity=".28"/></pattern></defs>
  <rect width="480" height="270" fill="#173052"/>
  <rect width="480" height="270" fill="url(#grid)"/>
  <rect x="14" y="14" width="452" height="242" rx="12" fill="none" stroke="#90bad7" stroke-width="2"/>
  <path d="M18 78V18H88 M388 252h74v-63" fill="none" stroke="#f2cd57" stroke-width="6"/>
  <path d="M105 216l67-113 55 66 49-38 74 85z" fill="#45baae"/>
  <path d="M135 216l53-64 35 33 50-29 76 60z" fill="#276d92"/>
  <circle cx="315" cy="104" r="30" fill="#ff9a74"/>
  <path d="M225 135h30m-15-15v30" stroke="#fff" stroke-width="3"/>
  <g font-family="sans-serif" font-weight="bold" font-size="22" fill="#fff"><text x="44" y="54">A</text><text x="419" y="53">B</text><text x="37" y="232">C</text><text x="423" y="224">D</text></g>
  <path d="M351 205h40m-10-10 10 10-10 10" fill="none" stroke="#fff" stroke-width="3"/>
</svg>`

await fs.mkdir(previews, { recursive: true })
await sharp(Buffer.from(demoSvg)).png().toFile(demo)
if (flags.has('--demo-only')) process.exit(0)
await fs.access(path.join(bundle, 'index.html'))

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'media-animation-preview-'))
let browser
try {
  const script = path.join(tmp, 'helpers.mjs')
  const fromRoot = (file) => JSON.stringify(path.join(root, 'src/main/mcpServers', file))
  await esbuild.build({
    stdin: {
      contents: `export * from ${fromRoot('media-animations/model.ts')}; export * from ${fromRoot('media-animations/timing.ts')}; export * from ${fromRoot('vectcut-project/model.ts')};`,
      resolveDir: root
    },
    bundle: true, platform: 'node', format: 'esm', outfile: script, logLevel: 'silent'
  })
  const { MEDIA_ANIMATIONS, animationPreviewWindow, emptyProject, identityClip, us } = await import(pathToFileURL(script).href)
  let executable
  for (const candidate of [
    process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE,
    ...(process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : process.platform === 'win32'
        ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((p) => path.join(p, 'Google/Chrome/Application/chrome.exe'))
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'])
  ]) {
    if (!candidate) continue
    try { await fs.access(candidate); executable = candidate; break } catch { /* try the next installation */ }
  }
  if (!executable) throw new Error('Local Chrome/Chromium required; set CAPTION_TEMPLATE_BROWSER_EXECUTABLE.')
  let binariesDirectory
  const rendererRequire = createRequire(require.resolve('@remotion/renderer'))
  if (process.platform === 'darwin') binariesDirectory = rendererRequire(`@remotion/compositor-darwin-${process.arch}`).dir
  if (process.platform === 'win32') binariesDirectory = rendererRequire('@remotion/compositor-win32-x64-msvc').dir
  browser = await openBrowser('chrome', { browserExecutable: executable, logLevel: 'error' })
  const url = 'data:image/png;base64,' + (await fs.readFile(demo)).toString('base64')
  const list = MEDIA_ANIMATIONS.filter((preset) => !filter.length || filter.includes(preset.id))
  if (!list.length || filter.some((id) => !list.some((preset) => preset.id === id))) throw new Error('Unknown --id (expected a canonical catalog ID)')
  if (reelDir) await fs.mkdir(reelDir)
  let count = 0
  const reel = []
  for (const preset of list) {
    const output = path.join(previews, `${encodeURIComponent(preset.id)}.jpg`)
    if (!reelDir && !flags.has('--force') && await fs.access(output).then(() => true, () => false)) continue
    const project = emptyProject('sample', width, height, fps, preset.name)
    const duration = 3
    const durationInFrames = duration * fps
    const animations = { [preset.category]: { id: preset.id } }
    const range = { start: 0, duration: us(duration) }
    const segment = { id: 'clip', material_id: 'demo', source_timerange: range, target_timerange: range,
      clip: identityClip(), volume: 1, speed: 1, render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [], media_animations: animations }
    project.materials.videos.push({ id: 'demo', type: 'photo', path: demo, duration: range.duration, width, height })
    project.tracks.push({ id: 'track', type: 'video', name: 'Demo', attribute: 0, flag: 0, render_index: 0, segments: [segment] })
    project.duration = range.duration
    const inputProps = { project, width, height, fps, durationInFrames, assets: { demo: url }, fallbackFont: '', fonts: {}, codes: {}, layerAssets: {}, registryFonts: [], captions: {}, captionFonts: {}, textAnimations: {}, textAnimationFonts: {} }
    const common = { serveUrl: bundle, inputProps, puppeteerInstance: browser, binariesDirectory, logLevel: 'error' }
    const composition = await selectComposition({ ...common, id: 'VectCutProject' })
    if (reelDir) {
      const file = `clip-${String(count + 1).padStart(3, '0')}.mp4`
      await renderMedia({ ...common, composition, codec: 'h264', crf: 19, pixelFormat: 'yuv420p', concurrency: 3, outputLocation: path.join(reelDir, file), muted: true })
      reel.push({ id: preset.id, name: preset.name, category: preset.category, fidelity: preset.fidelity, file, start_seconds: count * duration, end_seconds: (count + 1) * duration })
      count++
      console.log(`${preset.id}: ${file}`)
      continue
    }
    const { start, count: length } = animationPreviewWindow(animations, durationInFrames, fps, preset.category)
    const cells = []
    for (let i = 0; i < 9; i++) {
      const frame = start + Math.round((length - 1) * i / 8)
      const rendered = await renderStill({ ...common, composition, imageFormat: 'png', frame })
      const cell = await sharp(rendered.buffer).resize(cellW, cellH).toBuffer()
      const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cellW}" height="${cellH}"><rect x="0" y="0" width="88" height="21" fill="#141922"/><text x="7" y="15" font-size="12" font-family="monospace" fill="#ffffff">t=${(frame / fps).toFixed(2)}s</text></svg>`)
      const left = i % 3 * cellW
      const top = Math.floor(i / 3) * cellH
      cells.push({ input: cell, top, left }, { input: label, top, left })
    }
    await sharp({ create: { width: cellW * 3, height: cellH * 3, channels: 3, background: '#141922' } })
      .composite(cells).jpeg({ quality: 82 }).toFile(output)
    count++
    console.log(`${preset.id}: ${output}`)
  }
  if (reelDir) {
    await fs.writeFile(path.join(reelDir, 'index.json'), JSON.stringify(reel, null, 2) + '\n', { flag: 'wx' })
    await fs.writeFile(path.join(reelDir, 'concat.txt'), reel.map(item => `file '${item.file}'`).join('\n') + '\n', { flag: 'wx' })
  }
  console.log(`Wrote ${count} Remotion ${reelDir ? 'videos' : 'contact sheets'}`)
} finally {
  await browser?.close({ silent: true }).catch(() => undefined)
  await fs.rm(tmp, { recursive: true, force: true })
}
