import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DurableAgentAdapter, InMemorySessionStorage, DurableSession } from '../harness/pi-runtime'
import { applyCompactedImageResults, buildImageInputGuidance, normalizeReadImageContext, offloadHistoricalToolImages } from '../harness/read-image-context'

const base64 = Buffer.from('original image bytes').toString('base64')
const imageResult = (id = 'image-1', toolName = 'ReadImageAsContent'): Extract<AgentMessage, { role: 'toolResult' }> => ({
  role: 'toolResult', toolCallId: id, toolName, isError: false, timestamp: 1,
  content: [{ type: 'text', text: 'Loaded image' }, { type: 'image', data: base64, mimeType: 'image/png' }],
  details: { source: 'data-url', mimeType: 'image/png', byteLength: 20 }
})
const assistant = (
  stopReason: Extract<AgentMessage, { role: 'assistant' }>['stopReason'] = 'stop',
  content: Extract<AgentMessage, { role: 'assistant' }>['content'] = [{ type: 'text', text: 'image described' }]
): Extract<AgentMessage, { role: 'assistant' }> => ({
  role: 'assistant', stopReason, content, api: 'openai-completions', provider: 'test', model: 'test', timestamp: 1,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
})
const nextUser = { role: 'user' as const, content: 'next task', timestamp: 2 }
let directory: string
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), 'read-image-context-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

it('guides text-only models to discover image understanding for user image references', () => {
  const guidance = buildImageInputGuidance(false)
  expect(guidance).toContain('image-understand / inspect_image via codemode')
  expect(guidance).toContain('image set to that path or URL')
  expect(guidance).toContain('question set to the visual question')
  expect(guidance).toContain('file://')
  expect(guidance).toContain('Do not use Read, ReadImageAsContent, shell commands, or base64')
  expect(buildImageInputGuidance(true)).toBe('')
})

it('offloads historical tool images without touching the current batch or user attachment', async () => {
  const dataUrl = `data:image/png;base64,${base64}`
  const call = assistant('toolUse', [{ type: 'toolCall', name: 'ReadImageAsContent', id: 'old', arguments: { data_url: dataUrl } }])
  const old = imageResult('old')
  const recent = imageResult('recent', 'codemode')
  const user = { role: 'user' as const, content: [{ type: 'image' as const, data: base64, mimeType: 'image/png' }], timestamp: 2 }
  const messages = [call, old, user, recent]
  const refs = await offloadHistoricalToolImages(messages, directory)
  const [rewritten, retired, attachment, kept] = applyCompactedImageResults(messages, refs)
  expect(kept).toBe(recent)
  expect(attachment).toBe(user)
  const file = refs.old.images[0].file
  expect(retired).toMatchObject({ content: [old.content[0], { type: 'text', text: expect.stringContaining(file) }] })
  expect(rewritten).toMatchObject({ content: [{ arguments: { data_url: file } }] })
  expect(call.content[0]).toMatchObject({ arguments: { data_url: dataUrl } })
  expect(old.content[1]).toMatchObject({ data: base64 })
  expect(await readFile(file)).toEqual(Buffer.from(base64, 'base64'))
})

it.each(['ReadImageAsContent', 'builtin_ReadImageAsContent', 'Read', 'builtin_Read'])(
  'keeps the %s request prefix unchanged across turns while under budget', async toolName => {
    const call = assistant('toolUse', [{ type: 'toolCall', name: toolName, id: 'image-1',
      arguments: { data_url: `data:image/png;base64,${base64}` } }])
    const history = [call, imageResult('image-1', toolName)]
    const first = normalizeReadImageContext(history)
    expect(first).toEqual(history)
    for (const reason of ['stop', 'toolUse', 'length', 'error', 'aborted'] as const) {
      const next = normalizeReadImageContext(structuredClone([...history, assistant(reason), nextUser]))
      expect(JSON.stringify(next.slice(0, history.length))).toBe(JSON.stringify(first))
    }
    expect(await readdir(directory)).toEqual([])
  }
)

it('keeps the read image in consecutive Pi model calls without rewriting session history', async () => {
  const session = new DurableSession(new InMemorySessionStorage())
  const requests: Array<{ messages: unknown[] }> = []
  const harness = new DurableAgentAdapter({
    session, model: { id: 'test', provider: 'test', api: 'openai-completions' },
    models: { streamSimple: async (_model: unknown, context: { messages: unknown[] }) => {
      requests.push(JSON.parse(JSON.stringify(context)))
      const message = requests.length === 1
        ? assistant('toolUse', [{ type: 'toolCall', id: 'image-1', name: 'ReadImageAsContent', arguments: {} }]) : assistant()
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: message.stopReason, message } }, result: async () => message }
    } },
    tools: [{ name: 'ReadImageAsContent', description: 'test', parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: imageResult().content, details: imageResult().details }) }]
  } as any)
  harness.on('context', context => ({ messages: normalizeReadImageContext(context.messages) }))
  await harness.prompt('look at this image')
  expect(JSON.stringify(requests[1].messages)).toContain(base64)
  await harness.prompt('follow up')
  expect(requests[2].messages.slice(0, requests[1].messages.length)).toEqual(requests[1].messages)
  expect(JSON.stringify(await session.buildContext())).toContain(base64)
})

it.each(['array', 'envelope', 'encoded-envelope'] as const)('repairs %s image results restored as canonical JSON text', format => {
  const raw = imageResult('image-1', 'builtin_Read')
  const envelope = JSON.stringify({ content: raw.content, details: raw.details })
  const text = format === 'array' ? JSON.stringify(raw.content) : format === 'envelope' ? envelope : JSON.stringify(envelope)
  const restored = { ...raw, content: [{ type: 'text' as const, text }] }
  const first = normalizeReadImageContext([restored])
  expect(first[0]).toEqual(raw)
  const next = normalizeReadImageContext(structuredClone([restored, assistant(), nextUser]))
  expect(next[0]).toEqual(first[0])
  expect(restored.content[0].text).toBe(text)
})

it('does not reinterpret unrelated tool JSON, failed reads or invalid image placeholders', () => {
  const raw = imageResult('other', 'UnrelatedTool')
  const other = { ...raw, content: [{ type: 'text' as const, text: JSON.stringify(raw.content) }] }
  const failed = { ...other, toolName: 'Read', isError: true }
  const placeholder = { ...imageResult(), content: [{ type: 'text' as const, text: JSON.stringify([
    { type: 'image', data: '[image base64 omitted]', mimeType: 'image/png' }
  ]) }] }
  const output = normalizeReadImageContext([other, failed, placeholder, assistant()])
  expect(output[0]).toBe(other)
  expect(output[1]).toBe(failed)
  expect(output[2]).toBe(placeholder)
})
