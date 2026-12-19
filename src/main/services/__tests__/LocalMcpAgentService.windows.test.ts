import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { getWinInstalledApps } from 'node-get-installed-apps'
import { localMcpAgentService } from '../LocalMcpAgentService'

const logger = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }))

vi.mock('@logger', () => ({ loggerService: { withContext: () => logger } }))
vi.mock('@main/apiServer', () => ({ apiServer: {} }))
vi.mock('@main/constant', () => ({ isMac: false, isWin: true }))
vi.mock('@shared/config/constant', () => ({ API_SERVER_DEFAULTS: { PORT: 18845 } }))
vi.mock('electron', () => ({ app: { getApplicationInfoForProtocol: vi.fn() } }))
vi.mock('node:fs', () => ({ default: { existsSync: vi.fn(() => false), statSync: vi.fn() } }))
vi.mock('node-get-installed-apps', () => ({ getMacInstalledApps: vi.fn(), getWinInstalledApps: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

// npm's global bin directory, computed exactly as the service does on Windows.
const npmGlobalDir = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'npm')
const codexShim = () => path.join(npmGlobalDir(), 'codex.cmd')

describe('Windows CLI agent detection fallback', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    process.env.APPDATA = 'C:\\Users\\tester\\AppData\\Roaming'
    vi.mocked(getWinInstalledApps).mockResolvedValue([] as any)
    vi.mocked(fs.existsSync).mockReturnValue(false)
    vi.mocked(fs.statSync).mockImplementation(() => {
      throw Object.assign(new Error('missing file'), { code: 'ENOENT' })
    })
    // `where <command>` finds nothing: the npm global bin is not on the inherited PATH.
    vi.mocked(spawn).mockImplementation(() => {
      const child = new EventEmitter() as any
      child.stdout = new EventEmitter()
      child.kill = vi.fn()
      setImmediate(() => child.emit('close', 0))
      return child
    })
  })

  it('detects npm-installed Codex from the global bin when `where` misses it', async () => {
    vi.mocked(fs.statSync).mockImplementation((filePath) => {
      if (filePath === codexShim()) return { isFile: () => true } as any
      throw Object.assign(new Error('missing file'), { code: 'ENOENT' })
    })
    const agents = await localMcpAgentService.detectAgents()
    const codex = agents.find((agent) => agent.id === 'codex_cli')
    expect(codex).toMatchObject({ installed: true, installType: 'cli', path: codexShim() })
  })

  it('still reports Codex missing when neither PATH nor the global bin has it', async () => {
    const agents = await localMcpAgentService.detectAgents()
    const codex = agents.find((agent) => agent.id === 'codex_cli')
    expect(codex).toMatchObject({ installed: false, path: null })
  })
})