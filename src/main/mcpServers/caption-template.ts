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
const captionRoleGuidance = 'ROLE BOUNDARY: caption-template is exclusively for adding timestamped animated subtitles to a person\'s speech. Always use caption-template for speech-synchronized caption animation; never implement it through Remocn or a scripted substitute. Use actual transcript timestamps for production; plain text/estimated timing is for previews or explicit estimates, not verified speech alignment. Remocn is a separate GIF-like motion-graphic/text-sticker system for independent keyword emphasis and full-screen animated demonstrations, not an alternative speech-caption renderer. text-animation is a separate direct-output renderer for STATIC captions plus intro/outro/loop title effects with no word-level timing; it is not an alternative for speech-synchronized caption animation — keep 逐字/语音同步字幕动画 requests here. CLOSED PRESET CATALOG: only the fixed preset ids returned by list_caption_templates exist; this renderer cannot create or imitate a new caption animation effect from a reference GIF/video. For a reference clip, match the closest returned preset family and state it is an approximation — never promise a custom replica. Jianying built-in decorative text/花字 presets belong to draft-elements (get_text_template_previews / add_text_template).'

const captionDesignGuidance = captionRoleGuidance + ' Be proactive with speech-caption typography and animation: explore returned fonts and animation families instead of always choosing the default white sans-serif/basic preset. Match the subtitle treatment to the spoken content: energetic pop/bounce for lively speech, word highlights or pills for spoken key terms and numbers, restrained styles for explanations/tutorials, handwriting for playful/personal speech, and cinematic styles for narration. Vary purposefully, not randomly; respect user/brand choices, CJK coverage and readability, and do not force variety into a uniform brief. Make suitable design choices without asking the user to art-direct every detail. Select only returned IDs and supported style fields. Each render call uses one template/font style for its supplied captions; do not invent per-cue styling parameters. Default to finished direct-output video; create an editable Jianying draft only on explicit user request. Honor explicit output requirements; use draft text tools when editable text layers are required.'
  + ' ' + emphasisTextGuidance
  + ' Do not use caption presets as independent text stickers, product presentations or PPT-style full-screen scenes. Discover Remocn for those roles; it is fully offline and provides component docs, registry source and local 3×3 JPG preview sheets, not rendered video.'
  + ' Baseline layout and word-scale anchoring are managed by the local renderer after font loading, not by the agent. Use these MCP tools for supported caption presets; do not replace them with per-word raster images aligned by ink bounds or claim a scripted substitute was rendered by this MCP. Deliberate bounce/rotation and kinetic layouts may move words away from the baseline as part of their animation.'
  + ' Up to two preview/render jobs run concurrently per process; further jobs queue automatically and can be cancelled. Queue time counts toward the request timeout. Use unique output paths and await the MCP result; do not bypass the renderer because another task is running.'

const tools: Tool[] = [
  {
    name: 'list_caption_templates', title: 'List Caption Templates and Fonts',
    description: 'List local Remotion caption templates and bundled OFL fonts for direct MP4 rendering from resources/fonts/FONT_MANIFEST.json. Match the requested family to a returned id and pass it as style.font_id to preview_caption_template or render_caption_template; never invent IDs or pass font paths. For Chinese, prefer supports_cjk=true; missing glyphs fall back to Noto. For editable Jianying drafts instead, use draft-elements.get_font_previews and pass its returned font name as font to draft text tools. The catalogs and identifiers are separate; do not interchange them or assume a font exists in both. Includes timing limitations. Offline; no rendering or login. ' + captionDesignGuidance,
    inputSchema: z.toJSONSchema(listSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_caption_template', title: 'Preview Caption Animation',
    description: 'Preview a caption template instantly as a prebuilt 3×3 JPG contact sheet (9 sampled frames with time labels, offline, no Chrome); pass live_render:true to render a short motion MP4 + PNG poster with the same renderer as render_caption_template instead. No editable Jianying draft is created. Select style.font_id from list_caption_templates and reuse it for final rendering. For editable draft font glyphs use draft-elements.get_font_previews; for draft layout/color/border/shadow use draft-elements.get_text_style_preview. Draft font names and size units are not interchangeable with this renderer. Returns a sheet image link, or a video file link and embedded poster when live_render:true. Live render requires local Chrome/Chromium and the bundled Remotion templates; no upload or transcription. When the brief leaves styling open, compare 2-3 meaningfully different font/animation pairings on representative text before choosing; avoid exhaustive previews. Check CJK glyphs, contrast, wrapping and motion readability, then reuse the selected settings. ' + captionRoleGuidance,
    inputSchema: z.toJSONSchema(previewSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'render_caption_template', title: 'Render Caption Video',
    description: 'Burn a fixed caption animation into a LOCAL video and return a new MP4 file, not an editable draft. Use for captioned video production or rendered effect verification as appropriate to the task; a separate explicit export request is not required. For editable Jianying draft text instead, use draft-elements.get_font_previews and add_text/add_batch_text/add_subtitle/modify_text with its returned font name; this renderer does not create editable draft text layers. Select style.font_id from list_caption_templates; match the preview ID if previewed, never a draft font name. Supply exactly one of captions, srt_path or text. All start_ms/end_ms timestamps (including words) are absolute milliseconds in the video. Caption and word intervals must be ordered and non-overlapping. Without words, timing is estimated, not speech-aligned. CJK text is split into characters for estimated timing. Plain text defaults to the whole video, or supply start_ms/end_ms. Keeps source dimensions and audio, re-encodes H.264/AAC at fps (default 30). Max 10 minutes / 4K pixels. Reads only workspace or configured read roots; writes only workspace; never overwrites. No arbitrary code, uploads, cloud API or ASR. Long-running: clients should use a 31-minute timeout. ' + captionDesignGuidance,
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
