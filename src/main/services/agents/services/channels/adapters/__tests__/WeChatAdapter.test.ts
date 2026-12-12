import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), silly: vi.fn() })
  }
}))

vi.mock('@main/utils', () => ({ getDataPath: () => '/mock/Channels' }))

const fsMocks = vi.hoisted(() => ({ readFile: vi.fn() }))
vi.mock('node:fs/promises', () => ({
  default: { readFile: fsMocks.readFile },
  readFile: fsMocks.readFile
}))

vi.mock('../../ChannelManager', () => ({
  registerAdapterFactory: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => '/mock/userData'
  }
}))

vi.mock('../../../../../WindowService', () => ({
  windowService: {
    getMainWindow: () => null
  }
}))

let messageHandler: ((msg: any) => void | Promise<void>) | null = null

const mockBot = {
  hasCredentials: vi.fn().mockResolvedValue(true),
  login: vi.fn().mockResolvedValue({ userId: 'test-user' }),
  onMessage: vi.fn().mockImplementation((handler: any) => {
    messageHandler = handler
    return mockBot
  }),
  run: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  send: vi.fn().mockResolvedValue(undefined),
  reply: vi.fn().mockResolvedValue(undefined),
  sendTyping: vi.fn().mockResolvedValue(undefined),
  stopTyping: vi.fn().mockResolvedValue(undefined),
  downloadImage: vi.fn().mockResolvedValue(null),
  downloadFile: vi.fn().mockResolvedValue(null),
  downloadVideo: vi.fn().mockResolvedValue(null),
  sendImage: vi.fn().mockResolvedValue(undefined),
  sendVideo: vi.fn().mockResolvedValue(undefined),
  sendFile: vi.fn().mockResolvedValue(undefined)
}

vi.mock('../wechat/WeChatProtocol', () => ({
  WeixinBot: vi.fn().mockImplementation(function () { return mockBot })
}))

// Import the module to trigger self-registration side effect
import '../wechat/WeChatAdapter'

import { registerAdapterFactory } from '../../ChannelManager'
import { clearWeChatLoginState, getWeChatLoginState } from '../../wechatLoginState'

function getFactory() {
  const call = vi.mocked(registerAdapterFactory).mock.calls.find((c) => c[0] === 'wechat')
  if (!call) throw new Error('registerAdapterFactory was not called for wechat')
  return call[1] as (channel: any, agentId: string) => any
}

