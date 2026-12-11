import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { listSchema, previewSchema, renderSchema, TEMPLATES, TEMPLATE_VERSION } from './caption-templates/model'
import { loadCaptionFonts, publicCaptionFont } from './caption-templates/fonts'
import type { RenderResult } from './caption-templates/runtime'

const emphasisTextGuidance = 'This service is for timestamped speech captions, not a complete Jianying decorative text-template library. Emphasis within these presets remains part of the spoken transcript, not an independent keyword sticker or title scene. For independent keyword emphasis, GIF-like text stickers or full-screen effect demonstrations, use remocn.search_components and remocn.get_component. One render call applies one template/font style to all supplied cues and does not support per-cue template overrides.'

// First sentence of every tool description: codemode namespace summaries keep only the first sentence, so the default design rule must lead and contain no internal ". ".
const captionDesignRule = 'DEFAULT DESIGN RULE: use varied fonts and animation effects — a non-default CJK-capable font plus a preset family matched to the speech energy, never the plain white noto-sans-cjk-sc default unless the user explicitly wants plain captions — and add remocn keyword emphasis for key spoken terms.'
const captionCoreBoundary = 'ROLE: caption-template is exclusively for adding timestamped animated subtitles to a person\'s speech; never implement it through Remocn or a scripted substitute.'
const captionRoutingGuidance = captionCoreBoundary + ' remocn handles independent keyword emphasis and full-screen motion graphics; text-animation handles static captions plus intro/outro/loop titles with no word timing; Jianying 花字 presets belong to draft-elements. CLOSED PRESET CATALOG: only returned preset ids exist; for a reference clip match the closest family and state it is an approximation, never a replica.'
const captionCraftGuidance = 'Preview 2-3 meaningfully different font/animation pairings before choosing; check CJK glyphs and readability, then reuse the selected style. Use only returned IDs and supported style fields; one template/font per render, do not invent per-cue styling parameters. Default to finished direct-output video; editable Jianying draft only on explicit user request.'

