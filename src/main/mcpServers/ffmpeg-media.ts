import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

import { validatePath } from './filesystem/types'

const logger = loggerService.withContext('MCPServer:FfmpegMedia')
const execFileAsync = promisify(execFile)
const ffprobeStatic = require('ffprobe-static') as { path?: string }
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000
const FFPROBE_TIMEOUT_MS = 15 * 1000
const PROCESS_MAX_BUFFER = 1024 * 1024
const MAX_ERROR_LENGTH = 2048
const MAX_SILENCE_INTERVALS = 1000

const PROBE_MEDIA_TOOL: Tool = {
  name: 'probe_media',
  description: 'Probe media duration, format, codecs, dimensions, frame rate and audio stream properties.',
  inputSchema: {
    type: 'object', properties: { source: { type: 'string', minLength: 1 } },
    required: ['source'], additionalProperties: false
  }
}

const DETECT_SILENCE_TOOL: Tool = {
  name: 'detect_silence',
  description: 'Detect silence in the first audio stream. Returns intervals in seconds, including silence at EOF. Limited to 1000 intervals.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', minLength: 1 },
      noiseDb: { type: 'number', minimum: -100, maximum: 0, description: 'Silence threshold in dB, default -30.' },
      minDuration: { type: 'number', exclusiveMinimum: 0, maximum: 3600, description: 'Minimum silence duration in seconds, default 0.5.' }
    },
    required: ['source'], additionalProperties: false
  }
}

const CAPTURE_FRAMES_TOOL: Tool = {
  name: 'capture_frames_at_timestamps',
  description: 'Capture 1-20 frames sequentially, preserving timestamp order. Each image fits within maxWidth/maxHeight (default 1280x720, maximum 1920x1920). Total time limit: 5 minutes. Earlier files may remain on failure or cancellation.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', minLength: 1 },
      timestamps: { type: 'array', minItems: 1, maxItems: 20, items: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'string' }] } },
      outputDir: { type: 'string', minLength: 1 },
      format: { type: 'string', enum: ['png', 'jpg', 'jpeg'] },
      maxWidth: { type: 'integer', minimum: 1, maximum: 1920 },
      maxHeight: { type: 'integer', minimum: 1, maximum: 1920 }
    },
    required: ['source', 'timestamps'], additionalProperties: false
  }
}

const CREATE_PROXY_TOOL: Tool = {
  name: 'create_video_proxy',
  description: 'Create a bounded local MP4 editing/inspection proxy with bundled FFmpeg, without installing Python or OpenCV. Preserves aspect ratio, does not upscale, uses H.264/AAC, and refuses existing outputs. Relative paths use the workspace. Maximum source segment: 1 hour; total deadline: 5 minutes. Not a full editing/compositing renderer.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', minLength: 1 },
      outputPath: { type: 'string', minLength: 1, description: 'New .mp4 path; defaults next to source.' },
      start: { type: 'number', minimum: 0, description: 'Source start in seconds, default 0.' },
      duration: { type: 'number', exclusiveMinimum: 0, maximum: 3600, description: 'Optional duration; defaults to remaining source, at most 1 hour.' },
      maxWidth: { type: 'integer', minimum: 2, maximum: 1920, description: 'Default 1280.' },
      maxHeight: { type: 'integer', minimum: 2, maximum: 1920, description: 'Default 720.' },
      fps: { type: 'number', minimum: 1, maximum: 60, description: 'Default 24.' },
      crf: { type: 'integer', minimum: 18, maximum: 40, description: 'Default 28.' },
      includeAudio: { type: 'boolean', description: 'Default true; missing audio is allowed.' }
    },
    required: ['source'], additionalProperties: false
  }
}

const EXTRACT_AUDIO_TOOL: Tool = {
  name: 'extract_audio_from_video',
  description:
    'Separate the audio track from a video file or URL with the bundled ffmpeg and output a standalone audio file.',
  inputSchema: {
    type: 'object',
    properties: {
      source: {
        type: 'string',
        description: 'Required local media path, file URL, or remote URL.'
      },
      outputPath: {
        type: 'string',
        description: 'Optional output path. Defaults to a temp mp3 file when omitted.'
      },
      format: {
        type: 'string',
        enum: ['mp3', 'wav', 'aac', 'm4a'],
        description: 'Optional output audio format. Defaults to mp3.'
      }
    },
    required: ['source'],
    additionalProperties: false
  }
}

