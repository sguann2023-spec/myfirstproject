import { filterRetiredMcpServers, isRetiredMcpServer } from '@shared/mcp'

export const RETIRE_MEMORY_STATE_VERSION = 210

type StoredServer = { id: string; name: string }
type StoredAssistant = { enableMemory?: unknown; mcpServers?: StoredServer[] }
type StoredState = {
  memory?: unknown
  mcp?: { servers?: StoredServer[] }
  assistants?: { defaultAssistant?: StoredAssistant; assistants?: StoredAssistant[] }
  settings?: { localMcpExposure?: { agents?: Record<string, { serverIds?: string[] }> } }
}

// Also runs on rehydration at the current version, since restoring a backup can
// introduce old settings without going through a versioned migration.
export function retireMemoryState<T extends StoredState>(state: T): T {
  const retiredIds = new Set<string>()
  const cleanServers = (servers: StoredServer[] | undefined) => {
    if (!Array.isArray(servers)) return servers
    for (const server of servers) {
      if (server && isRetiredMcpServer(server)) retiredIds.add(server.id)
    }
    return filterRetiredMcpServers(servers)
  }
  const cleanAssistant = (assistant: StoredAssistant): StoredAssistant => {
    const mcpServers = cleanServers(assistant.mcpServers)
    if (mcpServers === assistant.mcpServers && !Object.prototype.hasOwnProperty.call(assistant, 'enableMemory')) return assistant
    const { enableMemory: _retired, ...rest } = assistant
    return mcpServers === undefined ? rest : { ...rest, mcpServers }
  }

  const { memory: _retired, ...rest } = state
  const next = (Object.prototype.hasOwnProperty.call(state, 'memory') ? rest : { ...state }) as T
  const savedServers = cleanServers(state.mcp?.servers)
  if (state.mcp && savedServers !== state.mcp.servers) next.mcp = { ...state.mcp, servers: savedServers }
  const assistants = state.assistants
  if (assistants) {
    const primary = assistants.defaultAssistant && cleanAssistant(assistants.defaultAssistant)
    const others = Array.isArray(assistants.assistants) ? assistants.assistants.map(assistant => assistant && cleanAssistant(assistant)) : undefined
    if (primary !== assistants.defaultAssistant || others?.some((assistant, i) => assistant !== assistants.assistants?.[i])) {
      next.assistants = { ...assistants, defaultAssistant: primary, assistants: others }
    }
  }
  const retainedIds = new Set([...(next.mcp?.servers ?? []), ...(next.assistants?.defaultAssistant?.mcpServers ?? []),
    ...(next.assistants?.assistants ?? []).flatMap((assistant) => assistant?.mcpServers ?? [])].map((server) => server?.id))
  const exposure = state.settings?.localMcpExposure
  if (state.settings && exposure?.agents && retiredIds.size) {
    const agents = Object.fromEntries(Object.entries(exposure.agents).map(([name, agent]) => [name,
      Array.isArray(agent?.serverIds)
        ? { ...agent, serverIds: agent.serverIds.filter((id) => !retiredIds.has(id) || retainedIds.has(id)) }
        : agent
    ]))
    next.settings = { ...state.settings, localMcpExposure: { ...exposure, agents } }
  }
  return next
}
