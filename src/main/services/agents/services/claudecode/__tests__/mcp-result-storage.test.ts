import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DurableAgentAdapter, InMemorySessionStorage, DurableSession } from '../harness/pi-runtime'
import { preserveMcpResult, projectMcpArtifactForContext } from '../harness/mcp-result-storage'
import { buildInlineToolResultPayload } from '../harness/tool-result-payload'

describe('MCP result preservation', () => {
  it('keeps full JSON and billing while saving a readable artifact', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'mcp-results-'))
    try {
      const payload = { billing: { total_consumed_points: 2 }, data: { aweme_list: [
        { aweme_id: '1', desc: 'x'.repeat(40 * 1024) }
      ] } }
      const text = JSON.stringify(payload)
      const result = await preserveMcpResult({ content: [{ type: 'text', text }] }, directory)
      expect(result.content).toEqual([{ type: 'text', text }])
      const details = result.details as any
      expect(details.billing.total_consumed_points).toBe(2)
      expect(JSON.parse(await readFile(details.artifact.file_path, 'utf8'))).toEqual(payload)
      expect(buildInlineToolResultPayload(result)).toMatchObject({
        structuredContent: { billing: { total_consumed_points: 2 } }
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('omits image base64 from inline tool result payloads', () => {
    const payload = buildInlineToolResultPayload({
      content: [
        { type: 'text', text: 'preview saved to workspace' },
        { type: 'image', data: 'a'.repeat(40 * 1024), mimeType: 'image/png' }
      ]
    }) as any

    expect(payload.content[1]).toMatchObject({
      type: 'image',
      mimeType: 'image/png',
      inlineImage: true
    })
    expect(payload.content[1].data).toContain('image base64 omitted')
    expect(payload.content[1].data).not.toContain('aaaa')
  })

  it.each(['image', 'base64-json', 'structured-image'] as const)('keeps image blocks inline and out of the artifact for %s', async kind => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'mcp-results-'))
    try {
      const base64 = 'a'.repeat(40 * 1024)
      const original = kind === 'image'
        ? { content: [{ type: 'image', data: base64, mimeType: 'image/png' }] }
        : kind === 'base64-json'
          ? { content: [{ type: 'text', text: JSON.stringify({ image_base64: base64 }) }] }
          : { content: [{ type: 'text', text: 'image created' }], structuredContent: {
            image_base64: base64, billing: { total_consumed_points: 2 }
          } }
      const preserved = await preserveMcpResult(original, directory)
      // Raw results remain available to nested Codemode scripts.
      expect(preserved.content).toBe(original.content)
      const details = preserved.details as any
      if (kind === 'image') {
        // 图片本身不算体积：没有可落盘的非图片内容，就不该产生 artifact。
        expect(details?.artifact).toBeUndefined()
        expect(projectMcpArtifactForContext(preserved, directory)).toBeUndefined()
        return
      }
      const projected = projectMcpArtifactForContext(preserved, directory)!
      const pointer = projected.content[0] as { type: 'text'; text: string }
      expect(pointer.type).toBe('text')
      const reference = JSON.parse(pointer.text)
      expect(reference.offloaded).toBe(true)
      expect(reference.artifact.file_path).toBe(details.artifact.file_path)
      expect(projected.details.artifact).toEqual(reference.artifact)
      const saved = JSON.parse(await readFile(reference.artifact.file_path, 'utf8'))
      if (kind === 'base64-json') {
        expect(saved.image_base64).toBe(base64)
      } else {
        expect(saved.structuredContent.image_base64).toBe(base64)
      }
      if (kind === 'structured-image') {
        expect(projected.details.billing).toEqual({ total_consumed_points: 2 })
        expect(projected.details).not.toHaveProperty('image_base64')
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('offloads large non-image results with a pointer and no base64 anywhere', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'mcp-results-'))
    try {
      const base64 = 'b'.repeat(40 * 1024)
      const original = {
        content: [
          { type: 'text', text: JSON.stringify({ rows: Array.from({ length: 400 }, (_, id) => ({ id, desc: 'x'.repeat(120) })) }) },
          { type: 'image', data: base64, mimeType: 'image/jpeg' }
        ]
      }
      const preserved = await preserveMcpResult(original, directory)
      const projected = projectMcpArtifactForContext(preserved, directory)!
      expect(projected.content).toHaveLength(2)
      expect(projected.content[1]).toEqual({ type: 'image', data: base64, mimeType: 'image/jpeg' })
      const saved = await readFile((preserved.details as any).artifact.file_path, 'utf8')
      expect(saved).not.toContain(base64)
      expect(saved).toContain('image base64 omitted from artifact')
      expect(JSON.parse(saved).content[1].data).toContain('omitted')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('keeps the whole result inline when offloading is disabled', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'mcp-results-'))
    try {
      const text = JSON.stringify({ rows: Array.from({ length: 400 }, (_, id) => ({ id, desc: 'x'.repeat(120) })) })
      const original = { content: [{ type: 'text', text }] }
      const preserved = await preserveMcpResult(original, directory, { offload: false })
      expect(preserved.content).toBe(original.content)
      expect(preserved.details).toBeUndefined()
      expect(projectMcpArtifactForContext(preserved, directory)).toBeUndefined()
      expect(await readdir(directory)).toEqual([])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('leaves small images and results unchanged when no local artifact exists', async () => {
    const original = { content: [{ type: 'image', data: 'YWJj', mimeType: 'image/png' }] }
    const preserved = await preserveMcpResult(original, '/unused')
    expect(projectMcpArtifactForContext(preserved, '/unused')).toBeUndefined()
    expect(preserved.content).toBe(original.content)
    expect(projectMcpArtifactForContext({ details: {
      artifact: { file_path: '/remote/result.json', bytes: 20000 }
    } }, '/unused')).toBeUndefined()
  })

  it('projects tool results before Pi persists them and keeps images in the model context', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'mcp-results-'))
    try {
      const base64 = 'a'.repeat(40 * 1024)
      const original = {
        content: [
          { type: 'text', text: JSON.stringify({ rows: Array.from({ length: 400 }, (_, id) => ({ id, desc: 'x'.repeat(120) })) }) },
          { type: 'image', data: base64, mimeType: 'image/png' }
        ]
      }
      const session = new DurableSession(new InMemorySessionStorage())
      const requests: string[] = []
      const model = { id: 'test', provider: 'test', api: 'openai-completions' }
      const harness = new DurableAgentAdapter({
        session, model,
        models: { streamSimple: async (_model: unknown, context: unknown) => {
          requests.push(JSON.stringify(context))
          const first = requests.length === 1
          const assistant = {
            role: 'assistant', api: 'openai-completions', provider: 'test', model: 'test', timestamp: Date.now(),
            stopReason: first ? 'toolUse' : 'stop',
            content: first ? [{ type: 'toolCall', id: 'call-1', name: 'mcp__test__image', arguments: {} }]
              : [{ type: 'text', text: 'done' }],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
          }
          return {
            async *[Symbol.asyncIterator]() { yield { type: 'done', reason: assistant.stopReason, message: assistant } },
            result: async () => assistant
          }
        } },
        tools: [{ name: 'mcp__test__image', description: 'test', parameters: { type: 'object', properties: {} },
          execute: async () => preserveMcpResult(original, directory) }]
      } as any)
      harness.on('tool_result', context => projectMcpArtifactForContext(context, directory))
      await harness.prompt('inspect')
      expect(requests).toHaveLength(2)
      expect(requests[1]).toContain('offloaded')
      // 图片必须留在模型上下文里，而不是让模型去 artifact 里翻 base64。
      expect(requests[1]).toContain(base64)
      const context = await session.buildContext()
      expect(JSON.stringify(context)).toContain(base64)
      const toolResult = context.messages.find(message => message.role === 'toolResult') as any
      expect(toolResult.toolCallId).toBe('call-1')
      expect(toolResult.toolName).toBe('mcp__test__image')
      expect(toolResult.isError).toBe(false)
      const saved = await readFile(toolResult.details.artifact.file_path, 'utf8')
      expect(saved).not.toContain(base64)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
