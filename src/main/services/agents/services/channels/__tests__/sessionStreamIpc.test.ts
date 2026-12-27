import { normalizeChatError } from '../../../../../../shared/chatError'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getEventListeners } from 'node:events'
import { runInNewContext } from 'node:vm'
import { transpileModule } from 'typescript'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { handleMock, publishMock, getSessionMock, listSessionsMock, createSessionMessageMock, sessionChangedMock, loggerError } = vi.hoisted(() => ({
  handleMock: vi.fn(),
  publishMock: vi.fn(),
  getSessionMock: vi.fn(),
  listSessionsMock: vi.fn(),
  createSessionMessageMock: vi.fn(),
  sessionChangedMock: vi.fn(),
  loggerError: vi.fn()
}))
const { updateContextMock, tokenStatsMock, contextGenerationMock, mainWebContents } = vi.hoisted(() => ({
  updateContextMock: vi.fn(), tokenStatsMock: vi.fn(), contextGenerationMock: vi.fn(async () => 0),
  mainWebContents: { send: vi.fn(), mainFrame: {}, isDestroyed: vi.fn(() => false) }
}))
const { resolveMemoryWorkspace, getMemorySnapshot, subscribeMemory, saveMemory } = vi.hoisted(() => ({
  resolveMemoryWorkspace: vi.fn(), getMemorySnapshot: vi.fn(),
  subscribeMemory: vi.fn((_listener: (workspaceKey: string) => void) => () => undefined),
  saveMemory: vi.fn()
}))

const { listArtifactsMock, registerArtifactMock } = vi.hoisted(() => ({ listArtifactsMock: vi.fn(), registerArtifactMock: vi.fn() }))
vi.mock('@main/services/artifactIndex', () => ({
  listArtifacts: listArtifactsMock, registerArtifact: registerArtifactMock, artifactTypes: ['project', 'draft', 'video', 'image', 'audio', 'document']
}))

vi.mock('@main/services/EditingMemoryService', () => ({
  resolveEditingMemoryWorkspace: resolveMemoryWorkspace,
  editingMemoryStore: { getMemory: getMemorySnapshot, subscribe: subscribeMemory, write: saveMemory }
}))
const { draftCall, digitalHumanCall, packagingCall, exportCall, seedAudioCall, persistDirect, saveTurn } = vi.hoisted(() => ({
  draftCall: vi.fn(), digitalHumanCall: vi.fn(), packagingCall: vi.fn(), exportCall: vi.fn(), seedAudioCall: vi.fn(),
  persistDirect: vi.fn(), saveTurn: vi.fn()
}))
const { wechatSend, wechatGetChannel, wechatGetAdapter } = vi.hoisted(() => ({
  wechatSend: vi.fn(), wechatGetChannel: vi.fn(), wechatGetAdapter: vi.fn()
}))
const { activateWechat, updateSessionMock, deleteSessionMock, wechatFindBySessionId, wechatUpdateChannel } = vi.hoisted(() => ({
  activateWechat: vi.fn(), updateSessionMock: vi.fn(), deleteSessionMock: vi.fn(),
  wechatFindBySessionId: vi.fn(), wechatUpdateChannel: vi.fn()
}))

vi.mock('../../ChannelService', () => ({ channelService: {
  getChannel: wechatGetChannel, findBySessionId: wechatFindBySessionId, updateChannel: wechatUpdateChannel
} }))
vi.mock('../ChannelManager', () => ({ channelManager: { getAdapter: wechatGetAdapter } }))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), error: loggerError, warn: vi.fn(), debug: vi.fn(), silly: vi.fn() })
  }
}))

vi.mock('@shared/IpcChannel', () => ({
  IpcChannel: {
    AgentSessionStream_Subscribe: 'AgentSessionStream_Subscribe',
    AgentSessionStream_Unsubscribe: 'AgentSessionStream_Unsubscribe',
    AgentSessionStream_Abort: 'AgentSessionStream_Abort',
    AgentSessionStream_Chunk: 'AgentSessionStream_Chunk',
    CherryChatStream_SessionCreate: 'CherryChatStream_SessionCreate',
    CherryChatStream_SessionGet: 'CherryChatStream_SessionGet',
    CherryChatStream_TokenStats: 'CherryChatStream_TokenStats',
    CherryChatStream_EditingMemoryGet: 'CherryChatStream_EditingMemoryGet',
    CherryChatStream_EditingMemorySave: 'CherryChatStream_EditingMemorySave',
    CherryChatStream_EditingMemoryChanged: 'CherryChatStream_EditingMemoryChanged',
    CherryChatStream_SessionUpdate: 'CherryChatStream_SessionUpdate',
    CherryChatStream_SessionDelete: 'CherryChatStream_SessionDelete',
    CherryChatStream_SessionList: 'CherryChatStream_SessionList',
    CherryChatStream_MessageCreate: 'CherryChatStream_MessageCreate',
    CherryChatStream_MessageList: 'CherryChatStream_MessageList',
    CherryChatStream_Abort: 'CherryChatStream_Abort',
    CherryChatStream_Subscribe: 'CherryChatStream_Subscribe',
    CherryChatStream_Unsubscribe: 'CherryChatStream_Unsubscribe',
    CherryChatStream_Chunk: 'CherryChatStream_Chunk',
    CherryChatStream_DraftRequest: 'CherryChatStream_DraftRequest',
    CherryChatStream_TextAddRequest: 'CherryChatStream_TextAddRequest',
    CherryChatStream_DigitalHumanRequest: 'CherryChatStream_DigitalHumanRequest',
    CherryChatStream_SeedAudioRequest: 'CherryChatStream_SeedAudioRequest',
    AgentSession_Changed: 'AgentSession_Changed'
  }
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: handleMock,
    on: vi.fn()
  },
  app: { getPath: vi.fn(() => '/tmp') }
}))

vi.mock('@mcp-trace/trace-core', () => ({ TraceMethod: () => () => undefined }))

vi.mock('@main/apiServer/services/models', () => ({
  modelsService: {
    getModels: vi.fn()
  }
}))

vi.mock('@main/mcpServers/draft-download', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', exportCall]]) } }
} }))
vi.mock('@main/mcpServers/draft-elements', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', draftCall]]) } }
} }))
vi.mock('@main/mcpServers/draft-management', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', draftCall]]) } }
} }))
vi.mock('@main/mcpServers/digital-human', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', digitalHumanCall]]) } }
} }))
vi.mock('@main/mcpServers/koubo-template', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', packagingCall]]) } }
} }))
vi.mock('@main/mcpServers/sound', () => ({ default: class {
  mcpServer = { server: { _requestHandlers: new Map([['tools/call', seedAudioCall]]) } }
} }))
vi.mock('@main/mcpServers/speech-generate', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/image-generate', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/video-generate', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/voice-conversion', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/social-copywriting', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/subtitle-recognition', () => ({ default: class MockMcpServer {} }))
vi.mock('@main/mcpServers/video-understand', () => ({ default: class MockMcpServer {} }))

vi.mock('@main/utils', () => ({
  getDataPath: vi.fn(() => '/tmp/data')
}))
vi.mock('@main/utils/locales', () => ({ t: vi.fn((key: string) => key) }))

vi.mock('../../../database/schema', () => ({ agentsTable: {} }))
vi.mock('../directRequestPersistence', () => ({ persistDirectRequestExchange: persistDirect }))
vi.mock('../../../database/repositories/agentTurnRepository', () => ({ agentTurnRepository: { save: saveTurn } }))
vi.mock('../../builtin/BuiltinAgentIds', () => ({ CHERRY_CLAW_AGENT_ID: 'builtin-agent' }))
vi.mock('../../claudecode/session-architecture/ConversationSegmentService', () => ({
  conversationSegmentService: { getActiveSegment: vi.fn(async () => ({ id: 'segment' })) }
}))

vi.mock('../../../../WindowService', () => ({
  windowService: {
    getMainWindow: vi.fn(() => ({ isDestroyed: () => false, webContents: Object.assign(mainWebContents, { send: sessionChangedMock }) }))
  }
}))

vi.mock('../../SessionService', () => ({
  sessionService: {
    getSession: getSessionMock,
    getTokenStats: tokenStatsMock,
    ingestTokenTelemetry: updateContextMock,
    onTokenStatsChanged: vi.fn(),
    getTokenContextGeneration: contextGenerationMock,
    invalidateTokenContext: vi.fn(),
    listSessions: listSessionsMock,
    updateSession: updateSessionMock,
    deleteSession: deleteSessionMock,
    createSession: vi.fn()
  }
}))

vi.mock('../../SessionMessageService', () => ({
  sessionMessageService: {
    createSessionMessage: createSessionMessageMock,
    listSessionMessages: vi.fn()
  }
}))

vi.mock('../ChannelMessageHandler', () => ({
  channelMessageHandler: {
    abortSession: vi.fn(() => false),
    activateWechatSession: activateWechat
  }
}))

vi.mock('../SessionStreamBus', () => ({
  sessionStreamBus: {
    publish: publishMock,
    subscribe: vi.fn(() => () => undefined),
    hasSubscribers: vi.fn(() => false),
    subscriberCount: vi.fn(() => 0)
  }
}))

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(times = 3) {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve()
  }
}

