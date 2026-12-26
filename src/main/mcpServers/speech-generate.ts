import { loggerService } from '@logger'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { notifyAudioGenerated } from './notify-audio-generated'
import { getVectcutStore } from './vectcut-store'
import { net } from 'electron'

const logger = loggerService.withContext('MCPServer:SpeechGenerate')

const API_HOST = 'https://open.vectcut.com'
const SPEECH_GENERATE_ENDPOINT = '/cut_jianying/generate_speech'
const OAUTH_TOKEN_URL = 'https://mlbd8l6vgi13-demo.authing.cn/oidc/token'
const OAUTH_CLIENT_ID = '6901dd145dafc6f1f3143938'
const OAUTH_CLIENT_SECRET = '16a94e467e927cc09b3c8dc7ec92d420'
const VOICE_SELECTED_STORAGE_KEY = 'chat-panel:selected-voice-library-item'
const DEFAULT_SPEECH_PROVIDER = 'minimax'
const DEFAULT_SPEECH_VOICE_ID = 'gv_6e52beeb34614e13ab166b64d08fe8c2'

const GENERATE_SPEECH_TOOL: Tool = {
  name: 'generate_speech',
  description:
    'Use only for plain off-screen narration; for speaking avatars or AI video characters use the `sound` MCP instead. This separate narrator track is not spoken by a character in the scene and can optionally be added to a draft. ' +
    'Do not use for character dialogue or lip-sync, including digital humans/avatars, motion comics, and AI-generated videos, even if the request calls it voiceover or dubbing. Use the `sound` MCP instead for these uses, for expressive or dramatic voice performances, and for ambience, background music, and sound effects. In the built-in Agent, call `mcp__vectcut__sound__generate_seed_audio`. In the external VectCut MCP, call `mcp__vectcut__soundSubmit` and query `mcp__vectcut__soundTaskStatus`.',
  inputSchema: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description: 'Plain off-screen narration text, not lines spoken by a character or avatar.'
      },
      provider: {
        type: 'string',
        enum: ['azure', 'volc', 'minimax', 'fish'],
        description: 'Speech provider. Defaults to minimax.'
      },
      model: {
        type: 'string',
        description: 'Optional provider-specific model, such as speech-2.6-turbo.'
      },
      voiceId: {
        type: 'string',
        description: `Optional voice ID. Defaults to the user's selected voice, or ${DEFAULT_SPEECH_VOICE_ID}. If no voice is selected and the choice matters, call the voice-library recommend_voices tool first and pick one item's global_voice_id whose language, gender and speaking pace meet the requirements.`
      },
      voice_id: {
        type: 'string',
        description: 'Alias of voiceId. Uses the same semantics as the VectCut API docs.'
      },
      speechSpeed: {
        type: 'number',
        description: 'Speech speed, usually between 0.7 and 1.3'
      },
      speech_speed: {
        type: 'number',
        description: 'Alias of speechSpeed. Uses the same semantics as the VectCut API docs.'
      },
      start: {
        type: 'number',
        description: 'Optional audio trim start time in seconds.'
      },
      end: {
        type: 'number',
        description: 'Optional audio trim end time in seconds.'
      },
      draftId: {
        type: 'string',
        description: 'Optional draft ID for adding the generated audio.'
      },
      draft_id: {
        type: 'string',
        description: 'Alias of draftId. Uses the same semantics as the VectCut API docs.'
      },
      onlyTts: {
        type: 'boolean',
        description: 'Whether to generate audio only without creating a new draft.'
      },
      only_tts: {
        type: 'boolean',
        description: 'Alias of onlyTts. Uses the same semantics as the VectCut API docs.'
      },
      volume: {
        type: 'number',
        description: 'Optional volume in dB.'
      },
      targetStart: {
        type: 'number',
        description: 'Optional audio start time on the timeline in seconds.'
      },
      target_start: {
        type: 'number',
        description: 'Alias of targetStart. Uses the same semantics as the VectCut API docs.'
      },
      speed: {
        type: 'number',
        description: 'Optional playback speed.'
      },
      trackName: {
        type: 'string',
        description: 'Optional target track name. Defaults to audio_speech on the API side.'
      },
      track_name: {
        type: 'string',
        description: 'Alias of trackName. Uses the same semantics as the VectCut API docs.'
      },
      effectType: {
        type: 'string',
        description: 'Optional effect type.'
      },
      effect_type: {
        type: 'string',
        description: 'Alias of effectType. Uses the same semantics as the VectCut API docs.'
      },
      effectParams: {
        type: 'array',
        items: {
          type: 'number'
        },
        description: 'Optional effect parameters.'
      },
      effect_params: {
        type: 'array',
        items: {
          type: 'number'
        },
        description: 'Alias of effectParams. Uses the same semantics as the VectCut API docs.'
      },
      width: {
        type: 'integer',
        description: 'Optional video width.'
      },
      height: {
        type: 'integer',
        description: 'Optional video height.'
      },
      fadeInDuration: {
        type: 'number',
        description: 'Optional fade-in duration in seconds.'
      },
      fade_in_duration: {
        type: 'number',
        description: 'Alias of fadeInDuration. Uses the same semantics as the VectCut API docs.'
      },
      fadeOutDuration: {
        type: 'number',
        description: 'Optional fade-out duration in seconds.'
      },
      fade_out_duration: {
        type: 'number',
        description: 'Alias of fadeOutDuration. Uses the same semantics as the VectCut API docs.'
      },
      licenseKey: {
        type: 'string',
        description: 'Deprecated alias of license_key kept for backward compatibility.'
      },
      license_key: {
        type: 'string',
        description: 'Deprecated VectCut billing field kept for compatibility with the public API docs.'
      }
    },
    required: ['text']
  }
}

