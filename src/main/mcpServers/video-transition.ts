import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type CallToolResult, CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { VIDEO_TRANSITIONS } from './video-transitions/model'

const MAX_PREVIEWS = 8
const MAX_JPEG_BYTES = 512 * 1024
const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000
const fidelityNote = 'Local visual approximations, not native or cloud renders. cloud_render_supported is catalog metadata only; these tools never call the cloud.'
const clipRequirements = 'To add or replace a transition, use consecutive, touching image or video clips on the same track, in timeline order.'
const timelineNote = 'The visual transition is centered on the cut, holding each source at its clip boundary as needed. Original audio timing and levels are unchanged: audio still hard-cuts at the original edit, with no crossfade.'

const searchSchema = z.strictObject({
  q: z.string().trim().max(100).optional().describe('Search by ID, name, English name or tags'),
  offset: z.number().int().min(0).max(100_000).default(0).describe('Use next_offset from the previous page'),
  limit: z.number().int().min(1).max(50).default(20),
  implemented_only: z.boolean().optional().describe('Compatibility parameter: all searches return reviewed and selectable entries only'),
  cloud_render_supported: z.boolean().optional().describe('Filter by the catalog cloud support flag; does not enable cloud rendering')
})
const transitionId = z.string().trim().min(1).max(100).describe('Canonical selectable ID from search_video_transitions')
const sourcePath = z.string().trim().min(1).max(4096).optional().describe('Local image or video in the workspace or an approved read path; supply both paths or neither')
const duration = z.number().min(0.1).max(3).optional()
const previewSchema = z.strictObject({
  transition_id: transitionId.optional(),
  transition_ids: z.array(transitionId).min(1).max(MAX_PREVIEWS).optional().describe('Bundled previews only; do not supply live options'),
  first_path: sourcePath,
  second_path: sourcePath,
  duration: duration.describe('Live transition duration in seconds (0.1–3); omit to use the preset default')
})
const materialId = z.string().trim().min(1).max(100)
const setSchema = z.strictObject({
  project_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe('Existing project ID; omit to use the existing default project'),
  from_material_id: materialId.describe('Outgoing clip material_id from vectcut-project.query_project'),
  to_material_id: materialId.describe('Incoming clip material_id from vectcut-project.query_project'),
  transition: z.strictObject({
    id: transitionId,
    duration: duration.describe('Transition duration in seconds (0.1–3), no longer than either clip; omit for the preset default shortened to fit if needed')
  }).nullable().describe('Set or replace the transition at this cut; pass null to remove it')
})

const tools: Tool[] = [
  {
    name: 'search_video_transitions', title: 'Search Video Transitions',
    description: `Browse selectable transition presets by name, ID or tag. Only reviewed, usable transitions are listed. Use next_offset to page. ${fidelityNote}`,
    inputSchema: z.toJSONSchema(searchSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_video_transition', title: 'Preview Video Transition',
    description: `View a bundled JPEG contact sheet for transition_id or compare up to ${MAX_PREVIEWS} with transition_ids. For a live JPEG, use transition_id with both first_path and second_path, or supply duration alone to use demo media. A live preview does not edit the project. ${fidelityNote}`,
    inputSchema: {
      ...z.toJSONSchema(previewSchema, { target: 'draft-7' }),
      dependencies: { first_path: ['second_path'], second_path: ['first_path'] },
      oneOf: [
        { required: ['transition_id'], not: { required: ['transition_ids'] } },
        { required: ['transition_ids'], not: { anyOf: ['transition_id', 'first_path', 'second_path', 'duration'].map((key) => ({ required: [key] })) } }
      ]
    } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'set_video_transition', title: 'Set Video Transition Between Clips',
    description: `Set or replace an editable visual transition at an existing VectCut cut, or pass transition:null to remove it. ${clipRequirements} ${timelineNote} ${fidelityNote}`,
    inputSchema: z.toJSONSchema(setSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  }
]

function response(data: Record<string, unknown>, attachments: CallToolResult['content'] = []): CallToolResult {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }, ...attachments] }
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

function searchTransitions(args: unknown): CallToolResult {
  const { q, cloud_render_supported, offset, limit } = searchSchema.parse(args)
  const terms = q ? normalize(q).split(/\s+/u) : []
  const matches = VIDEO_TRANSITIONS.filter(entry => {
    if (cloud_render_supported !== undefined && entry.cloud_render_supported !== cloud_render_supported) return false
    const fields = [entry.id, entry.name, entry.english, ...entry.tags].map(normalize)
    return terms.every(term => fields.some(value => value.includes(term)))
  })
  const transitions = matches.slice(offset, offset + limit).map(({ id, name, english, tags, duration, fidelity, cloud_render_supported, reference_index }) => ({
    id, name, english, tags, duration, cloud_render_supported, fidelity, reference_index, selectable: true
  }))
  return response({
    transitions, total: matches.length, implemented_total: VIDEO_TRANSITIONS.length, offset, limit,
    next_offset: offset + limit < matches.length ? offset + limit : null,
    fidelity: 'approximation', note: fidelityNote
  })
}

