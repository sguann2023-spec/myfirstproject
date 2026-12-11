export type WeChatLoginState = {
  status: 'pending' | 'confirmed' | 'expired' | 'disconnected'
  url: string
  userId?: string
}

// Shared with the legacy settings window, which is not the adapter's main window.
const states = new Map<string, WeChatLoginState>()

export function setWeChatLoginState(channelId: string, state: WeChatLoginState): void {
  states.set(channelId, state)
}

export function getWeChatLoginState(channelId: string): WeChatLoginState | undefined {
  return states.get(channelId)
}

export function clearWeChatLoginState(channelId: string): void {
  states.delete(channelId)
}
