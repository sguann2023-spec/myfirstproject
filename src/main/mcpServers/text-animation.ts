import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { listSchema, previewSchema, renderSchema, TEXT_ANIMATIONS, TEXT_ANIMATION_VERSION } from './text-animations/model'
import { loadCaptionFonts, publicCaptionFont } from './caption-templates/fonts'
import type { TextAnimationRenderResult } from './text-animations/runtime'

const choiceGuidance = 'Choose a listed animation_id or an animations object with in, loop and out IDs in their matching slots. Use the same text, dimensions, fps, style and duration for matching preview and export. position_x and position_y are anchor fractions (0 to 1).'
// 三个文字类 namespace 必须互相点名，模型才会并列比较：caption-template 管跟语音同步的字幕，remocn 管独立的动效组件。
const roleBoundary = 'ROLE: text-animation animates the text itself with Jianying-style entrance/exit/loop presets (入场/出场/循环); for speech-synced captions use caption-template, for keyword emphasis, stickers and motion graphics use remocn.'

// codemode 只把 ≤400 字符的 namespace instructions 内联进每个 api() 答案头部；首句还会被截进提示词的 namespace 行，
// 而那条行按 namespace 总数平分 4096 字符，几十个 namespace 时只剩三十来个字符，所以首句不许重复服务名，
// 直接把"入场/出场/循环"这个唯一身份塞在最前面。
const namespaceInstructions = 'In/out/loop text animation presets (入场/出场/循环) for titles and 花字, without word timing. List with list_text_animations, compare with preview_text_animation, render with render_text_animation; Chinese names and ids both work. Compare with caption-template for speech-synced captions and remocn for keyword emphasis, stickers and motion graphics.'

