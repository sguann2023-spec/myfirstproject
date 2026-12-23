import { describe, expect, it } from 'vitest'

import { retireMemoryState } from '../retireMemoryState'

const graph = { id: 'old-graph', name: '@cherry/memory', isActive: true }
const nowledge = { id: 'old-nowledge', name: '@cherry/nowledge-mem', isActive: false }
const custom = { id: 'custom', name: 'memory', isActive: true }

const restored = () => ({
  memory: { globalMemoryEnabled: true },
  mcp: { servers: [graph, custom, nowledge], isUvInstalled: true },
  assistants: {
    defaultAssistant: { enableMemory: true, mcpServers: [graph, custom] },
    assistants: [{ id: 'a', enableMemory: false, mcpServers: [nowledge] }]
  },
  settings: { localMcpExposure: { agents: { cursor: { enabled: true, serverIds: [graph.id, nowledge.id, custom.id, 'remocn'] } } } },
  messages: { content: 'old history is retained' }
})

describe('retireMemoryState', () => {
  it('removes only legacy configuration, not existing history or custom MCPs', () => {
    const old = restored()
    const cleaned = retireMemoryState(old)
    expect(cleaned).not.toHaveProperty('memory')
    expect(cleaned.mcp).toEqual({ servers: [custom], isUvInstalled: true })
    expect(cleaned.assistants).toEqual({ defaultAssistant: { mcpServers: [custom] }, assistants: [{ id: 'a', mcpServers: [] }] })
    expect(cleaned.settings.localMcpExposure.agents.cursor).toEqual({ enabled: true, serverIds: [custom.id, 'remocn'] })
    expect(cleaned.messages).toBe(old.messages)
    expect(old).toEqual(restored())
    expect(retireMemoryState(cleaned)).toEqual(cleaned)
  })

  it('keeps the exposure ID when a separate custom server still uses it', () => {
    const old = restored()
    old.mcp.servers.push({ ...custom, id: graph.id })
    expect(retireMemoryState(old).settings.localMcpExposure.agents.cursor.serverIds).toEqual([graph.id, custom.id, 'remocn'])
  })

  it('accepts partial old snapshots', () => {
    expect(retireMemoryState({ memory: null, settings: {} })).toEqual({ settings: {} })
  })
})
