import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
import CaptionTemplateServer from '../caption-template'
import { TEMPLATE_IDS, getCaptionTemplate } from '../caption-templates/catalog'
import { prepareCaptionPages, resolveCaptionStyle } from '../caption-templates/model'
import type { RenderProps, Cue } from '../caption-templates/model'
import { resolveCaptionFont } from '../caption-templates/fonts'
import { serveCaptionAssets } from '../caption-templates/runtime'
import { resolveFfmpegPath, resolveFfprobePath } from '../../utils/prepare-subtitle-audio'

const exec = promisify(execFile)
const cues: Cue[] = [
  { text: '字体测试', start_ms: 200, end_ms: 1400, words: [
    { text: '字', start_ms: 200, end_ms: 400 }, { text: '体', start_ms: 400, end_ms: 600 },
    { text: '测', start_ms: 600, end_ms: 800 }, { text: '试', start_ms: 800, end_ms: 1000 }
  ] },
  { text: '短句', start_ms: 1800, end_ms: 2600, words: [
    { text: '短', start_ms: 1800, end_ms: 2100 }, { text: '句', start_ms: 2100, end_ms: 2400 }
  ] }
]

async function pixels(input: string | Buffer) {
  return sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })
}
function changed(a: Buffer, b: Buffer) {
  let count = 0
  for (let i = 0; i < a.length; i += 3) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 12) count++
  return count
}
async function videoFrame(file: string, time: number) {
  const { stdout } = await exec(resolveFfmpegPath(), ['-v', 'error', '-ss', String(time), '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 })
  return (await pixels(stdout)).data
}

describe.runIf(process.env.CAPTION_TEMPLATE_MATRIX === '1')('Every registered caption preset: real render matrix', () => {
  let workspace: string
  let client: Client
  let server: CaptionTemplateServer
  let browser: Awaited<ReturnType<typeof openBrowser>>
  let assets: Awaited<ReturnType<typeof serveCaptionAssets>>
  let composition: Awaited<ReturnType<typeof selectComposition>>
  const results: Array<Record<string, unknown>> = []
  let baseProps: RenderProps
  const serveUrl = path.join(process.cwd(), 'resources/caption-templates/bundle')
  beforeAll(async () => {
    workspace = process.env.CAPTION_TEMPLATE_VALIDATION_DIR
      ? path.resolve(process.env.CAPTION_TEMPLATE_VALIDATION_DIR)
      : await fs.mkdtemp(path.join(os.tmpdir(), 'caption-matrix-'))
    await fs.mkdir(workspace, { recursive: true })
    const source = path.join(workspace, 'source.mp4')
    try { await fs.access(source) } catch {
      await exec(resolveFfmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x18202b:s=360x640:r=24:d=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source])
    }
    server = new CaptionTemplateServer(workspace)
    client = new Client({ name: 'caption-matrix', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
    const font = await resolveCaptionFont('dymon-handwriting', path.join(process.cwd(), 'resources/fonts'))
    assets = await serveCaptionAssets({ font: font.filePath })
    browser = await openBrowser('chrome', { browserExecutable: process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', logLevel: 'error' })
    baseProps = { templateId: 'basic', pages: prepareCaptionPages(cues, 3000, 12).pages, style: resolveCaptionStyle('basic'), videoSrc: null,
      font: { id: 'noto-sans-cjk-sc', family: 'Noto Sans CJK SC', src: null }, width: 360, height: 640, fps: 30, durationInFrames: 90 }
    composition = await selectComposition({ serveUrl, inputProps: baseProps, puppeteerInstance: browser, id: 'CaptionTemplate', logLevel: 'error' })
  })
  afterAll(async () => {
    await browser?.close({ silent: true })
    await assets?.close()
    await client?.close()
    await server?.mcpServer.close()
    if (!workspace) return
    const provider = process.env.CAPTION_TEMPLATE_MATRIX_GROUP || 'all'
    await fs.writeFile(path.join(workspace, `report-${provider}.json`), JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2))
    const posters = results.filter((row) => row.preview === 'passed')
    for (let start = 0; start < posters.length; start += 12) {
      const batch = posters.slice(start, start + 12)
      const cards: sharp.OverlayOptions[] = []
      for (let i = 0; i < batch.length; i++) {
        const x = i % 4 * 270, y = Math.floor(i / 4) * 510
        cards.push({ input: await sharp(batch[i].poster_path as string).resize(270, 480).toBuffer(), left: x, top: y })
        const label = Buffer.from(`<svg width="270" height="30"><rect width="270" height="30" fill="#202b38"/><text x="6" y="20" font-size="11" fill="white">${batch[i].template_id}</text></svg>`)
        cards.push({ input: label, left: x, top: y + 480 })
      }
      await sharp({ create: { width: 1080, height: Math.ceil(batch.length / 4) * 510, channels: 3, background: '#202b38' } }).composite(cards).png().toFile(path.join(workspace, `gallery-${provider}-${start / 12 + 1}.png`))
    }
    console.log(`Caption matrix artifacts: ${workspace}`)
  })
  const selected = TEMPLATE_IDS.filter((id) => !process.env.CAPTION_TEMPLATE_MATRIX_GROUP || getCaptionTemplate(id).provider === process.env.CAPTION_TEMPLATE_MATRIX_GROUP)
  it.each(selected)('%s: preview, video/audio, boundaries, fonts and deterministic frames', async (id) => {
    const row: Record<string, unknown> = { template_id: id, provider: getCaptionTemplate(id).provider }
    results.push(row)
    try {
      const preview = await client.callTool({ name: 'preview_caption_template', arguments: {
        template_id: id, text: '字体字幕动画测试', width: 360, height: 640, duration_seconds: 2,
        style: { font_id: 'dymon-handwriting', font_size: 32 }
      } }, undefined, { timeout: 180_000 }) as CallToolResult
      expect(preview.isError, JSON.stringify(preview.content)).not.toBe(true)
      const previewData = preview.structuredContent as { output_path: string; poster_path: string; font_id: string }
      expect(previewData.font_id).toBe('dymon-handwriting')
      expect((await fs.stat(previewData.output_path)).size).toBeGreaterThan(1000)
      const poster = await pixels(previewData.poster_path)
      expect(poster.info).toMatchObject({ width: 360, height: 640 })
      expect((await sharp(previewData.poster_path).stats()).channels.some((channel) => channel.stdev > 3)).toBe(true)
      row.preview = 'passed'; row.poster_path = previewData.poster_path; row.preview_path = previewData.output_path

      const video = await client.callTool({ name: 'render_caption_template', arguments: {
        template_id: id, video_path: 'source.mp4', fps: 12, captions: cues,
        style: { font_id: 'huninn', font_size: 32 }
      } }, undefined, { timeout: 180_000 }) as CallToolResult
      expect(video.isError, JSON.stringify(video.content)).not.toBe(true)
      const videoData = video.structuredContent as { output_path: string; font_id: string; timing: string }
      expect(videoData.font_id).toBe('huninn')
      expect(videoData.timing).toBe('provided')
      const probe = JSON.parse((await exec(resolveFfprobePath(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', videoData.output_path])).stdout)
      expect(probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'video')).toMatchObject({ width: 360, height: 640, codec_name: 'h264' })
      expect(probe.streams.some((stream: { codec_type: string }) => stream.codec_type === 'audio')).toBe(true)
      expect(Number(probe.format.duration)).toBeCloseTo(3, 1)
      const before = await videoFrame(videoData.output_path, 0.05)
      expect(changed(before, await videoFrame(videoData.output_path, 0.9))).toBeGreaterThan(50)
      expect(changed(before, await videoFrame(videoData.output_path, 1.5))).toBeLessThan(30)
      expect(changed(before, await videoFrame(videoData.output_path, 2.9))).toBeLessThan(30)
      row.video = 'passed'; row.video_path = videoData.output_path

      const props = { ...baseProps, templateId: id, style: resolveCaptionStyle(id, { font_size: 32 }) }
      const still = async (inputProps: RenderProps, frame: number) => {
        // selectComposition resolves props; update them as well as inputProps for each case.
        const result = await renderStill({ serveUrl, composition: { ...composition, props: inputProps }, inputProps, frame, puppeteerInstance: browser, imageFormat: 'png', logLevel: 'error' })
        return result.buffer!
      }
      const noto = await still(props, 27)
      const selectedFont = { ...props, font: { id: 'dymon-handwriting', family: 'Dymon', src: assets.urls.font } }
      const selectedImage = await still(selectedFont, 27)
      expect(changed((await pixels(noto)).data, (await pixels(selectedImage)).data)).toBeGreaterThan(50)
      await still(selectedFont, 9)
      const repeated = await still(selectedFont, 27)
      expect(repeated.equals(selectedImage)).toBe(true)
      const longProps = { ...selectedFont, durationInFrames: 150, pages: prepareCaptionPages([{ text: '这是一段用于检查中文长句分页和字体显示的测试字幕 Hello 世界', start_ms: 200, end_ms: 4800 }], 5000, 8).pages }
      const longImage = await renderStill({ serveUrl, composition: { ...composition, durationInFrames: 150, props: longProps }, inputProps: longProps, frame: 84, puppeteerInstance: browser, imageFormat: 'png', logLevel: 'error' })
      expect((await sharp(longImage.buffer!).stats()).channels.some((channel) => channel.stdev > 3)).toBe(true)
      await fs.writeFile(path.join(workspace, `${id}-long.png`), longImage.buffer!)
      row.fonts = 'passed'; row.deterministic = 'passed'; row.long_text = 'passed'; row.status = 'passed'
    } catch (error) {
      row.status = 'failed'; row.error = String(error)
      throw error
    }
  }, 180_000)
})