const tools: Tool[] = [
  {
    name: 'list_text_animations', title: 'List Text Animations',
    description: 'List local Jianying-style text entrance/exit/loop animation presets (入场/出场/循环) and bundled fonts. Filter by category (in/out/loop/decor), q (Chinese/English name or ID), or unit. Lists motion duration (loop period for loops), with the 3×3 JPG contact sheets of the first 10 effects embedded below as images; call preview_text_animation(animation_ids, up to 10) to see any other effect\'s sheet before choosing. ' + roleBoundary,
    inputSchema: z.toJSONSchema(listSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_text_animation', title: 'Preview Text Animation',
    description: 'Instant prebuilt 3×3 JPG contact sheets (9 sampled frames with time labels, offline, no Chrome) returned inline as images — pass animation_ids (up to 10) to compare several effects in one call, or animation_id for one; live_render:true renders a motion MP4 plus a chronological keyframe contact sheet with your actual copy. ' + roleBoundary + ' ' + choiceGuidance,
    inputSchema: z.toJSONSchema(previewSchema, { target: 'draft-7' }) as Tool['inputSchema']
  },
  {
    name: 'render_text_animation', title: 'Render Animated Text',
    description: 'Render one animated title, or ordered non-overlapping cues (text/start_ms/end_ms) when each line needs its own timing. Global animations are inherited; each cue can override slots with animations, or use null to clear a slot. With video_path, preserve the source picture size and audio. Without a source, export a standalone black-canvas MP4. ' + roleBoundary + ' ' + choiceGuidance,
    inputSchema: { ...z.toJSONSchema(renderSchema, { target: 'draft-7' }), oneOf: [{ required: ['text'] }, { required: ['cues'] }] } as Tool['inputSchema']
  }
]

// 每次调用最多内联 10 张九宫格：命中再多也不会把回包撑爆。
const MAX_INLINE_PREVIEW_IMAGES = 10
function previewSheets(resources: string, ids: string[]): { id: string, path: string }[] {
  return ids
    .map((id) => ({ id, path: path.join(resources, 'text-animation', 'previews', `${id}.jpg`) }))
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

export default class TextAnimationServer {
  public mcpServer: McpServer

  constructor(private workspaceRoot: string = process.cwd(), private readRoots: string[] = []) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'text-animation', version: TEXT_ANIMATION_VERSION }, { capabilities: { tools: {} }, instructions: namespaceInstructions })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const args = request.params.arguments || {}
        if (request.params.name === 'list_text_animations') {
          const input = listSchema.parse(args)
          const { getResourcePath } = await import('@main/utils')
          const resources = getResourcePath()
          const fonts = await loadCaptionFonts(path.join(resources, 'fonts'))
          const query = input.q?.toLowerCase() ?? ''
          const animations = TEXT_ANIMATIONS.filter(preset =>
            (!input.category || input.category === preset.category || (input.category === 'decor' && 'has_decorations' in preset)) &&
            (!input.unit || input.unit === preset.unit) &&
            [preset.id, preset.name_zh, preset.name_en, preset.effect_id].some(name => name.toLowerCase().includes(query))
          ).map(preset => ({
            ...preset, default_duration_ms: preset.duration_ms, version: TEXT_ANIMATION_VERSION,
            has_decorations: 'has_decorations' in preset, ...(preset.category === 'loop' ? { period_ms: preset.duration_ms } : {})
          }))
          const sheets = previewSheets(resources, animations.slice(0, MAX_INLINE_PREVIEW_IMAGES).map((preset) => preset.id))
          const data = {
            animations, animation_count: animations.length,
            categories: { in: 'entrance', out: 'exit', loop: 'repeats during hold' },
            fonts: fonts.map(publicCaptionFont),
            default_font_id: 'noto-sans-cjk-sc',
            font_note: 'Use style.font_id in both preview and render. Font IDs come from manifest slugs. Fonts without CJK coverage fall back to bundled Noto for Chinese/CJK text.',
            engine: 'remotion', composition: 'TextAnimation',
            time_unit: 'absolute milliseconds',
            preview_tool: 'preview_text_animation', render_tool: 'render_text_animation',
            inline_preview_ids: sheets.map((sheet) => sheet.id),
            note: `3×3 JPG contact sheets for ${sheets.length} effects are embedded below as images; preview_text_animation(animation_ids, up to ${MAX_INLINE_PREVIEW_IMAGES}) returns the others.`,
            requirements: ['Local Chrome/Chromium (or CAPTION_TEMPLATE_BROWSER_EXECUTABLE)', 'Prebuilt motion bundle', 'FFmpeg for contact sheets and source audio', 'ffprobe for video_path renders'],
            license_url: 'https://www.remotion.dev/pricing'
          }
          return { content: [{ type: 'text', text: JSON.stringify(data) }, ...(await sheetContent(sheets))], structuredContent: data }
        }
        const preview = request.params.name === 'preview_text_animation'
        if (!preview && request.params.name !== 'render_text_animation') throw new Error(`Unknown tool: ${request.params.name}`)
        const input = preview ? previewSchema.parse(args) : renderSchema.parse(args)
        if (preview) {
          const parsed = input as z.infer<typeof previewSchema>
          const ids = [...new Set(parsed.animation_ids ?? (parsed.animation_id ? [parsed.animation_id] : []))].slice(0, MAX_INLINE_PREVIEW_IMAGES)
          if (!parsed.live_render) {
            if (parsed.animations) throw new Error('预置九宫格按单个动画返回；组合相位请传 live_render:true 现场渲染。')
            if (!ids.length) throw new Error('Provide animation_id or animation_ids')
            const { getResourcePath } = await import('@main/utils')
            const sheets = previewSheets(getResourcePath(), ids)
            if (sheets.length === ids.length) {
              const data = {
                previews: sheets.map((sheet) => ({ animation_id: sheet.id, preview_image_path: sheet.path })),
                note: '3×3 JPG contact sheets (9 sampled frames with time labels) embedded below as images. Instant and offline; motion phases are readable from the frame sequence. Pass live_render:true with a single animation_id for a motion MP4 rendered with your own copy.'
              }
              return { content: [{ type: 'text', text: JSON.stringify(data) }, ...(await sheetContent(sheets))], structuredContent: data }
            }
            // 单个动画缺九宫格时退回现场渲染；批量缺图直接报错，免得模型以为看到的是全部。
            if (ids.length > 1) throw new Error(`No offline contact sheet for: ${ids.filter((id) => !sheets.some((sheet) => sheet.id === id)).join(', ')}. Preview them one at a time.`)
          } else if (parsed.animation_ids) {
            throw new Error('live_render renders one effect: pass animation_id or animations')
          }
        }
        // Load the rendering engine only for a render, so tool discovery stays cheap and offline.
        const runtime = await import('./text-animations/runtime')
        const controller = new AbortController()
        const onAbort = () => controller.abort(extra.signal.reason)
        extra.signal.addEventListener('abort', onAbort, { once: true })
        if (extra.signal.aborted) onAbort()
        timeout = setTimeout(() => controller.abort(new Error('Text animation rendering timed out')), preview ? 5 * 60 * 1000 : runtime.TEXT_ANIMATION_RENDER_TIMEOUT_MS)
        try {
          const context = { workspaceRoot: this.workspaceRoot, readRoots: this.readRoots, signal: controller.signal }
          const result = preview
            ? await runtime.renderTextAnimationPreview(input as z.infer<typeof previewSchema>, context)
            : await runtime.renderTextAnimationVideo(input as z.infer<typeof renderSchema>, context)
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

  private async renderResult(result: TextAnimationRenderResult): Promise<CallToolResult> {
    const content: CallToolResult['content'] = [
      { type: 'text', text: JSON.stringify(result) },
      { type: 'resource_link', uri: result.video_url, name: path.basename(result.output_path), mimeType: 'video/mp4', description: 'Locally rendered text animation' }
    ]
    if (result.poster_path) {
      content.push({ type: 'resource_link', uri: pathToFileURL(result.poster_path).href, name: path.basename(result.poster_path), mimeType: 'image/png' })
      const poster = await fs.readFile(result.poster_path)
      if (poster.length <= 4 * 1024 * 1024) content.push({ type: 'image', data: poster.toString('base64'), mimeType: 'image/png' })
    }
    return { content, structuredContent: { ...result } }
  }
}
