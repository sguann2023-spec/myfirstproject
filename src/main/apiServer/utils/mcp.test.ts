import { CacheService } from '@main/services/CacheService'
import type { MCPServer } from '@types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reduxService } from '../../services/ReduxService'
import {
  createMcpServerForTransport,
  getExposedMcpServerForAgent,
  getExposedMcpServersForAgent,
  getMCPServersFromRedux
} from './mcp'

vi.mock('@main/services/MCPService', () => ({ default: { initClient: vi.fn() } }))
vi.mock('../../services/ReduxService', () => ({ reduxService: { select: vi.fn() } }))
vi.mock('../../services/LoggerService', () => ({
  loggerService: { withContext: () => ({ debug: vi.fn(), error: vi.fn() }) }
}))

const graph = { id: 'old-graph', name: '@cherry/memory', isActive: true, type: 'inMemory' } satisfies MCPServer
const nowledge = { id: 'old-nowledge', name: '@cherry/nowledge-mem', isActive: true } satisfies MCPServer
const custom = { id: 'custom', name: 'memory', isActive: true } satisfies MCPServer
const rows = [graph, nowledge, custom]

beforeEach(() => {
  CacheService.clear()
  vi.resetAllMocks()
})

describe('API MCP configuration retirement', () => {
  it('returns only valid servers from fresh Redux and stale cached configurations', async () => {
    vi.mocked(reduxService.select).mockResolvedValue(rows)
    expect(await getMCPServersFromRedux()).toEqual([custom])
    expect(reduxService.select).toHaveBeenCalledWith('state.mcp.servers')

    CacheService.set('api-server:mcp-servers', rows, 5000)
    expect(await getMCPServersFromRedux()).toEqual([custom])
    expect(reduxService.select).toHaveBeenCalledTimes(1)

    expect(await getMCPServersFromRedux({ bypassCache: true })).toEqual([custom])
    expect(reduxService.select).toHaveBeenCalledTimes(2)
    expect(rows).toEqual([graph, nowledge, custom])
  })

  it('does not expose or create transport proxies for retired server IDs and names', async () => {
    vi.mocked(reduxService.select)
      .mockResolvedValueOnce({ localMcpExposure: { agents: { codex_cli: { enabled: true, serverIds: rows.map(({ id }) => id) } } } })
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce({ localMcpExposure: { agents: { codex_cli: { enabled: true, serverIds: [graph.id] } } } })

    expect((await getExposedMcpServersForAgent('codex_cli')).servers).toEqual([custom])
    expect((await getExposedMcpServerForAgent('codex_cli', graph.id)).server).toBeNull()
    await expect(createMcpServerForTransport(graph.id)).rejects.toThrow(`Server not found: ${graph.id}`)
    await expect(createMcpServerForTransport(nowledge.name)).rejects.toThrow(`Server not found: ${nowledge.name}`)
    await expect(createMcpServerForTransport(custom.id)).resolves.toBeDefined()
  })
})
