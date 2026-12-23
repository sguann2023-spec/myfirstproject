// Offline only. Example: node util/render-effect-proof.mjs --root=.zcode/artifacts/reference-check.bKZPw0 --group=transition --out-dir=/tmp/cut-proof --ids=1,2
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { openBrowser, renderFrames, selectComposition } from '@remotion/renderer'
import sharp from 'sharp'
import { captureWindow } from '../src/main/mcpServers/vectcut-project/capture-window.cjs'

const require = createRequire(import.meta.url)
const bundle = fileURLToPath(new URL('../resources/vectcut-project/bundle/', import.meta.url))
const { values } = parseArgs({ options: {
  root: { type: 'string' }, group: { type: 'string' }, 'out-dir': { type: 'string' }, ids: { type: 'string' }, anchors: { type: 'string' }
} })
const { group, ids } = values
if (!values.root || !values['out-dir'] || !['scene', 'character', 'transition'].includes(group)) {
  throw new Error('Usage: node util/render-effect-proof.mjs --root=<path> --group=scene|character|transition --out-dir=<new path> [--ids=1,2]')
}
const root = path.resolve(values.root), outDir = path.resolve(values['out-dir'])
const cuts = group === 'transition'
const width = 720, height = 1280, fps = 30, scale = .25, slot = 90, duration = 3_000_000
const raw = { width: width * scale, height: height * scale, channels: 3 }
const frameBytes = raw.width * raw.height * raw.channels
const offsets = cuts ? [-11, -8, -5, -2, 0, 2, 5, 8, 11] : Array.from({ length: 9 }, (_, i) => Math.round((slot - 1) * i / 8))
const readJson = async file => JSON.parse(await fs.readFile(path.join(root, 'native', file), 'utf8'))
const plan = await readJson('plan.json'), state = await readJson('state.json')
const names = plan.selection?.[group], directory = state.groups?.[group]?.result_directory
if (!Array.isArray(names) || !names.length || !directory || !/^[\w-]+$/.test(directory)) throw new Error(`Missing ${group} selection or native result directory`)
const nativeFile = path.join(root, 'native', directory, `${group}.mp4`)
const videoFile = path.join(root, 'video/source.mp4'), photoFile = path.join(root, 'photo/source.png')
const clipCount = names.length + Number(cuts)

function selectPresets() {
  // Load only the local model in memory; never rebuild or modify the Remotion bundle.
  require('ts-node').register({ transpileOnly: true, skipProject: true, compilerOptions: {
    target: 'ES2021', module: 'CommonJS', moduleResolution: 'node', esModuleInterop: true, resolveJsonModule: true, jsx: 'react-jsx'
  } })
  const key = cuts ? 'VIDEO_TRANSITION_CANDIDATES' : 'VIDEO_EFFECT_CANDIDATES'
  const model = require(`../src/main/mcpServers/video-${cuts ? 'transitions' : 'effects'}/model.ts`)
  if (!Array.isArray(model[key])) throw new Error(`Missing ${key} in local model.ts`)
  const requested = ids === undefined ? null : ids.split(',').map(Number)
  if (requested && (!/^\d+(,\d+)*$/.test(ids) || requested.some(n => n < 1 || n > names.length))) {
    throw new Error(`--ids must be comma-separated one-based ${group} indices (1-${names.length})`)
  }
  const selected = new Map()
  for (const { id, name, category, anchor, reference_index: n } of model[key]) {
    if (!Number.isInteger(n) || n < 1 || (requested && !requested.includes(n))) continue
    if (!cuts && (category ? category !== group : names[n - 1] !== name)) continue
    if (names[n - 1] !== name) throw new Error(`Wrong reference for ${id}: ${group} ${n} is ${names[n - 1]}, not ${name}`)
    if (selected.has(n)) throw new Error(`Duplicate ${group} reference_index ${n}`)
    selected.set(n, { id, name, anchor, reference_index: n })
  }
  const missing = requested?.filter(n => !selected.has(n))
  if (missing?.length) throw new Error(`No indexed local ${group} candidate for ${missing.join(',')}`)
  if (!selected.size) throw new Error(`No indexed local candidates for ${group}`)
  return [...selected.values()].sort((a, b) => a.reference_index - b.reference_index)
}

