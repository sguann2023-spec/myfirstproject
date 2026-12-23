import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type CallToolResult, CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { published } from './reviewed-presets'

import { FLOWER_TEXT_PRESETS, getFlowerTextPreset } from './flower-text/model'

const MAX_PREVIEWS = 8
const MAX_SHEET_BYTES = 512 * 1024
const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000
const MAX_TIMELINE_SECONDS = Number.MAX_SAFE_INTEGER / 1_000_000

const searchSchema = z.strictObject({
  q: z.string().trim().max(100).optional().describe('Search by preset ID, number, Chinese name, English name, or tag'),
  tags: z.array(z.string().trim().min(1).max(50)).max(10).optional().describe('Case-insensitive exact tags; all supplied tags must match'),
  offset: z.number().int().min(0).max(100_000).default(0).describe('Use next_offset from a previous page'),
  limit: z.number().int().min(1).max(50).default(20)
})
const presetId = z.string().trim().min(1).max(100).describe('Canonical ID from search_flower_text_presets')
const copy = z.string().trim().min(1).max(100).refine((text) => text.split(/\r?\n/).length <= 5, 'Use at most five lines')
const designShape = {
  x: z.number().min(0).max(1).optional().describe('Horizontal center as a screen fraction (0 = left, 1 = right)'),
  y: z.number().min(0).max(1).optional().describe('Vertical center as a screen fraction (0 = top, 1 = bottom)'),
  size: z.number().min(0.015).max(0.35).optional().describe('Text size as a fraction of the shorter canvas side')
}
const previewSchema = z.strictObject({
  preset_id: presetId.optional(),
  preset_ids: z.array(presetId).min(1).max(MAX_PREVIEWS).optional(),
  text: copy.optional().describe('Optional custom copy for a live preview'),
  ...designShape,
  width: z.number().int().min(128).max(1920).multipleOf(2).optional().describe('Live preview width in pixels (default 960)'),
  height: z.number().int().min(128).max(1920).multipleOf(2).optional().describe('Live preview height in pixels (default 540)'),
  fps: z.number().int().min(1).max(60).optional().describe('Live preview frames per second (default 30)'),
  duration: z.number().positive().max(15).optional().describe('Live preview duration in seconds (default 3, max 15)')
})
const addSchema = z.strictObject({
  preset_id: presetId,
  text: copy,
  start: z.number().min(0).max(MAX_TIMELINE_SECONDS).describe('Start on the project timeline, in seconds'),
  end: z.number().positive().max(MAX_TIMELINE_SECONDS).optional().describe('End on the project timeline, in seconds; use instead of duration'),
  duration: z.number().positive().max(MAX_TIMELINE_SECONDS).optional().describe('Length in seconds; use instead of end'),
  project_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Existing project ID; omit to use the existing default project'),
  ...designShape,
  track_name: z.string().trim().min(1).max(100).optional()
})

