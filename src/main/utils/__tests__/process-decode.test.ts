import iconv from 'iconv-lite'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => {
  const noop = () => {}
  const logger = { info: noop, warn: noop, error: noop, debug: noop, verbose: noop, silly: noop }
  return { loggerService: { withContext: () => logger } }
})

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => '/mock/userData'),
    isPackaged: false,
    getAppPath: vi.fn(() => process.cwd())
  }
}))

vi.mock('../../constant', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isWin: true
}))

vi.mock('@main/services/ConfigManager', () => ({
  ConfigKeys: {
    GitBashPath: 'gitBashPath'
  },
  configManager: {
    get: vi.fn(),
    set: vi.fn()
  }
}))

import { decodeBufferFromShell } from '../process'

const chineseText =
  '科技基金自动化剪辑口播视频，去除停顿和重复片段。识别结果包含大量中文字幕内容，用于验证编码检测不会把合法的 UTF-8 输出误判为 GBK 编码。'

describe('decodeBufferFromShell (Windows)', () => {
  it('decodes valid UTF-8 Chinese output without corruption', () => {
    const payload = JSON.stringify({ text: chineseText, segments: Array(50).fill(chineseText) })
    const buf = Buffer.from(payload, 'utf8')
    const decoded = decodeBufferFromShell(buf)
    expect(decoded).toBe(payload)
    expect(decoded).not.toContain('\uFFFD')
  })

  it('decodes GBK output via encoding detection fallback', () => {
    const buf = iconv.encode(chineseText, 'gbk')
    const decoded = decodeBufferFromShell(buf)
    expect(decoded).toBe(chineseText)
  })

  it('passes ASCII output through unchanged', () => {
    const buf = Buffer.from('hello world\r\nexit code 0', 'ascii')
    expect(decodeBufferFromShell(buf)).toBe('hello world\r\nexit code 0')
  })

  it('returns lossy UTF-8 for undetectable binary garbage without throwing', () => {
    const buf = Buffer.from([0xff, 0xfe, 0x81, 0x40, 0x00, 0x1b])
    expect(() => decodeBufferFromShell(buf)).not.toThrow()
    expect(typeof decodeBufferFromShell(buf)).toBe('string')
  })

  it('handles empty buffer', () => {
    expect(decodeBufferFromShell(Buffer.alloc(0))).toBe('')
  })
})