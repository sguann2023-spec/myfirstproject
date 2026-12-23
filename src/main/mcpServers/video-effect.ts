import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type CallToolResult, CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { VIDEO_EFFECTS, effectAnchors } from './video-effects/model'

const MAX_PREVIEWS = 8
const MAX_JPEG_BYTES = 512 * 1024
const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000
const MAX_TIMELINE_SECONDS = Number.MAX_SAFE_INTEGER / 1_000_000
const fidelityNote = 'Local approximations, not cloud renders. For anchor=face presets only, auto_face:true samples one visible face locally with YuNet. Not identity tracking, body segmentation or reliable redaction. Use manual anchors for ambiguous or missed faces.'

const searchSchema = z.strictObject({
  q: z.string().trim().max(100).optional().describe('Search by ID, name, or the English name and tags of a local effect'),
  category: z.enum(['scene', 'character']).optional().describe('Filter to scene (画面特效) or character (人物特效) effects'),
  implemented_only: z.boolean().optional().describe('Compatibility parameter: all searches return reviewed and selectable entries only'),
  offset: z.number().int().min(0).max(100_000).default(0).describe('Use next_offset from a previous page'),
  limit: z.number().int().min(1).max(50).default(20)
})
const effectId = z.string().trim().min(1).max(100).describe('Canonical selectable ID from search_video_effects')
const effectControls = {
  intensity: z.number().min(0).max(1).optional().describe('Effect strength from 0 to 1'),
  x: z.number().min(0).max(1).optional().describe('Manual horizontal anchor fraction (0 = left, 1 = right)'),
  y: z.number().min(0).max(1).optional().describe('Manual vertical anchor fraction (0 = top, 1 = bottom)'),
  anchors: effectAnchors.optional().describe('Ordered subject keyframes, time in seconds from effect start. Use the face/body center as indicated by the preset. Rotation is in degrees.'),
  auto_face: z.boolean().optional().describe('Opt in to local single-face analysis of a video (face presets only). Manual anchors take precedence. For automatic anchors, scale is a multiplier and x/y are ignored.'),
  scale: z.number().min(0.2).max(3).optional().describe('Effect scale from 0.2 to 3')
}
const previewSchema = z.strictObject({
  effect_id: effectId.optional(),
  effect_ids: z.array(effectId).min(1).max(MAX_PREVIEWS).optional(),
  source_path: z.string().trim().min(1).max(4096).optional().describe('Local image or video within the workspace or an approved read path; omit to use the demo source'),
  ...effectControls,
  duration: z.number().positive().max(15).optional().describe('Live preview duration in seconds, up to 15')
})
const setSchema = z.strictObject({
  project_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Existing project ID; omit to use the existing default project'),
  material_id: z.string().trim().min(1).max(100).describe('Image or video clip material_id from vectcut-project.query_project'),
  effects: z.array(z.strictObject({
    id: effectId,
    start: z.number().min(0).max(MAX_TIMELINE_SECONDS).optional().describe('Start in seconds relative to the clip; defaults to the clip start'),
    end: z.number().positive().max(MAX_TIMELINE_SECONDS).optional().describe('End in seconds relative to the clip; defaults to the clip end'),
    ...effectControls
  })).max(8).describe('Replacement effect stack; pass [] to clear all effects on this clip')
})

