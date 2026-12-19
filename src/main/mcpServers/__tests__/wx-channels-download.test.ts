import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchMock, scraptMock } = vi.hoisted(() => ({ fetchMock: vi.fn(), scraptMock: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: fetchMock } }))
vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }) }
}))
vi.mock('../scrapt-tool', () => ({ callScraptTool: scraptMock }))

import {
  buildWxChannelsMediaUrl,
  createWxChannelsDecryptor,
  parseWxChannelsDecodeKey,
  WX_CHANNELS_DECRYPT_LIMIT
} from '../wx-channels-download'
import WxChannelsDownloadServer from '../wx-channels-download'

const KEY = '12345678901234567890'
// Reference keystream produced by an independent port of the upstream Go ISAAC64 implementation.
const REFERENCE_KEYSTREAM: Record<string, string> = {
  '0': '9d39247e33776d412af7398005aaa5c7',
  '1': 'e19ed5d2ca98af2da7a18d07cab39b52',
  [KEY]: '8e1f4d02e4e6dc4f1db39f5849c4c715',
  '18446744073709551615': '7c38fd3a2e7cd8ad64081892c82430f3'
}

function encrypt(plain: Buffer, key: string): Buffer {
  const buffer = Buffer.from(plain)
  createWxChannelsDecryptor(parseWxChannelsDecodeKey(key))(buffer)
  return buffer
}

function plainVideo(size: number): Buffer {
  const buffer = Buffer.alloc(size, 7)
  buffer.write('ftypisom', 4, 'latin1')
  return buffer
}

function streamOf(data: Buffer): Response {
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(data))
      controller.close()
    }
  }))
}

function handler(server: WxChannelsDownloadServer, method: string) {
  return (server.mcpServer.server as any)._requestHandlers.get(method)
}

function call(server: WxChannelsDownloadServer, name: string, args: Record<string, unknown>) {
  return handler(server, 'tools/call')(
    { method: 'tools/call', params: { name, arguments: args } },
    { signal: new AbortController().signal }
  )
}

let workspace: string
let server: WxChannelsDownloadServer

beforeEach(async () => {
  vi.clearAllMocks()
  workspace = await mkdtemp(path.join(os.tmpdir(), 'wx-channels-'))
  server = new WxChannelsDownloadServer(workspace)
})

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

describe('WeChat Channels media decryption', () => {
  it.each(Object.entries(REFERENCE_KEYSTREAM))('reproduces the reference keystream for seed %s', (seed, expected) => {
    const buffer = Buffer.alloc(16)
    createWxChannelsDecryptor(parseWxChannelsDecodeKey(seed))(buffer)
    expect(buffer.toString('hex')).toBe(expected)
  })

  it('only decrypts the encrypted prefix and leaves the rest untouched', () => {
    const plain = plainVideo(WX_CHANNELS_DECRYPT_LIMIT + 64)
    const encrypted = encrypt(plain, KEY)
    const decrypted = Buffer.from(encrypted)
    createWxChannelsDecryptor(parseWxChannelsDecodeKey(KEY))(decrypted)
    expect(decrypted.subarray(0, 32)).toEqual(plain.subarray(0, 32))
    expect(decrypted.subarray(WX_CHANNELS_DECRYPT_LIMIT)).toEqual(encrypted.subarray(WX_CHANNELS_DECRYPT_LIMIT))
  })

  it('keeps decrypting across chunk boundaries', () => {
    const plain = plainVideo(4096)
    const encrypted = encrypt(plain, KEY)
    const decrypt = createWxChannelsDecryptor(parseWxChannelsDecodeKey(KEY))
    const chunks = [encrypted.subarray(0, 1000), encrypted.subarray(1000, 4096)].map((chunk) => {
      const copy = Buffer.from(chunk)
      decrypt(copy)
      return copy
    })
    expect(Buffer.concat(chunks)).toEqual(plain)
  })

  it('rejects keys that are not decimal uint64 values', () => {
    for (const value of ['', '-1', '1.5', 'abc', '18446744073709551616']) {
      expect(() => parseWxChannelsDecodeKey(value)).toThrow()
    }
  })
})

