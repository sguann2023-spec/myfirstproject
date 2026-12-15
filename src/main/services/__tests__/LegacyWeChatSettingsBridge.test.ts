import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('exposes only fixed no-argument WeChat methods in the legacy preload', async () => {
  const source = readFileSync('src/preload.js', 'utf8')
  const invoke = vi.fn().mockResolvedValue({ ok: true })
  const exposed: Record<string, any> = {}
  runInNewContext(source, {
    require: (name: string) => name === 'path' ? path : {
      contextBridge: { exposeInMainWorld: (key: string, value: any) => { exposed[key] = value } },
      ipcRenderer: { invoke, on: vi.fn(), send: vi.fn() }
    },
    process: { contextIsolated: true, argv: [] }, console, window: {}
  })
  const api = exposed.electronAPI.wechatSettings
  expect(Object.keys(api).sort()).toEqual(['connect', 'disconnect', 'getStatus'])
  for (const [method, channel] of [['getStatus', 'status'], ['connect', 'connect'], ['disconnect', 'disconnect']]) {
    await api[method]({ channelId: 'other', token_path: '/unsafe' })
    expect(invoke).toHaveBeenLastCalledWith(`legacy-wechat:${channel}`)
  }
})

it('keeps the active preload bridge while the settings window no longer offers a WeChat tab', () => {
  const preload = readFileSync('src/preload/index.ts', 'utf8')
  const methods = preload.match(/const legacyElectronAPI = \{\s*wechatSettings: \{([\s\S]*?)\n  \}/)?.[1]
  expect(methods).toContain("getStatus: () => ipcRenderer.invoke('legacy-wechat:status')")
  expect(methods).toContain("connect: () => ipcRenderer.invoke('legacy-wechat:connect')")
  expect(methods).toContain("disconnect: () => ipcRenderer.invoke('legacy-wechat:disconnect')")
  const main = readFileSync('src/main/services/LegacyMainCompatIpc.ts', 'utf8')
  const tabs = main.match(/const settingsTabs = new Set\(\[([^\]]+)\]\)/)?.[1]
  expect(tabs).not.toContain("'wechat'")
  expect(main).toContain('registerLegacyWeChatSettingsIpc(() => settingsWindow')
})
