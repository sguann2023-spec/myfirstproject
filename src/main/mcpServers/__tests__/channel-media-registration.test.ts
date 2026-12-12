import { beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ entries: vi.fn(), fetch: vi.fn(), getAdapter: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: mocks.fetch } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {}, debug() {}, error() {} }) } }))
vi.mock('@main/utils', () => ({ getDataPath: () => '/tmp/mock-data' }))
vi.mock('@main/apiServer/utils/mcp', () => ({ setAggregateServerEntries: mocks.entries }))
vi.mock('@main/services/agents/services/AgentRuntimeAuthService', () => ({
  agentRuntimeAuthService: { ensureValidAccessToken: vi.fn() }
}))
vi.mock('@main/services/agents/services/channels/ChannelManager', () => ({
  channelManager: { getAdapter: mocks.getAdapter },
  registerAdapterFactory: vi.fn()
}))

const stubbedModules = [
  '@main/mcpServers/ai-library',
  '@main/mcpServers/artifact-server',
  '@main/mcpServers/assistant',
  '@main/mcpServers/audio-understand',
  '@main/mcpServers/blender-local',
  '@main/mcpServers/browser/server',
  '@main/mcpServers/claw',
  '@main/mcpServers/color-grade',
  '@main/mcpServers/cut-workflow',
  '@main/mcpServers/digital-human',
  '@main/mcpServers/draft-download',
  '@main/mcpServers/draft-elements',
  '@main/mcpServers/draft-management',
  '@main/mcpServers/draft-render',
  '@main/mcpServers/ffmpeg-media',
  '@main/mcpServers/figure-search',
  '@main/mcpServers/file-upload',
  '@main/mcpServers/filesystem',
  '@main/mcpServers/footage-search',
  '@main/mcpServers/image-generate',
  '@main/mcpServers/local-vision',
  '@main/mcpServers/image-understand',
  '@main/mcpServers/koubo-template',
  '@main/mcpServers/materials',
  '@main/mcpServers/media-search',
  '@main/mcpServers/photo-search',
  '@main/mcpServers/scrapt-tool',
  '@main/mcpServers/seed-audio',
  '@main/mcpServers/skills',
  '@main/mcpServers/social-copywriting',
  '@main/mcpServers/speech-generate',
  '@main/mcpServers/stock-search',
  '@main/mcpServers/storyboard-editor',
  '@main/mcpServers/subtitle-recognition',
  '@main/mcpServers/system',
  '@main/mcpServers/user-interaction',
  '@main/mcpServers/video-generate',
  '@main/mcpServers/video-portrait-matte',
  '@main/mcpServers/video-understand',
  '@main/mcpServers/voice-conversion',
  '@main/mcpServers/voice-library',
  '@main/mcpServers/workspaceMemory',
  '@main/mcpServers/zhipu-search'
]
class StubServer {
  mcpServer = { mock: true }
  createMcpServer() { return this.mcpServer }
}
beforeAll(() => {
  for (const name of stubbedModules) vi.doMock(name, () => ({ default: StubServer }))
})

// The real configuration of the WeChat-bound session that failed to deliver media.
const wechatConfiguration = {
  permission_mode: 'bypassPermissions',
  soul_enabled: true,
  selected_workspace_path: '/tmp/mock-workspace',
  wechat_channel: { channelId: 'fd113ec7', chatId: 'o9cq80@im.wechat' }
}

async function mount(configuration: Record<string, unknown>) {
  const { mountRuntimeMcpServers } = await import('../../services/agents/services/claudecode/tools/registry')
  const options: any = {}
  const autoAllowTools = new Set<string>()
  const result = await mountRuntimeMcpServers({
    options,
    session: { id: 'session', agent_id: 'agent', mcps: [], configuration, accessible_paths: ['/tmp/mock-workspace'] } as any,
    apiConfig: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' },
    cwd: '/tmp/mock-workspace',
    autoAllowTools,
    autonomousEnabled: true,
    isAssistant: false,
    imageGenerateServer: {} as any,
    videoGenerateServer: {} as any,
    getOrCreateBrowserServer: async () => new StubServer() as any,
    resolveSourceChannel: async () => undefined
  })
  return { options, autoAllowTools, result }
}

describe('channel-media runtime registration', () => {
  it('mounts send_media and auto-allows it for a WeChat-bound session', async () => {
    const { options, autoAllowTools, result } = await mount(wechatConfiguration)
    expect(options.mcpServers['channel-media']).toMatchObject({ type: 'sdk', name: 'channel-media' })
    expect(result.mountedRuntimeMcpServers).toContain('channel-media')
    expect(autoAllowTools.has('mcp__vectcut__channel-media__send_media')).toBe(true)

    const server = options.mcpServers['channel-media'].instance
    const listed = await server.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(listed.tools.map((tool: any) => tool.name)).toEqual(['send_media'])
    await server.close()
  })

  it('does not mount send_media for a session without a WeChat binding', async () => {
    const { options, autoAllowTools, result } = await mount({ permission_mode: 'bypassPermissions' })
    expect(options.mcpServers['channel-media']).toBeUndefined()
    expect(result.mountedRuntimeMcpServers).not.toContain('channel-media')
    expect(autoAllowTools.has('mcp__vectcut__channel-media__send_media')).toBe(false)
  })
})