import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type CallToolResult, CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { published } from './reviewed-presets'

import { getTitleTemplatePreset, TITLE_TEMPLATE_PRESETS } from './title-templates/model'

const MAX_PREVIEWS = 8
const MAX_SHEET_BYTES = 512 * 1024
const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000
const MAX_TIMELINE_SECONDS = Number.MAX_SAFE_INTEGER / 1_000_000

const searchSchema = z.strictObject({
  q: z.string().trim().max(100).optional().describe('Search by local ID, Chinese or English name, sample slot text, tags, source, or reference official ID'),
  tags: z.array(z.string().trim().min(1).max(50)).max(10).optional().describe('Case-insensitive exact tags; all supplied tags must match'),
  source: z.enum(['video', 'vectcut']).optional().describe('Filter by reference source. Both sources are rendered locally.'),
  offset: z.number().int().min(0).max(100_000).default(0).describe('Use next_offset from a previous page'),
  limit: z.number().int().min(1).max(50).default(20)
})
const presetId = z.string().trim().min(1).max(100).describe('Local preset ID from search_text_templates, not an official draft ID')
const textSlot = z.string().trim().min(1).max(160).refine((text) => text.split(/\r?\n/u).length <= 4, 'Use at most four lines per slot')
const texts = z.array(textSlot).min(1).max(12).describe('One replacement string per slot, in the order shown by search_text_templates')
const designShape = {
  x: z.number().min(0).max(1).optional().describe('Horizontal center as a screen fraction (0 = left, 1 = right)'),
  y: z.number().min(0).max(1).optional().describe('Vertical center as a screen fraction (0 = top, 1 = bottom)'),
  size: z.number().min(.2).max(2).optional().describe('Overall preset scale; 1 is the original fitted design size')
}
const previewSchema = z.strictObject({
  preset_id: presetId.optional(),
  preset_ids: z.array(presetId).min(1).max(MAX_PREVIEWS).optional().describe('Compare bundled JPEGs only; use preset_id for live previews'),
  texts: texts.optional(),
  ...designShape,
  width: z.number().int().min(128).max(1920).multipleOf(2).optional().describe('Live preview width in pixels'),
  height: z.number().int().min(128).max(1920).multipleOf(2).optional().describe('Live preview height in pixels'),
  fps: z.number().int().min(1).max(60).optional().describe('Live preview frames per second'),
  duration: z.number().positive().max(15).optional().describe('Live preview duration in seconds, at most 15')
})
const addSchema = z.strictObject({
  preset_id: presetId,
  texts,
  start: z.number().min(0).max(MAX_TIMELINE_SECONDS).describe('Start on the project timeline, in seconds'),
  end: z.number().positive().max(MAX_TIMELINE_SECONDS).optional().describe('End on the project timeline, in seconds; use instead of duration'),
  duration: z.number().positive().max(MAX_TIMELINE_SECONDS).optional().describe('Length in seconds; use instead of end'),
  ...designShape,
  track_name: z.string().trim().min(1).max(100).optional(),
  project_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Existing project ID; omit to use the existing default project')
})

