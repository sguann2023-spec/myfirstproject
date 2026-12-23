import ipaddr from 'ipaddr.js'
import fsPromises from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

import { loggerService } from '@logger'
import { ossUploadService } from '@main/services/OssUploadService'
import { prepareSubtitleAudio } from '@main/utils/prepare-subtitle-audio'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import type { ProgressToken } from '@modelcontextprotocol/sdk/types.js'
import { getVectcutStore } from './vectcut-store'
import { net } from 'electron'

import { SUBTITLE_RECOGNITION_LANGUAGES } from '../../shared/subtitleRecognitionLanguages'
import { persistWorkspaceJsonArtifact } from './workspace-json-artifact'

const logger = loggerService.withContext('MCPServer:SubtitleRecognition')

const API_HOST = 'https://open.vectcut.com'
const SUBTITLE_RECOGNITION_SUBMIT_ENDPOINT = '/llm/asr/asr_llm/submit_task/submit_asr_llm_task'
const SUBTITLE_RECOGNITION_STATUS_ENDPOINT = '/llm/asr/asr_llm/submit_task/task_status'
const OAUTH_TOKEN_URL = 'https://mlbd8l6vgi13-demo.authing.cn/oidc/token'
const OAUTH_CLIENT_ID = '6901dd145dafc6f1f3143938'
const OAUTH_CLIENT_SECRET = '16a94e467e927cc09b3c8dc7ec92d420'
const SUBTITLE_RECOGNITION_EFFECT_MODES = ['basic', 'nlp', 'llm', 'llm_vad'] as const
const SUBTITLE_RECOGNITION_TASK_WAIT_TIME = '15-30 minutes'
const SUBTITLE_RECOGNITION_POLL_INTERVAL_MS = 3 * 1000
const SUBTITLE_RECOGNITION_POLL_TIMEOUT_MS = 35 * 60 * 1000
const FILE_UPLOAD_BUCKET = 'oss-hangzhou-mp4'
const FILE_UPLOAD_REGION = 'oss-cn-hangzhou'
const FILE_UPLOAD_FOLDER_TEMPLATE = 'agent_tmp/{uid}'
const FILE_UPLOAD_OBJECT_KEY_PREFIX = 'vectcut_subtitle_recognition_'
const FILE_UPLOAD_SIGN_EXPIRES_SECONDS = 60 * 60
const isHttpLikeUrl = (value: string) => /^https?:\/\//i.test(value)

