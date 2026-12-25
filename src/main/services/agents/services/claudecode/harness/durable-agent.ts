import type { Agent, AgentEvent, AgentMessage, AgentTool } from '@earendil-works/pi-agent-core'
import type { AssistantMessage, ImageContent, Model, Models } from '@earendil-works/pi-ai'
import { convertToLlm, DurableSession } from './durable-session'
import { normalizeToolResultImagesForHistory, type ImageResizeOptions } from './model-images'
import { isPromptCacheOptimizationEnabled, normalizePiHistoryToolSchemas, normalizePiToolSchemas } from './prompt-cache'

export interface AgentResource { name: string; description?: string; content: string; filePath?: string }
export function formatSkillInvocation(skill: AgentResource, prompt = '') {
  return `<skill name="${skill.name}"${skill.filePath ? ` location="${skill.filePath}"` : ''}>\n${skill.content}\n</skill>\n\n${prompt}`.trim()
}
type Hook = (context: any, signal?: AbortSignal) => unknown | Promise<unknown>
type Listener = (event: AgentEvent) => void | Promise<void>
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<typeof import('@earendil-works/pi-agent-core')>
let agentConstructor: typeof Agent | undefined
export function configureAgentRuntime(constructor: typeof Agent) { agentConstructor = constructor }

