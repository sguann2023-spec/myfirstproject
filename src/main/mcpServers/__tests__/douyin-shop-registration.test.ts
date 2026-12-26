import { beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ entries: vi.fn(), fetch: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: mocks.fetch } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {}, debug() {}, error() {} }) } }))
vi.mock('@main/utils', () => ({ getDataPath: () => '/tmp/mock-data' }))
vi.mock('@main/apiServer/utils/mcp', () => ({ setAggregateServerEntries: mocks.entries }))
vi.mock('@main/services/agents/services/AgentRuntimeAuthService', () => ({
  agentRuntimeAuthService: { ensureValidAccessToken: vi.fn() }
}))
vi.mock('../../services/WindowService', () => ({ windowService: { getMainWindow: () => null } }))

// Keep only the new server real. Constructing unrelated media servers must not
// touch Electron stores, cloud services or workspace files in these tests.
const stubbedModules = [
  "@main/mcpServers/ai-library",
  "@main/mcpServers/artifact-server",
  "@main/mcpServers/assistant",
  "@main/mcpServers/audio-understand",
  "@main/mcpServers/blender-local",
  "@main/mcpServers/browser/server",
  "@main/mcpServers/channel-media",
  "@main/mcpServers/claw",
  "@main/mcpServers/color-grade",
  "@main/mcpServers/cut-workflow",
  "@main/mcpServers/digital-human",
  "@main/mcpServers/draft-download",
  "@main/mcpServers/draft-elements",
  "@main/mcpServers/draft-management",
  "@main/mcpServers/draft-render",
  "@main/mcpServers/ffmpeg-media",
  "@main/mcpServers/figure-search",
  "@main/mcpServers/file-upload",
  "@main/mcpServers/filesystem",
  "@main/mcpServers/footage-search",
  "@main/mcpServers/image-generate",
  "@main/mcpServers/local-vision",
  "@main/mcpServers/image-understand",
  "@main/mcpServers/koubo-template",
  "@main/mcpServers/materials",
  "@main/mcpServers/media-search",
  "@main/mcpServers/photo-search",
  "@main/mcpServers/scrapt-tool",
  "@main/mcpServers/sound",
  "@main/mcpServers/skills",
  "@main/mcpServers/social-copywriting",
  "@main/mcpServers/speech-generate",
  "@main/mcpServers/stock-search",
  "@main/mcpServers/storyboard-editor",
  "@main/mcpServers/subtitle-recognition",
  "@main/mcpServers/system",
  "@main/mcpServers/user-interaction",
  "@main/mcpServers/video-generate",
  "@main/mcpServers/video-portrait-matte",
  "@main/mcpServers/video-understand",
  "@main/mcpServers/voice-conversion",
  "@main/mcpServers/voice-library",
  "@main/mcpServers/workspaceMemory",
  "@main/mcpServers/zhipu-search"
]
class StubServer {
  mcpServer = { mock: true }
  createMcpServer() { return this.mcpServer }
}
beforeAll(() => {
  for (const name of stubbedModules) vi.doMock(name, () => ({ default: StubServer }))
})

describe('Sound runtime registration', () => {
  it('registers Sound on both surfaces and keeps the external legacy aliases', async () => {
    const { mountRuntimeMcpServers } = await import('../../services/agents/services/claudecode/tools/registry')
    const options: any = {}
    await mountRuntimeMcpServers({
      options, session: { id: 'sound-test', agent_id: 'agent', mcps: [] } as any,
      apiConfig: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' },
      cwd: '/tmp/mock-workspace', autonomousEnabled: false, isAssistant: false,
      imageGenerateServer: {} as any, videoGenerateServer: {} as any,
      getOrCreateBrowserServer: async () => new StubServer() as any,
      resolveSourceChannel: async () => undefined
    })
    expect(options.mcpServers.sound).toMatchObject({ name: 'sound', longRunning: true, timeout: 35 * 60 })
    expect(options.mcpServers['seed-audio']).toBeUndefined()

    const { initializeLocalAggregateMcpService } = await import('../../services/LocalAggregateMcpService')
    await initializeLocalAggregateMcpService()
    const entries = mocks.entries.mock.lastCall![0]
    expect(entries.some((entry: any) => entry.serverId === 'seed-audio')).toBe(false)
    expect(entries.find((entry: any) => entry.serverId === 'sound')).toMatchObject({
      serverName: 'sound',
      legacyToolNames: { submit: 'mcp__vectcut__seedAudioSubmit', task_status: 'mcp__vectcut__seedAudioTaskStatus' }
    })
  })
})

describe('Media animation runtime registration', () => {
  it('discovers the same new tools in the editing session and local aggregate', async () => {
    const { mountRuntimeMcpServers } = await import('../../services/agents/services/claudecode/tools/registry')
    const options: any = {}
    const mounted = await mountRuntimeMcpServers({
      options, session: { id: 'media-animation-test', agent_id: 'agent', mcps: [] } as any,
      apiConfig: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' },
      cwd: '/tmp/mock-workspace', autonomousEnabled: false, isAssistant: false,
      imageGenerateServer: {} as any, videoGenerateServer: {} as any,
      getOrCreateBrowserServer: async () => new StubServer() as any,
      resolveSourceChannel: async () => undefined
    })
    expect(mounted.mountedRuntimeMcpServers).toContain('media-animation')
    const { initializeLocalAggregateMcpService } = await import('../../services/LocalAggregateMcpService')
    await initializeLocalAggregateMcpService()
    const entries = mocks.entries.mock.lastCall![0]
    // The aggregate has no bound conversation and must not expose workspace memory.
    expect(entries.some((item: any) => item.serverId === 'agent-memory')).toBe(false)
    for (const [namespace, expected] of [
      ['media-animation', ['list_media_animations', 'preview_media_animation', 'render_media_animation']],
      ['flower-text', ['search_flower_text_presets', 'preview_flower_text_preset', 'add_flower_text_preset']],
      ['text-template', ['search_text_templates', 'preview_text_template', 'add_text_template_preset']],
      ['video-effect', ['search_video_effects', 'preview_video_effect', 'set_video_effects']],
      ['video-transition', ['search_video_transitions', 'preview_video_transition', 'set_video_transition']]
    ] as const) {
      expect(mounted.mountedRuntimeMcpServers).toContain(namespace)
      const entry = entries.find((item: any) => item.serverId === namespace)
      expect(entry).toMatchObject({ serverName: namespace })
      for (const server of [options.mcpServers[namespace].instance, entry.createInstance()]) {
        const { tools } = await server.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
        expect(tools.map((tool: any) => tool.name)).toEqual(expected)
        await server.close()
      }
    }
  })
})

