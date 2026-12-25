import { afterEach, expect, it, vi } from 'vitest'
import type { AssistantMessage, Model } from '@earendil-works/pi-ai'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { DurableAgentAdapter, DurableSession, InMemorySessionStorage } from '../harness/pi-runtime'

afterEach(() => vi.unstubAllEnvs())

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const model = {
  id: 'test', name: 'Test', provider: 'test', api: 'openai-completions',
  reasoning: false, input: ['text'], contextWindow: 10000, maxTokens: 1000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
} as Model<'openai-completions'>

function fixture() {
  const storage = new InMemorySessionStorage()
  const session = new DurableSession(storage)
  const requests: any[] = []
  const execute = vi.fn(async (_id: string, args: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(args) }] }))
  const streamSimple = vi.fn(async (_model: unknown, context: unknown, options: { signal?: AbortSignal }) => {
    requests.push(structuredClone(context))
    const message: AssistantMessage = options.signal?.aborted
      ? { ...fauxAssistantMessage(''), stopReason: 'aborted' }
      : requests.length === 1
      ? { ...fauxAssistantMessage(''), stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'call-1', name: 'local', arguments: { value: 'original' } }] }
      : fauxAssistantMessage('done')
    return {
      async *[Symbol.asyncIterator]() { yield { type: 'done' as const, reason: message.stopReason, message } },
      result: async () => message
    }
  })
  const agent = new DurableAgentAdapter({
    session, model, systemPrompt: 'SYSTEM_INSTRUCTION', models: { streamSimple } as any,
    tools: [{ name: 'local', label: 'Local', description: 'Local test tool',
      parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }, execute }]
  })
  return { agent, execute, requests, session, storage }
}

it('executes approved arguments and persists the final after-tool override', async () => {
  const { agent, execute, session } = fixture()
  agent.on('tool_call', context => { context.input.value = 'approved' })
  agent.on('tool_result', () => ({ content: [{ type: 'text', text: 'PROJECTED_RESULT' }] }))
  await agent.prompt('run')
  expect(execute).toHaveBeenCalledWith('call-1', { value: 'approved' }, expect.any(AbortSignal), expect.any(Function))
  const history = await session.buildContext()
  expect(history.messages.find(message => message.role === 'toolResult')).toMatchObject({
    isError: false, content: [{ type: 'text', text: 'PROJECTED_RESULT' }]
  })
})

it('never executes a denied call and persists its error result', async () => {
  const { agent, execute, session } = fixture()
  agent.on('tool_call', () => ({ block: true, reason: 'PERMISSION_DENIED' }))
  await agent.prompt('run')
  expect(execute).not.toHaveBeenCalled()
  const result = (await session.buildContext()).messages.find(message => message.role === 'toolResult')
  expect(result).toMatchObject({ isError: true })
  expect(JSON.stringify(result)).toContain('PERMISSION_DENIED')
})

it('aborts pending approval through the native signal and allows the next prompt', async () => {
  const { agent, execute, session } = fixture()
  let started!: () => void
  const approvalStarted = new Promise<void>(resolve => { started = resolve })
  let approvalSignal: AbortSignal | undefined
  const remove = agent.on('tool_call', (_context, signal) => new Promise((_resolve, reject) => {
    approvalSignal = signal
    signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
    started()
  }))
  const running = agent.prompt('run')
  await approvalStarted
  await expect(agent.prompt('concurrent')).rejects.toThrow('busy')
  await agent.abort()
  const cancelled = await running
  expect(approvalSignal?.aborted).toBe(true)
  expect(cancelled.stopReason).toBe('aborted')
  expect(execute).not.toHaveBeenCalled()
  remove()
  expect((await agent.prompt('retry')).stopReason).toBe('stop')
  expect((await session.buildContext()).messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('retry'))).toBe(true)
})

it('reloads externally appended durable history without duplicating the system tool declaration', async () => {
  const { agent, requests, session } = fixture()
  await agent.prompt('first')
  await session.appendMessage({ role: 'user', content: 'EXTERNAL_EXCHANGE', timestamp: 1 })
  await session.appendMessage(fauxAssistantMessage('external answer'))
  await agent.prompt('second')
  const request = requests[requests.length - 1]
  expect(JSON.stringify(request.messages)).toContain('EXTERNAL_EXCHANGE')
  const systems = request.messages.filter((message: any) => message.role === 'system')
  expect(systems).toHaveLength(1)
  expect(systems[0]).toMatchObject({ content: 'SYSTEM_INSTRUCTION', toolsAdded: [{ name: 'local' }] })
  expect((await session.buildContext()).messages.filter(message => message.role === 'user' && JSON.stringify(message.content).includes('first'))).toHaveLength(1)
})