type PendingToken = {
  accessToken: string
  expiresAt: number
}

type PersistedSelectedVoiceItem = {
  global_voice_id?: string
  voice_id?: string
  providers?: string
  provider?: string
  [key: string]: unknown
}

type SpeechGenerateResponse = {
  error?: string
  output?: {
    audio_url?: string
    draft_id?: string
    draft_url?: string
    material_id?: string
    [key: string]: unknown
  }
  purchase_link?: string
  success?: boolean
  [key: string]: unknown
}

type SpeechGenerationStore = {
  get: (key: string) => unknown
  set: (key: string, value: unknown) => unknown
}

type SpeechGenerationDependencies = {
  store: SpeechGenerationStore
  request: (endpoint: string, body: Record<string, unknown>) => Promise<Response>
}

export type GeneratedSpeech = {
  audioUrl: string
  payload: Record<string, unknown>
  result: SpeechGenerateResponse
}

const SPEECH_FIELD_ALIASES: Record<string, string> = {
  voiceId: 'voice_id',
  speechSpeed: 'speech_speed',
  draftId: 'draft_id',
  onlyTts: 'only_tts',
  targetStart: 'target_start',
  trackName: 'track_name',
  effectType: 'effect_type',
  effectParams: 'effect_params',
  fadeInDuration: 'fade_in_duration',
  fadeOutDuration: 'fade_out_duration',
  licenseKey: 'license_key'
}

const readPersistedSelectedVoiceItem = (store: SpeechGenerationStore): PersistedSelectedVoiceItem | null => {
  const rawValue = store.get(VOICE_SELECTED_STORAGE_KEY)

  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
    return null
  }

  const item = rawValue as PersistedSelectedVoiceItem
  const voiceId = String(item.global_voice_id || item.voice_id || '').trim()
  if (!voiceId) {
    return null
  }

  return {
    ...item,
    global_voice_id: voiceId
  }
}

const persistSelectedVoiceItem = (
  store: SpeechGenerationStore,
  voiceId: string,
  provider: string,
  currentItem: PersistedSelectedVoiceItem | null
) => {
  const normalizedVoiceId = String(voiceId || '').trim()
  if (!normalizedVoiceId) {
    return
  }

  const normalizedProvider = String(provider || '').trim()
  store.set(VOICE_SELECTED_STORAGE_KEY, {
    ...(currentItem ?? {}),
    global_voice_id: normalizedVoiceId,
    providers: normalizedProvider || currentItem?.providers || currentItem?.provider || DEFAULT_SPEECH_PROVIDER
  })
}