// Measurements are in the original 720x1280 video, not in the scaled proof.
const faceAnchors = values.anchors ? JSON.parse(await fs.readFile(path.resolve(values.anchors), 'utf8')) : [
  [0,355,477,0], [5,351,478,0], [10,351,478,0], [15,352,478,0], [20,352,479,0],
  [25,352,479,0], [30,353,480,0], [35,355,480,0], [40,363,481,2], [45,378,483,6],
  [50,400,491,10], [55,425,499,15], [60,449,509,20], [65,470,517,26], [70,481,524,26],
  [75,490,528,26], [80,497,529,26], [85,496,531,26], [89,494,533,26]
].map(([frame, x, y, rotation]) => ({ time: frame / fps, x: (x - 2) / width, y: (y - 9) / height, scale: 1, rotation }))

// Preserve the native timeline even for sparse --ids. Append a clean video, or video/photo/video
// for the two hard-cut directions. No effect or transition is attached to these control clips.
function samples(n) {
  const origin = (cuts ? n : n - 1) * slot
  const clean = (clipCount + (cuts ? (n % 2 ? 1 : 2) : 0)) * slot
  return offsets.map(offset => ({ offset, frame: origin + offset, control: clean + offset }))
}

function inputProps(presets, assets, photo) {
  const byIndex = new Map(presets.map(p => [p.reference_index, p]))
  const segments = Array.from({ length: clipCount + (cuts ? 3 : 1) }, (_, i) => {
    const position = i < clipCount ? i : i - clipCount
    const preset = i < clipCount ? byIndex.get(cuts ? i : i + 1) : null
    const segment = {
      id: `clip-${i}`, material_id: cuts && position % 2 ? 'photo' : 'video',
      source_timerange: { start: 0, duration }, target_timerange: { start: i * duration, duration },
      clip: { alpha: 1, transform: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, flip: { horizontal: false, vertical: false } },
      speed: 1, volume: 0, render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: []
    }
    if (preset && cuts) segment.transition_in = { id: preset.id, duration: .8, from_segment_id: `clip-${i - 1}` }
    else if (preset) segment.video_effects = [{ id: preset.id, start: 0, x: .48, y: .52, scale: 1, intensity: 1,
      ...(preset.anchor === 'face' ? { anchors: faceAnchors } : {}) }]
    return segment
  })
  const videos = [{ id: 'video', type: 'video', path: '', width, height, duration }]
  if (cuts) videos.push({ id: 'photo', type: 'photo', path: '', width: photo.width, height: photo.height, duration })
  const project = {
    version: 1, id: 'effect-proof', name: group, canvas_config: { width, height, ratio: 'original' }, duration: segments.length * duration, fps,
    materials: { videos, audios: [], texts: [], codes: [], captions: [], textAnimations: [] },
    tracks: [{ id: 'picture', type: 'video', name: 'Picture', attribute: 0, flag: 0, render_index: 0, segments }]
  }
  return { project, width, height, fps, durationInFrames: segments.length * slot, assets, fallbackFont: '', fonts: {}, codes: {},
    layerAssets: {}, registryFonts: [], captions: {}, captionFonts: {}, textAnimations: {}, textAnimationFonts: {} }
}

async function localChrome() {
  const paths = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32' ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map(p => path.join(p, 'Google/Chrome/Application/chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  for (const bin of [process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE, ...paths]) {
    if (bin && await fs.access(bin).then(() => true, () => false)) return bin
  }
  throw new Error('Local Chrome or Chromium required; set CAPTION_TEMPLATE_BROWSER_EXECUTABLE')
}

