import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type CallToolResult, CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import {
  getMediaAnimation, MEDIA_ANIMATION_VERSION, MEDIA_ANIMATIONS, mediaAnimationsSchema, OFFICIAL_MEDIA_ANIMATIONS
} from './media-animations/model'

const MAX_OFFLINE_PREVIEWS = 10
const MAX_OFFLINE_SHEET_BYTES = 512 * 1024
const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000
const RENDER_TIMEOUT_MS = 25 * 60 * 1000
const namespaceInstructions = 'Animate image/video clips (入场/出场/组合), not text, captions or transitions between clips. List local presets with list_media_animations, inspect JPEG grids or a live MP4 with preview_media_animation, and use render_media_animation for a standalone MP4. For an existing timeline, use vectcut-project.set_media_animation instead. These are local approximations, not cloud renders.'

const listSchema = z.strictObject({
  q: z.string().trim().max(100).optional().describe('Search by ID, Chinese name or English name'),
  category: z.enum(['in', 'out', 'combo', 'loop']).optional().describe('loop selects implemented repeating combo presets'),
  media: z.enum(['image', 'video']).optional().describe('Filter to presets usable with the selected source kind'),
  include_unimplemented: z.boolean().default(false).describe('Include nonselectable reference entries in a separate unimplemented array'),
  offset: z.number().int().min(0).max(100_000).default(0).describe('Use next_offset from a prior page'),
  limit: z.number().int().min(1).max(100).default(30)
})
const animationId = z.string().trim().min(1).max(100).describe('Canonical ID from list_media_animations (e.g. in:渐显)')
const liveShape = {
  animation_id: animationId.optional(),
  animations: mediaAnimationsSchema.nullable().optional().describe('Slots in, combo and out; each accepts { id, duration_ms? }'),
  source_path: z.string().trim().min(1).max(4096).optional().describe('One local video or image path or file URL, within the workspace or approved read paths. Omit for the bundled demo image.'),
  fps: z.number().int().min(1).max(60).optional().describe('Output frames per second, default 30')
}
const previewSchema = z.strictObject({
  ...liveShape,
  animation_ids: z.array(animationId).min(1).max(MAX_OFFLINE_PREVIEWS).optional().describe('Compare bundled demo sheets offline; no source or render options'),
  live_render: z.boolean().optional().describe('Force a fresh MP4 even if the single preset has a bundled demo sheet'),
  duration_ms: z.number().int().min(1).max(15_000).optional().describe('Live preview clip duration; video defaults to first 15 seconds or less, images to 3 seconds')
})
const renderSchema = z.strictObject({
  ...liveShape,
  duration_ms: z.number().int().min(1).max(600_000).optional().describe('Render this much from the start of the source. Defaults to the full video or 3 seconds for an image; maximum 600 seconds.'),
  output_path: z.string().trim().min(1).max(4096).optional().describe('A new .mp4 file inside the workspace; defaults to a unique artifact path')
})