const buildSpeechPayload = (args: Record<string, unknown>, store: SpeechGenerationStore) => {
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  const persistedVoiceItem = readPersistedSelectedVoiceItem(store)
  const voiceIdRaw = typeof args.voiceId === 'string' ? args.voiceId : args.voice_id
  const explicitVoiceId = typeof voiceIdRaw === 'string' ? voiceIdRaw.trim() : ''
  const hasExplicitVoiceId = Boolean(explicitVoiceId)
  const voiceId =
    hasExplicitVoiceId
      ? explicitVoiceId
      : String(persistedVoiceItem?.global_voice_id || persistedVoiceItem?.voice_id || DEFAULT_SPEECH_VOICE_ID).trim()
  if (!text) {
    throw new McpError(ErrorCode.InvalidParams, "'text' is required for generate_speech")
  }

  const explicitProvider = typeof args.provider === 'string' ? args.provider.trim() : ''
  const provider = explicitProvider || (
    hasExplicitVoiceId
      ? ''
      : String(persistedVoiceItem?.providers || persistedVoiceItem?.provider || DEFAULT_SPEECH_PROVIDER).trim() ||
        DEFAULT_SPEECH_PROVIDER
  )

  const payload: Record<string, unknown> = {}

  for (const [rawKey, value] of Object.entries(args)) {
    if (value === undefined) {
      continue
    }
    const key = SPEECH_FIELD_ALIASES[rawKey] ?? rawKey
    payload[key] = value
  }

  payload.text = text
  payload.voice_id = voiceId
  if (provider) {
    payload.provider = provider
    persistSelectedVoiceItem(store, voiceId, provider, persistedVoiceItem)
  } else {
    delete payload.provider
  }
  return payload
}

export const generateSpeechAudio = async (
  args: Record<string, unknown>,
  dependencies: SpeechGenerationDependencies
): Promise<GeneratedSpeech> => {
  const payload = buildSpeechPayload(args, dependencies.store)
  const response = await dependencies.request(SPEECH_GENERATE_ENDPOINT, payload)

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Speech generation failed (${response.status}): ${body || 'unknown error'}`)
  }

  const result = (await response.json()) as SpeechGenerateResponse
  const audioUrl = String(result.output?.audio_url || '').trim()

  return {
    audioUrl,
    payload,
    result
  }
}

class SpeechGenerateServer {
  public mcpServer: McpServer
  private get store() {
    return getVectcutStore()
  }
  private accessToken: PendingToken | null = null
  private refreshPromise: Promise<string> | null = null

  constructor(private readonly runtimeSessionId?: string, private readonly workspaceRoot?: string) {
    this.mcpServer = new McpServer(
      {
        name: 'speech',
        version: '1.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )
    this.setupHandlers()
  }

  private setupHandlers() {
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [GENERATE_SPEECH_TOOL]
    }))

    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name
      const args = request.params.arguments ?? {}

      try {
        switch (toolName) {
          case 'generate_speech':
            return await this.generateSpeech(args as Record<string, unknown>)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`Tool error: ${toolName}`, { error: message })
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
      net.fetch(`${API_HOST}${SPEECH_GENERATE_ENDPOINT}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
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

  private async notifyAudioGenerated(result: SpeechGenerateResponse, text: string) {
    if (result.success !== true || result.error || result.error_code) return
    const asRecord = (value: unknown): Record<string, unknown> | undefined =>
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : undefined
    const billingFields = ['total_consumed_points', 'points_consumed', 'deduct_points', 'consume']
    const billing = asRecord(result.billing) ?? asRecord(result.output?.billing) ??
      (billingFields.some(field => field in result) ? result : result.output)
    return await notifyAudioGenerated({
      workspaceRoot: this.workspaceRoot,
      runtimeSessionId: this.runtimeSessionId,
      audioUrl: result.output?.audio_url,
      text,
      durationSeconds: result.output?.duration_seconds ?? result.output?.duration ?? result.duration_seconds ?? result.duration,
      consumedPoints: billing?.total_consumed_points ?? billing?.points_consumed ?? billing?.deduct_points ?? billing?.consume
    })
  }

  private async generateSpeech(args: Record<string, unknown>) {
    const { payload, result } = await generateSpeechAudio(args, {
      store: this.store,
      request: (_endpoint, body) => this.requestWithAuth(body)
    })

    logger.info('Speech generation completed', {
      provider: payload.provider,
      voiceId: payload.voice_id,
      success: result.success
    })

    let filePath: string | undefined
    let saveError: string | undefined
    try { filePath = await this.notifyAudioGenerated(result, payload.text as string) }
    catch (error) { saveError = `Generation succeeded but saving failed: ${error instanceof Error ? error.message : String(error)}` }

    return this.formatJsonResult({
      provider: 'vectcut',
      action: 'generate_speech',
      request: {
        provider: payload.provider,
        model: payload.model,
        voice_id: payload.voice_id
      },
      ...result, ...(filePath ? { filePath, file_path: filePath } : {}), ...(saveError ? { saveError } : {})
    })
  }
}

export default SpeechGenerateServer
