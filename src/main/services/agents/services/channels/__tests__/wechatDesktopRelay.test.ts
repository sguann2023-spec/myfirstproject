import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn() }) } }))

import { createWechatDesktopRelay } from '../wechatDesktopRelay'

function setup(configuration: any = { wechat_channel: { channelId: 'wechat-1', chatId: 'chat-1' } }) {
  let cancelled = false
  const adapter = {
    channelId: 'wechat-1', agentId: 'agent-1', channelType: 'wechat', connected: true,
    sendMessage: vi.fn().mockResolvedValue(undefined)
  }
  const channel = { id: 'wechat-1', agentId: 'agent-1', type: 'wechat', isActive: true }
  const getChannel = vi.fn().mockResolvedValue(channel)
  const getAdapter = vi.fn().mockReturnValue(adapter)
  const onError = vi.fn()
  const load = vi.fn().mockResolvedValue({ getChannel, getAdapter })
  const relay = createWechatDesktopRelay({ id: 'session-1', agent_id: 'agent-1', configuration } as any,
    () => cancelled, load, onError)
  return { relay, adapter, channel, getChannel, getAdapter, onError, load, cancel: () => { cancelled = true } }
}

afterEach(() => vi.useRealTimers())

describe('WeChat desktop text relay', () => {
  it('does nothing for ordinary sessions, regardless of channel rows', () => {
    const { relay, load } = setup({})
    expect(relay).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
  })

  it('uses the explicit chat binding, appends PI deltas and sends each message once', async () => {
    const { relay, adapter, getChannel } = setup()
    relay!.sendUser('hello https://example.com/file.mp4')
    relay!.sendUser('duplicate')
    relay!.collect({ type: 'text-delta', text: 'echo', providerMetadata: { raw: { type: 'user' } } })
    relay!.collect({ type: 'reasoning-delta', text: 'private thoughts' })
    relay!.collect({ type: 'tool-result', output: 'private output' })
    relay!.collect({ type: 'text-delta', text: 'part' })
    relay!.collect({ type: 'text-delta', text: ' one' })
    relay!.collect({ type: 'text-end' })
    relay!.collect({ type: 'text-delta', textDelta: 'part ' })
    relay!.collect({ type: 'text-delta', textDelta: 'two' })
    expect(await relay!.finish()).toBeUndefined()
    await relay!.finish()
    expect(getChannel).toHaveBeenCalledWith('wechat-1')
    expect(adapter.sendMessage.mock.calls).toEqual([
      ['chat-1', 'hello https://example.com/file.mp4'], ['chat-1', 'part one\n\npart two']
    ])
  })

  it.each([
    null, {}, { channelId: '', chatId: 'chat-1' }, { channelId: 'wechat-1', chatId: 42 }
  ])('makes malformed bindings visible without guessing a chat: %j', async binding => {
    const { relay, adapter } = setup({ wechat_channel: binding })
    relay!.sendUser('hello')
    expect(await relay!.finish()).toContain('Agent 不会因此重新执行')
    expect(adapter.sendMessage).not.toHaveBeenCalled()
  })

  it.each(['channel-agent', 'channel-type', 'channel-id', 'inactive', 'adapter-agent', 'adapter-type', 'adapter-id', 'disconnected', 'missing-channel', 'missing-adapter'])
    ('rejects invalid destination %s without sending', async mismatch => {
      const { relay, adapter, channel, getChannel, getAdapter } = setup()
      if (mismatch === 'channel-agent') channel.agentId = 'other'
      if (mismatch === 'channel-type') channel.type = 'telegram'
      if (mismatch === 'channel-id') channel.id = 'other'
      if (mismatch === 'inactive') channel.isActive = false
      if (mismatch === 'adapter-agent') adapter.agentId = 'other'
      if (mismatch === 'adapter-type') adapter.channelType = 'telegram'
      if (mismatch === 'adapter-id') adapter.channelId = 'other'
      if (mismatch === 'disconnected') adapter.connected = false
      if (mismatch === 'missing-channel') getChannel.mockResolvedValue(null)
      if (mismatch === 'missing-adapter') getAdapter.mockReturnValue(undefined)
      relay!.sendUser('hello')
      expect(await relay!.finish()).toContain('微信文本回传失败')
      expect(adapter.sendMessage).not.toHaveBeenCalled()
    })

  it('sanitizes both texts before splitting, preserving links as text only', async () => {
    const { relay, adapter } = setup()
    const secret = 'sk-ant-' + 'a'.repeat(30)
    relay!.sendUser(`key ${secret} https://example.com`)
    relay!.collect({ type: 'text-delta', text: 'x'.repeat(4080) + ` ${secret} file:///tmp/result.mp4` })
    await relay!.finish()
    expect(adapter.sendMessage).toHaveBeenCalledTimes(3)
    const allText = adapter.sendMessage.mock.calls.map(call => call[1]).join('')
    expect(allText).not.toContain(secret)
    expect(allText).toContain('[REDACTED]')
    expect(allText).toContain('file:///tmp/result.mp4')
    expect(adapter.sendMessage.mock.calls.every(call => call.length === 2 && call[1].length <= 4096)).toBe(true)
  })

  it('reports user delivery failure but still sends final assistant, without retry or raw error leakage', async () => {
    const { relay, adapter } = setup()
    adapter.sendMessage.mockRejectedValueOnce(new Error('token=secret-credentials'))
    relay!.sendUser('hello')
    relay!.collect({ type: 'text-delta', text: 'final' })
    const error = await relay!.finish()
    expect(error).toContain('微信文本回传失败')
    expect(error).not.toContain('secret-credentials')
    expect(adapter.sendMessage.mock.calls).toEqual([['chat-1', 'hello'], ['chat-1', 'final']])
  })

  it('does not retry successful chunks after a partial final delivery failure', async () => {
    const { relay, adapter } = setup()
    adapter.sendMessage.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('failed'))
    relay!.collect({ type: 'text-delta', text: 'x'.repeat(9000) })
    expect(await relay!.finish()).toContain('微信文本回传失败')
    await relay!.finish()
    expect(adapter.sendMessage).toHaveBeenCalledTimes(2)
  })

  it('bounds stuck delivery and never retries it', async () => {
    vi.useFakeTimers()
    const { relay, adapter } = setup()
    adapter.sendMessage.mockReturnValue(new Promise(() => {}))
    relay!.sendUser('hello')
    const finished = relay!.finish()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await finished).toContain('微信文本回传失败')
    expect(adapter.sendMessage).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['cancelled', 'error'])('does not send partial assistant on %s', async outcome => {
    const { relay, adapter, cancel } = setup()
    relay!.collect({ type: 'text-delta', text: 'partial' })
    if (outcome === 'cancelled') cancel()
    else relay!.collect({ type: 'error', error: 'stream failed' })
    await relay!.finish()
    expect(adapter.sendMessage).not.toHaveBeenCalled()
  })

  it('rechecks destination ownership before sending the assistant', async () => {
    const { relay, adapter, channel } = setup()
    relay!.sendUser('hello')
    await vi.waitFor(() => expect(adapter.sendMessage).toHaveBeenCalledTimes(1))
    channel.agentId = 'other'
    relay!.collect({ type: 'text-delta', text: 'final' })
    expect(await relay!.finish()).toContain('微信文本回传失败')
    expect(adapter.sendMessage).toHaveBeenCalledTimes(1)
  })

  it('preserves repeated deltas and sanitizes secrets split across PI chunks', async () => {
    const { relay, adapter } = setup()
    for (const text of ['ha', 'ha', ' sk-', 'ant-', 'abcdefghijklmnopqrstuvwxyz']) {
      relay!.collect({ type: 'text-delta', text })
    }
    relay!.collect({ type: 'text-end', providerMetadata: { text: { value: 'ignored snapshot' } } })
    relay!.collect({ type: 'text-delta', text: 'last' })
    relay!.collect({ type: 'text-delta', text: ' block' })
    await relay!.finish()
    expect(adapter.sendMessage.mock.calls).toEqual([['chat-1', 'haha [REDACTED]\n\nlast block']])
  })
})