/** Host persistence/resource boundary. All scheduling and execution belongs to PI 1.9 Agent. */
export class DurableAgentAdapter {
  private agent?: Agent
  private initialSystemMessage?: AgentMessage
  private hooks = new Map<string, Set<Hook>>()
  private listeners = new Set<Listener>()
  private running = false
  private cancelled = false
  private hookFailure?: unknown
  private persistenceFailure?: unknown
  private runSettled?: Promise<void>
  private activeNames: string[]
  constructor(private options: {
    session: DurableSession
    models: Models
    model: Model<any>
    systemPrompt?: string
    tools?: AgentTool<any>[]
    activeToolNames?: string[]
    resources?: { skills?: AgentResource[]; promptTemplates?: AgentResource[] }
    beforePrompt?: (messages: AgentMessage[]) => Promise<{ customType: string; content: string } | undefined>
  }) { this.activeNames = options.activeToolNames ?? options.tools?.map(tool => tool.name) ?? [] }
  getModel() { return this.options.model }
  getActiveTools() {
    const tools = (this.options.tools ?? []).filter(tool => this.activeNames.includes(tool.name))
    return isPromptCacheOptimizationEnabled() ? normalizePiToolSchemas(tools) : tools
  }
  private prepareHistory(messages: AgentMessage[]): AgentMessage[] {
    const systemPrompt = this.options.systemPrompt
    const first = messages[0]
    // Pi ignores initialState.systemPrompt when a leading system anchor exists.
    // Replace only the saved base instructions, retaining its tool declarations
    // and leaving later system updates at their original positions.
    let history = messages
    if (systemPrompt !== undefined && first?.role === 'system') {
      const { sections: _sections, ...anchor } = first
      history = [{ ...anchor, content: systemPrompt }, ...messages.slice(1)]
    }
    return isPromptCacheOptimizationEnabled() ? normalizePiHistoryToolSchemas(history) : history
  }
  private restoreHistory(messages: AgentMessage[]) {
    const history = this.prepareHistory(messages)
    // This anchor was made by Pi from today's prompt and tools. Do not reuse
    // an arbitrary system message (possibly a tool delta) from the old branch.
    this.agent!.state.messages = history[0]?.role === 'system' || !this.initialSystemMessage
      ? history : [this.initialSystemMessage, ...history]
  }
  subscribe(listener: Listener) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  on(name: string, hook: Hook) {
    let hooks = this.hooks.get(name)
    if (!hooks) { hooks = new Set(); this.hooks.set(name, hooks) }
    hooks.add(hook)
    return () => { hooks!.delete(hook) }
  }
  private async apply(name: string, context: any, signal?: AbortSignal) {
    let result: any
    for (const hook of this.hooks.get(name) ?? []) {
      if (name === 'tool_result' && signal?.aborted) return undefined
      if (name !== 'tool_result') signal?.throwIfAborted()
      const update = await hook(context, signal)
      if (update !== undefined) { result = { ...result, ...update as object }; Object.assign(context, update) }
    }
    return result
  }
  private async initialize() {
    const Agent = agentConstructor ?? (await nativeImport('@earendil-works/pi-agent-core')).Agent
    const history = await this.options.session.buildContext()
    this.agent = new Agent({
      initialState: { model: this.options.model, systemPrompt: this.options.systemPrompt ?? '', tools: this.getActiveTools(), thinkingLevel: 'off' },
      streamFn: this.options.models.streamSimple.bind(this.options.models),
      convertToLlm,
      prepareRequest: async (request, signal) => {
        try {
          const original = request.context.messages
          const system = original.filter(message => message.role === 'system')
          const conversation = original.filter(message => message.role !== 'system')
          const update = await this.apply('context', { messages: conversation }, signal)
          if (!update) return undefined
          let index = 0
          // Content-only projections must not hoist mid-conversation tool declarations.
          // Compaction changes the history length and retains its original reset behavior.
          const messages = !update.resetHistory && update.messages.length === conversation.length
            ? original.map(message => message.role === 'system' ? message : update.messages[index++])
            : [...system, ...update.messages]
          return { context: { ...request.context, messages } }
        } catch (error) { this.hookFailure = error; throw error }
      },
      beforeToolCall: async (context, signal) => this.apply('tool_call', {
        toolName: context.toolCall.name, toolCallId: context.toolCall.id, input: context.args
      }, signal),
      afterToolCall: async (context, signal) => {
        // Cancellation of model-only projection must not rewrite a completed tool outcome.
        const isError = context.isError || (context.result as { isError?: boolean }).isError === true
        if (signal?.aborted) return { isError }
        try {
          const update = await this.apply('tool_result', {
            ...context.result, isError, toolName: context.toolCall.name,
            toolCallId: context.toolCall.id, input: context.args
          }, signal)
          if (signal?.aborted) return { isError }
          // 入口归一化：进历史和落库的就是压缩后的图，避免超大图片让 provider 拒掉整个会话。
          const content = update?.content ?? (context.result as { content?: unknown }).content
          const normalized = Array.isArray(content)
            ? await normalizeToolResultImagesForHistory(content as { type: string }[], {
              // pi-ai 的 inputLimits 在本工程 moduleResolution 下退化成 unknown，按结构取字段。
              resizeOptions: (this.options.model?.inputLimits as { images?: { resize?: ImageResizeOptions } } | undefined)?.images?.resize
            }, signal)
            : undefined
          if (signal?.aborted) return { isError }
          return {
            ...update,
            ...(normalized && normalized !== content ? { content: normalized } : {}),
            isError: update?.isError ?? isError
          }
        } catch (error) {
          if (signal?.aborted) return undefined
          throw error
        }
      }
    })
    this.initialSystemMessage = this.agent.state.messages[0]
    this.restoreHistory(history.messages)
    this.agent.subscribe(async event => {
      if (event.type === 'message_end') {
        try { await this.options.session.appendMessage(event.message) }
        catch (error) { this.persistenceFailure = error; throw error }
      }
      for (const listener of this.listeners) await listener(event)
    })
  }
  async prompt(text: string, options?: { images?: ImageContent[] }): Promise<AssistantMessage> {
    if (this.running) throw new Error('Agent is busy')
    this.running = true; this.cancelled = false; this.hookFailure = undefined
    let settle!: () => void
    this.runSettled = new Promise<void>(resolve => { settle = resolve })
    try {
      if (this.persistenceFailure) throw this.persistenceFailure
      // Restore the active durable branch for retries and externally appended exchanges.
      if (!this.agent) await this.initialize()
      else this.restoreHistory((await this.options.session.buildContext()).messages)
      if (this.cancelled) throw new DOMException('Request was aborted', 'AbortError')
      // Appended context stays at a fixed transcript position so it stays inside the cached prefix.
      const injected = await this.options.beforePrompt?.(this.agent!.state.messages)
      if (injected) {
        await this.options.session.appendCustomMessageEntry(injected.customType, injected.content, false)
        this.agent!.state.messages.push({ role: 'custom', customType: injected.customType, content: injected.content, display: false, timestamp: Date.now() })
      }
      const start = this.agent!.state.messages.length
      await this.agent!.prompt(text, options?.images)
      if (this.persistenceFailure) throw this.persistenceFailure
      if (this.hookFailure) throw this.hookFailure
      const assistant = this.agent!.state.messages.slice(start).reverse().find((message): message is AssistantMessage => message.role === 'assistant')
      if (!assistant) throw new Error('Agent returned no assistant response')
      return assistant
    } finally { this.running = false; settle() }
  }
  async skill(name: string, prompt = '') {
    const skill = this.options.resources?.skills?.find(skill => skill.name === name)
    if (!skill) throw new Error(`Unknown skill: ${name}`)
    return this.prompt(formatSkillInvocation(skill, prompt))
  }
  async abort() {
    this.cancelled = true
    this.agent?.abort()
    await this.runSettled
  }
}
