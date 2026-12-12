import { EventEmitter } from 'events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { agentService } from '../../AgentService'
import { channelService } from '../../ChannelService'
import { sessionMessageService } from '../../SessionMessageService'
import { sessionService } from '../../SessionService'
import { channelMessageHandler } from '../ChannelMessageHandler'
import { sessionStreamBus } from '../SessionStreamBus'
import { broadcastSessionChanged, broadcastSessionStreamEvent } from '../sessionStreamIpc'

const { loggerError } = vi.hoisted(() => ({ loggerError: vi.fn() }))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), error: loggerError, warn: vi.fn(), debug: vi.fn(), silly: vi.fn() })
  }
}))

vi.mock('@main/utils', () => ({ getDataPath: vi.fn(() => '/tmp/channel-data') }))

vi.mock('../../security', () => ({
  wrapExternalContent: vi.fn((text: string) => text),
  sanitizeChannelOutput: vi.fn((text: string) => ({ text, redacted: false }))
}))

vi.mock('../../AgentService', () => ({
  agentService: {
    getAgent: vi.fn().mockResolvedValue({ configuration: {} })
  }
}))

vi.mock('../../SessionService', () => ({
  sessionService: {
    listSessions: vi.fn().mockResolvedValue({ sessions: [], total: 0 }),
    getSession: vi.fn(),
    updateSession: vi.fn(),
    createSession: vi.fn()
  }
}))

vi.mock('../../SessionMessageService', () => ({
  sessionMessageService: {
    createSessionMessage: vi.fn()
  }
}))

vi.mock('../../ChannelService', () => ({
  channelService: {
    getChannel: vi.fn().mockResolvedValue({ id: 'channel-1', sessionId: null, permissionMode: null }),
    updateChannel: vi.fn().mockResolvedValue(null),
    findBySessionId: vi.fn().mockResolvedValue(null)
  }
}))

vi.mock('../SessionStreamBus', () => ({
  sessionStreamBus: {
    publish: vi.fn(),
    subscribe: vi.fn(),
    cleanup: vi.fn(),
    hasSubscribers: vi.fn().mockReturnValue(false)
  }
}))

vi.mock('../sessionStreamIpc', () => ({
  broadcastSessionChanged: vi.fn(),
  broadcastSessionStreamEvent: vi.fn()
}))

function createMockStream(
  parts: Array<{ type: string; text?: string }>,
  historyPersisted?: Promise<unknown>
) {
  const stream = new ReadableStream({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part)
      }
      controller.close()
    }
  })
  return { stream, completion: Promise.resolve({}), ...(historyPersisted ? { historyPersisted } : {}) }
}

function createMockAdapter(overrides: Record<string, unknown> = {}) {
  const adapter = new EventEmitter() as any
  adapter.agentId = overrides.agentId ?? 'agent-1'
  adapter.channelId = overrides.channelId ?? 'channel-1'
  adapter.channelType = overrides.channelType ?? 'telegram'
  adapter.sendMessage = vi.fn().mockResolvedValue(undefined)
  adapter.sendTypingIndicator = vi.fn().mockResolvedValue(undefined)
  adapter.onTextUpdate = vi.fn().mockResolvedValue(undefined)
  adapter.onStreamComplete = vi.fn().mockResolvedValue(false)
  adapter.onStreamError = vi.fn().mockResolvedValue(undefined)
  return adapter
}

/**
 * Helper: call handleIncoming and advance fake timers so the debounce fires,
 * then await the returned promise to wait for processing to complete.
 */
async function handleIncomingAndFlush(
  adapter: ReturnType<typeof createMockAdapter>,
  message: { chatId: string; userId: string; userName: string; text: string }
) {
  const promise = channelMessageHandler.handleIncoming(adapter, message)
  // Advance past the MESSAGE_BATCH_DELAY_MS debounce (10 000 ms)
  await vi.advanceTimersByTimeAsync(10500)
  return promise
}