const CAPTURE_FRAME_TOOL: Tool = {
  name: 'capture_frame_at_timestamp',
  description:
    'Capture a frame image from a video at a specific timestamp with the bundled ffmpeg.',
  inputSchema: {
    type: 'object',
    properties: {
      source: {
        type: 'string',
        description: 'Required local video path, file URL, or remote URL.'
      },
      timestamp: {
        anyOf: [{ type: 'number' }, { type: 'string' }],
        description: 'Required frame timestamp in seconds or hh:mm:ss(.ms).'
      },
      outputPath: {
        type: 'string',
        description: 'Optional output image path. Defaults to a temp png file when omitted.'
      },
      format: {
        type: 'string',
        enum: ['png', 'jpg', 'jpeg'],
        description: 'Optional image format. Defaults to png.'
      }
    },
    required: ['source', 'timestamp'],
    additionalProperties: false
  }
}

const GET_DURATION_TOOL: Tool = {
  name: 'get_media_duration',
  description:
    'Read the duration and basic stream info of an audio or video source with bundled ffprobe.',
  inputSchema: {
    type: 'object',
    properties: {
      source: {
        type: 'string',
        description: 'Required local media path, file URL, or remote URL.'
      }
    },
    required: ['source'],
    additionalProperties: false
  }
}

const TRIM_MEDIA_TOOL: Tool = {
  name: 'trim_media_segment',
  description:
    'Trim a video or audio segment for any time range with the bundled ffmpeg and output a standalone clip.',
  inputSchema: {
    type: 'object',
    properties: {
      source: {
        type: 'string',
        description: 'Required local media path, file URL, or remote URL.'
      },
      start: {
        anyOf: [{ type: 'number' }, { type: 'string' }],
        description: 'Required clip start time in seconds or hh:mm:ss(.ms).'
      },
      end: {
        anyOf: [{ type: 'number' }, { type: 'string' }],
        description: 'Optional clip end time in seconds or hh:mm:ss(.ms).'
      },
      duration: {
        anyOf: [{ type: 'number' }, { type: 'string' }],
        description: 'Optional clip duration in seconds or hh:mm:ss(.ms). Use this instead of end.'
      },
      outputPath: {
        type: 'string',
        description: 'Optional output path. Defaults to mp4 for video sources and mp3 for audio-only sources.'
      }
    },
    required: ['source', 'start'],
    additionalProperties: false
  }
}

type FfprobeStream = {
  index?: number
  codec_name?: string
  codec_type?: string
  duration?: number | string
  height?: number
  width?: number
  avg_frame_rate?: string
  sample_rate?: string
  channels?: number
  channel_layout?: string
}

type FfprobeResult = {
  format?: {
    bit_rate?: string
    duration?: number | string
    format_name?: string
  }
  streams?: FfprobeStream[]
}

type TrimOutputKind = 'audio' | 'video'

const TOOLS = [EXTRACT_AUDIO_TOOL, CAPTURE_FRAME_TOOL, GET_DURATION_TOOL, TRIM_MEDIA_TOOL,
  PROBE_MEDIA_TOOL, DETECT_SILENCE_TOOL, CAPTURE_FRAMES_TOOL, CREATE_PROXY_TOOL]

const asTextResult = (payload: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }]
})

const toErrorMessage = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH - 3)}...` : message
}

const validateArguments = (toolName: string, args: Record<string, unknown>) => {
  const tool = TOOLS.find((tool) => tool.name === toolName)
  if (!tool) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
  const properties = tool.inputSchema.properties || {}
  for (const key of Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(properties, key)) throw new Error(`Unknown argument: ${key}`)
  }
  for (const key of ['outputPath', 'outputDir', 'format']) {
    if (args[key] !== undefined && (typeof args[key] !== 'string' || !args[key].trim() || args[key].includes('\0'))) {
      throw new Error(`\`${key}\` must be a non-empty string without NUL characters`)
    }
  }
}

const isHttpLikeUrl = (value: string) => /^https?:\/\//i.test(value)

