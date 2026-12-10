import { afterEach, describe, expect, it, vi } from 'vitest'
import os from 'node:os'
import { readFile } from 'node:fs/promises'
import * as sdk from '@earendil-works/pi-coding-agent'
import { Agent } from '@earendil-works/pi-agent-core'
import { createModels, createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { DurableSession, InMemorySessionStorage } from '../harness/durable-session'
import { createOfficialCodemodeBridge } from '../harness/official-codemode'

const model = { id: 'local', provider: 'test', api: 'openai-completions', name: 'Local',
  input: ['text'], reasoning: false, baseUrl: 'http://127.0.0.1', contextWindow: 8192, maxTokens: 64,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as any
const bridges: Awaited<ReturnType<typeof createOfficialCodemodeBridge>>[] = []
afterEach(() => { for (const bridge of bridges.splice(0)) bridge.dispose() })

async function setup(options: { permission?: any; session?: DurableSession; execute?: any; outputSchema?: any } = {}) {
  const session = options.session ?? new DurableSession(new InMemorySessionStorage())
  const events: any[] = []
  const execute = options.execute ?? vi.fn(async (_id, args, _signal, onUpdate) => {
    onUpdate?.({ content: [{ type: 'text', text: 'working' }], details: {} })
    return { content: [{ type: 'text', text: JSON.stringify(args) }], details: {} }
  })
  const bridge = await createOfficialCodemodeBridge({ sdk, Agent, createAssistantMessageEventStream, models: createModels(), model,
    cwd: os.tmpdir(), session, canUseTool: options.permission,
    tools: [{ name: 'mcp__vectcut__test__echo', label: 'Echo', description: 'Echo a message',
      parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false } as any,
      outputSchema: options.outputSchema, execute }], beforeToolCall: async () => {}, emitNestedToolEvent: async event => { events.push(event) }
  })
  bridges.push(bridge)
  let count = 0
  const run = async (code: string, signal?: AbortSignal, callId?: string) => {
    const id = callId ?? `script-${++count}`
    await session.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id, name: 'codemode', arguments: { code } }],
      model: 'local', provider: 'test', api: 'openai-completions', stopReason: 'toolUse', timestamp: Date.now(),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
    } as any)
    return bridge.tool.execute(id, { code }, signal)
  }
  return { bridge, run, session, execute, events }
}
const text = (result: any) => result.content.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n')

