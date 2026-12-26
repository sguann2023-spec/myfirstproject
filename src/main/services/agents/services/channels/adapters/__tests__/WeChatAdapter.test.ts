import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), silly: vi.fn() })
  }
}))

vi.mock('@main/utils', () => ({ getDataPath: () => '/mock/Channels' }))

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
  downloadFile: vi.fn(),
  downloadImage: vi.fn(),
  send: vi.fn().mockResolvedValue(undefined),
  sendImage: vi.fn(),
  sendVideo: vi.fn(),
  sendFile: vi.fn(),
  reply: vi.fn().mockResolvedValue(undefined),
  sendTyping: vi.fn().mockResolvedValue(undefined),
  stopTyping: vi.fn().mockResolvedValue(undefined)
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
    mockBot.sendImage.mockReset()
    mockBot.sendVideo.mockReset()
    mockBot.sendFile.mockReset()
    mockBot.reply.mockClear().mockResolvedValue(undefined)
    mockBot.sendTyping.mockClear().mockResolvedValue(undefined)
    mockBot.stopTyping.mockClear().mockResolvedValue(undefined)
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

  it('sendMedia() routes native images and videos and preserves file attachment names', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    const dir = await mkdtemp(path.join(tmpdir(), 'wechat-send-media-'))
    const data = Buffer.from('attachment')
    try {
      for (const name of ['封面.PNG', '成片.MP4', '报告.pdf', '素材.zip', '配音.mp3', '录音.wav']) {
        const file = path.join(dir, name)
        await writeFile(file, data)
        await adapter.sendMedia('user-123', file)
      }
      expect(mockBot.sendImage).toHaveBeenCalledExactlyOnceWith('user-123', data)
      expect(mockBot.sendVideo).toHaveBeenCalledExactlyOnceWith('user-123', data)
      expect(mockBot.sendFile.mock.calls).toEqual(
        ['报告.pdf', '素材.zip', '配音.mp3', '录音.wav'].map(name => ['user-123', data, name])
      )
    } finally {
      await adapter.disconnect()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('sendMedia() rejects disconnected sessions without attempting to read or send the file', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.disconnect()
    await expect(adapter.sendMedia('user-123', 'missing.mp4')).rejects.toThrow('WeChat is not connected')
    expect(mockBot.sendVideo).not.toHaveBeenCalled()
  })

  it('sendTypingIndicator() calls bot.sendTyping()', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    await adapter.sendTypingIndicator('user-123')

    expect(mockBot.sendTyping).toHaveBeenCalledWith('user-123')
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

  it('keeps images and passes video and audio files as deferred writes', async () => {
    const adapter = createAdapter()
    await adapter.connect()
    const messageSpy = vi.fn()
    adapter.on('message', messageSpy)
    mockBot.downloadImage.mockResolvedValueOnce('data:image/png;base64,YQ==')
    const video = { file_name: '微信视频-1.mp4' }
    const audio = { file_name: '录音.m4a' }

    await messageHandler!({ userId: 'user-123', text: '', _imageItems: [{}], _fileItems: [video, audio] })

    const event = messageSpy.mock.calls[0][0]
    expect(event.text).toBe('')
    expect(event.images).toEqual([{ media_type: 'image/png', data: 'YQ==' }])
    expect(event.files).toEqual([
      { filename: video.file_name, media_type: 'video/mp4', writeTo: expect.any(Function) },
      { filename: audio.file_name, media_type: 'audio/mp4', writeTo: expect.any(Function) }
    ])
    expect(mockBot.downloadFile).not.toHaveBeenCalled()
    const destination = {}
    await event.files[0].writeTo(destination)
    expect(mockBot.downloadFile).toHaveBeenCalledExactlyOnceWith(video, destination)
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

  it('message handler keeps command arguments', async () => {
    const adapter = createAdapter()
    await adapter.connect()

    const commandSpy = vi.fn()
    adapter.on('command', commandSpy)

    await messageHandler!({
      userId: 'user-123',
      text: '/model 2',
      _contextToken: 'ctx-1'
    })

    expect(commandSpy).toHaveBeenCalledWith({
      chatId: 'user-123',
      userId: 'user-123',
      userName: 'user-123',
      command: 'model',
      args: '2'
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
