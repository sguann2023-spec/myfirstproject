import { createReadStream } from 'node:fs'
import { mkdir, open, rename, stat } from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { net } from 'electron'

import { callScraptTool } from './scrapt-tool'

const logger = loggerService.withContext('MCPServer:WxChannelsDownload')

export const WX_CHANNELS_SERVER = 'wx-channels-download'
export const WX_CHANNELS_DECRYPT_LIMIT = 131_072
const DETAIL_TOOL = 'wechat_channels_v2_fetch_video_detail'
const MAX_KEY = (1n << 64n) - 1n
const MASK_64 = MAX_KEY
const GOLDEN = 0x9e3779b97f4a7c13n

const DOWNLOAD_TOOL: Tool = {
  name: 'wx_channels_download_video',
  description:
    'Download one WeChat Channels (微信视频号) video to a local MP4 file. ' +
    'The media URL returned by scrapt wechat_channels_v2_fetch_video_detail is not directly playable: the first 131072 bytes of the file are XOR-encrypted with an ISAAC64 keystream seeded by the media decodeKey. ' +
    'This tool resolves the video detail, downloads the media and decrypts it, so prefer it over filesystem.download for 视频号 links. ' +
    'Pass url (share link such as https://weixin.qq.com/sph/xxx), or object_id / export_id, or an already resolved media_url plus decode_key. ' +
    'It returns the local file path; use that same path for any later editing step.',
  inputSchema: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: '视频号分享链接（https://weixin.qq.com/sph/xxx）或作品链接。'
      },
      object_id: {
        type: 'string',
        description: '作品 objectId（纯数字）；可搭配 object_nonce_id。'
      },
      object_nonce_id: {
        type: 'string',
        description: '作品 objectNonceId（纯数字），与 object_id 搭配使用。'
      },
      export_id: {
        type: 'string',
        description: '搜索结果里的 exportId（export/ 开头，会过期，需尽快使用）。'
      },
      media_url: {
        type: 'string',
        description: '已解析到的视频号媒体地址；与 decode_key 一起传入时不再查询详情接口。'
      },
      decode_key: {
        type: 'string',
        description: '媒体 decodeKey（十进制 uint64）；与 media_url 搭配使用。'
      },
      spec: {
        type: 'string',
        description: '可选清晰度 fileFormat；留空下载默认画质。'
      },
      filename: {
        type: 'string',
        description: '可选文件名（不含目录），留空用作品标题。'
      },
      output_dir: {
        type: 'string',
        description: '可选输出目录，相对会话工作区；留空直接存到工作区根目录。'
      }
    },
    anyOf: [{ required: ['url'] }, { required: ['object_id'] }, { required: ['export_id'] }, { required: ['media_url', 'decode_key'] }],
    additionalProperties: false
  }
}

const DECRYPT_TOOL: Tool = {
  name: 'wx_channels_decrypt_media',
  description:
    'Decrypt a WeChat Channels (微信视频号) media file that was already downloaded in its encrypted form. ' +
    'Use it when an encrypted 视频号 file exists locally and the matching decodeKey is known; the first 131072 bytes are XOR-decrypted and the rest is copied unchanged.',
  inputSchema: {
    type: 'object',
    properties: {
      input_path: {
        type: 'string',
        description: '已下载的加密文件路径，相对会话工作区或工作区内的绝对路径。'
      },
      decode_key: {
        type: 'string',
        description: '媒体 decodeKey（十进制 uint64）。'
      },
      output_path: {
        type: 'string',
        description: '可选输出路径；留空则在原文件名后加 .decrypted.mp4。'
      }
    },
    required: ['input_path', 'decode_key'],
    additionalProperties: false
  }
}

function mix(state: bigint[]) {
  let [a, b, c, d, e, f, g, h] = state
  a = (a - e) & MASK_64
  f ^= h >> 9n
  h = (h + a) & MASK_64
  b = (b - f) & MASK_64
  g ^= (a << 9n) & MASK_64
  a = (a + b) & MASK_64
  c = (c - g) & MASK_64
  h ^= b >> 23n
  b = (b + c) & MASK_64
  d = (d - h) & MASK_64
  a ^= (c << 15n) & MASK_64
  c = (c + d) & MASK_64
  e = (e - a) & MASK_64
  b ^= d >> 14n
  d = (d + e) & MASK_64
  f = (f - b) & MASK_64
  c ^= (e << 20n) & MASK_64
  e = (e + f) & MASK_64
  g = (g - c) & MASK_64
  d ^= f >> 17n
  f = (f + g) & MASK_64
  h = (h - d) & MASK_64
  e ^= (g << 14n) & MASK_64
  g = (g + h) & MASK_64
  state[0] = a
  state[1] = b
  state[2] = c
  state[3] = d
  state[4] = e
  state[5] = f
  state[6] = g
  state[7] = h
}