const tools: Tool[] = [
  {
    name: 'search_video_effects', title: 'Search Video Effects',
    description: `Browse video and character effect presets by name, ID, tag or category. Only reviewed presets appear; reference-only or unverified drafts are excluded. Use next_offset to page. ${fidelityNote}`,
    inputSchema: z.toJSONSchema(searchSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_video_effect', title: 'Preview Video Effect',
    description: `View a bundled JPEG for effect_id, or compare up to 8 using effect_ids. Supply a source or any effect setting to render one new JPEG locally without editing a project. ${fidelityNote}`,
    inputSchema: { ...z.toJSONSchema(previewSchema, { target: 'draft-7' }), oneOf: [{ required: ['effect_id'] }, { required: ['effect_ids'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'set_video_effects', title: 'Set Video Effects on a Clip',
    description: `Replace up to 8 editable effects on an existing VectCut clip, or pass [] to clear them. Scene effects work on images and videos; character effects require video. Times are clip-relative seconds, not project time. ${fidelityNote}`,
    inputSchema: z.toJSONSchema(setSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  }
]

function response(data: Record<string, unknown>, attachments: CallToolResult['content'] = []): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }, ...attachments] }
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

function searchEffects(args: unknown): CallToolResult {
  const { q, category: selectedCategory, offset, limit } = searchSchema.parse(args)
  const terms = q ? normalize(q).split(/\s+/u) : []
  const matches = VIDEO_EFFECTS.filter(entry => {
    if (selectedCategory && entry.category !== selectedCategory) return false
    const fields = [entry.id, entry.name, entry.category, entry.english, ...entry.tags].map(normalize)
    return terms.every(term => fields.some(value => value.includes(term)))
  }).map(({ id, name, english, category, anchor, tags, fidelity, reference_index }) => ({
    id, name, english, category, anchor, tags, fidelity, reference_index, selectable: true
  }))
  return response({
    effects: matches.slice(offset, offset + limit),
    total: matches.length, implemented_total: VIDEO_EFFECTS.length, offset, limit,
    next_offset: offset + limit < matches.length ? offset + limit : null,
    fidelity: 'approximation', note: fidelityNote
  })
}

function requireEffect(id: string) {
  const effect = VIDEO_EFFECTS.find(entry => entry.id === id)
  if (!effect || effect.id !== id) throw new Error(`Unknown or unimplemented effect ID: ${id}; use search_video_effects`)
  return effect
}

function sheetContent(file: string, jpeg: Uint8Array): CallToolResult['content'] {
  if (jpeg.byteLength > MAX_JPEG_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error('Invalid or oversized video effect preview JPEG')
  }
  return [
    { type: 'resource_link', uri: pathToFileURL(file).href, name: path.basename(file), mimeType: 'image/jpeg' },
    { type: 'image', data: Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength).toString('base64'), mimeType: 'image/jpeg' }
  ]
}

async function readBundledSheet(file: string, signal: AbortSignal): Promise<Buffer | undefined> {
  try {
    const stats = await fs.lstat(file)
    if (!stats.isFile() || stats.size > MAX_JPEG_BYTES) throw new Error(`Invalid bundled preview JPEG: ${path.basename(file)}`)
    return await fs.readFile(file, { signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function previewEffects(args: unknown, workspaceRoot: string, readRoots: string[], requestSignal: AbortSignal): Promise<CallToolResult> {
  const { effect_id, effect_ids, ...options } = previewSchema.parse(args)
  if ((effect_id === undefined) === (effect_ids === undefined)) throw new Error('Provide exactly one of effect_id or effect_ids')
  const presets = [...new Set(effect_ids ?? [effect_id!])].map(requireEffect)
  if (Object.values(options).some((value) => value !== undefined)) {
    if (presets.length !== 1) throw new Error('Live previews render one effect at a time')
    const { id, name, english } = presets[0]
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)])
    const { renderVideoEffectPreview } = await import('./video-effects/runtime')
    signal.throwIfAborted()
    await fs.mkdir(workspaceRoot, { recursive: true })
    const { file, jpeg, times_ms, auto_face_anchors } = await renderVideoEffectPreview({ effect_id: id, ...options }, { workspaceRoot, readRoots, signal })
    signal.throwIfAborted()
    const root = await fs.realpath(workspaceRoot)
    const output = await fs.realpath(path.resolve(workspaceRoot, file))
    const relative = path.relative(root, output)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || path.extname(output).toLowerCase() !== '.jpg') {
      throw new Error('Live preview must be a .jpg file inside the workspace')
    }
    return response({ mode: 'live', fidelity: 'approximation', previews: [{ effect_id: id, preview_image_path: output, times_ms, ...(auto_face_anchors ? { anchors: auto_face_anchors } : {}) }] }, [
      { type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(output, jpeg)
    ])
  }

  const location = path.join(getResourcePath(), 'video-effect', 'previews')
  const previews: { effect_id: string; preview_image_path: string }[] = []
  const missing_effect_ids: string[] = []
  const content: CallToolResult['content'] = []
  for (const { id, name, english } of presets) {
    requestSignal.throwIfAborted()
    const filename = `${id}.jpg`
    if (path.posix.basename(filename) !== filename || path.win32.basename(filename) !== filename) {
      throw new Error('Invalid bundled video effect ID')
    }
    const file = path.join(location, filename)
    const jpeg = await readBundledSheet(file, requestSignal)
    if (!jpeg) {
      missing_effect_ids.push(id)
      continue
    }
    previews.push({ effect_id: id, preview_image_path: file })
    content.push({ type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(file, jpeg))
  }
  if (!previews.length) throw new Error(`No bundled JPEG for ${missing_effect_ids.join(', ')}; choose one effect and supply a duration for a live preview`)
  return response({ mode: 'bundled', fidelity: 'approximation', previews, ...(missing_effect_ids.length ? { missing_effect_ids } : {}) }, content)
}

export default class VideoEffectServer {
  public mcpServer: McpServer

  constructor(workspaceRoot: string = process.cwd(), readRoots: string[] = [], sessionId?: string) {
    const root = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'video-effect', version: '1.0.0' }, {
      capabilities: { tools: {} },
      instructions: `Search, preview and apply local screen and character effects to VectCut clips. These are effects on a clip, not clip entrance/exit animations, transitions, or caption styles. ${fidelityNote}`
    })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, { signal }): Promise<CallToolResult> => {
      try {
        signal.throwIfAborted()
        const args = request.params.arguments ?? {}
        switch (request.params.name) {
          case 'search_video_effects': return searchEffects(args)
          case 'preview_video_effect': return await previewEffects(args, root, readRoots, signal)
          case 'set_video_effects': {
            const input = setSchema.parse(args)
            for (const { id, start, end } of input.effects) {
              requireEffect(id)
              if (end !== undefined && end <= (start ?? 0)) throw new Error(`Effect ${id} must end after its start`)
            }
            const { default: VectCutProjectServer } = await import('./vectcut-project')
            signal.throwIfAborted()
            return response(await new VectCutProjectServer(root, sessionId).setVideoEffects(input, signal, readRoots))
          }
          default: throw new Error(`Unknown tool: ${request.params.name}`)
        }
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: (error instanceof Error ? error.message : String(error)).slice(0, 2048) }] }
      }
    })
  }
}