describe('Douyin shop runtime registration', () => {
  it('mounts the SDK server without approval registration beside scrapt in agent sessions', async () => {
    const { mountRuntimeMcpServers } = await import('../../services/agents/services/claudecode/tools/registry')
    const options: any = {}
    const result = await mountRuntimeMcpServers({
      options, session: { id: 'session', agent_id: 'agent', mcps: [] } as any,
      apiConfig: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' },
      cwd: '/tmp/mock-workspace', autonomousEnabled: false, isAssistant: false,
      imageGenerateServer: {} as any, videoGenerateServer: {} as any,
      getOrCreateBrowserServer: async () => new StubServer() as any,
      resolveSourceChannel: async () => undefined
    })
    expect(options.mcpServers['douyin-shop-search']).toMatchObject({ type: 'sdk', name: 'douyin-shop-search', timeout: 180 })
    expect(options.mcpServers.scrapt).toBeDefined()
    expect(options.mcpServers.blender).toBeUndefined()
    expect(options.mcpServers['blender-local']).toMatchObject({
      type: 'sdk', name: 'blender-local', longRunning: true, timeout: 3660
    })
    expect(result.mountedRuntimeMcpServers).toContain('blender-local')
    expect(options.mcpServers['caption-template']).toMatchObject({
      type: 'sdk', name: 'caption-template', longRunning: true, timeout: 31 * 60
    })
    expect(options.mcpServers['local-video-project']).toMatchObject({
      type: 'sdk', name: 'local-video-project', longRunning: true, timeout: 6 * 60
    })
    expect(result.mountedRuntimeMcpServers).toContain('local-video-project')
    expect(options.mcpServers['local-vision']).toMatchObject({ type: 'sdk', name: 'local-vision', longRunning: true, timeout: 360 })
    expect(result.mountedRuntimeMcpServers).toContain('local-vision')
    const projectServer = options.mcpServers['local-video-project'].instance
    const projectTools = await projectServer.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(projectTools.tools.map((tool: any) => tool.name)).toEqual([
      'render_local_video_project', 'compare_local_video_reference', 'export_local_video_otio'
    ])
    await projectServer.close()
    expect(result.mountedRuntimeMcpServers).toContain('caption-template')
    expect(options.mcpServers['subtitle-template']).toBeUndefined()
    expect(result.mountedRuntimeMcpServers).not.toContain('subtitle-template')
    expect(result.mountedRuntimeMcpServers).not.toContain('blender')
    expect(result.mountedRuntimeMcpServers).toContain('douyin-shop-search')
    const server = options.mcpServers['douyin-shop-search'].instance
    const tools = await server.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(tools.tools).toHaveLength(40)
    expect(mocks.fetch).not.toHaveBeenCalled()
    await server.close()
  })

  it('adds the same real server to the local aggregate catalog', async () => {
    const { initializeLocalAggregateMcpService } = await import('../../services/LocalAggregateMcpService')
    await initializeLocalAggregateMcpService()
    const entries = mocks.entries.mock.calls[0][0]
    expect(entries.some((item: any) => item.serverId === 'subtitle-template')).toBe(false)
    const entry = entries.find((entry: any) => entry.serverId === 'douyin-shop-search')
    expect(entry.serverName).toBe('douyin-shop-search')
    expect(entries.some((item: any) => item.serverId === 'blender' || item.serverName === 'blender')).toBe(false)
    expect(entries.some((item: any) => item.serverId === 'blender-local')).toBe(false)
    expect(entries.some((entry: any) => entry.serverId === 'scrapt')).toBe(true)
    expect(entries.find((entry: any) => entry.serverId === 'local-vision')).toMatchObject({
      serverName: 'local-vision', timeoutMs: 6 * 60 * 1000
    })
    const captionEntry = entries.find((entry: any) => entry.serverId === 'caption-template')
    const projectEntry = entries.find((entry: any) => entry.serverId === 'local-video-project')
    expect(projectEntry).toMatchObject({ serverName: 'local-video-project', timeoutMs: 6 * 60 * 1000 })
    const projectServer = projectEntry.createInstance()
    const projectTools = await projectServer.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(projectTools.tools).toHaveLength(3)
    await projectServer.close()
    expect(captionEntry).toMatchObject({ serverName: 'caption-template', timeoutMs: 31 * 60 * 1000 })
    const captionServer = captionEntry.createInstance()
    const captionTools = await captionServer.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(captionTools.tools).toHaveLength(3)
    await captionServer.close()
    const server = entry.createInstance()
    const tools = await server.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(tools.tools.map((tool: any) => tool.name)).toContain('search_products')
    expect(mocks.fetch).not.toHaveBeenCalled()
    await server.close()
  })
})
