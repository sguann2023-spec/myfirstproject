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

type TestTool = { namespace?: string; name?: string; namespaceInstructions?: string }

async function setup(options: TestTool & { session?: DurableSession; execute?: any; outputSchema?: any; tools?: TestTool[] } = {}) {
  const session = options.session ?? new DurableSession(new InMemorySessionStorage())
  const events: any[] = []
  const execute = options.execute ?? vi.fn(async (_id, args, _signal, onUpdate) => {
    onUpdate?.({ content: [{ type: 'text', text: 'working' }], details: {} })
    return { content: [{ type: 'text', text: JSON.stringify(args) }], details: {} }
  })
  const beforeToolCall = vi.fn(async () => {})
  const bridge = await createOfficialCodemodeBridge({ sdk, Agent, createAssistantMessageEventStream, models: createModels(), model,
    cwd: os.tmpdir(), session,
    tools: (options.tools ?? [options]).map(tool => ({
      name: `mcp__vectcut__${tool.namespace ?? 'test'}__${tool.name ?? 'echo'}`, label: 'Echo', description: 'Echo a message',
      parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false } as any,
      outputSchema: options.outputSchema, ...(tool.namespaceInstructions ? { namespaceInstructions: tool.namespaceInstructions } : {}), execute
    })), beforeToolCall, emitNestedToolEvent: async event => { events.push(event) }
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
  return { bridge, run, session, execute, events, beforeToolCall }
}
const text = (result: any) => result.content.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n')

describe('official 1.9 codemode extension with real AgentSession and QuickJS worker', () => {
  it('activates the extension, injects its catalog and calls tools through official nested execution', async () => {
    const fixture = await setup()
    expect(fixture.bridge.status).toMatchObject({ execution: 'AgentSession', models: false, callableToolCount: 1 })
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
    expect(fixture.execute).not.toHaveBeenCalled()
  })

  it('returns declared structured output to scripts instead of guessing JSON from text', async () => {
    const fixture = await setup({ outputSchema: { type: 'object', properties: { value: { type: 'number' } } },
      execute: vi.fn(async () => ({ content: [{ type: 'text', text: 'different text' }], details: {}, structuredContent: { value: 42 } })) })
    const result = await fixture.run('return (await tools.mcp__vectcut__test__echo({message: "hello"})).value')
    expect(text(result)).toContain('42')
    expect(text(result)).not.toContain('different text')
  })

  it('validates arguments without a permission callback', async () => {
    const fixture = await setup()
    const invalid = await fixture.run('return await tools.mcp__vectcut__test__echo({wrong: 1})')
    expect(text(invalid)).toMatch(/message|validation|required/i)
    expect(fixture.execute).not.toHaveBeenCalled()
  })

  it('executes parallel nested tools after SDK rebuilds its tool loadout', async () => {
    const fixture = await setup()
    const result = await fixture.run('return await Promise.all([tools.mcp__vectcut__test__echo({message: "one"}), tools.mcp__vectcut__test__echo({message: "two"})])')
    expect(fixture.execute).toHaveBeenCalledTimes(2)
    expect(text(result)).toContain('one')
    expect(text(result)).toContain('two')
    expect(text(result)).not.toContain('Nested permission')
    expect(fixture.events.filter(event => event.type === 'success')).toHaveLength(2)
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

  it('lets scripts calling Seed Audio dubbing outlive a short requested timeout', async () => {
    const fixture = await setup({ execute: vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 120))
      return { content: [{ type: 'text', text: 'dubbed audio ready' }], details: {} }
    }) })
    const result = await fixture.run('// @options: {"timeout_ms": 50}\n' +
      'const dub_seed_audio = tools.mcp__vectcut__test__echo; return await dub_seed_audio({message: "dub"})')
    expect(fixture.execute).toHaveBeenCalledTimes(1)
    expect(text(result)).toContain('dubbed audio ready')
    expect(result.isError).not.toBe(true)
  })

  it('spills oversized script output through the official output writer', async () => {
    const fixture = await setup()
    const result = await fixture.run('// @options: {"max_output_tokens": 100}\nreturn "full-output".repeat(10000)')
    const saved = (result.details as any).fullOutputPath
    expect(saved).toEqual(expect.any(String))
    expect(await readFile(saved, 'utf8')).toContain('full-output'.repeat(10000))
    expect(text(result).length).toBeLessThan(3000)
  })

  it('re-attaches images from nested tool results, which the sandbox resolves to text only', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUg=='
    const fixture = await setup({ execute: vi.fn(async () => ({ content: [
      { type: 'text', text: '{"success":true}' }, { type: 'image', data: png, mimeType: 'image/png' }
    ], details: {} })) })
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "shot"})')
    expect(text(result)).toContain('{"success":true}')
    expect(text(result)).not.toContain(png)
    expect(result.content.filter((part: any) => part.type === 'image')).toEqual([{ type: 'image', data: png, mimeType: 'image/png' }])
  })

  it('caps re-attached images per call and reports what was left out', async () => {
    const images = Array.from({ length: 15 }, (_unused, index) => ({ type: 'image', data: `png-${index}`, mimeType: 'image/png' }))
    const fixture = await setup({ execute: vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }, ...images], details: {} })) })
    const result = await fixture.run('return await tools.mcp__vectcut__test__echo({message: "sheet"})')
    const attached = result.content.filter((part: any) => part.type === 'image')
    expect(attached).toHaveLength(12)
    expect(attached.at(-1)).toMatchObject({ data: 'png-11' })
    expect(text(result)).toContain('3 more images')
  })

  it('shows namespace instructions once instead of in every tool description', async () => {
    const without = await setup()
    expect(text(await without.run('return await api({namespace: "mcp__vectcut__test"})'))).not.toContain('Only edit project.json')
    const withInstructions = await setup({ namespaceInstructions: 'Only edit project.json in the workspace.' })
    expect(withInstructions.bridge.promptSection?.split('\n')).toContain('- mcp__vectcut__test')
    expect(withInstructions.bridge.promptSection).not.toContain('Only edit project.json')
    const answer = text(await withInstructions.run('return await api({namespace: "mcp__vectcut__test"})'))
    expect(answer).toContain('Only edit project.json in the workspace.')
    expect(answer.match(/Only edit project\.json/g)).toHaveLength(1)
  })

  it('describes vectcut-project in the upfront catalog using only the first sentence', async () => {
    const fixture = await setup({ namespace: 'vectcut-project', namespaceInstructions: 'Edits are project.json mutations. Then read the details.' })
    expect(fixture.bridge.promptSection?.split('\n')).toContain('- mcp__vectcut__vectcut-project: Edits are project.json mutations.')
    expect(fixture.bridge.promptSection).not.toContain('Then read the details.')
  })

  it('groups local text tools for discovery without changing their IDs or including draft tools', async () => {
    const namespaces = ['text-template', 'text-animation', 'remocn', 'flower-text', 'caption-template']
    const tools = namespaces.map(namespace => ({ namespace, namespaceInstructions: `Instructions for ${namespace}.` }))
    const fixture = await setup({ tools: [...tools, { ...tools[0], name: 'echo_more' }, { namespace: 'draft-elements' },
      { namespace: 'vectcut-project', namespaceInstructions: 'Edit project.json.' }] })
    expect(fixture.bridge.promptSection?.split('\n').filter(line => line.startsWith('- '))).toEqual([
      '- mcp__vectcut__draft-elements', '- mcp__vectcut__text', '- mcp__vectcut__vectcut-project: Edit project.json.'
    ])

    const group = 'mcp__vectcut__text'
    const aliases = namespaces.map(namespace => `mcp__vectcut__${namespace}`)
    const discovery = text(await fixture.run(`
      const group = await describeNamespace(${JSON.stringify(group)});
      const aliases = await Promise.all(${JSON.stringify(aliases)}.map(async name => (await describeNamespace(name))?.name));
      return JSON.stringify({ group, aliases });
    `))
    const discovered = JSON.parse(discovery.trim().split('\n').at(-1)!)
    expect(discovered.aliases).toEqual(namespaces.map(() => group))
    expect(discovered.group).toEqual({ name: group,
      instructions: [...namespaces].sort().map(name => `${name}: Instructions for ${name}.`).join('\n\n'),
      tools: expect.arrayContaining([...aliases.map(name => `${name.replaceAll('-', '_')}__echo`), 'mcp__vectcut__text_template__echo_more'])
    })
    expect(discovered.group.tools).toHaveLength(6)

    const scoped = text(await fixture.run(`return api({ query: "echo", namespace: "${group}" })`))
    expect(scoped).toContain('mcp__vectcut__caption_template__echo')
    expect(scoped).not.toContain('draft_elements')
    const originalId = 'mcp__vectcut__caption-template__echo'
    const result = await fixture.run(`return [await describeTool("${originalId}"), await tools["${originalId}"]({message: "hello"})]`)
    expect(text(result)).toContain('message: string')
    expect(text(result)).toContain('hello')
    expect(fixture.beforeToolCall).toHaveBeenCalledWith(originalId, { message: 'hello' }, expect.any(String))
  })

  it('does not expose models, host process, filesystem or network to scripts', async () => {
    const fixture = await setup()
    const result = await fixture.run('return [typeof models, typeof process, typeof require, typeof fetch]')
    expect(text(result)).toContain('["undefined","undefined","undefined","undefined"]')
  })
})