class Isaac64 {
  private readonly seed: bigint[] = new Array<bigint>(256).fill(0n)
  private readonly mm: bigint[] = new Array<bigint>(256).fill(0n)
  private aa = 0n
  private bb = 0n
  private cc = 0n
  private randCnt = 255

  constructor(key: bigint) {
    const state = new Array<bigint>(8).fill(GOLDEN)
    this.seed[0] = key & MASK_64
    for (let i = 0; i < 4; i++) mix(state)
    for (let i = 0; i < 256; i += 8) {
      for (let j = 0; j < 8; j++) state[j] = (state[j] + this.seed[i + j]) & MASK_64
      mix(state)
      for (let j = 0; j < 8; j++) this.mm[i + j] = state[j]
    }
    for (let i = 0; i < 256; i += 8) {
      for (let j = 0; j < 8; j++) state[j] = (state[j] + this.mm[i + j]) & MASK_64
      mix(state)
      for (let j = 0; j < 8; j++) this.mm[i + j] = state[j]
    }
    this.refill()
  }

  next(): bigint {
    const result = this.seed[this.randCnt]
    if (this.randCnt === 0) {
      this.refill()
      this.randCnt = 255
    } else {
      this.randCnt -= 1
    }
    return result
  }

  private refill() {
    this.cc = (this.cc + 1n) & MASK_64
    this.bb = (this.bb + this.cc) & MASK_64
    for (let i = 0; i < 256; i++) {
      switch (i % 4) {
        case 0:
          this.aa = (~(this.aa ^ ((this.aa << 21n) & MASK_64))) & MASK_64
          break
        case 1:
          this.aa ^= this.aa >> 5n
          break
        case 2:
          this.aa = (this.aa ^ ((this.aa << 12n) & MASK_64)) & MASK_64
          break
        default:
          this.aa ^= this.aa >> 33n
      }
      this.aa = (this.aa + this.mm[(i + 128) % 256]) & MASK_64
      const x = this.mm[i]
      const y = (this.mm[Number((x >> 3n) & 255n)] + this.aa + this.bb) & MASK_64
      this.mm[i] = y
      this.bb = (this.mm[Number((y >> 11n) & 255n)] + x) & MASK_64
      this.seed[i] = this.bb
    }
  }
}

/** XORs the first `limit` bytes of a stream, in call order, with the ISAAC64 keystream of `key`. */
export function createWxChannelsDecryptor(key: bigint, limit = WX_CHANNELS_DECRYPT_LIMIT) {
  const ctx = new Isaac64(key)
  const block = new Uint8Array(8)
  let blockPos = 8
  let consumed = 0
  return (chunk: Buffer): void => {
    const count = Math.min(chunk.length, limit - consumed)
    for (let i = 0; i < count; i++) {
      if (blockPos >= 8) {
        let value = ctx.next()
        for (let j = 7; j >= 0; j--) {
          block[j] = Number(value & 255n)
          value >>= 8n
        }
        blockPos = 0
      }
      chunk[i] ^= block[blockPos++]
    }
    consumed += count
  }
}

export function parseWxChannelsDecodeKey(value: unknown): bigint {
  const text = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
  if (!/^\d+$/.test(text)) throw new McpError(ErrorCode.InvalidParams, 'decode_key 必须是十进制 uint64 字符串')
  const key = BigInt(text)
  if (key > MAX_KEY) throw new McpError(ErrorCode.InvalidParams, 'decode_key 超出 uint64 范围')
  return key
}

/**
 * 视频号默认画质只保留 encfilekey 与 token，其余参数会让 CDN 返回不可用文件；
 * 指定清晰度时按上游做法追加 X-snsvideoflag。
 */
export function buildWxChannelsMediaUrl(rawUrl: string, spec?: string): string {
  let decoded = rawUrl.trim()
  try {
    decoded = decodeURIComponent(decoded)
  } catch {
    // URL 已经是解码后的形态。
  }
  if (spec) return `${decoded}${decoded.includes('?') ? '&' : '?'}X-snsvideoflag=${encodeURIComponent(spec)}`
  const parsed = new URL(decoded)
  const fileKey = parsed.searchParams.get('encfilekey')
  const token = parsed.searchParams.get('token')
  if (!fileKey || !token) return decoded
  const normalized = new URL(`${parsed.origin}${parsed.pathname}`)
  normalized.searchParams.set('encfilekey', fileKey)
  normalized.searchParams.set('token', token)
  return normalized.toString()
}