describe('WeChatAdapter', () => {
  beforeEach(() => {
    clearWeChatLoginState('ch-1')
    messageHandler = null
    mockBot.hasCredentials.mockClear().mockResolvedValue(true)
    mockBot.login.mockClear().mockResolvedValue({ userId: 'test-user' })
    mockBot.onMessage.mockClear().mockImplementation((handler: any) => {
      messageHandler = handler
      return mockBot
    })
    mockBot.run.mockClear().mockResolvedValue(undefined)
    mockBot.stop.mockClear()
    mockBot.send.mockClear().mockResolvedValue(undefined)
    mockBot.reply.mockClear().mockResolvedValue(undefined)
    mockBot.sendTyping.mockClear().mockResolvedValue(undefined)
    mockBot.stopTyping.mockClear().mockResolvedValue(undefined)
    mockBot.downloadImage.mockClear().mockResolvedValue(null)
    mockBot.downloadFile.mockClear().mockResolvedValue(null)
    mockBot.downloadVideo.mockClear().mockResolvedValue(null)
    mockBot.sendImage.mockClear().mockResolvedValue(undefined)
    mockBot.sendVideo.mockClear().mockResolvedValue(undefined)
    mockBot.sendFile.mockClear().mockResolvedValue(undefined)
    fsMocks.readFile.mockReset().mockResolvedValue(Buffer.from('media-bytes'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function createAdapter(overrides: Record<string, unknown> = {}) {
    const factory = getFactory()
    return factory(
      {
        id: (overrides.channelId as string) ?? 'ch-1',
        type: 'wechat',
        enabled: true,
        config: {
          token_path: (overrides.token_path as string) ?? '',
          allowed_chat_ids: (overrides.allowed_chat_ids as string[]) ?? []
        }
      },
      (overrides.agentId as string) ?? 'agent-1'
    )
  }

  it('connect() logs in, registers message handler, and starts polling', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    expect(mockBot.login).toHaveBeenCalledTimes(1)
    expect(mockBot.onMessage).toHaveBeenCalledTimes(1)
    expect(mockBot.run).toHaveBeenCalledTimes(1)
    expect(getWeChatLoginState('ch-1')).toEqual({ status: 'confirmed', url: '', userId: 'test-user' })
  })

  it('caches QR login state even without a main window', async () => {
    const adapter = createAdapter()
    const { WeixinBot } = await import('../wechat/WeChatProtocol')
    mockBot.hasCredentials.mockResolvedValue(false)
    let finishLogin: (value: any) => void = () => undefined
    mockBot.login.mockImplementationOnce(async () => {
      const options = vi.mocked(WeixinBot).mock.calls.at(-1)?.[0] as any
      options.onQrUrl('https://wechat.test/qr')
      return new Promise(resolve => { finishLogin = resolve })
    })
    await adapter.connect()
    expect(getWeChatLoginState('ch-1')).toEqual({ status: 'pending', url: 'https://wechat.test/qr', userId: undefined })
    finishLogin({ userId: 'scan-user' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(getWeChatLoginState('ch-1')?.status).toBe('confirmed')
    await adapter.disconnect()
    expect(getWeChatLoginState('ch-1')?.status).toBe('disconnected')
  })

  it('emits failure status when credential readiness or cached login fails', async () => {
    for (const phase of ['readiness', 'login']) {
      const adapter = createAdapter()
      const status = vi.fn()
      adapter.on('statusChange', status)
      if (phase === 'readiness') mockBot.hasCredentials.mockRejectedValueOnce(new Error('credential read failed'))
      else mockBot.login.mockRejectedValueOnce(new Error('cached login failed'))
      await expect(adapter.connect()).rejects.toThrow('failed')
      expect(status).toHaveBeenLastCalledWith(expect.objectContaining({ connected: false, error: expect.stringContaining('failed') }))
    }
  })

  it('publishes expired QR state for the inline retry overlay', async () => {
    const adapter = createAdapter()
    const { WeixinBot } = await import('../wechat/WeChatProtocol')
    mockBot.hasCredentials.mockResolvedValue(false)
    mockBot.login.mockImplementationOnce(async () => {
      const options = vi.mocked(WeixinBot).mock.calls.at(-1)?.[0] as any
      options.onQrUrl('expired-qr')
      options.onQrExpired('expired-qr')
      throw new Error('QR code expired')
    })
    await adapter.connect()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(getWeChatLoginState('ch-1')).toMatchObject({ status: 'expired', url: 'expired-qr' })
    expect(adapter.connected).toBe(false)
    await adapter.disconnect()
  })

  it('disconnect() stops the bot', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.disconnect()

    expect(mockBot.stop).toHaveBeenCalledTimes(1)
  })

  it('sendMessage() sends text via bot.send()', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendMessage('user-123', 'Hello')

    expect(mockBot.send).toHaveBeenCalledWith('user-123', 'Hello')
  })

  it('sendMessage() chunks long messages', async () => {
    vi.useFakeTimers()
    const adapter = createAdapter()
    await adapter.connect()

    const longText = 'A'.repeat(3000)
    const sendPromise = adapter.sendMessage('user-123', longText)

    await vi.runAllTimersAsync()
    await sendPromise

    expect(mockBot.send).toHaveBeenCalledTimes(2)
    expect(mockBot.send.mock.calls[0][1]).toHaveLength(2000)
    expect(mockBot.send.mock.calls[1][1]).toHaveLength(1000)
  })

  it('sendTypingIndicator() calls bot.sendTyping()', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendTypingIndicator('user-123')

    expect(mockBot.sendTyping).toHaveBeenCalledWith('user-123')
  })

  it('sendMedia() routes videos to bot.sendVideo()', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendMedia('user-123', '/tmp/out/成片.mp4')

    expect(fsMocks.readFile).toHaveBeenCalledWith('/tmp/out/成片.mp4')
    expect(mockBot.sendVideo).toHaveBeenCalledWith('user-123', Buffer.from('media-bytes'))
    expect(mockBot.sendImage).not.toHaveBeenCalled()
    expect(mockBot.sendFile).not.toHaveBeenCalled()
  })

  it('sendMedia() routes images to bot.sendImage()', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendMedia('user-123', '/tmp/out/封面.PNG')

    expect(mockBot.sendImage).toHaveBeenCalledWith('user-123', Buffer.from('media-bytes'))
    expect(mockBot.sendVideo).not.toHaveBeenCalled()
  })

  it('sendMedia() routes other files to bot.sendFile() with the basename', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendMedia('user-123', '/tmp/out/报告.pdf')

    expect(mockBot.sendFile).toHaveBeenCalledWith('user-123', Buffer.from('media-bytes'), '报告.pdf')
    expect(mockBot.sendImage).not.toHaveBeenCalled()
    expect(mockBot.sendVideo).not.toHaveBeenCalled()
  })

  it('sendMedia() rejects when the bot is not connected', async () => {
    const adapter = createAdapter()
    await expect(adapter.sendMedia('user-123', '/tmp/out/a.mp4')).rejects.toThrow('Bot is not connected')
  })

  it('message handler emits message events', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)

    await messageHandler!({
      userId: 'user-123',
      text: 'Hello bot',
      _contextToken: 'ctx-1'
    })

    expect(messageSpy).toHaveBeenCalledWith({
      chatId: 'user-123',
      userId: 'user-123',
      userName: 'user-123',
      text: 'Hello bot'
    })
  })

  it('message handler delivers WeChat videos as video/mp4 file attachments', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)

    const videoData = Buffer.from('fake-video-bytes')
    mockBot.downloadVideo.mockResolvedValue({ data: videoData, filename: '' })

    await messageHandler!({
      userId: 'user-123',
      text: '',
      _contextToken: 'ctx-1',
      _videoItems: [{ media: { encrypt_query_param: 'enc' } }]
    })

    expect(mockBot.downloadVideo).toHaveBeenCalledTimes(1)
    expect(messageSpy).toHaveBeenCalledWith(expect.objectContaining({
      chatId: 'user-123',
      files: [expect.objectContaining({
        filename: '微信视频-1.mp4',
        media_type: 'video/mp4',
        data: videoData.toString('base64'),
        size: videoData.length
      })]
    }))
  })

  it('message handler merges video attachments with file attachments', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)

    mockBot.downloadFile.mockResolvedValue({ data: Buffer.from('doc'), filename: 'report.pdf' })
    mockBot.downloadVideo.mockResolvedValue({ data: Buffer.from('vid'), filename: '' })

    await messageHandler!({
      userId: 'user-123',
      text: '看附件',
      _contextToken: 'ctx-1',
      _fileItems: [{ file_name: 'report.pdf', media: { encrypt_query_param: 'enc-f' } }],
      _videoItems: [{ media: { encrypt_query_param: 'enc-v' } }]
    })

    const emitted = messageSpy.mock.calls[0][0]
    expect(emitted.files).toHaveLength(2)
    expect(emitted.files[0]).toMatchObject({ filename: 'report.pdf' })
    expect(emitted.files[1]).toMatchObject({ filename: '微信视频-1.mp4', media_type: 'video/mp4' })
  })

  it('message handler emits command events for /new', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const commandSpy = vi.fn()
    adapter.on('command', commandSpy)

    await messageHandler!({
      userId: 'user-123',
      text: '/new',
      _contextToken: 'ctx-1'
    })

    expect(commandSpy).toHaveBeenCalledWith({
      chatId: 'user-123',
      userId: 'user-123',
      userName: 'user-123',
      command: 'new'
    })
  })

  it('message handler filters unauthorized users when allowed_chat_ids is set', async () => {
    const adapter = createAdapter({ allowed_chat_ids: ['allowed-user'] })
    await adapter.connect()

    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)

    await messageHandler!({
      userId: 'unauthorized-user',
      text: 'Hello',
      _contextToken: 'ctx-1'
    })

    expect(messageSpy).not.toHaveBeenCalled()
  })

  it('message handler allows authorized users when allowed_chat_ids is set', async () => {
    const adapter = createAdapter({ allowed_chat_ids: ['allowed-user'] })
    await adapter.connect()

    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)

    await messageHandler!({
      userId: 'allowed-user',
      text: 'Hello',
      _contextToken: 'ctx-1'
    })

    expect(messageSpy).toHaveBeenCalledTimes(1)
  })

  it('/whoami command replies with user info', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const commandSpy = vi.fn()
    adapter.on('command', commandSpy)

    const msg = {
      userId: 'user-123',
      text: '/whoami',
      _contextToken: 'ctx-1'
    }
    await messageHandler!(msg)

    // /whoami should reply directly, not emit command
    expect(commandSpy).not.toHaveBeenCalled()
    expect(mockBot.reply).toHaveBeenCalledTimes(1)
    expect(mockBot.reply.mock.calls[0][1]).toContain('user-123')
  })
})
