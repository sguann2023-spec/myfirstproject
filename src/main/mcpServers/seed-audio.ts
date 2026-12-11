import { randomUUID } from 'node:crypto'
import ipaddr from 'ipaddr.js'
import { stat as fsStat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { getVectcutStore } from './vectcut-store'
import { net } from 'electron'

import { ossUploadService } from '@main/services/OssUploadService'
import { notifyAudioGenerated } from './notify-audio-generated'

const logger = loggerService.withContext('MCPServer:SeedAudio')

const API_HOST = 'https://open.vectcut.com'
const SEED_AUDIO_GENERATE_ENDPOINT = '/llm/tts/seed_audio/generate'
const OAUTH_TOKEN_URL = 'https://mlbd8l6vgi13-demo.authing.cn/oidc/token'
const OAUTH_CLIENT_ID = '6901dd145dafc6f1f3143938'
const OAUTH_CLIENT_SECRET = '16a94e467e927cc09b3c8dc7ec92d420'
const DEFAULT_SEED_AUDIO_MODEL = 'seed-audio-1.0'

// 根据火山方舟 seed-audio 文档约束：
// - 参考音频最多 3 条，单条 ≤ 10MB，支持 wav/mp3/pcm/ogg_opus
// - 参考图片最多 1 张，≤ 10MB，支持 jpeg/png/webp
// - 图片参考与音频参考互斥
const MAX_AUDIO_REFERENCES = 3
const MAX_AUDIO_REFERENCE_BYTES = 10 * 1024 * 1024
const SUPPORTED_AUDIO_EXTENSIONS = new Set(['wav', 'mp3', 'pcm', 'ogg', 'ogg_opus', 'opus'])
const SUPPORTED_AUDIO_MIME = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/opus',
  'audio/pcm',
  'audio/basic'
])

const MAX_IMAGE_REFERENCES = 1
const MAX_IMAGE_REFERENCE_BYTES = 10 * 1024 * 1024
const SUPPORTED_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])
const SUPPORTED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])

const FILE_UPLOAD_BUCKET = 'oss-hangzhou-mp4'
const FILE_UPLOAD_REGION = 'oss-cn-hangzhou'
const FILE_UPLOAD_FOLDER_TEMPLATE = 'agent_tmp/{uid}'
const FILE_UPLOAD_AUDIO_PREFIX = 'vectcut_seed_audio_reference_'
const FILE_UPLOAD_IMAGE_PREFIX = 'vectcut_seed_audio_image_reference_'
const FILE_UPLOAD_SIGN_EXPIRES_SECONDS = 60 * 60

