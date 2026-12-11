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
