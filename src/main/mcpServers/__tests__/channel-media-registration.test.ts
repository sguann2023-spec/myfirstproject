import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ entries: vi.fn(), fetch: vi.fn(), getAdapter: vi.fn(), getSession: vi.fn(), getDataPath: vi.fn(() => '/tmp/mock-data') }))
vi.mock('electron', () => ({ net: { fetch: mocks.fetch } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {}, debug() {}, error() {} }) } }))
vi.mock('@main/utils', () => ({ getDataPath: mocks.getDataPath }))
vi.mock('@main/services/agents/services/SessionService', () => ({ sessionService: { getSession: mocks.getSession } }))
vi.mock('@main/apiServer/utils/mcp', () => ({
  setAggregateServerEntries: mocks.entries,
  getMCPServersFromRedux: async () => [{ id: 'custom-memory', name: 'memory' }]
}))
vi.mock('@main/services/agents/services/AgentRuntimeAuthService', () => ({
  agentRuntimeAuthService: { ensureValidAccessToken: vi.fn() }
}))
vi.mock('@main/services/agents/services/channels/ChannelManager', () => ({
  channelManager: { getAdapter: mocks.getAdapter },
  registerAdapterFactory: vi.fn()
}))
vi.mock('../../services/WindowService', () => ({ windowService: { getMainWindow: () => null } }))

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
  '@main/mcpServers/footage-search',
  '@main/mcpServers/image-generate',
  '@main/mcpServers/local-vision',
  '@main/mcpServers/image-understand',
  '@main/mcpServers/koubo-template',
  '@main/mcpServers/materials',
  '@main/mcpServers/media-search',
  '@main/mcpServers/photo-search',
  '@main/mcpServers/scrapt-tool',
  '@main/mcpServers/sound',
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
  soul_enabled: true,
  selected_workspace_path: '/tmp/mock-workspace',
  wechat_channel: { channelId: 'fd113ec7', chatId: 'o9cq80@im.wechat' }
}

async function mount(configuration: Record<string, unknown>, cwd = '/tmp/mock-workspace', mcps: string[] = [], isAssistant = false,
  desktopVideoAudioReview?: boolean) {
  const { mountRuntimeMcpServers } = await import('../../services/agents/services/claudecode/tools/registry')
  const options: any = {}
  const result = await mountRuntimeMcpServers({
    options,
    session: { id: 'session', agent_id: 'agent', mcps, configuration, accessible_paths: [cwd] } as any,
    apiConfig: { host: '127.0.0.1', port: 23333, apiKey: 'local-key' },
    cwd,
    autonomousEnabled: true,
    isAssistant,
    desktopVideoAudioReview,
    imageGenerateServer: {} as any,
    videoGenerateServer: {} as any,
    getOrCreateBrowserServer: async () => new StubServer() as any,
    resolveSourceChannel: async () => undefined
  })
  return { options, result }
}

describe('channel-media runtime registration', () => {
  it('mounts send_media for a WeChat-bound session', async () => {
    const { options, result } = await mount(wechatConfiguration)
    expect(options.mcpServers['channel-media']).toMatchObject({ type: 'sdk', name: 'channel-media' })
    expect(result.mountedRuntimeMcpServers).toContain('channel-media')
    expect(options.mcpServers['agent-memory']).toBeUndefined()
    expect(result.editingMemoryWorkspace).toBeUndefined()

    const server = options.mcpServers['channel-media'].instance
    const listed = await server.server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {})
    expect(listed.tools.map((tool: any) => tool.name)).toEqual(['send_media'])
    await server.close()
  })

  it('does not mount send_media for a session without a WeChat binding', async () => {
    const { options, result } = await mount({})
    expect(options.mcpServers['channel-media']).toBeUndefined()
    expect(result.mountedRuntimeMcpServers).not.toContain('channel-media')
  })

  it('only lets desktop chat list directories outside the workspace', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'filesystem-registry-'))
    const cwd = await mkdtemp(path.join(root, 'workspace-'))
    const assets = await mkdtemp(path.join(root, '素材-'))
    try {
      for (const desktop of [false, true]) {
        const { options } = await mount({}, cwd, [], false, desktop)
        const server = options.mcpServers.filesystem.instance
        try {
          const result = await server.server._requestHandlers.get('tools/call')({
            method: 'tools/call', params: { name: 'ls', arguments: { path: assets } }
          }, {})
          if (desktop) expect(result.content[0].text).toContain(path.basename(assets))
          else expect(result.content[0].text).toContain('Access denied')
          expect(Boolean(result.isError)).toBe(!desktop)
        } finally {
          await server.close()
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('skips retired IDs on a stored session while keeping configured custom tools', async () => {
    const { options } = await mount({}, undefined, ['retired-graph', 'retired-nowledge', 'custom-memory'])
    expect(options.mcpServers['retired-graph']).toBeUndefined()
    expect(options.mcpServers['retired-nowledge']).toBeUndefined()
    expect(options.mcpServers['custom-memory']).toMatchObject({ type: 'http', url: expect.stringContaining('/custom-memory/mcp') })
  })

  it.each([false, true])('rechecks the persisted desktop session before accessing editing memory (Assistant: %s)', async (isAssistant) => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'editing-memory-registry-'))
    const configuration = { selected_workspace_path: cwd }
    mocks.getSession.mockResolvedValue({ id: 'session', agent_id: 'agent', configuration, accessible_paths: [cwd] })
    const { options, result } = await mount(configuration, cwd, [], isAssistant)
    const server = options.mcpServers['agent-memory']?.instance
    try {
      expect(result.mountedRuntimeMcpServers).toContain('agent-memory')
      expect(result.editingMemoryWorkspace?.key).toEqual(expect.any(String))
      const call = server.server._requestHandlers.get('tools/call')
      const request = { method: 'tools/call', params: { name: 'memory', arguments: { action: 'list' } } }
      const found = await call(request, {})
      expect(JSON.parse(found.content[0].text)).toEqual({ updatedAt: null, entries: [] })
      expect(mocks.getSession).toHaveBeenCalledWith('agent', 'session')
      mocks.getSession.mockResolvedValue(null)
      const removed = await call(request, {})
      expect(removed.isError).toBe(true)
    } finally {
      await server?.close()
      await rm(cwd, { recursive: true, force: true })
    }
  })
})