// 逐词时间戳、气口、语气词候选直接给齐；上屏台词与原始识别回包分别保存。
const TRANSCRIPT_MIN_GAP_MS = 300
// 超过这个体积的结果会被 harness 落盘成指针，而指针会让模型回去用 Bash/jq，所以只在内联后仍放得下时才内联。
const INLINE_RESULT_LIMIT_BYTES = 16 * 1024
const TRANSCRIPT_ARTIFACT_PATHS = {
  words: 'transcript.words[]',
  utterances: 'transcript.utterances[]',
  gaps: 'transcript.gaps[]',
  filler_candidates: 'transcript.filler_candidates[]',
  srt: 'transcript.srt'
} as const
const FILLER_TOKENS = new Set(['嗯', '呃', '额', '唔', 'uh', 'um', 'er', 'erm'])
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u
const CAPTION_PUNCTUATION = /[,.!?;:，。！？；：、．｡､…‥—–“”‘’「」『』《》〈〉【】〔〕（）()\[\]"']+/gu
const APOSTROPHE_LETTER = /[\p{Script=Latin}\p{M}]/u
const LATIN_OR_DIGIT = /[\p{Script=Latin}\p{Nd}]/u
const DIGIT = /\p{Nd}/u

function cleanCaptionText(text: string) {
  return text.replace(CAPTION_PUNCTUATION, (mark, index) => {
    const before = text[index - 1] ?? ''
    const after = text[index + mark.length] ?? ''
    if (/^[.,:．，：]$/u.test(mark) && DIGIT.test(before) && DIGIT.test(after)) return mark
    if (/^[’']$/u.test(mark) && APOSTROPHE_LETTER.test(before) && APOSTROPHE_LETTER.test(after)) return mark
    // Some ASR results use punctuation as the only separator between Latin words.
    return LATIN_OR_DIGIT.test(before) && LATIN_OR_DIGIT.test(after) ? ' ' : ''
  })
}

function cleanCaptionSrt(srt: string) {
  const lines = srt.split(/(\r\n|\n|\r)/)
  let inCue = false
  let text = ''
  let endMs = 0
  for (let index = 0; index < lines.length; index += 2) {
    const line = lines[index]
    const eol = lines[index + 1] ?? ''
    if (!line.trim()) inCue = false
    if (inCue) {
      const cleaned = cleanCaptionText(line)
      // A blank text line would start a new SRT block and swallow the next line of speech.
      if (cleaned.trim()) text += cleaned + eol
    } else {
      text += line + eol
      const timing = /^\s*\d+:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(line)
      inCue = Boolean(timing)
      if (timing) {
        const [, hours, minutes, seconds, milliseconds] = timing
        endMs = Math.max(endMs, ((+hours * 60 + +minutes) * 60 + +seconds) * 1000 + Number(milliseconds.padEnd(3, '0')))
      }
    }
  }
  return { text, endMs }
}

type TranscriptWord = {
  i: number
  text: string
  start: number
  end: number
  utterance: number
  punct_after: string
  space_before: boolean
}

function readMilliseconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 从识别原文找回词间空格，忽略对齐时的标点差异，不把标点加回字幕。 */
function alignWordSpacing(text: string, words: string[]): boolean[] | null {
  const characters: { char: string; index: number }[] = []
  let index = 0
  for (const char of text) {
    if (WORD_CHAR.test(char)) characters.push({ char, index })
    index += char.length
  }
  const spaces: boolean[] = []
  let cursor = 0
  let previousEnd = 0
  for (const word of words) {
    const chars = Array.from(word).filter(char => WORD_CHAR.test(char))
    if (!chars.length) { spaces.push(false); continue }
    const slice = characters.slice(cursor, cursor + chars.length)
    if (slice.length !== chars.length || chars.some((char, offset) => slice[offset].char !== char)) return null
    spaces.push(/\s/.test(text.slice(previousEnd, slice[0].index)))
    const last = slice[slice.length - 1]
    previousEnd = last.index + last.char.length
    cursor += chars.length
  }
  return cursor === characters.length ? spaces : null
}

type TranscriptRawPayload = {
  audio_info?: { duration?: unknown }
  result?: { text?: unknown; utterances?: unknown }
}

type TranscriptSource = {
  content?: unknown
  raw?: TranscriptRawPayload
  srt?: unknown
  result?: { raw?: TranscriptRawPayload; srt?: unknown }
}

function buildTranscriptAnalysis(result: unknown) {
  // 后端把 raw/srt 包在 result.result 里，早先的形态直接放在本层，两种都认。
  const source = (result ?? {}) as TranscriptSource
  const nested = source.result && typeof source.result === 'object' ? source.result : undefined
  const raw = nested?.raw ?? source.raw
  const payload = raw?.result
  const rawSrt = typeof nested?.srt === 'string' ? nested.srt : typeof source.srt === 'string' ? source.srt : ''
  const { text: srt, endMs: srtEndMs } = cleanCaptionSrt(rawSrt)
  const utterances = Array.isArray(payload?.utterances) ? (payload.utterances as Record<string, unknown>[]) : []

  const text = cleanCaptionText(typeof payload?.text === 'string' ? payload.text : typeof source.content === 'string' ? source.content : '')
  const words: TranscriptWord[] = []
  const utteranceSummaries: Record<string, unknown>[] = []
  let untimedWords = 0

  utterances.forEach((utterance, utteranceIndex) => {
    const wordFrom = words.length
    const tokens = Array.isArray(utterance?.words) ? (utterance.words as Record<string, unknown>[]) : []
    for (const token of tokens) {
      const originalText = typeof token?.text === 'string' ? token.text : ''
      const tokenText = cleanCaptionText(originalText).trim()
      if (!tokenText) continue
      const start = readMilliseconds(token?.start_time)
      const end = readMilliseconds(token?.end_time)
      if (start === undefined || end === undefined || start < 0 || end < start) {
        untimedWords += 1
        continue
      }
      words.push({
        i: words.length,
        text: tokenText,
        start: Math.round(start),
        end: Math.round(end),
        utterance: utteranceIndex,
        punct_after: '',
        space_before: /^\s/.test(originalText)
      })
    }
    const utteranceText = typeof utterance?.text === 'string' ? cleanCaptionText(utterance.text) : ''
    const utteranceWords = words.slice(wordFrom)
    const spaces = utteranceText && alignWordSpacing(utteranceText, utteranceWords.map(word => word.text))
    if (spaces) utteranceWords.forEach((word, index) => { word.space_before ||= spaces[index] })
    utteranceSummaries.push({
      i: utteranceIndex,
      start: Math.round(readMilliseconds(utterance?.start_time) ?? words[wordFrom]?.start ?? 0),
      end: Math.round(readMilliseconds(utterance?.end_time) ?? words[words.length - 1]?.end ?? 0),
      text: utteranceText,
      word_from: wordFrom,
      word_to: words.length - 1
    })
  })
  if (!words.length && !srtEndMs) return undefined

  const spaces = text && alignWordSpacing(text, words.map(word => word.text))
  if (spaces) words.forEach((word, index) => { word.space_before ||= spaces[index] })

  const gaps: Record<string, unknown>[] = []
  for (let index = 1; index < words.length; index += 1) {
    const duration = words[index].start - words[index - 1].end
    if (duration < TRANSCRIPT_MIN_GAP_MS) continue
    gaps.push({
      after_word: words[index - 1].i,
      before_word: words[index].i,
      start: words[index - 1].end,
      end: words[index].start,
      duration,
      prev_text: words[index - 1].text,
      next_text: words[index].text
    })
  }

  const fillerCandidates: Record<string, unknown>[] = []
  words.forEach((word, index) => {
    const reason = FILLER_TOKENS.has(word.text.toLowerCase())
      ? 'filler'
      : index > 0 && words[index - 1].text === word.text
        ? 'repeat'
        : ''
    if (!reason) return
    fillerCandidates.push({ i: word.i, text: word.text, start: word.start, end: word.end, reason })
  })

  const durationMs = Math.round(readMilliseconds(raw?.audio_info?.duration) ?? words.at(-1)?.end ?? srtEndMs)
  const speechMs = words.reduce((total, word) => total + (word.end - word.start), 0)

  return {
    duration_ms: durationMs,
    word_count: words.length,
    untimed_words: untimedWords,
    speech_ms: speechMs,
    silence_ms: Math.max(0, durationMs - speechMs),
    min_gap_ms: TRANSCRIPT_MIN_GAP_MS,
    punctuation_aligned: false,
    text,
    srt,
    utterances: utteranceSummaries,
    words,
    gaps,
    filler_candidates: fillerCandidates
  }
}

type SubtitleRecognitionEffectMode = (typeof SUBTITLE_RECOGNITION_EFFECT_MODES)[number]

const SUBMIT_SUBTITLE_RECOGNITION_TASK_TOOL: Tool = {
  name: 'submit_subtitle_recognition_task',
  description:
    'Run subtitle recognition on an audio or video source and wait until the same tool call finishes. The source may be an HTTP(S) link, a file:// URL, or an absolute local file path; video is accepted and only its audio track is used, so a source without an audio track fails. Remote media is downloaded first. All media is duration-checked (maximum 2 hours), converted to a compact MP3 audio track, then uploaded internally for recognition using an OSS signed URL. This extracts subtitle text and timed segments only, without writing anything back into a draft. The result carries a ready-made transcript block under `transcript`: words[] (per-word start/end in ms), utterances[], gaps[] (silences of 300 ms or more), filler_candidates[] and srt. These caption-ready fields omit sentence punctuation; keep them as returned when creating captions. It is inlined when the result stays small; otherwise `transcript_paths` names those same fields inside the workspace artifact. Use those fields as they are; do not write scripts to re-parse the raw recognition payload under `result`.',
  inputSchema: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'Required source: an HTTP(S) link to an audio or video file, a file:// URL, or an absolute local file path.'
      },
      language: {
        type: 'string',
        enum: ['', ...SUBTITLE_RECOGNITION_LANGUAGES],
        description:
          'Optional source recognition language, not a translation target. Use a listed language code, e.g. en-US for English, ja-JP for Japanese, or ms-MY for Malay. Omit or leave empty to recognize Chinese, English, and Chinese dialects including Shanghainese, Minnan, Sichuan, Shaanxi, Cantonese, Jilu, Lanyin, and Jianghuai Mandarin.'
      },
      maxSentenceLength: {
        type: 'integer',
        minimum: 3,
        maximum: 80,
        default: 12,
        description:
          'Maximum subtitle segment length in nlp mode, for both ASR and STA: characters for Chinese, Japanese, and Korean; whitespace-separated words for Latin-script languages such as English and French. Defaults to 12 when omitted. Ignored in other modes.'
      },
      content: {
        type: 'string',
        description: 'Optional target transcript for STA alignment mode. Omit this for plain ASR recognition.'
      }
    },
    required: ['url'],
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

type ToolExecutionExtra = {
  signal?: AbortSignal
  requestId: string | number
  _meta?: {
    progressToken?: ProgressToken
  }
  sendNotification: (notification: {
    method: 'notifications/progress'
    params: {
      progressToken: ProgressToken
      progress: number
      total?: number
      message?: string
    }
  }) => Promise<void>
}

type SubtitleRecognitionSubmitResponse = {
  success?: boolean
  task_id?: string
  message_id?: string
  status?: string
  effect_mode?: string
  error?: string
  [key: string]: unknown
}

type SubtitleRecognitionTaskStatusResponse = {
  billing?: Record<string, unknown>
  error?: string
  message?: string
  mode?: string
  progress?: number
  result?: {
    billing?: Record<string, unknown>
    content?: string
    error?: string
    mode?: string
    effect_mode?: string
    segments?: unknown[]
    [key: string]: unknown
  }
  success?: boolean
  status?: string
  task_id?: string
  url?: string
  [key: string]: unknown
}

type PreparedSubtitleRecognitionSource = {
  originalInput: string
  submittedUrl: string
  sourceKind: 'remote_media' | 'local_media'
}

class SubtitleRecognitionServer {
  public mcpServer: McpServer
  private get store() {
    return getVectcutStore()
  }
  private readonly workspacePath?: string
  private accessToken: PendingToken | null = null
  private refreshPromise: Promise<string> | null = null

  constructor(workspacePath?: string, private readonly options: { external?: boolean } = {}) {
    this.workspacePath = workspacePath
    this.mcpServer = new McpServer(
      {
        name: 'subtitle-recognition',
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
      tools: this.options.external ? [
        { ...SUBMIT_SUBTITLE_RECOGNITION_TASK_TOOL, name: 'submit', description: 'Submit ASR or STA recognition using a public HTTP(S) media URL without downloading or waiting. Returns backend task_id; poll task_status.', inputSchema: { ...SUBMIT_SUBTITLE_RECOGNITION_TASK_TOOL.inputSchema, properties: { ...SUBMIT_SUBTITLE_RECOGNITION_TASK_TOOL.inputSchema.properties, url: { type: 'string', description: 'Required publicly accessible HTTP(S) media URL. No local processing or duration check; backend validates media.' } } }, },
        { name: 'task_status', description: 'Query one backend recognition task once, retaining full results and billing.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } }
      ] : [SUBMIT_SUBTITLE_RECOGNITION_TASK_TOOL]
    }))

    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const toolName = request.params.name
      const args = request.params.arguments ?? {}

      try {
        if (this.options.external) {
          if (toolName === 'submit') {
            validateExternalMedia(args)
            return await this.submitSubtitleRecognitionTask(args)
          }
          if (toolName === 'task_status') {
            const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
            if (!taskId) throw new Error("'task_id' is required")
            const result = await this.querySubtitleRecognitionTaskStatus(taskId)
            const failed = this.isTaskFailed(result) || result.success === false
            return this.formatJsonResult({ ...result, provider: 'vectcut', action: 'task_status', task_id: taskId,
              billing: result.result?.billing ?? result.billing, success: failed ? false : result.success }, failed)
          }
          throw new Error(`Unknown external tool: ${toolName}`)
        }
        switch (toolName) {
          case 'submit_subtitle_recognition_task':
            return await this.submitSubtitleRecognitionTask(args as Record<string, unknown>, extra as ToolExecutionExtra)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`Tool error: ${toolName}`, { error: message })
        if (this.options.external) return this.formatJsonResult({ action: toolName, success: false, status: 'unknown', error: message }, true)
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

  private async requestWithAuth(
    path: string,
    init: {
      method: 'GET' | 'POST'
      body?: Record<string, unknown>
      query?: URLSearchParams
    }
  ): Promise<Response> {
    const token = await this.ensureValidAccessToken()
    const url = new URL(`${API_HOST}${path}`)
    if (init.query) {
      url.search = init.query.toString()
    }

    const doFetch = async (accessToken: string): Promise<Response> =>
      net.fetch(url.toString(), {
        method: init.method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        ...(this.options.external ? { signal: AbortSignal.timeout(30_000) } : {})
      })

    let response = await doFetch(token)
    if (response.status === 401) {
      const refreshedToken = await this.ensureValidAccessToken(true)
      response = await doFetch(refreshedToken)
    }

    return response
  }

  private formatJsonResult(payload: Record<string, unknown>, isError = false) {
    return {
      ...(isError ? { isError: true } : {}),
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(payload, null, 2)
        }
      ]
    }
  }

  private formatTranscriptResult(payload: Record<string, unknown>, transcript: unknown, isError = false) {
    if (transcript) {
      const text = JSON.stringify({ ...payload, transcript })
      // 按 harness 判定内联的同一口径量体积：包成 content 之后的大小。
      const wrapped = Buffer.byteLength(JSON.stringify({ content: [{ type: 'text', text }] }), 'utf8')
      if (wrapped <= INLINE_RESULT_LIMIT_BYTES) {
        return { ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text }] }
      }
    }
    return this.formatJsonResult(payload, isError)
  }

  private summarizeTaskStatusResult(result: SubtitleRecognitionTaskStatusResponse) {
    const content = typeof result.result?.content === 'string' ? result.result.content : ''
    const segments = Array.isArray(result.result?.segments) ? result.result.segments : []

    return {
      has_result: Boolean(result.result),
      content_chars: content.length,
      segment_count: segments.length,
      result_mode: result.result?.mode,
      effect_mode: result.result?.effect_mode,
      error: result.result?.error || ''
    }
  }

  private resolveEffectMode(value: unknown): SubtitleRecognitionEffectMode {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
    if (!normalized) {
      return 'basic'
    }
    if (!SUBTITLE_RECOGNITION_EFFECT_MODES.includes(normalized as SubtitleRecognitionEffectMode)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'effectMode' must be one of: ${SUBTITLE_RECOGNITION_EFFECT_MODES.join(', ')}`
      )
    }
    return normalized as SubtitleRecognitionEffectMode
  }

  private normalizeSource(value: unknown): string {
    const raw = typeof value === 'string' ? value.trim() : ''
    if (!raw) {
      throw new McpError(ErrorCode.InvalidParams, "'url' is required for submit_subtitle_recognition_task")
    }
    if (raw.startsWith('file://')) {
      return fileURLToPath(raw)
    }
    return raw
  }

  private async uploadLocalFile(filePath: string) {
    return ossUploadService.uploadLocalFile(filePath, {
      bucket: FILE_UPLOAD_BUCKET,
      region: FILE_UPLOAD_REGION,
      folder: FILE_UPLOAD_FOLDER_TEMPLATE,
      objectKeyPrefix: FILE_UPLOAD_OBJECT_KEY_PREFIX,
      signExpiresSeconds: FILE_UPLOAD_SIGN_EXPIRES_SECONDS
    })
  }

  private async prepareSource(input: unknown): Promise<PreparedSubtitleRecognitionSource> {
    const normalizedSource = this.normalizeSource(input)
    if (isHttpLikeUrl(normalizedSource)) {
      const tempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'vectcut-subtitle-source-'))
      try {
        const response = await net.fetch(normalizedSource)
        if (!response.ok) {
          throw new Error(`Failed to download subtitle source (HTTP ${response.status})`)
        }
        if (!response.body) throw new Error('Subtitle source download returned no body')
        const localPath = path.join(tempDir, 'source')
        await pipeline(Readable.fromWeb(response.body as any), createWriteStream(localPath))
        const prepared = await this.prepareSource(localPath)
        return {
          ...prepared,
          originalInput: normalizedSource,
          sourceKind: 'remote_media'
        }
      } finally {
        await fsPromises.rm(tempDir, { recursive: true, force: true })
      }
    }

    if (!path.isAbsolute(normalizedSource)) {
      throw new McpError(ErrorCode.InvalidParams, "'url' must be a remote URL, file URL, or absolute local path")
    }

    const stats = await fsPromises.stat(normalizedSource)
    if (!stats.isFile()) {
      throw new McpError(ErrorCode.InvalidParams, "'url' must point to a local file")
    }

    const preparedAudio = await prepareSubtitleAudio(normalizedSource)
    try {
      const uploaded = await this.uploadLocalFile(preparedAudio.audioPath)
      return {
        originalInput: typeof input === 'string' ? input.trim() : normalizedSource,
        submittedUrl: uploaded.signedPublicUrl,
        sourceKind: 'local_media'
      }
    } finally {
      await preparedAudio.cleanup()
    }
  }

  private async buildSubmitPayload(args: Record<string, unknown>) {
    if (this.options.external) validateExternalMedia(args)
    const url = typeof args.url === 'string' ? args.url.trim() : ''
    if (!url) {
      throw new McpError(ErrorCode.InvalidParams, "'url' is required for submit_subtitle_recognition_task")
    }

    const effectMode = this.resolveEffectMode(args.effectMode)
    if (args.language !== undefined && typeof args.language !== 'string') {
      throw new McpError(ErrorCode.InvalidParams, "'language' must be a string")
    }
    const language = typeof args.language === 'string' ? args.language.trim() : ''
    if (language && !SUBTITLE_RECOGNITION_LANGUAGES.some((supported) => supported === language)) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `'language' must be one of: ${SUBTITLE_RECOGNITION_LANGUAGES.join(', ')}; omit or leave empty for automatic recognition`
      )
    }
    const maxSentenceLength = args.maxSentenceLength === undefined ? 12 : args.maxSentenceLength
    if (
      effectMode === 'nlp' &&
      (typeof maxSentenceLength !== 'number' ||
        !Number.isInteger(maxSentenceLength) ||
        maxSentenceLength < 3 ||
        maxSentenceLength > 80)
    ) {
      throw new McpError(ErrorCode.InvalidParams, "'maxSentenceLength' must be an integer between 3 and 80 in nlp mode")
    }

    const preparedSource: PreparedSubtitleRecognitionSource = this.options.external
      ? { originalInput: url, submittedUrl: url, sourceKind: 'remote_media' }
      : await this.prepareSource(url)

    const payload: Record<string, unknown> = {
      url: preparedSource.submittedUrl,
      effect_mode: effectMode
    }

    if (language) {
      payload.language = language
    }

    if (effectMode === 'nlp') {
      payload.max_sentence_length = maxSentenceLength
    }

    if (typeof args.content === 'string' && args.content.trim()) {
      payload.content = args.content.trim()
    }

    return {
      payload,
      sourceSummary: [
        {
          original_input: preparedSource.originalInput,
          submitted_url: preparedSource.submittedUrl,
          source_kind: preparedSource.sourceKind
        }
      ]
    }
  }

  private async sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  private async reportProgress(extra: ToolExecutionExtra | undefined, progress: number, message: string) {
    if (!extra?._meta?.progressToken) {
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

  private normalizeTaskStatus(value: unknown): string {
    return String(value || '').trim().toLowerCase()
  }

  private isTaskCompleted(result: SubtitleRecognitionTaskStatusResponse): boolean {
    const status = this.normalizeTaskStatus(result.status)
    if (status === 'success' || status === 'completed' || status === 'done') {
      return true
    }
    return false
  }

  private isTaskFailed(result: SubtitleRecognitionTaskStatusResponse): boolean {
    const status = this.normalizeTaskStatus(result.status)
    return status === 'failed' || status === 'error' || status === 'cancelled'
  }

  private mapProgress(result: SubtitleRecognitionTaskStatusResponse, attempt: number): number {
    if (typeof result.progress === 'number' && Number.isFinite(result.progress)) {
      const numericProgress = result.progress <= 1 ? result.progress * 100 : result.progress
      return Math.max(15, Math.min(95, Math.round(numericProgress)))
    }
    return Math.min(92, 15 + attempt * 4)
  }

  private async querySubtitleRecognitionTaskStatus(taskId: string) {
    const response = await this.requestWithAuth(SUBTITLE_RECOGNITION_STATUS_ENDPOINT, {
      method: 'GET',
      query: new URLSearchParams({ task_id: taskId })
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      if (this.options.external) {
        try {
          const failure = JSON.parse(body)
          if (failure && typeof failure === 'object') {
            return { ...failure, success: false }
          }
        } catch { /* Non-JSON HTTP error falls through to the normal error. */ }
      }
      throw new Error(`Subtitle recognition status query failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as SubtitleRecognitionTaskStatusResponse

    logger.info('Subtitle recognition task status queried', {
      taskId,
      status: result.status,
      success: result.success
    })

    return result
  }

  private async waitForSubtitleRecognitionTaskResult(taskId: string, extra?: ToolExecutionExtra) {
    const deadline = Date.now() + SUBTITLE_RECOGNITION_POLL_TIMEOUT_MS
    let attempt = 0

    while (Date.now() < deadline) {
      extra?.signal?.throwIfAborted()
      attempt += 1
      const result = await this.querySubtitleRecognitionTaskStatus(taskId)
      extra?.signal?.throwIfAborted()
      const status = this.normalizeTaskStatus(result.status)

      logger.info('Subtitle recognition task poll', {
        taskId,
        attempt,
        status,
        success: result.success,
        progress: result.progress,
        message: result.message || ''
      })

      if (this.isTaskCompleted(result)) {
        await this.reportProgress(extra, 100, result.message || '字幕识别完成')
        return result
      }

      if (this.isTaskFailed(result)) {
        // Failed tasks may already have been billed; retain the backend result for accounting.
        return result
      }

      await this.reportProgress(extra, this.mapProgress(result, attempt), result.message || '正在识别字幕')
      await this.sleep(SUBTITLE_RECOGNITION_POLL_INTERVAL_MS)
    }

    throw new Error(
      `Subtitle recognition task timed out after ${Math.round(SUBTITLE_RECOGNITION_POLL_TIMEOUT_MS / 60000)} minutes while waiting for completion`
    )
  }

  public async executeDirectRequest(args: Record<string, unknown>, extra?: ToolExecutionExtra) {
    try {
      return await this.submitSubtitleRecognitionTask(args, extra, true)
    } catch (error) {
      return this.formatJsonResult({ error: error instanceof Error ? error.message : String(error) }, true)
    }
  }

  private async submitSubtitleRecognitionTask(args: Record<string, unknown>, extra?: ToolExecutionExtra, includeResult = false) {
    extra?.signal?.throwIfAborted()
    await this.reportProgress(extra, 5, '正在提交字幕识别任务')
    const { payload, sourceSummary } = await this.buildSubmitPayload(args)
    extra?.signal?.throwIfAborted()
    const response = await this.requestWithAuth(SUBTITLE_RECOGNITION_SUBMIT_ENDPOINT, {
      method: 'POST',
      body: payload
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      if (this.options.external) {
        try {
          const failure = JSON.parse(body)
          if (failure && typeof failure === 'object') {
            return this.formatJsonResult({ ...failure, action: 'submit', success: false, status: 'failed' }, true)
          }
        } catch { /* Non-JSON HTTP error falls through to the normal error. */ }
      }
      throw new Error(`Subtitle recognition submit failed (${response.status}): ${body || 'unknown error'}`)
    }

    const result = (await response.json()) as SubtitleRecognitionSubmitResponse

    logger.info('Subtitle recognition task submitted', {
      effectMode: payload.effect_mode,
      language: payload.language,
      taskId: result.task_id
    })

    const taskId = typeof result.task_id === 'string' ? result.task_id.trim() : ''
    if (this.options.external && (result.success === false || !taskId)) {
      return this.formatJsonResult({ ...result, action: 'submit', success: false, status: 'failed' }, true)
    }
    if (!taskId) {
      throw new Error(`Subtitle recognition submission returned no task ID: ${JSON.stringify(result)}`)
    }

    if (this.options.external) {
      const failed = result.success === false
      return this.formatJsonResult({ ...result, provider: 'vectcut', action: 'submit', task_id: taskId,
        task_mode: typeof payload.content === 'string' ? 'sta' : 'asr', effect_mode: payload.effect_mode,
        status: result.status || 'submitted', polling_hint: 'Call task_status with task_id.' }, failed)
    }

    await this.reportProgress(extra, 12, '字幕识别任务已提交，正在处理中')
    const finalResult = await this.waitForSubtitleRecognitionTaskResult(taskId, extra)
    const isError = this.isTaskFailed(finalResult)
    const billing = finalResult.result?.billing ?? finalResult.billing

    const summaryPayload = {
      ...(billing ? { billing } : {}),
      provider: 'vectcut',
      action: 'submit_and_wait',
      mode: 'subtitle_recognition',
      estimated_wait_time: SUBTITLE_RECOGNITION_TASK_WAIT_TIME,
      task_mode: typeof payload.content === 'string' ? 'sta' : 'asr',
      url: payload.url,
      effect_mode: payload.effect_mode,
      ...(payload.language ? { language: payload.language } : {}),
      source_summary: sourceSummary,
      error_code: finalResult.result?.error_code ?? finalResult.error_code
        ?? finalResult.result?.code ?? finalResult.code,
      error: finalResult.error || finalResult.result?.error || (isError ? finalResult.message || 'Subtitle recognition task failed' : ''),
      message: finalResult.message || '',
      progress: finalResult.progress,
      success: isError ? false : finalResult.success,
      status: finalResult.status,
      content: typeof finalResult.result?.content === 'string' ? cleanCaptionText(finalResult.result.content) : '',
      recognition_mode: finalResult.mode,
      recognition_url: finalResult.url,
      task_id: undefined
    }

    const transcript = finalResult.result ? buildTranscriptAnalysis(finalResult.result) : undefined
    const transcriptSummary = transcript
      ? {
          duration_ms: transcript.duration_ms,
          word_count: transcript.word_count,
          untimed_words: transcript.untimed_words,
          gap_count: transcript.gaps.length,
          filler_candidate_count: transcript.filler_candidates.length,
          punctuation_aligned: transcript.punctuation_aligned
        }
      : undefined

    if (finalResult.result) {
      const artifactPayload = {
        ...summaryPayload,
        ...(transcript ? { transcript } : {}),
        result: finalResult.result
      }

      const artifact = await persistWorkspaceJsonArtifact({
        toolName: 'subtitle-recognition',
        taskId: `sre_${taskId}`,
        payload: artifactPayload,
        workspaceRoot: this.workspacePath,
        relativeDirSegments: []
      })

      if (artifact) {
        return this.formatTranscriptResult({
          ...summaryPayload,
          ...(includeResult ? { result: finalResult.result } : {}),
          artifact: {
            storage: 'workspace_file',
            file_path: artifact.filePath,
            relative_path: artifact.relativePath
          },
          ...(transcriptSummary ? { transcript_summary: transcriptSummary } : {}),
          ...(transcript ? { transcript_paths: TRANSCRIPT_ARTIFACT_PATHS } : {}),
          result_summary: this.summarizeTaskStatusResult(finalResult)
        }, transcript, isError)
      }
    }

    return this.formatTranscriptResult({
      ...summaryPayload,
      ...(includeResult ? { result: finalResult.result } : {}),
      ...(transcriptSummary ? { transcript_summary: transcriptSummary } : {}),
      result_summary: this.summarizeTaskStatusResult(finalResult)
    }, transcript, isError)
  }
}

export default SubtitleRecognitionServer