const normalizeSource = (value: unknown, cwd: string): string => {
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('`source` must be a string without NUL characters')
  const raw = value.trim()
  if (!raw) {
    throw new Error('`source` is required')
  }
  if (raw.startsWith('file://')) {
    return fileURLToPath(raw)
  }
  if (isHttpLikeUrl(raw)) {
    new URL(raw)
    return raw
  }
  // Resolve local paths so leading '-' cannot be interpreted as a probe option.
  return path.resolve(cwd, raw)
}

const ensureLocalSourceExists = (source: string) => {
  if (!isHttpLikeUrl(source) && (!fs.existsSync(source) || !fs.statSync(source).isFile())) {
    throw new Error(`Source file not found: ${source}`)
  }
}

const ensureNewProxyOutput = async (target: string) => {
  try {
    await fsPromises.lstat(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new Error('Refusing to overwrite an existing proxy output or source')
}

const normalizeTimestamp = (value: unknown, fieldName: string): string => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return `${value}`
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^\d+(?:\.\d+)?$/.test(text) && Number.isFinite(Number(text))) return text
    if (/^\d+:[0-5]\d:[0-5]\d(?:\.\d+)?$/.test(text) && Number.isFinite(timestampSeconds(text))) return text
  }
  throw new Error(`\`${fieldName}\` must be a non-negative number or timestamp string`)
}

const timestampSeconds = (timestamp: string) => timestamp.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0)

const boundedNumber = (value: unknown, fallback: number, min: number, max: number, name: string, integer = false) => {
  const number = value === undefined ? fallback : value
  if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
    throw new Error(`\`${name}\` must be ${integer ? 'an integer' : 'a finite number'} between ${min} and ${max}`)
  }
  return number
}

const parseSilenceIntervals = (stderr: string, duration: number) => {
  const intervals: { start: number; end: number; duration: number }[] = []
  let start: number | null = null
  const events = /silence_(start|end):\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/gi
  const append = (end: number) => {
    if (start === null) return
    const boundedEnd = Math.min(duration, Math.max(start, end))
    if (boundedEnd > start) {
      if (intervals.length >= MAX_SILENCE_INTERVALS) throw new Error('Silence interval limit exceeded (1000)')
      intervals.push({ start, end: boundedEnd, duration: boundedEnd - start })
    }
    start = null
  }
  for (const match of stderr.matchAll(events)) {
    const seconds = Number(match[2])
    if (!Number.isFinite(seconds)) continue
    if (match[1].toLowerCase() === 'start') start = Math.min(duration, Math.max(0, seconds))
    else append(seconds)
  }
  append(duration)
  return intervals
}

const sanitizeFileName = (value: string) => value.replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '') || 'media'

const getSourceBaseName = (source: string) => {
  if (isHttpLikeUrl(source)) {
    try {
      return sanitizeFileName(path.parse(new URL(source).pathname).name || 'media')
    } catch {
      return 'media'
    }
  }
  return sanitizeFileName(path.parse(source).name || 'media')
}

const getExtensionFromOutputPath = (outputPath?: string) => {
  if (!outputPath) return ''
  return path.extname(outputPath).replace(/^\./, '').toLowerCase()
}

const resolveOutputPath = async (options: {
  source: string
  outputPath?: string
  defaultExtension: string
  suffix: string
  cwd: string
}) => {
  const { source, outputPath, defaultExtension, suffix } = options
  let finalPath = ''
  if (outputPath && outputPath.trim()) {
    finalPath = path.resolve(options.cwd, outputPath.trim())
  } else if (!isHttpLikeUrl(source)) {
    finalPath = path.join(path.dirname(source), `${getSourceBaseName(source)}_${suffix}.${defaultExtension}`)
  } else {
    finalPath = path.join(
      await fsPromises.mkdtemp(path.join(os.tmpdir(), 'vectcut-ffmpeg-media-')),
      `${getSourceBaseName(source)}_${suffix}.${defaultExtension}`
    )
  }
  await fsPromises.mkdir(path.dirname(finalPath), { recursive: true })
  return finalPath
}

