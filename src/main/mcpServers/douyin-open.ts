import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

const logger = loggerService.withContext('MCPServer:DouyinOpen')

const DEFAULT_TIMEOUT_MS = 60_000
const WRITE_TIMEOUT_MS = 10 * 60_000
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024

type Args = Record<string, unknown>

function resolveCliPath(): string {
  const override = process.env.DOUYIN_OPEN_CLI_PATH?.trim()
  if (override) return override
  const binaryName = process.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli'
  const bundled = path.join(getResourcePath(), 'douyin-open-cli', process.platform, process.arch, binaryName)
  if (existsSync(bundled)) return bundled
  const localBin = path.join(os.homedir(), '.local', 'bin', 'douyin-open-cli')
  if (existsSync(localBin)) return localBin
  return 'douyin-open-cli'
}

function execCli(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(resolveCliPath(), args, { timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stdout, stderr }))
      else resolve({ stdout, stderr })
    })
  })
}

function optionalString(args: Args, key: string): string | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new McpError(ErrorCode.InvalidParams, `${key} must be a string`)
  const trimmed = value.trim()
  return trimmed || undefined
}

function requiredString(args: Args, key: string): string {
  const value = optionalString(args, key)
  if (!value) throw new McpError(ErrorCode.InvalidParams, `${key} is required`)
  return value
}

function optionalInt(args: Args, key: string, min: number, max: number): number | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new McpError(ErrorCode.InvalidParams, `${key} must be an integer from ${min} to ${max}`)
  }
  return value
}

function requiredInt(args: Args, key: string, min: number, max: number): number {
  const value = optionalInt(args, key, min, max)
  if (value === undefined) throw new McpError(ErrorCode.InvalidParams, `${key} is required`)
  return value
}

// Douyin IDs exceed Number.MAX_SAFE_INTEGER; keep them as digit strings end to end.
function requiredIdString(args: Args, key: string): string {
  const value = requiredString(args, key)
  if (!/^[1-9]\d*$/.test(value)) throw new McpError(ErrorCode.InvalidParams, `${key} must be a positive numeric ID string`)
  return value
}

function requiredAbsolutePath(args: Args, key: string): string {
  const value = requiredString(args, key)
  if (!path.isAbsolute(value)) throw new McpError(ErrorCode.InvalidParams, `${key} must be an absolute file path`)
  if (!existsSync(value)) throw new McpError(ErrorCode.InvalidParams, `${key} file does not exist: ${value}`)
  return value
}

