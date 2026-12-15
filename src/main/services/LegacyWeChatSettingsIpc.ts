import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { CHERRY_CLAW_AGENT_ID } from './agents/services/builtin/BuiltinAgentIds'
import { clearWeChatLoginState, getWeChatLoginState } from './agents/services/channels/wechatLoginState'

export function registerLegacyWeChatSettingsIpc(
  getWindow: () => BrowserWindow | null,
  expectedUrl: () => string,
  getMainWindow: () => BrowserWindow | null = () => null
): void {
  let mutation: Promise<unknown> | undefined

  function isTrusted(event: IpcMainInvokeEvent): boolean {
    const settingsWindow = getWindow()
    const mainWindow = getMainWindow()
    const window = [settingsWindow, mainWindow].find(candidate =>
      candidate && !candidate.isDestroyed() && event.sender === candidate.webContents)
    if (!window || window.isDestroyed() || !event.senderFrame || event.sender !== window.webContents ||
        event.senderFrame !== event.sender.mainFrame) return false
    try {
      const actual = new URL(event.senderFrame.url)
      const expected = new URL(expectedUrl())
      return actual.protocol === expected.protocol && actual.host === expected.host &&
        actual.origin === expected.origin && actual.pathname === expected.pathname &&
        (window === settingsWindow ? actual.searchParams.get('view') === 'settings' : !actual.searchParams.has('view'))
    } catch {
      return false
    }
  }

  async function services() {
    const [{ channelService }, { channelManager }] = await Promise.all([
      import('./agents/services/ChannelService'), import('./agents/services/channels/ChannelManager')
    ])
    return { channelService, channelManager }
  }

  async function current() {
    const { channelService } = await services()
    const channels = await channelService.listChannels({ type: 'wechat', agentId: CHERRY_CLAW_AGENT_ID })
    return channels[0]
  }

  async function snapshot() {
    const channel = await current()
    if (!channel) return { agentId: CHERRY_CLAW_AGENT_ID, status: 'disconnected', connected: false, url: '' }
    const { channelManager } = await services()
    const live = channelManager.getAllStatuses().find(item => item.channelId === channel.id)
    const login = getWeChatLoginState(channel.id)
    const connected = Boolean(live?.connected)
    return {
      agentId: CHERRY_CLAW_AGENT_ID,
      channelId: channel.id,
      status: connected ? 'confirmed' : login?.status === 'expired' ? 'expired' : live?.error ? 'error' : login?.status ?? 'disconnected',
      connected,
      url: connected || live?.error ? '' : login?.url ?? '',
      userId: login?.userId,
      error: live?.error
    }
  }

  async function connect() {
    const { channelService, channelManager } = await services()
    const { agentService } = await import('./agents/services/AgentService')
    const result = await agentService.initDefaultCherryClawAgent()
    if (result.agentId !== CHERRY_CLAW_AGENT_ID) throw new Error('默认 Agent 尚未就绪，请检查模型设置后重试')
    let channel = await current()
    if (!channel) {
      channel = await channelService.createChannel({
        type: 'wechat', name: '微信', agentId: CHERRY_CLAW_AGENT_ID,
        config: { type: 'wechat', token_path: '', allowed_chat_ids: [] }, isActive: true
      })
    }
    if (channelManager.getAdapter(channel.id)?.connected) return snapshot()
    clearWeChatLoginState(channel.id)
    await channelService.updateChannel(channel.id, { isActive: true })
    await channelManager.syncChannel(channel.id)
    if (!channelManager.getAdapter(channel.id)) throw new Error('微信通道启动失败，请重试')
    return snapshot()
  }

  async function disconnect() {
    const channel = await current()
    if (channel) {
      const { channelService, channelManager } = await services()
      await channelService.updateChannel(channel.id, { isActive: false })
      await channelManager.disconnectChannel(channel.id)
      clearWeChatLoginState(channel.id)
      const [{ resolveWeChatTokenPath }, { clearStoredCredentials }] = await Promise.all([
        import('./agents/services/channels/adapters/wechat/WeChatAdapter'),
        import('./agents/services/channels/adapters/wechat/WeChatProtocol')
      ])
      await clearStoredCredentials(resolveWeChatTokenPath(channel.id, channel.config))
    }
    return snapshot()
  }

  for (const [action, operation] of Object.entries({ status: snapshot, connect, disconnect })) {
    ipcMain.handle(`legacy-wechat:${action}`, async (event, ...args) => {
      if (!isTrusted(event)) return { ok: false, error: '不允许访问微信设置' }
      if (args.length) return { ok: false, error: '微信设置接口不接受参数' }
      try {
        if (action === 'status') return { ok: true, data: await operation() }
        // Serialize mutations so repeated clicks cannot create duplicate channels or race disconnect.
        const pending = (mutation ?? Promise.resolve()).catch(() => undefined).then(operation)
        mutation = pending
        try { return { ok: true, data: await pending } }
        finally { if (mutation === pending) mutation = undefined }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
  }
}
