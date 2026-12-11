import { describe, expect, it } from 'vitest'

import { buildWechatSessionBinding, compareWechatSessions, getWechatActiveAt, isWechatChannel, matchesWechatSession } from '../wechatSessionBinding'

describe('wechatSessionBinding', () => {
  it('uses fixed directory names rather than untrusted channel/chat IDs', () => {
    expect(buildWechatSessionBinding('/data', '../../channel', '../chat')).toEqual({
      accessible_paths: ['/data/wechatclaw'], configuration: {
        selected_workspace_path: '/data/wechatclaw',
        wechat_channel: { channelId: '../../channel', chatId: '../chat' }
      }
    })
  })

  it('replaces the selected legacy space even for a matching binding', () => {
    const session = { accessible_paths: ['/old'], configuration: {
      selected_workspace_path: '/renamed', wechat_channel: { channelId: 'c', chatId: 'chat' }
    } }
    expect(buildWechatSessionBinding('/data', 'c', 'chat', session as any).accessible_paths).toEqual(['/data/wechatclaw'])
    expect(matchesWechatSession(session as any, 'other', 'chat')).toBe(false)
    expect(matchesWechatSession(session as any, 'c', 'other')).toBe(false)
  })

  it('never falls back to legacy accessible_paths', () => {
    const session = { accessible_paths: ['/renamed'], configuration: {
      selected_workspace_path: ' ', wechat_channel: { channelId: 'c', chatId: 'chat' }
    } }
    expect(buildWechatSessionBinding('/data', 'c', 'chat', session as any).accessible_paths).toEqual(['/data/wechatclaw'])
  })

  it('only recognizes the WeChat channel type', () => {
    expect(isWechatChannel('wechat')).toBe(true)
    expect(isWechatChannel('telegram')).toBe(false)
    expect(isWechatChannel('wecom')).toBe(false)
  })

  it('orders activation first, then creation time and a stable ID for ties', () => {
    const session = (id: string, at: number, created_at: string) => ({ id, created_at, configuration: { wechat_active_at: at } }) as any
    const oldSelected = session('selected', 200, '2025-01-01')
    const newUnselected = session('new', 100, '2026-01-01')
    expect(compareWechatSessions(oldSelected, newUnselected)).toBeLessThan(0)
    expect(compareWechatSessions(session('a', 0, '2025-01-01'), session('b', 0, '2026-01-01'))).toBeGreaterThan(0)
    expect(compareWechatSessions(session('a', 0, ''), session('b', 0, ''))).toBeGreaterThan(0)
  })

  it.each([null, undefined, -1, 0, 1.5, Infinity, NaN, '123', Number.MAX_SAFE_INTEGER + 1])('ignores invalid activation markers: %s', (value) => {
    expect(getWechatActiveAt({ configuration: { wechat_active_at: value } } as any)).toBe(0)
  })
})
