import { createCipheriv } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { clearStoredCredentials, WeixinBot } from '../wechat/WeChatProtocol'

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: mocks.fetch } }))
vi.mock('@logger', () => ({ loggerService: {
  withContext: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() })
} }))

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(async (url: string) => ({
    ok: true,
    text: async () => JSON.stringify(url.includes('get_bot_qrcode')
      ? { qrcode: 'qr-token', qrcode_img_content: 'https://wechat.test/qr' }
      : { status: 'expired' })
  }))
})

it('reports expiry and stops replacing QR codes until the interactive client retries', async () => {
  const onQrUrl = vi.fn()
  const onQrExpired = vi.fn()
  const bot = new WeixinBot({ onQrUrl, onQrExpired })
  await expect(bot.login({ force: true })).rejects.toThrow('QR code expired')
  expect(onQrUrl).toHaveBeenCalledExactlyOnceWith('https://wechat.test/qr')
  expect(onQrExpired).toHaveBeenCalledExactlyOnceWith('https://wechat.test/qr')
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it('preserves automatic expiry retries for clients without an interactive expiry callback', async () => {
  const onQrUrl = vi.fn()
  await expect(new WeixinBot({ onQrUrl }).login({ force: true })).rejects.toThrow('3 expired QR codes')
  expect(onQrUrl).toHaveBeenCalledTimes(3)
})

it('routes native video and ordinary files as attachments and keeps voice transcription', async () => {
  const bot = new WeixinBot()
  const video = { media: { encrypt_query_param: 'video' } }
  const audio = { file_name: '录音.m4a', media: { encrypt_query_param: 'audio' } }
  const image = { media: { encrypt_query_param: 'image' } }
  const incoming = bot['toIncomingMessage']({
    message_id: 1, from_user_id: 'user', to_user_id: 'bot', client_id: 'client',
    create_time_ms: 0, message_type: 1, message_state: 2, context_token: 'ctx',
    item_list: [
      { type: 5, video_item: video },
      { type: 4, file_item: audio },
      { type: 2, image_item: image },
      { type: 3, voice_item: { text: '剪辑说明' } }
    ]
  })

  expect(incoming).toMatchObject({
    type: 'video',
    text: '剪辑说明',
    _fileItems: [{ ...video, file_name: '微信视频-1.mp4' }, audio],
    _imageItems: [image]
  })
})

it('writes CDN attachment chunks to disk without buffering the response body', async () => {
  const data = Buffer.alloc(256 * 1024, 0x2a)
  const key = Buffer.alloc(16, 0x01)
  const cipher = createCipheriv('aes-128-ecb', key, null)
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < encrypted.length; offset += 8191) {
        controller.enqueue(encrypted.subarray(offset, offset + 8191))
      }
      controller.close()
    }
  })
  const arrayBuffer = vi.fn().mockRejectedValue(new Error('must stream'))
  mocks.fetch.mockResolvedValueOnce({ ok: true, body, arrayBuffer })
  const dir = await mkdtemp(path.join(tmpdir(), 'wechat-attachment-'))
  const target = path.join(dir, 'video.mp4')
  try {
    const destination = await open(target, 'wx')
    try {
      await new WeixinBot().downloadFile({ media: { encrypt_query_param: 'file', aes_key: key.toString('base64') } }, destination)
    } finally {
      await destination.close()
    }
    expect(await readFile(target)).toEqual(data)
    expect(arrayBuffer).not.toHaveBeenCalled()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('removes stored credentials together with cached context tokens', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wechat-credentials-'))
  const tokenPath = path.join(dir, 'weixin_bot_ch-1.json')
  const contextTokenPath = path.join(dir, 'weixin_bot_ch-1.context-tokens.json')
  await writeFile(tokenPath, JSON.stringify({ token: 't', baseUrl: 'https://wechat.test', accountId: 'a', userId: 'u' }))
  await writeFile(contextTokenPath, JSON.stringify({ user: 'ctx' }))

  await clearStoredCredentials(tokenPath)

  expect(existsSync(tokenPath)).toBe(false)
  expect(existsSync(contextTokenPath)).toBe(false)
  expect(await new WeixinBot({ tokenPath }).hasCredentials()).toBe(false)
})