function requireConfirm(args: Args, action: string): void {
  if (args.confirm !== true) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${action} is a write operation. Present the exact target, files and final text to the user, get explicit confirmation, then call again with confirm=true.`
    )
  }
}

const COUNT_SCHEMA = { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum items to return (1-30). Defaults to 20.' }
const MS_TIME_SCHEMA = {
  min_time: { type: 'integer', minimum: 0, description: 'Inclusive lower bound, Unix milliseconds. 0/omitted = no lower bound.' },
  max_time: { type: 'integer', minimum: 0, description: 'Exclusive upper bound, Unix milliseconds. 0/omitted = now. Use the returned Cursor as max_time for the next page, keeping min_time unchanged.' }
}

const TOOLS: Tool[] = [
  {
    name: 'auth_status',
    description: 'Check the douyin-open-cli login state, credential expiry and scopes. Read-only; does not start authorization. Call this first when a Douyin tool reports AUTH_REQUIRED.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'auth_login',
    description:
      'Scan-code login for Douyin. action=begin starts (or reuses) a pending login and returns JSON with data.status: "success" means already logged in; "pending" returns data.qr_image_path (a local PNG) and data.expires_at. When pending, embed that exact PNG in the user-visible reply with Markdown image syntax and ask the user to scan it with Douyin; only after the user confirms, call action=complete to check the same pending login. If still pending, wait retry_after_seconds and check again; never request a new code while one is valid. Do not print tokens.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['begin', 'complete'], description: 'begin = issue/reuse QR code; complete = check the pending login once after the user scanned.' } },
      required: ['action'],
      additionalProperties: false
    }
  },
  {
    name: 'list_my_videos',
    description:
      'List the authorized account\'s own published videos with title, publish time and like/comment/share/collect counts. Use for reviewing personal content performance. Paginate serially with the returned Cursor as max_time. Fewer items than count does not mean not logged in.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: 'object', properties: { count: COUNT_SCHEMA, ...MS_TIME_SCHEMA }, additionalProperties: false }
  },
  {
    name: 'get_video_details',
    description: 'Fetch details for up to 20 of the account\'s videos by real video IDs (from list_my_videos or the user). Pass IDs as strings to preserve int64 precision. Check NotExistVideos for missing items.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        video_ids: { type: 'array', items: { type: 'string', pattern: '^[1-9][0-9]*$' }, minItems: 1, maxItems: 20, description: 'Numeric video ID strings.' }
      },
      required: ['video_ids'],
      additionalProperties: false
    }
  },
  {
    name: 'get_video_text',
    description: 'Fetch the high_quality_text (spoken/content text) of one video by ID. Skip this when search results already include high_quality_text for the same video. "item_id not available" means the video is unavailable; do not retry the same ID.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: { video_id: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'Numeric video ID string.' } },
      required: ['video_id'],
      additionalProperties: false
    }
  },
  {
    name: 'search_douyin',
    description:
      'Search Douyin content for topic research. search_type: all (mixed results, keeps each item\'s real type), video (video_list with high_quality_text), image-text (image posts), users (accounts). sort_type: 0=relevance, 1=most likes, 2=newest. publish_time: 0=any, 1=day, 7=week, 180=half year (all/video only). duration filter only for all. Paginate with returned cursor + first-page search_id while has_more. Use small count (e.g. 5-10) and fetch only needed pages.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        search_type: { type: 'string', enum: ['all', 'video', 'image-text', 'users'], description: 'Defaults to video.' },
        keyword: { type: 'string', description: 'Search keyword.' },
        count: { type: 'integer', minimum: 1, description: 'Results per page; actual limit set by the service. Defaults to 5.' },
        cursor: { type: 'integer', minimum: 0, description: 'Cursor from the previous page; 0 for the first page.' },
        search_id: { type: 'string', description: 'search_id from the first page; required for subsequent pages.' },
        sort_type: { type: 'integer', enum: [0, 1, 2], description: '0=relevance, 1=likes, 2=newest. Not supported for users.' },
        publish_time: { type: 'integer', enum: [0, 1, 7, 180], description: 'Publish window; all/video only.' },
        duration: { type: 'string', enum: ['0', '1~5', '5~10000'], description: 'Duration filter, all only: 0=under 1min, 1~5=1-5min, 5~10000=over 5min.' }
      },
      required: ['keyword'],
      additionalProperties: false
    }
  },
  {
    name: 'list_video_comments',
    description: 'List comments on one of the account\'s videos. Keep real comment IDs and reply relations for follow-up. Empty list does not mean unauthorized. Read-only; does not post anything.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        video_id: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'Numeric video ID string.' },
        page_size: { type: 'integer', minimum: 1, maximum: 50, description: 'Items per page (1-50). Defaults to 20.' },
        page_token: { type: 'string', pattern: '^[0-9]+$', description: 'Numeric pagination cursor. Defaults to "0".' }
      },
      required: ['video_id'],
      additionalProperties: false
    }
  },
  {
    name: 'list_comment_replies',
    description: 'List replies under one comment. video_id and comment_id must come from real query results or the user. Read-only.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        video_id: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'Numeric video ID string.' },
        comment_id: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'Numeric parent comment ID string.' },
        page_size: { type: 'integer', minimum: 1, maximum: 50, description: 'Items per page (1-50). Defaults to 20.' },
        page_token: { type: 'string', pattern: '^[0-9]+$', description: 'Numeric pagination cursor. Defaults to "0".' }
      },
      required: ['video_id', 'comment_id'],
      additionalProperties: false
    }
  },
  {
    name: 'get_my_profile',
    description: 'Fetch the authorized account\'s profile (nickname, signature, etc.). Summarize relevant fields; do not paste the whole raw response.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_follower_count',
    description: 'Fetch the authorized account\'s current public follower count. This is the current count, not historical statistics.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_liked_videos',
    description: 'List videos the account liked (likes, not favorites), newest first within [min_time, max_time) in Unix milliseconds. Use for analyzing personal content preferences. Fetch only needed pages.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: 'object', properties: { count: COUNT_SCHEMA, ...MS_TIME_SCHEMA }, additionalProperties: false }
  },
  {
    name: 'list_favorite_videos',
    description: 'List videos the account collected/favorited (not likes). Time bounds are Unix MICROseconds here, unlike the millisecond-based likes/history tools. Fetch only needed pages.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        count: COUNT_SCHEMA,
        min_time: { type: 'integer', minimum: 0, description: 'Inclusive lower bound, Unix microseconds.' },
        max_time: { type: 'integer', minimum: 0, description: 'Upper bound, Unix microseconds. 0/omitted = now.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'list_watch_history',
    description: 'List the account\'s video watch history within [min_time, max_time) in Unix milliseconds. Personal data: summarize only what the task needs. Empty result does not mean not logged in.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: 'object', properties: { count: COUNT_SCHEMA, ...MS_TIME_SCHEMA }, additionalProperties: false }
  },
  {
    name: 'list_search_history',
    description: 'List the account\'s own past search keywords between start_time and end_time, both Unix SECONDS (end must be greater than start). Useful for preference analysis; not a content search.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        start_time: { type: 'integer', minimum: 0, description: 'Start, Unix seconds.' },
        end_time: { type: 'integer', minimum: 0, description: 'End, Unix seconds; must be greater than start_time.' },
        count: { type: 'integer', minimum: 1, description: 'Maximum items. Defaults to 20.' }
      },
      required: ['start_time', 'end_time'],
      additionalProperties: false
    }
  },
  {
    name: 'upload_video',
    description:
      'Upload a local video file to Douyin without publishing. WRITE: first show the user the exact file and target account and get confirmation, then call with confirm=true. Returns an encrypted video_id for publish_video (not a public video ID). Upload success does not mean published. On timeout or unknown outcome, verify before retrying; never blind-retry.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Absolute path of the local video file.' },
        confirm: { type: 'boolean', description: 'Must be true; set only after the user confirmed this exact upload.' }
      },
      required: ['file', 'confirm'],
      additionalProperties: false
    }
  },
  {
    name: 'upload_cover_image',
    description:
      'Upload a local image as a custom video cover. WRITE: confirm the exact image with the user first, then call with confirm=true. Returns image_id for publish_video\'s custom_cover_image_id. Not a normal image URL.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Absolute path of the local image file.' },
        confirm: { type: 'boolean', description: 'Must be true; set only after the user confirmed this exact upload.' }
      },
      required: ['file', 'confirm'],
      additionalProperties: false
    }
  },
  {
    name: 'publish_video',
    description:
      'Publish a video to the authorized Douyin account. WRITE: before calling, present the exact file/video_id, target account, final full title (with hashtags), cover and visibility, and get the user\'s explicit confirmation of that plan; then call with confirm=true. Two modes: (1) file + title only — uploads then publishes in one step; (2) video_id from upload_video + title, optionally cover_tsp (cover frame, seconds), custom_cover_image_id (from upload_cover_image) and private_status (0=public, 1=self only, 2=friends). Advanced options require mode 2. Submission success does not mean the video passed review or is visible; verify via list_my_videos. On failure keep any uploaded video_id; never auto-retry uploads or publishes.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Absolute local video path; mutually exclusive with video_id. Only supported with title alone.' },
        video_id: { type: 'string', description: 'Encrypted media ID returned by upload_video; mutually exclusive with file.' },
        title: { type: 'string', maxLength: 1000, description: 'Final user-confirmed title, may include #hashtags and @mentions. Max 1000 chars.' },
        cover_tsp: { type: 'number', minimum: 0, description: 'Cover frame timestamp in seconds (video_id mode only).' },
        custom_cover_image_id: { type: 'string', description: 'image_id from upload_cover_image (video_id mode only).' },
        private_status: { type: 'integer', enum: [0, 1, 2], description: '0=everyone, 1=self only, 2=friends (video_id mode only).' },
        confirm: { type: 'boolean', description: 'Must be true; set only after the user confirmed the exact publish plan.' }
      },
      required: ['title', 'confirm'],
      additionalProperties: false
    }
  }
]

export const DOUYIN_OPEN_READ_ONLY_TOOLS = TOOLS.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name)

function buildInvocation(name: string, args: Args): { argv: string[]; timeoutMs: number } {
  switch (name) {
    case 'auth_status':
      return { argv: ['auth', 'status'], timeoutMs: DEFAULT_TIMEOUT_MS }
    case 'auth_login': {
      const action = requiredString(args, 'action')
      if (action !== 'begin' && action !== 'complete') throw new McpError(ErrorCode.InvalidParams, 'action must be begin or complete')
      return { argv: ['auth', 'login', `--${action}`], timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'list_my_videos':
    case 'list_liked_videos':
    case 'list_favorite_videos':
    case 'list_watch_history': {
      const argv = name === 'list_my_videos' ? ['video', 'list']
        : name === 'list_liked_videos' ? ['user', 'likes']
        : name === 'list_favorite_videos' ? ['user', 'favorites']
        : ['history', 'video']
      const count = optionalInt(args, 'count', 1, 30)
      const minTime = optionalInt(args, 'min_time', 0, Number.MAX_SAFE_INTEGER)
      const maxTime = optionalInt(args, 'max_time', 0, Number.MAX_SAFE_INTEGER)
      if (count !== undefined) argv.push('--count', String(count))
      if (minTime !== undefined) argv.push('--min-time', String(minTime))
      if (maxTime !== undefined) argv.push('--max-time', String(maxTime))
      return { argv, timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'get_video_details': {
      const ids = args.video_ids
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20) {
        throw new McpError(ErrorCode.InvalidParams, 'video_ids must be an array of 1-20 numeric ID strings')
      }
      for (const id of ids) {
        if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id)) {
          throw new McpError(ErrorCode.InvalidParams, 'video_ids must contain only positive numeric ID strings')
        }
      }
      // Splice raw digit strings so int64 IDs survive JSON serialization.
      return { argv: ['video', 'get', '--data', `{"VideoIds":[${ids.join(',')}]}`], timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'get_video_text':
      return { argv: ['video', 'text', '--video-id', requiredIdString(args, 'video_id')], timeoutMs: DEFAULT_TIMEOUT_MS }
    case 'search_douyin': {
      const searchType = optionalString(args, 'search_type') ?? 'video'
      if (!['all', 'video', 'image-text', 'users'].includes(searchType)) {
        throw new McpError(ErrorCode.InvalidParams, 'search_type must be all, video, image-text or users')
      }
      const argv = ['search', searchType, '--keyword', requiredString(args, 'keyword')]
      const count = optionalInt(args, 'count', 1, 2147483647)
      const cursor = optionalInt(args, 'cursor', 0, Number.MAX_SAFE_INTEGER)
      const searchId = optionalString(args, 'search_id')
      const sortType = optionalInt(args, 'sort_type', 0, 2)
      const publishTime = optionalInt(args, 'publish_time', 0, 180)
      const duration = optionalString(args, 'duration')
      if (count !== undefined) argv.push('--count', String(count))
      if (cursor !== undefined) argv.push('--cursor', String(cursor))
      if (searchId !== undefined) argv.push('--search-id', searchId)
      if (sortType !== undefined) {
        if (searchType === 'users') throw new McpError(ErrorCode.InvalidParams, 'sort_type is not supported for users search')
        argv.push('--sort-type', String(sortType))
      }
      if (publishTime !== undefined) {
        if (searchType !== 'all' && searchType !== 'video') throw new McpError(ErrorCode.InvalidParams, 'publish_time is only supported for all/video search')
        if (![0, 1, 7, 180].includes(publishTime)) throw new McpError(ErrorCode.InvalidParams, 'publish_time must be 0, 1, 7 or 180')
        argv.push('--publish-time', String(publishTime))
      }
      if (duration !== undefined) {
        if (searchType !== 'all') throw new McpError(ErrorCode.InvalidParams, 'duration is only supported for all search')
        if (!['0', '1~5', '5~10000'].includes(duration)) throw new McpError(ErrorCode.InvalidParams, 'duration must be 0, 1~5 or 5~10000')
        argv.push('--duration', duration)
      }
      return { argv, timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'list_video_comments':
    case 'list_comment_replies': {
      const argv = name === 'list_video_comments' ? ['comment', 'list'] : ['comment', 'reply-list']
      argv.push('--video-id', requiredIdString(args, 'video_id'))
      if (name === 'list_comment_replies') argv.push('--comment-id', requiredIdString(args, 'comment_id'))
      const pageSize = optionalInt(args, 'page_size', 1, 50)
      const pageToken = optionalString(args, 'page_token')
      if (pageSize !== undefined) argv.push('--page-size', String(pageSize))
      if (pageToken !== undefined) {
        if (!/^\d+$/.test(pageToken)) throw new McpError(ErrorCode.InvalidParams, 'page_token must be a numeric string')
        argv.push('--page-token', pageToken)
      }
      return { argv, timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'get_my_profile':
      return { argv: ['user', 'profile'], timeoutMs: DEFAULT_TIMEOUT_MS }
    case 'get_follower_count':
      return { argv: ['user', 'follower-count'], timeoutMs: DEFAULT_TIMEOUT_MS }
    case 'list_search_history': {
      const startTime = requiredInt(args, 'start_time', 0, Number.MAX_SAFE_INTEGER)
      const endTime = requiredInt(args, 'end_time', 0, Number.MAX_SAFE_INTEGER)
      if (endTime <= startTime) throw new McpError(ErrorCode.InvalidParams, 'end_time must be greater than start_time (Unix seconds)')
      const argv = ['history', 'search', '--start-time', String(startTime), '--end-time', String(endTime)]
      const count = optionalInt(args, 'count', 1, 2147483647)
      if (count !== undefined) argv.push('--count', String(count))
      return { argv, timeoutMs: DEFAULT_TIMEOUT_MS }
    }
    case 'upload_video': {
      requireConfirm(args, 'upload_video')
      return { argv: ['video', 'upload', '--file', requiredAbsolutePath(args, 'file'), '--yes'], timeoutMs: WRITE_TIMEOUT_MS }
    }
    case 'upload_cover_image': {
      requireConfirm(args, 'upload_cover_image')
      return { argv: ['video', 'upload-image', '--file', requiredAbsolutePath(args, 'file'), '--yes'], timeoutMs: WRITE_TIMEOUT_MS }
    }
    case 'publish_video': {
      requireConfirm(args, 'publish_video')
      const title = requiredString(args, 'title')
      if (title.length > 1000) throw new McpError(ErrorCode.InvalidParams, 'title must be at most 1000 characters')
      const file = optionalString(args, 'file')
      const videoId = optionalString(args, 'video_id')
      if (Boolean(file) === Boolean(videoId)) {
        throw new McpError(ErrorCode.InvalidParams, 'provide exactly one of file or video_id')
      }
      const coverTsp = args.cover_tsp
      if (coverTsp !== undefined && (typeof coverTsp !== 'number' || !Number.isFinite(coverTsp) || coverTsp < 0)) {
        throw new McpError(ErrorCode.InvalidParams, 'cover_tsp must be a non-negative number of seconds')
      }
      const customCover = optionalString(args, 'custom_cover_image_id')
      const privateStatus = optionalInt(args, 'private_status', 0, 2)
      if (file) {
        if (coverTsp !== undefined || customCover !== undefined || privateStatus !== undefined) {
          throw new McpError(ErrorCode.InvalidParams, 'cover_tsp/custom_cover_image_id/private_status require video_id mode; call upload_video first')
        }
        return {
          argv: ['video', 'publish', '--file', requiredAbsolutePath(args, 'file'), '--title', title, '--yes'],
          timeoutMs: WRITE_TIMEOUT_MS
        }
      }
      const payload: Record<string, unknown> = { video_id: videoId, text: title }
      if (coverTsp !== undefined) payload.cover_tsp = coverTsp
      if (customCover !== undefined) payload.custom_cover_image_url = customCover
      if (privateStatus !== undefined) payload.private_status = privateStatus
      return { argv: ['video', 'publish', '--data', JSON.stringify(payload), '--yes'], timeoutMs: WRITE_TIMEOUT_MS }
    }
    default:
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`)
  }
}

