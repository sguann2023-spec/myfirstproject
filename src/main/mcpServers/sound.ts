import { randomUUID } from 'node:crypto'
import { stat as fsStat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { ossUploadService } from '@main/services/OssUploadService'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import { net } from 'electron'
import ipaddr from 'ipaddr.js'

import { resolveSeedAudioSubmissionModel } from '../../shared/seedAudioRequest'
import { validatePath } from './filesystem/types'
import { notifyAudioGenerated } from './notify-audio-generated'
import { getVectcutStore } from './vectcut-store'

const logger = loggerService.withContext('MCPServer:Sound')

const API_HOST = 'https://open.vectcut.com'
const SEED_AUDIO_ENDPOINTS = {
  generate: '/llm/tts/seed_audio/generate',
  dub: '/llm/tts/seed_audio/dub',
  separate: '/llm/tts/seed_audio/separate'
} as const
type SeedAudioTask = keyof typeof SEED_AUDIO_ENDPOINTS
const SEED_AUDIO_TIMEOUT_MS: Record<SeedAudioTask, number> = {
  generate: 5 * 60_000,
  dub: 15 * 60_000,
  separate: 5 * 60_000
}
const EXTERNAL_TRACKING_TIMEOUT_MS = 35 * 60_000
const TOKEN_REFRESH_TIMEOUT_MS = 30_000
const OAUTH_TOKEN_URL = 'https://mlbd8l6vgi13-demo.authing.cn/oidc/token'
const OAUTH_CLIENT_ID = '6901dd145dafc6f1f3143938'
const OAUTH_CLIENT_SECRET = '16a94e467e927cc09b3c8dc7ec92d420'
const MAX_SEED_AUDIO_15_AUDIO_REFERENCES = 6
const MAX_SEED_AUDIO_15_AUDIO_BYTES = 15 * 1024 * 1024
const MAX_IMAGE_REFERENCE_BYTES = 10 * 1024 * 1024
const MAX_SEPARATION_AUDIO_BYTES = 90 * 1024 * 1024
const MAX_SEED_AUDIO_15_VIDEO_BYTES = 200 * 1024 * 1024
const SEED_AUDIO_15_AUDIO_EXTENSIONS = new Set(['wav', 'mp3'])
const SEED_AUDIO_15_VIDEO_EXTENSIONS = new Set(['mp4', 'mov'])
const SEED_AUDIO_15_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff', 'gif', 'heic', 'heif'])

const FILE_UPLOAD_BUCKET = 'oss-hangzhou-mp4'
const FILE_UPLOAD_REGION = 'oss-cn-hangzhou'
const FILE_UPLOAD_FOLDER_TEMPLATE = 'agent_tmp/{uid}'
const FILE_UPLOAD_AUDIO_PREFIX = 'vectcut_seed_audio_reference_'
const FILE_UPLOAD_IMAGE_PREFIX = 'vectcut_seed_audio_image_reference_'
const FILE_UPLOAD_VIDEO_PREFIX = 'vectcut_seed_audio_video_reference_'
const FILE_UPLOAD_SIGN_EXPIRES_SECONDS = 60 * 60

const SEED_AUDIO_USE_CASES =
  'Use Sound (powered by Seed Audio 1.5) for on-screen dialogue, avatars, expressive performances, ambience, music, and sound effects, not plain narration. Use this, not speech-generate (generate_speech), for in-scene speech and character dubbing or lip-sync in digital human/avatar videos, motion comics, and AI-generated videos (real or fictional characters), as well as expressive or dramatic voice performances, ambience, background music, and sound effects. Use generate_speech only for plain off-screen narration that no character is meant to speak.'

const SEED_AUDIO_DIALOGUE_REFERENCE =
  'For a speaking character in an AI-generated video, if suitable dialogue audio is not already available, generate it before the video. Use the exact lines, emotion, dramatic tension, pacing, and pauses; keep music, ambience, and effects out of the lip-sync reference.'

const SEED_AUDIO_PROMPT_GUIDANCE =
  'Optional prompt guidance: use only the details that serve the scene. For music, name the lead, backing and accents, with specific instruments, groove and texture. ' +
  'Describe when layers enter, build, drop out or resolve, and what should stay clear in the mix. ' +
  'Example: dry felt piano starts alone; muted cello and soft brushed snare enter after four bars; drop the drums and lower the piano under dialogue; end on a soft cello note. ' +
  'For voices, describe distinctive timbre, accent and delivery of the exact lines. For ambience or effects, describe the space, what is near or far, and the material and timing of key sounds.'

const AUDIO_REFERENCE_SCHEMA = {
  type: 'string',
  description: 'HTTP(S) URL, file:// URL, or workspace path to WAV/MP3 audio (up to 15 MiB locally for generation).'
}
const IMAGE_REFERENCE_SCHEMA = {
  type: 'string',
  description: 'HTTP(S) URL, file:// URL, or workspace path to an image (up to 10 MiB locally). Cannot be combined with other references.'
}
const VIDEO_REFERENCE_SCHEMA = {
  type: 'string',
  description: 'HTTP(S) URL, file:// URL, or workspace path to a video. Local MP4/MOV files are uploaded internally.'
}
const HTTP_URL_PATTERN = /^[Hh][Tt][Tt][Pp][Ss]?:\/\/[^\\\s\x00-\x1f\x7f]+$/
const PUBLIC_MEDIA_URL_SCHEMA = {
  type: 'string', pattern: HTTP_URL_PATTERN.source, description: 'A publicly accessible HTTP(S) media URL.'
}
const MODEL_SCHEMA = {
  type: ['string', 'null'],
  description: 'Always submits with seed-audio-1.5. Omit the model or specify seed-audio-1.5; deprecated seed-audio-1.0 is treated as 1.5.'
}
const PROMPT_ALIASES = ['text_prompt', 'textPrompt', 'prompt', 'prompt_text', 'text']
const PROMPT_SCHEMA = {
  type: 'string',
  description: 'Creative audio prompt. For dialogue, include the exact lines and who speaks; add timbre, delivery or pauses where helpful. For music, ambience or effects, describe the layers and how they change over time when useful.'
}
const VOICE_ID_SCHEMA = { type: 'string', description: 'A registered voice or speaker ID.' }
const PUBLIC_VOICE_ID_SCHEMA = { ...VOICE_ID_SCHEMA, pattern: '^\\s*(?:speaker://)?[\\w.-]+\\s*$' }
const AUDIO_CONFIG_SCHEMA = { type: 'object', description: 'Optional audio output configuration such as format, sample rate, or speech rate.' }
const AUDIO_CONFIG_ALIASES = {
  format: ['format'],
  sample_rate: ['sample_rate', 'sampleRate'],
  speech_rate: ['speech_rate', 'speechRate'],
  loudness_rate: ['loudness_rate', 'loudnessRate'],
  pitch_rate: ['pitch_rate', 'pitchRate'],
  enable_subtitle: ['enable_subtitle', 'enableSubtitle']
}
const WATERMARK_ALIASES = { aigc_watermark: ['aigc_watermark', 'aigcWatermark'] }
const WATERMARK_SCHEMA = { type: ['object', 'boolean'], description: 'Optional boolean watermark flag or watermark configuration object.' }
const OUTPUT_FORMAT_SCHEMA = { type: 'string', enum: ['wav', 'mp3', 'pcm', 'ogg_opus'] }
const INCLUDE_VIDEO = 'video_url'
const INCLUDE_SUBTITLES = ['subtitles.srt', 'subtitles.jsonl']
const INCLUDE_SOURCE_SUBTITLES = ['subtitles_source.srt', 'subtitles_source.jsonl']
const includeSchema = (choices: string[]) => ({
  type: 'array', items: { type: 'string', enum: choices }, uniqueItems: true,
  description: 'Optional result URLs to include. Use video_url only when a video input is provided.'
})

const SEED_AUDIO_15_REFERENCE_ALIASES = {
  audio_url: ['audio_url', 'audioUrl', 'reference_audio', 'referenceAudio'],
  audio_data: ['audio_data', 'audioData'],
  voice_id: ['voice_id', 'voiceId'],
  speaker: ['speaker'],
  image_url: ['image_url', 'imageUrl', 'reference_image', 'referenceImage'],
  image_data: ['image_data', 'imageData'],
  video_url: ['video_url', 'videoUrl', 'reference_video', 'referenceVideo']
}
type SeedAudioReferenceField = keyof typeof SEED_AUDIO_15_REFERENCE_ALIASES
type SeedAudioReference = { field: SeedAudioReferenceField; value: string; name: string }

const aliasProperties = (aliases: string[], schema: Record<string, unknown>) =>
  Object.fromEntries(aliases.map(alias => [alias, schema]))
const referenceProperties = (schemas: Partial<Record<SeedAudioReferenceField, Record<string, unknown>>>) =>
  Object.fromEntries(Object.entries(schemas).flatMap(([field, schema]) =>
    SEED_AUDIO_15_REFERENCE_ALIASES[field as SeedAudioReferenceField].map(alias => [alias, schema])))
const oneOrMoreValues = (schema: Record<string, unknown>) => ({
  anyOf: [{ type: 'array', items: schema }, schema]
})

function generateInputSchema(external: boolean): Tool['inputSchema'] {
  const audioUrl = external ? { ...PUBLIC_MEDIA_URL_SCHEMA, description: 'Public HTTP(S) URL to WAV/MP3 audio.' } : AUDIO_REFERENCE_SCHEMA
  const mediaProperties = referenceProperties({
    audio_url: audioUrl,
    image_url: external ? PUBLIC_MEDIA_URL_SCHEMA : IMAGE_REFERENCE_SCHEMA,
    video_url: external ? PUBLIC_MEDIA_URL_SCHEMA : VIDEO_REFERENCE_SCHEMA,
    voice_id: external ? PUBLIC_VOICE_ID_SCHEMA : VOICE_ID_SCHEMA,
    speaker: external ? PUBLIC_VOICE_ID_SCHEMA : VOICE_ID_SCHEMA,
    ...(external ? {} : {
      audio_data: { type: 'string', description: 'Optional Base64 WAV/MP3 audio (up to 15 MiB decoded).' },
      image_data: { type: 'string', description: 'Optional Base64 image (up to 10 MiB decoded).' }
    })
  })
  const audioConfig = external ? {
    ...AUDIO_CONFIG_SCHEMA,
    additionalProperties: false,
    properties: Object.fromEntries(Object.entries(AUDIO_CONFIG_ALIASES).flatMap(([field, aliases]) =>
      aliases.map(alias => [alias, field === 'format' ? OUTPUT_FORMAT_SCHEMA : { type: field === 'enable_subtitle' ? 'boolean' : 'number' }])))
  } : AUDIO_CONFIG_SCHEMA
  const watermark = external ? {
    ...WATERMARK_SCHEMA,
    additionalProperties: false,
    properties: aliasProperties(WATERMARK_ALIASES.aigc_watermark, { type: 'boolean' })
  } : WATERMARK_SCHEMA

  return {
    type: 'object',
    additionalProperties: !external,
    anyOf: PROMPT_ALIASES.map(alias => ({ required: [alias] })),
    properties: {
      ...aliasProperties(PROMPT_ALIASES, PROMPT_SCHEMA),
      model: MODEL_SCHEMA,
      ...mediaProperties,
      ...aliasProperties(['referenceAudios', 'reference_audios'], oneOrMoreValues(audioUrl)),
      ...aliasProperties(['voiceIds', 'voice_ids'], oneOrMoreValues(external ? PUBLIC_VOICE_ID_SCHEMA : VOICE_ID_SCHEMA)),
      references: {
        type: 'array', maxItems: 7, description: 'Ordered references, each with exactly one media field or voice ID. Top-level convenience fields are appended.',
        items: {
          type: 'object', properties: mediaProperties,
          ...(external ? { additionalProperties: false, minProperties: 1, maxProperties: 1 } : {})
        }
      },
      include: includeSchema([INCLUDE_VIDEO, ...INCLUDE_SUBTITLES]),
      ...aliasProperties(['output_format', 'outputFormat'], OUTPUT_FORMAT_SCHEMA),
      ...aliasProperties(['audio_config', 'audioConfig'], audioConfig),
      watermark
    }
  }
}

const GENERATE_SEED_AUDIO_TOOL: Tool = {
  name: 'generate_seed_audio',
  description: SEED_AUDIO_USE_CASES + ' ' + SEED_AUDIO_DIALOGUE_REFERENCE + ' ' + SEED_AUDIO_PROMPT_GUIDANCE + ' ' +
    'Pass the returned url or filePath to generate_video in content as {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}. ' +
    'Seed Audio 1.5 accepts up to 6 audio/voice references (WAV/MP3, <=15 MiB per local audio) plus 1 video, or 1 image alone (<=10 MiB). ' +
    'Use references for exact ordering. Local media must be in the workspace.',
  inputSchema: generateInputSchema(false)
}
const EXTERNAL_SUBMIT_TOOL: Tool = {
  name: 'submit',
  description: SEED_AUDIO_USE_CASES + ' ' + SEED_AUDIO_DIALOGUE_REFERENCE + ' ' + SEED_AUDIO_PROMPT_GUIDANCE + ' ' +
    'Submit Seed Audio 1.5 generation and poll task_status for the generated audio url, then pass that URL as reference_audio to video generation. ' +
    'Media inputs must be public HTTP(S) URLs. Use up to 6 WAV/MP3 or registered voice references plus 1 video, or 1 image alone. ' +
    'Returns a process-local task_id; tasks expire after 1 hour, do not survive restarts, and are capped at 100.',
  inputSchema: generateInputSchema(true)
}
const validateExternalSubmit = new AjvJsonSchemaValidator().getValidator(EXTERNAL_SUBMIT_TOOL.inputSchema)

const DUB_SEED_AUDIO_TOOL: Tool = {
  name: 'dub_seed_audio',
  description: 'Translate and re-voice dialogue in an existing video with Seed Audio 1.5. Returns dubbed audio and optional video and subtitle URLs. Dubbing may take several minutes; if the request times out, completion and billing are unknown.',
  inputSchema: {
    type: 'object',
    properties: {
      model: MODEL_SCHEMA,
      video_url: VIDEO_REFERENCE_SCHEMA,
      videoUrl: VIDEO_REFERENCE_SCHEMA,
      target_language: { type: 'string', description: 'Target language code, e.g. en, zh, ja, or es-ES.' },
      targetLanguage: { type: 'string', description: 'Alias of target_language.' },
      dubbing_config: { type: 'object', properties: {
        target_language: { type: 'string' },
        dialogue_enhancement: { type: 'string', enum: ['off', 'low', 'medium', 'high'] },
        custom_subtitle: { type: 'object', properties: { format: { const: 'srt' }, url: { type: 'string' } }, required: ['format', 'url'] },
        glossaries: { type: 'array', maxItems: 20, items: { type: 'object', properties: { source: { type: 'string' }, target: { type: 'string' } }, required: ['source'] } }
      } },
      include: includeSchema([INCLUDE_VIDEO, ...INCLUDE_SUBTITLES, ...INCLUDE_SOURCE_SUBTITLES]),
      output_format: OUTPUT_FORMAT_SCHEMA,
      audio_config: AUDIO_CONFIG_SCHEMA,
      watermark: WATERMARK_SCHEMA
    },
    allOf: [
      { anyOf: [{ required: ['video_url'] }, { required: ['videoUrl'] }] },
      { anyOf: [{ required: ['target_language'] }, { required: ['targetLanguage'] }, { required: ['dubbing_config'] }, { required: ['dubbingConfig'] }] }
    ]
  }
}

const SEPARATE_SEED_AUDIO_TOOL: Tool = {
  name: 'separate_seed_audio',
  description: 'Separate an existing WAV/MP3 into requested speaker, sound effects, music, or composite tracks using Seed Audio 1.5. Returns the individual tracks and one task-level billing record.',
  inputSchema: {
    type: 'object',
    properties: {
      model: MODEL_SCHEMA,
      ...aliasProperties(PROMPT_ALIASES, { type: 'string', description: 'Describe which audio components to separate, e.g. isolate dialogue and background music.' }),
      audio_url: { type: 'string', description: 'HTTP(S) URL, file:// URL, or workspace path to a WAV/MP3 (up to 90 MiB locally).' },
      audioUrl: { type: 'string', description: 'Alias of audio_url.' },
      audio_data: { type: 'string', description: 'Base64 WAV/MP3 input (up to 90 MiB decoded), instead of audio_url.' },
      audioData: { type: 'string', description: 'Alias of audio_data.' },
      output_format: OUTPUT_FORMAT_SCHEMA,
      audio_config: AUDIO_CONFIG_SCHEMA,
      watermark: WATERMARK_SCHEMA
    },
    allOf: [
      { anyOf: PROMPT_ALIASES.map(alias => ({ required: [alias] })) },
      { anyOf: [{ required: ['audio_url'] }, { required: ['audioUrl'] }, { required: ['audio_data'] }, { required: ['audioData'] }] }
    ]
  }
}

const EXTERNAL_AUDIO_URL_FIELDS = new Set([...SEED_AUDIO_15_REFERENCE_ALIASES.audio_url, 'reference_audios', 'referenceAudios'])
const EXTERNAL_MEDIA_URL_FIELDS = new Set([
  ...EXTERNAL_AUDIO_URL_FIELDS, ...SEED_AUDIO_15_REFERENCE_ALIASES.image_url, ...SEED_AUDIO_15_REFERENCE_ALIASES.video_url
])

// Run after schema validation, but before normalization can hide a losing alias.
// Never probe a user URL; DNS policy remains the backend's responsibility.
function validateExternalMedia(args: Record<string, unknown>) {
  const validateUrls = (source: Record<string, unknown>) => {
    for (const [field, value] of Object.entries(source)) {
      if (!EXTERNAL_MEDIA_URL_FIELDS.has(field)) continue
      for (const item of Array.isArray(value) ? value : [value]) {
        const url = requirePublicHttpUrl(item, field)
        if (EXTERNAL_AUDIO_URL_FIELDS.has(field)) validateRemoteAudioFormat(url, field)
      }
    }
  }
  validateUrls(args)
  if (Array.isArray(args.references)) args.references.forEach(validateUrls)
}

function requirePublicHttpUrl(value: unknown, field: string): URL {
  if (typeof value !== 'string' || !HTTP_URL_PATTERN.test(value)) {
    invalidParams(`'${field}' requires public HTTP(S) URLs`)
  }
  let url: URL
  try { url = new URL(value) } catch { invalidParams(`'${field}' requires public HTTP(S) URLs`) }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (url.username || url.password ||
      (!ipaddr.isValid(host) && !host.includes('.')) || /(^|\.)(localhost|local|internal|test|invalid|lan|corp|home|intranet)$/.test(host) ||
      (ipaddr.isValid(host) && ipaddr.parse(host).range() !== 'unicast')) {
    invalidParams(`'${field}' requires public HTTP(S) URLs, not local/private addresses`)
  }
  return url
}

function validateRemoteAudioFormat(url: URL, field: string) {
  // Only a recognizable audio suffix on the pathname is conclusive; ignore host, query and fragment.
  let pathname = url.pathname
  try { pathname = decodeURIComponent(pathname) } catch { /* Keep the literal path if decoding fails. */ }
  if (/\.(pcm|ogg|ogg_opus|opus|m4a)$/i.test(pathname)) {
    invalidParams(`'${field}' only supports WAV/MP3 audio`)
  }
}

type PendingToken = {
  accessToken: string
  expiresAt: number
}

type SeedAudioGenerateResponse = {
  success?: boolean
  provider?: string
  model?: string
  url?: string
  text_prompt?: string
  voice_id?: string | null
  duration_seconds?: number
  resource_amount?: number
  project_id?: number
  [key: string]: unknown
}

function invalidParams(message: string): never {
  throw new McpError(ErrorCode.InvalidParams, message)
}

function seedAudioObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidParams(`'${field}' must be an object`)
  return value as Record<string, unknown>
}