const GENERATE_SEED_AUDIO_TOOL: Tool = {
  name: 'generate_seed_audio',
  description:
    'Generate rich audio with Doubao seed-audio from a creative prompt instead of plain TTS. Use this for prompt-based audio generation with optional speaker, reference audio, reference image, background music, sound effects, or multi-speaker style control. Reference audio and image inputs accept remote URLs, file:// URLs, or absolute local paths; local files are uploaded internally before submission. Constraints: up to 3 audio references (<=10MB each, wav/mp3/pcm/ogg_opus); up to 1 image reference (<=10MB, jpeg/png/webp); image and audio references are mutually exclusive. For on-camera real-person dubbing in AI video (lip-synced speech, NOT off-screen narration/voiceover), call this tool first to generate the voice track, then pass the returned url/filePath to generate_video as {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}, preferring happywan / happywan-prime models.',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description:
          'Required prompt describing the target audio scene, speaking style, speakers, background music, or sound effects. This is not TTS input text.'
      },
      prompt_text: {
        type: 'string',
        description: 'Alias of prompt.'
      },
      textPrompt: {
        type: 'string',
        description: 'Backward-compatible alias of prompt.'
      },
      text_prompt: {
        type: 'string',
        description: 'Backward-compatible alias of prompt. Normalized to the upstream API field.'
      },
      model: {
        type: 'string',
        description: `Optional model name. Defaults to ${DEFAULT_SEED_AUDIO_MODEL}.`
      },
      voiceId: {
        type: 'string',
        description: 'Optional single voice ID. Can be combined with audio references, but not image references.'
      },
      voice_id: {
        type: 'string',
        description: 'Alias of voiceId.'
      },
      speaker: {
        type: 'string',
        description: 'Optional single speaker ID. Can be combined with audio references, but not image references.'
      },
      referenceAudios: {
        type: 'array',
        description:
          'Optional reference audio inputs (<=3 items, <=10MB each, wav/mp3/pcm/ogg_opus). Remote URLs, file:// URLs, and absolute local paths are all accepted. Local files are uploaded internally before submission.',
        items: {
          type: 'string'
        }
      },
      reference_audios: {
        type: 'array',
        description: 'Alias of referenceAudios.',
        items: {
          type: 'string'
        }
      },
      audioUrl: {
        type: 'string',
        description:
          'Optional single reference audio URL, file:// URL, or absolute local path. Local files are uploaded internally. Convenience field equivalent to referenceAudios with one item.'
      },
      audio_url: {
        type: 'string',
        description: 'Alias of audioUrl.'
      },
      audioData: {
        type: 'string',
        description: 'Optional base64-encoded reference audio data (<=10MB).'
      },
      audio_data: {
        type: 'string',
        description: 'Alias of audioData.'
      },
      referenceImage: {
        type: 'string',
        description:
          'Optional reference image URL, file:// URL, or absolute local path (<=10MB, jpeg/png/webp). Local files are uploaded internally. Cannot be used together with audio references or speaker.'
      },
      reference_image: {
        type: 'string',
        description: 'Alias of referenceImage.'
      },
      imageUrl: {
        type: 'string',
        description:
          'Optional reference image URL (deprecated alias of referenceImage; local paths also supported and uploaded internally).'
      },
      image_url: {
        type: 'string',
        description: 'Alias of imageUrl.'
      },
      imageData: {
        type: 'string',
        description: 'Optional base64-encoded reference image data (<=10MB, jpeg/png/webp).'
      },
      image_data: {
        type: 'string',
        description: 'Alias of imageData.'
      },
      audioConfig: {
        type: 'object',
        description: 'Optional audio output configuration such as format, sample rate, or speech rate.'
      },
      audio_config: {
        type: 'object',
        description: 'Alias of audioConfig.'
      },
      watermark: {
        type: 'object',
        description: 'Optional watermark configuration.'
      }
    },
    required: ['prompt'],
    additionalProperties: true
  }
}