const parseJsonFromFfprobe = (rawOutput: string): FfprobeResult => {
  const text = String(rawOutput || '').trim()
  const jsonStart = text.indexOf('{')
  if (jsonStart === -1) {
    throw new Error('ffprobe did not return JSON output')
  }
  const probe = JSON.parse(text.slice(jsonStart)) as FfprobeResult
  if (!probe || typeof probe !== 'object' || Array.isArray(probe) ||
      (probe.streams !== undefined && (!Array.isArray(probe.streams) || probe.streams.some((stream) => !stream || typeof stream !== 'object'))) ||
      (probe.format !== undefined && (!probe.format || typeof probe.format !== 'object' || Array.isArray(probe.format)))) {
    throw new Error('ffprobe returned invalid media metadata')
  }
  return probe
}

const toPositiveNumber = (value: unknown) => {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return null
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null
}

const getProbeDurationSeconds = (probe: FfprobeResult) => {
  const formatDuration = toPositiveNumber(probe.format?.duration)
  if (formatDuration !== null) {
    return formatDuration
  }
  const streamDurations = (probe.streams || [])
    .map((stream) => toPositiveNumber(stream.duration))
    .filter((value): value is number => value !== null)
  return streamDurations.length > 0 ? Math.max(...streamDurations) : null
}

const hasVideoStream = (probe: FfprobeResult) => (probe.streams || []).some((stream) => stream.codec_type === 'video')

const hasAudioStream = (probe: FfprobeResult) => (probe.streams || []).some((stream) => stream.codec_type === 'audio')

const inferTrimOutputKind = (probe: FfprobeResult): TrimOutputKind => (hasVideoStream(probe) ? 'video' : 'audio')

const pickAudioCodecArgs = (extension: string) => {
  switch (extension) {
    case 'wav':
      return ['-c:a', 'pcm_s16le']
    case 'aac':
      return ['-c:a', 'aac']
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', '192k']
    case 'mp3':
    default:
      return ['-c:a', 'libmp3lame', '-q:a', '2']
  }
}

const pickTrimOutputExtension = (kind: TrimOutputKind, outputPath?: string) => {
  const fromOutputPath = getExtensionFromOutputPath(outputPath)
  if (fromOutputPath) {
    return fromOutputPath
  }
  return kind === 'video' ? 'mp4' : 'mp3'
}

const buildTrimCodecArgs = (kind: TrimOutputKind, extension: string) => {
  if (kind === 'audio') {
    return ['-vn', ...pickAudioCodecArgs(extension)]
  }
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k']
}

class FfmpegMediaServer {
  public mcpServer: McpServer

  constructor(private cwd: string = process.cwd(), private accessiblePaths: string[] = []) {
    this.mcpServer = new McpServer(
      {
        name: 'ffmpeg-media',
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
      tools: TOOLS
    }))

    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const toolName = request.params.name
      const args = request.params.arguments ?? {}
      const signal = extra.signal

