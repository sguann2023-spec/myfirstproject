import type * as CodingAgent from '@earendil-works/pi-coding-agent'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai'
import type { DurableSession } from './durable-session'
import type { PiNestedToolEvent } from './create-harness'

export function projectOfficialCodemodeRecord(message: ToolResultMessage) {
  const details = message.details as { nestedCalls?: ToolResultMessage['nestedCalls'] } | undefined
  if (details?.nestedCalls) message.nestedCalls = details.nestedCalls
}

// A script that calls one of these must outlive the MCP call itself, otherwise codemode cancels the in-flight call
// before the tool can answer. Matched by the bare tool name: models spell the namespace in several ways
// (mcp__vectcut__vectcut-project__record_project_preview, vectcut_project.record_project_preview, ...).
const SCRIPT_TIMEOUT_FLOORS: [string, number][] = [
  // 录屏按区间和倍速实时录，服务端最多给 25 分钟，长录屏不能被脚本超时从中间掐断。
  ['record_project_preview', 25 * 60 * 1000 + 30_000],
  ['capture_project_preview', 5 * 60 * 1000 + 30_000],
  ['open_project_preview', 5 * 60 * 1000 + 30_000],
  ['control_project_preview', 5 * 60 * 1000 + 30_000],
  ['export_project_video', 5 * 60 * 1000 + 30_000],
  // The speech MCP call itself allows 5 minutes.
  ['mcp__vectcut__speech__generate_speech', 5 * 60 * 1000 + 30_000],
  // Seed Audio uses the existing 35-minute MCP budget; dubbing alone can take around 10 minutes.
  ['generate_seed_audio', 35 * 60 * 1000 + 30_000],
  ['dub_seed_audio', 35 * 60 * 1000 + 30_000],
  ['separate_seed_audio', 35 * 60 * 1000 + 30_000],
  // Desktop video can spend up to 15 minutes on audio review before the 35-minute generation wait.
  ['generate_video', 52 * 60 * 1000],
  // 抠人像服务端轮询 35 分钟，成功后还要本地转 MOV 并上传；桥接层给 40 分钟。脚本提前掐断会让已扣费的任务拿不回计费数据。
  ['submit_video_portrait_matte_task', 40 * 60 * 1000 + 30_000]
]
const CODEMODE_OPTIONS_LINE = /^[ \t]*\/\/ @options:(.*)$/
// The sandbox resolves a nested call to its text content only, so images a tool returned never reach the model.
// The host re-attaches them to the parent result; the cap keeps one script from flooding the context.
const NESTED_IMAGE_LIMIT = 12
// 声明按"最便宜优先、每个 namespace 轮流"填进预算；4000 token 约 16k 字符，够覆盖常用的小工具声明。
const CODEMODE_INLINE_BUDGET_TOKENS = 0
type NestedImage = { type: 'image'; data: string; mimeType: string }
const nestedImages = new Map<string, NestedImage[]>()

