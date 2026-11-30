import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), token: vi.fn(), get: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: mocks.fetch } }))
vi.mock('../vectcut-store', () => ({ getVectcutStore: () => ({ get: mocks.get }) }))
vi.mock('../../services/agents/services/AgentRuntimeAuthService', () => ({ agentRuntimeAuthService: { ensureValidAccessToken: mocks.token } }))
vi.mock('@main/services/CacheService', () => ({ CacheService: {} }))
vi.mock('@main/services/MCPService', () => ({ default: {} }))
vi.mock('@main/services/LoggerService', () => ({ loggerService: { withContext: () => ({ debug() {}, warn() {} }) } }))
vi.mock('@main/services/ReduxService', () => ({ reduxService: {} }))
vi.mock('@types', () => ({ DEFAULT_LOCAL_MCP_EXPOSURE_CONFIG: {}, LOCAL_MCP_EXTERNAL_AGENT_IDS: [] }))
import RemocnServer, { REMOCN_MCP_URL } from '../remocn'
import { createExposedAggregateMcpServerForAgent, setAggregateServerEntries } from '../../apiServer/utils/mcp'

describe('Remocn authenticated relay', () => {
  let client: Client
  let server: RemocnServer
  const remoteResult = { content: [{ type: 'text', text: 'Component preview URL' }], structuredContent: { previewUrl: 'https://remocn.dev/docs/typography/extrude-pop' } }
  beforeEach(async () => {
    mocks.fetch.mockReset()
    mocks.token.mockReset().mockResolvedValue('fixture-token')
    mocks.get.mockReset()
    mocks.fetch.mockImplementation(async (_url, init) => {
      if (init.method === 'DELETE') return new Response(null, { status: 200 })
      const request = JSON.parse(init.body)
      if (request.id === undefined) return new Response(null, { status: 202 })
      const result = request.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'remocn', version: '1' } }
        : remoteResult
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
        headers: { 'content-type': 'application/json', 'mcp-session-id': 'fixture-session' }
      })
    })
    server = new RemocnServer()
    client = new Client({ name: 'test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(remote)
    await client.connect(local)
  })
  afterEach(async () => { await client.close(); await server.mcpServer.close() })
  it('discovers only four read-only tools without network or login', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual(['search_components', 'get_component', 'plan_video', 'preview_component'])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint && tool.inputSchema.additionalProperties === false)).toBe(true)
    expect(tools[0].description).toContain('PPT-style')
    expect(tools[3].description).toContain('no local MP4')
    for (const tool of tools) {
      expect(tool.description).toContain('independent GIF-like motion graphics')
      expect(tool.description).toContain('must not transcribe the speaker')
      expect(tool.description).toContain('Always use caption-template for speech-synchronized caption animation')
    }
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.token).not.toHaveBeenCalled()
  })
  it('forwards replacement props, authenticates only the fixed relay and cleans up the session', async () => {
    const result = await client.callTool({ name: 'preview_component', arguments: { name: 'extrude-pop', props: { letter: '巨划算', faceColor: '#fff' } } })
    expect(result).toMatchObject(remoteResult)
    for (const [url, init] of mocks.fetch.mock.calls) {
      expect(url).toBe(REMOCN_MCP_URL)
      expect(init.headers.get('Authorization')).toBe('Bearer fixture-token')
      expect(init.redirect).toBe('error')
    }
    const call = mocks.fetch.mock.calls.map(([, init]) => init.body && JSON.parse(init.body)).find((request) => request?.method === 'tools/call')
    expect(call.params.arguments.props.letter).toBe('巨划算')
    expect(mocks.fetch.mock.calls.some(([, init]) => init.method === 'DELETE')).toBe(true)
  })
  it('rejects unknown tools and invalid arguments before connecting', async () => {
    for (const args of [
      { name: 'render_video', arguments: {} },
      { name: 'search_components', arguments: { query: 'title', limit: 51 } },
      { name: 'plan_video', arguments: { brief: 'launch', durationSeconds: 601 } },
      { name: 'get_component', arguments: { name: 'extrude-pop', endpoint: 'https://bad.example' } }
    ]) expect((await client.callTool(args)).isError).toBe(true)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it('uses stored API key if login refresh is unavailable', async () => {
    mocks.token.mockRejectedValue(new Error('not logged in'))
    mocks.get.mockImplementation((key) => key === 'auth.vectcut_api_key' ? 'fixture-api-key' : undefined)
    expect((await client.callTool({ name: 'get_component', arguments: { name: 'extrude-pop' } })).isError).not.toBe(true)
    expect(mocks.fetch.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer fixture-api-key')
  })
  it('does not expose credentials or raw relay errors', async () => {
    mocks.fetch.mockRejectedValue(new Error('fixture-token upstream failure'))
    const result = await client.callTool({ name: 'get_component', arguments: { name: 'extrude-pop' } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).not.toContain('fixture-token')
  })
  it('rejects oversized responses', async () => {
    mocks.fetch.mockResolvedValue(new Response('{}', { headers: { 'content-length': String(9 * 1024 * 1024), 'content-type': 'application/json' } }))
    expect((await client.callTool({ name: 'get_component', arguments: { name: 'extrude-pop' } })).isError).toBe(true)
  })
  it('exposes and forwards Remocn tools through the external aggregate bridge', async () => {
    setAggregateServerEntries([{ serverId: 'remocn', serverName: 'remocn', timeoutMs: 70_000, createInstance: () => new RemocnServer().mcpServer }])
    const aggregate = await createExposedAggregateMcpServerForAgent('codex' as never)
    const aggregateClient = new Client({ name: 'aggregate-test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    try {
      await aggregate.connect(remote)
      await aggregateClient.connect(local)
      const { tools } = await aggregateClient.listTools()
      expect(tools).toHaveLength(4)
      expect(tools.map((tool) => tool.name)).toContain('mcp__vectcut__remocnGetComponent')
      expect(mocks.fetch).not.toHaveBeenCalled()
      expect(await aggregateClient.callTool({ name: 'mcp__vectcut__remocnGetComponent', arguments: { name: 'extrude-pop' } })).toMatchObject(remoteResult)
    } finally {
      await aggregateClient.close()
      await aggregate.close()
      setAggregateServerEntries([])
    }
  })
})
