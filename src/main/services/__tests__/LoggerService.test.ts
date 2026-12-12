import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handle: vi.fn(() => {
    throw new Error("Attempted to register a second handler for 'app:log-to-main'")
  })
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/vectcut-userdata',
    getVersion: () => '1.7.49',
    isPackaged: true
  },
  ipcMain: { handle: h.handle }
}))

vi.mock('winston', () => ({
  default: {
    createLogger: () => ({ on: vi.fn() }),
    format: { combine: vi.fn(), timestamp: vi.fn(), errors: vi.fn(), json: vi.fn() }
  }
}))

vi.mock('winston-daily-rotate-file', () => ({ default: class {} }))

vi.mock('../../constant', () => ({ isDev: false, isWin: false, isLinux: false, isMac: true }))

import { IpcChannel } from '@shared/IpcChannel'

describe('LoggerService renderer log IPC registration', () => {
  it('survives a duplicate app:log-to-main registration instead of aborting startup', async () => {
    await expect(import('../LoggerService')).resolves.toBeDefined()
    expect(h.handle).toHaveBeenCalledWith(IpcChannel.App_LogToMain, expect.any(Function))
  })
})