it('replaces stale system text on restore and retry without moving or persisting tool anchors', async () => {
  const { agent, requests, session } = fixture()
  const local = { name: 'local', description: 'Local test tool', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }
  const root = { role: 'system' as const, content: 'STALE_ROOT', sections: { memory: 'STALE_MEMORY' }, timestamp: 1,
    toolsAdded: [{ ...local, name: 'retired' }] }
  const delta = { role: 'system' as const, content: 'TOOL_UPDATE', sections: { guidance: 'TOOL_GUIDANCE' }, timestamp: 3,
    toolsAdded: [local], toolsRemoved: [{ name: 'retired' }] }
  await session.appendMessage(root)
  await session.appendMessage({ role: 'user', content: 'old request', timestamp: 2 })
  await session.appendMessage(delta)
  await session.appendMessage(fauxAssistantMessage('old answer'))
  await agent.prompt('first')
  await agent.prompt('retry')
  for (const { messages } of requests) {
    expect(messages[0]).toMatchObject({ role: 'system', content: 'SYSTEM_INSTRUCTION', toolsAdded: [{ name: 'retired' }] })
    expect(messages[1]).toMatchObject({ role: 'user', content: 'old request' })
    expect(messages[2]).toMatchObject(delta)
    expect(messages.filter((message: any) => message.role === 'system')).toHaveLength(2)
    expect(JSON.stringify(messages)).not.toContain('STALE_')
  }
  const history = (await session.buildContext()).messages
  expect(history.filter(message => message.role === 'system')).toEqual([root, delta])
  expect(JSON.stringify(history)).not.toContain('SYSTEM_INSTRUCTION')
})

it.each([true, false])('avoids spurious restored tool updates from schema key order when optimization=%s', async enabled => {
  vi.stubEnv('CAPCUT_PROMPT_CACHE_ENABLED', enabled ? '1' : '0')
  const session = new DurableSession(new InMemorySessionStorage())
  const previousSchema = { type: 'object', properties: { z: { type: 'number' }, a: { type: 'string' } } }
  const currentSchema = { properties: { a: { type: 'string' }, z: { type: 'number' } }, type: 'object' }
  await session.appendMessage({ role: 'system', content: 'Rules', timestamp: 1,
    toolsAdded: [{ name: 'bash', description: 'Execute commands', parameters: previousSchema }] } as any)
  const original = JSON.stringify((await session.buildContext()).messages)
  const requests: any[] = []
  const harness = new DurableAgentAdapter({ session, model, systemPrompt: 'Rules',
    models: { streamSimple: async (_model: unknown, context: any) => {
      requests.push(structuredClone(context))
      const message = fauxAssistantMessage('done')
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: message.stopReason, message } }, result: async () => message }
    } } as any,
    tools: [{ name: 'bash', label: 'Bash', description: 'Execute commands', parameters: currentSchema, execute: vi.fn() }] })
  await harness.prompt('run')
  expect(requests[0].messages.filter((message: any) => message.role === 'system')).toHaveLength(enabled ? 1 : 2)
  expect(JSON.stringify((await session.buildContext()).messages[0])).toBe(JSON.stringify(JSON.parse(original)[0]))
})

it.each([false, true])('distinguishes content-only projection from explicit history reset=%s for genuine tool changes', async resetHistory => {
  const session = new DurableSession(new InMemorySessionStorage())
  const parameters = { type: 'object', properties: {} }
  await session.appendMessage({ role: 'system', content: 'Rules', timestamp: 1,
    toolsAdded: [{ name: 'bash', description: 'Old behavior', parameters }] } as any)
  await session.appendMessage({ role: 'user', content: 'Old request', timestamp: 1 })
  await session.appendMessage(fauxAssistantMessage('old answer'))
  const requests: any[] = []
  const harness = new DurableAgentAdapter({ session, model, systemPrompt: 'Rules',
    models: { streamSimple: async (_model: unknown, context: any) => {
      requests.push(structuredClone(context))
      const message = fauxAssistantMessage('done')
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: message.stopReason, message } }, result: async () => message }
    } } as any,
    tools: [{ name: 'bash', label: 'Bash', description: 'New behavior', parameters, execute: vi.fn() }] })
  harness.on('context', context => ({ messages: context.messages.map((message: any) => ({ ...message })), resetHistory }))
  await harness.prompt('new request')
  const messages = requests[0].messages
  expect(messages.slice(0, 3).map((message: any) => message.role)).toEqual(resetHistory ? ['system', 'system', 'user'] : ['system', 'user', 'assistant'])
  const update = messages.findIndex((message: any, index: number) => index > 0 && message.role === 'system')
  expect(update).toBe(resetHistory ? 1 : 3)
  expect(messages[update].toolsAdded[0].description).toBe('New behavior')
})

