import { CacheService } from '@main/services/CacheService'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { MCPServer } from '@types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reduxService } from '../../services/ReduxService'
import {
  createExposedAggregateMcpServerForAgent,
  createMcpServerForTransport,
  getExposedMcpServerForAgent,
  getExposedMcpServersForAgent,
  getMCPServersFromRedux,
  setAggregateServerEntries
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

describe('Sound aggregate tool names', () => {
  afterEach(() => setAggregateServerEntries([]))

  it('lists only Sound and routes both generations of names to the same task state', async () => {
    const newSubmit = 'mcp__vectcut__soundSubmit'
    const newStatus = 'mcp__vectcut__soundTaskStatus'
    const oldSubmit = 'mcp__vectcut__seedAudioSubmit'
    const oldStatus = 'mcp__vectcut__seedAudioTaskStatus'
    const createInstance = vi.fn(() => {
      const sound = new Server({ name: 'sound', version: '1' }, { capabilities: { tools: {} } })
      let taskId = 0
      sound.setRequestHandler(ListToolsRequestSchema, () => ({
        tools: ['submit', 'task_status'].map(name => ({ name, inputSchema: { type: 'object' as const } }))
      }))
      sound.setRequestHandler(CallToolRequestSchema, ({ params }) => ({
        content: [{ type: 'text', text: params.name === 'submit'
          ? String(++taskId)
          : Number(params.arguments?.task_id) <= taskId ? 'completed' : 'not_found' }]
      }))
      return sound
    })
    setAggregateServerEntries([{
      serverId: 'sound', serverName: 'sound', legacyToolNames: { submit: oldSubmit, task_status: oldStatus }, createInstance
    }])

    const aggregate = await createExposedAggregateMcpServerForAgent('codex_cli')
    const client = new Client({ name: 'test', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const call = async (name: string, args?: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args })
      return (result.content as Array<{ text: string }>)[0].text
    }
    try {
      await aggregate.connect(serverTransport)
      await client.connect(clientTransport)
      // A client may call a cached legacy name before discovering tools again.
      const firstTask = await call(oldSubmit)
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([newSubmit, newStatus])
      expect(await call(newStatus, { task_id: firstTask })).toBe('completed')
      const secondTask = await call(newSubmit)
      expect(secondTask).not.toBe(firstTask)
      expect(await call(oldStatus, { task_id: secondTask })).toBe('completed')
      expect(createInstance).toHaveBeenCalledTimes(1)
    } finally {
      await client.close()
      await aggregate.close()
    }
  })
})