function createMockStream(
  stream: ReadableStream<any>,
  streamFinished: Promise<void> = Promise.resolve(),
  historyPersisted?: Promise<unknown>
) {
  return { stream, streamFinished, completion: Promise.resolve({}), ...(historyPersisted ? { historyPersisted } : {}) }
}

describe('sessionStreamIpc abort handling', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.useFakeTimers()
    getSessionMock.mockResolvedValue({
      id: 'session-1',
      agent_id: 'agent-1',
      model: 'claude-3',
      configuration: {}
    })
    listSessionsMock.mockResolvedValue({ sessions: [], total: 0 })
    activateWechat.mockReset().mockResolvedValue(undefined)
    updateSessionMock.mockReset()
    deleteSessionMock.mockReset().mockResolvedValue(true)
    wechatFindBySessionId.mockReset().mockResolvedValue(null)
    wechatUpdateChannel.mockReset().mockResolvedValue(null)
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
  })

  it('exposes matching token statistics methods in both preloads', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true })
    const typescript = readFileSync(new URL('../../../../../../preload/index.ts', import.meta.url), 'utf8')
    const start = typescript.indexOf('    getTokenStats: (sessionId: string)')
    const end = typescript.indexOf('\n    getEditingMemory:', start)
    expect(start).toBeGreaterThan(-1)
    const source = `const bridge = { ${typescript.slice(start, end)} }; bridge.getTokenStats('session')`
    runInNewContext(transpileModule(source, { compilerOptions: { target: 99 } }).outputText,
      { ipcRenderer: { invoke }, IpcChannel: { CherryChatStream_TokenStats: 'cherry-chat-stream:token-stats' } })
    expect(invoke).toHaveBeenLastCalledWith('cherry-chat-stream:token-stats', { sessionId: 'session' })
    const legacy = readFileSync(new URL('../../../../../../preload.js', import.meta.url), 'utf8')
    const line = legacy.split('\n').find(line => line.includes('getTokenStats:'))!
    expect(line).toBeTruthy()
    runInNewContext(`const bridge = { ${line} }; bridge.getTokenStats('legacy')`, { ipcRenderer: { invoke } })
    expect(invoke).toHaveBeenLastCalledWith('cherry-chat-stream:token-stats', { sessionId: 'legacy' })
  })

  it('authorizes token statistics before reading session history', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const getStats = handlers.get('CherryChatStream_TokenStats')
    expect(await getStats({ sender: {} }, { sessionId: 'session-1' })).toMatchObject({ ok: false, error: 'Untrusted sender' })
    expect(tokenStatsMock).not.toHaveBeenCalled()
    expect(await getStats({ sender: mainWebContents }, {})).toMatchObject({ ok: false })
    expect(await getStats({ sender: mainWebContents }, { sessionId: 'session-1', agent_id: 'other-agent' })).toMatchObject({ ok: false })
    tokenStatsMock.mockResolvedValue({ ok: true, historyComplete: true })
    expect(await getStats({ sender: mainWebContents }, { sessionId: 'session-1' })).toMatchObject({ ok: true })
    expect(tokenStatsMock).toHaveBeenCalledWith('agent-1', 'session-1')
  })

  it('resolves artifact IDs only in the requested session from the top-level main window', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const resolveArtifact = handlers.get('app:artifact-preview-resolve')
    const event = { sender: mainWebContents, senderFrame: mainWebContents.mainFrame }
    const artifactId = 'f5bda333-8c96-42c7-9c7d-c464836d023f'
    const payload = { sessionId: 'session-1', artifactId, filePath: '/ignored.mp4' }
    await expect(resolveArtifact({ ...event, sender: {} }, payload)).rejects.toThrow('Untrusted sender')
    await expect(resolveArtifact({ ...event, senderFrame: {} }, payload)).rejects.toThrow('Untrusted sender')
    await expect(resolveArtifact(event, { ...payload, artifactId: `${artifactId}/escape` })).rejects.toThrow('Invalid artifact ID')
    expect(getSessionMock).not.toHaveBeenCalled()
    getSessionMock.mockResolvedValueOnce(null)
    await expect(resolveArtifact(event, payload)).rejects.toThrow('Unknown session')
    expect(listArtifactsMock).not.toHaveBeenCalled()

    const dir = await mkdtemp(join(tmpdir(), 'artifact-preview-test-'))
    try {
      const filePath = join(dir, 'rough cut.mp4')
      await writeFile(filePath, 'preview fixture')
      listArtifactsMock.mockImplementation((sessionId) => sessionId === 'session-1'
        ? [{ id: artifactId, type: 'video', filePath, aliases: ['/private'] }] : [])
      expect(await resolveArtifact(event, payload)).toEqual({ status: 'file', filePath })
      getSessionMock.mockResolvedValueOnce({ id: 'session-2' })
      expect(await resolveArtifact(event, { ...payload, sessionId: 'session-2' })).toEqual({ status: 'not-found' })
      expect(listArtifactsMock.mock.calls).toEqual([['session-1'], ['session-2']])
      listArtifactsMock.mockReturnValueOnce([{ id: artifactId, type: 'video', filePath: join(dir, 'missing.mp4') }])
      expect(await resolveArtifact(event, payload)).toEqual({ status: 'unreadable' })
      listArtifactsMock.mockReturnValueOnce([{ id: artifactId, type: 'project' }])
      expect(await resolveArtifact(event, payload)).toEqual({ status: 'project' })
      listArtifactsMock.mockReturnValueOnce([{ id: artifactId, type: 'draft' }])
      expect(await resolveArtifact(event, payload)).toEqual({ status: 'unsupported' })
      expect(registerArtifactMock).not.toHaveBeenCalled()
    } finally {
      listArtifactsMock.mockReset()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('bridges editing memory using only session IDs and a payload-free listener', () => {
    const preload = readFileSync(new URL('../../../../../../preload/index.ts', import.meta.url), 'utf8')
    const start = preload.indexOf('    getEditingMemory:')
    const end = preload.indexOf('\n    updateSession:', start)
    const invoke = vi.fn()
    const on = vi.fn()
    const off = vi.fn()
    const changed = vi.fn()
    const scope = { ipcRenderer: { invoke, on, off }, changed, IpcChannel: {
      CherryChatStream_EditingMemoryGet: 'memory:get', CherryChatStream_EditingMemoryChanged: 'memory:changed'
    } }
    const source = `const bridge = { ${preload.slice(start, end)} }; bridge.getEditingMemory('agent', 'session'); bridge.onEditingMemoryChanged(changed)()`
    runInNewContext(transpileModule(source, { compilerOptions: { target: 99 } }).outputText, scope)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('memory:get', { agentId: 'agent', sessionId: 'session' })
    const listener = on.mock.calls[0][1]
    listener({}, { workspaceKey: 'internal' })
    expect(changed).toHaveBeenCalledExactlyOnceWith()
    expect(off).toHaveBeenCalledExactlyOnceWith('memory:changed', listener)
  })

  it('authorizes the top-level main window and reads editing memory only using current DB session scope', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const get = handlers.get('CherryChatStream_EditingMemoryGet')
    const event = { sender: mainWebContents, senderFrame: mainWebContents.mainFrame }
    const payload = { agentId: 'agent-1', sessionId: 'session-1', workspacePath: '/forged', key: 'forged' }
    expect(await get({ ...event, sender: {} }, payload)).toEqual({ ok: false, error: 'Untrusted sender' })
    expect(await get({ ...event, senderFrame: {} }, payload)).toEqual({ ok: false, error: 'Untrusted sender frame' })
    expect(await get(event, { sessionId: 'session-1' })).toMatchObject({ ok: false })
    expect(getSessionMock).not.toHaveBeenCalled()
    expect(await get(event, { ...payload, agentId: 'another-agent' })).toMatchObject({ ok: false })
    expect(resolveMemoryWorkspace).not.toHaveBeenCalled()

    const session = { id: 'session-1', agent_id: 'agent-1', configuration: { selected_workspace_path: '/trusted' } }
    const workspace = { key: 'from-db' }
    const updatedAt = '2026-12-22T12:00:00Z'
    getSessionMock.mockResolvedValueOnce(session)
    resolveMemoryWorkspace.mockResolvedValueOnce(workspace)
    getMemorySnapshot.mockResolvedValueOnce({ updatedAt, text: 'Start quickly', key: workspace.key, workspacePath: '/trusted' })
    expect(await get(event, payload)).toEqual({ ok: true, snapshot: { updatedAt, text: 'Start quickly' } })
    expect(getSessionMock).toHaveBeenLastCalledWith('agent-1', 'session-1')
    expect(resolveMemoryWorkspace).toHaveBeenCalledExactlyOnceWith(session)
    expect(getMemorySnapshot).toHaveBeenCalledExactlyOnceWith(workspace)
  })

  it('returns no snapshot for a protected or unbound workspace and hides internal read errors', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const get = handlers.get('CherryChatStream_EditingMemoryGet')
    const event = { sender: mainWebContents, senderFrame: mainWebContents.mainFrame }
    const payload = { agentId: 'agent-1', sessionId: 'session-1' }
    getSessionMock.mockResolvedValueOnce({ id: payload.sessionId, agent_id: payload.agentId, configuration: { wechat_channel: {} } })
    resolveMemoryWorkspace.mockResolvedValueOnce(null)
    expect(await get(event, payload)).toEqual({ ok: true, snapshot: null })
    expect(getMemorySnapshot).not.toHaveBeenCalled()
    resolveMemoryWorkspace.mockResolvedValueOnce({ key: 'private' })
    getMemorySnapshot.mockRejectedValueOnce(new Error('Unable to read /private/workspace'))
    expect(await get(event, payload)).toEqual({ ok: false, error: 'Unable to read editing memory' })
  })

  it('bridges editing memory saves with session IDs and the memory text', () => {
    const preload = readFileSync(new URL('../../../../../../preload/index.ts', import.meta.url), 'utf8')
    const start = preload.indexOf('    saveEditingMemory:')
    const end = preload.indexOf('\n    updateSession:', start)
    expect(start).toBeGreaterThan(-1)
    const invoke = vi.fn()
    const source = `const bridge = { ${preload.slice(start, end)} }; bridge.saveEditingMemory('agent', 'session', 'Start quickly')`
    runInNewContext(transpileModule(source, { compilerOptions: { target: 99 } }).outputText, {
      ipcRenderer: { invoke }, IpcChannel: { CherryChatStream_EditingMemorySave: 'memory:save' }
    })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('memory:save', {
      agentId: 'agent', sessionId: 'session', text: 'Start quickly'
    })
  })

  it('authorizes the top-level main window before saving editing memory and maps failures to stable codes', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const save = handlers.get('CherryChatStream_EditingMemorySave')
    const event = { sender: mainWebContents, senderFrame: mainWebContents.mainFrame }
    const payload = { agentId: 'agent-1', sessionId: 'session-1', text: 'Start quickly' }
    expect(await save({ ...event, sender: {} }, payload)).toEqual({ ok: false, error: 'untrusted' })
    expect(await save({ ...event, senderFrame: {} }, payload)).toEqual({ ok: false, error: 'untrusted' })
    expect(await save(event, { ...payload, text: '   ' })).toEqual({ ok: false, error: 'invalid' })
    expect(getSessionMock).not.toHaveBeenCalled()
    expect(saveMemory).not.toHaveBeenCalled()

    const session = { id: 'session-1', agent_id: 'agent-1', configuration: { selected_workspace_path: '/trusted' } }
    getSessionMock.mockResolvedValueOnce(session)
    resolveMemoryWorkspace.mockResolvedValueOnce(null)
    expect(await save(event, payload)).toEqual({ ok: false, error: 'unavailable' })
    expect(saveMemory).not.toHaveBeenCalled()

    const workspace = { key: 'from-db' }
    getSessionMock.mockResolvedValueOnce(session)
    resolveMemoryWorkspace.mockResolvedValueOnce(workspace)
    saveMemory.mockResolvedValueOnce({ changed: true })
    expect(await save(event, { ...payload, workspacePath: '/forged' })).toEqual({ ok: true, changed: true })
    expect(saveMemory).toHaveBeenCalledExactlyOnceWith(workspace, 'Start quickly')

    getSessionMock.mockResolvedValue(session)
    resolveMemoryWorkspace.mockResolvedValue(workspace)
    const invalid = (() => { try { z.string().min(1).parse('') } catch (error) { return error } })()
    saveMemory.mockRejectedValueOnce(invalid)
    expect(await save(event, payload)).toEqual({ ok: false, error: 'invalid' })
    saveMemory.mockRejectedValueOnce(new Error('Unable to write /private/workspace'))
    expect(await save(event, payload)).toEqual({ ok: false, error: 'failed' })
  })

  it('coalesces writes into one payload-free notification to the live main window', async () => {
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    registerSessionStreamIpc()
    expect(subscribeMemory).toHaveBeenCalledTimes(1)
    const changed = subscribeMemory.mock.calls[0][0]
    changed('one')
    changed('two')
    await vi.runOnlyPendingTimersAsync()
    expect(sessionChangedMock).toHaveBeenCalledExactlyOnceWith('CherryChatStream_EditingMemoryChanged')
    mainWebContents.isDestroyed.mockReturnValueOnce(true)
    changed('three')
    await vi.runOnlyPendingTimersAsync()
    expect(sessionChangedMock).toHaveBeenCalledTimes(1)
  })

  it('captures generation once, ingests full telemetry and broadcasts the service accepted snapshot', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    contextGenerationMock.mockResolvedValueOnce(4)
    const cacheWrite = deferred<boolean>()
    updateContextMock.mockReturnValueOnce(cacheWrite.promise)
    let controller!: ReadableStreamDefaultController<any>
    createSessionMessageMock.mockImplementationOnce(async () => {
      expect(contextGenerationMock).toHaveBeenCalledWith('agent-1', 'session-1')
      return createMockStream(new ReadableStream({ start(value) { controller = value } }))
    })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    await handlers.get('CherryChatStream_MessageCreate')(null, { sessionId: 'session-1', content: 'hello', requestId: 'epoch-test' })
    contextGenerationMock.mockResolvedValueOnce(5)
    const context = { id: 'c', revision: 999, runtimeSessionId: 'session-1', modelId: 'claude-3', providerId: 'p',
      observedAt: Date.now() + 100_000, basis: 'request', validity: 'valid', input: { categories: {}, total: 0, status: 'unknown', method: 'test' }, contextWindowTokens: null }
    controller.enqueue({ type: 'raw', rawValue: { type: 'token-telemetry', data: { version: 1, requests: [], context } } })
    controller.close()
    await flushMicrotasks(30)
    expect(updateContextMock).toHaveBeenCalledWith('agent-1', 'session-1', { version: 1, requests: [], context }, 4)
    expect(contextGenerationMock).toHaveBeenCalledTimes(1)
    expect(publishMock).toHaveBeenCalledWith('session-1', expect.objectContaining({ type: 'complete' }))
    expect(sessionChangedMock).not.toHaveBeenCalled()
    cacheWrite.resolve(true)
    await flushMicrotasks(10)
    const { sessionService } = await import('../../SessionService')
    const listener = vi.mocked(sessionService.onTokenStatsChanged).mock.calls[0][0]
    const snapshot = { sessionId: 'session-1', revision: 42, contextGeneration: 4, tokenTelemetry: { version: 1 as const, requests: [], context }, context } as any
    listener('agent-1', snapshot)
    expect(sessionChangedMock).toHaveBeenCalledWith('AgentSession_Changed', expect.objectContaining({ reason: 'token-stats', tokenStats: snapshot }))
    contextGenerationMock.mockReset().mockResolvedValue(0)
  })

  it('ingests ledger-only chunks without waiting for history persistence', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    updateContextMock.mockReset().mockResolvedValue(null)
    const telemetry = { version: 1, requests: [{ id: 'r', revision: 1, runtimeSessionId: 'runtime', invocationId: 'i', sequence: 1,
      modelId: 'm', providerId: 'p', operation: 'chat', status: 'prepared', startedAt: 1, attempts: 1,
      input: { categories: {}, total: 0, status: 'unknown', method: 'test' } }] }
    const persisted = deferred<unknown>()
    createSessionMessageMock.mockResolvedValue(createMockStream(new ReadableStream({ start(controller) {
      controller.enqueue({ type: 'raw', rawValue: { type: 'token-telemetry', data: telemetry } })
      controller.close()
    } }), Promise.resolve(), persisted.promise))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    await handlers.get('CherryChatStream_MessageCreate')(null, { sessionId: 'session-1', content: 'hello', requestId: 'ledger-only' })
    await flushMicrotasks(30)
    expect(updateContextMock).toHaveBeenCalledWith('agent-1', 'session-1', telemetry, 0)
    expect(publishMock).toHaveBeenCalledWith('session-1', expect.objectContaining({ type: 'complete' }))
    persisted.resolve({})
  })

  it.each(['reject', 'throw'])('continues forwarding telemetry if the context observer fails (%s)', async failure => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const context = { id: 'c', revision: 1, runtimeSessionId: 'r', modelId: 'm', providerId: 'p',
      observedAt: 1, basis: 'request', validity: 'valid', input: { categories: {}, total: 0, status: 'unknown', method: 'test' }, contextWindowTokens: null }
    const chunk = { type: 'raw', rawValue: { type: 'token-telemetry', data: { version: 1, requests: [], context } } }
    if (failure === 'throw') updateContextMock.mockImplementation(() => { throw new Error('observer failed') })
    else updateContextMock.mockRejectedValue(new Error('observer failed'))
    createSessionMessageMock.mockResolvedValue(createMockStream(new ReadableStream({ start(controller) {
      controller.enqueue(chunk)
      controller.enqueue({ type: 'text-delta', textDelta: 'hello' })
      controller.close()
    } })))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_MessageCreate')(null, { sessionId: 'session-1', content: 'hello', requestId: 'telemetry-test' })
    await flushMicrotasks(30)
    expect(result.ok).toBe(true)
    expect(updateContextMock).toHaveBeenCalledWith('agent-1', 'session-1', { version: 1, requests: [], context }, 0)
    expect(publishMock).toHaveBeenCalledWith('session-1', expect.objectContaining({ chunk }))
    expect(publishMock).toHaveBeenCalledWith('session-1', expect.objectContaining({ type: 'complete' }))
    expect(publishMock.mock.calls.some(([, event]) => event.type === 'error')).toBe(false)
  })

  async function sendDraftMutation(tool: 'create_draft' | 'add_text', text: string, isError = false) {
    const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<any>>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    draftCall.mockResolvedValueOnce({ isError, content: [{ type: 'text', text }] })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const channel = tool === 'create_draft' ? 'CherryChatStream_DraftRequest' : 'CherryChatStream_TextAddRequest'
    const result = await handlers.get(channel)!(null, {
      sessionId: 'session-1', draftRequest: { name: '123' }, textAddRequest: { draftId: 'draft-1', text: 'Hello' }
    })
    expect(draftCall).toHaveBeenCalledExactlyOnceWith({
      method: 'tools/call', params: { name: tool, arguments: expect.any(Object) }
    }, {})
    return result
  }

  it.each(['create_draft', 'add_text'] as const)('rejects %s when MCP reports an expired login', async tool => {
    const result = await sendDraftMutation(tool, 'Error: Token refresh failed (400): {"error":"invalid_grant"}', true)
    expect(result).toEqual({ ok: false, error: '登录已失效，请重新登录后重试。' })
    expect(saveTurn).not.toHaveBeenCalled()
    expect(persistDirect).not.toHaveBeenCalled()
  })

  it.each(['', 'not JSON', '{}', 'null', '{"success":true}', '{"success":true,"output":{"draft_id":"pending:1"}}'])
    ('does not confirm draft creation without a real ID: %s', async text => {
      expect((await sendDraftMutation('create_draft', text)).ok).toBe(false)
      expect(saveTurn).not.toHaveBeenCalled()
    })

  it('rejects add_text when MCP flags even a success-shaped HTTP response as an error', async () => {
    expect((await sendDraftMutation('add_text', '{"success":true}', true)).ok).toBe(false)
    expect(saveTurn).not.toHaveBeenCalled()
  })

  it('preserves the overlap hint and marks the text turn failed on business errors', async () => {
    const result = await sendDraftMutation('add_text', '{"success":true,"error_code":"SEGMENT_OVERLAP"}')
    expect(result.assistantText).toContain('重叠')
    expect(result.toolResponse.success).toBe(false)
    expect(saveTurn.mock.calls[0][0].status).toBe('failed')
    expect(persistDirect.mock.calls[0][0].assistant.payload.message.status).toBe('error')
  })

  it.each(['create_draft', 'add_text'] as const)('confirms successful %s writes', async tool => {
    const result = await sendDraftMutation(tool, '{"success":true,"output":{"draft_id":"draft-1"}}')
    expect(result.ok).toBe(true)
    expect(result.assistantText).toContain('成功')
    expect(saveTurn.mock.calls[0][0].status).toBe('completed')
  })

  it.each(['packaging', 'export'])('commits completed digital-human stages when %s throws', async failedStage => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any>>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const generated = { task_status: 1, digital_human_url: 'https://example.com/generated.mp4' }
    const packaged = { success: true, output: { draft_id: 'packaged-draft' } }
    digitalHumanCall.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify(generated) }] })
    packagingCall.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify(packaged) }] })
    exportCall.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({ accepted: 1 }) }] })
    const failure = new Error(`${failedStage} unavailable`)
    if (failedStage === 'packaging') packagingCall.mockRejectedValueOnce(failure)
    else exportCall.mockRejectedValueOnce(failure)
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_DigitalHumanRequest')!(null, {
      sessionId: 'session-1', userMessageId: 'direct-user', assistantMessageId: 'direct-assistant',
      digitalHumanRequest: { mode: 'lip_sync', copywriting: 'copy', voice_id: 'voice',
        video_url: 'https://example.com/presenter.mp4', packaging_template: 'fisheye_ins' }
    })
    expect(result.ok).toBe(true)
    expect(persistDirect).toHaveBeenCalledOnce()
    const exchange = persistDirect.mock.calls[0][0]
    expect(exchange.turnId).toBe(saveTurn.mock.calls[0][0].id)
    expect(saveTurn.mock.calls[0][0].status).toBe('failed')
    const tools = exchange.assistant.payload.blocks.filter((block: any) => block.type === 'tool')
    expect(tools).toHaveLength(failedStage === 'packaging' ? 2 : 3)
    expect(tools[0]).toMatchObject({ status: 'success', metadata: { rawMcpToolResponse: { responseRaw: generated } } })
    expect(tools[tools.length - 1]).toMatchObject({ status: 'error',
      metadata: { rawMcpToolResponse: { responseRaw: { error: failure.message } } } })
    if (failedStage === 'packaging') expect(exportCall).not.toHaveBeenCalled()
  })

  it.each([undefined, null, ' ', ' SEED-AUDIO-1.0 ', ' SeEd-AuDiO-1.5 '])('forwards and persists the effective direct Seed Audio request (%s)', async model => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any>>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const toolResponse = {
      success: true, url: 'https://example.com/audio.wav', duration_seconds: 8.2,
      billing: { resource_amount: 5.76, points_consumed: 17.28 }, filePath: '/tmp/audio.wav'
    }
    seedAudioCall.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify(toolResponse) }] })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SeedAudioRequest')!(null, {
      sessionId: 'session-1', userContent: 'chosen prompt',
      seedAudioRequest: {
        model, audioData: 'YQ==', audioConfig: { sample_rate: 24000 },
        references: [{ audio_url: '/workspace/media/staged.wav' }],
        watermark: false, include: ['subtitles.srt'], outputFormat: 'wav'
      }
    })
    const expectedArgs = {
      text_prompt: 'chosen prompt', model: 'seed-audio-1.5',
      audio_data: 'YQ==', audio_config: { sample_rate: 24000 },
      references: [{ audio_url: '/workspace/media/staged.wav' }],
      watermark: false, include: ['subtitles.srt'], output_format: 'wav'
    }
    expect(result).toMatchObject({ ok: true, toolResponse })
    expect(seedAudioCall).toHaveBeenCalledExactlyOnceWith({
      method: 'tools/call', params: { name: 'generate_seed_audio', arguments: expectedArgs }
    }, {})
    const exchange = persistDirect.mock.calls[0][0]
    expect(exchange.user.payload.message.seedAudioRequest).toEqual(expectedArgs)
    const toolName = 'mcp__vectcut__sound__generate_seed_audio'
    expect(exchange.assistant.payload.blocks[0]).toMatchObject({
      toolName, arguments: expectedArgs, content: toolResponse,
      metadata: { rawMcpToolResponse: { responseRaw: toolResponse, tool: { id: toolName, name: toolName } } }
    })
  })

  it.each(['seed-audio-2.0', 1.5])('rejects an invalid direct Seed Audio model (%s) without running or persisting it', async model => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any>>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SeedAudioRequest')!(null, {
      sessionId: 'session-1', userContent: 'chosen prompt', seedAudioRequest: { model }
    })
    expect(result).toEqual({ ok: false, error: expect.stringContaining('Invalid parameter: model') })
    expect(seedAudioCall).not.toHaveBeenCalled()
    expect(saveTurn).not.toHaveBeenCalled()
    expect(persistDirect).not.toHaveBeenCalled()
  })

  it('waits for the workspace guard before startup and preserves the request trace ID', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const sessionLookup = deferred<any>()
    getSessionMock.mockReturnValueOnce(sessionLookup.promise)
    createSessionMessageMock.mockResolvedValue(createMockStream(new ReadableStream({ start(c) { c.close() } })))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const pending = handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: 'guard-request'
    })
    await flushMicrotasks()
    expect(createSessionMessageMock).not.toHaveBeenCalled()
    sessionLookup.resolve({ id: 'session-1', agent_id: 'agent-1', model: 'claude-3', configuration: {} })
    expect(await pending).toEqual({ ok: true, requestId: 'guard-request' })
    expect(createSessionMessageMock.mock.calls[0][3].invocationIds.traceId).toBe('guard-request')
  })

  it.each(['success', 'send-failure', 'wrong-agent', 'cancelled', 'stream-error', 'activation-failure'])
    ('relays desktop WeChat text without repeating Agent execution: %s', async outcome => {
      const handlers = new Map<string, any>()
      handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
      getSessionMock.mockResolvedValue({ id: 'session-1', agent_id: 'agent-1', model: 'claude-3',
        configuration: { wechat_channel: { channelId: 'wechat-1', chatId: 'bound-chat' } } })
      wechatGetChannel.mockResolvedValue({ id: 'wechat-1', agentId: outcome === 'wrong-agent' ? 'other' : 'agent-1',
        type: 'wechat', isActive: true, sessionId: 'another-chat-session' })
      wechatGetAdapter.mockReturnValue({ channelId: 'wechat-1', agentId: 'agent-1', channelType: 'wechat',
        connected: true, sendMessage: wechatSend })
      wechatSend.mockReset().mockResolvedValue(undefined)
      if (outcome === 'send-failure') wechatSend.mockRejectedValue(new Error('fetch failed token=private-secret'))
      if (outcome === 'activation-failure') activateWechat.mockRejectedValue(new Error('private activation error'))
      let controller!: ReadableStreamDefaultController<any>
      createSessionMessageMock.mockResolvedValue(createMockStream(new ReadableStream({ start(c) { controller = c } })))
      const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
      registerSessionStreamIpc()
      const result = await handlers.get('CherryChatStream_MessageCreate')(null, {
        sessionId: 'session-1', content: 'hello https://example.com', requestId: 'wechat-turn'
      })
      if (['wrong-agent', 'activation-failure'].includes(outcome)) {
        expect(result).toMatchObject({ ok: false, code: 'WECHAT_SESSION_ACTIVATION_FAILED' })
        expect(createSessionMessageMock).not.toHaveBeenCalled()
        expect(wechatSend).not.toHaveBeenCalled()
        expect(activateWechat).toHaveBeenCalledTimes(outcome === 'wrong-agent' ? 0 : 1)
        return
      }
      expect(result).toEqual({ ok: true, requestId: 'wechat-turn' })
      await flushMicrotasks(80)
      if (outcome === 'cancelled') await handlers.get('CherryChatStream_Abort')(null, { sessionId: 'session-1' })
      controller.enqueue({ type: 'text-delta', text: 'final ' })
      controller.enqueue({ type: 'text-delta', text: 'sk-ant-abcdefghijklmnopqrstuvwxyz' })
      controller.enqueue({ type: 'text-end' })
      if (outcome === 'stream-error') controller.error(new Error('stream failed'))
      else controller.close()
      await flushMicrotasks(60)
      expect(createSessionMessageMock).toHaveBeenCalledTimes(1)
      expect(activateWechat).toHaveBeenCalledTimes(1)
      expect(activateWechat.mock.invocationCallOrder[0]).toBeLessThan(createSessionMessageMock.mock.invocationCallOrder[0])
      expect(wechatSend).toHaveBeenCalledTimes(['wrong-agent', 'activation-failure'].includes(outcome) ? 0 : ['cancelled', 'stream-error'].includes(outcome) ? 1 : 2)
      const events = publishMock.mock.calls.map(([, event]) => event)
      if (outcome === 'send-failure') {
        expect(events).toContainEqual(expect.objectContaining({ type: 'delivery-error',
          error: { code: 'WECHAT_DELIVERY_FAILED', message: expect.stringContaining('Agent 不会因此重新执行') } }))
        expect(events.filter(event => event.type === 'complete')).toHaveLength(1)
        expect(events.some(event => event.type === 'error')).toBe(false)
        expect(JSON.stringify(events)).not.toContain('private-secret')
      } else if (outcome === 'success') {
        expect(wechatSend.mock.calls).toEqual([['bound-chat', 'hello https://example.com'], ['bound-chat', 'final [REDACTED]']])
        expect(events).toContainEqual(expect.objectContaining({ type: 'complete' }))
      } else expect(events.some(event => event.type === 'complete')).toBe(false)
    })

  it('completes the UI and persists history before delayed WeChat delivery settles', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const session = { id: 'session-1', agent_id: 'agent-1', model: 'claude-3',
      configuration: { wechat_channel: { channelId: 'wechat-1', chatId: 'bound-chat' } } }
    getSessionMock.mockResolvedValue(session)
    wechatGetChannel.mockResolvedValue({ id: 'wechat-1', agentId: 'agent-1', type: 'wechat', isActive: true })
    wechatGetAdapter.mockReturnValue({ channelId: 'wechat-1', agentId: 'agent-1', channelType: 'wechat',
      connected: true, sendMessage: wechatSend })
    const delivery = deferred<void>()
    wechatSend.mockReset().mockReturnValueOnce(delivery.promise).mockResolvedValue(undefined)
    const history = deferred<any>()
    createSessionMessageMock.mockResolvedValue(createMockStream(new ReadableStream({ start(c) {
      c.enqueue({ type: 'text-delta', text: 'final' }); c.close()
    } }), Promise.resolve(), history.promise))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    await handlers.get('CherryChatStream_MessageCreate')(null, { sessionId: 'session-1', content: 'hello', requestId: 'slow-relay' })
    await flushMicrotasks(60)
    expect(publishMock.mock.calls.filter(([, event]) => event.type === 'complete')).toHaveLength(1)
    expect(wechatSend).toHaveBeenCalledTimes(1)
    expect(activateWechat).toHaveBeenCalledWith(session)
    // A later desktop selection must not be overwritten by this turn's delayed delivery.
    const laterSession = { ...session, id: 'later-session' }
    await activateWechat(laterSession)
    history.resolve({ assistantMessage: { id: 'saved' } })
    await flushMicrotasks(20)
    expect(sessionChangedMock).toHaveBeenCalled()
    delivery.reject(new Error('private transport error'))
    await flushMicrotasks(60)
    expect(wechatSend).toHaveBeenCalledTimes(2)
    expect(publishMock.mock.calls.filter(([, event]) => event.type === 'delivery-error')).toHaveLength(1)
    expect(publishMock.mock.calls.filter(([, event]) => event.type === 'complete')).toHaveLength(1)
    expect(createSessionMessageMock).toHaveBeenCalledTimes(1)
    expect(activateWechat.mock.calls.map(([value]) => value.id)).toEqual(['session-1', 'later-session'])
  })

  it('awaits activation before Agent startup and does not reactivate during startup retries', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const session = { id: 'session-1', agent_id: 'agent-1', model: 'claude-3',
      configuration: { wechat_channel: { channelId: 'wechat-1', chatId: 'bound-chat' } } }
    getSessionMock.mockResolvedValue(session)
    wechatGetChannel.mockResolvedValue({ id: 'wechat-1', agentId: 'agent-1', type: 'wechat', isActive: true })
    wechatGetAdapter.mockReturnValue({ channelId: 'wechat-1', agentId: 'agent-1', channelType: 'wechat',
      connected: true, sendMessage: wechatSend })
    wechatSend.mockReset().mockResolvedValue(undefined)
    const activation = deferred<void>()
    activateWechat.mockReturnValueOnce(activation.promise)
    createSessionMessageMock.mockRejectedValueOnce(new Error('database is locked'))
      .mockResolvedValue(createMockStream(new ReadableStream({ start(c) { c.close() } })))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const pending = handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: 'activation-first'
    })
    await flushMicrotasks(80)
    expect(activateWechat).toHaveBeenCalledTimes(1)
    expect(createSessionMessageMock).not.toHaveBeenCalled()
    expect(wechatSend).not.toHaveBeenCalled()
    activation.resolve()
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ ok: true, requestId: 'activation-first' })
    await flushMicrotasks(80)
    expect(createSessionMessageMock).toHaveBeenCalledTimes(2)
    expect(activateWechat).toHaveBeenCalledTimes(1)
  })

  it.each(['valid', 'wrong-agent', 'wrong-channel-agent', 'wrong-channel-type', 'activation-failure', 'ordinary', 'false', 'invalid-update'])
    ('validates and activates session updates without persisting special fields: %s', async outcome => {
      const handlers = new Map<string, any>()
      handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
      const session = { id: 'session-1', agent_id: 'agent-1', model: 'claude-3',
        configuration: outcome === 'ordinary' ? {} : { wechat_channel: { channelId: 'wechat-1', chatId: 'bound-chat' } } }
      getSessionMock.mockResolvedValue(session)
      wechatGetChannel.mockResolvedValue({ id: 'wechat-1', agentId: outcome === 'wrong-channel-agent' ? 'other' : 'agent-1',
        type: outcome === 'wrong-channel-type' ? 'telegram' : 'wechat', isActive: true })
      updateSessionMock.mockResolvedValue({ ...session, name: 'updated' })
      if (outcome === 'activation-failure') activateWechat.mockRejectedValue(new Error('activation failed'))
      const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
      registerSessionStreamIpc()
      const result = await handlers.get('CherryChatStream_SessionUpdate')(null, {
        sessionId: 'session-1', agent_id: outcome === 'wrong-agent' ? 'other' : 'agent-1',
        activateWechat: outcome !== 'false', name: 'updated',
        ...(outcome === 'invalid-update' ? { configuration: { wechat_channel: { channelId: '', chatId: '' } } } : {})
      })
      expect(result.ok).toBe(['valid', 'false'].includes(outcome))
      if (['valid', 'false', 'activation-failure'].includes(outcome)) {
        expect(updateSessionMock).toHaveBeenCalledWith('agent-1', 'session-1', { name: 'updated' })
        expect(activateWechat).toHaveBeenCalledTimes(outcome === 'false' ? 0 : 1)
        if (outcome === 'valid') expect(activateWechat).toHaveBeenCalledWith(result.session)
      } else {
        expect(updateSessionMock).not.toHaveBeenCalled()
        expect(activateWechat).not.toHaveBeenCalled()
      }
    })

  it('activates without a metadata write when activateWechat is the only update', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const session = { id: 'session-1', agent_id: 'agent-1', model: 'claude-3',
      configuration: { wechat_channel: { channelId: 'wechat-1', chatId: 'bound-chat' } } }
    getSessionMock.mockResolvedValue(session)
    wechatGetChannel.mockResolvedValue({ id: 'wechat-1', agentId: 'agent-1', type: 'wechat', isActive: true })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SessionUpdate')(null, {
      sessionId: 'session-1', agent_id: 'agent-1', activateWechat: true
    })
    expect(result).toEqual({ ok: true, session })
    expect(updateSessionMock).not.toHaveBeenCalled()
    expect(activateWechat).toHaveBeenCalledWith(session)
  })

  it('deletes the backend session and clears a stale channel pointer so it cannot resurrect', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    getSessionMock.mockResolvedValue({ id: 'session-1', agent_id: 'agent-1', configuration: {} })
    wechatFindBySessionId.mockResolvedValue({ id: 'wechat-1' })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SessionDelete')(null, { sessionId: 'session-1', agent_id: 'agent-1' })
    expect(result).toEqual({ ok: true })
    expect(deleteSessionMock).toHaveBeenCalledWith('agent-1', 'session-1')
    expect(wechatUpdateChannel).toHaveBeenCalledWith('wechat-1', { sessionId: null })
    expect(sessionChangedMock).toHaveBeenCalledWith('AgentSession_Changed', expect.objectContaining({
      agentId: 'agent-1', sessionId: 'session-1', reason: 'deleted'
    }))
  })

  it('rejects deleting a session that belongs to another agent', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    getSessionMock.mockResolvedValue({ id: 'session-1', agent_id: 'agent-1', configuration: {} })
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SessionDelete')(null, { sessionId: 'session-1', agent_id: 'other' })
    expect(result).toMatchObject({ ok: false })
    expect(deleteSessionMock).not.toHaveBeenCalled()
  })

  it('gets a session by ID without listing or enriching unrelated sessions', async () => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any> | any>()
    handleMock.mockImplementation((channel: string, handler: (event: unknown, payload?: any) => Promise<any> | any) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SessionGet')?.(null, { sessionId: 'session-1' })
    expect(result).toMatchObject({ ok: true, session: { id: 'session-1', agent_id: 'agent-1' } })
    expect(getSessionMock).toHaveBeenCalledWith(undefined, 'session-1')
    expect(getSessionMock).toHaveBeenCalledTimes(1)
    expect(listSessionsMock).not.toHaveBeenCalled()
  })

  it('falls back to an ID lookup for a mismatched agent without a 2000-session limit', async () => {
    getSessionMock.mockResolvedValueOnce(null)
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any> | any>()
    handleMock.mockImplementation((channel: string, handler: (event: unknown, payload?: any) => Promise<any> | any) => handlers.set(channel, handler))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_SessionGet')?.(null, { sessionId: 'session-1', agent_id: 'wrong-agent' })
    expect(result).toMatchObject({ ok: true, session: { id: 'session-1' } })
    expect(getSessionMock.mock.calls).toEqual([['wrong-agent', 'session-1'], [undefined, 'session-1']])
    expect(listSessionsMock).not.toHaveBeenCalled()
  })

  it.each(['stuck', 'settles'])('aborts timed-out startup and only retries after it exits: %s', async outcome => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    const startup = deferred<any>()
    createSessionMessageMock.mockImplementationOnce((_session, _message, controller) => {
      if (outcome === 'settles') controller.signal.addEventListener('abort', () => startup.reject(new Error('aborted')))
      return startup.promise
    }).mockResolvedValue(createMockStream(new ReadableStream({ start(c) { c.close() } })))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const pending = handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: 'startup-timeout'
    })
    await vi.runAllTimersAsync()
    const result = await pending
    expect(createSessionMessageMock.mock.calls[0][2].signal.aborted).toBe(true)
    expect(createSessionMessageMock).toHaveBeenCalledTimes(outcome === 'stuck' ? 1 : 2)
    if (outcome === 'stuck') {
      expect(result).toMatchObject({ ok: false, code: 'SESSION_MESSAGE_START_TIMEOUT', error: expect.any(String) })
      expect(normalizeChatError(result).category).toBe('startup_timeout')
    } else expect(result.ok).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts non-retriable startup failures', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    createSessionMessageMock.mockRejectedValue(new Error('invalid API key'))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const result = await handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: 'bad-key'
    })
    expect(result.ok).toBe(false)
    expect(createSessionMessageMock.mock.calls[0][2].signal.aborted).toBe(true)
    expect(createSessionMessageMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['startup', 'cleanup', 'backoff'])('cancels promptly during %s without retrying', async phase => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    createSessionMessageMock.mockImplementation(() => phase === 'backoff'
      ? Promise.reject(new Error('fetch failed')) : new Promise(() => {}))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const pending = handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: `cancel-${phase}`
    })
    await vi.advanceTimersByTimeAsync(phase === 'cleanup' ? 15_000 : 0)
    await handlers.get('AgentSessionStream_Abort')(null, { sessionId: 'session-1' })
    expect(await pending).toEqual({ ok: true, requestId: `cancel-${phase}` })
    expect(createSessionMessageMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(publishMock.mock.calls.filter(([, event]) => event.type === 'error')).toHaveLength(0)
  })

  it('aborts the final failed attempt after exhausting retries', async () => {
    const handlers = new Map<string, any>()
    handleMock.mockImplementation((channel, handler) => handlers.set(channel, handler))
    createSessionMessageMock.mockRejectedValue(new Error('fetch failed'))
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const pending = handlers.get('CherryChatStream_MessageCreate')(null, {
      sessionId: 'session-1', content: 'hello', requestId: 'exhausted'
    })
    await vi.runAllTimersAsync()
    expect((await pending).ok).toBe(false)
    expect(createSessionMessageMock).toHaveBeenCalledTimes(11)
    expect(createSessionMessageMock.mock.calls.every(call => call[2].signal.aborted)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reuses stable invocation IDs across startup retries', async () => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any> | any>()
    handleMock.mockImplementation((channel: string, handler: (event: unknown, payload?: any) => Promise<any> | any) => {
      handlers.set(channel, handler)
    })
    const stream = new ReadableStream({ start(controller) { controller.close() } })
    createSessionMessageMock
      .mockRejectedValueOnce(new Error('database is locked'))
      .mockResolvedValue(createMockStream(stream))

    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const createHandler = handlers.get('CherryChatStream_MessageCreate')
    const pending = createHandler?.(null, {
      sessionId: 'session-1',
      agent_id: 'agent-1',
      content: 'hello',
      requestId: 'request-stable'
    })
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ ok: true, requestId: 'request-stable' })
    expect(createSessionMessageMock).toHaveBeenCalledTimes(2)
    const firstIds = createSessionMessageMock.mock.calls[0]?.[3]?.invocationIds
    const secondIds = createSessionMessageMock.mock.calls[1]?.[3]?.invocationIds
    expect(getEventListeners(createSessionMessageMock.mock.calls[1][2].signal, 'abort')).toHaveLength(0)
    expect(secondIds).toEqual(firstIds)
    expect(firstIds).toMatchObject({ traceId: 'request-stable' })
  })

  it.each(['success', 'failure', 'best-effort-loss', 'absent'])('completes the UI before optional historyPersisted settles with %s', async (outcome) => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any> | any>()
    handleMock.mockImplementation((channel: string, handler: (event: unknown, payload?: any) => Promise<any> | any) => {
      handlers.set(channel, handler)
    })
    const streamFinished = deferred<void>()
    const historyPersisted = deferred<{}>()
    const historySettled = vi.fn()
    void historyPersisted.promise.then(historySettled, historySettled)
    let controller!: ReadableStreamDefaultController<any>
    const stream = new ReadableStream({ start(value) { controller = value } })
    const result = createMockStream(stream, streamFinished.promise, outcome === 'absent' ? undefined : historyPersisted.promise)
    expect('historyPersisted' in result).toBe(outcome !== 'absent')
    const completionSettled = vi.fn()
    void result.completion.then(completionSettled)
    createSessionMessageMock.mockResolvedValue(result)
    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()
    const createResult = await handlers.get('CherryChatStream_MessageCreate')?.(null, {
      sessionId: 'session-1', agent_id: 'agent-1', content: 'hello', requestId: 'request-delayed'
    })
    expect(createResult).toEqual({ ok: true, requestId: 'request-delayed' })

    streamFinished.resolve()
    await flushMicrotasks(6)
    expect(publishMock.mock.calls.some(([, event]) => event.type === 'complete')).toBe(false)
    controller.enqueue({ type: 'text-delta', text: 'last' })
    controller.close()
    await flushMicrotasks(10)

    const events = () => publishMock.mock.calls.map(([, event]) => event)
    expect(events().map((event) => event.type)).toEqual(['started', 'stream-finished', 'chunk', 'complete'])
    expect(events().find((event) => event.type === 'chunk')?.chunk.text).toBe('last')
    expect(completionSettled).toHaveBeenCalledExactlyOnceWith({})
    expect(historySettled).not.toHaveBeenCalled()
    expect(sessionChangedMock).not.toHaveBeenCalled()

    if (outcome === 'success') historyPersisted.resolve({ assistantMessage: { id: 'saved-assistant', content: { blocks: [] } } })
    else if (outcome === 'best-effort-loss') historyPersisted.resolve({})
    else if (outcome === 'failure') historyPersisted.reject(new Error('database is locked'))
    await flushMicrotasks(10)
    expect(events().filter((event) => event.type === 'complete')).toHaveLength(1)
    expect(events().some((event) => event.type === 'error')).toBe(false)
    expect(sessionChangedMock).toHaveBeenCalledTimes(outcome === 'success' ? 1 : 0)
    if (outcome === 'success') {
      expect(sessionChangedMock).toHaveBeenCalledWith('AgentSession_Changed', expect.objectContaining({
        agentId: 'agent-1', sessionId: 'session-1', headless: true
      }))
    }
    if (outcome === 'failure') {
      expect(loggerError).toHaveBeenCalledExactlyOnceWith('[SessionStreamIpc] Background history persistence failed', {
        sessionId: 'session-1', requestId: 'request-delayed', error: 'database is locked'
      })
    } else {
      expect(loggerError).not.toHaveBeenCalled()
    }
  })

  it('suppresses late chunk, stream-finished, and complete after abort', async () => {
    const handlers = new Map<string, (event: unknown, payload?: any) => Promise<any> | any>()
    handleMock.mockImplementation((channel: string, handler: (event: unknown, payload?: any) => Promise<any> | any) => {
      handlers.set(channel, handler)
    })

    const streamFinished = deferred<void>()
    const historyPersisted = deferred<{ assistantMessage?: unknown; userMessage?: unknown }>()
    let streamController: ReadableStreamDefaultController<any> | null = null
    const streamCancelMock = vi.fn()
    const stream = new ReadableStream({
      start(controller) {
        streamController = controller
      },
      cancel(reason: unknown) {
        streamCancelMock(reason)
      }
    })

    createSessionMessageMock.mockResolvedValue(createMockStream(stream, streamFinished.promise, historyPersisted.promise))

    const { registerSessionStreamIpc } = await import('../sessionStreamIpc')
    registerSessionStreamIpc()

    const createHandler = handlers.get('CherryChatStream_MessageCreate')
    const abortHandler = handlers.get('CherryChatStream_Abort')

    expect(createHandler).toBeTypeOf('function')
    expect(abortHandler).toBeTypeOf('function')

    const createResult = await createHandler?.(null, {
      sessionId: 'session-1',
      agent_id: 'agent-1',
      content: 'hello'
    })

    expect(createResult).toEqual({ ok: true, requestId: expect.any(String) })
    const requestId = createResult.requestId

    streamController?.enqueue({ type: 'text-delta', text: 'first' })
    await flushMicrotasks()

    await abortHandler?.(null, { sessionId: 'session-1' })
    await flushMicrotasks()

    streamFinished.resolve()
    streamController?.enqueue({ type: 'text-delta', text: 'late' })
    streamController?.close()
    historyPersisted.resolve({ assistantMessage: { id: 'saved-after-abort' } })

    await flushMicrotasks(6)

    const publishedForRequest = publishMock.mock.calls
      .map(([, event]) => event)
      .filter((event) => event?.requestId === requestId)

    expect(publishedForRequest.map((event) => event.type)).toEqual(['started', 'chunk', 'cancelled'])
    expect(
      publishedForRequest.filter((event) => event.type === 'chunk').map((event) => event.chunk?.text)
    ).toEqual(['first'])
    expect(streamCancelMock).not.toHaveBeenCalled()
    expect(sessionChangedMock).not.toHaveBeenCalled()
  })
})