function firstSeedAudioValue(args: Record<string, unknown>, ...aliases: string[]): unknown {
  return aliases.map(alias => args[alias]).find(value => value != null)
}

function seedAudioText(args: Record<string, unknown>, ...aliases: string[]): string | undefined {
  for (const alias of aliases) {
    const value = args[alias]
    if (value == null) continue
    if (typeof value !== 'string') invalidParams(`'${alias}' must be a string`)
    if (value.trim()) return value.trim()
  }
  return undefined
}

function selectSeedAudioOptions(options: Record<string, unknown>, aliases: Record<string, string[]>) {
  const selected: Record<string, unknown> = {}
  for (const [field, names] of Object.entries(aliases)) {
    const value = firstSeedAudioValue(options, ...names)
    if (value !== undefined) selected[field] = value
  }
  return selected
}

function referenceKind(field: SeedAudioReferenceField): 'audio' | 'image' | 'video' {
  if (field === 'video_url') return 'video'
  if (field === 'image_url' || field === 'image_data') return 'image'
  return 'audio'
}

const DATA_URL_PATTERN = /^data:([^;,]+)?;base64,(.+)$/i
const isHttpLikeUrl = (value: string) => /^https?:\/\//i.test(value)

const parseBase64DataUrl = (value: string): { mediaType: string; data: string } | null => {
  const normalized = String(value || '').trim()
  const match = normalized.match(DATA_URL_PATTERN)
  if (!match) return null
  return {
    mediaType: String(match[1] || '').trim(),
    data: String(match[2] || '').trim()
  }
}