function requireTransition(id: string) {
  const preset = VIDEO_TRANSITIONS.find(entry => entry.id === id)
  if (!preset || preset.id !== id) throw new Error(`Unknown or unimplemented transition ID: ${id}; use search_video_transitions`)
  return preset
}

function sheetContent(file: string, jpeg: Uint8Array): CallToolResult['content'] {
  if (jpeg.byteLength > MAX_JPEG_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error('Invalid or oversized video transition preview JPEG')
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

async function previewTransitions(args: unknown, workspaceRoot: string, readRoots: string[], requestSignal: AbortSignal): Promise<CallToolResult> {
  const { transition_id, transition_ids, ...options } = previewSchema.parse(args)
  if ((transition_id === undefined) === (transition_ids === undefined)) {
    throw new Error('Provide exactly one of transition_id or transition_ids')
  }
  if ((options.first_path === undefined) !== (options.second_path === undefined)) {
    throw new Error('Provide both first_path and second_path, or omit both to use demo media')
  }
  if (Object.values(options).some((value) => value !== undefined)) {
    if (transition_id === undefined) throw new Error('transition_ids is bundled-only; use transition_id for a live preview')
    const { id, name, english } = requireTransition(transition_id)
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(PREVIEW_TIMEOUT_MS)])
    const { renderVideoTransitionPreview } = await import('./video-transitions/runtime')
    signal.throwIfAborted()
    await fs.mkdir(workspaceRoot, { recursive: true })
    const { file, jpeg, times_ms } = await renderVideoTransitionPreview({ transition_id: id, ...options }, { workspaceRoot, readRoots, signal })
    signal.throwIfAborted()
    const root = await fs.realpath(workspaceRoot)
    const output = await fs.realpath(path.resolve(workspaceRoot, file))
    const relative = path.relative(root, output)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || path.extname(output).toLowerCase() !== '.jpg') {
      throw new Error('Live preview must be a .jpg file inside the workspace')
    }
    return response({ mode: 'live', fidelity: 'approximation', previews: [{ transition_id: id, preview_image_path: output, times_ms }] }, [
      { type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(output, jpeg)
    ])
  }

  const presets = [...new Set(transition_ids ?? [transition_id!])].map(requireTransition)
  const location = path.join(getResourcePath(), 'video-transition', 'previews')
  const previews: { transition_id: string; preview_image_path: string }[] = []
  const missing_transition_ids: string[] = []
  const content: CallToolResult['content'] = []
  for (const { id, name, english } of presets) {
    requestSignal.throwIfAborted()
    const filename = `${id}.jpg`
    if (path.posix.basename(filename) !== filename || path.win32.basename(filename) !== filename) {
      throw new Error('Invalid bundled video transition ID')
    }
    const file = path.join(location, filename)
    const jpeg = await readBundledSheet(file, requestSignal)
    if (!jpeg) {
      missing_transition_ids.push(id)
      continue
    }
    previews.push({ transition_id: id, preview_image_path: file })
    content.push({ type: 'text', text: `${id}: ${name} (${english})` }, ...sheetContent(file, jpeg))
  }
  if (!previews.length) throw new Error(`No bundled JPEG for ${missing_transition_ids.join(', ')}; choose one transition and supply a live preview option`)
  return response({ mode: 'bundled', fidelity: 'approximation', previews, ...(missing_transition_ids.length ? { missing_transition_ids } : {}) }, content)
}

export default class VideoTransitionServer {
  public mcpServer: McpServer

  constructor(workspaceRoot: string = process.cwd(), readRoots: string[] = [], sessionId?: string) {
    const root = path.resolve(workspaceRoot)
    this.mcpServer = new McpServer({ name: 'video-transition', version: '1.0.0' }, {
      capabilities: { tools: {} },
      instructions: `Search, preview and apply visual transitions between existing VectCut clips, not animations or effects on a single clip. ${clipRequirements} ${timelineNote} ${fidelityNote}`
    })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, { signal }): Promise<CallToolResult> => {
      try {
        signal.throwIfAborted()
        const args = request.params.arguments ?? {}
        switch (request.params.name) {
          case 'search_video_transitions': return searchTransitions(args)
          case 'preview_video_transition': return await previewTransitions(args, root, readRoots, signal)
          case 'set_video_transition': {
            const { transition, ...cut } = setSchema.parse(args)
            if (transition) requireTransition(transition.id)
            const { default: VectCutProjectServer } = await import('./vectcut-project')
            signal.throwIfAborted()
            return response(await new VectCutProjectServer(root, sessionId).setVideoTransition({ ...cut, transition }, signal))
          }
          default: throw new Error(`Unknown tool: ${request.params.name}`)
        }
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: (error instanceof Error ? error.message : String(error)).slice(0, 2048) }] }
      }
    })
  }
}