const tools: Tool[] = [
  {
    name: 'search_text_templates', title: 'Search Text Templates',
    description: 'Find local composed title and title-card templates (文字模板 / 字卡) by Chinese or English name, sample text, tag, source, or ID. Results include sample copy for each editable slot. Use next_offset for the next page.',
    inputSchema: z.toJSONSchema(searchSchema, { target: 'draft-7', io: 'input' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_text_template', title: 'Preview Text Template',
    description: 'See the bundled JPEG contact sheet for one preset, or compare up to 8 using preset_ids. Use one preset_id with custom texts, placement, size, or canvas/timing options to render a fresh sheet locally without editing a project. Omit texts to use the sample copy.',
    inputSchema: { ...z.toJSONSchema(previewSchema, { target: 'draft-7' }), oneOf: [{ required: ['preset_id'] }, { required: ['preset_ids'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'add_text_template_preset', title: 'Add Text Template to Project',
    description: 'Add an editable title template to an existing local VectCut project. Find the project ID with vectcut-project.list_project and pass one text per slot. Provide start and exactly one of end or duration, in seconds. This never creates a project or touches a cloud draft.',
    inputSchema: { ...z.toJSONSchema(addSchema, { target: 'draft-7' }), oneOf: [{ required: ['end'] }, { required: ['duration'] }] } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]

function response(data: Record<string, unknown>, attachments: CallToolResult['content'] = []): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }, ...attachments] }
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

function searchPresets(args: unknown): CallToolResult {
  const { q, tags, source, offset, limit } = searchSchema.parse(args)
  const terms = q ? normalize(q).split(/\s+/u) : []
  const selectedTags = (tags ?? []).map(normalize)
  const matches = TITLE_TEMPLATE_PRESETS.filter(item => published.title.has(item.id)).filter((preset) => {
    if (source && preset.source !== source) return false
    const presetTags = preset.tags.map(normalize)
    if (!selectedTags.every((tag) => presetTags.includes(tag))) return false
    const fields = [preset.id, preset.name, preset.english, preset.source, preset.official_id ?? '', ...preset.slots].map(normalize)
    return terms.every((term) => fields.some((value) => value.includes(term)) || presetTags.some((tag) => tag.includes(term)))
  })
  const presets = matches.slice(offset, offset + limit).map(({ id, name, english, tags, slots, source, reference_start_ms, official_id }) => ({
    id, name, english, tags, slots, source,
    ...(reference_start_ms !== undefined ? { reference_start_ms } : {}),
    ...(official_id !== undefined ? { official_id } : {})
  }))
  return response({ presets, total: matches.length, offset, limit, next_offset: offset + limit < matches.length ? offset + limit : null })
}

function requirePreset(id: string, replacements?: string[]) {
  const preset = getTitleTemplatePreset(id)
  if (!preset || !published.title.has(id)) throw new Error(`Unavailable preset ID: ${id}; use search_text_templates`)
  if (replacements !== undefined && replacements.length !== preset.slots.length) {
    throw new Error(`Preset ${preset.id} requires exactly ${preset.slots.length} text slot(s); got ${replacements.length}`)
  }
  return preset
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return Boolean(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function readBundledSheet(file: string, signal: AbortSignal): Promise<Buffer | undefined> {
  try {
    const stats = await fs.lstat(file)
    if (!stats.isFile() || stats.size > MAX_SHEET_BYTES) throw new Error(`Invalid bundled preview: ${path.basename(file)}`)
    return await fs.readFile(file, { signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function sheetContent(file: string, jpeg: Uint8Array): CallToolResult['content'] {
  if (jpeg.byteLength > MAX_SHEET_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error('Invalid or oversized text template preview JPEG')
  }
  return [
    { type: 'resource_link', uri: pathToFileURL(file).href, name: path.basename(file), mimeType: 'image/jpeg' },
    { type: 'image', data: Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength).toString('base64'), mimeType: 'image/jpeg' }
  ]
}

async function previewPresets(args: unknown, workspaceRoot: string, requestSignal: AbortSignal): Promise<CallToolResult> {
  const { preset_id, preset_ids, ...design } = previewSchema.parse(args)
  if ((preset_id === undefined) === (preset_ids === undefined)) throw new Error('Provide exactly one of preset_id or preset_ids')
  const live = Object.values(design).some((value) => value !== undefined)
  if (live) {
    if (preset_id === undefined) throw new Error('Use one preset_id for a live preview; preset_ids is bundled only')
    const { id, name, english } = requirePreset(preset_id, design.texts)
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)])
    await fs.mkdir(workspaceRoot, { recursive: true })
    const root = await fs.realpath(workspaceRoot)
    const { renderTitleTemplatePreview } = await import('./title-templates/runtime')
    signal.throwIfAborted()
    const { jpeg, file, times_ms } = await renderTitleTemplatePreview({ preset_id: id, ...design }, { workspaceRoot: root, signal }).catch(() => {
      signal.throwIfAborted()
      // Renderer errors may expose internal paths or source.
      throw new Error('Could not render a local text template preview. Check the project rendering bundle and local browser, or use a bundled preview.')
    })
    signal.throwIfAborted()
    const output = path.resolve(root, file)
    if (!isInside(root, output) || path.extname(output).toLowerCase() !== '.jpg' || !isInside(root, await fs.realpath(output))) {
      throw new Error('Live preview must be a .jpg file inside the workspace')
    }
    return response({ mode: 'live', previews: [{ preset_id: id, preview_image_path: output, times_ms: times_ms.slice(0, 24) }] }, [
      { type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(output, jpeg)
    ])
  }

  const presets = [...new Set(preset_ids ?? [preset_id!])].map((id) => requirePreset(id))
  const root = path.join(getResourcePath(), 'text-template', 'previews')
  const attachments: CallToolResult['content'] = []
  const previews: { preset_id: string }[] = []
  const missing_preset_ids: string[] = []
  for (const { id, name, english } of presets) {
    requestSignal.throwIfAborted()
    const filename = `${id}.jpg`
    if (path.posix.basename(filename) !== filename || path.win32.basename(filename) !== filename) {
      throw new Error('Invalid bundled text template preset ID')
    }
    const file = path.join(root, filename)
    const jpeg = await readBundledSheet(file, requestSignal)
    if (!jpeg) {
      missing_preset_ids.push(id)
      continue
    }
    previews.push({ preset_id: id })
    attachments.push({ type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(file, jpeg))
  }
  if (!previews.length) throw new Error(`No bundled JPEG for ${missing_preset_ids.join(', ')}; use one preset_id and provide a live option such as duration`)
  return response({ mode: 'bundled', previews, ...(missing_preset_ids.length ? { missing_preset_ids } : {}) }, attachments)
}

export default class TextTemplateServer {
  public mcpServer: McpServer

  constructor(workspaceRoot: string = process.cwd(), sessionId?: string) {
    const root = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'text-template', version: '1.0.0' }, {
      capabilities: { tools: {} },
      instructions: 'Use text-template for composed titles and title cards with editable text slots, including designs with built-in decoration and motion. Use caption-template for speech-synced subtitles and flower-text for decorative glyph styling (花字) of a single text block. The draft-elements tools get_text_template_previews and add_text_template are for authorized cloud Jianying draft workflows, not local projects. These presets are local and may approximate reference designs; official_id is reference metadata, not an interchangeable draft ID. This server does not access the cloud.'
    })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, { signal }): Promise<CallToolResult> => {
      try {
        signal.throwIfAborted()
        const args = request.params.arguments ?? {}
        switch (request.params.name) {
          case 'search_text_templates': return searchPresets(args)
          case 'preview_text_template': return await previewPresets(args, root, signal)
          case 'add_text_template_preset': {
            const input = addSchema.parse(args)
            if ((input.end === undefined) === (input.duration === undefined)) throw new Error('Provide exactly one of end or duration')
            const end = input.end ?? input.start + input.duration!
            const endUs = Math.round(end * 1_000_000)
            if (!Number.isSafeInteger(endUs) || endUs <= Math.round(input.start * 1_000_000)) {
              throw new Error('The timeline range must be positive and representable')
            }
            const preset = requirePreset(input.preset_id, input.texts)
            const { default: VectCutProjectServer } = await import('./vectcut-project')
            signal.throwIfAborted()
            const { project_id, duration, material_id, track_name } = await new VectCutProjectServer(root, sessionId)
              .addTitleTemplatePreset({ ...input, preset_id: preset.id }, signal)
            return response({
              project_id, duration, material_id, preset_id: preset.id,
              ...(typeof track_name === 'string' && track_name.length <= 100 ? { track_name } : {})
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