function collectNestedImages(parentToolCallId: string, result: unknown) {
  const content = (result as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return
  const images = content.flatMap((part): NestedImage[] => {
    if (!part || typeof part !== 'object') return []
    const candidate = part as { type?: unknown; data?: unknown; mimeType?: unknown }
    if (candidate.type !== 'image' || typeof candidate.data !== 'string' || !candidate.data) return []
    return [{ type: 'image', data: candidate.data, mimeType: typeof candidate.mimeType === 'string' ? candidate.mimeType : 'image/png' }]
  })
  if (!images.length) return
  const bucket = nestedImages.get(parentToolCallId)
  if (bucket) bucket.push(...images)
  else nestedImages.set(parentToolCallId, images)
}

/** Raise a script's own `timeout_ms` to the floor its tools need; never lowers it. */
function withScriptTimeoutFloor<T>(args: T): T {
  if (!args || typeof args !== 'object') return args
  const code = (args as { code?: unknown }).code
  if (typeof code !== 'string') return args
  const floor = SCRIPT_TIMEOUT_FLOORS.reduce((max, [name, ms]) => (code.includes(name) && ms > max ? ms : max), 0)
  if (!floor) return args
  const withCode = (nextCode: string) => ({ ...(args as object), code: nextCode }) as T
  const [firstLine = '', ...rest] = code.split('\n')
  const optionsLine = CODEMODE_OPTIONS_LINE.exec(firstLine)
  if (!optionsLine) {
    if (code.includes('// @options:')) return args
    return withCode(`// @options: {"timeout_ms":${floor}}\n${code}`)
  }
  let fields: Record<string, unknown>
  try {
    fields = JSON.parse(optionsLine[1])
  } catch {
    return args
  }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return args
  if (typeof fields.timeout_ms === 'number' && fields.timeout_ms >= floor) return args
  const nextLine = `// @options: ${JSON.stringify({ ...fields, timeout_ms: floor })}`
  return withCode([nextLine, ...rest].join('\n'))
}

const TEXT_NAMESPACE = 'mcp__vectcut__text'
const TEXT_NAMESPACE_ALIASES = ['caption-template', 'flower-text', 'remocn', 'text-animation', 'text-template']
  .map(name => `mcp__vectcut__${name}`)

// Keep the project summary in the upfront catalog; all other server instructions stay available on demand.
function namespaceDescription(namespace: string | undefined, instructions?: string): string | undefined {
  if (namespace !== 'mcp__vectcut__vectcut-project') return undefined
  const text = instructions?.replace(/\s+/g, ' ').trim()
  if (!text) return undefined
  return (/^(?:[^.\n]|\.(?=\S))*\.?/.exec(text)?.[0] ?? text).trim() || undefined
}

function toolNamespace(name: string): string | undefined {
  return name.startsWith('mcp__') ? name.slice(0, name.lastIndexOf('__')) : undefined
}

function collectTextNamespace(tools: AgentTool<any>[]): CodingAgent.ToolNamespace {
  const byService = new Map<string, Set<string>>()
  for (const tool of tools) {
    const name = toolNamespace(tool.name)
    if (!name || !TEXT_NAMESPACE_ALIASES.includes(name)) continue
    const instructions = (tool as { namespaceInstructions?: string }).namespaceInstructions?.trim()
    if (!instructions) continue
    const entries = byService.get(name) ?? new Set<string>()
    entries.add(instructions)
    byService.set(name, entries)
  }
  const instructions = TEXT_NAMESPACE_ALIASES.flatMap(name => {
    const entries = byService.get(name)
    return entries ? [`${name.slice('mcp__vectcut__'.length)}: ${[...entries].sort().join('\n')}`] : []
  }).join('\n\n')
  return { name: TEXT_NAMESPACE, aliases: TEXT_NAMESPACE_ALIASES, ...(instructions ? { instructions } : {}) }
}

/** An execution-only official session. The host remains the owner of conversation history. */
export async function createOfficialCodemodeBridge(input: {
  sdk: typeof CodingAgent
  Agent: typeof import('@earendil-works/pi-agent-core').Agent
  createAssistantMessageEventStream: typeof import('@earendil-works/pi-ai').createAssistantMessageEventStream
  models: import('@earendil-works/pi-ai').Models
  model: import('@earendil-works/pi-ai').Model<any>
  cwd: string
  session: DurableSession
  tools: AgentTool<any>[]
  beforeToolCall(toolName: string, args: unknown, toolCallId: string): Promise<void>
  emitNestedToolEvent(event: PiNestedToolEvent): Promise<void>
}) {
  const { sdk, cwd } = input
  const settingsManager = sdk.SettingsManager.inMemory({
    compaction: { enabled: false }, retry: { enabled: false },
    // inlineBudget 是提示词里 codemode 段落可内联的工具声明预算（估算 token）。默认 0 时模型只看到 namespace 名字，
    // 每个工具都得先 api() 问一轮；给一个非 0 预算让便宜的声明直接进提示词。
    codemode: { mode: 'on', inlineBudget: CODEMODE_INLINE_BUDGET_TOKENS }
  })
  const pendingInputs = new Map<string, Record<string, unknown>>()
  const loader = new sdk.DefaultResourceLoader({
    cwd, agentDir: cwd, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [sdk.createCodemodeExtension({ mode: 'on', models: false })]
  })
  await loader.reload()
  if (loader.getExtensions().errors.length) throw new Error(`Official codemode extension failed to load: ${JSON.stringify(loader.getExtensions().errors)}`)
  const manager = sdk.SessionManager.inMemory(cwd)
  async function restoreStore() {
    const entries: Awaited<ReturnType<DurableSession['getEntry']>>[] = []
    const visited = new Set<string>()
    let next = await input.session.getLeafId()
    while (next !== null) {
      if (visited.has(next)) throw new Error(`Cycle in codemode store history at ${next}`)
      visited.add(next)
      const entry = await input.session.getEntry(next)
      if (!entry) throw new Error(`Missing codemode store history entry ${next}`)
      if (entry.type === 'custom' && entry.customType === 'codemode-store') entries.push(entry)
      next = entry.parentId
    }
    manager.newSession()
    for (const entry of entries.reverse()) {
      if (entry?.type === 'custom') appendCustomEntry(entry.customType, entry.data)
    }
  }
  let writes = Promise.resolve()
  const appendCustomEntry = manager.appendCustomEntry.bind(manager)
  manager.appendCustomEntry = (customType, data) => {
    const id = appendCustomEntry(customType, data)
    if (customType === 'codemode-store') {
      writes = writes.then(async () => { await input.session.appendCustomEntry(customType, data) })
    }
    return id
  }
  let replay: AssistantMessage | undefined
  const agent = new input.Agent({ initialState: { model: input.model, thinkingLevel: 'off' },
    // Replay only the host-issued call through the public loop; never request a model response.
    streamFn: () => {
      if (!replay) throw new Error('No host-issued codemode call to replay')
      const message = replay
      replay = undefined
      const stream = input.createAssistantMessageEventStream()
      stream.push({ type: 'start', partial: message })
      stream.push({ type: 'done', reason: 'toolUse', message })
      return stream
    },
    finishTurn: () => ({ action: 'end' })
  })
  // Pi takes one record per namespace, so every text tool must share the same metadata.
  const textNamespace = collectTextNamespace(input.tools)
  const executionSession = new sdk.AgentSession({
    agent, cwd, sessionManager: manager, settingsManager, resourceLoader: loader,
    // No model request is made by this execution-only session; models.* is disabled.
    modelRuntime: input.models as CodingAgent.ModelRuntime,
    baseToolsOverride: {}, initialActiveToolNames: ['codemode'],
    customTools: input.tools.map(tool => {
      const name = toolNamespace(tool.name)
      const instructions = (tool as { namespaceInstructions?: string }).namespaceInstructions
      const description = namespaceDescription(name, instructions)
      const namespace = name && (TEXT_NAMESPACE_ALIASES.includes(name) ? textNamespace : {
        name,
        ...(description ? { description } : {}),
        ...(instructions ? { instructions } : {})
      })
      return { ...tool, exposure: 'codemode' as const,
        ...(namespace ? { namespace } : {}),
        execute: async (id, args, signal, onUpdate) => {
          signal?.throwIfAborted()
          await input.beforeToolCall(tool.name, args, id)
          signal?.throwIfAborted()
          return tool.execute(id, args, signal, onUpdate)
        }
      }
    })
  })
  let events = Promise.resolve()
  const unsubscribe = executionSession.subscribe(event => {
    if (!('parentToolCallId' in event) || !event.parentToolCallId) return
    if (event.type === 'tool_execution_start') {
      pendingInputs.set(event.toolCallId, event.args as Record<string, unknown>)
      events = events.then(() => input.emitNestedToolEvent({ type: 'start', toolCallId: event.toolCallId,
        toolName: event.toolName, input: event.args as Record<string, unknown> }))
    } else if (event.type === 'tool_execution_update') {
      events = events.then(() => input.emitNestedToolEvent({ type: 'update', toolCallId: event.toolCallId, toolName: event.toolName }))
    } else if (event.type === 'tool_execution_end') {
      const args = pendingInputs.get(event.toolCallId) ?? {}
      pendingInputs.delete(event.toolCallId)
      collectNestedImages(event.parentToolCallId, event.result)
      events = events.then(() => input.emitNestedToolEvent(event.isError
        ? { type: 'error', toolCallId: event.toolCallId, toolName: event.toolName, input: args, error: event.result }
        : { type: 'success', toolCallId: event.toolCallId, toolName: event.toolName, input: args, result: event.result }))
    }
  })
  try {
    await executionSession.bindExtensions({ onError: error => { throw new Error(`Official codemode extension: ${error.error}`) } })
    // PI core treats a returned isError flag as data unless its result hook projects it.
    // Preserve script failures/timeouts without throwing away nested records or usage.
    const afterToolCall = agent.afterToolCall
    agent.afterToolCall = async (context, signal) => {
      const projected = await afterToolCall?.(context, signal)
      return { ...projected, isError: context.isError || (context.result as { isError?: boolean }).isError === true || projected?.isError === true }
    }
    const officialTool = agent.state.tools.find(tool => tool.name === 'codemode')
    if (!officialTool) throw new Error('Official codemode extension did not activate codemode')
    const promptOptions = { cwd, selectedTools: ['codemode'], sections: {} as Record<string, string> }
    const prepared = await executionSession.extensionRunner.emitBeforeAgentStart({ messageType: 'user', prompt: '' }, promptOptions)
    let queue = Promise.resolve()
    const tool: AgentTool<any> = {
      ...officialTool,
      execute(id, args, signal, onUpdate) {
        const operation = queue.then(async (): Promise<AgentToolResult<any>> => {
          signal?.throwIfAborted()
          const history = await input.session.buildContext()
          const issuer = [...history.messages].reverse().find((message): message is AssistantMessage =>
            message.role === 'assistant' && message.content.some(part => part.type === 'toolCall' && part.id === id))
          if (!issuer) throw new Error(`Official codemode requires the issuing assistant message for ${id}`)
          await restoreStore()
          signal?.throwIfAborted()
          agent.state.messages = []
          replay = { ...issuer, content: [{ type: 'toolCall', id, name: 'codemode', arguments: withScriptTimeoutFloor(args) }] }
          let result: ToolResultMessage | undefined
          const unsubscribeResult = agent.subscribe(event => {
            if (event.type === 'message_end' && event.message.role === 'toolResult' && event.message.toolCallId === id) result = event.message
            if (event.type === 'tool_execution_update' && event.toolCallId === id) onUpdate?.(event.partialResult)
          })
          const abort = () => agent.abort()
          signal?.addEventListener('abort', abort, { once: true })
          const unsubscribeAbort = agent.subscribe(event => {
            if (event.type === 'agent_start' && signal?.aborted) agent.abort()
          })
          try {
            await agent.prompt('Execute the host-issued codemode call.')
            await writes
            await events
            if (!result) throw new Error('Official codemode execution produced no parent result')
            const attached = nestedImages.get(id) ?? []
            const content = [...result.content, ...attached.slice(0, NESTED_IMAGE_LIMIT)] as typeof result.content
            if (attached.length > NESTED_IMAGE_LIMIT) {
              content.push({ type: 'text', text: `// ${attached.length - NESTED_IMAGE_LIMIT} more images from nested tool calls were left out (at most ${NESTED_IMAGE_LIMIT} per codemode call)` } as typeof content[number])
            }
            return { content, details: { ...result.details as Record<string, unknown>,
              ...(result.nestedCalls ? { nestedCalls: result.nestedCalls } : {}) },
              ...(result.usage ? { usage: result.usage } : {}), isError: signal?.aborted || result.isError }
          } finally {
            signal?.removeEventListener('abort', abort)
            unsubscribeAbort()
            unsubscribeResult()
            replay = undefined
            nestedImages.delete(id)
          }
        })
        queue = operation.then(() => {}, () => {})
        return operation
      }
    }
    return { tool, promptSection: prepared.systemPromptOptions.sections.codemode ?? '',
      status: { implementation: 'pi-coding-agent@1.9.0/createCodemodeExtension' as const,
        execution: 'AgentSession' as const, models: false, callableToolCount: input.tools.length },
      dispose() { unsubscribe(); executionSession.dispose() }
    }
  } catch (error) { unsubscribe(); executionSession.dispose(); throw error }
}