const tools: Tool[] = [
  {
    name: 'search_flower_text_presets', title: 'Search Flower Text Presets',
    description: 'Find local decorative text (花字) presets by Chinese or English name, ID, number, or tags. Use next_offset to get the next page.',
    inputSchema: z.toJSONSchema(searchSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_flower_text_preset', title: 'Preview Flower Text Preset',
    description: 'See the bundled JPEG contact sheet for one preset, or compare up to 8 using preset_ids. Supply custom text, placement, size, or canvas/timing options to render one new sheet locally without editing a project.',
    inputSchema: { ...z.toJSONSchema(previewSchema, { target: 'draft-7' }), oneOf: [{ required: ['preset_id'] }, { required: ['preset_ids'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'add_flower_text_preset', title: 'Add Flower Text to Project',
    description: 'Add an editable decorative text layer to an existing VectCut project in this workspace. Use vectcut-project.list_project to find its ID. Set start and exactly one of end or duration in seconds. This never creates a project.',
    inputSchema: { ...z.toJSONSchema(addSchema, { target: 'draft-7' }), oneOf: [{ required: ['end'] }, { required: ['duration'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]

function response(data: Record<string, unknown>, attachments: CallToolResult['content'] = []): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }, ...attachments] }
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

function searchPresets(args: unknown): CallToolResult {
  const { q, tags, offset, limit } = searchSchema.parse(args)
  const terms = q ? normalize(q).split(/\s+/u) : []
  const selectedTags = (tags ?? []).map(normalize)
  const matches = FLOWER_TEXT_PRESETS.filter(item => published.flower.has(item.id)).filter(({ id, number, name, english, tags }) => {
    const presetTags = tags.map(normalize)
    const names = [id, String(number), name, english].map(normalize)
    return selectedTags.every((tag) => presetTags.includes(tag)) && terms.every((term) =>
      names.some((value) => value.includes(term)) || presetTags.some((tag) => tag.includes(term)))
  })
  const presets = matches.slice(offset, offset + limit).map(({ id, number, name, english, tags, reference_start_ms, reference_end_ms, motion }) => ({
    id, number, name, english, tags, reference_start_ms, reference_end_ms,
    ...(typeof motion === 'string' ? { motion } : {})
  }))
  return response({ presets, total: matches.length, offset, limit, next_offset: offset + limit < matches.length ? offset + limit : null })
}

function requirePreset(id: string) {
  const preset = getFlowerTextPreset(id)
  if (!preset || !published.flower.has(id)) throw new Error(`Unavailable preset ID: ${id}; use search_flower_text_presets`)
  return preset
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return Boolean(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function readBundledSheet(id: string, signal: AbortSignal): Promise<Buffer | undefined> {
  const root = path.join(getResourcePath(), 'flower-text', 'previews')
  const filename = `${id}.jpg`
  if (path.posix.basename(filename) !== filename || path.win32.basename(filename) !== filename) {
    throw new Error('Invalid bundled flower text preset ID')
  }
  const file = path.join(root, filename)
  try {
    const stats = await fs.lstat(file)
    if (!stats.isFile() || stats.size > MAX_SHEET_BYTES) throw new Error(`Invalid bundled preview for ${id}`)
    return await fs.readFile(file, { signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function getLiveSheetPath(workspaceRoot: string, file: string): Promise<string> {
  const output = path.resolve(workspaceRoot, file)
  if (!isInside(workspaceRoot, output) || path.extname(output).toLowerCase() !== '.jpg') {
    throw new Error('Live preview must be a .jpg file inside the workspace')
  }
  if (!isInside(workspaceRoot, await fs.realpath(output))) throw new Error('Live preview must be inside the workspace')
  return output
}

function imageContent(jpeg: Uint8Array): CallToolResult['content'][number] {
  if (jpeg.byteLength > MAX_SHEET_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error('Invalid or oversized flower text preview JPEG')
  }
  return { type: 'image', data: Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength).toString('base64'), mimeType: 'image/jpeg' }
}

async function previewPresets(args: unknown, workspaceRoot: string, requestSignal: AbortSignal): Promise<CallToolResult> {
  const { preset_id, preset_ids, ...design } = previewSchema.parse(args)
  if ((preset_id === undefined) === (preset_ids === undefined)) throw new Error('Provide exactly one of preset_id or preset_ids')
  const presets = [...new Set(preset_ids ?? [preset_id!])].map(requirePreset)
  const live = Object.values(design).some((value) => value !== undefined)
  if (live) {
    if (presets.length !== 1) throw new Error('Custom previews render one preset at a time')
    const { id, name, english } = presets[0]
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)])
    await fs.mkdir(workspaceRoot, { recursive: true })
    const root = await fs.realpath(workspaceRoot)
    const { renderFlowerTextPreview } = await import('./flower-text/runtime')
    signal.throwIfAborted()
    const { jpeg, file, times_ms } = await renderFlowerTextPreview({ preset_id: id, ...design }, { workspaceRoot: root, signal }).catch(() => {
      signal.throwIfAborted()
      // Renderer errors may contain generated source; keep it out of the tool response.
      throw new Error('Could not render a local flower text preview. Check the project rendering bundle and local browser, or use a bundled preview.')
    })
    signal.throwIfAborted()
    const output = await getLiveSheetPath(root, file)
    return response({ mode: 'live', previews: [{ preset_id: id, preview_image_path: output, times_ms: times_ms.slice(0, 24) }] }, [
      { type: 'text', text: `${id}: ${name} (${english})` },
      { type: 'resource_link', uri: pathToFileURL(output).href, name: path.basename(output), mimeType: 'image/jpeg' },
      imageContent(jpeg)
    ])
  }
  const attachments: CallToolResult['content'] = []
  const previews: { preset_id: string }[] = []
  const missing_preset_ids: string[] = []
  for (const { id, name, english } of presets) {
    requestSignal.throwIfAborted()
    const jpeg = await readBundledSheet(id, requestSignal)
    if (!jpeg) {
      missing_preset_ids.push(id)
      continue
    }
    previews.push({ preset_id: id })
    const file = path.join(getResourcePath(), 'flower-text', 'previews', `${id}.jpg`)
    attachments.push({ type: 'text', text: `${id}: ${name} (${english})` },
      { type: 'resource_link', uri: pathToFileURL(file).href, name: path.basename(file), mimeType: 'image/jpeg' }, imageContent(jpeg))
  }
  if (!previews.length) throw new Error(`No bundled JPEG for ${missing_preset_ids.join(', ')}; choose one preset and supply text for a live preview`)
  return response({ mode: 'bundled', previews, ...(missing_preset_ids.length ? { missing_preset_ids } : {}) }, attachments)
}

export default class FlowerTextServer {
  public mcpServer: McpServer

  constructor(workspaceRoot: string = process.cwd(), sessionId?: string) {
    const root = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'flower-text', version: '1.0.0' }, {
      capabilities: { tools: {} },
      instructions: 'Decorative title and sticker text (花字). Search presets by Chinese or English, compare bundled JPEGs or preview your own copy, then place editable text on an existing VectCut project. For speech-synced captions use caption-template; for general entrance, exit and loop motion use text-animation.'
    })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, { signal }): Promise<CallToolResult> => {
      try {
        signal.throwIfAborted()
        const args = request.params.arguments ?? {}
        switch (request.params.name) {
          case 'search_flower_text_presets': return searchPresets(args)
          case 'preview_flower_text_preset': return await previewPresets(args, root, signal)
          case 'add_flower_text_preset': {
            const input = addSchema.parse(args)
            if ((input.end === undefined) === (input.duration === undefined)) throw new Error('Provide exactly one of end or duration')
            const end = input.end ?? input.start + input.duration!
            const endUs = Math.round(end * 1_000_000)
            if (!Number.isSafeInteger(endUs) || endUs <= Math.round(input.start * 1_000_000)) {
              throw new Error('The timeline range must be positive and representable')
            }
            requirePreset(input.preset_id)
            const { default: VectCutProjectServer } = await import('./vectcut-project')
            signal.throwIfAborted()
            const { project_id, duration, material_id, track_name, preset_id } = await new VectCutProjectServer(root, sessionId).addFlowerTextPreset(input, signal)
            return response({
              project_id, duration, material_id, preset_id,
              ...(track_name.length <= 100 ? { track_name } : {})
            })
          }
          default: throw new Error(`Unknown tool: ${request.params.name}`)
        }
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: (error instanceof Error ? error.message : String(error)).slice(0, 2048) }] }
      }
    })
  }
}
