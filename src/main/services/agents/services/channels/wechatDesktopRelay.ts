import type { GetAgentSessionResponse } from '@types'
import type { ChannelAdapter } from './ChannelAdapter'
import { sanitizeChannelOutput } from '../security/OutputSanitizer'
import { splitMessage } from './utils'

type RelayDependencies = {
  getChannel: (id: string) => Promise<{ id: string; agentId: string | null; type: string; isActive: boolean } | null>
  getAdapter: (id: string) => Pick<ChannelAdapter, 'channelId' | 'channelType' | 'agentId' | 'connected' | 'sendMessage'> | undefined
}

export async function validateWechatDesktopSession(session: GetAgentSessionResponse): Promise<void> {
  const binding = (session.configuration as Record<string, unknown> | undefined)?.wechat_channel as
    { channelId?: unknown; chatId?: unknown } | undefined
  if (!session.agent_id || !session.id || typeof binding?.channelId !== 'string' || !binding.channelId.trim()
    || typeof binding.chatId !== 'string' || !binding.chatId.trim()) throw new Error('Invalid WeChat session binding')
  const { channelService } = await import('../ChannelService')
  const channel = await channelService.getChannel(binding.channelId)
  if (!channel || channel.id !== binding.channelId || channel.agentId !== session.agent_id
    || channel.type !== 'wechat' || !channel.isActive) throw new Error('Invalid WeChat Agent/channel binding')
}

export async function activateWechatDesktopSession(session: GetAgentSessionResponse): Promise<void> {
  await validateWechatDesktopSession(session)
  const { channelMessageHandler } = await import('./ChannelMessageHandler')
  // The background channel handler owns the tracker and channel-session activation.
  const handler = channelMessageHandler as unknown as {
    activateWechatSession?: (session: GetAgentSessionResponse) => Promise<unknown>
  }
  if (typeof handler?.activateWechatSession !== 'function') throw new Error('WeChat session activation unavailable')
  if (await handler.activateWechatSession(session) === false) throw new Error('WeChat session activation failed')
}

const DELIVERY_ERROR = '\u5fae\u4fe1\u6587\u672c\u56de\u4f20\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u5df2\u7ed1\u5b9a\u7684\u6e20\u9053\u548c\u8fde\u63a5\u3002Agent \u4e0d\u4f1a\u56e0\u6b64\u91cd\u65b0\u6267\u884c\u3002'

/** One relay per desktop turn; delivery never starts or retries an Agent. */
export function createWechatDesktopRelay(
  session: GetAgentSessionResponse,
  isCancelled: () => boolean,
  loadDependencies: () => Promise<RelayDependencies> = async () => {
    const [{ channelService }, { channelManager }] = await Promise.all([
      import('../ChannelService'), import('./ChannelManager')
    ])
    return {
      getChannel: (id) => channelService.getChannel(id),
      getAdapter: (id) => channelManager.getAdapter(id)
    }
  },
  onError?: (message: string) => void
) {
  const configuration = session.configuration as Record<string, unknown> | undefined
  if (!configuration || !Object.prototype.hasOwnProperty.call(configuration, 'wechat_channel')) return undefined
  const binding = configuration.wechat_channel as { channelId?: unknown; chatId?: unknown } | null
  const channelId = typeof binding?.channelId === 'string' ? binding.channelId : ''
  const chatId = typeof binding?.chatId === 'string' ? binding.chatId : ''
  let failure: string | undefined
  let userDelivery: Promise<void> | undefined
  let finalDelivery: Promise<string | undefined> | undefined
  let completedText = ''
  let blockText = ''
  let streamFailed = false

  async function send(text: string): Promise<void> {
    if (isCancelled() || !text.trim()) return
    try {
      if (!channelId.trim() || !chatId.trim()) throw new Error('Invalid binding')
      const dependencies = await loadDependencies()
      const channel = await dependencies.getChannel(channelId)
      const adapter = dependencies.getAdapter(channelId)
      if (!channel || channel.id !== channelId || channel.type !== 'wechat'
        || channel.agentId !== session.agent_id || !channel.isActive
        || !adapter || adapter.channelId !== channelId || adapter.channelType !== 'wechat'
        || adapter.agentId !== session.agent_id || !adapter.connected) throw new Error('Unavailable binding')
      // Sanitize the whole message before splitting, including secrets spanning chunks.
      for (const part of splitMessage(sanitizeChannelOutput(text).text, 4096)) {
        if (isCancelled()) return
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            adapter.sendMessage(chatId, part),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('Delivery timeout')), 10_000)
            })
          ])
        } finally {
          if (timer) clearTimeout(timer)
        }
      }
    } catch {
      // Never expose raw transport errors, which may contain credentials or user text.
      if (!failure && !isCancelled()) {
        failure = DELIVERY_ERROR
        onError?.(failure)
      }
    }
  }

  return {
    get error(): string | undefined { return failure },
    sendUser(text: string): void {
      userDelivery ??= send(text)
    },
    collect(chunk: any): void {
      if (chunk?.providerMetadata?.raw?.type === 'user') return
      if (chunk?.type === 'error') streamFailed = true
      if (chunk?.type === 'text-delta') {
        // PI emits incremental text, not the cumulative contents of the block.
        if (typeof chunk.text === 'string') blockText += chunk.text
        else if (typeof chunk.textDelta === 'string') blockText += chunk.textDelta
      } else if (chunk?.type === 'text-end' && blockText) {
        completedText += blockText + '\n\n'
        blockText = ''
      }
    },
    finish(): Promise<string | undefined> {
      finalDelivery ??= (async () => {
        await userDelivery
        if (!streamFailed && !isCancelled()) await send((completedText + blockText).trimEnd())
        return isCancelled() ? undefined : failure
      })()
      return finalDelivery
    }
  }
}