it.each(['before', 'reject', 'resolve'] as const)('preserves a successful tool result when abort occurs %s projection', async mode => {
  const { agent, execute, session } = fixture()
  const entered = deferred()
  const projection = deferred<any>()
  let aborting: Promise<void> | undefined
  if (mode === 'before') execute.mockImplementationOnce(async () => {
    aborting = agent.abort()
    return { content: [{ type: 'text', text: 'SUCCESSFUL_SIDE_EFFECT' }] }
  })
  else execute.mockResolvedValueOnce({ content: [{ type: 'text', text: 'SUCCESSFUL_SIDE_EFFECT' }] })
  const hook = vi.fn(async () => { entered.resolve(); return projection.promise })
  agent.on('tool_result', hook)
  const run = agent.prompt('run')
  if (mode !== 'before') {
    await entered.promise
    aborting = agent.abort()
    if (mode === 'reject') projection.reject(new DOMException('projection cancelled', 'AbortError'))
    else projection.resolve({ content: [{ type: 'text', text: 'CANCELLED_PROJECTION' }], isError: true })
  }
  await run
  await aborting
  expect(hook).toHaveBeenCalledTimes(mode === 'before' ? 0 : 1)
  const result = (await session.buildContext()).messages.find(message => message.role === 'toolResult')
  expect(result).toMatchObject({ isError: false, content: [{ type: 'text', text: 'SUCCESSFUL_SIDE_EFFECT' }] })
})

it.each([false, true])('abort waits for pending initialization, including recovery failure=%s', async fail => {
  const { agent, session, requests } = fixture()
  const entered = deferred()
  const recovery = deferred<any>()
  vi.spyOn(session, 'buildContext').mockImplementationOnce(() => { entered.resolve(); return recovery.promise })
  const run = agent.prompt('run')
  const rejected = expect(run).rejects.toThrow(fail ? 'RECOVERY_FAILURE' : 'aborted')
  await entered.promise
  let settled = false
  const aborting = agent.abort().then(() => { settled = true })
  await Promise.resolve()
  expect(settled).toBe(false)
  await expect(agent.prompt('concurrent')).rejects.toThrow('busy')
  if (fail) recovery.reject(new Error('RECOVERY_FAILURE'))
  else recovery.resolve({ messages: [], thinkingLevel: 'off', model: null, activeToolNames: null })
  await rejected
  await aborting
  expect(settled).toBe(true)
  expect(requests).toHaveLength(0)
  expect((await agent.prompt('retry')).stopReason).toBe('stop')
})

it('surfaces a session append failure instead of letting Agent return success', async () => {
  const { agent, session } = fixture()
  vi.spyOn(session, 'appendMessage').mockRejectedValueOnce(new Error('PERSISTENCE_FAILURE'))
  await expect(agent.prompt('run')).rejects.toThrow('PERSISTENCE_FAILURE')
  await expect(agent.prompt('retry')).rejects.toThrow('PERSISTENCE_FAILURE')
  await agent.abort()
})

it('appends injected context once per version and keeps it in the durable transcript', async () => {
  const storage = new InMemorySessionStorage()
  const session = new DurableSession(storage)
  const requests: any[] = []
  const harness = new DurableAgentAdapter({
    session, model, systemPrompt: 'SYSTEM_INSTRUCTION',
    models: { streamSimple: async (_model: unknown, context: any) => {
      requests.push(structuredClone(context))
      const message = fauxAssistantMessage('done')
      return { async *[Symbol.asyncIterator]() { yield { type: 'done' as const, reason: message.stopReason, message } }, result: async () => message }
    } } as any,
    beforePrompt: async (messages) => {
      const content = messages.some(message => (message as any).role === 'custom' && (message as any).content === block) ? undefined : block
      return content ? { customType: 'editing-memory', content } : undefined
    }
  })
  let block = 'MEMORY_BLOCK_V1'
  await harness.prompt('first')
  await harness.prompt('second')
  block = 'MEMORY_BLOCK_V2'
  await harness.prompt('third')
  const injected = (index: number) => requests[index].messages.filter((message: any) => message.role === 'custom').map((message: any) => message.content)
  expect(injected(0)).toEqual(['MEMORY_BLOCK_V1'])
  expect(injected(1)).toEqual(['MEMORY_BLOCK_V1'])
  expect(injected(2)).toEqual(['MEMORY_BLOCK_V1', 'MEMORY_BLOCK_V2'])
  expect((await storage.findEntries('custom_message')).map(entry => ({ customType: entry.customType, content: entry.content, display: entry.display })))
    .toEqual([
      { customType: 'editing-memory', content: 'MEMORY_BLOCK_V1', display: false },
      { customType: 'editing-memory', content: 'MEMORY_BLOCK_V2', display: false }
    ])
})
