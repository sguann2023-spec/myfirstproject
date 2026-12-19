import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

vi.mock('@main/services/CacheService', () => ({ CacheService: {} }))
vi.mock('@main/services/MCPService', () => ({ default: {} }))
vi.mock('@main/services/LoggerService', () => ({ loggerService: { withContext: () => ({ debug() {}, warn() {} }) } }))
vi.mock('@main/services/ReduxService', () => ({ reduxService: {} }))
vi.mock('@types', () => ({ DEFAULT_LOCAL_MCP_EXPOSURE_CONFIG: {}, LOCAL_MCP_EXTERNAL_AGENT_IDS: [] }))
import { createExposedAggregateMcpServerForAgent, setAggregateServerEntries } from '../../apiServer/utils/mcp'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  await Promise.allSettled(cleanups.splice(0).map((close) => close()))
  setAggregateServerEntries([])
})

async function connect(timeoutMs: number, instructions?: string) {
  let notifyStarted: () => void = () => undefined
  const started = new Promise<void>((resolve) => { notifyStarted = resolve })
  let receivedSignal: AbortSignal | undefined
  setAggregateServerEntries([{
    serverId: 'caption-template', serverName: 'caption-template', timeoutMs,
    createInstance: () => {
      const server = new McpServer({ name: 'caption-test', version: '1' }, { capabilities: { tools: {} }, ...(instructions ? { instructions } : {}) })
      server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'render_caption_template', inputSchema: { type: 'object' } }] }))
      server.server.setRequestHandler(CallToolRequestSchema, async (_request, extra) => {
        receivedSignal = extra.signal
        notifyStarted()
        await new Promise<void>((_resolve, reject) => extra.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
        return { content: [] }
      })
      cleanups.push(() => server.close())
      return server
    }
  }])
  const aggregate = await createExposedAggregateMcpServerForAgent('codex' as never)
  const client = new Client({ name: 'aggregate-test', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await aggregate.connect(serverTransport)
  await client.connect(clientTransport)
  cleanups.push(() => client.close(), () => aggregate.close())
  const { tools } = await client.listTools()
  return { client, tool: tools[0].name, started, signal: () => receivedSignal }
}

describe('Caption renders through the external aggregate MCP', () => {
  it('uses the entry timeout instead of the SDK default and cancels the inner render', async () => {
    const connection = await connect(40)
    const pending = connection.client.callTool({ name: connection.tool, arguments: {} })
    await expect(pending).rejects.toThrow(/timed out/i)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(connection.signal()?.aborted).toBe(true)
  })
  it('forwards client cancellation across the aggregate bridge', async () => {
    const connection = await connect(1000)
    const abort = new AbortController()
    const pending = connection.client.callTool({ name: connection.tool, arguments: {} }, undefined, { signal: abort.signal })
    await connection.started
    abort.abort()
    await expect(pending).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(connection.signal()?.aborted).toBe(true)
  })
  it('exposes mounted server instructions at initialize instead of repeating them per tool', async () => {
    const connection = await connect(1000, 'Only edit project.json in the workspace.')
    expect(connection.client.getInstructions()).toContain('Only edit project.json in the workspace.')
  })
})