type WxChannelsMedia = {
  url: string
  decodeKey: string
  specs: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(node: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = node[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function collectMediaNodes(node: unknown, found: Record<string, unknown>[]) {
  if (Array.isArray(node)) {
    for (const item of node) collectMediaNodes(item, found)
    return
  }
  if (!isRecord(node)) return
  const url = readString(node, ['url', 'media_url', 'playable_url'])
  const decodeKey = readString(node, ['decodeKey', 'decode_key', 'decodekey', 'key'])
  if (url.startsWith('http') && decodeKey) found.push(node)
  for (const value of Object.values(node)) collectMediaNodes(value, found)
}

function findFirstString(node: unknown, keys: string[], depth = 0): string {
  if (depth > 6) return ''
  if (Array.isArray(node)) {
    for (const item of node) {
      const value = findFirstString(item, keys, depth + 1)
      if (value) return value
    }
    return ''
  }
  if (!isRecord(node)) return ''
  const direct = readString(node, keys)
  if (direct) return direct
  for (const value of Object.values(node)) {
    const found = findFirstString(value, keys, depth + 1)
    if (found) return found
  }
  return ''
}

function toMedia(node: Record<string, unknown>): WxChannelsMedia {
  const specs = Array.isArray(node.spec)
    ? node.spec.map((item) => (isRecord(item) ? readString(item, ['fileFormat']) : '')).filter(Boolean)
    : []
  return {
    url: readString(node, ['url', 'media_url', 'playable_url']) + readString(node, ['urlToken', 'url_token']),
    decodeKey: readString(node, ['decodeKey', 'decode_key', 'decodekey', 'key']),
    specs
  }
}

function toSafeFilename(title: string, fallback: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return cleaned || fallback
}

export default class WxChannelsDownloadServer {
  public readonly mcpServer: McpServer

  constructor(
    private workspacePath: string,
    private accessiblePaths: string[] = []
  ) {
    this.mcpServer = new McpServer(
      { name: WX_CHANNELS_SERVER, version: '1.0.0' },
      { capabilities: { tools: {} } }
    )
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [DOWNLOAD_TOOL, DECRYPT_TOOL]
    }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const args = (request.params.arguments ?? {}) as Record<string, unknown>
      try {
        switch (request.params.name) {
          case DOWNLOAD_TOOL.name:
            return await this.downloadVideo(args, extra.signal)
          case DECRYPT_TOOL.name:
            return await this.decryptMedia(args)
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('WeChat Channels tool failed', { tool: request.params.name, error: message })
        return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true }
      }
    })
  }

  private async downloadVideo(args: Record<string, unknown>, signal: AbortSignal) {
    const directUrl = readString(args, ['media_url'])
    const directKey = readString(args, ['decode_key'])
    const spec = readString(args, ['spec']) || undefined

    let media: WxChannelsMedia
    let title = ''
    let author = ''
    let objectId = readString(args, ['object_id'])
    if (directUrl && directKey) {
      media = { url: directUrl, decodeKey: directKey, specs: [] }
    } else {
      const detail = await this.resolveDetail(args, signal)
      media = detail.media
      title = detail.title
      author = detail.author
      objectId = objectId || detail.objectId
    }

    if (!media.url.startsWith('http')) throw new Error('未解析到视频号媒体地址，请确认链接或 object_id 有效')
    if (spec && media.specs.length > 0 && !media.specs.includes(spec)) {
      throw new Error(`不支持的清晰度 ${spec}，可选：${media.specs.join(' / ') || '无'}`)
    }

    const key = parseWxChannelsDecodeKey(media.decodeKey)
    const outputDir = this.resolveInsideWorkspace(readString(args, ['output_dir']) || '.')
    await mkdir(outputDir, { recursive: true })
    const requested = readString(args, ['filename'])
    const basename = toSafeFilename(requested || title, `wx_channels_${objectId || Date.now()}`)
    const outputPath = path.join(outputDir, basename.toLowerCase().endsWith('.mp4') ? basename : `${basename}.mp4`)

    const bytes = await this.downloadAndDecrypt(buildWxChannelsMediaUrl(media.url, spec), key, outputPath)
    const info = await stat(outputPath)
    const payload = {
      path: outputPath,
      size_bytes: info.size,
      downloaded_bytes: bytes,
      title: title || null,
      author: author || null,
      object_id: objectId || null,
      spec: spec ?? null,
      decrypted: true,
      mp4_header_ok: await this.hasMp4Header(outputPath)
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
  }

  private async resolveDetail(args: Record<string, unknown>, signal: AbortSignal) {
    const request: Record<string, unknown> = { raw: false }
    for (const key of ['url', 'object_id', 'object_nonce_id', 'export_id']) {
      const value = readString(args, [key])
      if (value) request[key === 'url' ? 'share_url' : key] = value
    }
    if (Object.keys(request).length === 1) {
      throw new McpError(ErrorCode.InvalidParams, '需要提供 url、object_id、export_id，或 media_url + decode_key')
    }
    const result = await callScraptTool(DETAIL_TOOL, request, signal)
    const text = result.content[0]?.text ?? ''
    if (result.isError) throw new Error(`视频号详情查询失败：${text.slice(0, 400)}`)

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('视频号详情返回的不是 JSON')
    }
    const root = isRecord(parsed) && isRecord(parsed.data) ? parsed.data : parsed
    const found: Record<string, unknown>[] = []
    collectMediaNodes(root, found)
    if (found.length === 0) throw new Error('视频号详情里没有带 decodeKey 的媒体地址')
    return {
      media: toMedia(found[0]),
      title: findFirstString(root, ['title', 'description', 'desc']),
      author: findFirstString(root, ['nickname', 'author']),
      objectId: findFirstString(root, ['object_id', 'objectId', 'id'])
    }
  }

  private async downloadAndDecrypt(url: string, key: bigint, outputPath: string): Promise<number> {
    const response = await net.fetch(url, { headers: { Accept: '*/*' } })
    if (!response.ok) throw new Error(`下载视频号媒体失败（HTTP ${response.status}）`)
    const body = response.body
    if (!body) throw new Error('视频号媒体响应没有可读内容')

    const tempPath = `${outputPath}.part`
    const handle = await open(tempPath, 'w')
    const decrypt = createWxChannelsDecryptor(key)
    const reader = body.getReader()
    let written = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        decrypt(chunk)
        await handle.write(chunk)
        written += chunk.length
      }
    } finally {
      await handle.close()
    }
    await rename(tempPath, outputPath)
    return written
  }

  private async decryptMedia(args: Record<string, unknown>) {
    const inputPath = this.resolveInsideWorkspace(readString(args, ['input_path']))
    const key = parseWxChannelsDecodeKey(readString(args, ['decode_key']))
    const requested = readString(args, ['output_path'])
    const outputPath = requested
      ? this.resolveInsideWorkspace(requested)
      : path.join(path.dirname(inputPath), `${path.basename(inputPath, path.extname(inputPath))}.decrypted.mp4`)
    await mkdir(path.dirname(outputPath), { recursive: true })

    const input = createReadStream(inputPath)
    const handle = await open(outputPath, 'w')
    const decrypt = createWxChannelsDecryptor(key)
    try {
      for await (const chunk of input) {
        const buffer = chunk as Buffer
        decrypt(buffer)
        await handle.write(buffer)
      }
    } finally {
      await handle.close()
      input.destroy()
    }
    const info = await stat(outputPath)
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ path: outputPath, size_bytes: info.size, mp4_header_ok: await this.hasMp4Header(outputPath) }, null, 2)
        }
      ]
    }
  }

  private async hasMp4Header(filePath: string): Promise<boolean> {
    const handle = await open(filePath, 'r')
    try {
      const header = Buffer.alloc(12)
      const { bytesRead } = await handle.read(header, 0, header.length, 0)
      return bytesRead >= 8 && header.subarray(4, 8).toString('latin1') === 'ftyp'
    } finally {
      await handle.close()
    }
  }

  private resolveInsideWorkspace(target: string): string {
    if (!target) throw new McpError(ErrorCode.InvalidParams, '路径不能为空')
    const roots = [this.workspacePath, ...this.accessiblePaths].map((root) => path.resolve(root))
    const resolved = path.resolve(this.workspacePath, target)
    const inside = roots.some((root) => {
      const relative = path.relative(root, resolved)
      return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
    })
    if (!inside) throw new Error(`路径超出工作区范围：${target}`)
    return resolved
  }
}
