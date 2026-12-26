import { createCipheriv, createDecipheriv, createHash } from 'node:crypto'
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

function botForUpload() {
  const bot = new WeixinBot()
  bot['credentials'] = { token: 'token', baseUrl: 'https://wechat.test', accountId: 'bot', userId: 'owner' }
  bot['contextTokens'].set('recipient', 'ctx')
  return bot
}

it.each([
  { mediaType: 1, send: (bot: WeixinBot, data: Buffer) => bot.sendImage('recipient', data), itemType: 2, field: 'image_item', metadata: { mid_size: 32 } },
  { mediaType: 2, send: (bot: WeixinBot, data: Buffer) => bot.sendVideo('recipient', data), itemType: 5, field: 'video_item', metadata: { video_size: 32 } },
  { mediaType: 3, send: (bot: WeixinBot, data: Buffer) => bot.sendFile('recipient', data, '配音.mp3'), itemType: 4, field: 'file_item', metadata: { file_name: '配音.mp3', len: '16' } }
])('uploads media type $mediaType and submits the matching attachment', async ({ mediaType, send, itemType, field, metadata }) => {
  const data = Buffer.alloc(16, 0x2a)
  mocks.fetch
    .mockResolvedValueOnce(Response.json({ upload_param: 'up+param' }))
    .mockResolvedValueOnce(new Response(null, { headers: { 'x-encrypted-param': 'download-param' } }))
    .mockResolvedValueOnce(Response.json({ ret: 0 }))

  await send(botForUpload(), data)

  expect(mocks.fetch).toHaveBeenCalledTimes(3)
  const [[requestUrl, requestInit], [uploadUrl, uploadInit], [messageUrl, messageInit]] = mocks.fetch.mock.calls
  expect(requestUrl).toMatch(/\/ilink\/bot\/getuploadurl$/)
  const request = JSON.parse(requestInit.body)
  expect(request).toMatchObject({
    media_type: mediaType,
    to_user_id: 'recipient',
    rawsize: data.length,
    filesize: 32,
    rawfilemd5: createHash('md5').update(data).digest('hex'),
    no_need_thumb: true
  })
  const url = new URL(uploadUrl)
  expect(url.searchParams.get('encrypted_query_param')).toBe('up+param')
  expect(url.searchParams.get('filekey')).toBe(request.filekey)
  expect(uploadInit.method).toBe('POST')
  expect(uploadInit.body).toHaveLength(request.filesize)
  const decipher = createDecipheriv('aes-128-ecb', Buffer.from(request.aeskey, 'hex'), null)
  expect(Buffer.concat([decipher.update(uploadInit.body), decipher.final()])).toEqual(data)
  expect(messageUrl).toMatch(/\/ilink\/bot\/sendmessage$/)
  expect(JSON.parse(messageInit.body).msg).toMatchObject({
    to_user_id: 'recipient',
    context_token: 'ctx',
    item_list: [{ type: itemType, [field]: { ...metadata, media: {
      encrypt_query_param: 'download-param',
      aes_key: Buffer.from(request.aeskey).toString('base64'),
      encrypt_type: 1
    } } }]
  })
})

it('accepts a full CDN upload URL without an upload parameter', async () => {
  mocks.fetch
    .mockResolvedValueOnce(Response.json({ upload_full_url: ' https://cdn.test/signed-upload ' }))
    .mockResolvedValueOnce(new Response(null, { headers: { 'x-encrypted-param': 'download-param' } }))
    .mockResolvedValueOnce(Response.json({ ret: 0 }))
  await botForUpload().sendVideo('recipient', Buffer.from('video'))
  expect(mocks.fetch.mock.calls[1][0]).toBe('https://cdn.test/signed-upload')
})

it('does not submit an attachment if the upload URL is missing', async () => {
  mocks.fetch.mockResolvedValueOnce(Response.json({}))
  await expect(botForUpload().sendVideo('recipient', Buffer.from('video'))).rejects.toThrow('did not provide an attachment upload URL')
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
})

it.each([
  { status: 413, error: 'WeChat attachment upload failed (HTTP 413)' },
  { status: 200, error: 'WeChat attachment upload returned no download metadata' }
])('does not submit an attachment after an unsuccessful CDN upload (HTTP $status)', async ({ status, error }) => {
  mocks.fetch.mockResolvedValueOnce(Response.json({ upload_param: 'up-param' }))
    .mockResolvedValueOnce(new Response(null, { status }))
  await expect(botForUpload().sendVideo('recipient', Buffer.from('video'))).rejects.toThrow(error)
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it('surfaces a WeChat sendmessage rejection after the upload succeeds', async () => {
  mocks.fetch
    .mockResolvedValueOnce(Response.json({ upload_param: 'up-param' }))
    .mockResolvedValueOnce(new Response(null, { headers: { 'x-encrypted-param': 'download-param' } }))
    .mockResolvedValueOnce(Response.json({ ret: -1, errmsg: 'context expired' }))
  await expect(botForUpload().sendVideo('recipient', Buffer.from('video'))).rejects.toThrow('context expired')
  expect(mocks.fetch).toHaveBeenCalledTimes(3)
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
