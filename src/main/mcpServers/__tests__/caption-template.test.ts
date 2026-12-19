import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const renderers = vi.hoisted(() => ({ preview: vi.fn(), render: vi.fn(), resources: '' }))
vi.mock('@main/utils', () => ({ getResourcePath: () => renderers.resources }))
vi.mock('../caption-templates/runtime', () => ({
  renderCaptionPreview: renderers.preview,
  renderCaptionVideo: renderers.render,
  CAPTION_RENDER_TIMEOUT_MS: 30 * 60 * 1000
}))
import CaptionTemplateServer from '../caption-template'
import { TEMPLATE_IDS, cueSchema, prepareCaptionPages, splitCaptionText } from '../caption-templates/model'

describe('CaptionTemplateServer MCP protocol', () => {
  let client: Client
  let server: CaptionTemplateServer
  let workspace: string
  beforeEach(async () => {
    renderers.preview.mockReset()
    renderers.render.mockReset()
    workspace = await mkdtemp(path.join(os.tmpdir(), 'caption-mcp-test-'))
    renderers.resources = path.join(workspace, 'resources')
    const fontsRoot = path.join(renderers.resources, 'fonts')
    await mkdir(path.join(fontsRoot, 'noto-sans-sc'), { recursive: true })
    await writeFile(path.join(fontsRoot, 'noto-sans-sc/NotoSansCJKsc-Regular.otf'), 'fixture font')
    await writeFile(path.join(fontsRoot, 'poppins.ttf'), 'fixture font')
    await writeFile(path.join(fontsRoot, 'FONT_MANIFEST.json'), JSON.stringify({ fonts: [{ family: 'Poppins', slug: 'poppins', file: 'poppins.ttf', subsets: ['latin'] }] }))
    const previewsRoot = path.join(renderers.resources, 'caption-templates', 'previews')
    await mkdir(previewsRoot, { recursive: true })
    for (const id of TEMPLATE_IDS) await writeFile(path.join(previewsRoot, `${id}.jpg`), Buffer.from(`sheet ${id}`))
    server = new CaptionTemplateServer(workspace)
    client = new Client({ name: 'caption-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
  })
  afterEach(async () => {
    await client.close()
    await server.mcpServer.close()
    await rm(workspace, { recursive: true, force: true })
  })
  it('discovers three tools and 51 source-backed templates without launching a renderer', async () => {
    const tools = (await client.listTools({})).tools
    expect(tools.map((tool) => tool.name)).toEqual(['list_caption_templates', 'preview_caption_template', 'render_caption_template'])
    expect(tools[0].description).toContain('DEFAULT DESIGN RULE')
    expect(tools[1].description).toContain('Preview 2-3 meaningfully different')
    expect(tools[2].description).toContain('do not invent per-cue styling parameters')
    expect(tools[2].description).not.toContain('Use only when a finished captioned video is requested')
    expect(tools[2].description).toContain('Default to finished direct-output video')
    expect(tools[2].description).toContain('this renderer does not create editable draft text layers')
    for (const tool of tools) {
      expect(tool.description).toContain('exclusively for adding timestamped animated subtitles')
      expect(tool.description).toContain('never implement it through Remocn')
      expect(tool.description.startsWith('DEFAULT DESIGN RULE:')).toBe(true)
      expect(tool.description).toContain('varied fonts and animation effects')
      expect(tool.description).toContain('remocn keyword emphasis')
      expect(tool.description).toContain('never the plain white noto-sans-cjk-sc default')
    }
    const result = await client.callTool({ name: 'list_caption_templates', arguments: {} })
    // 索引文本 + 前 10 张九宫格内联；索引不复制 structuredContent，避免同一份数据进两次上下文。
    const content = result.content as Array<{ type: string; text?: string; mimeType?: string }>
    expect(result.structuredContent).toBeUndefined()
    const index = JSON.parse(content[0].text!) as { templates: Array<Record<string, unknown>>; fonts: Array<Record<string, unknown>>; inline_preview_ids: string[] }
    expect(index.inline_preview_ids).toEqual(TEMPLATE_IDS.slice(0, 10))
    expect(content.filter((item) => item.type === 'image')).toHaveLength(10)
    expect(content.filter((item) => item.type === 'image').every((item) => item.mimeType === 'image/jpeg')).toBe(true)
    for (const id of index.inline_preview_ids) {
      expect(content.some((item) => item.type === 'text' && item.text!.includes(`Preview of \`${id}\``))).toBe(true)
    }
    const templates = index.templates
    expect(templates).toHaveLength(24)
    for (const template of templates) {
      expect(Object.keys(template).sort()).toEqual(['animation_family', 'default_style', 'description', 'id', 'name_zh'])
    }
    const fonts = index.fonts
    expect(fonts.find((font) => font.id === 'poppins')).toEqual({ id: 'poppins', family: 'Poppins', supports_cjk: false })
    expect(fonts.find((font) => font.id === 'noto-sans-cjk-sc')).toMatchObject({ supports_cjk: true })
    expect(tools[0].description).toContain('compact text index')
    expect(tools[0].description).toContain('Jianying decorative text presets belong to draft-elements')
    expect(tools[0].description).toContain('one template/font per render')
    expect(tools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true)
    expect(renderers.preview).not.toHaveBeenCalled()
    expect(renderers.render).not.toHaveBeenCalled()
  })
  it('inlines up to ten contact sheets per preview call without launching a renderer', async () => {
    const ids = TEMPLATE_IDS.slice(0, 10)
    const batch = await client.callTool({ name: 'preview_caption_template', arguments: { template_ids: ids } }) as CallToolResult
    expect(batch.isError).not.toBe(true)
    const content = batch.content as Array<{ type: string; mimeType?: string; text?: string }>
    expect(content.filter((item) => item.type === 'image')).toHaveLength(10)
    expect((batch.structuredContent as { previews: { template_id: string }[] }).previews.map((p) => p.template_id)).toEqual(ids)
    const overLimit = await client.callTool({ name: 'preview_caption_template', arguments: { template_ids: TEMPLATE_IDS.slice(0, 11) } }) as CallToolResult
    expect(overLimit.isError).toBe(true)
    const single = await client.callTool({ name: 'preview_caption_template', arguments: { template_id: 'moving-pill' } }) as CallToolResult
    expect(single.isError).not.toBe(true)
    expect((single.content as Array<{ type: string }>).filter((item) => item.type === 'image')).toHaveLength(1)
    expect(renderers.preview).not.toHaveBeenCalled()
  })
  it('rejects ambiguous template selectors and batch previews of templates without a sheet', async () => {
    await rm(path.join(renderers.resources, 'caption-templates', 'previews', `${TEMPLATE_IDS[1]}.jpg`))
    for (const args of [
      { template_id: 'moving-pill', template_ids: ['karaoke'] },
      {},
      { template_ids: ['moving-pill', TEMPLATE_IDS[1]] },
      { template_ids: ['moving-pill', 'karaoke'], live_render: true }
    ]) {
      const result = await client.callTool({ name: 'preview_caption_template', arguments: args }) as CallToolResult
      expect(result.isError).toBe(true)
    }
    expect(renderers.preview).not.toHaveBeenCalled()
  })
  it('rejects ambiguous sources, invalid styles, unknown templates and arbitrary code before rendering', async () => {
    for (const args of [
      { template_id: 'karaoke', video_path: 'x.mp4' },
      { template_id: 'karaoke', video_path: 'x.mp4', text: 'hello', srt_path: 'x.srt' },
      { template_id: 'missing', video_path: 'x.mp4', text: 'hello' },
      { template_id: 'karaoke', video_path: 'x.mp4', text: 'hello', style: { color: 'url(http://example.com)' } },
      { template_id: 'karaoke', video_path: 'x.mp4', text: 'hello', code: 'process.exit()' },
      { template_id: 'karaoke', video_path: 'x.mp4', srt_path: 'x.srt', start_ms: 100 }
    ]) {
      const result = await client.callTool({ name: 'render_caption_template', arguments: args }) as CallToolResult
      expect(result.isError).toBe(true)
    }
    expect(renderers.render).not.toHaveBeenCalled()
  })
  it('falls back to rendering and embeds a JPG poster when no contact sheet exists', async () => {
    await rm(path.join(renderers.resources, 'caption-templates', 'previews', 'moving-pill.jpg'))
    const poster = path.join(workspace, 'preview.jpg')
    await writeFile(poster, Buffer.from('poster'))
    renderers.preview.mockResolvedValue({ template_id: 'moving-pill', output_path: path.join(workspace, 'preview.mp4'), video_url: pathToFileURL(path.join(workspace, 'preview.mp4')).href, poster_path: poster })
    const result = await client.callTool({ name: 'preview_caption_template', arguments: { template_id: 'moving-pill', style: { font_id: 'poppins' } } }) as CallToolResult
    expect(result.isError).not.toBe(true)
    expect(result.content.some((item) => item.type === 'resource_link' && item.mimeType === 'video/mp4')).toBe(true)
    expect(result.content.some((item) => item.type === 'image' && item.mimeType === 'image/jpeg')).toBe(true)
    expect(renderers.preview.mock.calls[0][0]).toMatchObject({ template_id: 'moving-pill', width: 720, height: 1280, duration_seconds: 4 })
    expect(renderers.preview.mock.calls[0][0].style.font_id).toBe('poppins')
  })
  it('passes the workspace, allowed read roots and cancellation signal to local rendering', async () => {
    renderers.render.mockResolvedValue({ output_path: path.join(workspace, 'out.mp4'), video_url: pathToFileURL(path.join(workspace, 'out.mp4')).href })
    await client.callTool({ name: 'render_caption_template', arguments: { template_id: 'karaoke', video_path: 'in.mp4', text: 'hello', style: { font_id: 'poppins' } } })
    expect(renderers.render.mock.calls[0][0]).toMatchObject({ fps: 30 })
    expect(renderers.render.mock.calls[0][0].style.font_id).toBe('poppins')
    expect(renderers.render.mock.calls[0][1]).toMatchObject({ workspaceRoot: workspace, readRoots: [] })
    expect(renderers.render.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })
  it('propagates MCP cancellation to the rendering signal', async () => {
    let notifyStarted: () => void = () => undefined
    const started = new Promise<void>((resolve) => { notifyStarted = resolve })
    let renderSignal: AbortSignal | undefined
    renderers.render.mockImplementation((_input, context) => new Promise((_resolve, reject) => {
      renderSignal = context.signal
      renderSignal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      notifyStarted()
    }))
    const abort = new AbortController()
    const pending = client.callTool({ name: 'render_caption_template', arguments: { template_id: 'karaoke', video_path: 'in.mp4', text: 'hello' } }, undefined, { signal: abort.signal })
    await started
    abort.abort()
    await expect(pending).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(renderSignal?.aborted).toBe(true)
  })
})

describe('Caption timing and text preservation', () => {
  it('preserves Chinese, English and whitespace across estimated pagination', () => {
    const text = '\u4f60\u597d world!\n\u518d\u89c1'
    expect(splitCaptionText(text).join('')).toBe(text)
    const { pages, timing } = prepareCaptionPages([cueSchema.parse({ text, start_ms: 100, end_ms: 2100 })], 3000, 2)
    expect(timing).toBe('estimated')
    expect(pages.flatMap((page) => page.words).map((word) => word.text).join('')).toBe(text)
    expect(pages[0].start_ms).toBe(100)
    expect(pages.at(-1)?.end_ms).toBe(2100)
  })
  it('preserves provided word times and restores spaces from the original caption', () => {
    const result = prepareCaptionPages([{ text: 'Hello world', start_ms: 0, end_ms: 2000, words: [
      { text: 'Hello', start_ms: 100, end_ms: 700 }, { text: 'world', start_ms: 1000, end_ms: 1700 }
    ] }], 3000, 12)
    expect(result.timing).toBe('provided')
    expect(result.pages[0].words).toEqual([
      { text: 'Hello', start_ms: 100, end_ms: 700 }, { text: ' world', start_ms: 1000, end_ms: 1700 }
    ])
    expect(result.pages[0].end_ms).toBe(2000)
  })
  it('rejects overlapping intervals, out-of-range words and omitted text', () => {
    const word = { text: 'hello', start_ms: 0, end_ms: 1000 }
    expect(() => prepareCaptionPages([word, { ...word, start_ms: 500 }], 2000, 12)).toThrow(/intervals/)
    expect(() => prepareCaptionPages([{ ...word, words: [{ ...word, end_ms: 1100 }] }], 2000, 12)).toThrow(/intervals/)
    expect(() => prepareCaptionPages([{ ...word, text: 'hello world', words: [word] }], 2000, 12)).toThrow(/omit/)
  })
})