async function renderLocal(presets, browserExecutable) {
  // OffthreadVideo fetches a complete MP4 through its compositor. Serve only these two local
  // buffers over loopback, never the reference directory or the remote URLs recorded in the plan.
  const video = await fs.readFile(videoFile), photo = cuts ? await fs.readFile(photoFile) : null
  const token = randomUUID()
  const server = createServer((req, res) => {
    const isVideo = req.url === `/${token}/source.mp4`
    const data = isVideo ? video : req.url === `/${token}/source.png` ? photo : null
    if (!data || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': isVideo ? 'video/mp4' : 'image/png', 'Content-Length': data.length, 'Access-Control-Allow-Origin': '*' })
    res.end(req.method === 'HEAD' ? undefined : data)
  })
  const rendererRequire = createRequire(require.resolve('@remotion/renderer'))
  const binariesDirectory = process.platform === 'darwin' ? rendererRequire(`@remotion/compositor-darwin-${process.arch}`).dir
    : process.platform === 'win32' ? rendererRequire('@remotion/compositor-win32-x64-msvc').dir : undefined
  let browser
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = `http://127.0.0.1:${server.address().port}/${token}`
    const assets = { video: `${base}/source.mp4`, ...(cuts ? { photo: `${base}/source.png` } : {}) }
    browser = await openBrowser('chrome', { browserExecutable, chromiumOptions: captureWindow(width, height), logLevel: 'error' })
    const common = { serveUrl: bundle, browserExecutable, puppeteerInstance: browser, binariesDirectory, logLevel: 'error',
      inputProps: inputProps(presets, assets, photo && await sharp(photo).metadata()) }
    const composition = await selectComposition({ ...common, id: 'VectCutProject' })
    const frames = [...new Set(presets.flatMap(p => samples(p.reference_index).flatMap(s => [s.frame, s.control])))].sort((a, b) => a - b)
    const images = new Map()
    // One browser and one render pass, sampling the exact 30 fps ordinals without a lossy intermediate.
    await renderFrames({ ...common, composition, frames, scale, muted: true, concurrency: 4, outputDir: null, imageFormat: 'png',
      onBrowserLog: entry => {
        if (entry.text.includes('Using fallback visual layer')) console.warn(entry.text)
      },
      onStart: () => console.log(`Rendering ${frames.length} frames for ${presets.length} ${group} presets`),
      onFrameUpdate: count => { if (count % 90 === 0) console.log(`Rendered ${count}/${frames.length}`) },
      onFrameBuffer: (buffer, frame) => { images.set(frame, buffer) }
    })
    if (frames.some(frame => !images.has(frame))) throw new Error('Incomplete local frame capture')
    return images
  } finally {
    server.close()
    server.closeAllConnections()
    await browser?.close({ silent: true })
  }
}

function checkVideo(file, expectedFrames, exact) {
  const { streams: [stream] } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate,nb_frames', '-of', 'json', file], { encoding: 'utf8' }))
  if (!stream || stream.width !== width || stream.height !== height || stream.avg_frame_rate !== `${fps}/1` || stream.r_frame_rate !== `${fps}/1` ||
    !(exact ? Number(stream.nb_frames) === expectedFrames : Number(stream.nb_frames) >= expectedFrames)) {
    throw new Error(`Expected ${width}x${height} at ${fps} fps, ${exact ? '' : 'at least '}${expectedFrames} frames: ${file}`)
  }
}

// Decode once in presentation order, with neither approximate seeks nor frame-rate conversion.
async function* nativeFrames(frames) {
  const select = frames.map(frame => `eq(n\\,${frame})`).join('+')
  const ffmpeg = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file', '-i', nativeFile, '-map', '0:v:0',
    '-vf', `select=${select},scale=${raw.width}:${raw.height}:flags=area`, '-frames:v', String(frames.length), '-fps_mode', 'passthrough',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const closed = once(ffmpeg, 'close')
  let buffer = Buffer.allocUnsafe(frameBytes), used = 0, count = 0
  try {
    for await (const chunk of ffmpeg.stdout) {
      let position = 0
      while (position < chunk.length) {
        const bytes = chunk.copy(buffer, used, position)
        position += bytes
        used += bytes
        if (used === frameBytes) {
          count++
          yield buffer
          buffer = Buffer.allocUnsafe(frameBytes)
          used = 0
        }
      }
    }
    const [status] = await closed
    if (status !== 0 || used || count !== frames.length) throw new Error(`Native decode failed: ${count}/${frames.length} frames (exit ${status})`)
  } finally {
    if (ffmpeg.exitCode === null) ffmpeg.kill()
  }
}

const round = n => Number(n.toFixed(5))
const mean = (rows, key) => round(rows.reduce((sum, row) => sum + row[key], 0) / rows.length)
function compare(native, local, control) {
  let error = 0, baseline = 0, change = 0, nativeArea = 0, localArea = 0, overlap = 0
  for (let i = 0; i < frameBytes; i += 3) {
    let a = 0, b = 0
    for (let j = i; j < i + 3; j++) {
      error += Math.abs(native[j] - local[j])
      a += Math.abs(native[j] - control[j])
      b += Math.abs(local[j] - control[j])
    }
    baseline += a
    change += b
    if (a > 3 * 24) nativeArea++
    if (b > 3 * 24) localArea++
    if (a > 3 * 24 && b > 3 * 24) overlap++
  }
  const union = nativeArea + localArea - overlap
  return { mae: round(error / frameBytes), no_effect_mae: round(baseline / frameBytes), local_change_mae: round(change / frameBytes),
    native_area: round(nativeArea * 3 / frameBytes), local_area: round(localArea * 3 / frameBytes), change_iou: union ? round(overlap / union) : null }
}

