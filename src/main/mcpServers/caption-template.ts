import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { listSchema, previewSchema, renderSchema, singlePreviewSchema, TEMPLATES, TEMPLATE_VERSION } from './caption-templates/model'
import { loadCaptionFonts } from './caption-templates/fonts'
import type { RenderResult } from './caption-templates/runtime'

// First sentence of every tool description: codemode namespace summaries keep only the first sentence, so the default design rule must lead and contain no internal ". ".
const captionDesignRule = 'DEFAULT DESIGN RULE: use varied fonts and animation effects — a non-default CJK-capable font plus a preset family matched to the speech energy, never the plain white noto-sans-cjk-sc default unless the user explicitly wants plain captions — and add remocn keyword emphasis for key spoken terms.'
const captionCoreBoundary = 'ROLE: caption-template is exclusively for adding timestamped animated subtitles to a person\'s speech; never implement it through Remocn or a scripted substitute.'
const captionRoutingGuidance = captionCoreBoundary + ' remocn handles independent keyword emphasis and full-screen motion graphics; text-animation handles entrance/exit/loop presets applied to the text itself, with no word timing; Jianying decorative text presets belong to draft-elements. CLOSED PRESET CATALOG: only returned preset ids exist; for a reference clip match the closest family and state it is an approximation, never a replica.'
const captionCraftGuidance = 'Preview 2-3 meaningfully different font/animation pairings before choosing; check CJK glyphs and readability, then reuse the selected style. Use only returned IDs and supported style fields; one template/font per render, do not invent per-cue styling parameters. Default to finished direct-output video; editable Jianying draft only on explicit user request.'

// codemode 只把 ≤400 字符的 namespace instructions 内联进每个 api() 答案头部，首句还会被截进提示词的 namespace 行，
// 所以首句先说这是什么、什么时候用，边界留在后面。
const namespaceInstructions = 'Caption-template = speech-synced animated captions for a person speaking. List with list_caption_templates, compare with preview_caption_template, render with render_caption_template. For titles or 花字 without word timing use text-animation; for keyword emphasis, stickers and motion graphics use remocn.'