describe('startup error frontend mapping', () => {
  it.each([
    { code: 'SESSION_MESSAGE_START_TIMEOUT', message: 'startup failed' },
    { error: 'Session message stream did not start within 15000ms' },
    'Session message stream did not start within 15000ms',
    new Error('SESSION_MESSAGE_START_TIMEOUT')
  ])('maps structured and legacy startup errors accurately: %j', error => {
    expect(normalizeChatError(error)).toMatchObject({
      category: 'startup_timeout', code: 'SESSION_MESSAGE_START_TIMEOUT',
      title: expect.stringContaining('会话启动超时')
    })
  })

  it('retains ordinary network and user cancellation classifications', () => {
    expect(normalizeChatError(new Error('network timeout')).category).toBe('network')
    expect(normalizeChatError({ code: 'ABORTED' }).category).toBe('aborted')
    const home = readFileSync(new URL('../../../../../../page/HomePage/HomePage.jsx', import.meta.url), 'utf8')
    expect(home).toContain("throw Object.assign(new Error(result?.error || 'agent createMessage failed'), { code: result?.code })")
  })
})

// Exercise the actual fixed-reply generators without starting Electron or an Agent.
describe('direct generated media workspace links', () => {
  const source = readFileSync(new URL('../sessionStreamIpc.ts', import.meta.url), 'utf8')
  const names = ['Speech', 'SeedAudio', 'VoiceConversion', 'AiVideo', 'ImageGenerate', 'DigitalHuman']
  const declarations = ['buildDirectWorkspaceFileText', 'getDirectDigitalHumanVideoUrl', ...names.map(name => `buildDirect${name}AssistantText`)]
    .map(name => {
      const start = source.indexOf(`function ${name}(`)
      const end = source.indexOf('\nfunction ', start + 1)
      return source.slice(start, end)
    }).join('\n')
  const context: Record<string, any> = { EOL: '\n' }
  runInNewContext(transpileModule(declarations, { compilerOptions: { target: 99 } }).outputText, context)
  const filePath = '/workspace/中文 [一] (二)#?.mp3'
  it.each(names)('%s prefers a clickable workspace path and preserves remote output', name => {
    for (const shape of [{ filePath }, { file_path: filePath }, { artifact: { file_path: filePath } }, { result: { file_path: filePath } }, { output: { file_path: filePath } }]) {
      const response = { ...shape, url: 'https://example.com/media', output: { audio_url: 'https://example.com/media', video_url: 'https://example.com/media', image_url: 'https://example.com/media', ...shape.output } }
      const text = context[`buildDirect${name}AssistantText`]({ toolArgs: {}, toolResponse: response })
      expect(text).toContain('工作区文件：[')
      expect(text).toContain('file:///workspace/%E4%B8%AD%E6%96%87%20%5B%E4%B8%80%5D%20%28%E4%BA%8C%29%23%3F.mp3')
      expect(text).toContain('https://example.com/media')
      expect(text.indexOf('工作区文件')).toBeLessThan(text.indexOf('https://example.com/media'))
    }
  })
  it.each(names)('%s does not claim saving succeeded on failure or missing paths', name => {
    for (const failure of [{ saveError: 'disk full' }, { save_failed: true, save_error: 'disk full' }]) {
      const text = context[`buildDirect${name}AssistantText`]({ toolArgs: {}, toolResponse: { filePath, ...failure } })
      expect(text).not.toContain('工作区文件：')
      expect(text).toContain('工作区保存失败：disk full')
    }
    for (const response of [{}, { filePath: 'https://example.com/media' }, { filePath, success: false }]) {
      expect(context[`buildDirect${name}AssistantText`]({ toolArgs: {}, toolResponse: response })).not.toContain('工作区文件：')
    }
  })
})