describe('ChannelMessageHandler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(sessionService.getSession).mockReset()
    vi.mocked(sessionService.updateSession).mockReset().mockImplementation(async (agentId, id, updates) => ({
      id, agent_id: agentId, ...updates
    }) as any)
    vi.mocked(sessionService.createSession).mockReset()
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', type: 'wechat', agentId: 'agent-1', sessionId: null, permissionMode: null } as any)
    vi.mocked(channelService.updateChannel).mockReset().mockResolvedValue(null)
    vi.mocked(sessionStreamBus.hasSubscribers).mockReturnValue(false)
    // Reset the default mock for listSessions after clearAllMocks
    vi.mocked(sessionService.listSessions).mockResolvedValue({ sessions: [] as any[], total: 0 })
    // Clear session tracker to ensure clean state
    channelMessageHandler.clearSessionTracker('agent-1')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['pending', 'absent'])('publishes complete and returns final text with historyPersisted %s', async (historyState) => {
    const adapter = createMockAdapter()
    const session = { id: 'session-1', agent_id: 'agent-1' }
    let resolveHistoryPersisted!: (result: {}) => void
    const historyPersisted = new Promise<{}>((resolve) => {
      resolveHistoryPersisted = resolve
    })
    const historySettled = vi.fn()
    void historyPersisted.then(historySettled)
    const completionSettled = vi.fn()
    const result = createMockStream([
      { type: 'text-delta', text: 'Hello ' },
      { type: 'text-delta', text: 'world!' },
      { type: 'text-end' },
      { type: 'text-delta', text: 'Done.\n' }
    ], historyState === 'pending' ? historyPersisted : undefined)
    expect('historyPersisted' in result).toBe(historyState === 'pending')
    void result.completion.then(completionSettled)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      result as any
    )

    try {
      const response = await channelMessageHandler['collectStreamResponse'](
        session as any, 'Hi', new AbortController(), adapter, 'chat-1', 'Hi', undefined, true
      )

      expect(completionSettled).toHaveBeenCalledExactlyOnceWith({})
      expect(historySettled).not.toHaveBeenCalled()
      expect(response).toBe('Hello world!\n\nDone.')
      expect(sessionStreamBus.publish).toHaveBeenLastCalledWith('session-1', {
        sessionId: 'session-1', agentId: 'agent-1', requestId: expect.any(String), type: 'complete'
      })
      expect(vi.mocked(sessionStreamBus.publish).mock.calls.filter(([, event]) => event.type === 'complete')).toHaveLength(1)
      expect(broadcastSessionChanged).not.toHaveBeenCalled()
      expect(adapter.onStreamError).not.toHaveBeenCalled()
    } finally {
      resolveHistoryPersisted({})
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(broadcastSessionChanged).not.toHaveBeenCalled()
  })

  it.each([true, false])('does not report historyPersisted failure as a UI model error (renderer watching: %s)', async (rendererIsWatching) => {
    const adapter = createMockAdapter()
    const session = { id: 'session-1', agent_id: 'agent-1' }
    let rejectHistoryPersisted!: (error: Error) => void
    const historyPersisted = new Promise<never>((_resolve, reject) => {
      rejectHistoryPersisted = reject
    })
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'Final answer.' }, { type: 'text-end' }], historyPersisted) as any
    )

    const response = await channelMessageHandler['collectStreamResponse'](
      session as any, 'Hi', new AbortController(), adapter, 'chat-1', 'Hi', undefined, rendererIsWatching
    )
    const persistenceError = new Error('History write failed')
    rejectHistoryPersisted(persistenceError)
    await vi.advanceTimersByTimeAsync(0)

    expect(response).toBe('Final answer.')
    expect(loggerError).toHaveBeenCalledExactlyOnceWith('Background channel history persistence failed', persistenceError)
    expect(vi.mocked(sessionStreamBus.publish).mock.calls.filter(([, event]) => event.type === 'error')).toHaveLength(0)
    expect(vi.mocked(sessionStreamBus.publish).mock.calls.filter(([, event]) => event.type === 'complete')).toHaveLength(rendererIsWatching ? 1 : 0)
    expect(adapter.onStreamError).not.toHaveBeenCalled()
    expect(broadcastSessionChanged).not.toHaveBeenCalled()
  })

  it.each([true, false])('refreshes history only after historyPersisted succeeds (renderer watching: %s)', async (rendererIsWatching) => {
    const adapter = createMockAdapter()
    const session = { id: 'session-1', agent_id: 'agent-1' }
    let resolveHistoryPersisted!: (result: unknown) => void
    const historyPersisted = new Promise((resolve) => {
      resolveHistoryPersisted = resolve
    })
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'Final answer.' }], historyPersisted) as any
    )

    const response = await channelMessageHandler['collectStreamResponse'](
      session as any, 'Hi', new AbortController(), adapter, 'chat-1', 'Hi', undefined, rendererIsWatching
    )
    expect(response).toBe('Final answer.')
    expect(broadcastSessionChanged).not.toHaveBeenCalled()

    resolveHistoryPersisted({ assistantMessage: { id: 'saved-assistant' } })
    await vi.advanceTimersByTimeAsync(0)

    expect(broadcastSessionChanged).toHaveBeenCalledExactlyOnceWith('agent-1', 'session-1', !rendererIsWatching, { reason: 'turn-completed', outcome: 'success', requestId: expect.any(String) })
    expect(vi.mocked(sessionStreamBus.publish).mock.calls.filter(([, event]) => event.type === 'complete')).toHaveLength(rendererIsWatching ? 1 : 0)
    if (rendererIsWatching) {
      const complete = vi.mocked(sessionStreamBus.publish).mock.calls.find(([, event]) => event.type === 'complete')![1]
      expect(vi.mocked(broadcastSessionChanged).mock.calls[0][3]?.requestId).toBe(complete.requestId)
    }
    expect(vi.mocked(sessionStreamBus.publish).mock.calls.filter(([, event]) => event.type === 'error')).toHaveLength(0)
    expect(adapter.onStreamError).not.toHaveBeenCalled()
    expect(loggerError).not.toHaveBeenCalled()
  })

  it.each(['pending', 'absent'])('accumulates text and sends the channel reply with historyPersisted %s', async (historyState) => {
    const adapter = createMockAdapter()
    const session = {
      id: 'session-1',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    const historySettled = vi.fn()
    const historyPersisted = historyState === 'pending' ? new Promise<unknown>(() => {}) : undefined
    void historyPersisted?.then(historySettled)
    vi.mocked(sessionService.createSession).mockResolvedValueOnce(session as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([
        // Turn 1: incremental PI text-delta within block
        { type: 'text-delta', text: 'Hello ' },
        { type: 'text-delta', text: 'world!' },
        { type: 'text-end' },
        // Turn 2: new block after tool use
        { type: 'text-delta', text: 'Done.' },
        { type: 'text-end' }
      ], historyPersisted) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'Hi'
    })

    expect(adapter.sendMessage).toHaveBeenCalledWith('chat-1', 'Hello world!\n\nDone.')
    expect(adapter.onStreamComplete).toHaveBeenCalledWith('chat-1', 'Hello world!\n\nDone.')
    expect(historySettled).not.toHaveBeenCalled()
    expect(broadcastSessionChanged).not.toHaveBeenCalled()
    expect(adapter.onStreamError).not.toHaveBeenCalled()
    expect(loggerError).not.toHaveBeenCalled()
  })

  it('skips final send when adapter handles stream completion', async () => {
    const adapter = createMockAdapter()
    const session = {
      id: 'session-1',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    adapter.onStreamComplete.mockResolvedValueOnce(true)
    vi.mocked(sessionService.createSession).mockResolvedValueOnce(session as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'Hello world!' }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'Hi'
    })

    expect(adapter.onStreamComplete).toHaveBeenCalledWith('chat-1', 'Hello world!')
    expect(adapter.sendMessage).not.toHaveBeenCalled()
  })

  it('sends chunked messages for long responses', async () => {
    const adapter = createMockAdapter()
    const session = {
      id: 'session-1',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    vi.mocked(sessionService.createSession).mockResolvedValueOnce(session as any)

    const longText = 'A'.repeat(5000)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: longText }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'Hi'
    })

    expect(adapter.sendMessage).toHaveBeenCalledTimes(2)
  })

  it('handleCommand /new creates a new session', async () => {
    const adapter = createMockAdapter()
    vi.mocked(sessionService.createSession).mockResolvedValueOnce({ id: 'new-session' } as any)

    await channelMessageHandler.handleCommand(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      command: 'new'
    })

    expect(sessionService.createSession).toHaveBeenCalledWith('agent-1', {
      configuration: {}
    })
    expect(adapter.sendMessage).toHaveBeenCalledWith('chat-1', 'New session created.')
  })

  it('creates a WeChat session in wechatclaw with persisted channel/chat identity and permission mode', async () => {
    vi.mocked(channelService.getChannel).mockResolvedValue({ permissionMode: 'bypassPermissions' } as any)
    vi.mocked(sessionService.createSession).mockResolvedValueOnce({ id: 'wechat-session', agent_id: 'agent-1' } as any)

    await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1')

    expect(sessionService.createSession).toHaveBeenCalledExactlyOnceWith('agent-1', {
      accessible_paths: ['/tmp/channel-data/wechatclaw'],
      configuration: {
        selected_workspace_path: '/tmp/channel-data/wechatclaw',
        wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' },
        permission_mode: 'bypassPermissions'
      }
    })
    expect(channelService.updateChannel).toHaveBeenCalledWith('channel-1', { sessionId: 'wechat-session' })
  })

  it.each(['channel', 'tracker'])('migrates an existing WeChat session from %s and persists before use', async (source) => {
    const session = { id: 'old-session', agent_id: 'agent-1', accessible_paths: ['/tmp/old'], configuration: {
      custom: 'keep', wechat_active_at: 1, wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
    } }
    vi.mocked(sessionService.getSession).mockResolvedValue(session as any)
    vi.mocked(sessionService.updateSession).mockResolvedValue(session as any)
    if (source === 'channel') {
      vi.mocked(channelService.getChannel).mockResolvedValue({ sessionId: 'old-session' } as any)
    } else {
      channelMessageHandler['sessionTracker'].set('agent-1:channel-1:chat-1', 'old-session')
    }

    const result = await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1')

    expect(sessionService.updateSession).toHaveBeenCalledExactlyOnceWith('agent-1', 'old-session', {
      accessible_paths: ['/tmp/channel-data/wechatclaw'],
      configuration: {
        custom: 'keep', wechat_active_at: 1, selected_workspace_path: '/tmp/channel-data/wechatclaw',
        wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
      }
    })
    expect(result?.accessible_paths).toEqual(['/tmp/channel-data/wechatclaw'])
    expect(sessionService.createSession).not.toHaveBeenCalled()
    await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1')
    expect(sessionService.updateSession).toHaveBeenCalledTimes(1)
  })

  it('does not use a WeChat session when binding persistence fails', async () => {
    vi.mocked(channelService.getChannel).mockResolvedValue({ sessionId: 'old-session' } as any)
    vi.mocked(sessionService.getSession).mockResolvedValue({ id: 'old-session', configuration: {
      wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
    } } as any)
    vi.mocked(sessionService.updateSession).mockResolvedValue(null)

    await expect(channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))
      .rejects.toThrow('Failed to persist WeChat session binding')
    expect(channelMessageHandler['sessionTracker'].size).toBe(0)
  })

  it.each(['channel', 'tracker', 'both'])('does not bind Alice unbound history to Bob via %s', async (source) => {
    const alice = { id: 'alice-history', agent_id: 'agent-1', accessible_paths: ['/tmp/alice'],
      configuration: { selected_workspace_path: '/tmp/alice', private_history: 'Alice only' } } as any
    const original = structuredClone(alice)
    vi.mocked(sessionService.getSession).mockResolvedValue(alice)
    vi.mocked(sessionService.listSessions).mockResolvedValue({ sessions: [alice], total: 1 })
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1',
      sessionId: source === 'tracker' ? null : alice.id } as any)
    if (source !== 'channel') channelMessageHandler['sessionTracker'].set('agent-1:channel-1:bob', alice.id)
    vi.mocked(sessionService.createSession).mockResolvedValue({ id: 'bob-safe', agent_id: 'agent-1', configuration: {} } as any)

    const resolved = await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'bob')

    expect(resolved?.id).toBe('bob-safe')
    expect(sessionService.createSession).toHaveBeenCalledWith('agent-1', expect.objectContaining({
      accessible_paths: ['/tmp/channel-data/wechatclaw'], configuration: expect.objectContaining({
        wechat_channel: { channelId: 'channel-1', chatId: 'bob' }
      })
    }))
    expect(vi.mocked(sessionService.updateSession).mock.calls.every(([, id]) => id !== alice.id)).toBe(true)
    expect(alice).toEqual(original)
    expect(channelMessageHandler['sessionTracker'].get('agent-1:channel-1:bob')).toBe('bob-safe')
  })

  it('WeChat /new does not inherit an unbound channel session', async () => {
    const alice = { id: 'alice-history', agent_id: 'agent-1', configuration: { private_history: 'Alice only' } } as any
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', sessionId: alice.id } as any)
    vi.mocked(sessionService.getSession).mockResolvedValue(alice)
    vi.mocked(sessionService.listSessions).mockResolvedValue({ sessions: [alice], total: 1 })
    vi.mocked(sessionService.createSession).mockResolvedValue({ id: 'bob-new', agent_id: 'agent-1', configuration: {} } as any)
    await channelMessageHandler.handleCommand(createMockAdapter({ channelType: 'wechat' }), {
      chatId: 'bob', userId: 'bob', userName: 'Bob', command: 'new'
    })
    expect(vi.mocked(sessionService.createSession).mock.calls[0][1]?.configuration).not.toHaveProperty('private_history')
    expect(vi.mocked(sessionService.updateSession).mock.calls.every(([, id]) => id !== alice.id)).toBe(true)
  })

  it('accumulates real PI deltas across blocks and excludes user echoes', async () => {
    const adapter = createMockAdapter({ channelType: 'wechat' })
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(createMockStream([
      { type: 'text-start', id: 'pi_text_1' },
      { type: 'text-delta', id: 'pi_text_1', text: 'Hello ', providerMetadata: { raw: { assistantEventType: 'text_delta' } } },
      { type: 'text-delta', id: 'echo', text: 'private user echo', providerMetadata: { raw: { type: 'user' } } },
      { type: 'text-delta', id: 'pi_text_1', text: 'world' },
      { type: 'text-delta', id: 'pi_text_1', text: '!' },
      { type: 'text-end', id: 'pi_text_1' },
      { type: 'text-start', id: 'pi_text_2' },
      { type: 'text-delta', id: 'pi_text_2', text: 'Done' },
      { type: 'text-delta', id: 'pi_text_2', text: '.' }
    ] as any) as any)
    const response = await channelMessageHandler['collectStreamResponse'](
      { id: 's', agent_id: 'agent-1' } as any, 'Hi', new AbortController(), adapter, 'chat-1'
    )
    expect(response).toBe('Hello world!\n\nDone.')
    expect(adapter.onTextUpdate.mock.calls.map(([, text]: [string, string]) => text)).toEqual([
      'Hello ', 'Hello world', 'Hello world!', 'Hello world!\n\nDone', 'Hello world!\n\nDone.'
    ])
  })

  it('recovers the exact WeChat chat after restart instead of reusing another chat', async () => {
    const other = {
      id: 'other', configuration: { wechat_channel: { channelId: 'channel-1', chatId: 'chat-2' } }
    }
    const own = {
      id: 'own', agent_id: 'agent-1', accessible_paths: ['/tmp/renamed'], configuration: {
        wechat_active_at: 1,
        selected_workspace_path: '/tmp/renamed', wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
      }
    }
    vi.mocked(channelService.getChannel).mockResolvedValue({ sessionId: 'other' } as any)
    vi.mocked(sessionService.getSession).mockImplementation(async (_agentId, id) => (id === 'own' ? own : other) as any)
    vi.mocked(sessionService.listSessions).mockResolvedValue({ sessions: [other, own] as any, total: 2 })
    vi.mocked(sessionService.updateSession).mockResolvedValue(own as any)

    const result = await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1')

    expect(result?.id).toBe('own')
    expect(sessionService.createSession).not.toHaveBeenCalled()
    expect(sessionService.updateSession).toHaveBeenCalledWith('agent-1', 'own', expect.objectContaining({
      accessible_paths: ['/tmp/channel-data/wechatclaw']
    }))
    expect(result?.accessible_paths).toEqual(['/tmp/channel-data/wechatclaw'])
    expect(channelService.updateChannel).toHaveBeenCalledWith('channel-1', { sessionId: 'own' })
  })

  it('WeChat /new fixes legacy space without inheriting runtime state', async () => {
    vi.mocked(channelService.getChannel).mockResolvedValue({ sessionId: 'old', permissionMode: 'acceptEdits' } as any)
    vi.mocked(sessionService.getSession).mockResolvedValue({
      id: 'old', accessible_paths: ['/tmp/renamed'], configuration: {
        selected_workspace_path: '/tmp/renamed', runtime_session_id: 'do-not-copy',
        wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
      }
    } as any)
    vi.mocked(sessionService.createSession).mockResolvedValue({ id: 'new', agent_id: 'agent-1' } as any)

    await channelMessageHandler.handleCommand(createMockAdapter({ channelType: 'wechat' }), {
      chatId: 'chat-1', userId: 'user-1', userName: 'User', command: 'new'
    })

    expect(sessionService.createSession).toHaveBeenCalledExactlyOnceWith('agent-1', {
      accessible_paths: ['/tmp/channel-data/wechatclaw'], configuration: {
        selected_workspace_path: '/tmp/channel-data/wechatclaw', permission_mode: 'acceptEdits',
        wechat_channel: { channelId: 'channel-1', chatId: 'chat-1' }
      }
    })
    expect(channelMessageHandler['sessionTracker'].get('agent-1:channel-1:chat-1')).toBe('new')
  })

  it('first WeChat /new creates only one bound session', async () => {
    vi.mocked(sessionService.createSession).mockResolvedValue({ id: 'new', agent_id: 'agent-1' } as any)
    await channelMessageHandler.handleCommand(createMockAdapter({ channelType: 'wechat' }), {
      chatId: 'chat-1', userId: 'user-1', userName: 'User', command: 'new'
    })
    expect(sessionService.createSession).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sessionService.createSession).mock.calls[0][1]?.accessible_paths).toEqual(['/tmp/channel-data/wechatclaw'])
  })

  it.each([true, false])('WeChat persists in main while broadcasting live display events (watching: %s)', async (watching) => {
    const adapter = createMockAdapter({ channelType: 'wechat' })
    vi.mocked(sessionStreamBus.hasSubscribers).mockReturnValue(watching)
    vi.mocked(sessionService.createSession).mockResolvedValue({
      id: 'wechat-session', agent_id: 'agent-1', accessible_paths: ['/tmp/channel-data/wechatclaw'], configuration: {}
    } as any)
    let resolveHistory!: (result: unknown) => void
    const history = new Promise((resolve) => { resolveHistory = resolve })
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(
      createMockStream([{ type: 'text-delta', text: 'Reply' }], history) as any
    )

    await handleIncomingAndFlush(adapter, { chatId: 'chat-1', userId: 'user-1', userName: 'User', text: 'Hi' })

    expect(sessionMessageService.createSessionMessage).toHaveBeenCalledWith(
      expect.anything(), { content: 'Hi' }, expect.any(AbortController),
      { persist: true, displayContent: 'Hi', images: undefined }
    )
    // WeChat renders live via broadcastSessionStreamEvent (mainPersisted), never the bus.
    expect(sessionStreamBus.publish).not.toHaveBeenCalled()
    expect(adapter.sendMessage).toHaveBeenCalledWith('chat-1', 'Reply')
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'wechat-session', true, {
      reason: 'turn-started', requestId: expect.any(String)
    })
    expect(broadcastSessionStreamEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'user-message', mainPersisted: true
    }))
    expect(broadcastSessionStreamEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'complete', mainPersisted: true
    }))
    resolveHistory({ assistantMessage: { id: 'saved' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'wechat-session', true, {
      reason: 'turn-completed', requestId: expect.any(String), outcome: 'success'
    })
  })

  it('persists the attachment display text for a video-only WeChat message', async () => {
    const adapter = createMockAdapter({ channelType: 'wechat' })
    vi.mocked(sessionService.createSession).mockResolvedValue({
      id: 'wechat-session', agent_id: 'agent-1', accessible_paths: [], configuration: {}
    } as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(
      createMockStream([{ type: 'text-delta', text: '视频到了' }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1', userId: 'user-1', userName: 'User', text: '',
      files: [{ filename: '微信视频-1.mp4', data: Buffer.from('v').toString('base64'), media_type: 'video/mp4', size: 1 }]
    } as any)

    const displayContent = '📎 微信视频-1.mp4'
    expect(sessionMessageService.createSessionMessage).toHaveBeenCalledWith(
      expect.anything(), { content: expect.any(String) }, expect.any(AbortController),
      { persist: true, displayContent, images: undefined }
    )
    expect(broadcastSessionStreamEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'user-message', mainPersisted: true,
      userMessage: expect.objectContaining({ text: displayContent })
    }))
  })

  it('forces main persistence even if a WeChat stream caller passes rendererIsWatching=true', async () => {
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(createMockStream([]) as any)
    await channelMessageHandler['collectStreamResponse'](
      { id: 's', agent_id: 'agent-1' } as any, '/compact', new AbortController(),
      createMockAdapter({ channelType: 'wechat' }), 'chat-1', undefined, undefined, true
    )
    expect(vi.mocked(sessionMessageService.createSessionMessage).mock.calls[0][3]?.persist).toBe(true)
    expect(sessionStreamBus.publish).not.toHaveBeenCalled()
  })

  it('replies safely to WeChat busy and lets a later resend run', async () => {
    const adapter = createMockAdapter({ channelType: 'wechat' })
    const session = { id: 'busy-session', agent_id: 'agent-1', accessible_paths: ['/tmp/channel-data/wechatclaw'], configuration: {} } as any
    vi.mocked(sessionService.createSession).mockResolvedValue(session)
    vi.mocked(sessionService.getSession).mockResolvedValue(session)
    const busy = Object.assign(new Error('private /secret/path token=secret'), { code: 'WECHAT_SESSION_BUSY', retryable: true })
    vi.mocked(sessionMessageService.createSessionMessage).mockRejectedValueOnce(busy)
      .mockResolvedValueOnce(createMockStream([{ type: 'text-delta', text: 'Retried reply' }]) as any)
    const message = { chatId: 'chat-1', userId: 'u', userName: 'User', text: 'Hi' }
    await handleIncomingAndFlush(adapter, message)
    expect(adapter.sendMessage).toHaveBeenCalledExactlyOnceWith('chat-1', '当前会话正在处理消息，请稍后重新发送。')
    expect(adapter.onStreamError).not.toHaveBeenCalled()
    expect(sessionStreamBus.publish).not.toHaveBeenCalled()
    // Busy turns still announce start, then cancel the live display so no phantom turn remains.
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'busy-session', true, {
      reason: 'turn-started', requestId: expect.any(String)
    })
    expect(broadcastSessionStreamEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'cancelled', mainPersisted: true
    }))
    expect(loggerError).not.toHaveBeenCalled()
    expect(channelMessageHandler['activeAbortControllers'].size).toBe(0)
    await handleIncomingAndFlush(adapter, message)
    expect(adapter.sendMessage).toHaveBeenLastCalledWith('chat-1', 'Retried reply')
    expect(sessionMessageService.createSessionMessage).toHaveBeenCalledTimes(2)
  })

  it('replies safely to WeChat /compact busy without forwarding the raw error', async () => {
    const adapter = createMockAdapter({ channelType: 'wechat' })
    vi.mocked(sessionService.createSession).mockResolvedValue({ id: 's', agent_id: 'agent-1', configuration: {} } as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockRejectedValue(Object.assign(new Error('private data'), { code: 'WECHAT_SESSION_BUSY' }))
    await channelMessageHandler.handleCommand(adapter, { chatId: 'chat-1', userId: 'u', userName: 'User', command: 'compact' })
    expect(adapter.sendMessage).toHaveBeenCalledExactlyOnceWith('chat-1', '当前会话正在处理消息，请稍后重新发送。')
    expect(adapter.onStreamError).not.toHaveBeenCalled()
    expect(loggerError).not.toHaveBeenCalled()
  })

  function wechatSession(id: string, chatId = 'chat-1', activeAt = 0, createdAt = '2026-01-01T00:00:00Z') {
    return {
      id, agent_id: 'agent-1', created_at: createdAt, accessible_paths: ['/tmp/channel-data/wechatclaw'],
      configuration: { selected_workspace_path: '/tmp/channel-data/wechatclaw',
        wechat_channel: { channelId: 'channel-1', chatId }, wechat_active_at: activeAt }
    } as any
  }

  function persistedWechatSessions(sessions: any[]) {
    vi.mocked(sessionService.getSession).mockImplementation(async (agentId, id) =>
      sessions.find((item) => item.agent_id === agentId && item.id === id) ?? null)
    vi.mocked(sessionService.listSessions).mockImplementation(async (agentId) => {
      const own = sessions.filter((item) => item.agent_id === agentId)
      return { sessions: structuredClone(own), total: own.length }
    })
    vi.mocked(sessionService.updateSession).mockImplementation(async (agentId, id, updates) => {
      const session = sessions.find((item) => item.agent_id === agentId && item.id === id)
      if (!session) return null
      Object.assign(session, { ...updates, configuration: { ...session.configuration, ...updates.configuration } })
      return structuredClone(session)
    })
  }

  it('desktop activation persists the selected old session and restores it after tracker reset', async () => {
    const old = wechatSession('old', 'chat-1', 100, '2025-01-01T00:00:00Z')
    const recent = wechatSession('recent', 'chat-1', 200)
    persistedWechatSessions([old, recent])
    const desktop = structuredClone(old)
    desktop.configuration.custom_stale_value = 'must-not-persist'
    const activated = await channelMessageHandler.activateWechatSession(desktop)
    expect(activated.configuration.wechat_active_at).toBeGreaterThan(200)
    expect(desktop.configuration.wechat_active_at).toBe(activated.configuration.wechat_active_at)
    expect(old.configuration.custom_stale_value).toBeUndefined()
    expect(channelMessageHandler['sessionTracker'].get('agent-1:channel-1:chat-1')).toBe('old')
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'old', true, { reason: 'metadata' })
    channelMessageHandler.clearSessionTracker('agent-1')
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', sessionId: 'recent' } as any)
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('old')
  })

  it('keeps independent current mappings for multiple chats and channels after restart', async () => {
    const a1 = wechatSession('a1', 'chat-1', 10)
    const a2 = wechatSession('a2', 'chat-1', 20)
    const b1 = wechatSession('b1', 'chat-2', 30)
    const b2 = wechatSession('b2', 'chat-2', 40)
    const otherChannel = wechatSession('other-channel', 'chat-1', Number.MAX_SAFE_INTEGER - 1)
    otherChannel.configuration.wechat_channel.channelId = 'channel-2'
    persistedWechatSessions([a2, b2, otherChannel, a1, b1])
    await channelMessageHandler.activateWechatSession(structuredClone(a1))
    await channelMessageHandler.activateWechatSession(structuredClone(b1))
    channelMessageHandler.clearSessionTracker('agent-1')
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', sessionId: 'b2' } as any)
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('a1')
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-2'))?.id).toBe('b1')
  })

  it('serializes activations at the same millisecond and the last selected session wins', async () => {
    const a = wechatSession('a'), b = wechatSession('b')
    persistedWechatSessions([a, b])
    await Promise.all([
      channelMessageHandler.activateWechatSession(structuredClone(a)),
      channelMessageHandler.activateWechatSession(structuredClone(b))
    ])
    expect(b.configuration.wechat_active_at).toBeGreaterThan(a.configuration.wechat_active_at)
    channelMessageHandler.clearSessionTracker('agent-1')
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('b')
  })

  it.each(['empty-chat', 'missing-channel', 'wrong-agent', 'wrong-type', 'missing-session', 'forged-chat', 'persisted-agent'])
    ('rejects invalid desktop activation: %s without updating mappings', async (invalid) => {
      const session = wechatSession('s')
      const persisted = structuredClone(session)
      if (invalid === 'empty-chat') session.configuration.wechat_channel.chatId = ' '
      if (invalid === 'missing-channel') vi.mocked(channelService.getChannel).mockResolvedValue(null)
      if (invalid === 'wrong-agent') vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', type: 'wechat', agentId: 'other' } as any)
      if (invalid === 'wrong-type') vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', type: 'telegram', agentId: 'agent-1' } as any)
      if (invalid === 'forged-chat') session.configuration.wechat_channel.chatId = 'forged'
      if (invalid === 'persisted-agent') persisted.agent_id = 'other'
      vi.mocked(sessionService.getSession).mockResolvedValue(invalid === 'missing-session' ? null : persisted)
      await expect(channelMessageHandler.activateWechatSession(session)).rejects.toThrow()
      expect(sessionService.updateSession).not.toHaveBeenCalled()
      expect(channelService.updateChannel).not.toHaveBeenCalled()
      expect(channelMessageHandler['sessionTracker'].size).toBe(0)
      expect(broadcastSessionChanged).not.toHaveBeenCalled()
    })

  it('does not replace the current mapping when activation persistence fails', async () => {
    const old = wechatSession('old'), selected = wechatSession('selected')
    channelMessageHandler['sessionTracker'].set('agent-1:channel-1:chat-1', old.id)
    vi.mocked(sessionService.getSession).mockResolvedValue(selected)
    vi.mocked(sessionService.updateSession).mockResolvedValue(null)
    await expect(channelMessageHandler.activateWechatSession(selected)).rejects.toThrow('Failed to persist WeChat session activation')
    expect(channelMessageHandler['sessionTracker'].get('agent-1:channel-1:chat-1')).toBe('old')
    expect(channelService.updateChannel).not.toHaveBeenCalled()
    expect(broadcastSessionChanged).not.toHaveBeenCalled()
  })

  it('keeps durable activation if the compatibility channel pointer write fails', async () => {
    const selected = wechatSession('selected')
    persistedWechatSessions([selected])
    vi.mocked(channelService.updateChannel).mockRejectedValue(new Error('pointer failed'))
    await expect(channelMessageHandler.activateWechatSession(structuredClone(selected))).resolves.toMatchObject({ id: 'selected' })
    expect(channelMessageHandler['sessionTracker'].get('agent-1:channel-1:chat-1')).toBe('selected')
    expect(selected.configuration.wechat_active_at).toBeGreaterThan(0)
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'selected', true, { reason: 'metadata' })
  })

  it('skips deleted recovery candidates and uses the next latest persisted session', async () => {
    const missing = wechatSession('missing', 'chat-1', 300)
    const available = wechatSession('available', 'chat-1', 200)
    vi.mocked(sessionService.listSessions).mockResolvedValue({ sessions: [available, missing], total: 2 })
    vi.mocked(sessionService.getSession).mockImplementation(async (_agentId, id) => id === 'available' ? available : null)
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('available')
    expect(sessionService.createSession).not.toHaveBeenCalled()
  })

  it('WeChat /new persists activation and broadcasts metadata before sending confirmation', async () => {
    const old = wechatSession('old', 'chat-1', Date.now() + 1000)
    const created = wechatSession('new')
    persistedWechatSessions([old, created])
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', sessionId: 'old' } as any)
    vi.mocked(sessionService.createSession).mockResolvedValue(created)
    const adapter = createMockAdapter({ channelType: 'wechat' })
    await channelMessageHandler.handleCommand(adapter, { chatId: 'chat-1', userId: 'u', userName: 'User', command: 'new' })
    expect(created.configuration.wechat_active_at).toBeGreaterThan(old.configuration.wechat_active_at)
    expect(broadcastSessionChanged).toHaveBeenCalledWith('agent-1', 'new', true, { reason: 'metadata' })
    expect(vi.mocked(broadcastSessionChanged).mock.invocationCallOrder[0]).toBeLessThan(adapter.sendMessage.mock.invocationCallOrder[0])
    channelMessageHandler.clearSessionTracker('agent-1')
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('new')
  })

  it('recovers the newest legacy session deterministically without a valid activation marker', async () => {
    const old = wechatSession('old', 'chat-1', 0, '2025-01-01T00:00:00Z')
    const recent = wechatSession('recent')
    old.configuration.wechat_active_at = '99999999999999999'
    persistedWechatSessions([old, recent])
    vi.mocked(channelService.getChannel).mockResolvedValue({ id: 'channel-1', sessionId: 'old' } as any)
    expect((await channelMessageHandler['resolveSession']('agent-1', 'channel-1', 'wechat', 'chat-1'))?.id).toBe('recent')
    expect(recent.configuration.wechat_active_at).toBeGreaterThan(0)
  })

  it.each([true, false])('retains non-WeChat persistence ownership (watching: %s)', async (watching) => {
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(createMockStream([]) as any)
    await channelMessageHandler['collectStreamResponse'](
      { id: 's', agent_id: 'agent-1' } as any, 'Hi', new AbortController(),
      createMockAdapter(), 'chat-1', undefined, undefined, watching
    )
    expect(vi.mocked(sessionMessageService.createSessionMessage).mock.calls[0][3]?.persist).toBe(!watching)
    expect(sessionStreamBus.publish).toHaveBeenCalledTimes(watching ? 1 : 0)
  })

  it('keeps a WeChat history failure separate from model completion and UI refresh', async () => {
    let rejectHistory!: (error: Error) => void
    const history = new Promise<never>((_resolve, reject) => { rejectHistory = reject })
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValue(
      createMockStream([{ type: 'text-delta', text: 'Reply' }], history) as any
    )
    const response = await channelMessageHandler['collectStreamResponse'](
      { id: 's', agent_id: 'agent-1' } as any, 'Hi', new AbortController(),
      createMockAdapter({ channelType: 'wechat' }), 'chat-1', undefined, undefined, true
    )
    const error = new Error('history failed')
    rejectHistory(error)
    await vi.advanceTimersByTimeAsync(0)
    expect(response).toBe('Reply')
    expect(loggerError).toHaveBeenCalledWith('Background channel history persistence failed', error)
    expect(sessionStreamBus.publish).not.toHaveBeenCalled()
    expect(broadcastSessionChanged).not.toHaveBeenCalled()
  })

  it('handleCommand /compact sends /compact as message content', async () => {
    const adapter = createMockAdapter()
    const session = {
      id: 'session-1',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    vi.mocked(sessionService.createSession).mockResolvedValueOnce(session as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'Compacted.' }]) as any
    )

    await channelMessageHandler.handleCommand(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      command: 'compact'
    })

    expect(sessionMessageService.createSessionMessage).toHaveBeenCalledWith(
      session,
      { content: '/compact' },
      expect.any(AbortController),
      { persist: true }
    )
    expect(adapter.sendMessage).toHaveBeenCalledWith('chat-1', 'Compacted.')
  })

  it('handleCommand /help sends help text with agent info', async () => {
    const adapter = createMockAdapter()
    vi.mocked(agentService.getAgent).mockResolvedValueOnce({
      name: 'TestAgent',
      description: 'A test agent'
    } as any)

    await channelMessageHandler.handleCommand(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      command: 'help'
    })

    expect(adapter.sendMessage).toHaveBeenCalledTimes(1)
    const helpText = adapter.sendMessage.mock.calls[0][1] as string
    expect(helpText).toContain('*TestAgent*')
    expect(helpText).toContain('_A test agent_')
    expect(helpText).toContain('/new')
    expect(helpText).toContain('/compact')
    expect(helpText).toContain('/help')
    expect(helpText).toContain('/whoami')
  })

  it('handleCommand /whoami sends the current chat ID', async () => {
    const adapter = createMockAdapter()

    await channelMessageHandler.handleCommand(adapter, {
      chatId: 'oc_123',
      userId: 'user-1',
      userName: 'User',
      command: 'whoami'
    })

    expect(adapter.sendMessage).toHaveBeenCalledWith(
      'oc_123',
      'Current chat ID: `oc_123`\n\nAdd this value to `allow_ids` in settings to receive notifications.'
    )
  })

  it('resolveSession tracks sessions after /new', async () => {
    const adapter = createMockAdapter()
    const newSession = {
      id: 'new-session',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    vi.mocked(sessionService.createSession).mockResolvedValueOnce(newSession as any)

    await channelMessageHandler.handleCommand(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      command: 'new'
    })

    // Now send a message — should use the tracked session
    vi.mocked(sessionService.getSession).mockResolvedValueOnce(newSession as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'OK' }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'test'
    })

    expect(sessionService.getSession).toHaveBeenCalledWith('agent-1', 'new-session')
  })

  it('clearSessionTracker causes fresh session resolution', async () => {
    const adapter = createMockAdapter()
    const session1 = {
      id: 'session-1',
      agent_id: 'agent-1',
      agent_type: 'claude-code',
      accessible_paths: ['/tmp/test-workspace'],
      configuration: {}
    }

    // First interaction creates a session
    vi.mocked(sessionService.createSession).mockResolvedValueOnce(session1 as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'R1' }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'msg1'
    })

    // Clear session tracker
    channelMessageHandler.clearSessionTracker('agent-1')

    // Next interaction should find existing session via channel's session_id
    vi.mocked(channelService.getChannel).mockResolvedValueOnce({
      id: 'channel-1',
      sessionId: 'session-1',
      permissionMode: null
    } as any)
    vi.mocked(sessionService.getSession).mockResolvedValueOnce(session1 as any)
    vi.mocked(sessionMessageService.createSessionMessage).mockResolvedValueOnce(
      createMockStream([{ type: 'text-delta', text: 'R2' }]) as any
    )

    await handleIncomingAndFlush(adapter, {
      chatId: 'chat-1',
      userId: 'user-1',
      userName: 'User',
      text: 'msg2'
    })

    // After clearing tracker, should look up channel then getSession instead of creating new session
    expect(channelService.getChannel).toHaveBeenCalledWith('channel-1')
    // Only 1 createSession call (the first one), not 2
    expect(sessionService.createSession).toHaveBeenCalledTimes(1)
  })
})