// Validate aliases before normalization; never probe user URLs. DNS/redirect
// enforcement remains the backend downloader's responsibility.
function validateExternalMedia(value: unknown, field = '') {
  const media = /url|reference|image|audio|source|path|file|data/i.test(field)
  if (/data|path|file/i.test(field) && value != null) throw new Error(`'${field}' is not allowed externally; use public HTTP(S) URLs`)
  if (Array.isArray(value)) { value.forEach(item => validateExternalMedia(item, field)); return }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) validateExternalMedia(item, key)
    return
  }
  if (!media || /^(voice_id|speaker)$/i.test(field)) return
  if (typeof value !== 'string' || !value || /[\\\s]/.test(value)) throw new Error(`'${field}' requires public HTTP(S) URLs`)
  let url: URL
  try { url = new URL(value) } catch { throw new Error(`'${field}' requires public HTTP(S) URLs`) }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (!ipaddr.isValid(host) && !host.includes('.')) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host) ||
      (ipaddr.isValid(host) && ipaddr.parse(host).range() !== 'unicast')) {
    throw new Error(`'${field}' requires public HTTP(S) URLs, not local/private addresses`)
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

const SEED_AUDIO_FIELD_ALIASES: Record<string, string> = {
  prompt: 'text_prompt',
  prompt_text: 'text_prompt',
  textPrompt: 'text_prompt',
  voiceId: 'voice_id',
  audioUrl: 'audio_url',
  audioData: 'audio_data',
  imageUrl: 'image_url',
  imageData: 'image_data',
  audioConfig: 'audio_config'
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

const getFileExtensionFromName = (source: string): string => {
  const normalized = String(source || '').trim().toLowerCase()
  if (!normalized) return ''
  const cleaned = normalized.split('?')[0].split('#')[0]
  const idx = cleaned.lastIndexOf('.')
  if (idx < 0 || idx === cleaned.length - 1) return ''
  return cleaned.slice(idx + 1)
}

class SeedAudioServer {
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
        name: 'seed-audio',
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
        { ...GENERATE_SEED_AUDIO_TOOL, name: 'submit', description: 'Start audio generation and immediately return a process-local task_id. Public HTTP(S) references only. Tasks expire after 1 hour; server restart loses tasks; maximum 100 retained tasks. No durable backend async API is documented in this integration. For on-camera real-person video dubbing (not off-screen narration), generate the voice here first, then feed the result as reference_audio to video generation, preferring happywan / happywan-prime.', inputSchema: { ...GENERATE_SEED_AUDIO_TOOL.inputSchema, properties: Object.fromEntries(Object.entries(GENERATE_SEED_AUDIO_TOOL.inputSchema.properties || {}).filter(([key]) => !/data/i.test(key)).map(([key, schema]) => [key, /url|reference/i.test(key) ? { ...schema, description: 'Optional publicly accessible HTTP(S) reference URL(s) only; no local paths, file URLs, or data.' } : schema])) } },
        { name: 'task_status', description: 'Read one process-local task snapshot without waiting. Returns full result, billing, or failure. Only available on the submitting server instance.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } }
      ] : [GENERATE_SEED_AUDIO_TOOL]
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
            return await this.generateSeedAudio(args as Record<string, unknown>)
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
        text: String(result.text_prompt || ''), durationSeconds: result.duration_seconds })
      if (filePath) { result.filePath = filePath; result.file_path = filePath; delete result.saveError }
    } catch (error) { result.saveError = `Generation succeeded but saving failed: ${error instanceof Error ? error.message : String(error)}` }
  }

  private async submitExternalTask(args: Record<string, unknown>) {
    validateExternalMedia(args)
    // Validate and normalize before allocating a task; URL inputs require no I/O.
    const prepared = await this.buildSeedAudioPayload(args)
    for (const [id, task] of this.tasks) {
      if (task.status !== 'running' && Date.now() - task.updatedAt > 3600_000) this.tasks.delete(id)
    }
    if (this.tasks.size >= 100) throw new Error('Process-local task capacity reached; retry after completed tasks expire')
    const taskId = randomUUID()
    const task: { status: string; updatedAt: number; result?: Record<string, unknown> } = { status: 'running', updatedAt: Date.now() }
    this.tasks.set(taskId, task)
    void (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        // Bound the entire operation, including token refresh and response body parsing.
        const { response, result } = await Promise.race([
          (async () => {
            const response = await this.requestWithAuth(prepared.payload)
            const result = await response.json() as Record<string, unknown>
            return { response, result }
          })(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Generation tracking timed out; backend completion and billing are unknown')), 35 * 60 * 1000) })
        ])
        task.result = result
        task.status = !response.ok || result.success === false || ['failed', 'error', 'cancelled'].includes(String(result.status)) ? 'failed' : 'completed'
        if (task.status === 'completed') await this.saveExternalAudioResult(result)
      } catch (error) {
        task.status = 'failed'
        task.result = { error: error instanceof Error ? error.message : String(error) }
      } finally { if (timer) clearTimeout(timer); task.updatedAt = Date.now() }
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
      body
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

  private async requestWithAuth(body: Record<string, unknown>): Promise<Response> {
    const token = await this.ensureValidAccessToken()

    const doFetch = async (accessToken: string): Promise<Response> =>
      net.fetch(`${API_HOST}${SEED_AUDIO_GENERATE_ENDPOINT}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        ...(this.options.external ? { signal: AbortSignal.timeout(35 * 60 * 1000) } : {})
      })

    let response = await doFetch(token)
    if (response.status === 401) {
      const refreshedToken = await this.ensureValidAccessToken(true)
      response = await doFetch(refreshedToken)
    }
    return response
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

  private validateAudioExtension(filePath: string, fieldName: string) {
    const ext = getFileExtensionFromName(filePath)
    if (!ext || !SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' only supports wav/mp3/pcm/ogg_opus (got: ${ext || 'unknown'})`
      )
    }
  }

  private validateImageExtension(filePath: string, fieldName: string) {
    const ext = getFileExtensionFromName(filePath)
    if (!ext || !SUPPORTED_IMAGE_EXTENSIONS.has(ext)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' only supports jpeg/png/webp (got: ${ext || 'unknown'})`
      )
    }
  }

  private validateAudioMimeType(mimeType: string, fieldName: string) {
    const normalized = String(mimeType || '').trim().toLowerCase()
    if (!normalized) return
    if (!SUPPORTED_AUDIO_MIME.has(normalized) && !normalized.startsWith('audio/')) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' only supports wav/mp3/pcm/ogg_opus (got MIME: ${normalized})`
      )
    }
  }

  private validateImageMimeType(mimeType: string, fieldName: string) {
    const normalized = String(mimeType || '').trim().toLowerCase()
    if (!normalized) return
    if (!SUPPORTED_IMAGE_MIME.has(normalized)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' only supports jpeg/png/webp (got MIME: ${normalized})`
      )
    }
  }

  private async prepareAudioReferenceUrl(input: unknown, fieldName: string): Promise<string> {
    const normalizedSource = this.normalizeLocalPath(String(input || ''), fieldName)
    const parsedDataUrl = parseBase64DataUrl(normalizedSource)

    if (parsedDataUrl) {
      this.validateAudioMimeType(parsedDataUrl.mediaType, fieldName)
      const buffer = Buffer.from(parsedDataUrl.data, 'base64')
      if (buffer.length > MAX_AUDIO_REFERENCE_BYTES) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `'${fieldName}' exceeds 10MB limit (got ${buffer.length} bytes)`
        )
      }
      const uploaded = await ossUploadService.uploadImageBase64(parsedDataUrl.data, parsedDataUrl.mediaType)
      return uploaded.publicUrl
    }

    if (isHttpLikeUrl(normalizedSource)) {
      return normalizedSource
    }

    if (!path.isAbsolute(normalizedSource)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' must be a remote URL, file:// URL, or absolute local path`
      )
    }

    this.validateAudioExtension(normalizedSource, fieldName)
    const stats = await fsStat(normalizedSource)
    if (!stats.isFile()) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' must point to a local file`)
    }
    if (stats.size > MAX_AUDIO_REFERENCE_BYTES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' exceeds 10MB limit (got ${stats.size} bytes)`
      )
    }

    const uploaded = await ossUploadService.uploadLocalFile(normalizedSource, {
      bucket: FILE_UPLOAD_BUCKET,
      region: FILE_UPLOAD_REGION,
      folder: FILE_UPLOAD_FOLDER_TEMPLATE,
      objectKeyPrefix: FILE_UPLOAD_AUDIO_PREFIX,
      signExpiresSeconds: FILE_UPLOAD_SIGN_EXPIRES_SECONDS
    })
    return uploaded.signedPublicUrl
  }

  private async prepareImageReferenceUrl(input: unknown, fieldName: string): Promise<string> {
    const normalizedSource = this.normalizeLocalPath(String(input || ''), fieldName)
    const parsedDataUrl = parseBase64DataUrl(normalizedSource)

    if (parsedDataUrl) {
      this.validateImageMimeType(parsedDataUrl.mediaType, fieldName)
      const buffer = Buffer.from(parsedDataUrl.data, 'base64')
      if (buffer.length > MAX_IMAGE_REFERENCE_BYTES) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `'${fieldName}' exceeds 10MB limit (got ${buffer.length} bytes)`
        )
      }
      const uploaded = await ossUploadService.uploadImageBase64(parsedDataUrl.data, parsedDataUrl.mediaType)
      return uploaded.publicUrl
    }

    if (isHttpLikeUrl(normalizedSource)) {
      return normalizedSource
    }

    if (!path.isAbsolute(normalizedSource)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' must be a remote URL, file:// URL, or absolute local path`
      )
    }

    this.validateImageExtension(normalizedSource, fieldName)
    const stats = await fsStat(normalizedSource)
    if (!stats.isFile()) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' must point to a local file`)
    }
    if (stats.size > MAX_IMAGE_REFERENCE_BYTES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' exceeds 10MB limit (got ${stats.size} bytes)`
      )
    }

    const uploaded = await ossUploadService.uploadLocalFile(normalizedSource, {
      bucket: FILE_UPLOAD_BUCKET,
      region: FILE_UPLOAD_REGION,
      folder: FILE_UPLOAD_FOLDER_TEMPLATE,
      objectKeyPrefix: FILE_UPLOAD_IMAGE_PREFIX,
      signExpiresSeconds: FILE_UPLOAD_SIGN_EXPIRES_SECONDS
    })
    return uploaded.signedPublicUrl
  }

  private async validateAudioDataField(value: unknown, fieldName: string): Promise<string> {
    const raw = String(value || '').trim()
    if (!raw) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' is empty`)
    }
    const parsed = parseBase64DataUrl(raw)
    const base64 = parsed ? parsed.data : raw
    if (parsed) {
      this.validateAudioMimeType(parsed.mediaType, fieldName)
    }
    const buffer = Buffer.from(base64, 'base64')
    if (buffer.length === 0) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' is not valid base64 audio data`)
    }
    if (buffer.length > MAX_AUDIO_REFERENCE_BYTES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' exceeds 10MB limit (got ${buffer.length} bytes)`
      )
    }
    return base64
  }

  private async validateImageDataField(value: unknown, fieldName: string): Promise<string> {
    const raw = String(value || '').trim()
    if (!raw) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' is empty`)
    }
    const parsed = parseBase64DataUrl(raw)
    const base64 = parsed ? parsed.data : raw
    if (parsed) {
      this.validateImageMimeType(parsed.mediaType, fieldName)
    }
    const buffer = Buffer.from(base64, 'base64')
    if (buffer.length === 0) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' is not valid base64 image data`)
    }
    if (buffer.length > MAX_IMAGE_REFERENCE_BYTES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' exceeds 10MB limit (got ${buffer.length} bytes)`
      )
    }
    return base64
  }

  private async buildSeedAudioPayload(args: Record<string, unknown>) {
    const rawPrompt =
      typeof args.prompt === 'string'
        ? args.prompt
        : typeof args.prompt_text === 'string'
          ? args.prompt_text
          : typeof args.textPrompt === 'string'
            ? args.textPrompt
            : args.text_prompt
    const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : ''
    if (!prompt) {
      throw new McpError(
        ErrorCode.InvalidParams,
        "'prompt' is required for generate_seed_audio (textPrompt/text_prompt are compatibility aliases)"
      )
    }

    const payload: Record<string, unknown> = {}
    for (const [rawKey, value] of Object.entries(args)) {
      if (value === undefined) continue
      // 收集参考资源相关字段，稍后统一处理
      if (
        rawKey === 'referenceAudios' ||
        rawKey === 'reference_audios' ||
        rawKey === 'referenceImage' ||
        rawKey === 'reference_image'
      ) {
        continue
      }
      const key = SEED_AUDIO_FIELD_ALIASES[rawKey] ?? rawKey
      payload[key] = value
    }

    payload.text_prompt = prompt
    payload.model =
      typeof payload.model === 'string' && String(payload.model).trim()
        ? String(payload.model).trim()
        : DEFAULT_SEED_AUDIO_MODEL

    // 聚合音频参考输入：audioUrl / audio_url / referenceAudios / reference_audios
    const audioInputs: string[] = []
    const pushAudioInput = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (typeof item === 'string' && item.trim()) audioInputs.push(item.trim())
        })
      } else if (typeof value === 'string' && value.trim()) {
        audioInputs.push(value.trim())
      }
    }
    pushAudioInput(args.referenceAudios)
    pushAudioInput(args.reference_audios)
    // audio_url 已经在 payload 里，取出后由数组统一控制
    if (typeof payload.audio_url === 'string' && payload.audio_url.trim()) {
      audioInputs.push(payload.audio_url.trim())
    }
    delete payload.audio_url

    // 聚合图片参考输入
    const imageInputs: string[] = []
    if (typeof args.referenceImage === 'string' && args.referenceImage.trim()) {
      imageInputs.push(args.referenceImage.trim())
    }
    if (typeof args.reference_image === 'string' && args.reference_image.trim()) {
      imageInputs.push(args.reference_image.trim())
    }
    if (typeof payload.image_url === 'string' && payload.image_url.trim()) {
      imageInputs.push(payload.image_url.trim())
    }
    delete payload.image_url

    // 聚合音色 ID（voice_id / voice_ids）：火山 Seed Audio HTTP API 接受
    //   references: [{voice_id: 'gv_xxx'}]
    // 顶层 voice_id 字段也兼容（旧链路），这里统一归到 voiceIdInputs 后再放进 references。
    const voiceIdInputs: string[] = []
    const pushVoiceIdInput = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (typeof item === 'string' && item.trim()) voiceIdInputs.push(item.trim())
        })
      } else if (typeof value === 'string' && value.trim()) {
        voiceIdInputs.push(value.trim())
      }
    }
    pushVoiceIdInput(args.voice_ids)
    pushVoiceIdInput((args as Record<string, unknown>).voiceIds)
    if (typeof payload.voice_id === 'string' && payload.voice_id.trim()) {
      voiceIdInputs.push(payload.voice_id.trim())
    }
    // 用户直接传入的 references 数组：合并其中的 voice_id / audio_url / image_url 项
    const explicitReferencesRaw = Array.isArray((args as Record<string, unknown>).references)
      ? ((args as Record<string, unknown>).references as unknown[])
      : null
    if (explicitReferencesRaw) {
      explicitReferencesRaw.forEach((item) => {
        if (!item || typeof item !== 'object') return
        const refItem = item as Record<string, unknown>
        const vId = typeof refItem.voice_id === 'string' ? refItem.voice_id.trim()
          : typeof refItem.speaker === 'string' ? refItem.speaker.trim() : ''
        if (vId) voiceIdInputs.push(vId)
        const aUrl = typeof refItem.audio_url === 'string' ? refItem.audio_url.trim() : ''
        if (aUrl) audioInputs.push(aUrl)
        const iUrl = typeof refItem.image_url === 'string' ? refItem.image_url.trim() : ''
        if (iUrl) imageInputs.push(iUrl)
      })
    }
    // 顶层 voice_id 字段已经并入 voiceIdInputs，清理掉避免误导（下文会由 references 承载）
    delete payload.voice_id
    delete (payload as Record<string, unknown>).voice_ids
    delete (payload as Record<string, unknown>).references
    const speakerId = typeof payload.speaker === 'string' ? payload.speaker.trim() : ''
    const uniqueVoiceIds = Array.from(new Set([...voiceIdInputs, ...(speakerId ? [speakerId] : [])]))
    delete payload.speaker

    // 图片与音频参考互斥（火山文档：image 与 audio 不能同时存在）
    const hasImageInput = imageInputs.length > 0 || Boolean(payload.image_data)
    const hasAudioInput = audioInputs.length > 0 || Boolean(payload.audio_data)
    const hasSpeakerField = uniqueVoiceIds.length > 0

    if (hasImageInput && hasAudioInput) {
      throw new McpError(
        ErrorCode.InvalidParams,
        'Reference image and reference audio cannot be used together per seed-audio API'
      )
    }
    if (hasImageInput && hasSpeakerField) {
      throw new McpError(
        ErrorCode.InvalidParams,
        'Reference image cannot be used together with speaker per seed-audio API'
      )
    }

    // 数量约束
    if (uniqueVoiceIds.length > 1) {
      throw new McpError(ErrorCode.InvalidParams, 'At most 1 voice ID is allowed')
    }
    if (audioInputs.length > MAX_AUDIO_REFERENCES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `At most ${MAX_AUDIO_REFERENCES} reference audio items are allowed (got ${audioInputs.length})`
      )
    }
    if (imageInputs.length > MAX_IMAGE_REFERENCES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `At most ${MAX_IMAGE_REFERENCES} reference image is allowed (got ${imageInputs.length})`
      )
    }

    // 校验 base64 字段大小与格式
    if (typeof payload.audio_data === 'string' && payload.audio_data) {
      payload.audio_data = await this.validateAudioDataField(payload.audio_data, 'audio_data')
    }
    if (typeof payload.image_data === 'string' && payload.image_data) {
      payload.image_data = await this.validateImageDataField(payload.image_data, 'image_data')
    }

    // 上传并解析远程 URL（本地文件 -> OSS，远程 URL -> 原样）
    const resolvedAudioUrls = await Promise.all(
      audioInputs.map((item, idx) => this.prepareAudioReferenceUrl(item, `reference_audio[${idx}]`))
    )
    const resolvedImageUrls = await Promise.all(
      imageInputs.map((item, idx) => this.prepareImageReferenceUrl(item, `reference_image[${idx}]`))
    )

    // 构造 references 数组（火山 Seed Audio HTTP 原生字段，顺序对应 text_prompt 中 @音频N）
    //   项形态：{voice_id: 'gv_xxx'} / {audio_url: 'https://...'} / {image_url: 'https://...'}
    const references: Array<Record<string, unknown>> = []
    resolvedAudioUrls.forEach((url) => {
      references.push({ audio_url: url })
    })
    uniqueVoiceIds.forEach((voiceId) => {
      references.push({ voice_id: voiceId })
    })
    resolvedImageUrls.forEach((url) => {
      references.push({ image_url: url })
    })

    if (references.length > 0) {
      payload.references = references
    }

    return {
      payload,
      resolvedAudioUrls,
      resolvedImageUrls,
      resolvedVoiceIds: uniqueVoiceIds
    }
  }

  private async generateSeedAudio(args: Record<string, unknown>) {
    const { payload, resolvedAudioUrls, resolvedImageUrls, resolvedVoiceIds } = await this.buildSeedAudioPayload(args)
    const response = await this.requestWithAuth(payload)

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Seed audio generation failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as SeedAudioGenerateResponse

    logger.info('Seed audio generation completed', {
      model: payload.model,
      success: result.success,
      durationSeconds: result.duration_seconds,
      audioReferenceCount: resolvedAudioUrls.length,
      imageReferenceCount: resolvedImageUrls.length,
      voiceIdCount: resolvedVoiceIds.length
    })

    let filePath: string | undefined
    let saveError: string | undefined
    if (result.success === true && !result.error && !result.error_code) {
      try { filePath = await notifyAudioGenerated({
        workspaceRoot: this.options.workspaceRoot,
        runtimeSessionId: this.options.runtimeSessionId,
        audioUrl: result.url,
        text: payload.text_prompt as string,
        durationSeconds: result.duration_seconds
      }) } catch (error) { saveError = `Generation succeeded but saving failed: ${error instanceof Error ? error.message : String(error)}` }
    }

    return this.formatJsonResult({
      provider: 'vectcut',
      action: 'generate_seed_audio',
      request: {
        model: payload.model,
        prompt: payload.text_prompt,
        voice_ids: resolvedVoiceIds,
        speaker: payload.speaker,
        reference_audios: resolvedAudioUrls,
        reference_images: resolvedImageUrls
      },
      ...result, ...(filePath ? { filePath, file_path: filePath } : {}), ...(saveError ? { saveError } : {})
    })
  }

  // Keep for backwards compatibility with any existing readFile users.
}

export default SeedAudioServer
