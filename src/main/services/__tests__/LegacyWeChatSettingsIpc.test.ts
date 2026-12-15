import { beforeEach, expect, it, vi } from 'vitest'
import { registerLegacyWeChatSettingsIpc } from '../LegacyWeChatSettingsIpc'
import { clearWeChatLoginState, setWeChatLoginState } from '../agents/services/channels/wechatLoginState'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(), listChannels: vi.fn(), createChannel: vi.fn(), updateChannel: vi.fn(),
  getAllStatuses: vi.fn(), getAdapter: vi.fn(), syncChannel: vi.fn(), disconnectChannel: vi.fn(),
  initDefaultCherryClawAgent: vi.fn(), resolveWeChatTokenPath: vi.fn(), clearStoredCredentials: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('../agents/services/ChannelService', () => ({ channelService: mocks }))
vi.mock('../agents/services/channels/ChannelManager', () => ({ channelManager: mocks }))
vi.mock('../agents/services/AgentService', () => ({ agentService: mocks }))
vi.mock('../agents/services/channels/adapters/wechat/WeChatAdapter', () => ({
  resolveWeChatTokenPath: mocks.resolveWeChatTokenPath
}))
vi.mock('../agents/services/channels/adapters/wechat/WeChatProtocol', () => ({
  clearStoredCredentials: mocks.clearStoredCredentials
}))

let handlers: Record<string, (...args: any[]) => Promise<any>>
let event: any
beforeEach(() => {
  vi.resetAllMocks()
  clearWeChatLoginState('wechat-1')
  handlers = {}
  mocks.handle.mockImplementation((name, handler) => { handlers[name] = handler })
  const frame = { url: 'file:///app/index.html?view=settings&tab=wechat' }
  const sender = { mainFrame: frame }
  event = { sender, senderFrame: frame }
  registerLegacyWeChatSettingsIpc(() => ({ isDestroyed: () => false, webContents: sender }) as any,
    () => 'file:///app/index.html')
  mocks.listChannels.mockResolvedValue([])
  mocks.getAllStatuses.mockReturnValue([])
  mocks.getAdapter.mockReturnValue({ connected: false })
  mocks.initDefaultCherryClawAgent.mockResolvedValue({ agentId: 'vectcut_claw_default' })
  mocks.resolveWeChatTokenPath.mockReturnValue('/secret/weixin_bot_wechat-1.json')
  mocks.clearStoredCredentials.mockResolvedValue(undefined)
})
const call = (action: string, ...args: any[]) => handlers[`legacy-wechat:${action}`](event, ...args)
const row = { id: 'wechat-1', type: 'wechat', agentId: 'vectcut_claw_default', config: { token_path: '/secret' } }

