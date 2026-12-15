import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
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
