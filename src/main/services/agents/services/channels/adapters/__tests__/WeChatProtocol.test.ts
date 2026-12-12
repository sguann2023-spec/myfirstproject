import { createCipheriv, createDecipheriv } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { WeixinBot } from '../wechat/WeChatProtocol'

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

it('collects video items and drops the [video] placeholder from text', () => {
  const bot = new WeixinBot({})
  const incoming = (bot as any).toIncomingMessage({
    message_type: 1,
    from_user_id: 'user-1',
    context_token: 'ctx',
    create_time_ms: 1,
    item_list: [
      { type: 5, video_item: { media: { encrypt_query_param: 'enc-video' } } },
      { type: 1, text_item: { text: '看看这个视频' } }
    ]
  })
  expect(incoming.type).toBe('video')
  expect(incoming.text).toBe('看看这个视频')
  expect(incoming._videoItems).toHaveLength(1)
})

it('downloadVideo decrypts via the file CDN AES scheme (hex-in-base64 key)', async () => {
  const bot = new WeixinBot({})
  const key = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  const plain = Buffer.from('fake-video-content')
  const cipher = createCipheriv('aes-128-ecb', key, null)
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()])
  mocks.fetch.mockResolvedValueOnce({
    ok: true,
    arrayBuffer: async () => encrypted.buffer.slice(encrypted.byteOffset, encrypted.byteOffset + encrypted.byteLength)
  })
  const result = await bot.downloadVideo({
    media: {
      encrypt_query_param: 'enc-video',
      aes_key: Buffer.from(key.toString('hex'), 'ascii').toString('base64')
    }
  })
  expect(result?.data.equals(plain)).toBe(true)
  expect(mocks.fetch).toHaveBeenLastCalledWith(
    expect.stringContaining('encrypted_query_param=enc-video'),
    { method: 'GET' }
  )
})

// --------------- Outbound media ---------------

/** 20 plaintext bytes → 32 ciphertext bytes, so a wrong `filesize` is visible. */
const PLAINTEXT = Buffer.from('0123456789abcdefghij')

function botWithCredentials(uploadUrlResp: Record<string, unknown> = { upload_param: 'up-param' }) {
  const bot = new WeixinBot({})
  ;(bot as any).credentials = {
    token: 'tok',
    baseUrl: 'https://ilinkai.weixin.qq.com',
    accountId: 'acc',
    userId: 'bot-user'
  }
  ;(bot as any).contextTokens.set('user-1', 'ctx-1')
  mocks.fetch
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify(uploadUrlResp) })
    .mockResolvedValueOnce({ ok: true, headers: { get: (name: string) => (name === 'x-encrypted-param' ? 'dl-param' : null) } })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ message_id: 1 }) })
  return bot
}

function uploadRequest() {
  return JSON.parse(mocks.fetch.mock.calls[0][1].body as string)
}

function sentItem() {
  const call = mocks.fetch.mock.calls[2]
  expect(call[0]).toBe('https://ilinkai.weixin.qq.com/ilink/bot/sendmessage')
  return JSON.parse(call[1].body as string).msg
}

it('sendVideo uploads with media_type=2 and the padded ciphertext size', async () => {
  const bot = botWithCredentials()
  await bot.sendVideo('user-1', PLAINTEXT)

  const upload = uploadRequest()
  expect(upload.media_type).toBe(2)
  expect(upload.rawsize).toBe(20)
  expect(upload.filesize).toBe(32)
  expect(upload.no_need_thumb).toBe(true)
  expect(upload.rawfilemd5).toMatch(/^[0-9a-f]{32}$/)
  expect(upload.aeskey).toMatch(/^[0-9a-f]{32}$/)

  const msg = sentItem()
  expect(msg.context_token).toBe('ctx-1')
  expect(msg.item_list).toHaveLength(1)
  const item = msg.item_list[0]
  expect(item.type).toBe(5)
  expect(item.video_item.video_size).toBe(32)
  expect(item.video_item.media.encrypt_query_param).toBe('dl-param')
  expect(item.video_item.media.encrypt_type).toBe(1)
  // Outbound aes_key is base64 of the ASCII hex string, matching the official plugin.
  expect(item.video_item.media.aes_key).toBe(Buffer.from(upload.aeskey).toString('base64'))
})

it('sendVideo POSTs ciphertext that decrypts with the announced aeskey', async () => {
  const bot = botWithCredentials()
  await bot.sendVideo('user-1', PLAINTEXT)

  const [uploadUrl, uploadInit] = mocks.fetch.mock.calls[1]
  expect(uploadUrl).toContain('/upload?encrypted_query_param=up-param&filekey=')
  expect(uploadInit.method).toBe('POST')
  expect(uploadInit.headers['Content-Type']).toBe('application/octet-stream')

  const key = Buffer.from(uploadRequest().aeskey, 'hex')
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  const decrypted = Buffer.concat([decipher.update(Buffer.from(uploadInit.body)), decipher.final()])
  expect(decrypted.equals(PLAINTEXT)).toBe(true)
})

it('sendImage uploads with media_type=1 and reports mid_size', async () => {
  const bot = botWithCredentials()
  await bot.sendImage('user-1', PLAINTEXT)

  expect(uploadRequest().media_type).toBe(1)
  const item = sentItem().item_list[0]
  expect(item.type).toBe(2)
  expect(item.image_item.mid_size).toBe(32)
  expect(item.image_item.media.encrypt_query_param).toBe('dl-param')
})

it('sendFile uploads with media_type=3 and reports the plaintext length as len', async () => {
  const bot = botWithCredentials()
  await bot.sendFile('user-1', PLAINTEXT, '报告.pdf')

  expect(uploadRequest().media_type).toBe(3)
  const item = sentItem().item_list[0]
  expect(item.type).toBe(4)
  expect(item.file_item.file_name).toBe('报告.pdf')
  expect(item.file_item.len).toBe('20')
  expect(item.file_item.media.encrypt_query_param).toBe('dl-param')
})

it('prefers upload_full_url over the constructed CDN upload URL', async () => {
  const bot = botWithCredentials({ upload_full_url: ' https://cdn.test/full ', upload_param: 'ignored' })
  await bot.sendImage('user-1', PLAINTEXT)

  expect(mocks.fetch.mock.calls[1][0]).toBe('https://cdn.test/full')
})

it('fails when getuploadurl returns neither upload_full_url nor upload_param', async () => {
  const bot = botWithCredentials({})
  await expect(bot.sendVideo('user-1', PLAINTEXT)).rejects.toThrow('Failed to upload media to WeChat CDN')
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
})