      try {
        signal.throwIfAborted()
        validateArguments(toolName, args)
        switch (toolName) {
          case 'extract_audio_from_video':
            return await this.extractAudioFromVideo(args, signal)
          case 'capture_frame_at_timestamp':
            return await this.captureFrameAtTimestamp(args, signal)
          case 'get_media_duration':
            return await this.getMediaDuration(args, signal)
          case 'trim_media_segment':
            return await this.trimMediaSegment(args, signal)
          case 'probe_media':
            return await this.getMediaProbe(args, signal)
          case 'detect_silence':
            return await this.detectSilence(args, signal)
          case 'capture_frames_at_timestamps':
            return await this.captureFramesAtTimestamps(args, signal)
          case 'create_video_proxy':
            return await this.createVideoProxy(args, signal)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${toolName}`)
        }
      } catch (error) {
        signal.throwIfAborted()
        const message = toErrorMessage(error)
        logger.error(`Tool error: ${toolName.slice(0, 100)}`, { error: message })
        return {
          content: [{ type: 'text' as const, text: `Error: ${message}` }],
          isError: true
        }
      }
    })
  }

  private resolveBundledFfmpegPath() {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    const binaryName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    const candidate = path.join(getResourcePath(), 'ffmpeg', process.platform, arch, binaryName)
    return fs.existsSync(candidate) ? candidate : null
  }

  private resolveFfprobePath() {
    const executableName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    let packaged = ''
    if (process.resourcesPath) {
      if (process.platform === 'darwin') {
        packaged = path.join(process.resourcesPath, '..', 'Frameworks', 'ffprobe', 'darwin', process.arch, executableName)
      } else if (process.platform === 'win32') {
        packaged = path.join(process.resourcesPath, 'ffprobe', 'win32', process.arch, executableName)
      }
    }

    const bundled = String((ffprobeStatic as { path?: string } | undefined)?.path || '').trim()
    const unpacked = bundled.replace(/app\.asar([\\/])/g, 'app.asar.unpacked$1')
    const candidates = [packaged, bundled, unpacked, 'ffprobe'].filter(Boolean)

    for (const candidate of candidates) {
      if (candidate === 'ffprobe' || fs.existsSync(candidate)) {
        return candidate
      }
    }

    return 'ffprobe'
  }

  private async executeFfmpeg(args: string[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    const bundledFfmpegPath = this.resolveBundledFfmpegPath()
    const ffmpegCommand = bundledFfmpegPath || 'ffmpeg'

    try {
      const result = await execFileAsync(ffmpegCommand, args, {
        windowsHide: true,
        timeout: FFMPEG_TIMEOUT_MS,
        maxBuffer: PROCESS_MAX_BUFFER,
        signal,
        killSignal: 'SIGKILL'
      })
      signal?.throwIfAborted()
      return { ffmpegPath: ffmpegCommand, stderr: String(result.stderr || '') }
    } catch (error) {
      signal?.throwIfAborted()
      throw new Error(
        `Failed to run ffmpeg. Checked bundled binary: ${bundledFfmpegPath || 'not found'}, then PATH fallback. ${toErrorMessage(error)}`
      )
    }
  }

  private async runFfmpeg(args: string[], signal?: AbortSignal) {
    return (await this.executeFfmpeg(args, signal)).ffmpegPath
  }

  private async probeMedia(source: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const ffprobePath = this.resolveFfprobePath()

    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        ['-v', 'error', '-show_entries', 'stream=index,codec_name,codec_type,width,height,duration,avg_frame_rate,sample_rate,channels,channel_layout:format=duration,format_name,bit_rate', '-of', 'json', source],
        {
          windowsHide: true,
          timeout: FFPROBE_TIMEOUT_MS,
          maxBuffer: PROCESS_MAX_BUFFER,
          signal,
          killSignal: 'SIGKILL'
        }
      )
      signal?.throwIfAborted()
      return {
        ffprobePath,
        probe: parseJsonFromFfprobe(String(stdout || ''))
      }
    } catch (error) {
      signal?.throwIfAborted()
      throw new Error(`Failed to probe media with ffprobe (${ffprobePath}): ${toErrorMessage(error)}`)
    }
  }

private async getMediaProbe(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    ensureLocalSourceExists(source)
    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    return asTextResult({
      ok: true, tool: 'probe_media', source, durationSeconds: getProbeDurationSeconds(probe),
      hasVideo: hasVideoStream(probe), hasAudio: hasAudioStream(probe),
      format: probe.format || null, streams: probe.streams || [], ffprobePath
    })
  }

private async detectSilence(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    const noiseDb = boundedNumber(args.noiseDb, -30, -100, 0, 'noiseDb')
    const minDuration = boundedNumber(args.minDuration, 0.5, Number.MIN_VALUE, 3600, 'minDuration')
    ensureLocalSourceExists(source)
    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    if (!hasAudioStream(probe)) throw new Error('The source does not contain an audio stream')
    const durationSeconds = getProbeDurationSeconds(probe)
    if (durationSeconds === null) throw new Error('Could not determine media duration for silence detection')
    const { ffmpegPath, stderr } = await this.executeFfmpeg([
      '-nostdin', '-hide_banner', '-nostats', '-i', source, '-map', '0:a:0', '-vn',
      '-af', `silencedetect=noise=${noiseDb}dB:d=${minDuration}`, '-f', 'null', '-'
    ], signal)
    const intervals = parseSilenceIntervals(stderr, durationSeconds)
    return asTextResult({
      ok: true, tool: 'detect_silence', source, noiseDb, minDuration, durationSeconds,
      intervals, totalSilenceSeconds: intervals.reduce((sum, interval) => sum + interval.duration, 0),
      ffmpegPath, ffprobePath
    })
  }

  private async captureFramesAtTimestamps(args: Record<string, unknown>, requestSignal: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    if (!Array.isArray(args.timestamps) || args.timestamps.length < 1 || args.timestamps.length > 20) {
      throw new Error('`timestamps` must contain 1-20 timestamps')
    }
    const timestamps = args.timestamps.map((value) => normalizeTimestamp(value, 'timestamps'))
    const maxWidth = boundedNumber(args.maxWidth, 1280, 1, 1920, 'maxWidth', true)
    const maxHeight = boundedNumber(args.maxHeight, 720, 1, 1920, 'maxHeight', true)
    const format = typeof args.format === 'string' ? args.format : 'png'
    if (!['png', 'jpg', 'jpeg'].includes(format)) throw new Error('`format` must be one of: png, jpg, jpeg')
    ensureLocalSourceExists(source)
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(FFMPEG_TIMEOUT_MS)])
    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    if (!hasVideoStream(probe)) throw new Error('The source does not contain a video stream')
    const duration = getProbeDurationSeconds(probe)
    if (duration !== null && timestamps.some((timestamp) => timestampSeconds(timestamp) >= duration)) {
      throw new Error('Every timestamp must be earlier than the media duration')
    }
    signal.throwIfAborted()
    const outputDir = typeof args.outputDir === 'string'
      ? path.resolve(this.cwd, args.outputDir.trim())
      : await fsPromises.mkdtemp(path.join(os.tmpdir(), 'vectcut-ffmpeg-frames-'))
    await fsPromises.mkdir(outputDir, { recursive: true })
    const frames: Record<string, unknown>[] = []
    for (const [index, timestamp] of timestamps.entries()) {
      signal.throwIfAborted()
      const outputPath = path.join(outputDir, `frame_${String(index + 1).padStart(2, '0')}.${format}`)
      if (outputPath === source) throw new Error('Frame output must not overwrite the source')
      const ffmpegPath = await this.runFfmpeg([
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', timestamp, '-i', source,
        '-map', '0:v:0', '-frames:v', '1', '-threads', '1',
        '-vf', `scale=w='min(iw,${maxWidth})':h='min(ih,${maxHeight})':force_original_aspect_ratio=decrease`, outputPath
      ], signal)
      const stats = await fsPromises.stat(outputPath)
      signal.throwIfAborted()
      if (stats.size === 0) throw new Error('ffmpeg produced an empty frame')
      frames.push({ timestamp: timestampSeconds(timestamp), outputPath, sizeBytes: stats.size, ffmpegPath })
    }
    return asTextResult({ ok: true, tool: 'capture_frames_at_timestamps', source, outputDir, outputFormat: format,
      maxWidth, maxHeight, frames, ffprobePath })
  }

  private async extractAudioFromVideo(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    ensureLocalSourceExists(source)

    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    if (!hasVideoStream(probe)) {
      throw new Error('The source does not contain a video stream')
    }
    if (!hasAudioStream(probe)) {
      throw new Error('The source does not contain an audio stream')
    }

    const format = String(args.format || getExtensionFromOutputPath(typeof args.outputPath === 'string' ? args.outputPath : '') || 'mp3')
      .trim()
      .toLowerCase()
    if (!['mp3', 'wav', 'aac', 'm4a'].includes(format)) {
      throw new Error('`format` must be one of: mp3, wav, aac, m4a')
    }

    const outputPath = await resolveOutputPath({
      source,
      outputPath: typeof args.outputPath === 'string' ? args.outputPath : undefined,
      defaultExtension: format,
      suffix: 'audio', cwd: this.cwd
    })

    const ffmpegPath = await this.runFfmpeg(['-y', '-i', source, '-vn', ...pickAudioCodecArgs(format), outputPath], signal)
    const stats = await fsPromises.stat(outputPath)
    signal?.throwIfAborted()

    return asTextResult({
      ok: true,
      tool: 'extract_audio_from_video',
      source,
      outputPath,
      outputFormat: format,
      sizeBytes: stats.size,
      ffmpegPath,
      ffprobePath
    })
  }

  private async captureFrameAtTimestamp(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    ensureLocalSourceExists(source)

    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    if (!hasVideoStream(probe)) {
      throw new Error('The source does not contain a video stream')
    }

    const timestamp = normalizeTimestamp(args.timestamp, 'timestamp')
    const format = String(args.format || getExtensionFromOutputPath(typeof args.outputPath === 'string' ? args.outputPath : '') || 'png')
      .trim()
      .toLowerCase()
    if (!['png', 'jpg', 'jpeg'].includes(format)) {
      throw new Error('`format` must be one of: png, jpg, jpeg')
    }

    const outputPath = await resolveOutputPath({
      source,
      outputPath: typeof args.outputPath === 'string' ? args.outputPath : undefined,
      defaultExtension: format,
      suffix: `frame_${sanitizeFileName(timestamp)}`, cwd: this.cwd
    })

    const ffmpegPath = await this.runFfmpeg(['-y', '-ss', timestamp, '-i', source, '-frames:v', '1', outputPath], signal)
    const stats = await fsPromises.stat(outputPath)
    signal?.throwIfAborted()

    return asTextResult({
      ok: true,
      tool: 'capture_frame_at_timestamp',
      source,
      timestamp,
      outputPath,
      outputFormat: format,
      sizeBytes: stats.size,
      ffmpegPath,
      ffprobePath
    })
  }

  private async getMediaDuration(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    ensureLocalSourceExists(source)

    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    const durationSeconds = getProbeDurationSeconds(probe)
    if (durationSeconds === null) {
      throw new Error('Could not determine media duration from ffprobe output')
    }

    return asTextResult({
      ok: true,
      tool: 'get_media_duration',
      source,
      durationSeconds,
      durationMilliseconds: Math.round(durationSeconds * 1000),
      hasVideo: hasVideoStream(probe),
      hasAudio: hasAudioStream(probe),
      formatName: probe.format?.format_name || null,
      ffprobePath
    })
  }

  private async trimMediaSegment(args: Record<string, unknown>, signal?: AbortSignal) {
    const source = normalizeSource(args.source, this.cwd)
    ensureLocalSourceExists(source)

    const { ffprobePath, probe } = await this.probeMedia(source, signal)
    if (!hasVideoStream(probe) && !hasAudioStream(probe)) {
      throw new Error('The source does not contain an audio or video stream')
    }

    const start = normalizeTimestamp(args.start, 'start')
    const end = args.end === undefined ? undefined : normalizeTimestamp(args.end, 'end')
    const duration = args.duration === undefined ? undefined : normalizeTimestamp(args.duration, 'duration')
    if (!end && !duration) {
      throw new Error('Either `end` or `duration` is required')
    }
    if (end && duration) {
      throw new Error('Use either `end` or `duration`, not both')
    }
    if ((end && timestampSeconds(end) <= timestampSeconds(start)) || (duration && timestampSeconds(duration) <= 0)) {
      throw new Error('`end` must be later than `start`, and `duration` must be positive')
    }

    const outputKind = inferTrimOutputKind(probe)
    const outputExtension = pickTrimOutputExtension(outputKind, typeof args.outputPath === 'string' ? args.outputPath : undefined)
    const outputPath = await resolveOutputPath({
      source,
      outputPath: typeof args.outputPath === 'string' ? args.outputPath : undefined,
      defaultExtension: outputExtension,
      suffix: 'clip', cwd: this.cwd
    })

    const ffmpegArgs = ['-y', '-i', source, '-ss', start]
    if (end) {
      ffmpegArgs.push('-to', end)
    } else if (duration) {
      ffmpegArgs.push('-t', duration)
    }
    ffmpegArgs.push(...buildTrimCodecArgs(outputKind, outputExtension), outputPath)

    const ffmpegPath = await this.runFfmpeg(ffmpegArgs, signal)
    const stats = await fsPromises.stat(outputPath)
    signal?.throwIfAborted()

    return asTextResult({
      ok: true,
      tool: 'trim_media_segment',
      source,
      start,
      end: end || null,
      duration: duration || null,
      outputPath,
      outputKind,
      outputExtension,
      sizeBytes: stats.size,
      ffmpegPath,
      ffprobePath
    })
  }

  private async createVideoProxy(args: Record<string, unknown>, requestSignal: AbortSignal) {
    const requestedSource = normalizeSource(args.source, this.cwd)
    if (isHttpLikeUrl(requestedSource)) throw new Error('Video proxies require a local source')
    const source = await this.validateLocalProxyPath(requestedSource)
    ensureLocalSourceExists(source)
    const start = boundedNumber(args.start, 0, 0, Number.MAX_SAFE_INTEGER, 'start')
    const maxWidth = boundedNumber(args.maxWidth, 1280, 2, 1920, 'maxWidth', true)
    const maxHeight = boundedNumber(args.maxHeight, 720, 2, 1920, 'maxHeight', true)
    const fps = boundedNumber(args.fps, 24, 1, 60, 'fps')
    const crf = boundedNumber(args.crf, 28, 18, 40, 'crf', true)
    if (args.includeAudio !== undefined && typeof args.includeAudio !== 'boolean') throw new Error('`includeAudio` must be a boolean')
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(FFMPEG_TIMEOUT_MS)])
    const { probe, ffprobePath } = await this.probeMedia(source, signal)
    if (!hasVideoStream(probe)) throw new Error('The source does not contain a video stream')
    const sourceDuration = getProbeDurationSeconds(probe)
    if (sourceDuration === null || sourceDuration <= start) throw new Error('A known media duration later than `start` is required')
    const duration = boundedNumber(args.duration, sourceDuration - start, Number.MIN_VALUE, 3600, 'duration')
    if (start + duration > sourceDuration + 0.001) throw new Error('Proxy segment exceeds the source duration')
    const requestedOutput = args.outputPath === undefined ? `${getSourceBaseName(source)}_proxy.mp4` : args.outputPath as string
    const absoluteOutput = args.outputPath === undefined ? path.join(path.dirname(source), requestedOutput) : path.resolve(this.cwd, requestedOutput)
    if (path.extname(absoluteOutput).toLowerCase() !== '.mp4') throw new Error('Proxy output must be .mp4')
    await ensureNewProxyOutput(absoluteOutput)
    const validatedOutput = await this.validateLocalProxyPath(absoluteOutput)
    const outputPath = await resolveOutputPath({ source, outputPath: validatedOutput,
      defaultExtension: 'mp4', suffix: 'proxy', cwd: this.cwd })
    // Final publication uses an exclusive hard link, including concurrent callers.
    await ensureNewProxyOutput(outputPath)
    const stagingDir = await fsPromises.mkdtemp(path.join(path.dirname(outputPath), '.vectcut-proxy-'))
    const stagingPath = path.join(stagingDir, 'proxy.mp4')
    try {
      const ffmpegArgs = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-ss', String(start), '-i', source,
        '-t', String(duration), '-map', '0:v:0', '-vf',
        `scale=w='min(iw,${maxWidth})':h='min(ih,${maxHeight})':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=${fps}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-threads', '2']
      if (args.includeAudio !== false) ffmpegArgs.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k')
      else ffmpegArgs.push('-an')
      ffmpegArgs.push('-movflags', '+faststart', stagingPath)
      const ffmpegPath = await this.runFfmpeg(ffmpegArgs, signal)
      const stats = await fsPromises.stat(stagingPath)
      if (!stats.size) throw new Error('ffmpeg produced an empty proxy')
      signal.throwIfAborted()
      await fsPromises.link(stagingPath, outputPath)
      if (signal.aborted) {
        await fsPromises.unlink(outputPath)
        signal.throwIfAborted()
      }
      return asTextResult({ ok: true, tool: 'create_video_proxy', source, outputPath, start, duration,
        maxWidth, maxHeight, fps, crf, hasAudio: args.includeAudio !== false && hasAudioStream(probe),
        sizeBytes: stats.size, ffmpegPath, ffprobePath })
    } finally {
      await fsPromises.rm(stagingDir, { recursive: true, force: true })
    }
  }

  private async validateLocalProxyPath(target: string) {
    for (const root of [this.cwd, ...this.accessiblePaths]) {
      try { return await validatePath(target, root) } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('Access denied:')) throw error
      }
    }
    throw new Error('Proxy path must be inside the workspace or explicitly accessible paths')
  }
}

export default FfmpegMediaServer