it('rejects other windows, subframes and navigated remote pages before loading services', async () => {
  for (const bad of [
    { sender: {}, senderFrame: event.senderFrame },
    { sender: event.sender, senderFrame: { url: event.senderFrame.url } }
  ]) expect((await handlers['legacy-wechat:connect'](bad)).ok).toBe(false)
  for (const url of ['https://evil.test/index.html?view=settings', 'file:///other/index.html?view=settings',
    'file://evil.test/app/index.html?view=settings', 'data:/app/index.html?view=settings', 'file:///app/index.html']) {
    event.senderFrame.url = url
    expect((await call('connect')).ok).toBe(false)
  }
  expect(mocks.listChannels).not.toHaveBeenCalled()
  expect(mocks.createChannel).not.toHaveBeenCalled()
})
it('rejects renderer-selected agent, channel or credentials', async () => {
  for (const action of ['status', 'connect', 'disconnect']) {
    expect((await call(action, { agentId: 'other', token_path: '/tmp', channelId: 'other' })).ok).toBe(false)
  }
  expect(mocks.listChannels).not.toHaveBeenCalled()
})
it('allows only the registered main window application frame for the inline QR dialog', async () => {
  const frame = { url: 'file:///app/index.html' }
  const sender = { mainFrame: frame }
  const mainWindow = { isDestroyed: () => false, webContents: sender } as any
  registerLegacyWeChatSettingsIpc(() => null, () => 'file:///app/index.html', () => mainWindow)
  expect((await handlers['legacy-wechat:status']({ sender, senderFrame: frame })).ok).toBe(true)
  expect((await handlers['legacy-wechat:status']({ sender, senderFrame: { url: frame.url } })).ok).toBe(false)
  for (const url of ['https://evil.test/index.html', 'file:///other/index.html', 'file:///app/index.html?view=settings']) {
    frame.url = url
    expect((await handlers['legacy-wechat:connect']({ sender, senderFrame: frame })).ok).toBe(false)
  }
  expect(mocks.createChannel).not.toHaveBeenCalled()
})
it('creates one default-bound channel even for concurrent connect requests', async () => {
  const rows: any[] = []
  mocks.listChannels.mockImplementation(async () => rows)
  mocks.createChannel.mockImplementation(async () => { rows.push(row); return row })
  await Promise.all([call('connect'), call('connect')])
  expect(mocks.createChannel).toHaveBeenCalledTimes(1)
  expect(mocks.createChannel).toHaveBeenCalledWith(expect.objectContaining({
    agentId: 'vectcut_claw_default', type: 'wechat',
    config: { type: 'wechat', token_path: '', allowed_chat_ids: [] }
  }))
  expect(mocks.listChannels).toHaveBeenCalledWith({ type: 'wechat', agentId: 'vectcut_claw_default' })
})
it('reuses existing channels without replacing configuration and does not reconnect a live adapter', async () => {
  mocks.listChannels.mockResolvedValue([row])
  mocks.getAdapter.mockReturnValue({ connected: true })
  mocks.getAllStatuses.mockReturnValue([{ channelId: row.id, connected: true }])
  expect((await call('connect')).data.connected).toBe(true)
  expect(mocks.createChannel).not.toHaveBeenCalled()
  expect(mocks.updateChannel).not.toHaveBeenCalled()
  expect(mocks.syncChannel).not.toHaveBeenCalled()
})
it('returns cached QR and login state without exposing configuration or credentials', async () => {
  mocks.listChannels.mockResolvedValue([row])
  setWeChatLoginState(row.id, { status: 'pending', url: 'https://wechat.test/qr' })
  const pending = await call('status')
  expect(pending.data.status).toBe('pending')
  expect(pending.data.url).toBe('https://wechat.test/qr')
  expect(JSON.stringify(pending)).not.toContain('/secret')
  setWeChatLoginState(row.id, { status: 'confirmed', url: '', userId: 'user' })
  mocks.getAllStatuses.mockReturnValue([{ channelId: row.id, connected: true }])
  expect((await call('status')).data).toMatchObject({ connected: true, status: 'confirmed', userId: 'user' })
})
it('surfaces adapter failures and removes stale QR on error', async () => {
  mocks.listChannels.mockResolvedValue([row])
  setWeChatLoginState(row.id, { status: 'pending', url: 'old-qr' })
  mocks.getAllStatuses.mockReturnValue([{ channelId: row.id, connected: false, error: 'login failed' }])
  expect((await call('status')).data).toMatchObject({ status: 'error', url: '', error: 'login failed' })
})
it('preserves expired QR status when the adapter reports the login timeout', async () => {
  mocks.listChannels.mockResolvedValue([row])
  setWeChatLoginState(row.id, { status: 'expired', url: 'expired-qr' })
  mocks.getAllStatuses.mockReturnValue([{ channelId: row.id, connected: false, error: 'QR code expired' }])
  expect((await call('status')).data).toMatchObject({ status: 'expired', connected: false })
})
it('restarts a pending adapter when the user opens the QR dialog again', async () => {
  mocks.listChannels.mockResolvedValue([row])
  setWeChatLoginState(row.id, { status: 'pending', url: 'old-qr' })
  mocks.syncChannel.mockImplementation(async () => {
    setWeChatLoginState(row.id, { status: 'pending', url: 'new-qr' })
  })
  expect((await call('connect')).data.url).toBe('new-qr')
  expect(mocks.syncChannel).toHaveBeenCalledExactlyOnceWith(row.id)
  expect(mocks.createChannel).not.toHaveBeenCalled()
})
it('deactivates only the default WeChat channel and clears QR on disconnect', async () => {
  mocks.listChannels.mockResolvedValue([row])
  setWeChatLoginState(row.id, { status: 'pending', url: 'old-qr' })
  expect((await call('disconnect')).data).toMatchObject({ status: 'disconnected', url: '' })
  expect(mocks.updateChannel).toHaveBeenCalledWith(row.id, { isActive: false })
  expect(mocks.disconnectChannel).toHaveBeenCalledWith(row.id)
})
it('drops the stored credentials so the next connect requires a new QR scan', async () => {
  mocks.listChannels.mockResolvedValue([row])
  await call('disconnect')
  expect(mocks.resolveWeChatTokenPath).toHaveBeenCalledWith(row.id, row.config)
  expect(mocks.clearStoredCredentials).toHaveBeenCalledExactlyOnceWith('/secret/weixin_bot_wechat-1.json')
})
it('reports missing default agent and service exceptions', async () => {
  mocks.initDefaultCherryClawAgent.mockResolvedValue({ agentId: null, skippedReason: 'no_model' })
  expect((await call('connect')).ok).toBe(false)
  expect(mocks.createChannel).not.toHaveBeenCalled()
  mocks.listChannels.mockRejectedValue(new Error('database unavailable'))
  expect(await call('status')).toEqual({ ok: false, error: 'database unavailable' })
})