async function rgb(png) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.width !== raw.width || info.height !== raw.height || info.channels !== 3) throw new Error('Unexpected local frame dimensions')
  return data
}

async function writeProof(preset, native, images) {
  const number = String(preset.reference_index).padStart(3, '0'), file = `${number}.jpg`
  const cells = [], rows = [], gap = 3, margin = 86, top = 60
  const sheetWidth = margin + offsets.length * (raw.width + gap), sheetHeight = top + 2 * (raw.height + gap)
  const text = (x, y, value) => `<text x="${x}" y="${y}">${String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</text>`
  let labels = text(10, top + raw.height / 2, 'Native') + text(10, top + raw.height * 1.5, 'Remotion')
  for (const [i, { offset, frame, control }] of samples(preset.reference_index).entries()) {
    const local = await rgb(images.get(frame)), clean = await rgb(images.get(control))
    const left = margin + i * (raw.width + gap)
    rows.push({ offset, frame, ...compare(native[i], local, clean) })
    cells.push({ input: native[i], raw, left, top }, { input: local, raw, left, top: top + raw.height + gap })
    labels += text(left + 6, top - 9, `${cuts ? 'cut ' : 'frame '}${cuts && offset >= 0 ? '+' : ''}${offset}   |   ${frame}`)
  }
  const mae = mean(rows, 'mae'), noEffect = mean(rows, 'no_effect_mae'), localChange = mean(rows, 'local_change_mae')
  const title = `${group} ${number}   ${preset.name}   ${preset.id}     |     RGB MAE ${mae.toFixed(2)}    no effect ${noEffect.toFixed(2)}`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}" height="${sheetHeight}"><g font-family="sans-serif" font-size="14" fill="#f0f2f6">${text(10, 22, title)}${labels}</g></svg>`
  await sharp({ create: { width: sheetWidth, height: sheetHeight, channels: 3, background: '#171a24' } })
    .composite([...cells, { input: Buffer.from(svg), top: 0, left: 0 }]).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(path.join(outDir, file))
  console.log(`${file} ${preset.name} MAE ${mae} vs ${noEffect}${localChange === 0 ? ' (no visible local change)' : ''}`)
  return { ...preset, file, mae, no_effect_mae: noEffect, local_change_mae: localChange,
    relative_improvement: noEffect ? round(1 - mae / noEffect) : null, frames: rows }
}

const presets = selectPresets()
await fs.access(path.join(bundle, 'index.html'))
const browserExecutable = await localChrome()
checkVideo(nativeFile, clipCount * slot, true)
checkVideo(videoFile, slot, false)
if (cuts) await fs.access(photoFile)
await fs.mkdir(path.dirname(outDir), { recursive: true })
await fs.mkdir(outDir)
const images = await renderLocal(presets, browserExecutable)
const results = []
let batch = []
for await (const frame of nativeFrames(presets.flatMap(p => samples(p.reference_index).map(s => s.frame)))) {
  batch.push(frame)
  if (batch.length === offsets.length) {
    results.push(await writeProof(presets[results.length], batch, images))
    batch = []
  }
}
const report = {
  group, selection_count: names.length, rendered_count: results.length, fps, width, height, scale, slot_frames: slot, offsets,
  native_file: nativeFile, bundle, ...(cuts ? { transition_seconds: .8 } : {}),
  alignment: `Zero-based native and local frame = (reference_index ${cuts ? '' : '- 1 '}) * ${slot} + offset. Controls are matched Remotion ${cuts ? 'hard cuts in the same direction' : 'untreated video frames'}.`,
  metrics: 'RGB MAE (0-255) before JPG compression: mae = native vs local, no_effect_mae = native vs control, local_change_mae = local vs control. Relative improvement = 1 - mae/no_effect_mae. Areas are fractions where mean channel change vs control exceeds 24; change_iou is mask intersection/union. Diagnostics only, not a fidelity verdict.',
  presets: results
}
await fs.writeFile(path.join(outDir, 'diagnostics.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' })
console.log(`Wrote ${results.length} proofs and diagnostics.json to ${outDir}`)