// Return CLI stdout verbatim: re-serializing parsed JSON would corrupt int64 IDs.
function cliResult(stdout: string, forceError = false) {
  let businessFailed = false
  try {
    businessFailed = JSON.parse(stdout)?.ok === false
  } catch {
    // Non-JSON output is passed through as-is.
  }
  const isError = forceError || businessFailed
  return { content: [{ type: 'text' as const, text: stdout }], ...(isError ? { isError: true } : {}) }
}

export default class DouyinOpenServer {
  public mcpServer: McpServer

  constructor() {
    this.mcpServer = new McpServer({ name: 'douyin-open', version: '1.0.0' }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name
      try {
        const { argv, timeoutMs } = buildInvocation(toolName, request.params.arguments ?? {})
        const { stdout } = await execCli(argv, timeoutMs)
        return cliResult(stdout)
      } catch (error) {
        const execError = error as { stdout?: string; stderr?: string; code?: string | number; killed?: boolean }
        if (typeof execError.stdout === 'string' && execError.stdout.trim()) {
          return cliResult(execError.stdout, true)
        }
        let message = error instanceof Error ? error.message : String(error)
        if (execError.code === 'ENOENT') {
          message = 'douyin-open-cli executable not found. Reinstall the app or set DOUYIN_OPEN_CLI_PATH to the binary path.'
        } else if (execError.killed) {
          message = `douyin-open-cli ${toolName} timed out. For write operations, verify the actual result before retrying.`
        } else if (execError.stderr?.trim()) {
          message = `${message}\n${execError.stderr.trim()}`
        }
        logger.error(`Tool error: ${toolName}`, { error: message })
        return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true }
      }
    })
  }

  async close(): Promise<void> {
    await this.mcpServer.close()
  }
}