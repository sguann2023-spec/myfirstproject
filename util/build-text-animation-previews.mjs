/**
 * 为 text-animation 预生成 3×3 JPG 九宫格预览（每个动画一张，9 帧采样 contact sheet）。
 *
 * 输入：resources/text-animation/bundle（先跑 pnpm run build:text-animation）
 * 输出：resources/text-animation/previews/<animation_id>.jpg  720×405，9 格，每格 240×135
 *
 * 每格左上角烘焙采样时间标签（t=0.00s …），便于逐帧对照动作相位。
 *
 * 用法：
 *   node util/build-text-animation-previews.mjs                 # 全量，跳过已存在
 *   node util/build-text-animation-previews.mjs --force         # 全量重生成
 *   node util/build-text-animation-previews.mjs --name=in-ref14,loop-wave --limit=3
 */
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer'

const nodeRequire = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const viteRequire = createRequire(nodeRequire.resolve('vite'))
const esbuild = viteRequire('esbuild')

const FORCE = process.argv.includes('--force')
const LIMIT = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1] || 0)
const NAMES = process.argv
  .filter((a) => a.startsWith('--name='))
  .flatMap((a) => a.slice('--name='.length).split(','))
  .map((s) => s.trim())
  .filter(Boolean)

const CELL_W = 240
const CELL_H = 135
const COLS = 3
const ROWS = 3
const SAMPLES = COLS * ROWS
const FPS = 30
const WIDTH = 640
const HEIGHT = 360
const SAMPLE_TEXT = '文字动画预览'
const DEFAULT_FONT_ID = 'noto-sans-cjk-sc'

const bundleDir = path.join(root, 'resources/text-animation/bundle')
const previewsDir = path.join(root, 'resources/text-animation/previews')
if (!fs.existsSync(path.join(bundleDir, 'index.html'))) {
  console.error('Text animation bundle missing. Run: pnpm run build:text-animation')
  process.exit(1)
}