const tools: Tool[] = [
  {
    name: 'list_caption_templates', title: 'List Caption Templates and Fonts',
    description: captionDesignRule + ' List 24 local Remotion caption presets (one per motion family) and bundled OFL fonts as a compact text index, with the 3×3 JPG contact sheets of the first 10 templates embedded below as images; call preview_caption_template(template_id or template_ids, up to 10) to see any other template\'s sheet before choosing. Pass returned ids as template_id/style.font_id; never invent IDs or pass font paths; prefer supports_cjk=true for Chinese. Editable-draft fonts use draft-elements.get_font_previews (separate catalog). Offline, no login. ' + captionRoutingGuidance + ' ' + captionCraftGuidance,
    inputSchema: z.toJSONSchema(listSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_caption_template', title: 'Preview Caption Animation',
    description: captionDesignRule + ' Instant prebuilt 3×3 JPG contact sheets (9 sampled frames, offline, no Chrome) returned inline as images — pass template_ids (up to 10) to compare several templates in one call, or template_id for one; live_render:true with a single template_id renders a motion MP4 + JPG poster with the real renderer. Select style.font_id from list_caption_templates and reuse it for rendering; draft font names/size units are not interchangeable. ' + captionCoreBoundary + ' ' + captionCraftGuidance,
    inputSchema: z.toJSONSchema(previewSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'render_caption_template', title: 'Render Caption Video',
    description: captionDesignRule + ' Burn a caption animation into a LOCAL video and return a new MP4; this renderer does not create editable draft text layers (use draft-elements for editable text). Supply exactly one of captions/srt_path/text; timestamps are absolute ms, word timestamps give speech sync else timing is estimated. Keeps source size/audio, H.264/AAC, max 10 min/4K; workspace-only writes, never overwrites; long-running (31-min timeout). ' + captionCoreBoundary + ' ' + captionCraftGuidance,
    inputSchema: z.toJSONSchema(renderSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]

// 每次调用最多内联 10 张九宫格：命中再多也不会把回包撑爆。
const MAX_INLINE_PREVIEW_IMAGES = 10
function previewSheets(resources: string, ids: string[]): { id: string, path: string }[] {
  return ids
    .map((id) => ({ id, path: path.join(resources, 'caption-templates', 'previews', `${id}.jpg`) }))
    .filter((sheet) => fsSync.existsSync(sheet.path))
}
async function sheetContent(sheets: { id: string, path: string }[]): Promise<CallToolResult['content']> {
  const content: CallToolResult['content'] = []
  for (const sheet of sheets.slice(0, MAX_INLINE_PREVIEW_IMAGES)) {
    content.push(
      { type: 'text', text: `Preview of \`${sheet.id}\` (3×3 JPG contact sheet, 9 sampled frames with time labels):` },
      { type: 'resource_link', uri: pathToFileURL(sheet.path).href, name: path.basename(sheet.path), mimeType: 'image/jpeg', description: 'Prebuilt 3×3 contact sheet (9 frames)' },
      { type: 'image', data: (await fs.readFile(sheet.path)).toString('base64'), mimeType: 'image/jpeg' }
    )
  }
  return content
}

export default class CaptionTemplateServer {
  public mcpServer: McpServer

  constructor(private workspaceRoot: string = process.cwd(), private readRoots: string[] = []) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'caption-template', version: TEMPLATE_VERSION }, { capabilities: { tools: {} }, instructions: namespaceInstructions })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const args = request.params.arguments || {}
        if (request.params.name === 'list_caption_templates') {
          listSchema.parse(args)
          const { getResourcePath } = await import('@main/utils')
          const resources = getResourcePath()
          const fonts = await loadCaptionFonts(path.join(resources, 'fonts'))
          const sheets = previewSheets(resources, TEMPLATES.slice(0, MAX_INLINE_PREVIEW_IMAGES).map(({ id }) => id))
          const data = {
            templates: TEMPLATES.map(({ id, name_zh, description, animation_family, default_style }) => ({ id, name_zh, description, animation_family, default_style })),
            fonts: fonts.map(({ id, family, supports_cjk }) => ({ id, family, supports_cjk })),
            default_font_id: 'noto-sans-cjk-sc',
            preview_tool: 'preview_caption_template',
            inline_preview_ids: sheets.map((sheet) => sheet.id),
            note: `3×3 JPG contact sheets for ${sheets.length} templates are embedded below as images; preview_caption_template(template_id or template_ids, up to ${MAX_INLINE_PREVIEW_IMAGES}) returns the others.`
          }
          // 只回一份文本索引，不复制 structuredContent；图片直接内联，模型看图选型不必再逐个调 preview。
          return { content: [{ type: 'text', text: JSON.stringify(data) }, ...(await sheetContent(sheets))] }
        }
        const preview = request.params.name === 'preview_caption_template'
        if (!preview && request.params.name !== 'render_caption_template') throw new Error(`Unknown tool: ${request.params.name}`)
        let single: z.infer<typeof singlePreviewSchema> | undefined
        let renderInput: z.infer<typeof renderSchema> | undefined
        if (preview) {
          const parsed = previewSchema.parse(args)
          if (Boolean(parsed.template_id) === Boolean(parsed.template_ids)) throw new Error('Provide exactly one of template_id or template_ids')
          const ids = [...new Set(parsed.template_ids ?? [parsed.template_id as string])].slice(0, MAX_INLINE_PREVIEW_IMAGES)
          if (!parsed.live_render) {
            const { getResourcePath } = await import('@main/utils')
            const sheets = previewSheets(getResourcePath(), ids)
            if (sheets.length === ids.length) {
              const data = {
                previews: sheets.map((sheet) => ({ template_id: sheet.id, preview_image_path: sheet.path })),
                note: '3×3 JPG contact sheets (9 sampled frames with time labels) embedded below as images. Instant and offline; motion phases are readable from the frame sequence. Pass live_render:true with a single template_id for a motion MP4 + JPG poster preview.'
              }
              return { content: [{ type: 'text', text: JSON.stringify(data) }, ...(await sheetContent(sheets))], structuredContent: data }
            }
            // 单模板缺九宫格时退回真实渲染；批量缺图直接报错，免得模型以为看到的是全部。
            if (ids.length > 1) throw new Error(`No offline contact sheet for: ${ids.filter((id) => !sheets.some((sheet) => sheet.id === id)).join(', ')}. Preview them one at a time.`)
          }
          if (ids.length !== 1) throw new Error('live_render renders one template: pass a single template_id')
          const { template_ids: _ids, ...options } = parsed
          single = singlePreviewSchema.parse({ ...options, template_id: ids[0] })
        } else {
          const render = renderSchema.parse(args)
          if ([render.captions, render.srt_path, render.text].filter((value) => value !== undefined).length !== 1) throw new Error('Provide exactly one of captions, srt_path or text')
          if (!render.text && (render.start_ms !== undefined || render.end_ms !== undefined)) throw new Error('start_ms/end_ms are only valid with plain text')
          renderInput = render
        }
        // Load the rendering engine only for a render, so tool discovery stays cheap and offline.
        const runtime = await import('./caption-templates/runtime')
        const controller = new AbortController()
        const onAbort = () => controller.abort(extra.signal.reason)
        extra.signal.addEventListener('abort', onAbort, { once: true })
        if (extra.signal.aborted) onAbort()
        timeout = setTimeout(() => controller.abort(new Error('Caption rendering timed out')), preview ? 5 * 60 * 1000 : runtime.CAPTION_RENDER_TIMEOUT_MS)
        try {
          const context = { workspaceRoot: this.workspaceRoot, readRoots: this.readRoots, signal: controller.signal }
          const result = single
            ? await runtime.renderCaptionPreview(single, context)
            : await runtime.renderCaptionVideo(renderInput!, context)
          return await this.renderResult(result)
        } finally {
          extra.signal.removeEventListener('abort', onAbort)
        }
      } catch (error) {
        return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true }
      } finally {
        if (timeout) clearTimeout(timeout)
      }
    })
  }

  private async renderResult(result: RenderResult): Promise<CallToolResult> {
    const content: CallToolResult['content'] = [
      { type: 'text', text: JSON.stringify(result) },
      { type: 'resource_link', uri: result.video_url, name: path.basename(result.output_path), mimeType: 'video/mp4', description: 'Locally rendered caption video' }
    ]
    if (result.poster_path) {
      content.push({ type: 'resource_link', uri: pathToFileURL(result.poster_path).href, name: path.basename(result.poster_path), mimeType: 'image/jpeg' })
      const poster = await fs.readFile(result.poster_path)
      if (poster.length <= 4 * 1024 * 1024) content.push({ type: 'image', data: poster.toString('base64'), mimeType: 'image/jpeg' })
    }
    return { content, structuredContent: { ...result } }
  }
}