class SoundServer {
  public mcpServer: McpServer
  private get store() {
    return getVectcutStore()
  }
  private accessToken: PendingToken | null = null
  private refreshPromise: Promise<string> | null = null

  // Bounded per-instance fallback: no upstream async endpoint is documented in this integration.
  private readonly tasks = new Map<string, { status: string; updatedAt: number; result?: Record<string, unknown> }>()

  constructor(private readonly options: { external?: boolean; runtimeSessionId?: string; workspaceRoot?: string } = {}) {
    this.mcpServer = this.createMcpServer()
  }

  public createMcpServer(): McpServer {
    const mcpServer = new McpServer(
      {
        name: 'sound',
        version: '1.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )
    this.setupHandlers(mcpServer)
    return mcpServer
  }

  private setupHandlers(mcpServer: McpServer) {
    mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.options.external ? [
        EXTERNAL_SUBMIT_TOOL,
        { name: 'task_status', description: 'Read one process-local task snapshot without waiting. Returns full result, billing, or failure. Only available on the submitting server instance.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } }
      ] : [GENERATE_SEED_AUDIO_TOOL, DUB_SEED_AUDIO_TOOL, SEPARATE_SEED_AUDIO_TOOL]
    }))

    mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name
      const args = request.params.arguments ?? {}

      try {
        if (this.options.external) {
          if (toolName === 'submit') return await this.submitExternalTask(args)
          if (toolName === 'task_status') {
            const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
            const task = this.tasks.get(taskId)
            if (!task || Date.now() - task.updatedAt > 3600_000) throw new Error('Unknown or expired process-local task_id; tasks do not survive restart')
            if (task.status === 'completed' && task.result && !task.result.filePath) await this.saveExternalAudioResult(task.result)
            const failed = task.status === 'failed'
            return { ...this.formatJsonResult({ ...task.result, task_id: taskId, status: task.status, success: !failed, action: 'task_status', tracking: 'process_local' }), ...(failed ? { isError: true } : {}) }
          }
          throw new Error(`Unknown external tool: ${toolName}`)
        }
        switch (toolName) {
          case 'generate_seed_audio':
            return await this.generateSeedAudio(args)
          case 'dub_seed_audio':
            return await this.runSeedAudioMediaTask('dub', args)
          case 'separate_seed_audio':
            return await this.runSeedAudioMediaTask('separate', args)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`Tool error: ${toolName}`, { error: message })
        if (this.options.external) return { ...this.formatJsonResult({ action: toolName, success: false, status: 'unknown', error: message }), isError: true }
        return {
          content: [{ type: 'text' as const, text: `Error: ${message}` }],
          isError: true
        }
      }
    })
  }

  private async saveExternalAudioResult(result: Record<string, unknown>) {
    try {
      const filePath = await notifyAudioGenerated({ workspaceRoot: this.options.workspaceRoot,
        runtimeSessionId: this.options.runtimeSessionId, audioUrl: result.url,
        text: String(result.text_prompt || ''), durationSeconds: result.duration_seconds,
        consumedPoints: this.settledPoints(result) })
      if (filePath) { result.filePath = filePath; result.file_path = filePath; delete result.saveError }
    } catch (error) { result.saveError = `Generation succeeded but saving failed: ${error instanceof Error ? error.message : String(error)}` }
  }

  private async submitExternalTask(args: Record<string, unknown>) {
    // Validate and normalize before allocating a task; URL inputs require no I/O.
    const prepared = await this.buildSeedAudio15Payload(args, 'generate')
    for (const [id, task] of this.tasks) {
      if (task.status !== 'running' && Date.now() - task.updatedAt > 3600_000) this.tasks.delete(id)
    }
    if (this.tasks.size >= 100) throw new Error('Process-local task capacity reached; retry after completed tasks expire')
    const taskId = randomUUID()
    const task: { status: string; updatedAt: number; result?: Record<string, unknown> } = { status: 'running', updatedAt: Date.now() }
    this.tasks.set(taskId, task)
    void (async () => {
      try {
        const { response, result } = await this.withRequestDeadline(
          EXTERNAL_TRACKING_TIMEOUT_MS, 'Generation tracking', async signal => {
            const response = await this.requestWithAuth(prepared.payload, 'generate', signal)
            const result = await response.json() as Record<string, unknown>
            return { response, result }
          }
        )
        task.result = result
        task.status = !response.ok || result.success === false || ['failed', 'error', 'cancelled'].includes(String(result.status)) ? 'failed' : 'completed'
        if (task.status === 'completed') await this.saveExternalAudioResult(result)
      } catch (error) {
        task.status = 'failed'
        task.result = { error: error instanceof Error ? error.message : String(error) }
      } finally { task.updatedAt = Date.now() }
    })()
    return this.formatJsonResult({ task_id: taskId, status: 'submitted', action: 'submit', tracking: 'process_local', expires_in_seconds: 3600, polling_hint: 'Call task_status on this server instance. Restart loses tasks.' })
  }

  private async ensureValidAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.accessToken && Date.now() < this.accessToken.expiresAt - 30_000) {
      return this.accessToken.accessToken
    }

    if (!forceRefresh && this.refreshPromise) {
      return this.refreshPromise
    }

    const refreshToken = String(this.store.get('auth.refresh_token') || '').trim()
    if (!refreshToken) {
      throw new Error('No refresh token found, please sign in first')
    }

    this.refreshPromise = this.refreshAccessToken(refreshToken)

    try {
      return await this.refreshPromise
    } finally {
      this.refreshPromise = null
    }
  }

  private async refreshAccessToken(refreshToken: string): Promise<string> {
    return this.withRequestDeadline(TOKEN_REFRESH_TIMEOUT_MS, 'Token refresh', signal =>
      this.fetchRefreshedAccessToken(refreshToken, signal)
    )
  }

  private async fetchRefreshedAccessToken(refreshToken: string, signal: AbortSignal): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: OAUTH_CLIENT_ID,
      client_secret: OAUTH_CLIENT_SECRET
    }).toString()

    const response = await net.fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body,
      signal
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`Token refresh failed (${response.status}): ${text || 'unknown error'}`)
    }

    const payload = (await response.json()) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
    }

    signal.throwIfAborted()
    const accessToken = String(payload.access_token || '').trim()
    if (!accessToken) {
      throw new Error('Token refresh returned no access token')
    }

    const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600
    this.accessToken = {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000
    }

    if (typeof payload.refresh_token === 'string' && payload.refresh_token.trim()) {
      this.store.set('auth.refresh_token', payload.refresh_token.trim())
    }

    return accessToken
  }

  private async withRequestDeadline<T>(ms: number, label: string, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(`${label} timed out; backend completion, output duration, and billing are unknown. Do not automatically retry.`)
        reject(error)
        controller.abort(error)
      }, ms)
    })
    try {
      return await Promise.race([request(controller.signal), timeout])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private async requestWithAuth(body: Record<string, unknown>, task: SeedAudioTask, signal: AbortSignal): Promise<Response> {
    const token = await this.ensureValidAccessToken()
    const requestBody = JSON.stringify(body)
    const doFetch = async (accessToken: string): Promise<Response> => {
      signal.throwIfAborted()
      return net.fetch(`${API_HOST}${SEED_AUDIO_ENDPOINTS[task]}`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: requestBody,
        signal
      })
    }

    let response = await doFetch(token)
    if (response.status === 401) {
      signal.throwIfAborted()
      void response.body?.cancel().catch(() => {})
      const refreshedToken = await this.ensureValidAccessToken(true)
      response = await doFetch(refreshedToken)
    }
    return response
  }

  private async requestSeedAudioResult(task: SeedAudioTask, payload: Record<string, unknown>) {
    return this.withRequestDeadline(SEED_AUDIO_TIMEOUT_MS[task], `Seed Audio ${task}`, async signal => {
      const response = await this.requestWithAuth(payload, task, signal)
      if (!response.ok) {
        const body = await response.text().catch(() => '')
        const note = [408, 504].includes(response.status)
          ? ' Backend completion, output duration, and billing are unknown; do not automatically retry.' : ''
        throw new Error(`Seed Audio ${task} failed (${response.status}): ${body || 'unknown error'}.${note}`)
      }
      return await response.json() as SeedAudioGenerateResponse
    })
  }

  private formatJsonResult(payload: Record<string, unknown>) {
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(payload, null, 2)
        }
      ]
    }
  }

  private normalizeLocalPath(input: string, fieldName: string): string {
    const raw = String(input || '').trim()
    if (!raw) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' contains an empty reference`)
    }
    if (raw.startsWith('file://')) {
      return fileURLToPath(raw)
    }
    return raw
  }

  private collectSeedAudio15References(args: Record<string, unknown>) {
    const references: SeedAudioReference[] = []
    const readReferences = (source: Record<string, unknown>, name?: string) => {
      const items: SeedAudioReference[] = []
      for (const [field, aliases] of Object.entries(SEED_AUDIO_15_REFERENCE_ALIASES) as [SeedAudioReferenceField, string[]][]) {
        const value = seedAudioText(source, ...aliases)
        if (value) items.push({ field, value, name: name ? `${name}.${field}` : field })
      }
      return items
    }
    if (args.references != null) {
      if (!Array.isArray(args.references)) invalidParams("'references' must be an array")
      for (const [i, item] of args.references.entries()) {
        const name = `references[${i}]`
        const items = readReferences(seedAudioObject(item, name), name)
        if (items.length !== 1) invalidParams(`'${name}' must contain exactly one media field or voice ID`)
        references.push(items[0])
      }
    }
    // Only the explicit array can express cross-type ordering. Append convenience inputs
    // deterministically without deduplicating positions used by the prompt.
    const append = (field: SeedAudioReferenceField, ...aliases: string[]) => {
      const value = firstSeedAudioValue(args, ...aliases)
      if (value === undefined) return
      const items = Array.isArray(value) ? value : [value]
      for (const [i, item] of items.entries()) {
        if (typeof item !== 'string' || !item.trim()) invalidParams(`'${aliases[0]}[${i}]' must be a non-empty string`)
        references.push({ field, value: item.trim(), name: `${aliases[0]}[${i}]` })
      }
    }
    append('audio_url', 'reference_audios', 'referenceAudios')
    references.push(...readReferences(args))
    append('voice_id', 'voice_ids', 'voiceIds')
    return references
  }

  private async buildSeedAudio15Payload(args: Record<string, unknown>, task: SeedAudioTask) {
    const payload: Record<string, unknown> = { model: resolveSeedAudioSubmissionModel(args.model) }
    if (this.options.external) {
      const validation = validateExternalSubmit(args)
      if (!validation.valid) invalidParams(validation.errorMessage || 'Invalid external Seed Audio arguments')
      validateExternalMedia(args)
    }
    const prompt = seedAudioText(args, ...PROMPT_ALIASES)
    if (task === 'dub') {
      if (prompt) invalidParams('Video dubbing does not support a prompt')
    } else {
      if (!prompt) invalidParams("'prompt' (or 'text_prompt') is required")
      payload.text_prompt = prompt
    }
    const references = this.collectSeedAudio15References(args)
    const audioCount = references.filter(ref => referenceKind(ref.field) === 'audio').length
    const videoCount = references.filter(ref => ref.field === 'video_url').length
    const imageCount = references.length - audioCount - videoCount
    if (task === 'generate') {
      if (audioCount > MAX_SEED_AUDIO_15_AUDIO_REFERENCES) invalidParams('At most 6 audio references including voice IDs are allowed')
      if (videoCount > 1) invalidParams('At most 1 reference video is allowed')
      if (imageCount > 1) invalidParams('At most 1 reference image is allowed')
      if (imageCount && (audioCount || videoCount)) invalidParams('Reference image cannot be combined with audio, voice, or video references')
    } else if (task === 'dub') {
      if (references.length !== 1 || !videoCount) invalidParams('Video dubbing requires exactly one source video')
      const targetLanguage = seedAudioText(args, 'target_language', 'targetLanguage')
      const rawConfig = firstSeedAudioValue(args, 'dubbing_config', 'dubbingConfig')
      const config = rawConfig === undefined ? {} : selectSeedAudioOptions(seedAudioObject(rawConfig, 'dubbing_config'), {
        target_language: ['target_language', 'targetLanguage'],
        dialogue_enhancement: ['dialogue_enhancement', 'dialogueEnhancement'],
        custom_subtitle: ['custom_subtitle', 'customSubtitle'],
        glossaries: ['glossaries']
      })
      const configLanguage = seedAudioText(config, 'target_language')
      if (!targetLanguage && !configLanguage) invalidParams("'target_language' is required for video dubbing")
      if (targetLanguage && configLanguage && targetLanguage !== configLanguage) invalidParams('Conflicting target_language values')
      if (targetLanguage) payload.target_language = targetLanguage
      if (config.custom_subtitle !== undefined) {
        const custom = seedAudioObject(config.custom_subtitle, 'custom_subtitle')
        config.custom_subtitle = selectSeedAudioOptions(custom, { format: ['format'], url: ['url'] })
      }
      if (Array.isArray(config.glossaries)) {
        config.glossaries = config.glossaries.map(term => selectSeedAudioOptions(seedAudioObject(term, 'glossaries'), {
          source: ['source'], target: ['target']
        }))
      }
      if (Object.keys(config).length) payload.dubbing_config = config
    } else if (references.length !== 1 || !['audio_url', 'audio_data'].includes(references[0].field)) {
      invalidParams('Audio separation requires exactly one source audio input')
    }

    const include = args.include
    if (include != null) {
      const allowed = task === 'separate' ? [] : [
        ...INCLUDE_SUBTITLES, ...(videoCount ? [INCLUDE_VIDEO] : []), ...(task === 'dub' ? INCLUDE_SOURCE_SUBTITLES : [])
      ]
      if (!Array.isArray(include) || include.some(item => !allowed.includes(item)) || new Set(include).size !== include.length) {
        invalidParams("'include' contains unsupported or duplicate output selectors")
      }
      if (include.length) payload.include = include
    }
    const config = firstSeedAudioValue(args, 'audio_config', 'audioConfig')
    if (config !== undefined) {
      const audioConfig = selectSeedAudioOptions(seedAudioObject(config, 'audio_config'), AUDIO_CONFIG_ALIASES)
      if (Object.keys(audioConfig).length) payload.audio_config = audioConfig
    }
    const outputFormat = seedAudioText(args, 'output_format', 'outputFormat')
    if (outputFormat) payload.output_format = outputFormat
    if (typeof args.watermark === 'boolean') {
      payload.watermark = args.watermark
    } else if (args.watermark != null) {
      payload.watermark = selectSeedAudioOptions(seedAudioObject(args.watermark, 'watermark'), WATERMARK_ALIASES)
    }

    // Check remote audio formats before starting any local reference uploads.
    if (!this.options.external) for (const { field, value, name } of references) {
      if (field === 'audio_url' && isHttpLikeUrl(value)) {
        let url: URL
        try { url = new URL(value) } catch { invalidParams(`'${name}' must be a valid HTTP(S) URL`) }
        validateRemoteAudioFormat(url, name)
      }
    }
    const resolved = await Promise.all(references.map(ref => this.prepareSeedAudio15Reference(ref, task)))
    if (task === 'generate') {
      if (resolved.length) payload.references = resolved.map(({ field, value }) => ({ [field]: value }))
    } else {
      payload[resolved[0].field] = resolved[0].value
    }
    return {
      payload,
      resolvedAudioUrls: resolved.filter(ref => ref.field === 'audio_url').map(ref => ref.value),
      resolvedImageUrls: resolved.filter(ref => ref.field === 'image_url').map(ref => ref.value),
      resolvedVoiceIds: resolved.filter(ref => ref.field === 'voice_id' || ref.field === 'speaker').map(ref => ref.value),
      resolvedVideoUrls: resolved.filter(ref => ref.field === 'video_url').map(ref => ref.value)
    }
  }

  private async prepareSeedAudio15Reference(ref: SeedAudioReference, task: SeedAudioTask): Promise<SeedAudioReference> {
    const { field, value, name } = ref
    if (field === 'voice_id' || field === 'speaker') return ref
    const kind = referenceKind(field)
    const maxBytes = kind === 'audio'
      ? task === 'separate' ? MAX_SEPARATION_AUDIO_BYTES : MAX_SEED_AUDIO_15_AUDIO_BYTES
      : kind === 'image' ? MAX_IMAGE_REFERENCE_BYTES : MAX_SEED_AUDIO_15_VIDEO_BYTES
    const validateSize = (size: number) => {
      if (size > maxBytes) invalidParams(`'${name}' exceeds ${maxBytes / (1024 * 1024)} MiB`)
    }
    if (isHttpLikeUrl(value) && !field.endsWith('_data')) return ref
    if (this.options.external) invalidParams(`'${name}' requires public HTTP(S) URLs`)
    if (field === 'video_url' && /^tos:\/\//.test(value)) return ref
    if (kind !== 'video' && (field.endsWith('_data') || /^data:/i.test(value))) {
      const data = parseBase64DataUrl(value)
      const encoded = data?.data ?? value
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0
      validateSize(encoded.length / 4 * 3 - padding)
      if (!encoded || encoded.length % 4 || /[^A-Za-z0-9+/]/.test(encoded.slice(0, encoded.length - padding))) {
        invalidParams(`'${name}' must contain valid Base64 ${kind} data`)
      }
      if (data) {
        const mime = data.mediaType.toLowerCase()
        if (kind === 'audio' && !['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3'].includes(mime)) {
          invalidParams(`'${name}' must contain WAV or MP3 audio`)
        }
        if (kind === 'image' && (!mime.startsWith('image/') || !SEED_AUDIO_15_IMAGE_EXTENSIONS.has(mime.slice(6)))) {
          invalidParams(`'${name}' contains an unsupported image format`)
        }
        const canonicalMime = ['audio/x-wav', 'audio/wave'].includes(mime) ? 'audio/wav'
          : mime === 'image/jpg' ? 'image/jpeg' : mime
        return { ...ref, value: `data:${canonicalMime};base64,${encoded}` }
      }
      return ref // The backend sniffs the format of raw Base64 without a MIME header.
    }

    const requestedPath = this.normalizeLocalPath(/^file:\/\//i.test(value) ? new URL(value).href : value, name)
    if (!path.isAbsolute(requestedPath) && /^[a-z][a-z\d+.-]*:/i.test(requestedPath)) {
      invalidParams(`'${name}' must be a remote URL, file:// URL, or workspace path`)
    }
    const workspaceRoot = this.options.workspaceRoot || process.env.WORKSPACE_ROOT
    if (!workspaceRoot?.trim()) invalidParams(`'${name}' requires a configured workspace for local files`)
    const localPath = await validatePath(requestedPath, workspaceRoot)
    const extensions = kind === 'audio' ? SEED_AUDIO_15_AUDIO_EXTENSIONS
      : kind === 'image' ? SEED_AUDIO_15_IMAGE_EXTENSIONS : SEED_AUDIO_15_VIDEO_EXTENSIONS
    if (!extensions.has(path.extname(localPath).slice(1).toLowerCase())) {
      invalidParams(`'${name}' only supports ${Array.from(extensions).join('/')} files`)
    }
    const stats = await fsStat(localPath)
    if (!stats.isFile()) invalidParams(`'${name}' must point to a local file`)
    validateSize(stats.size)

    const uploaded = await ossUploadService.uploadLocalFile(localPath, {
      bucket: FILE_UPLOAD_BUCKET,
      region: FILE_UPLOAD_REGION,
      folder: FILE_UPLOAD_FOLDER_TEMPLATE,
      objectKeyPrefix: kind === 'audio' ? FILE_UPLOAD_AUDIO_PREFIX : kind === 'image' ? FILE_UPLOAD_IMAGE_PREFIX : FILE_UPLOAD_VIDEO_PREFIX,
      signExpiresSeconds: FILE_UPLOAD_SIGN_EXPIRES_SECONDS
    })
    return { ...ref, value: uploaded.signedPublicUrl }
  }

  private settledPoints(result: Record<string, unknown>): unknown {
    const billing = result.billing
    return billing && typeof billing === 'object' && 'consume' in billing ? billing.consume : undefined
  }

  private async saveSeedAudioArtifacts(result: SeedAudioGenerateResponse, text: string) {
    if (result.success !== true || result.error || result.error_code) return result
    const save = async (output: Record<string, unknown>, label: string, durationSeconds?: unknown, consumedPoints?: unknown) => {
      try {
        const filePath = await notifyAudioGenerated({
          workspaceRoot: this.options.workspaceRoot,
          runtimeSessionId: this.options.runtimeSessionId,
          audioUrl: output.url,
          text: label,
          durationSeconds,
          consumedPoints
        })
        return filePath ? { ...output, filePath, file_path: filePath } : output
      } catch (error) {
        return { ...output, saveError: `Generation succeeded but saving failed: ${error instanceof Error ? error.message : String(error)}` }
      }
    }
    const output = typeof result.url === 'string' && result.url.trim()
      ? await save(result, text, result.duration_seconds, this.settledPoints(result)) : result
    if (!Array.isArray(result.tracks)) return output
    const tracks = []
    for (const track of result.tracks) {
      if (!track || typeof track !== 'object' || Array.isArray(track)) {
        tracks.push(track)
        continue
      }
      const label = [track.type, track.description].filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).join(': ') || text
      // Billing applies to the whole task, never to individual stems.
      tracks.push(await save(track, label))
    }
    return { ...output, tracks }
  }

  private async generateSeedAudio(args: Record<string, unknown>) {
    const { payload, resolvedAudioUrls, resolvedImageUrls, resolvedVideoUrls, resolvedVoiceIds } =
      await this.buildSeedAudio15Payload(args, 'generate')
    const result = await this.requestSeedAudioResult('generate', payload)

    logger.info('Seed audio generation completed', {
      model: payload.model,
      success: result.success,
      durationSeconds: result.duration_seconds,
      audioReferenceCount: resolvedAudioUrls.length,
      imageReferenceCount: resolvedImageUrls.length,
      voiceIdCount: resolvedVoiceIds.length
    })

    return this.formatJsonResult({
      provider: 'vectcut',
      action: 'generate_seed_audio',
      request: {
        model: payload.model,
        prompt: payload.text_prompt,
        voice_ids: resolvedVoiceIds,
        speaker: payload.speaker,
        reference_audios: resolvedAudioUrls,
        reference_images: resolvedImageUrls,
        ...(resolvedVideoUrls.length ? { reference_videos: resolvedVideoUrls } : {})
      },
      ...await this.saveSeedAudioArtifacts(result, payload.text_prompt as string)
    })
  }

  private async runSeedAudioMediaTask(task: 'dub' | 'separate', args: Record<string, unknown>) {
    const { payload } = await this.buildSeedAudio15Payload(args, task)
    const result = await this.requestSeedAudioResult(task, payload)
    const label = task === 'dub' ? 'Dubbed audio' : String(payload.text_prompt)
    const saved = await this.saveSeedAudioArtifacts(result, label)
    return {
      ...this.formatJsonResult({ provider: 'vectcut', action: `${task}_seed_audio`, ...saved }),
      ...(result.success === false || result.error || result.error_code ? { isError: true } : {})
    }
  }

  // Keep for backwards compatibility with any existing readFile users.
}

export default SoundServer