const tools: Tool[] = [
  {
    name: 'list_caption_templates', title: 'List Caption Templates and Fonts',
    description: captionDesignRule + ' List 24 local Remotion caption presets (one per motion family) and bundled OFL fonts for direct MP4 rendering. Pass returned ids as template_id/style.font_id; never invent IDs or pass font paths; prefer supports_cjk=true for Chinese. Editable-draft fonts use draft-elements.get_font_previews (separate catalog). Offline, no login. ' + captionRoutingGuidance + ' ' + captionCraftGuidance,
    inputSchema: z.toJSONSchema(listSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_caption_template', title: 'Preview Caption Animation',
    description: captionDesignRule + ' Instant prebuilt 3×3 JPG contact sheet (9 sampled frames, offline, no Chrome); live_render:true renders a motion MP4+poster with the real renderer. Select style.font_id from list_caption_templates and reuse it for rendering; draft font names/size units are not interchangeable. ' + captionCoreBoundary + ' ' + captionCraftGuidance,
    inputSchema: z.toJSONSchema(previewSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'render_caption_template', title: 'Render Caption Video',
    description: captionDesignRule + ' Burn a caption animation into a LOCAL video and return a new MP4; this renderer does not create editable draft text layers (use draft-elements for editable text). Supply exactly one of captions/srt_path/text; timestamps are absolute ms, word timestamps give speech sync else timing is estimated. Keeps source size/audio, H.264/AAC, max 10 min/4K; workspace-only writes, never overwrites; long-running (31-min timeout). ' + captionCoreBoundary + ' ' + captionCraftGuidance,
    inputSchema: {
      ...z.toJSONSchema(renderSchema, { target: 'draft-7' }),
      oneOf: [{ required: ['captions'] }, { required: ['srt_path'] }, { required: ['text'] }]
    } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]

export default class CaptionTemplateServer {
  public mcpServer: McpServer

  constructor(private workspaceRoot: string = process.cwd(), private readRoots: string[] = []) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'caption-template', version: TEMPLATE_VERSION }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const args = request.params.arguments || {}
        if (request.params.name === 'list_caption_templates') {
          listSchema.parse(args)
          const { getResourcePath } = await import('@main/utils')
          const fonts = await loadCaptionFonts(path.join(getResourcePath(), 'fonts'))
          const previewsDir = path.join(getResourcePath(), 'caption-templates', 'previews')
          const previewPath = (id: string) => {
            const file = path.join(previewsDir, `${id}.jpg`)
            return fsSync.existsSync(file) ? file : null
          }
          const data = {
            templates: TEMPLATES.map((template) => ({ ...template, preview_image_path: previewPath(template.id) })),
            template_count: TEMPLATES.length,
            preview_image_note: 'preview_image_path is a prebuilt 3×3 JPG contact sheet (9 sampled frames with time labels, one sheet per template), served instantly offline by preview_caption_template. Pass live_render:true to that tool for a motion MP4 preview.',
            catalog_note: '24 deduped presets, one per motion family: 6 builtin, 8 Captions Kit, 2 Captions Themes, 8 Captioneer. Color/size variants of the same motion were removed; use style overrides for palette changes. Omit style fields to retain preset colors and placement; specified fields override only that field.',
            emphasis_text: {
              note: emphasisTextGuidance,
              recommendations: [],
              independent_text_effect_tools: ['remocn.search_components', 'remocn.get_component']
            },
            fonts: fonts.map(publicCaptionFont),
            default_font_id: 'noto-sans-cjk-sc',
            font_note: 'Use style.font_id in both preview and render. Font IDs come from manifest slugs. Fonts without CJK coverage fall back to bundled Noto for Chinese/CJK text.',
            engine: 'remotion', remotion_version: '4.0.547',
            input_formats: ['captions with optional word timestamps', 'UTF-8 SRT file', 'plain text with optional interval'],
            time_unit: 'absolute milliseconds',
            timing_note: 'Only supplied word timestamps provide speech synchronization. SRT/plain text uses estimated character/word timing.',
            concurrency_note: 'Up to two preview/render jobs run concurrently per process; further jobs queue automatically and can be cancelled. Queue time counts toward the request timeout. Use unique output paths and await the MCP result; do not bypass the renderer because another task is running.',
            renderer_note: 'Baseline layout and word-scale anchoring are managed by the local renderer after font loading, not by the agent. Do not replace presets with per-word raster images aligned by ink bounds or claim a scripted substitute was rendered by this MCP. Deliberate bounce/rotation and kinetic layouts may move words away from the baseline as part of their animation.',
            preview_tool: 'preview_caption_template', render_tool: 'render_caption_template',
            requirements: ['Local Chrome/Chromium (or CAPTION_TEMPLATE_BROWSER_EXECUTABLE)', 'Prebuilt caption template bundle', 'ffprobe'],
            license_url: 'https://www.remotion.dev/pricing'
          }
          return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
        }
        const preview = request.params.name === 'preview_caption_template'
        if (!preview && request.params.name !== 'render_caption_template') throw new Error(`Unknown tool: ${request.params.name}`)
        const input = preview ? previewSchema.parse(args) : renderSchema.parse(args)
        if (preview && !('live_render' in input && input.live_render)) {
          const { getResourcePath } = await import('@main/utils')
          const imagePath = path.join(getResourcePath(), 'caption-templates', 'previews', `${input.template_id}.jpg`)
          if (fsSync.existsSync(imagePath)) {
            const data = {
              template_id: input.template_id,
              preview_image_path: imagePath,
              note: '3×3 JPG contact sheet (9 sampled frames with time labels). Instant and offline; motion phases are readable from the frame sequence. Pass live_render:true for a motion MP4 + poster preview.'
            }
            return {
              content: [
                { type: 'text', text: JSON.stringify(data) },
                { type: 'resource_link', uri: pathToFileURL(imagePath).href, name: path.basename(imagePath), mimeType: 'image/jpeg', description: 'Prebuilt 3×3 contact sheet (9 frames)' }
              ],
              structuredContent: data
            }
          }
        }
        if (!preview) {
          const render = renderSchema.parse(args)
          if ([render.captions, render.srt_path, render.text].filter((value) => value !== undefined).length !== 1) throw new Error('Provide exactly one of captions, srt_path or text')
          if (!render.text && (render.start_ms !== undefined || render.end_ms !== undefined)) throw new Error('start_ms/end_ms are only valid with plain text')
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
          const result = preview
            ? await runtime.renderCaptionPreview(previewSchema.parse(input), context)
            : await runtime.renderCaptionVideo(renderSchema.parse(input), context)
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
      content.push({ type: 'resource_link', uri: pathToFileURL(result.poster_path).href, name: path.basename(result.poster_path), mimeType: 'image/png' })
      const poster = await fs.readFile(result.poster_path)
      if (poster.length <= 4 * 1024 * 1024) content.push({ type: 'image', data: poster.toString('base64'), mimeType: 'image/png' })
    }
    return { content, structuredContent: { ...result } }
  }
}
