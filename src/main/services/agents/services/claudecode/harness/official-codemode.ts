import type * as CodingAgent from '@earendil-works/pi-coding-agent'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { DurableSession } from './durable-session'
import type { PiNestedToolEvent } from './create-harness'

export function projectOfficialCodemodeRecord(message: ToolResultMessage) {
  const details = message.details as { nestedCalls?: ToolResultMessage['nestedCalls'] } | undefined
  if (details?.nestedCalls) message.nestedCalls = details.nestedCalls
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
  canUseTool?: CanUseTool
  beforeToolCall(toolName: string, args: unknown, toolCallId: string): Promise<void>
  emitNestedToolEvent(event: PiNestedToolEvent): Promise<void>
}) {
  const { sdk, cwd } = input
  const settingsManager = sdk.SettingsManager.inMemory({
    compaction: { enabled: false }, retry: { enabled: false },
    codemode: { mode: 'on' }
  })
  const nestedSignal = new AsyncLocalStorage<AbortSignal>()
  const pendingInputs = new Map<string, Record<string, unknown>>()
  const permissionExtension: CodingAgent.ExtensionFactory = pi => {
    pi.on('tool_call', async event => {
      if (!event.parentToolCallId) return
      const signal = nestedSignal.getStore()
      if (!signal) throw new Error('Nested permission check has no execution signal')
      signal?.throwIfAborted()
      await input.beforeToolCall(event.toolName, event.input, event.toolCallId)
      signal.throwIfAborted()
      if (!input.canUseTool) return
      let cancel: () => void = () => {}
      const aborted = new Promise<never>((_resolve, reject) => {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
      })
      const canUseTool = input.canUseTool
      const decision = await Promise.race([Promise.resolve().then(() => canUseTool(event.toolName, event.input, {
        signal, suggestions: [], toolUseID: event.toolCallId
      })), aborted]).finally(() => signal.removeEventListener('abort', cancel))
      signal?.throwIfAborted()
      if (decision.behavior === 'deny') return { block: true, reason: decision.message || 'Permission denied' }
      if (decision.updatedInput && decision.updatedInput !== event.input) {
        for (const key of Object.keys(event.input)) delete event.input[key]
        Object.assign(event.input, decision.updatedInput)
      }
    })
  }
  const loader = new sdk.DefaultResourceLoader({
    cwd, agentDir: cwd, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [sdk.createCodemodeExtension({ mode: 'on', models: false }), permissionExtension]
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
  const executionSession = new sdk.AgentSession({
    agent, cwd, sessionManager: manager, settingsManager, resourceLoader: loader,
    // No model request is made by this execution-only session; models.* is disabled.
    modelRuntime: input.models as CodingAgent.ModelRuntime,
    baseToolsOverride: {}, initialActiveToolNames: ['codemode'],
    customTools: input.tools.map(tool => ({ ...tool, exposure: 'codemode' as const,
      ...(tool.name.startsWith('mcp__') ? { namespace: { name: tool.name.slice(0, tool.name.lastIndexOf('__')) } } : {}),
      execute: async (id, args, signal, onUpdate) => tool.execute(id, args, signal, onUpdate)
    }))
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
      events = events.then(() => input.emitNestedToolEvent(event.isError
        ? { type: 'error', toolCallId: event.toolCallId, toolName: event.toolName, input: args, error: event.result }
        : { type: 'success', toolCallId: event.toolCallId, toolName: event.toolName, input: args, result: event.result }))
    }
  })
  try {
    await executionSession.bindExtensions({ onError: error => { throw new Error(`Official codemode extension: ${error.error}`) } })
    const officialTool = agent.state.tools.find(tool => tool.name === 'codemode')
    if (!officialTool) throw new Error('Official codemode extension did not activate codemode')
    const registered = executionSession.extensionRunner.getAllRegisteredTools().find(tool => tool.definition.name === 'codemode')
    if (!registered) throw new Error('Official codemode definition is not registered')
    const wrapped = sdk.wrapRegisteredTool({ ...registered, definition: {
      ...registered.definition,
      async execute(id, args, signal, onUpdate, ctx) {
        const calls: Promise<unknown>[] = []
        const context = Object.create(ctx) as CodingAgent.ExtensionToolContext
        Object.defineProperty(context, 'executeTool', {
          value: (name: string, toolArgs: unknown, options: CodingAgent.ExecuteToolOptions = {}) => {
            const callSignal = options.signal ?? signal
            if (!callSignal) throw new Error('Nested codemode call has no signal')
            const call = nestedSignal.run(callSignal, () => ctx.executeTool(name, toolArgs, { ...options, signal: callSignal }))
            calls.push(call)
            return call
          }
        })
        try { return await registered.definition.execute(id, args, signal, onUpdate, context) }
        // The sandbox can finish before a cancelled permission check has settled.
        finally { await Promise.allSettled(calls) }
      }
    } }, executionSession.extensionRunner)
    agent.state.tools = agent.state.tools.map(tool => tool.name === 'codemode' ? wrapped : tool)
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
          replay = { ...issuer, content: [{ type: 'toolCall', id, name: 'codemode', arguments: args }] }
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
            return { content: result.content, details: { ...result.details as Record<string, unknown>,
              ...(result.nestedCalls ? { nestedCalls: result.nestedCalls } : {}) },
              ...(result.usage ? { usage: result.usage } : {}), isError: result.isError }
          } finally {
            signal?.removeEventListener('abort', abort)
            unsubscribeAbort()
            unsubscribeResult()
            replay = undefined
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
