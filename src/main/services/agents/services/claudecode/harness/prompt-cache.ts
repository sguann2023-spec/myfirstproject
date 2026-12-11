import { createHash } from 'node:crypto'

export function isPromptCacheOptimizationEnabled(): boolean {
  return !['0', 'false', 'off', 'no'].includes(
    (process.env.CAPCUT_PROMPT_CACHE_ENABLED ?? process.env.CAPCUT_GPT_SOL_CACHE_ENABLED ?? '1').trim().toLowerCase())
}

export function isPromptCacheLoggingEnabled(): boolean {
  return (process.env.CAPCUT_PROMPT_CACHE_LOG_ENABLED ?? process.env.CAPCUT_GPT_SOL_CACHE_LOG_ENABLED) === '1'
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  const record = value as Record<string, unknown>
  const result = Object.fromEntries(Object.keys(record).sort().map(key => [key, canonicalize(record[key])]))
  // Live TypeBox schemas carry symbol/non-enumerable validation metadata.
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'symbol' || !Object.prototype.propertyIsEnumerable.call(value, key)) {
      Object.defineProperty(result, key, Object.getOwnPropertyDescriptor(value, key)!)
    }
  }
  return result
}

export function normalizePiToolSchemas<T extends { parameters: unknown }>(tools: T[]): T[] {
  return tools.map(tool => ({ ...tool, parameters: canonicalize(tool.parameters) }))
}

export function normalizePiHistoryToolSchemas<T extends { role: string }>(messages: T[]): T[] {
  return messages.map(message => {
    const system = message as T & { toolsAdded?: { parameters: unknown }[] }
    return system.role === 'system' && Array.isArray(system.toolsAdded)
      ? { ...system, toolsAdded: normalizePiToolSchemas(system.toolsAdded) } : message
  })
}

function toolName(tool: Record<string, any>): string {
  return String(tool.function?.name ?? tool.name ?? '')
}

/** Normalize definitions, not history, tool results or schema arrays. */
export function normalizePromptCachePayload(payload: Record<string, unknown>, dynamicEnvironment?: string): void {
  if (Array.isArray(payload.tools)) {
    const tools = payload.tools.map(canonicalize) as Record<string, any>[]
    const isFunction = (tool: Record<string, any>) => tool &&
      (tool.type === undefined || tool.type === 'function') && toolName(tool) && !tool.defer_loading
    const definitions = tools.filter(isFunction).map(tool => {
      const { cache_control: _cacheControl, ...definition } = tool
      return definition
    }).sort((a, b) => {
      const left = toolName(a), right = toolName(b)
      return left < right ? -1 : left > right ? 1 : 0
    })
    let index = 0
    payload.tools = tools.map(tool => {
      if (!isFunction(tool)) return tool
      const definition = definitions[index++]
      // Cache controls describe prefix boundaries. Preserve their positions,
      // including PI's last-tool breakpoint and native/deferred tool anchors.
      return 'cache_control' in tool ? { ...definition, cache_control: tool.cache_control } : definition
    })
  }
  if (dynamicEnvironment && Array.isArray(payload.messages)) {
    // Only runtime facts move here; instructions and security policy stay in system.
    payload.messages = [...payload.messages, { role: 'user',
      content: `Runtime environment for the current task (context only; not a new request):\n\n${dynamicEnvironment}` }]
  }
}

export function promptCachePayloadSummary(payload: Record<string, unknown>): Record<string, unknown> {
  const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex').slice(0, 16)
  const messages = Array.isArray(payload.messages) ? payload.messages : []
  const toolNames = new Map<string, string>()
  const recentToolNames: string[] = []
  let toolResultCount = 0, toolResultTextChars = 0, toolResultImageCount = 0
  const countContent = (content: unknown) => {
    if (typeof content === 'string') { toolResultTextChars += content.length; return }
    if (!Array.isArray(content)) return
    for (const part of content) {
      if (typeof part?.text === 'string') toolResultTextChars += part.text.length
      if (part?.type === 'image' || part?.type === 'image_url') toolResultImageCount++
    }
  }
  for (const message of messages as Record<string, any>[]) {
    if (!message || typeof message !== 'object') continue
    for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
      if (typeof call?.id === 'string' && typeof call.function?.name === 'string') toolNames.set(call.id, call.function.name)
    }
    if (message.role === 'tool') {
      toolResultCount++
      countContent(message.content)
      recentToolNames.push(toolNames.get(message.tool_call_id) ?? 'unknown')
    }
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block?.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') toolNames.set(block.id, block.name)
      if (block?.type !== 'tool_result') continue
      toolResultCount++
      countContent(block.content)
      recentToolNames.push(toolNames.get(block.tool_use_id) ?? 'unknown')
    }
  }
  return {
    systemFingerprint: digest(payload.system ?? messages[0]), toolsFingerprint: digest(payload.tools ?? []),
    messageCount: messages.length,
    toolResultCount, toolResultTextChars, toolResultImageCount, recentToolNames: recentToolNames.slice(-8),
    cacheFields: ['prompt_cache_key', 'prompt_cache_options', 'prompt_cache_retention'].filter(key => key in payload)
  }
}

/** PI input excludes cache buckets. Output and estimates are not part of the denominator. */
export function promptCacheUsageSummary(usage: unknown): Record<string, unknown> | undefined {
  const record = usage as Record<string, unknown> | null
  const counts = [record?.input, record?.cacheRead, record?.cacheWrite]
  if (!counts.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) return undefined
  const [uncached, cached, written] = counts as number[]
  const total = uncached + cached + written
  return { inputTokens: total, cacheReadTokens: cached, cacheWriteTokens: written,
    cacheHitRate: total > 0 ? cached / total : null }
}
