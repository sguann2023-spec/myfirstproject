import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  let ready = false
  let resolveReady: () => void = () => {}
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve
  })
  return {
    showMainWindow: vi.fn(),
    getMainWindow: vi.fn(() => null),
    isReady: () => ready,
    whenReady: () => readyPromise,
    setReady: (value: boolean) => {
      ready = value
    },
    resolveReady: () => resolveReady(),
    readyPromise
  }
})

vi.mock('electron', () => ({
  app: {
    isReady: h.isReady,
    whenReady: h.whenReady,
    on: vi.fn(),
    setAsDefaultProtocolClient: vi.fn()
  },
  ipcMain: { on: vi.fn(), handle: vi.fn() }
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() })
  }
}))

vi.mock('../WindowService', () => ({
  windowService: { showMainWindow: h.showMainWindow, getMainWindow: h.getMainWindow }
}))
vi.mock('../urlschema/handle-providers', () => ({ handleProvidersProtocolUrl: vi.fn() }))
vi.mock('../urlschema/mcp-install', () => ({ handleMcpProtocolUrl: vi.fn() }))

import { handleProtocolUrl } from '../ProtocolClient'

const DOWNLOAD_URL = 'vectcut://download?draft_id=abc'

describe('ProtocolClient deep-link before app ready', () => {
  beforeEach(() => {
    h.showMainWindow.mockClear()
    h.getMainWindow.mockClear()
  })

  it('defers window creation until app is ready instead of touching screen early', async () => {
    h.setReady(false)
    handleProtocolUrl(DOWNLOAD_URL)
    expect(h.showMainWindow).not.toHaveBeenCalled()

    h.setReady(true)
    h.resolveReady()
    await h.readyPromise
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(h.showMainWindow).toHaveBeenCalledTimes(1)
  })

  it('handles the download deep-link immediately when already ready', () => {
    h.setReady(true)
    handleProtocolUrl(DOWNLOAD_URL)
    expect(h.showMainWindow).toHaveBeenCalledTimes(1)
  })
})