const tools: Tool[] = [
  {
    name: 'list_media_animations', title: 'List Media Animations',
    description: 'Browse locally implemented clip entrance (in), exit (out) and combo animation approximations for images and videos. Filter by q, category (loop for repeating combo), and media. Read subsequent pages with next_offset. Unimplemented vendor names are optional reference only and cannot be used with the tools or timeline.',
    inputSchema: z.toJSONSchema(listSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_media_animation', title: 'Preview Media Animation',
    description: 'Compare up to 10 offline demo JPEG contact sheets with animation_ids, or preview one animation_id. A single preset without a bundled sheet falls back to live on the demo. Provide source_path, animations, or live_render:true to render a new MP4 (up to 15 seconds) and an inline 3×3 JPEG with nine timestamped frames from that MP4. For an outro, the effect ends at the preview clip end.',
    inputSchema: { ...z.toJSONSchema(previewSchema, { target: 'draft-7' }), oneOf: [{ required: ['animation_id'] }, { required: ['animation_ids'] }, { required: ['animations'] }] } as Tool['inputSchema']
  },
  {
    name: 'render_media_animation', title: 'Render Media Animation',
    description: 'Render one image or video with animation_id or matching in/combo/out slots in animations. Local video sound is retained; omit source_path for the bundled synthetic image. The standalone MP4 is written only to a new path within the workspace. For an existing project clip, prefer vectcut-project.set_media_animation to keep the animation editable.',
    inputSchema: { ...z.toJSONSchema(renderSchema, { target: 'draft-7' }), oneOf: [{ required: ['animation_id'] }, { required: ['animations'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]

function response(data: Record<string, unknown>, attachments: CallToolResult['content'] = []): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }, ...attachments] }
}

function listAnimations(args: unknown): CallToolResult {
  const input = listSchema.parse(args)
  const query = input.q?.toLowerCase() ?? ''
  const eligible = OFFICIAL_MEDIA_ANIMATIONS.flatMap(entry => {
    const preset = getMediaAnimation(entry.id)
    if (!preset && !input.include_unimplemented) return []
    if (input.media && preset && !preset.media.includes(input.media)) return []
    if (input.category === 'loop' ? preset?.behavior !== 'repeat' : input.category && input.category !== entry.category) return []
    if (![entry.id, entry.name, preset?.name_en ?? ''].some(value => value.toLowerCase().includes(query))) return []
    return [entry]
  })
  const animations = []
  const unimplemented = []
  for (const entry of eligible.slice(input.offset, input.offset + input.limit)) {
    const preset = getMediaAnimation(entry.id)
    if (!preset) {
      unimplemented.push({ ...entry, selectable: false, reason: 'not_implemented_locally' })
      continue
    }
    const { motion, ...listing } = preset
    // Measured tracks belong to the renderer, not the agent's catalog response.
    animations.push({ ...listing, motion: motion.kind === 'reference' ? { kind: motion.kind } : motion, selectable: true })
  }
  const end = input.offset + animations.length + unimplemented.length
  return response({
    animations,
    ...(input.include_unimplemented ? { unimplemented } : {}),
    total: eligible.length,
    implemented_total: MEDIA_ANIMATIONS.length,
    offset: input.offset,
    limit: input.limit,
    next_offset: end < eligible.length ? end : null,
    animation_version: MEDIA_ANIMATION_VERSION,
    fidelity: 'approximation',
    note: 'These tools render locally and never call the cloud. reference_calibration describes measured VectCut comparisons; it does not imply pixel identity.'
  })
}

function sheetContent(file: string, jpeg: Buffer): CallToolResult['content'] {
  return [
    { type: 'resource_link', uri: pathToFileURL(file).href, name: path.basename(file), mimeType: 'image/jpeg', description: '3×3 contact sheet of nine timestamped frames' },
    { type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }
  ]
}

async function offlinePreviews(ids: string[], signal?: AbortSignal): Promise<CallToolResult | undefined> {
  const location = path.join(getResourcePath(), 'media-animation', 'previews')
  const previews = []
  const missingIds = []
  const content: CallToolResult['content'] = []
  for (const id of ids) {
    signal?.throwIfAborted()
    const file = path.join(location, `${encodeURIComponent(id)}.jpg`)
    let jpeg: Buffer
    try {
      const stats = await fs.stat(file)
      if (!stats.isFile() || stats.size > MAX_OFFLINE_SHEET_BYTES) throw new Error(`Invalid bundled preview for ${id}`)
      jpeg = await fs.readFile(file, { signal })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      missingIds.push(id)
      continue
    }
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) throw new Error(`Invalid bundled JPEG for ${id}`)
    previews.push({ animation_id: id, preview_image_path: file })
    content.push({ type: 'text', text: `Demo preview of ${id}` }, ...sheetContent(file, jpeg))
  }
  if (ids.length === 1 && !previews.length) return undefined
  if (!previews.length) throw new Error('No offline contact sheets for these IDs; preview them one at a time for live demo fallbacks')
  return response({ mode: 'offline', previews, missing_animation_ids: missingIds, animation_version: MEDIA_ANIMATION_VERSION, fidelity: 'approximation' }, content)
}

export default class MediaAnimationServer {
  public mcpServer: McpServer

  constructor(workspaceRoot: string = process.cwd(), readRoots: readonly string[] = []) {
    this.mcpServer = new McpServer({ name: 'media-animation', version: MEDIA_ANIMATION_VERSION }, { capabilities: { tools: {} }, instructions: namespaceInstructions })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
      try {
        extra.signal?.throwIfAborted()
        const args = request.params.arguments ?? {}
        const name = request.params.name
        if (name === 'list_media_animations') return listAnimations(args)
        const preview = name === 'preview_media_animation'
        if (!preview && name !== 'render_media_animation') throw new Error(`Unknown tool: ${name}`)

        const input = preview ? previewSchema.parse(args) : renderSchema.parse(args)
        let selectedId = input.animation_id
        const ids = preview && 'animation_ids' in input ? input.animation_ids : undefined
        if ([selectedId, ids, input.animations].filter(value => value !== undefined).length !== 1) {
          throw new Error(`Provide exactly one of animation_id${preview ? ', animation_ids,' : ''} or animations`)
        }
        for (const id of ids ?? (selectedId ? [selectedId] : [])) {
          if (!getMediaAnimation(id)) throw new Error(`Unknown or unimplemented animation_id: ${id}; use list_media_animations`)
        }

        if (preview) {
          const live = 'live_render' in input && input.live_render
          const needsLive = live || input.source_path !== undefined || input.animations !== undefined || input.fps !== undefined || input.duration_ms !== undefined
          if (ids && needsLive) throw new Error('animation_ids is offline only; use animation_id or animations for a live preview')
          if (!needsLive) {
            const offlineIds = [...new Set(ids ?? [selectedId!])]
            const offline = await offlinePreviews(offlineIds, extra.signal)
            if (offline) return offline
            selectedId = offlineIds[0]
          }
        }

        const deadline = AbortSignal.timeout(preview ? PREVIEW_TIMEOUT_MS : RENDER_TIMEOUT_MS)
        const signal = extra.signal ? AbortSignal.any([extra.signal, deadline]) : deadline
        const runtime = await import('./media-animations/runtime')
        const context = { workspaceRoot, readRoots, signal }
        const renderInput = { ...input, animation_id: selectedId }
        const rendered = preview ? await runtime.renderMediaAnimationPreview(renderInput, context) : await runtime.renderMediaAnimationVideo(renderInput, context)
        const { result, jpeg } = rendered
        const content: CallToolResult['content'] = [
          { type: 'resource_link', uri: result.video_url, name: path.basename(result.output_path), mimeType: 'video/mp4', description: 'Locally rendered media animation' }
        ]
        if (jpeg && 'preview_image_path' in result && result.preview_image_path) content.push(...sheetContent(result.preview_image_path, jpeg))
        return response({ mode: preview ? 'live' : 'render', ...result }, content)
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: (error instanceof Error ? error.message : String(error)).slice(0, 4000) }] }
      }
    })
  }
}
