import { notifyVideoGenerated } from './notify-video-generated'
import { stat as fsStat, writeFile as fsWriteFile, rename as fsRename, readFile as fsReadFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { ProgressToken } from '@modelcontextprotocol/sdk/types.js'
import { getVectcutStore } from './vectcut-store'
import ipaddr from 'ipaddr.js'
import { net } from 'electron'

import { ossUploadService } from '@main/services/OssUploadService'
import { getDataPath } from '@main/utils'
import type { Question, QuestionOption } from '@shared/askUserQuestion'

const logger = loggerService.withContext('MCPServer:VideoGenerate')

const API_HOST = 'https://open.vectcut.com'
const VIDEO_GENERATE_ENDPOINT = '/cut_jianying/generate_ai_video'
const VIDEO_TASK_STATUS_ENDPOINT = '/cut_jianying/aivideo/task_status'
const VIDEO_MODEL_CAPABILITIES_ENDPOINT = '/llm/video/model_capabilities'
const OAUTH_TOKEN_URL = 'https://mlbd8l6vgi13-demo.authing.cn/oidc/token'
const OAUTH_CLIENT_ID = '6901dd145dafc6f1f3143938'
const OAUTH_CLIENT_SECRET = '16a94e467e927cc09b3c8dc7ec92d420'
const PRIMARY_VIDEO_TOOL_NAME = 'generate_video'
const VIDEO_TASK_WAIT_TIME = '5-30 minutes'
const VIDEO_CAPABILITIES_CACHE_TTL_MS = 5 * 60 * 1000
const FILE_UPLOAD_BUCKET = 'oss-hangzhou-mp4'
const FILE_UPLOAD_REGION = 'oss-cn-hangzhou'
const FILE_UPLOAD_FOLDER_TEMPLATE = 'agent_tmp/{uid}'
const FILE_UPLOAD_OBJECT_KEY_PREFIX = 'vectcut_ai_video_reference_'
const FILE_UPLOAD_SIGN_EXPIRES_SECONDS = 60 * 60

// Seedance variants only generate fictional characters; they cannot preserve a real person's likeness from a reference.
const supportsRealPersonReference = (model: string) => !/seedance/i.test(model)

const VIDEO_MODEL_SAMPLES_DIR = 'video-model-samples'
const VIDEO_MODEL_SAMPLES_CACHE_FILE = 'cache.json'

type VideoModelSample = { url?: string; version?: string }
type SampleCacheEntry = { version: string; file: string }

let resolvedSampleVideos: Record<string, string> | null = null
let resolvedSampleVersionKey = ''

function samplesVersionKey(samples: Record<string, VideoModelSample>): string {
  return Object.keys(samples)
    .sort()
    .map((model) => `${model}:${samples[model]?.version ?? ''}`)
    .join('|')
}

async function readSampleCacheManifest(dir: string): Promise<Record<string, SampleCacheEntry>> {
  try {
    const raw = await fsReadFile(path.join(dir, VIDEO_MODEL_SAMPLES_CACHE_FILE), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, SampleCacheEntry>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function downloadSampleVideo(url: string, dest: string): Promise<boolean> {
  try {
    const response = await net.fetch(url, { method: 'GET' })
    if (!response.ok) return false
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length < 1024) return false
    const tmp = `${dest}.tmp`
    await fsWriteFile(tmp, bytes)
    await fsRename(tmp, dest)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve backend-provided per-model sample clips to absolute local paths, downloading and
 * caching them under userData. The cache is keyed by the backend `version`, so a sample is
 * re-downloaded only when the backend bumps its version. Optional: failures fall back to any
 * existing cached file, and capabilities still work without samples.
 */
async function resolveSampleVideos(samples: Record<string, VideoModelSample>): Promise<Record<string, string>> {
  const entries = Object.entries(samples).filter(([, sample]) => typeof sample?.url === 'string' && sample.url.trim())
  if (entries.length === 0) return {}

  const versionKey = samplesVersionKey(samples)
  if (resolvedSampleVideos && resolvedSampleVersionKey === versionKey) return resolvedSampleVideos

  const dir = getDataPath(VIDEO_MODEL_SAMPLES_DIR)
  const manifest = await readSampleCacheManifest(dir)
  const result: Record<string, string> = {}
  const nextManifest: Record<string, SampleCacheEntry> = {}
  let changed = false

  for (const [model, sample] of entries) {
    const url = String(sample.url).trim()
    const version = String(sample.version ?? '').trim() || url
    const file = path.join(dir, `${model}.mp4`)
    const cached = manifest[model]

    if (cached && cached.version === version && existsSync(file)) {
      result[model] = file
      nextManifest[model] = cached
      continue
    }

    if (await downloadSampleVideo(url, file)) {
      result[model] = file
      nextManifest[model] = { version, file }
      changed = true
    } else if (cached && existsSync(file)) {
      result[model] = file
      nextManifest[model] = cached
    }
  }

  if (changed) {
    try {
      await fsWriteFile(path.join(dir, VIDEO_MODEL_SAMPLES_CACHE_FILE), JSON.stringify(nextManifest))
    } catch {
      // Cache manifest is best-effort; samples remain usable for this session.
    }
  }

  resolvedSampleVideos = result
  resolvedSampleVersionKey = versionKey
  return result
}

const VIDEO_DIALOGUE_WORKFLOW =
  'For an AI video with a character speaking on screen (real or fictional, including avatars and motion comics), use suitable existing dialogue audio if supplied. Otherwise, use the `sound` MCP before video generation to create a clean, emotionally expressive dialogue track with the exact lines, dramatic tension, pacing, and pauses. Use the track as reference_audio and tell the video model which character speaks and to synchronize their lip movements and delivery to the audio. Do not use speech-generate (generate_speech) for character lines; reserve it for plain off-screen narration, which is a separate edit track, not a lip-sync reference. For a photo-driven talking avatar, use AI video generation with the portrait as the visual input and the dialogue as reference_audio. Silent characters do not require dialogue audio.'

const VIDEO_GENERATE_TOOL: Tool = {
  name: PRIMARY_VIDEO_TOOL_NAME,
  description:
    'Create, generate, or extend AI videos via VectCut and wait until the same tool call finishes with the final video result. ' +
    VIDEO_DIALOGUE_WORKFLOW + ' ' +
    'Call `mcp__vectcut__sound__generate_seed_audio` when new dialogue is needed, then add its returned url or filePath to content as {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}. Use reference mode when the chosen model requires it for audio references. If the chosen model cannot accept reference audio, explain the limitation and confirm before switching models or changing workflows. ' +
    'Model selection is the user\'s decision, not an automatic priority. Unless the user has already named a specific model, first call get_video_capabilities to list available models with their prices, real_person_reference flag, and sample_video paths, then ask the user to choose via the user-interaction AskUserQuestion tool (searchTools("user-interaction AskUserQuestion"), describeTool("mcp__vectcut__user-interaction__AskUserQuestion"), tools["mcp__vectcut__user-interaction__AskUserQuestion"]({...args})). Pass the compact picker argument { videoModelPicker: { mode: <generation_modes value>, duration: <seconds>, realPersonReference: <true when a real person\'s likeness must be preserved> } }, always including mode and using reference whenever a reference video is supplied (that mode bills the reference clip\'s seconds too, at its own unit price), and omit resolution unless the user already named a tier; the app builds the full card itself from live capabilities, asking the model first (EVERY eligible model with every resolution tier price and its sample preview) and then the resolution tier (only the tiers the picked model offers, each with its price), so never compose model or resolution options yourself. The card adds an Other option automatically. Do not auto-pick by price or escalate silently; let the user choose, then submit with that exact model and tier. If the picked model does not offer the picked tier, confirm via get_video_capabilities and re-ask with a picker whose resolution is that tier instead of silently substituting. real_person_reference=false (all Seedance variants) means the model only generates fictional characters and cannot preserve a specific real person\'s likeness from a reference image/video; when the request needs a real person\'s face/likeness, exclude Seedance and offer only real_person_reference=true models. Seedance is acceptable for purely fictional characters from text. When the input or output involves a real person\'s face or portrait (a reference photo/video of a real person, or a specific real person requested on screen), filter to real_person_reference=true models and prioritize happywan and happywan-prime: pass realPersonReference: true and recommend these two first in the picker question; other eligible models remain user-selectable. If no eligible model supports the request, explain the limitation. Use this for text-to-video, image-to-video, first-frame or first-last-frame guided generation, multimodal reference-driven generation, or related video generation workflows. For AI recreation of an existing shot or short clip, typically 15 seconds or less, with a reference image replacing a specific element in a reference video (such as a product, a face, or an entire person/body), MiniMax H3 is a strong candidate to offer when available and compatible; confirm its exact model ID and supported duration via get_video_capabilities. Supply both the original clip as reference_video and the replacement image as reference_image. The text prompt must explicitly identify the target and replacement scope (product only, face only, or entire person/body), describe how to use the replacement image, and specify what must remain unchanged, such as non-target people/objects, background, composition, camera motion, action, and shot timing. This is shot-level visual recreation/replacement, NOT whole-video cloning or reconstruction of subtitles, overall editing rhythm, or background music; handle those separately in the editing workflow. After submission, this tool waits for the final result; do not poll separately or use shell sleep commands. Submission payloads must use the unified content array format, with items such as {type:"text", text:"..."}, {type:"image_url", image_url:{url:"..."}, role:"reference_image"}, {type:"image_url", image_url:{url:"..."}, role:"first_frame"}, {type:"image_url", image_url:{url:"..."}, role:"last_frame"}, {type:"video_url", video_url:{url:"..."}, role:"reference_video"}, or {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}. If the user provides a reference video, preserve it as a video reference via video_url/reference_video. Do not silently decompose a reference video into extracted frames plus audio unless the user explicitly asks for frame extraction or audio separation. Remote references are accepted directly, and local file URLs or absolute local paths inside the nested url fields are also accepted directly and uploaded internally before submission. Use workspace upload only when the input is a pasted screenshot, base64/data URL, or other inline attachment payload without a stable local file path, or when the user explicitly wants a reusable public URL.',
  inputSchema: {
    type: 'object',
    properties: {
      model: {
        type: 'string',
        description:
          'Optional video model. If the user has not named one, do not guess or auto-pick by price: present available models via the user-interaction AskUserQuestion compact picker { videoModelPicker: { mode, duration, realPersonReference } } (see generate_video), then submit with the model the user picks. Use get_video_capabilities for exact supported model IDs, durations, prices, real_person_reference, and sample_video paths. real_person_reference=false (all Seedance variants) means the model only generates fictional characters and cannot preserve a real person\'s likeness from a reference image/video; exclude Seedance when a specific real person\'s face/likeness is required. When real faces/portraits appear in input or output, prioritize happywan and happywan-prime when compatible. For any speaking character, use a model that can accept the reference_audio described in generate_video. For reference-video plus reference-image replacement of a product, face, or entire person/body within a single shot or short clip (typically <=15 seconds), MiniMax H3 is a strong candidate to offer when available and compatible; this is shot-level visual recreation, not whole-video cloning of subtitles, editing rhythm, or background music. If a non-standard alias is provided, the server will try to map it to the closest supported model returned by capabilities.'
      },
      resolution: {
        type: 'string',
        description: 'Optional output resolution, such as 1280x720 or 1080x1920. The picker answers with a tier (e.g. 1080P), so submit the size that tier lists for the needed aspect ratio in get_video_capabilities.'
      },
      gen_duration: {
        type: 'number',
        description: 'Optional generation duration in seconds for video generation.'
      },
      super_resolve: {
        type: 'boolean',
        description: 'Whether to enable video super-resolution when the chosen model supports it.'
      },
      content: {
        type: 'array',
        items: {
          type: 'object'
        },
        description:
          'Required submission payload in unified multimodal content format. For on-screen dialogue, include the existing dialogue track or the `mcp__vectcut__sound__generate_seed_audio` result as reference_audio, and specify lip-sync in the text prompt. Example items: {type:"text", text:"..."}, {type:"image_url", image_url:{url:"..."}, role:"reference_image"}, {type:"image_url", image_url:{url:"..."}, role:"first_frame"}, {type:"image_url", image_url:{url:"..."}, role:"last_frame"}, {type:"video_url", video_url:{url:"..."}, role:"reference_video"}, or {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}. Remote URLs can be passed directly. Local file URLs and absolute local paths in the nested url fields can also be passed directly and are uploaded internally before submission. Use workspace upload only when the input is a pasted screenshot, base64/data URL, or other inline attachment payload without a stable local file path, or when a reusable public URL is explicitly needed.'
      },
      generationMode: {
        type: 'string',
        enum: ['text_to_video', 'first_frame', 'first_last_frame', 'reference'],
        description: 'Optional generation mode hint for unified content submissions.'
      },
      generation_mode: {
        type: 'string',
        enum: ['text_to_video', 'first_frame', 'first_last_frame', 'reference'],
        description: 'Alias of generationMode.'
      }
    },
    additionalProperties: true
  }
}

const VIDEO_GENERATE_WITH_AUDIO_REVIEW_TOOL: Tool = {
  ...VIDEO_GENERATE_TOOL,
  description:
    'Generate AI video. If the request includes reference audio or an audioMixPreview, call generate_video directly with the prepared audio. The app automatically runs an audio quality check and displays an inline audio review card with playback, confirmation, cancellation, and optional revision feedback. The tool waits for approval before uploading video references or submitting the video. Do not call a separate AskUserQuestion for this same listening review; use the inline card. The videoModelPicker via AskUserQuestion is still used for model and resolution selection when needed. If the card returns revision feedback, use it to revise the audio without asking the user to repeat it. ' +
    VIDEO_GENERATE_TOOL.description,
  inputSchema: {
    ...VIDEO_GENERATE_TOOL.inputSchema,
    required: ['content', 'audioIntent'],
    properties: {
      ...VIDEO_GENERATE_TOOL.inputSchema.properties,
      audioIntent: {
        type: 'string',
        enum: ['on_screen_dialogue', 'no_on_screen_dialogue'],
        description: 'Use on_screen_dialogue for any speaking character, including photo-driven avatars and fictional characters. Supply the actual dialogue as reference_audio, preferably using the `mcp__vectcut__sound__generate_seed_audio` result filePath. Use no_on_screen_dialogue only when no character speaks.'
      },
      audioMixPreview: {
        type: 'string',
        description: 'Optional local audio file for the automatic inline review of the intended dialogue, music, ambience and effects mix. If these are added separately after video generation, prepare and provide the mix here for review. Never put this mix in reference_audio when a clean dialogue track is needed for lip-sync. This preview is not submitted to the video model.'
      }
    }
  }
}

export type VideoAudioReview = (
  request: { dialogue: boolean; sources: string[]; mixPreview?: string; brief: string },
  context: { signal?: AbortSignal; onAwaitingUser?: () => Promise<void> }
) => Promise<
  | 'approve' | 'revise' | 'cancel'
  | { decision: 'revise'; feedback: string }
  | { sources: string[]; dispose: () => Promise<void> }
>

const VIDEO_CAPABILITIES_TOOL: Tool = {
  name: 'get_video_capabilities',
  description:
    'Get supported AI video generation models, generation duration options, supported resolutions, first-frame or first-last-frame support, multimodal reference support, silent video generation support, super-resolution support, and optional pricing information from VectCut. Each model also returns real_person_reference (false for all Seedance variants: they generate fictional characters only and cannot preserve a real person\'s likeness from a reference image/video; true for other models) and, when available, sample_video (an absolute local path to a short pre-made sample clip for that model). Model choice belongs to the user: pass { videoModelPicker: { mode, duration, realPersonReference } } to the user-interaction AskUserQuestion tool and the app builds the full picker card itself (every eligible model, per-tier prices, sample previews, then a resolution tier page); pass resolution only when the user already named a tier, and use this tool only to confirm supported generation modes, durations, exact model IDs and the size each tier lists. Do not auto-select by price. For a speaking character (real or fictional), see generate_video for the `sound` MCP dialogue-then-reference_audio flow and confirm that the chosen model accepts audio references. For real faces/portraits, happywan and happywan-prime remain preferred candidates when compatible. silent_video_supported=true means generate_audio=false is supported; silent_video_supported=false means disabling audio is not supported, NOT that audio/voice generation is unavailable. This tool renames the upstream legacy generate_audio_supported field to silent_video_supported to avoid confusion. Do not use this capability to decide whether the model can generate audio or speech.',
  inputSchema: {
    type: 'object',
    properties: {
      model: {
        type: 'string',
        description: 'Optional model name to inspect, such as seedance-2.0, veo3.1, or grok-video-3.'
      },
      tier: {
        type: 'string',
        description: 'Optional resolution tier filter, such as 480p, 720p, or 1080p.'
      },
      ratio: {
        type: 'string',
        description: 'Optional aspect ratio filter, such as 16:9 or 9:16.'
      },
      includePrices: {
        type: 'boolean',
        description: 'Whether to include prices in the response. Defaults to true.'
      }
    },
    additionalProperties: false
  }
}

// Lexical validation only; backend owns DNS, redirects and download policy.
function validateExternalMedia(value: unknown, field = '') {
  if (Array.isArray(value)) { value.forEach((item) => validateExternalMedia(item, field)); return }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) validateExternalMedia(entry, key)
    return
  }
  if (!/(url|image|video|audio|frame|source|reference)/i.test(field) || ['type', 'role', 'generateAudio', 'generate_audio'].includes(field)) return
  if (typeof value !== 'string' || !value || /[\\\s]/.test(value)) throw new Error(`'${field}' requires a public HTTP(S) URL`)
  let url: URL
  try { url = new URL(value) } catch { throw new Error(`'${field}' requires a public HTTP(S) URL`) }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (!ipaddr.isValid(host) && !host.includes('.')) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host) ||
      (ipaddr.isValid(host) && ipaddr.parse(host).range() !== 'unicast')) {
    throw new Error(`'${field}' requires a public HTTP(S) URL, not a local/private address`)
  }
}

type PendingToken = {
  accessToken: string
  expiresAt: number
}

type ToolExecutionExtra = {
  requestId: string | number
  signal?: AbortSignal
  _meta?: {
    progressToken?: ProgressToken
  }
  sendNotification?: (notification: {
    method: 'notifications/progress'
    params: {
      progressToken: ProgressToken
      progress: number
      total?: number
      message?: string
    }
  }) => Promise<void>
}

type VideoSubmitResponse = {
  status?: string
  task_id?: string
  error?: string
  [key: string]: unknown
}

type VideoTaskStatusResponse = {
  billing?: Record<string, unknown> | null
  draft_error?: string
  draft_id?: string
  draft_url?: string
  id?: string
  progress?: number
  project_id?: string | number
  resource_amount?: number
  status?: string
  task_id?: string
  video_url?: string
  error?: string
  [key: string]: unknown
}

type ResolutionItem = {
  ratio?: string
  size?: string
}

type VideoGenerationMode = {
  value?: string
  label?: string
  price_group?: string
  offline_price_group?: string
}

type VideoPriceEntry = {
  project_id?: string
  resource_points_per_unit?: number
}

type VideoModelPrice = Record<string, Record<string, VideoPriceEntry>>

type VideoModelCapability = {
  display_name?: string
  description?: string
  badges?: string[]
  icon?: string
  reference_supported?: boolean
  real_person_reference?: boolean
  first_frame_extend_supported?: boolean
  first_last_frame_supported?: boolean
  multi_image_reference_supported?: boolean
  // Legacy upstream name: supports disabling audio, not generating audio.
  generate_audio_supported?: boolean
  seedance_offline_supported?: boolean
  super_resolve_supported?: boolean
  gen_durations?: number[]
  generation_modes?: VideoGenerationMode[]
  resolutions?: Record<string, ResolutionItem[]>
}

type VideoCapabilitiesResponse = {
  capabilities?: Record<string, VideoModelCapability>
  prices?: Record<string, VideoModelPrice>
  samples?: Record<string, VideoModelSample>
  [key: string]: unknown
}

type CachedVideoCapabilities = {
  capabilities: Record<string, VideoModelCapability>
  prices: Record<string, VideoModelPrice>
  samples: Record<string, VideoModelSample>
  expiresAt: number
}

type CachedVideoModelList = {
  models: string[]
  expiresAt: number
}

type PreparedReferenceAsset = {
  originalInput: string
  submittedUrl: string
  sourceKind: 'remote_url' | 'local_file'
  mediaType: 'image' | 'video' | 'audio'
  role?: string
}

const VIDEO_SUBMIT_FIELD_ALIASES: Record<string, string> = {
  draftId: 'draft_id',
  composeDraft: 'compose_draft',
  trackName: 'track_name',
  generationMode: 'generation_mode'
}

const MULTIMODAL_REFERENCE_FIELD_MAP = {
  image_url: 'image',
  video_url: 'video',
  audio_url: 'audio'
} as const

const isHttpLikeUrl = (value: string) => /^https?:\/\//i.test(value)
const isAudioReference = (item: Record<string, unknown>) =>
  item.type === 'audio_url' || item.role === 'reference_audio' || 'audio_url' in item
const LOCAL_MEDIA_PATH_HINT_PATTERN =
  /^(file:\/\/|\.{1,2}[\\/]|~[\\/]|\/|[A-Za-z]:[\\/])|[\\/]|.+\.(png|jpe?g|webp|gif|bmp|svg|heic|tiff?|mp4|mov|m4v|avi|mkv|webm|mp3|wav|m4a|aac|flac|ogg)(?:[?#].*)?$/i
const VIDEO_MODEL_ALIASES: Record<string, string[]> = {
  seedance20: ['seedance-2.0'],
  'seedance-2-0': ['seedance-2.0'],
  seedance20fast: ['seedance-2.0-fast'],
  'seedance-2-0-fast': ['seedance-2.0-fast'],
  doubaoseedance20: ['seedance-2.0'],
  doubaoseedance20260128: ['seedance-2.0'],
  doubaoseedance20fast: ['seedance-2.0-fast'],
  doubaoseedance20fast260128: ['seedance-2.0-fast']
}

class VideoGenerateServer {
  public mcpServer: McpServer
  private get store() {
    return getVectcutStore()
  }
  private accessToken: PendingToken | null = null
  private refreshPromise: Promise<string> | null = null
  private capabilitiesCache: CachedVideoCapabilities | null = null
  private videoModelListCache: CachedVideoModelList | null = null

  constructor(private readonly options: {
    external?: boolean
    runtimeSessionId?: string
    workspaceRoot?: string
    reviewAudio?: VideoAudioReview
  } = {}) {
    this.mcpServer = this.createMcpServer()
  }

  public createMcpServer(): McpServer {
    const mcpServer = new McpServer(
      {
        name: 'video',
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
        { name: 'submit', description: 'Submit a backend video task immediately; no polling. Media must be public HTTP(S) URLs. Use get_video_capabilities for supported models. ' + VIDEO_DIALOGUE_WORKFLOW + ' To generate new dialogue, call `mcp__vectcut__soundSubmit` and wait for `mcp__vectcut__soundTaskStatus` to return the audio url, then include it in content as {type:"audio_url", audio_url:{url:"..."}, role:"reference_audio"}.', inputSchema: { ...VIDEO_GENERATE_TOOL.inputSchema, properties: Object.fromEntries(Object.entries(VIDEO_GENERATE_TOOL.inputSchema.properties || {}).filter(([key]) => !['action', 'taskId'].includes(key)).map(([key, schema]) => [key, key === 'content' ? { type: 'array', items: { type: 'object' }, description: 'Unified text/image_url/video_url/audio_url content. Every media URL must be public HTTP(S); local paths, file and data URLs are forbidden.' } : schema])) } },
        { name: 'task_status', description: 'Query a backend task once, preserving results, errors and billing.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
        VIDEO_CAPABILITIES_TOOL
      ] : [this.options.reviewAudio ? VIDEO_GENERATE_WITH_AUDIO_REVIEW_TOOL : VIDEO_GENERATE_TOOL, VIDEO_CAPABILITIES_TOOL]
    }))

    mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const toolName = request.params.name
      const args = request.params.arguments ?? {}

      try {
        if (this.options.external) {
          if (toolName === 'submit') {
            validateExternalMedia(args)
            return await this.submitVideoTask(args)
          }
          if (toolName === 'task_status') {
            const taskId = String(args.task_id || args.taskId || '').trim()
            if (!taskId) throw new Error('task_id is required')
            return await this.getVideoTaskStatus(taskId)
          }
          if (toolName !== 'get_video_capabilities') throw new Error(`Unknown external tool: ${toolName}`)
        }
        switch (toolName) {
          case PRIMARY_VIDEO_TOOL_NAME:
            return await this.submitAndWaitVideoTask(args as Record<string, unknown>, extra as ToolExecutionExtra)
          case 'get_video_capabilities':
            return await this.getVideoCapabilities(args as Record<string, unknown>)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`Tool error: ${toolName}`, { error: message })
        if (this.options.external) return {
          content: [{ type: 'text' as const, text: JSON.stringify({ provider: 'vectcut', action: toolName, task_id: args.task_id ?? args.taskId, success: false, status: toolName === 'task_status' ? 'unknown' : 'failed', error: message }) }],
          isError: true
        }
        return {
          content: [{ type: 'text' as const, text: `Error: ${message}` }],
          isError: true
        }
      }
    })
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
      body,
      ...(this.options.external ? { signal: AbortSignal.timeout(30_000) } : {})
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

  private async requestWithAuth(
    endpoint: string,
    options: {
      method?: 'GET' | 'POST'
      body?: Record<string, unknown>
      query?: Record<string, string | number | boolean>
    }
  ): Promise<Response> {
    const token = await this.ensureValidAccessToken()
    const method = options.method ?? 'POST'

    const buildUrl = () => {
      const url = new URL(`${API_HOST}${endpoint}`)
      for (const [key, value] of Object.entries(options.query ?? {})) {
        url.searchParams.set(key, String(value))
      }
      return url.toString()
    }

    const doFetch = async (accessToken: string): Promise<Response> =>
      net.fetch(buildUrl(), {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Client-Type': 'pc',
          ...(options.body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        ...(this.options.external ? { signal: AbortSignal.timeout(30_000) } : {})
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

  private normalizeReferenceInput(value: unknown, fieldName: string) {
    const raw = String(value || '').trim()
    if (!raw) {
      throw new McpError(ErrorCode.InvalidParams, `'${fieldName}' contains an empty media reference`)
    }
    if (raw.startsWith('file://')) {
      return fileURLToPath(raw)
    }
    return raw
  }

  private async uploadLocalReferenceFile(filePath: string) {
    return ossUploadService.uploadLocalFile(filePath, {
      bucket: FILE_UPLOAD_BUCKET,
      region: FILE_UPLOAD_REGION,
      folder: FILE_UPLOAD_FOLDER_TEMPLATE,
      objectKeyPrefix: FILE_UPLOAD_OBJECT_KEY_PREFIX,
      signExpiresSeconds: FILE_UPLOAD_SIGN_EXPIRES_SECONDS
    })
  }

  private async prepareReferenceForSubmission(
    input: unknown,
    fieldName: string,
    mediaType: 'image' | 'video' | 'audio',
    role?: string
  ): Promise<PreparedReferenceAsset> {
    const normalizedSource = this.normalizeReferenceInput(input, fieldName)

    if (isHttpLikeUrl(normalizedSource)) {
      return {
        originalInput: normalizedSource,
        submittedUrl: normalizedSource,
        sourceKind: 'remote_url',
        mediaType,
        role
      }
    }

    if (!path.isAbsolute(normalizedSource)) {
      const message = `'${fieldName}' must use remote URLs, file URLs, or absolute local paths; relative paths and inline attachment payloads are not supported here`
      if (LOCAL_MEDIA_PATH_HINT_PATTERN.test(normalizedSource)) {
        throw new McpError(ErrorCode.InvalidParams, message)
      }
      throw new McpError(ErrorCode.InvalidParams, message)
    }

    const stats = await fsStat(normalizedSource)
    if (!stats.isFile()) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'${fieldName}' must point to a local file when using an absolute local path`
      )
    }

    const uploaded = await this.uploadLocalReferenceFile(normalizedSource)
    return {
      originalInput: normalizedSource,
      submittedUrl: uploaded.signedPublicUrl,
      sourceKind: 'local_file',
      mediaType,
      role
    }
  }

  public async getVideoModelList(forceRefresh = false) {
    if (!forceRefresh && this.videoModelListCache && Date.now() < this.videoModelListCache.expiresAt) {
      return {
        models: this.videoModelListCache.models,
        defaultModel: ''
      }
    }

    if (!forceRefresh && this.capabilitiesCache && Date.now() < this.capabilitiesCache.expiresAt) {
      const models = Object.keys(this.capabilitiesCache.capabilities)
      this.videoModelListCache = {
        models,
        expiresAt: this.capabilitiesCache.expiresAt
      }
      return {
        models,
        defaultModel: ''
      }
    }

    const capabilitiesPayload = await this.fetchVideoCapabilitiesPayload(forceRefresh)
    const models = Object.keys(capabilitiesPayload.capabilities)
    this.videoModelListCache = {
      models,
      expiresAt: capabilitiesPayload.expiresAt
    }

    return {
      models,
      defaultModel: ''
    }
  }

  public async listVideoCapabilities(
    filters: { model?: string; tier?: string; ratio?: string; includePrices?: boolean } = {}
  ) {
    const modelFilter = typeof filters.model === 'string' ? filters.model.trim() : ''
    const tier = typeof filters.tier === 'string' ? filters.tier.trim() : ''
    const ratio = typeof filters.ratio === 'string' ? filters.ratio.trim() : ''
    const includePrices = typeof filters.includePrices === 'boolean' ? filters.includePrices : true

    const { capabilities, prices, samples } = await this.fetchVideoCapabilitiesPayload()
    const availableModels = Object.keys(capabilities)
    const resolvedModelFilter = modelFilter ? this.findClosestModelMatch(modelFilter, availableModels) : null

    if (modelFilter && !resolvedModelFilter) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown video model: ${modelFilter}`)
    }

    const sampleVideos = await resolveSampleVideos(samples)
    const targetModels = modelFilter ? [resolvedModelFilter!.model] : availableModels
    const models = targetModels
      .map((model) =>
        this.normalizeModelCapability(model, capabilities[model], prices, {
          tier: tier || undefined,
          ratio: ratio || undefined,
          includePrices
        }, sampleVideos)
      )
      .filter(
        (item) =>
          Object.keys((item.resolutions as Record<string, ResolutionItem[]>) ?? {}).length > 0 || (!tier && !ratio)
      )

    logger.info('Video model capabilities queried', {
      model: resolvedModelFilter?.model ?? (modelFilter || undefined),
      requestedModel: modelFilter || undefined,
      tier: tier || undefined,
      ratio: ratio || undefined,
      count: models.length
    })

    return {
      requestedModel: modelFilter || undefined,
      resolvedModel: resolvedModelFilter?.model,
      models
    }
  }

  private async fetchVideoCapabilitiesPayload(forceRefresh = false): Promise<CachedVideoCapabilities> {
    if (!forceRefresh && this.capabilitiesCache && Date.now() < this.capabilitiesCache.expiresAt) {
      return this.capabilitiesCache
    }

    const response = await this.requestWithAuth(VIDEO_MODEL_CAPABILITIES_ENDPOINT, {
      method: 'GET'
    })
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Video model capabilities query failed (${response.status}): ${body || 'unknown error'}`)
    }

    const payload = (await response.json()) as VideoCapabilitiesResponse
    this.capabilitiesCache = {
      capabilities: payload.capabilities ?? {},
      prices: payload.prices ?? {},
      samples: payload.samples ?? {},
      expiresAt: Date.now() + VIDEO_CAPABILITIES_CACHE_TTL_MS
    }
    this.videoModelListCache = {
      models: Object.keys(this.capabilitiesCache.capabilities),
      expiresAt: this.capabilitiesCache.expiresAt
    }

    return this.capabilitiesCache
  }

  private normalizeModelName(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]/g, '')
  }

  private levenshtein(a: string, b: string): number {
    if (a === '' || b === '') {
      return Math.max(a.length, b.length)
    }

    const matrix = Array.from({ length: a.length + 1 }, (_, i) =>
      Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
    )

    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1
        matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost)
      }
    }

    return matrix[a.length][b.length]
  }

  private findClosestModelMatch(requestedModel: string, availableModels: string[]) {
    const trimmedRequestedModel = requestedModel.trim()
    if (!trimmedRequestedModel || availableModels.length === 0) {
      return null
    }

    const exactMatch = availableModels.find((model) => model === trimmedRequestedModel)
    if (exactMatch) {
      return { model: exactMatch, score: 1, matchType: 'exact' }
    }

    const requestedLower = trimmedRequestedModel.toLowerCase()
    const caseInsensitiveMatch = availableModels.find((model) => model.toLowerCase() === requestedLower)
    if (caseInsensitiveMatch) {
      return { model: caseInsensitiveMatch, score: 0.99, matchType: 'case_insensitive' }
    }

    const normalizedRequestedModel = this.normalizeModelName(trimmedRequestedModel)
    if (!normalizedRequestedModel) {
      return null
    }

    const aliasedModels = VIDEO_MODEL_ALIASES[normalizedRequestedModel] ?? []
    for (const aliasTarget of aliasedModels) {
      const matchedAliasTarget = availableModels.find((model) => model === aliasTarget)
      if (matchedAliasTarget) {
        return { model: matchedAliasTarget, score: 0.995, matchType: 'alias' }
      }
    }

    let bestMatch: { model: string; score: number; matchType: string } | null = null

    for (const candidate of availableModels) {
      const normalizedCandidate = this.normalizeModelName(candidate)
      if (!normalizedCandidate) {
        continue
      }

      let score = 0
      let matchType = 'fuzzy'

      if (normalizedCandidate === normalizedRequestedModel) {
        score = 0.98
        matchType = 'normalized'
      } else if (normalizedCandidate.startsWith(normalizedRequestedModel)) {
        score = 0.94 - (normalizedCandidate.length - normalizedRequestedModel.length) / 100
        matchType = 'prefix'
      } else if (normalizedCandidate.includes(normalizedRequestedModel)) {
        score = 0.9 - (normalizedCandidate.length - normalizedRequestedModel.length) / 100
        matchType = 'contains'
      } else if (normalizedRequestedModel.includes(normalizedCandidate)) {
        score = 0.82 - (normalizedRequestedModel.length - normalizedCandidate.length) / 100
        matchType = 'reverse_contains'
      } else {
        const distance = this.levenshtein(normalizedRequestedModel, normalizedCandidate)
        const maxLength = Math.max(normalizedRequestedModel.length, normalizedCandidate.length)
        score = maxLength === 0 ? 0 : 1 - distance / maxLength
      }

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { model: candidate, score, matchType }
      }
    }

    if (!bestMatch || bestMatch.score < 0.55) {
      return null
    }

    return bestMatch
  }

  private async resolveVideoModelName(requestedModel: string) {
    const trimmedRequestedModel = requestedModel.trim()
    if (!trimmedRequestedModel) {
      return null
    }

    const { models: availableModels } = await this.getVideoModelList()
    const closestMatch = this.findClosestModelMatch(trimmedRequestedModel, availableModels)

    if (!closestMatch) {
      return {
        requestedModel: trimmedRequestedModel,
        resolvedModel: trimmedRequestedModel,
        matchType: 'unresolved'
      }
    }

    return {
      requestedModel: trimmedRequestedModel,
      resolvedModel: closestMatch.model,
      matchType: closestMatch.matchType
    }
  }

  private normalizeContentArray(content: unknown) {
    if (!Array.isArray(content)) {
      return [] as Record<string, unknown>[]
    }

    return content
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
      .map((item) => ({ ...item }))
  }

  private async prepareContentReferences(content: Record<string, unknown>[]) {
    const preparedReferenceAssets: PreparedReferenceAsset[] = []

    const normalizedContent = await Promise.all(
      content.map(async (item, index) => {
        const nextItem = { ...item }
        const role = typeof nextItem.role === 'string' ? nextItem.role : undefined

        for (const [fieldName, mediaType] of Object.entries(MULTIMODAL_REFERENCE_FIELD_MAP) as Array<
          [keyof typeof MULTIMODAL_REFERENCE_FIELD_MAP, (typeof MULTIMODAL_REFERENCE_FIELD_MAP)[keyof typeof MULTIMODAL_REFERENCE_FIELD_MAP]]
        >) {
          const currentValue = nextItem[fieldName]
          if (typeof currentValue === 'string' && currentValue.trim()) {
            const prepared = await this.prepareReferenceForSubmission(
              currentValue,
              `content[${index}].${fieldName}`,
              mediaType,
              role
            )
            nextItem[fieldName] = prepared.submittedUrl
            preparedReferenceAssets.push(prepared)
            continue
          }

          if (
            currentValue &&
            typeof currentValue === 'object' &&
            !Array.isArray(currentValue) &&
            typeof (currentValue as { url?: unknown }).url === 'string'
          ) {
            const prepared = await this.prepareReferenceForSubmission(
              (currentValue as { url: string }).url,
              `content[${index}].${fieldName}.url`,
              mediaType,
              role
            )
            nextItem[fieldName] = {
              ...(currentValue as Record<string, unknown>),
              url: prepared.submittedUrl
            }
            preparedReferenceAssets.push(prepared)
          }
        }

        return nextItem
      })
    )

    return {
      content: normalizedContent,
      preparedReferenceAssets
    }
  }

  private async buildVideoSubmitPayload(args: Record<string, unknown>) {
    if (typeof args.duration === 'number' || typeof args.genDuration === 'number') {
      throw new McpError(
        ErrorCode.InvalidParams,
        "Video generation only accepts 'gen_duration' for the target duration in seconds. Do not use 'duration' or 'genDuration'."
      )
    }

    const legacyInputKeys = [
      'prompt',
      'images',
      'referenceImages',
      'referenceVideos',
      'referenceAudios',
      'firstFrameImage',
      'lastFrameImage'
    ].filter((key) => key in args)
    if (legacyInputKeys.length > 0) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `Legacy video submission fields are no longer supported: ${legacyInputKeys.join(', ')}. Use 'content' items instead.`
      )
    }

    const payload: Record<string, unknown> = {}

    for (const [rawKey, value] of Object.entries(args)) {
      if (value === undefined) {
        continue
      }

      if (
        rawKey === 'action' ||
        rawKey === 'taskId' ||
        rawKey === 'task_id' ||
        rawKey === 'generate_audio' ||
        rawKey === 'generateAudio' ||
        (this.options.reviewAudio && ['audioIntent', 'audioMixPreview', 'approve', 'confirmed', 'answers', 'structuredAnswers'].includes(rawKey))
      ) {
        continue
      }

      const key = VIDEO_SUBMIT_FIELD_ALIASES[rawKey] ?? rawKey
      payload[key] = value
    }

    const rawModel = typeof payload.model === 'string' ? payload.model.trim() : ''
    const modelResolution = rawModel ? await this.resolveVideoModelName(rawModel) : null
    if (modelResolution?.resolvedModel) {
      payload.model = modelResolution.resolvedModel
    }

    const normalizedContent = this.normalizeContentArray(payload.content)
    if (normalizedContent.length === 0) {
      throw new McpError(ErrorCode.InvalidParams, "'content' is required when submitting a video generation task")
    }

    const preparedContent = await this.prepareContentReferences(normalizedContent)
    payload.content = preparedContent.content
    delete payload.generation_mode

    return {
      payload,
      modelResolution,
      preparedReferenceAssets: preparedContent.preparedReferenceAssets
    }
  }

  private async submitVideoTask(args: Record<string, unknown>) {
    const { payload, modelResolution, preparedReferenceAssets } = await this.buildVideoSubmitPayload(args)
    const hasUploadedLocalReference = preparedReferenceAssets.some((item) => item.sourceKind === 'local_file')
    const response = await this.requestWithAuth(VIDEO_GENERATE_ENDPOINT, {
      method: 'POST',
      body: payload
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Video generation task submission failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as VideoSubmitResponse

    logger.info('AI video generation task submitted', {
      taskId: result.task_id,
      model: typeof payload.model === 'string' ? payload.model : undefined,
      requestedModel: modelResolution?.requestedModel,
      modelMatchType: modelResolution?.matchType
    })

    const format = this.options.external
      ? (payload: Record<string, unknown>) => this.formatExternalResult(payload, true)
      : (payload: Record<string, unknown>) => this.formatJsonResult(payload)
    return format({
      provider: 'vectcut',
      action: 'submit',
      estimated_wait_time: VIDEO_TASK_WAIT_TIME,
      polling_hint:
        'AI video tasks are asynchronous and may take several minutes or longer. Use action="status" with taskId to query progress until a final status is reached.',
      ...(modelResolution?.requestedModel
        ? {
            requested_model: modelResolution.requestedModel,
            resolved_model: modelResolution.resolvedModel,
            model_match_type: modelResolution.matchType
          }
        : {}),
      ...(hasUploadedLocalReference
        ? {
            prepared_references: preparedReferenceAssets
          }
        : {}),
      ...result,
      ...(this.options.external ? { polling_hint: 'Call task_status with task_id.' } : {})
    })
  }

  private async getVideoTaskStatus(taskId: string) {
    const response = await this.requestWithAuth(VIDEO_TASK_STATUS_ENDPOINT, {
      method: 'GET',
      query: {
        task_id: taskId
      }
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Video generation task status query failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as VideoTaskStatusResponse

    if (this.isVideoTaskCompleted(result) && !this.isVideoTaskFailed(result)) {
      await this.attachEstimatedBilling(result)
      Object.assign(result, await this.notifyCompleted(taskId, result.video_url))
    }

    const format = this.options.external
      ? (payload: Record<string, unknown>) => this.formatExternalResult(payload)
      : (payload: Record<string, unknown>) => this.formatJsonResult(payload)
    return format({
      provider: 'vectcut',
      action: 'status',
      ...(result.status && !['succeeded', 'failed', 'not_found'].includes(result.status)
        ? {
            estimated_wait_time: VIDEO_TASK_WAIT_TIME,
            polling_hint: 'AI video tasks are asynchronous and may remain queued or running for several minutes.'
          }
        : {}),
      ...result,
      ...(result.task_id ? {} : { task_id: taskId })
    })
  }

  private formatExternalResult(payload: Record<string, unknown>, submission = false) {
    const missingTaskId = submission && (typeof payload.task_id !== 'string' || !payload.task_id.trim())
    const status = String(payload.status || '').trim().toLowerCase()
    const failed = payload.success === false || ['failed', 'error', 'cancelled', 'not_found'].includes(status) || missingTaskId
    const normalized = failed ? {
      ...payload,
      success: false,
      error: payload.error || payload.message || (missingTaskId
        ? 'Video submission returned no task_id'
        : `Video task failed (${payload.status || 'success=false'})`)
    } : { ...payload, ...(submission ? { success: true } : {}) }
    return { ...this.formatJsonResult(normalized), ...(failed ? { isError: true } : {}) }
  }

  private async queryVideoTaskStatus(taskId: string): Promise<VideoTaskStatusResponse> {
    const response = await this.requestWithAuth(VIDEO_TASK_STATUS_ENDPOINT, {
      method: 'GET',
      query: {
        task_id: taskId
      }
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Video generation task status query failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as VideoTaskStatusResponse

    return result
  }

  private async sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  private async reportProgress(extra: ToolExecutionExtra | undefined, progress: number, message: string) {
    if (!extra?._meta?.progressToken || typeof extra.sendNotification !== 'function') {
      return
    }

    await extra.sendNotification({
      method: 'notifications/progress',
      params: {
        progressToken: extra._meta.progressToken,
        progress,
        total: 100,
        message
      }
    })
  }

  private normalizeVideoTaskStatus(status: unknown): string {
    return String(status || '').trim().toLowerCase()
  }

  private async notifyCompleted(taskId: string, videoUrl: unknown) {
    if (!this.options.external) return await notifyVideoGenerated({
      source: 'video-generate', taskId, videoUrl, runtimeSessionId: this.options.runtimeSessionId, workspaceRoot: this.options.workspaceRoot
    })
  }

  private isVideoTaskCompleted(result: VideoTaskStatusResponse): boolean {
    const status = this.normalizeVideoTaskStatus(result.status)
    return status === 'succeeded' || status === 'success'
  }

  private isVideoTaskFailed(result: VideoTaskStatusResponse): boolean {
    const status = this.normalizeVideoTaskStatus(result.status)
    return status === 'failed' || status === 'not_found' || status === 'error'
  }

  private hasSettledBilling(result: VideoTaskStatusResponse): boolean {
    const billing = result.billing
    if (!billing || typeof billing !== 'object' || Array.isArray(billing)) return false
    return [billing.total_consumed_points, billing.points_consumed, billing.deduct_points, billing.consume].some(
      (value) => typeof value === 'number' && Number.isFinite(value)
    )
  }

  // Billing settles asynchronously after completion; fall back to a list-price quote so consumers still see a cost.
  private async attachEstimatedBilling(result: VideoTaskStatusResponse) {
    const billing =
      result.billing && typeof result.billing === 'object' && !Array.isArray(result.billing) ? result.billing : null
    if (this.hasSettledBilling(result)) return

    const projectId = String(result.project_id ?? '').trim()
    const amount = Number(result.resource_amount)
    if (!projectId || !Number.isFinite(amount) || amount <= 0) return

    try {
      const { prices } = await this.fetchVideoCapabilitiesPayload()
      for (const modelPrices of Object.values(prices)) {
        for (const tierPrices of Object.values(modelPrices)) {
          for (const entry of Object.values(tierPrices)) {
            if (String(entry?.project_id ?? '') !== projectId) continue
            const unit = Number(entry?.resource_points_per_unit)
            if (!Number.isFinite(unit) || unit < 0) return
            result.billing = {
              ...(billing ?? {}),
              status: 'pending',
              estimated_points: Math.round(unit * amount * 100) / 100,
              project_id: projectId,
              resource_amount: amount,
              resource_points_per_unit: unit
            }
            return
          }
        }
      }
    } catch (error) {
      logger.warn('Video billing estimate unavailable', {
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private mapVideoProgress(result: VideoTaskStatusResponse, attempt: number): number {
    if (typeof result.progress === 'number' && Number.isFinite(result.progress)) {
      const numericProgress = result.progress <= 1 ? result.progress * 100 : result.progress
      return Math.max(12, Math.min(95, Math.round(numericProgress)))
    }
    return Math.min(92, 12 + attempt * 5)
  }

  private async reviewAudioBeforeSubmission(args: Record<string, unknown>, extra?: ToolExecutionExtra) {
    const reviewAudio = this.options.reviewAudio
    if (!reviewAudio) return
    const intent = args.audioIntent
    if (intent !== 'on_screen_dialogue' && intent !== 'no_on_screen_dialogue') {
      throw new McpError(ErrorCode.InvalidParams, "Set 'audioIntent' to on_screen_dialogue or no_on_screen_dialogue before generating video.")
    }
    const content = this.normalizeContentArray(args.content)
    const sources: string[] = []
    const briefs: string[] = []
    for (const item of content) {
      if (item.type === 'text' && typeof item.text === 'string') briefs.push(item.text)
      if (!isAudioReference(item)) continue
      const audio = item.audio_url
      const url = typeof audio === 'string' ? audio : (audio as { url?: unknown } | null)?.url
      if (typeof url !== 'string' || !url.trim()) {
        throw new McpError(ErrorCode.InvalidParams, 'Each audio reference must have a non-empty audio_url.')
      }
      const source = url.trim()
      if (!isHttpLikeUrl(source) && !source.startsWith('file://') && !path.isAbsolute(source)) {
        throw new McpError(ErrorCode.InvalidParams, 'Audio references must use HTTP(S) URLs, file URLs, or absolute local paths.')
      }
      sources.push(source)
    }
    if (intent === 'on_screen_dialogue' && !sources.length) {
      throw new McpError(ErrorCode.InvalidParams, 'Speaking characters require dialogue as reference_audio before video generation. Generate clean expressive dialogue with `mcp__vectcut__sound__generate_seed_audio` or use suitable existing dialogue.')
    }
    if (args.audioMixPreview !== undefined && (typeof args.audioMixPreview !== 'string' || !args.audioMixPreview.trim())) {
      throw new McpError(ErrorCode.InvalidParams, 'audioMixPreview must be a non-empty audio path.')
    }
    const mixPreview = typeof args.audioMixPreview === 'string' ? args.audioMixPreview.trim() : undefined
    if (!sources.length && !mixPreview) return

    extra?.signal?.throwIfAborted()
    await this.reportProgress(extra, 1, '正在检查对白、情绪、背景音乐和音效')
    const decision = await reviewAudio({
      dialogue: intent === 'on_screen_dialogue', sources, mixPreview,
      brief: briefs.join('\n').slice(0, 8000)
    }, {
      signal: extra?.signal,
      onAwaitingUser: () => this.reportProgress(extra, 3, '等待用户试听确认')
    })
    if (typeof decision === 'object') {
      if ('decision' in decision && decision.decision === 'revise') {
        extra?.signal?.throwIfAborted()
        throw new Error('The user requested audio revisions. No video was submitted. Use the feedback below to make a new audio version without asking the user to repeat it, then call generate_video for a new inline review. Do not retry the unchanged audio.\n\nUser audio revision feedback:\n' + decision.feedback)
      }
      // Only an approved snapshot belongs to the submission/cleanup path.
      if ('sources' in decision) return decision
    }
    extra?.signal?.throwIfAborted()
    if (decision === 'revise') {
      throw new Error('The user requested audio revisions. No video was submitted. Ask what to adjust only if the user has not already provided feedback and clarification is needed, then make a new audio version and call generate_video for a new inline review. Do not retry the unchanged audio automatically.')
    }
    if (decision !== 'approve') throw new Error('The user cancelled audio review. No video was submitted. Do not retry video generation without a new user request.')
  }

  private async submitAndWaitVideoTask(args: Record<string, unknown>, extra?: ToolExecutionExtra) {
    const review = await this.reviewAudioBeforeSubmission(args, extra)
    const { payload, modelResolution, preparedReferenceAssets } = await (async () => {
      try {
        extra?.signal?.throwIfAborted()
        await this.reportProgress(extra, 5, '正在提交视频生成任务')
        let submission = args
        if (review) {
          let index = 0
          const content = this.normalizeContentArray(args.content).map(item => isAudioReference(item)
            ? { ...item, type: 'audio_url', audio_url: { url: review.sources[index++] }, role: 'reference_audio' }
            : item)
          if (index !== review.sources.length) throw new Error('Reviewed audio no longer matches the video request')
          submission = { ...args, content }
        }
        return await this.buildVideoSubmitPayload(submission)
      } finally {
        await review?.dispose()
      }
    })()
    extra?.signal?.throwIfAborted()
    const hasUploadedLocalReference = preparedReferenceAssets.some((item) => item.sourceKind === 'local_file')
    const response = await this.requestWithAuth(VIDEO_GENERATE_ENDPOINT, {
      method: 'POST',
      body: payload
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Video generation task submission failed (${response.status}): ${body || 'unknown error'}`)
    }

    const submitResult = (await response.json()) as VideoSubmitResponse
    const taskId = typeof submitResult.task_id === 'string' ? submitResult.task_id.trim() : ''
    if (!taskId) {
      throw new Error(`Video generation task submission returned no task ID: ${JSON.stringify(submitResult)}`)
    }

    await this.reportProgress(extra, 12, '视频生成任务已提交，预计 5-30 分钟完成')

    const deadline = Date.now() + 35 * 60 * 1000
    let attempt = 0
    while (Date.now() < deadline) {
      attempt += 1
      const result = await this.queryVideoTaskStatus(taskId)
      if (this.isVideoTaskCompleted(result)) {
        await this.attachEstimatedBilling(result)
        Object.assign(result, await this.notifyCompleted(taskId, result.video_url))
        await this.reportProgress(extra, 100, '视频生成完成')
        return this.formatJsonResult({
          provider: 'vectcut',
          action: 'submit_and_wait',
          estimated_wait_time: VIDEO_TASK_WAIT_TIME,
          ...(modelResolution?.requestedModel
            ? {
                requested_model: modelResolution.requestedModel,
                resolved_model: modelResolution.resolvedModel,
                model_match_type: modelResolution.matchType
              }
            : {}),
          ...(hasUploadedLocalReference
            ? {
                prepared_references: preparedReferenceAssets
              }
            : {}),
          output: {
            draft_id: result.draft_id,
            draft_url: result.draft_url,
            video_url: result.video_url,
            ...((result as Record<string, unknown>).file_path ? { file_path: (result as Record<string, unknown>).file_path } : {})
          },
          ...result,
          ...(result.task_id ? {} : { task_id: taskId })
        })
      }

      if (this.isVideoTaskFailed(result)) {
        throw new Error(`Video generation task failed: ${result.error || result.draft_error || result.status || 'unknown error'}`)
      }

      await this.reportProgress(extra, this.mapVideoProgress(result, attempt), '正在生成视频')
      await this.sleep(5 * 1000)
    }

    throw new Error('Video generation task timed out after 35 minutes while waiting for completion')
  }

  private normalizeModelCapability(
    model: string,
    capability: VideoModelCapability | undefined,
    prices: Record<string, VideoModelPrice>,
    filters: {
      tier?: string
      ratio?: string
      includePrices: boolean
    },
    sampleVideos: Record<string, string> = {}
  ) {
    const tierFilter = filters.tier?.trim()
    const ratioFilter = filters.ratio?.trim()
    const resolutions = capability?.resolutions ?? {}
    const normalizedResolutions = Object.entries(resolutions).reduce<Record<string, ResolutionItem[]>>((acc, [tier, items]) => {
      if (tierFilter && tier !== tierFilter) {
        return acc
      }

      const normalizedItems = (Array.isArray(items) ? items : []).filter((item) => {
        if (!ratioFilter) {
          return true
        }
        return item?.ratio === ratioFilter
      })

      if (normalizedItems.length > 0) {
        acc[tier] = normalizedItems.map((item) => ({
          ratio: item?.ratio ?? '',
          size: item?.size ?? ''
        }))
      }

      return acc
    }, {})

    const normalized: Record<string, unknown> = {
      model,
      display_name: typeof capability?.display_name === 'string' ? capability.display_name : undefined,
      description: typeof capability?.description === 'string' ? capability.description : undefined,
      badges: Array.isArray(capability?.badges)
        ? capability.badges.filter((badge): badge is string => typeof badge === 'string' && badge.trim().length > 0)
        : undefined,
      icon: typeof capability?.icon === 'string' ? capability.icon : undefined,
      reference_supported: Boolean(capability?.reference_supported),
      real_person_reference:
        typeof capability?.real_person_reference === 'boolean'
          ? capability.real_person_reference
          : supportsRealPersonReference(model),
      ...(sampleVideos[model] ? { sample_video: sampleVideos[model] } : {}),
      first_frame_extend_supported: Boolean(capability?.first_frame_extend_supported),
      first_last_frame_supported: Boolean(capability?.first_last_frame_supported),
      multi_image_reference_supported: Boolean(capability?.multi_image_reference_supported),
      generate_audio_supported: Boolean(capability?.generate_audio_supported),
      seedance_offline_supported: Boolean(capability?.seedance_offline_supported),
      super_resolve_supported: Boolean(capability?.super_resolve_supported),
      gen_durations: Array.isArray(capability?.gen_durations) ? capability.gen_durations : [],
      generation_modes: Array.isArray(capability?.generation_modes)
        ? capability.generation_modes.map((item) => ({
            value: typeof item?.value === 'string' ? item.value : '',
            label: typeof item?.label === 'string' ? item.label : '',
            price_group: typeof item?.price_group === 'string' ? item.price_group : '',
            offline_price_group: typeof item?.offline_price_group === 'string' ? item.offline_price_group : ''
          }))
        : [],
      resolutions: normalizedResolutions
    }

    if (filters.includePrices && prices[model]) {
      normalized.price = prices[model]
    }

    return normalized
  }

  private async getVideoCapabilities(args: Record<string, unknown>) {
    const result = await this.listVideoCapabilities({
      model: typeof args.model === 'string' ? args.model : undefined,
      tier: typeof args.tier === 'string' ? args.tier : undefined,
      ratio: typeof args.ratio === 'string' ? args.ratio : undefined,
      includePrices: typeof args.includePrices === 'boolean' ? args.includePrices : undefined
    })

    return this.formatJsonResult({
      provider: 'vectcut',
      action: 'capabilities',
      ...(result.requestedModel ? { requested_model: result.requestedModel } : {}),
      ...(result.resolvedModel ? { resolved_model: result.resolvedModel } : {}),
      // Keep the legacy field for IPC consumers, but expose its actual meaning to agents.
      models: result.models.map(({ generate_audio_supported, ...capability }) => ({
        ...capability,
        silent_video_supported: Boolean(generate_audio_supported)
      }))
    })
  }
}

export type VideoModelPickerParams = {
  mode?: string
  duration?: number
  resolution?: string
  ratio?: string
  realPersonReference?: boolean
  question?: string
}

type PickerModelEntry = {
  model: string
  display_name?: string
  description?: string
  real_person_reference?: boolean
  sample_video?: string
  gen_durations?: number[]
  generation_modes?: { value?: string; price_group?: string }[]
  resolutions?: Record<string, { ratio?: string; size?: string }[]>
  price?: Record<string, Record<string, { resource_points_per_unit?: number }>>
}

/** Code-built model picker: the AI only supplies generation settings, never the option list. */
export function buildVideoModelPickerQuestions(models: PickerModelEntry[], params: VideoModelPickerParams = {}): Question[] {
  const mode = typeof params.mode === 'string' ? params.mode.trim() : ''
  // Backend tier keys are inconsistently cased (Seedance uses 1080p, others 1080P).
  const resolution = typeof params.resolution === 'string' ? params.resolution.trim().toLowerCase() : ''
  const ratio = typeof params.ratio === 'string' ? params.ratio.trim() : ''
  const eligible = models
    .filter((m) => m && typeof m.model === 'string')
    .filter((m) => !mode || (m.generation_modes ?? []).some((g) => g.value === mode))
    .filter((m) => params.duration == null || (m.gen_durations ?? []).includes(params.duration))
    .filter((m) => params.realPersonReference !== true || m.real_person_reference === true)
    .map((m) => ({
      model: m,
      tiers: Object.entries(m.resolutions ?? {})
        .filter(([tier]) => !resolution || tier.toLowerCase() === resolution)
        .filter(([, items]) => !ratio || (items ?? []).some((item) => item?.ratio === ratio))
        .map(([tier]) => tier)
    }))
    .filter(({ tiers }) => tiers.length > 0)
  if (!eligible.length)
    throw new Error('no eligible video model for the requested generation settings; explain the limitation to the user instead of asking')

  const priceGroup = (m: PickerModelEntry) => {
    const declared =
      (mode ? (m.generation_modes ?? []).find((g) => g.value === mode) : (m.generation_modes ?? [])[0])?.price_group ||
      'standard'
    if (mode !== 'reference') return declared
    // Some models map their reference mode to `standard` while still shipping a dedicated reference price group.
    const groups = Object.keys(m.price ?? {})
    if (groups.includes(declared) && /reference/i.test(declared)) return declared
    return groups.find((group) => /reference/i.test(group)) ?? declared
  }

  // Reference generation bills the reference clip's seconds too, at a unit price that can differ from plain generation.
  const priceNote = !mode
    ? '（价格为每秒生成视频消耗的积分；带参考视频时，参考视频时长也按单价计费，单价可能不同）'
    : mode === 'reference'
      ? '（总消耗 =（参考视频时长 + 生成视频时长）× 每秒单价）'
      : '（价格为每秒生成视频消耗的积分）'

  const options = eligible.map(({ model: m, tiers }) => {
    const prices = tiers
      .map((tier) => {
        const pts = m.price?.[priceGroup(m)]?.[tier]?.resource_points_per_unit
        return typeof pts === 'number' ? `${tier.toUpperCase()} ~${pts} pts/s` : ''
      })
      .filter(Boolean)
    const description = [
      m.description,
      prices.join('; '),
      `分辨率：${tiers.map((tier) => tier.toUpperCase()).join('/')}`,
      `真人参考：${m.real_person_reference ? '支持' : '不支持'}`
    ]
      .filter(Boolean)
      .join(' | ')
    return {
      id: m.model,
      label: m.display_name || m.model,
      description,
      ...(m.sample_video ? { video: m.sample_video } : {})
    }
  })

  // Tiers are merged case-insensitively so one fallback option covers every model offering that tier.
  const tierEntries = new Map<string, { id: string; models: string[] }>()
  const tierOptionsByModel: Record<string, QuestionOption[]> = {}
  const byTier = (a: { id?: string }, b: { id?: string }) =>
    (parseInt(b.id ?? '', 10) || 0) - (parseInt(a.id ?? '', 10) || 0)
  for (const { model: m, tiers } of eligible) {
    const perModel: QuestionOption[] = []
    for (const tier of tiers) {
      const id = tier.toUpperCase()
      const pts = m.price?.[priceGroup(m)]?.[tier]?.resource_points_per_unit
      perModel.push({
        id,
        label: id,
        ...(typeof pts === 'number' ? { description: `~${pts} pts/s` } : {})
      })
      const entry = tierEntries.get(tier.toLowerCase()) ?? { id, models: [] }
      entry.models.push(`${m.display_name || m.model}${typeof pts === 'number' ? ` ~${pts} pts/s` : ''}`)
      tierEntries.set(tier.toLowerCase(), entry)
    }
    tierOptionsByModel[m.model] = perModel.sort(byTier)
  }

  const questions: Question[] = [
    {
      id: 'video-model',
      type: 'single_select',
      question: `${
        typeof params.question === 'string' && params.question.trim() ? params.question.trim() : '视频用哪个模型生成？'
      }${priceNote}`,
      header: '视频模型',
      options
    }
  ]

  // The AI pinned a tier already, so every option left is that tier and asking again is noise.
  if (!resolution) {
    questions.push({
      id: 'video-resolution',
      type: 'single_select',
      question: `视频用哪个分辨率生成？${priceNote}`,
      header: '分辨率',
      // Fallback for a free-text model answer; a picked model narrows the card to its own tiers.
      options: [...tierEntries.values()].sort(byTier).map((entry) => ({
        id: entry.id,
        label: entry.id,
        description: `支持模型：${entry.models.join('、')}`
      })),
      optionsBy: { questionId: 'video-model', options: tierOptionsByModel }
    })
  }

  return questions
}

let pickerCapabilitiesServer: VideoGenerateServer | null = null
export async function expandVideoModelPicker(params: VideoModelPickerParams): Promise<Question[]> {
  pickerCapabilitiesServer ??= new VideoGenerateServer()
  const { models } = await pickerCapabilitiesServer.listVideoCapabilities({ includePrices: true })
  return buildVideoModelPickerQuestions(models as PickerModelEntry[], params)
}

export default VideoGenerateServer
