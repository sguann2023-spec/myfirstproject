/**
 * 为 caption-template 预生成 3×3 JPG 九宫格预览（每模板一张，9 帧采样 contact sheet）。
 *
 * 输入：resources/caption-templates/bundle（先跑 pnpm run build:caption-templates）
 * 输出：resources/caption-templates/previews/<template_id>.jpg  720×405，9 格，每格 240×135
 *
 * 每格左上角烘焙采样时间标签（t=0.00s … t=2.97s），便于逐帧对照动作相位。
 *
 * 用法：
 *   node util/build-caption-template-previews.mjs                 # 全量，跳过已存在
 *   node util/build-caption-template-previews.mjs --force         # 全量重生成
 *   node util/build-caption-template-previews.mjs --name=karaoke --limit=3
 */
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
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
const FPS = 30
const DURATION_FRAMES = 90
const SAMPLE_FRAMES = [0, 11, 22, 33, 44, 55, 66, 77, 89]
const SAMPLE_TEXT = '你好，这是逐字动画字幕。'

const bundleDir = path.join(root, 'resources/caption-templates/bundle')
const previewsDir = path.join(root, 'resources/caption-templates/previews')
const fontsDir = path.join(root, 'resources/fonts')
if (!fs.existsSync(path.join(bundleDir, 'index.html'))) {
  console.error('Caption bundle missing. Run: pnpm run build:caption-templates')
  process.exit(1)
}

// model/fonts/catalog 是纯 TS（只依赖 zod），esbuild 打成临时 ESM 供脚本复用，避免复制样式默认值。
const helperOut = path.join(os.tmpdir(), `caption-preview-helper-${process.pid}.mjs`)
await esbuild.build({
  stdin: {
    contents: `export * from ${JSON.stringify(path.join(root, 'src/main/mcpServers/caption-templates/model.ts'))};\nexport { resolveCaptionFont } from ${JSON.stringify(path.join(root, 'src/main/mcpServers/caption-templates/fonts.ts'))};`,
    resolveDir: root,
    loader: 'ts'
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: helperOut,
  logLevel: 'silent'
})
const { TEMPLATES, resolveCaptionStyle, prepareCaptionPages, resolveCaptionFont } = await import(helperOut)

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

const fontServers = new Map()
async function fontUrl(font) {
  if (fontServers.has(font.id)) return fontServers.get(font.id).url
  const server = http.createServer((req, res) => {
    fs.createReadStream(font.filePath).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/font${path.extname(font.filePath)}`
  fontServers.set(font.id, { url, server })
  return url
}

function sampleCues() {
  const chars = [...SAMPLE_TEXT]
  const start = 200
  const end = 2800
  const step = (end - start) / chars.length
  return [{
    text: SAMPLE_TEXT,
    start_ms: start,
    end_ms: end,
    words: chars.map((text, i) => ({
      text,
      start_ms: Math.round(start + i * step),
      end_ms: Math.round(start + (i + 1) * step)
    }))
  }]
}

function labelSvg(seconds) {
  return Buffer.from(`<svg width="${CELL_W}" height="${CELL_H}"><rect x="0" y="0" width="86" height="20" fill="black" opacity="0.65"/><text x="6" y="14" font-family="monospace" font-size="12" fill="white">t=${seconds.toFixed(2)}s</text></svg>`)
}

await fsp.mkdir(previewsDir, { recursive: true })
const browser = await openBrowser('chrome', { browserExecutable: browserExecutable(), logLevel: 'error' })
const binaries = binariesDirectory()
const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'caption-previews-'))
let done = 0
let totalBytes = 0
try {
  for (const template of TEMPLATES) {
    if (NAMES.length && !NAMES.includes(template.id)) continue
    if (LIMIT && done >= LIMIT) break
    const out = path.join(previewsDir, `${template.id}.jpg`)
    if (fs.existsSync(out) && !FORCE) continue
    const style = resolveCaptionStyle(template.id, {})
    const font = await resolveCaptionFont(style.font_id, fontsDir)
    const { pages } = prepareCaptionPages(sampleCues(), DURATION_FRAMES / FPS * 1000, style.max_tokens_per_page)
    const props = {
      templateId: template.id,
      pages,
      style,
      videoSrc: null,
      font: { id: font.id, family: font.family, src: await fontUrl(font) },
      width: 640,
      height: 360,
      fps: FPS,
      durationInFrames: DURATION_FRAMES
    }
    const common = { serveUrl: bundleDir, inputProps: props, puppeteerInstance: browser, binariesDirectory: binaries, logLevel: 'error', timeoutInMilliseconds: 60_000 }
    const composition = await selectComposition({ ...common, id: 'CaptionTemplate' })
    const cells = []
    for (let i = 0; i < SAMPLE_FRAMES.length; i++) {
      const frame = SAMPLE_FRAMES[i]
      const still = path.join(tmpDir, `${template.id}-${i}.png`)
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
    console.log(`${template.id}.jpg ${(size / 1024).toFixed(1)} KB`)
  }
} finally {
  await browser.close({ silent: true }).catch(() => undefined)
  for (const { server } of fontServers.values()) await new Promise((resolve) => server.close(resolve))
  await fsp.rm(tmpDir, { recursive: true, force: true })
  await fsp.unlink(helperOut).catch(() => undefined)
}
console.log(`previews generated: ${done}, total ${(totalBytes / 1024 / 1024).toFixed(2)} MB, avg ${(totalBytes / Math.max(done, 1) / 1024).toFixed(1)} KB`)