// catalog/model/timing 是纯 TS，esbuild 打成临时 ESM 供脚本复用，避免复制动画表和抽帧规则。
const helperOut = path.join(os.tmpdir(), `text-animation-preview-helper-${process.pid}.mjs`)
await esbuild.build({
  stdin: {
    contents: `export * from ${JSON.stringify(path.join(root, 'src/main/mcpServers/text-animations/catalog/index.ts'))};
export * from ${JSON.stringify(path.join(root, 'src/main/mcpServers/text-animations/model.ts'))};
export * from ${JSON.stringify(path.join(root, 'src/main/mcpServers/text-animations/timing.ts'))};`,
    resolveDir: root,
    loader: 'ts'
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: helperOut,
  logLevel: 'silent'
})
const { TEXT_ANIMATIONS, resolveTextStyle, cueFrames } = await import(helperOut)

function browserExecutable() {
  const configured = process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE
  if (configured && fs.existsSync(configured)) return configured
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((r) => path.join(r, 'Google/Chrome/Application/chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  const found = candidates.find((c) => fs.existsSync(c))
  if (!found) throw new Error('Local Chrome/Chromium required; set CAPTION_TEMPLATE_BROWSER_EXECUTABLE')
  return found
}

function binariesDirectory() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null
  const pkg = process.platform === 'darwin' ? `@remotion/compositor-darwin-${process.arch}` : '@remotion/compositor-win32-x64-msvc'
  const rendererRequire = createRequire(nodeRequire.resolve('@remotion/renderer'))
  return rendererRequire(pkg).dir
}

function labelSvg(seconds) {
  return Buffer.from(`<svg width="${CELL_W}" height="${CELL_H}"><rect x="0" y="0" width="86" height="20" fill="black" opacity="0.65"/><text x="6" y="14" font-family="monospace" font-size="12" fill="white">t=${seconds.toFixed(2)}s</text></svg>`)
}

/** 该动画所在相位的 9 个采样帧：入场从第 0 帧到定格帧，出场从退场起点到末帧，循环覆盖一个周期。 */
function sampleFrames(preset) {
  const holdMs = 500
  const endMs = preset.category === 'loop' ? Math.max(1200, preset.duration_ms + 300) : preset.duration_ms + holdMs
  const segment = { text: SAMPLE_TEXT, start_ms: 0, end_ms: endMs, animations: { [preset.category]: preset.id } }
  const { first, frames, inFrames, outFrames } = cueFrames(segment, FPS)
  let start = 0
  let count = inFrames
  if (preset.category === 'out') {
    start = frames - outFrames
    count = outFrames
  } else if (preset.category === 'loop') {
    count = Math.max(1, Math.round(preset.duration_ms * FPS / 1000))
  }
  const points = new Set()
  for (let i = 0; i < SAMPLES; i++) {
    points.add(start + Math.round((count - 1) * i / (SAMPLES - 1)))
  }
  const frames9 = [...points].sort((a, b) => a - b)
  return {
    segment,
    durationInFrames: Math.ceil(endMs * FPS / 1000),
    frames: frames9.map((local) => first + Math.max(0, Math.min(local, frames - 1)))
  }
}

await fsp.mkdir(previewsDir, { recursive: true })
const browser = await openBrowser('chrome', { browserExecutable: browserExecutable(), logLevel: 'error' })
const binaries = binariesDirectory()
const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'text-animation-previews-'))
let done = 0
let totalBytes = 0
try {
  for (const preset of TEXT_ANIMATIONS) {
    if (NAMES.length && !NAMES.includes(preset.id)) continue
    if (LIMIT && done >= LIMIT) break
    const out = path.join(previewsDir, `${preset.id}.jpg`)
    if (fs.existsSync(out) && !FORCE) continue
    const { segment, durationInFrames, frames } = sampleFrames(preset)
    const props = {
      segments: [segment],
      style: resolveTextStyle({ font_size: 64, position_x: 0.5, position_y: 0.5 }),
      font: { id: DEFAULT_FONT_ID, family: 'Noto Sans CJK SC', src: null },
      videoSrc: null,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS,
      durationInFrames
    }
    const common = { serveUrl: bundleDir, inputProps: props, puppeteerInstance: browser, binariesDirectory: binaries, logLevel: 'error', timeoutInMilliseconds: 60_000 }
    const composition = await selectComposition({ ...common, id: 'TextAnimation' })
    const cells = []
    for (let i = 0; i < frames.length; i++) {
      const frame = Math.min(frames[i], composition.durationInFrames - 1)
      const still = path.join(tmpDir, `${preset.id}-${i}.png`)
      await renderStill({ ...common, composition, output: still, imageFormat: 'png', frame })
      const cell = await sharp(still).resize(CELL_W, CELL_H, { fit: 'cover' }).toBuffer()
      cells.push({ input: cell, left: (i % COLS) * CELL_W, top: Math.floor(i / COLS) * CELL_H })
      cells.push({ input: labelSvg(frame / FPS), left: (i % COLS) * CELL_W, top: Math.floor(i / COLS) * CELL_H })
      await fsp.unlink(still)
    }
    await sharp({ create: { width: CELL_W * COLS, height: CELL_H * ROWS, channels: 3, background: '#101010' } })
      .composite(cells)
      .jpeg({ quality: 82 })
      .toFile(out)
    const size = fs.statSync(out).size
    totalBytes += size
    done++
    console.log(`${preset.id}.jpg ${(size / 1024).toFixed(1)} KB`)
  }
} finally {
  await browser.close({ silent: true }).catch(() => undefined)
  await fsp.rm(tmpDir, { recursive: true, force: true })
  await fsp.unlink(helperOut).catch(() => undefined)
}
console.log(`previews generated: ${done}, total ${(totalBytes / 1024 / 1024).toFixed(2)} MB, avg ${(totalBytes / Math.max(done, 1) / 1024).toFixed(1)} KB`)
