import type { GetAgentSessionResponse, UpdateSessionRequest } from '@types'
import { getWechatWorkspacePath } from '../wechatWorkspaceProtection'

export const isWechatChannel = (channelType: string): boolean => channelType === 'wechat'

type SessionSpace = Pick<GetAgentSessionResponse, 'configuration' | 'accessible_paths'>

export function getWechatActiveAt(session: Pick<GetAgentSessionResponse, 'configuration'>): number {
  const value = (session.configuration as Record<string, unknown> | undefined)?.wechat_active_at
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

export function compareWechatSessions(
  a: Pick<GetAgentSessionResponse, 'id' | 'configuration' | 'created_at'>,
  b: Pick<GetAgentSessionResponse, 'id' | 'configuration' | 'created_at'>
): number {
  const createdAt = (session: typeof a) => Date.parse(session.created_at) || 0
  return getWechatActiveAt(b) - getWechatActiveAt(a) || createdAt(b) - createdAt(a) || b.id.localeCompare(a.id)
}

export function matchesWechatSession(session: SessionSpace, channelId: string, chatId: string): boolean {
  const binding = (session.configuration as Record<string, unknown> | undefined)?.wechat_channel as
    | { channelId?: string; chatId?: string }
    | undefined
  return binding?.channelId === channelId && binding?.chatId === chatId
}

export function hasWechatSessionBinding(session: SessionSpace): boolean {
  return !!(session.configuration as Record<string, unknown> | undefined)?.wechat_channel
}

export function getWechatSessionBinding(
  session: Pick<GetAgentSessionResponse, 'configuration'>
): { channelId: string; chatId: string } | undefined {
  const binding = (session.configuration as Record<string, unknown> | undefined)?.wechat_channel as
    | { channelId?: string; chatId?: string }
    | undefined
  if (!binding?.channelId || !binding?.chatId) return undefined
  return { channelId: binding.channelId, chatId: binding.chatId }
}

/** Every WeChat session uses the fixed dedicated directory, including legacy bindings. */
export function buildWechatSessionBinding(
  dataPath: string,
  channelId: string,
  chatId: string,
  session?: SessionSpace
): UpdateSessionRequest {
  const configuration = (session?.configuration ?? {}) as Record<string, unknown>
  const workspacePath = getWechatWorkspacePath(dataPath)
  return {
    accessible_paths: [workspacePath],
    configuration: {
      ...configuration,
      selected_workspace_path: workspacePath,
      wechat_channel: { channelId, chatId }
    } as unknown as UpdateSessionRequest['configuration']
  }
}