describe('WeChat Channels media URL', () => {
  const raw = 'https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3&token=abc&idx=1&X-snsvideoflag=1'

  it('keeps only encfilekey and token for the default quality', () => {
    expect(buildWxChannelsMediaUrl(raw)).toBe('https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3&token=abc')
  })

  it('appends the requested quality flag', () => {
    expect(buildWxChannelsMediaUrl(raw, '10002')).toContain('X-snsvideoflag=10002')
  })

  it('decodes percent-encoded URLs before normalizing', () => {
    const encoded = 'https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3%26token%3Dabc'
    expect(buildWxChannelsMediaUrl(encoded)).toBe('https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3&token=abc')
  })

  it('leaves URLs without the CDN key parameters unchanged', () => {
    expect(buildWxChannelsMediaUrl('https://example.com/a.mp4')).toBe('https://example.com/a.mp4')
  })
})

describe('WeChat Channels download tool', () => {
  const detail = {
    code: 200,
    data: {
      object_id: '14941130915890399732',
      objectDesc: {
        description: '周末露营攻略/第1集',
        media: [{ url: 'https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3&token=abc&idx=1', urlToken: '', decodeKey: KEY }]
      },
      contact: { nickname: '户外阿明' }
    }
  }

  it('resolves the detail, downloads and writes a playable file', async () => {
    const plain = plainVideo(WX_CHANNELS_DECRYPT_LIMIT + 32)
    scraptMock.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify(detail) }] })
    fetchMock.mockResolvedValue(streamOf(encrypt(plain, KEY)))

    const result = await call(server, 'wx_channels_download_video', { url: 'https://weixin.qq.com/sph/AbCdEf' })
    expect(result.isError).toBeUndefined()
    expect(scraptMock.mock.calls[0][0]).toBe('wechat_channels_v2_fetch_video_detail')
    expect(scraptMock.mock.calls[0][1]).toMatchObject({ share_url: 'https://weixin.qq.com/sph/AbCdEf', raw: false })
    expect(fetchMock.mock.calls[0][0]).toBe('https://finder.video.qq.com/251/20304/stodownload?encfilekey=CjM3&token=abc')

    const payload = JSON.parse(result.content[0].text)
    expect(payload.path).toBe(path.join(workspace, '周末露营攻略_第1集.mp4'))
    expect(payload.mp4_header_ok).toBe(true)
    expect(payload.author).toBe('户外阿明')
    expect(payload.size_bytes).toBe(plain.length)
    expect(await readFile(payload.path)).toEqual(plain)
  })

  it('downloads without a detail lookup when media_url and decode_key are given', async () => {
    const plain = plainVideo(1024)
    fetchMock.mockResolvedValue(streamOf(encrypt(plain, KEY)))
    const result = await call(server, 'wx_channels_download_video', {
      media_url: 'https://example.com/video.mp4',
      decode_key: KEY,
      filename: 'clip'
    })
    expect(scraptMock).not.toHaveBeenCalled()
    const payload = JSON.parse(result.content[0].text)
    expect(payload.path).toBe(path.join(workspace, 'clip.mp4'))
    expect(await readFile(payload.path)).toEqual(plain)
  })

  it('reports detail failures instead of writing a broken file', async () => {
    scraptMock.mockResolvedValue({ content: [{ type: 'text', text: '{"code":400}' }], isError: true })
    const result = await call(server, 'wx_channels_download_video', { object_id: '1' })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('视频号详情查询失败')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('requires a selector and rejects paths outside the workspace', async () => {
    expect((await call(server, 'wx_channels_download_video', {})).isError).toBe(true)
    const outside = await call(server, 'wx_channels_decrypt_media', { input_path: '../escape.mp4', decode_key: KEY })
    expect(outside.isError).toBe(true)
    expect(outside.content[0].text).toContain('超出工作区')
  })

  it('decrypts an already downloaded encrypted file', async () => {
    const plain = plainVideo(2048)
    const input = path.join(workspace, 'encrypted.mp4')
    await writeFile(input, encrypt(plain, KEY))

    const result = await call(server, 'wx_channels_decrypt_media', { input_path: 'encrypted.mp4', decode_key: KEY })
    const payload = JSON.parse(result.content[0].text)
    expect(payload.path).toBe(path.join(workspace, 'encrypted.decrypted.mp4'))
    expect(payload.mp4_header_ok).toBe(true)
    expect(await readFile(payload.path)).toEqual(plain)
  })

  it('rejects unknown tools', async () => {
    const result = await call(server, 'wx_channels_unknown', {})
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Unknown tool')
  })
})
