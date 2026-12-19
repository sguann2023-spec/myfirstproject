import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
import CaptionTemplateServer from '../caption-template'
import { resolveFfmpegPath, resolveFfprobePath } from '../../utils/prepare-subtitle-audio'

const exec = promisify(execFile)
describe.runIf(process.env.CAPTION_TEMPLATE_SMOKE === '1')('Real local Remotion caption rendering', () => {
  let workspace: string
  let client: Client
  let server: CaptionTemplateServer
  beforeAll(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'caption-remotion-smoke-'))
    server = new CaptionTemplateServer(workspace)
    client = new Client({ name: 'caption-smoke', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
  })
  afterAll(async () => {
    await client?.close()
    await server?.mcpServer.close()
    if (workspace && process.env.CAPTION_TEMPLATE_KEEP_SMOKE !== '1') await fs.rm(workspace, { recursive: true, force: true })
    else if (workspace) console.log(`Caption smoke outputs: ${workspace}`)
  })
  it.each(['word-highlight', 'popping-word', 'moving-pill', 'karaoke', 'basic'])('renders %s preview with Chinese text and a JPG poster', async (template) => {
    const result = await client.callTool({ name: 'preview_caption_template', arguments: { template_id: template, text: '\u4f60\u597d\uff0c\u8fd9\u662f\u5b57\u5e55\u3002', width: 360, height: 640, duration_seconds: 2, live_render: true, style: { font_size: 36 } } }, undefined, { timeout: 180_000 }) as CallToolResult
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
    const data = result.structuredContent as { output_path: string; poster_path: string }
    expect((await fs.stat(data.output_path)).size).toBeGreaterThan(1000)
    expect((await fs.readFile(data.poster_path)).subarray(0, 3).toString('hex')).toBe('ffd8ff')
    // A playable blank video is not proof that the bundled CJK font/caption layer rendered.
    const { data: pixels, info } = await sharp(data.poster_path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let white = 0
    let accent = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 230 && pixels[index + 1] > 230 && pixels[index + 2] > 230) white++
      if (Math.abs(pixels[index] - 232) < 20 && Math.abs(pixels[index + 1] - 189) < 20 && Math.abs(pixels[index + 2] - 98) < 20) accent++
    }
    expect(white).toBeGreaterThan(100)
    if (template !== 'basic') expect(accent).toBeGreaterThan(10)
  })
  it('renders three concurrent MCP requests without busy errors or shared outputs', async () => {
    const results = await Promise.all(['popping-word', 'moving-pill', 'captioneer-tutorial-typewriter'].map((template) =>
      client.callTool({ name: 'preview_caption_template', arguments: {
        template_id: template, text: '并行字幕测试', width: 360, height: 640, duration_seconds: 2,
        live_render: true, style: { font_size: 36 }
      } }, undefined, { timeout: 180_000 }) as Promise<CallToolResult>
    ))
    const outputs = []
    for (const result of results) {
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
      const output = String(result.structuredContent?.output_path)
      outputs.push(output)
      expect((await fs.stat(output)).size).toBeGreaterThan(1000)
      const { stdout } = await exec(resolveFfprobePath(), ['-v', 'error', '-show_streams', '-of', 'json', output])
      expect(JSON.parse(stdout).streams[0]).toMatchObject({ codec_name: 'h264', width: 360, height: 640 })
    }
    expect(new Set(outputs).size).toBe(3)
    expect((await fs.readdir(path.dirname(outputs[0]))).some((entry) => entry.startsWith('.caption-render-'))).toBe(false)
  })
  it('burns timed captions into a real video, keeps audio, and refuses overwrite', async () => {
    const input = path.join(workspace, 'input.mp4')
    await exec(resolveFfmpegPath(), ['-y', '-f', 'lavfi', '-i', 'color=c=steelblue:s=320x180:r=30:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input])
    const args = { template_id: 'karaoke', video_path: 'input.mp4', output_path: 'artifact/output.mp4', style: { font_size: 32 }, captions: [{ text: '\u4f60\u597d', start_ms: 200, end_ms: 1600, words: [{ text: '\u4f60', start_ms: 200, end_ms: 900 }, { text: '\u597d', start_ms: 900, end_ms: 1600 }] }] }
    const original = await fs.readFile(input)
    const result = await client.callTool({ name: 'render_caption_template', arguments: args }, undefined, { timeout: 180_000 }) as CallToolResult
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
    expect(result.structuredContent?.timing).toBe('provided')
    const output = String(result.structuredContent?.output_path)
    const { stdout } = await exec(resolveFfprobePath(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output])
    const probe = JSON.parse(stdout)
    expect(probe.streams.some((stream: { codec_type: string }) => stream.codec_type === 'audio')).toBe(true)
    expect(probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'video')).toMatchObject({ width: 320, height: 180 })
    expect(Number(probe.format.duration)).toBeCloseTo(2, 1)
    expect(await fs.readFile(input)).toEqual(original)
    for (const [time, shouldHaveCaptions] of [['0.1', false], ['0.6', true], ['1.9', false]] as const) {
      const { stdout: frame } = await exec(resolveFfmpegPath(), ['-v', 'error', '-ss', time, '-i', output, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 })
      const { data: pixels, info } = await sharp(frame).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      let accent = 0
      for (let index = 0; index < pixels.length; index += info.channels) {
        if (Math.abs(pixels[index] - 232) < 25 && Math.abs(pixels[index + 1] - 189) < 25 && Math.abs(pixels[index + 2] - 98) < 25) accent++
      }
      expect(accent > 10).toBe(shouldHaveCaptions)
    }
    const again = await client.callTool({ name: 'render_caption_template', arguments: args }) as CallToolResult
    expect(again.isError).toBe(true)
    expect(JSON.stringify(again.content)).toContain('already exists')
    expect((await fs.readdir(path.dirname(output))).some((entry) => entry.startsWith('.caption-render-'))).toBe(false)
    await fs.writeFile(path.join(workspace, 'captions.srt'), '1\n00:00:00,200 --> 00:00:01,600\n\u4f60\u597d\n')
    const srt = await client.callTool({ name: 'render_caption_template', arguments: { template_id: 'popping-word', video_path: 'input.mp4', srt_path: 'captions.srt', style: { font_id: 'poppins', font_size: 32 } } }, undefined, { timeout: 180_000 }) as CallToolResult
    expect(srt.isError, JSON.stringify(srt.content)).not.toBe(true)
    expect(srt.structuredContent?.timing).toBe('estimated')
    expect(srt.structuredContent?.font_id).toBe('poppins')
    const chineseFont = await client.callTool({ name: 'render_caption_template', arguments: { template_id: 'karaoke', video_path: 'input.mp4', srt_path: 'captions.srt', style: { font_id: 'dymon-handwriting', font_size: 32 } } }, undefined, { timeout: 180_000 }) as CallToolResult
    expect(chineseFont.isError, JSON.stringify(chineseFont.content)).not.toBe(true)
    expect(chineseFont.structuredContent?.font_id).toBe('dymon-handwriting')
    expect((chineseFont.structuredContent?.warnings as string[]).some((warning) => warning.includes('CJK'))).toBe(false)
  })
  it.each(['popping-word', 'karaoke', 'kit-PopIn'])('renders %s English baseline regression through MCP with Playfair Display', async (template) => {
    const result = await client.callTool({ name: 'preview_caption_template', arguments: {
      template_id: template, text: 'Caption Style Test gyp 中文', width: 960, height: 360,
      duration_seconds: 2, live_render: true, style: { font_id: 'playfairdisplay', font_size: 62 }
    } }, undefined, { timeout: 180_000 }) as CallToolResult
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
    expect(result.structuredContent?.font_id).toBe('playfairdisplay')
    const poster = String(result.structuredContent?.poster_path)
    expect((await sharp(poster).stats()).channels.some((channel) => channel.stdev > 3)).toBe(true)
    expect((await fs.stat(String(result.structuredContent?.output_path))).size).toBeGreaterThan(1000)
  })
  it('renders static and variable bundled fonts with different glyph pixels and CJK fallback', async () => {
    const posters: Buffer[] = []
    for (const id of ['poppins', 'roboto']) {
      const result = await client.callTool({ name: 'preview_caption_template', arguments: {
        template_id: 'basic', text: '\u4f60\u597d Caption', width: 640, height: 360, duration_seconds: 2,
        live_render: true, style: { font_id: id, font_size: 48 }
      } }, undefined, { timeout: 180_000 }) as CallToolResult
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
      expect(result.structuredContent?.font_id).toBe(id)
      expect((result.structuredContent?.warnings as string[]).some((warning) => warning.includes('CJK'))).toBe(true)
      posters.push(await sharp(String(result.structuredContent?.poster_path)).removeAlpha().raw().toBuffer())
    }
    expect(posters[0].equals(posters[1])).toBe(false)
    const unknown = await client.callTool({ name: 'preview_caption_template', arguments: { template_id: 'basic', live_render: true, style: { font_id: 'missing-font' } } }) as CallToolResult
    expect(unknown.isError).toBe(true)
    expect(JSON.stringify(unknown.content)).toContain('Unknown font_id')
  })
  it('discovers current imported fonts and renders distinct Chinese glyphs rather than silently falling back', async () => {
    const listed = await client.callTool({ name: 'list_caption_templates', arguments: {} }) as CallToolResult
    expect(listed.isError, JSON.stringify(listed.content)).not.toBe(true)
    const fonts = (JSON.parse((listed.content as Array<{ type: string; text?: string }>)[0].text!) as { fonts: Array<{ id: string; supports_cjk: boolean }> }).fonts
    expect(fonts.find((font) => font.id === 'huninn')?.supports_cjk).toBe(true)
    const posters: Buffer[] = []
    for (const id of ['noto-sans-cjk-sc', 'huninn', 'dymon-handwriting', 'nanxi-chuxiasong']) {
      expect(fonts.some((font) => font.id === id)).toBe(true)
      const result = await client.callTool({ name: 'preview_caption_template', arguments: {
        template_id: 'basic', text: '\u5b57\u4f53\u52a8\u753b\u6d4b\u8bd5', width: 640, height: 360, duration_seconds: 2,
        style: { font_id: id, font_size: 48 }
      } }, undefined, { timeout: 180_000 }) as CallToolResult
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
      expect(result.structuredContent?.font_id).toBe(id)
      expect((result.structuredContent?.warnings as string[]).some((warning) => warning.includes('CJK'))).toBe(false)
      posters.push(await sharp(String(result.structuredContent?.poster_path)).removeAlpha().raw().toBuffer())
    }
    for (let i = 0; i < posters.length; i++) for (let j = i + 1; j < posters.length; j++) {
      expect(posters[i].equals(posters[j])).toBe(false)
    }
  }, 180_000)
})
