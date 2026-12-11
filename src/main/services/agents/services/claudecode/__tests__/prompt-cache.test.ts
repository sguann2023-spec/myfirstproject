import { afterEach, describe, expect, it, vi } from 'vitest'
import { isPromptCacheOptimizationEnabled, normalizePiToolSchemas, normalizePiHistoryToolSchemas, normalizePromptCachePayload, promptCachePayloadSummary, promptCacheUsageSummary } from '../harness/prompt-cache'

afterEach(() => vi.unstubAllEnvs())

describe('Reusable input across providers', () => {
  it('has a provider-independent rollback switch with legacy compatibility', () => {
    expect(isPromptCacheOptimizationEnabled()).toBe(true)
    vi.stubEnv('CAPCUT_GPT_SOL_CACHE_ENABLED', '0')
    expect(isPromptCacheOptimizationEnabled()).toBe(false)
    vi.stubEnv('CAPCUT_PROMPT_CACHE_ENABLED', '1')
    expect(isPromptCacheOptimizationEnabled()).toBe(true)
    vi.stubEnv('CAPCUT_PROMPT_CACHE_ENABLED', 'off')
    expect(isPromptCacheOptimizationEnabled()).toBe(false)
  })

  it('canonicalizes equivalent schemas and tool order without changing originals', () => {
    const first = [{ type: 'function', function: { name: 'z', parameters: { type: 'object', properties: { b: { type: 'number' }, a: { type: 'string' } }, required: ['b', 'a'] } } },
      { function: { name: 'a' }, type: 'function' }]
    const second = [{ type: 'function', function: { name: 'a' } },
      { function: { parameters: { required: ['b', 'a'], properties: { a: { type: 'string' }, b: { type: 'number' } }, type: 'object' }, name: 'z' }, type: 'function' }]
    const original = JSON.stringify(first)
    const left = { tools: first }, right = { tools: second }
    normalizePromptCachePayload(left); normalizePromptCachePayload(right)
    expect(JSON.stringify(left)).toBe(JSON.stringify(right))
    expect(JSON.stringify(first)).toBe(original)
    expect(left.tools).toEqual(expect.arrayContaining(first))
  })

  it('preserves Anthropic breakpoint positions and native/deferred anchors', () => {
    const tools = [{ name: 'z', input_schema: { type: 'object' } },
      { type: 'bash_20250124', name: 'bash' },
      { name: 'a', input_schema: { type: 'object' }, cache_control: { type: 'ephemeral', ttl: '1h' } },
      { name: '__pi_deferred_placeholder__', defer_loading: true }]
    const original = JSON.stringify(tools)
    const payload = { tools }
    normalizePromptCachePayload(payload)
    expect(payload.tools.map(tool => tool.name)).toEqual(['a', 'bash', 'z', '__pi_deferred_placeholder__'])
    expect(payload.tools[0]).not.toHaveProperty('cache_control')
    expect(payload.tools[2].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(JSON.stringify(tools)).toBe(original)
  })

  it('normalizes live and restored tool schemas before PI comparison while preserving validation metadata and execution', () => {
    const kind = Symbol.for('TypeBox.Kind')
    const execute = vi.fn()
    const parameters = { type: 'object', properties: { z: { type: 'number', [kind]: 'Number' }, a: { type: 'string', [kind]: 'String' } }, [kind]: 'Object' }
    const tool = { name: 'bash', parameters, execute }
    const [current] = normalizePiToolSchemas([tool])
    const history = [{ role: 'system', content: 'Rules', toolsAdded: [{ name: 'bash', parameters: { properties: { a: { type: 'string' }, z: { type: 'number' } }, type: 'object' } }] },
      { role: 'user', content: 'Do the task' }]
    const normalized = normalizePiHistoryToolSchemas(history)
    expect(JSON.stringify(current.parameters)).toBe(JSON.stringify(normalized[0].toolsAdded![0].parameters))
    expect((current.parameters as any)[kind]).toBe('Object')
    expect((current.parameters as any).properties.a[kind]).toBe('String')
    expect(current.execute).toBe(execute)
    expect(Object.keys(parameters.properties)).toEqual(['z', 'a'])
    expect(normalized[1]).toBe(history[1])
  })

  it('keeps the complete large multimodal history before the dynamic suffix', () => {
    const history = [{ role: 'system', content: 'Static policy' },
      { role: 'user', content: [{ type: 'text', text: 'a'.repeat(2_000_000) }, { type: 'image_url', image_url: { url: 'data:image/png;base64,original' } }] },
      { role: 'assistant', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"path":"original"}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: 'Unmodified result' }]
    const payload = { messages: history }
    normalizePromptCachePayload(payload, '# Current environment\n- Date: 2026-12-11')
    expect(payload.messages.slice(0, -1)).toEqual(history)
    expect(payload.messages[1]).toBe(history[1])
    expect(history).toHaveLength(4)
    expect(payload.messages.at(-1)).toEqual({ role: 'user', content: expect.stringContaining('# Current environment\n- Date: 2026-12-11') })
    expect(payload.messages.at(-1)?.content).toContain('context only; not a new request')
  })

  it('hashes only metadata and never exposes content or cache keys', () => {
    const summary = promptCachePayloadSummary({ system: [{ type: 'text', text: 'secret-system' }], messages: [{ role: 'user', content: 'secret-prompt' }], tools: [], prompt_cache_key: 'secret-key' })
    expect(JSON.stringify(summary)).not.toContain('secret')
    expect(summary.cacheFields).toEqual(['prompt_cache_key'])
    expect(String(summary.systemFingerprint)).toHaveLength(16)
  })

  it('reports tool result sizes and names for both protocols without logging arguments or outputs', () => {
    for (const protocol of ['openai', 'anthropic']) {
      const messages = protocol === 'openai'
        ? [{ role: 'assistant', tool_calls: [{ id: 'call-1', function: { name: 'Bash', arguments: 'private-command' } }] },
          { role: 'tool', tool_call_id: 'call-1', content: 'private-output' }]
        : [{ role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: 'codemode', input: 'private-command' }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: [{ type: 'text', text: 'private-output' }, { type: 'image', source: { data: 'private-image' } }] }] }]
      const summary = promptCachePayloadSummary({ system: 'policy', messages })
      expect(summary.toolResultCount).toBe(1)
      expect(summary.toolResultTextChars).toBe('private-output'.length)
      expect(summary.toolResultImageCount).toBe(protocol === 'openai' ? 0 : 1)
      expect(summary.recentToolNames).toEqual([protocol === 'openai' ? 'Bash' : 'codemode'])
      expect(JSON.stringify(summary)).not.toContain('private')
    }
  })

  it('uses the real input denominator including writes, not output or unknown values', () => {
    expect(promptCacheUsageSummary({ input: 2, cacheRead: 95, cacheWrite: 3, output: 1_000 })).toEqual({ inputTokens: 100, cacheReadTokens: 95, cacheWriteTokens: 3, cacheHitRate: 0.95 })
    expect(promptCacheUsageSummary({ input: 5, cacheRead: 10 })).toBeUndefined()
    expect(promptCacheUsageSummary({ input: -1, cacheRead: 10, cacheWrite: 0 })).toBeUndefined()
    expect(promptCacheUsageSummary({ input: 0, cacheRead: 0, cacheWrite: 0 })?.cacheHitRate).toBeNull()
  })
})
