import type { MCPServer, MCPTool } from '@types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CacheService } from '../CacheService'

vi.mock('@main/apiServer/utils/mcp', () => ({
  getMCPServersFromRedux: vi.fn()
}))

vi.mock('@main/mcpServers/factory', () => ({ createInMemoryMCPServer: vi.fn() }))
vi.mock('@main/utils', () => ({}))
vi.mock('@main/utils/process', () => ({}))
vi.mock('@main/utils/shell-env', () => ({ default: vi.fn() }))
vi.mock('@shared/utils', () => ({ defaultAppHeaders: vi.fn() }))
vi.mock('@mcp-trace/trace-core', () => ({
  TraceMethod: () => () => undefined,
  withSpanFunc: (_name: string, _tag: string, fn: (...args: unknown[]) => unknown, args: unknown[]) => fn(...args)
}))
vi.mock('electron', () => ({ app: { getVersion: vi.fn(() => 'test') }, net: { fetch: vi.fn() } }))
vi.mock('../DxtService', () => ({ default: class {} }))
vi.mock('../mcp/oauth/callback', () => ({ CallBackServer: class {} }))
vi.mock('../mcp/oauth/provider', () => ({ McpOAuthClientProvider: class {} }))

vi.mock('@main/services/WindowService', () => ({
  windowService: {
    getMainWindow: vi.fn(() => null)
  }
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: vi.fn(() => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    }))
  }
}))

import { getMCPServersFromRedux } from '@main/apiServer/utils/mcp'
import { createInMemoryMCPServer } from '@main/mcpServers/factory'
import mcpService from '../MCPService'

const baseInputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[] } = {
  type: 'object',
  properties: {},
  required: []
}

const createTool = (overrides: Partial<MCPTool>): MCPTool => ({
  id: `${overrides.serverId}__${overrides.name}`,
  name: overrides.name ?? 'tool',
  description: overrides.description,
  serverId: overrides.serverId ?? 'server',
  serverName: overrides.serverName ?? 'server',
  inputSchema: baseInputSchema,
  type: 'mcp',
  ...overrides
})

describe('MCPService retired built-ins', () => {
  const event = null as unknown as Electron.IpcMainInvokeEvent

  afterEach(() => {
    CacheService.clear()
    vi.clearAllMocks()
  })

  it.each(['@cherry/memory', '@cherry/nowledge-mem'])('rejects stale direct requests for %s before using clients or caches', async (name) => {
    const server: MCPServer = { id: 'legacy', name, type: 'inMemory', isActive: true }
    const key = JSON.stringify({ args: [], id: server.id })
    CacheService.set(`mcp:list_tool:${key}`, [createTool({ serverId: server.id, serverName: name })], 5000)

    await expect(mcpService.initClient(server)).rejects.toThrow('has been retired')
    await expect(mcpService.listTools(event, server)).rejects.toThrow('has been retired')
    await expect(mcpService.callTool(event, { server, name: 'tool', args: {} })).rejects.toThrow('has been retired')
    expect(createInMemoryMCPServer).not.toHaveBeenCalled()
  })
})

describe('MCPService.listAllActiveServerTools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('filters disabled tools per server', async () => {
    const servers: MCPServer[] = [
      {
        id: 'alpha',
        name: 'Alpha',
        isActive: true,
        disabledTools: ['disabled_tool']
      },
      {
        id: 'beta',
        name: 'Beta',
        isActive: true
      }
    ]

    vi.mocked(getMCPServersFromRedux).mockResolvedValue(servers)

    const listToolsSpy = vi.spyOn(mcpService as any, 'listToolsImpl').mockImplementation(async (server: any) => {
      if (server.id === 'alpha') {
        return [
          createTool({ name: 'enabled_tool', serverId: server.id, serverName: server.name }),
          createTool({ name: 'disabled_tool', serverId: server.id, serverName: server.name })
        ]
      }
      return [createTool({ name: 'beta_tool', serverId: server.id, serverName: server.name })]
    })

    const tools = await mcpService.listAllActiveServerTools()

    expect(listToolsSpy).toHaveBeenCalledTimes(2)
    expect(tools.map((tool) => tool.name)).toEqual(['enabled_tool', 'beta_tool'])
  })
})

describe('MCPService.callTool', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('coerces stringified structured fields according to tool input schema before invocation', async () => {
    const server = {
      id: 'video',
      name: 'video',
      isActive: true
    } as MCPServer

    const clientCallTool = vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] })
    vi.spyOn(mcpService as any, 'initClient').mockResolvedValue({
      callTool: clientCallTool
    })
    vi.spyOn(mcpService as any, 'listToolsImpl').mockResolvedValue([
      createTool({
        serverId: 'video',
        serverName: 'video',
        name: 'generate_video',
        inputSchema: {
          type: 'object',
          properties: {
            model: { type: 'string' },
            content: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string' },
                  text: { type: 'string' },
                  role: { type: 'string' },
                  image_url: {
                    type: 'object',
                    properties: {
                      url: { type: 'string' }
                    }
                  }
                }
              }
            }
          },
          required: ['content']
        }
      })
    ])

    await mcpService.callTool(null as unknown as Electron.IpcMainInvokeEvent, {
      server,
      name: 'generate_video',
      args: {
        model: 'seedance-2.5',
        content:
          '[{"type":"image_url","image_url":{"url":"file:///tmp/ref.jpg"},"role":"reference_image"},{"type":"text","text":"hello"}]'
      }
    })

    expect(clientCallTool).toHaveBeenCalledWith(
      {
        name: 'generate_video',
        arguments: {
          model: 'seedance-2.5',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: 'file:///tmp/ref.jpg'
              },
              role: 'reference_image'
            },
            {
              type: 'text',
              text: 'hello'
            }
          ]
        }
      },
      undefined,
      expect.objectContaining({
        timeout: 60000
      })
    )
  })
})