describe('official 1.9 codemode extension with real AgentSession and QuickJS worker', () => {
  it('activates the extension, injects its catalog and calls tools through official nested execution', async () => {
    const fixture = await setup()
    expect(fixture.bridge.status).toMatchObject({ execution: 'AgentSession', models: false, callableToolCount: 1 })
    expect(fixture.bridge.promptSection).toContain('mcp__vectcut__test')
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "hello"})')
    expect(text(result)).toContain('Script completed')
    expect(text(result)).toContain('hello')
    expect(fixture.execute).toHaveBeenCalledTimes(1)
    expect(fixture.events.map(event => event.type)).toEqual(['start', 'update', 'success'])
    expect(new Set(fixture.events.map(event => event.toolCallId)).size).toBe(1)
    expect(fixture.events[0].toolCallId).toBe('script-1/1')
  })

  it('uses official discovery schemas, not a host-copied discovery implementation', async () => {
    const fixture = await setup()
    const result = await fixture.run('return await describeTool("mcp__vectcut__test__echo")')
    expect(text(result)).toContain('message')
    expect(text(result)).toContain('string')
    expect(text(await fixture.run('return await api({query: "echo"})'))).toContain('echo')
    expect(text(await fixture.run('return await api("mcp__vectcut__test")'))).toContain('echo')
    expect(fixture.execute).not.toHaveBeenCalled()
  })

  it('returns declared structured output to scripts instead of guessing JSON from text', async () => {
    const fixture = await setup({ outputSchema: { type: 'object', properties: { value: { type: 'number' } } },
      execute: vi.fn(async () => ({ content: [{ type: 'text', text: 'different text' }], details: {}, structuredContent: { value: 42 } })) })
    const result = await fixture.run('return (await tools.mcp__vectcut__test__echo({message: "hello"})).value')
    expect(text(result)).toContain('42')
    expect(text(result)).not.toContain('different text')
  })

  it('blocks denied calls and validates arguments before invoking the MCP implementation', async () => {
    const permission = vi.fn(async () => ({ behavior: 'deny', message: 'Permission denied by host' }))
    const fixture = await setup({ permission })
    const denied = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "hello"})')
    expect(denied).toHaveProperty('isError', true)
    expect(text(denied)).toContain('Permission denied by host')
    expect(permission).toHaveBeenCalledTimes(1)
    expect(fixture.execute).not.toHaveBeenCalled()
    const invalid = await fixture.run('return await tools.mcp__vectcut__test__echo({wrong: 1})')
    expect(invalid).toHaveProperty('isError', true)
    expect(fixture.execute).not.toHaveBeenCalled()
  })

  it('applies approved argument updates with the official nested call id', async () => {
    const permission = vi.fn(async () => ({ behavior: 'allow', updatedInput: { message: 'approved' } }))
    const fixture = await setup({ permission })
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "original"})')
    expect(text(result)).toContain('approved')
    expect(permission.mock.calls[0][2]).toMatchObject({ toolUseID: 'script-1/1' })
    expect(fixture.execute.mock.calls[0][1]).toEqual({ message: 'approved' })
  })

  it('preserves arguments when automatic approval returns the original input object', async () => {
    const fixture = await setup({ permission: vi.fn(async (_name, args) => ({ behavior: 'allow', updatedInput: args })) })
    expect(text(await fixture.run('return await tools.mcp__vectcut__test__echo({message: "original"})'))).toContain('original')
    expect(fixture.execute.mock.calls[0][1]).toEqual({ message: 'original' })
  })

  it('cancels pending permission on the nested sandbox timeout without aborting the parent', async () => {
    const controller = new AbortController()
    let permissionSignal: AbortSignal | undefined
    const permission = vi.fn((_name, _args, context) => new Promise((_resolve, reject) => {
      permissionSignal = context.signal
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
    }))
    const fixture = await setup({ permission })
    const result = await fixture.run('// @options: {"timeout_ms": 500}\nreturn await tools.mcp__vectcut__test__echo({message: "wait"})', controller.signal)
    expect(result).toHaveProperty('isError', true)
    expect(permission).toHaveBeenCalledTimes(1)
    expect(permissionSignal?.aborted).toBe(true)
    expect(controller.signal.aborted).toBe(false)
    expect(fixture.execute).not.toHaveBeenCalled()
    expect(fixture.events.at(-1)?.type).toBe('error')
    expect((result.details as any).nestedCalls).toMatchObject({ complete: true, calls: [{ id: 'script-1/1', status: 'error' }] })
    const next = await fixture.run('return 42')
    expect((next.details as any).nestedCalls).toBeUndefined()
  })

  it('cancels a pending host permission check with the caller signal and never executes the MCP tool', async () => {
    const controller = new AbortController()
    const permission = vi.fn(async (_name, _args, context) => {
      expect(context.signal.aborted).toBe(false)
      controller.abort()
      context.signal.throwIfAborted()
    })
    const fixture = await setup({ permission })
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "hello"})', controller.signal)
    expect(result).toHaveProperty('isError', true)
    expect(permission).toHaveBeenCalledTimes(1)
    expect(permission.mock.calls[0][2].signal.aborted).toBe(true)
    expect(fixture.execute).not.toHaveBeenCalled()
  })

  it('persists successful store writes and restores them into a new execution session', async () => {
    const first = await setup()
    expect(text(await first.run('store("answer", {value: 42}); return load("answer")'))).toContain('42')
    expect((await first.session.getBranch()).some(entry => entry.type === 'custom' && entry.customType === 'codemode-store')).toBe(true)
    const second = await setup({ session: first.session })
    expect(text(await second.run('return load("answer")'))).toContain('42')
    await second.run('store("answer", {value: 99}); throw new Error("failed")')
    expect(text(await second.run('return load("answer")'))).toContain('42')
  })

  it('restores store across a compaction-bounded context and excludes sibling branches', async () => {
    const first = await setup()
    await first.run('store("answer", 42)')
    const fork = await first.session.getLeafId()
    await first.run('store("answer", 99)')
    await first.session.moveTo(fork)
    await first.session.appendCompaction('summary', undefined, 100, undefined, false, undefined, [])
    expect((await first.session.getBranch()).some(entry => entry.type === 'custom')).toBe(false)
    const restored = await setup({ session: first.session })
    expect(text(await restored.run('return load("answer")'))).toContain('42')
    expect(text(await restored.run('return load("answer")'))).not.toContain('99')
  })

  it('finalizes parent records and usage through the official lifecycle, including reused ids', async () => {
    const usage = { input: 3, output: 2, cacheRead: 1, cacheWrite: 0, totalTokens: 6,
      cost: { input: 0.3, output: 0.2, cacheRead: 0.1, cacheWrite: 0, total: 0.6 } }
    const fixture = await setup({ execute: vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }], details: {}, usage })) })
    const first = await fixture.run('await tools.mcp__vectcut__test__echo({message: "one"}); return await tools.mcp__vectcut__test__echo({message: "two"})', undefined, 'reused')
    expect(first.usage).toMatchObject({ input: 6, output: 4, cacheRead: 2, totalTokens: 12 })
    expect((first.details as any).nestedCalls).toMatchObject({ complete: true, calls: [{ id: 'reused/1', status: 'ok' }, { id: 'reused/2', status: 'ok' }] })
    const empty = await fixture.run('return 42', undefined, 'reused')
    expect(empty.usage).toBeUndefined()
    expect((empty.details as any).nestedCalls).toBeUndefined()
    const next = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "three"})', undefined, 'reused')
    expect(next.usage).toEqual(usage)
    expect((next.details as any).nestedCalls.calls).toHaveLength(1)
    expect(fixture.events.filter(event => event.type === 'start').map(event => event.toolCallId)).toEqual(['reused/1', 'reused/2', 'reused/1'])
  })

  it('cancels nested MCP execution and terminates a CPU-bound script without a fallback', async () => {
    const controller = new AbortController()
    const execute = vi.fn(async (_id, _args, signal: AbortSignal) => {
      controller.abort()
      signal.throwIfAborted()
    })
    const fixture = await setup({ execute })
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "cancel"})', controller.signal)
    expect(result).toHaveProperty('isError', true)
    expect(fixture.events.at(-1).type).toBe('error')
    const timeout = await fixture.run('// @options: {"timeout_ms": 50}\nwhile (true) {}')
    expect(timeout).toHaveProperty('isError', true)
    expect(text(timeout)).toMatch(/timed out|timeout/i)
  })

  it('spills oversized script output through the official output writer', async () => {
    const fixture = await setup()
    const result = await fixture.run('// @options: {"max_output_tokens": 100}\nreturn "full-output".repeat(10000)')
    const saved = (result.details as any).fullOutputPath
    expect(saved).toEqual(expect.any(String))
    expect(await readFile(saved, 'utf8')).toContain('full-output'.repeat(10000))
    expect(text(result).length).toBeLessThan(3000)
  })

  it('does not expose models, host process, filesystem or network to scripts', async () => {
    const fixture = await setup()
    const result = await fixture.run('return [typeof models, typeof process, typeof require, typeof fetch]')
    expect(text(result)).toContain('["undefined","undefined","undefined","undefined"]')
  })
})
