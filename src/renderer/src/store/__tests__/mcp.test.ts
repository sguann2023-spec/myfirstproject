import { isRetiredMcpServer } from '@shared/mcp'
import { createMigrate } from 'redux-persist'
import { describe, expect, it, vi } from 'vitest'

import { BuiltinMCPServerNames, isBuiltinMCPServerName } from '../../types'
import mcpReducer, {
  addMCPServer,
  builtinMCPServers,
  getActiveServers,
  getAllServers,
  initialState,
  sanitizeMcpConfig,
  selectMCP,
  setMCPServerActive,
  setMCPServers,
  updateMCPServer
} from '../mcp'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn() }) } }))

const graph = { id: 'legacy-graph', name: '@cherry/memory', isActive: true }
const nowledge = { id: 'legacy-nowledge', name: '@cherry/nowledge-mem', isActive: false }
const custom = { id: 'custom-memory', name: 'memory', isActive: true }
const customNowledge = { id: '@cherry/nowledge-mem', name: 'nowledge-mem', isActive: true }

describe('Retired built-in MCPs', () => {
  it('does not classify or advertise either reserved name as built-in', () => {
    expect(isBuiltinMCPServerName(graph.name)).toBe(false)
    expect(isBuiltinMCPServerName(nowledge.name)).toBe(false)
    expect(builtinMCPServers.some(isRetiredMcpServer)).toBe(false)
    expect(isBuiltinMCPServerName(BuiltinMCPServerNames.flomo)).toBe(true)
  })

  it('filters stale runtime reads without changing unrelated configuration or the original state', () => {
    const mcp = { ...initialState, servers: [graph, custom, nowledge, customNowledge], extra: 42 }
    const state = { mcp }
    expect(selectMCP(state)).toEqual({ ...mcp, servers: [custom, customNowledge] })
    expect(selectMCP(state)).toBe(selectMCP(state))
    expect(getAllServers(state)).toEqual([custom, customNowledge])
    expect(getActiveServers(state)).toEqual([custom, customNowledge])
    expect(mcp.servers).toEqual([graph, custom, nowledge, customNowledge])
    const cleanConfig = sanitizeMcpConfig(mcp)
    expect(sanitizeMcpConfig(cleanConfig)).toBe(cleanConfig)
  })

  it('filters replacement, add and update actions without deleting a custom server with the same ID', () => {
    const clean = mcpReducer(initialState, setMCPServers([graph, custom, nowledge]))
    expect(clean.servers).toEqual([custom])
    expect(mcpReducer(clean, addMCPServer(graph))).toBe(clean)
    expect(mcpReducer(clean, updateMCPServer({ ...graph, id: custom.id })).servers).toEqual([custom])

    const stale = { ...initialState, servers: [nowledge, custom] }
    expect(mcpReducer(stale, setMCPServerActive({ id: nowledge.id, isActive: true }))).toBe(stale)
    expect(mcpReducer(stale, updateMCPServer(nowledge)).servers).toEqual([custom])
  })
})

describe('MCP filesystem removal', () => {
  it('does not expose filesystem in the built-in MCP server list', () => {
    const filesystemServer = builtinMCPServers.find((server) => server.name === BuiltinMCPServerNames.filesystem)

    expect(filesystemServer).toBeUndefined()
  })

  describe('migration 208: filesystem cleanup', () => {
    const migrate208 = (state: any) => {
      if (Array.isArray(state.mcp?.servers)) {
        state.mcp.servers = state.mcp.servers.filter((server: any) => server?.name !== '@cherry/filesystem')
      }
      return state
    }

    const migrate = createMigrate({ '208': migrate208 as any })

    it('removes persisted filesystem servers from older state', async () => {
      const state = {
        mcp: {
          servers: [
            {
              id: 'filesystem-server',
              name: '@cherry/filesystem',
              type: 'inMemory',
              args: ['/tmp/workspace'],
              isActive: true
            }
          ]
        },
        _persist: { version: 207, rehydrated: false }
      }

      const migrated: any = await migrate(state, 208)

      expect(migrated.mcp.servers).toEqual([])
    })

    it('preserves other MCP servers during cleanup', async () => {
      const state = {
        mcp: {
          servers: [
            {
              id: 'fetch-server',
              name: '@cherry/fetch',
              type: 'inMemory',
              isActive: true
            }
          ]
        },
        _persist: { version: 207, rehydrated: false }
      }

      const migrated: any = await migrate(state, 208)

      expect(migrated.mcp.servers).toHaveLength(1)
      expect(migrated.mcp.servers[0].name).toBe('@cherry/fetch')
    })
  })
})
