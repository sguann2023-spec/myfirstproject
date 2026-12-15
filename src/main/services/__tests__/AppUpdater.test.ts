import type { UpdateInfo } from 'builder-util-runtime'
import { CancellationError } from 'builder-util-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'

vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  lstatSync: vi.fn(() => ({ isFile: () => true, size: 100 })),
  readFileSync: vi.fn(() => '{}'),
  unlinkSync: vi.fn()
}))

const configStore = new Map<string, unknown>()

// Mock dependencies
vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn()
    })
  }
}))

vi.mock('../ConfigManager', () => ({
  configManager: {
    getLanguage: vi.fn(),
    getAutoUpdate: vi.fn(() => false),
    getTestPlan: vi.fn(() => false),
    getTestChannel: vi.fn(),
    getClientId: vi.fn(() => 'test-client-id'),
    get: vi.fn((key: string, defaultValue?: unknown) => (configStore.has(key) ? configStore.get(key) : defaultValue)),
    set: vi.fn((key: string, value: unknown) => {
      configStore.set(key, value)
    })
  }
}))

vi.mock('../WindowService', () => ({
  windowService: {
    getMainWindow: vi.fn()
  }
}))

vi.mock('../CrashReportService', () => ({
  crashReportService: {
    record: vi.fn(),
    reportDiagnosticError: vi.fn(() => ({ reportId: 'test-report', reportStatus: 'queued' }))
  },
  describeDiagnosticError: (error: unknown) => ({ message: error instanceof Error ? error.message : String(error) })
}))

vi.mock('@main/constant', () => ({
  get isWin() { return process.platform === 'win32' },
  isMac: false
}))

vi.mock('@main/utils/ipService', () => ({
  getIpCountry: vi.fn(() => 'US')
}))

vi.mock('@main/utils/locales', () => ({
  locales: {
    en: { translation: { update: {} } },
    'zh-CN': { translation: { update: {} } }
  }
}))

vi.mock('@main/utils/systemInfo', () => ({
  generateUserAgent: vi.fn(() => 'test-user-agent')
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: vi.fn(() => '1.0.0'),
    getPath: vi.fn(() => '/test/path'),
    exit: vi.fn(),
    isQuitting: false
  },
  autoUpdater: {
    once: vi.fn(),
    removeListener: vi.fn()
  },
  dialog: {
    showMessageBox: vi.fn()
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => [])
  },
  net: {
    fetch: vi.fn()
  }
}))

vi.mock('electron-updater', () => ({
  autoUpdater: {
    logger: null,
    forceDevUpdateConfig: false,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    requestHeaders: {},
    on: vi.fn(),
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    channel: '',
    allowDowngrade: false,
    disableDifferentialDownload: false,
    currentVersion: '1.0.0'
  },
  Logger: vi.fn(),
  NsisUpdater: vi.fn(),
  AppUpdater: vi.fn()
}))

// Import after mocks
import { UpdateMirror } from '@shared/config/constant'
import { app, autoUpdater as nativeAutoUpdater, net } from 'electron'
import { autoUpdater } from 'electron-updater'

import AppUpdater, { isTransientUpdateNetworkError } from '../AppUpdater'
import { configManager } from '../ConfigManager'
import { crashReportService } from '../CrashReportService'

describe('AppUpdater', () => {
  let appUpdater: AppUpdater
  let getGitHubProxyPrefixesSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    configStore.clear()
    app.isQuitting = false
    vi.mocked(configManager.getAutoUpdate).mockReturnValue(false)
    vi.mocked(app.getPath).mockReturnValue('/test/path/VectCut.exe')
    appUpdater = new AppUpdater()
    getGitHubProxyPrefixesSpy = vi.spyOn(appUpdater as any, '_getGitHubProxyPrefixes').mockResolvedValue([
      'https://github.chenc.dev/',
      'https://github.tbap.top/',
      'https://github.dpik.top/',
      'https://gh-proxy.org/',
      'https://gh.acmsz.top/'
    ])
  })

  it('reports emitted and caught install errors once with readable diagnostics', () => {
    const error = new Error('ENOSPC: disk full')
    ;(appUpdater as any).isInstallingUpdate = true
    const onError = vi.mocked(autoUpdater.on).mock.calls.find(([name]) => name === 'error')![1] as Function
    onError(error)
    ;(appUpdater as any).handleError(error, 'install')

    expect(crashReportService.reportDiagnosticError).toHaveBeenCalledTimes(1)
    expect(appUpdater.getLastError()).toMatchObject({
      code: 'UPDATE_DISK_SPACE', version: '1.0.0', reportId: 'test-report'
    })
    expect(appUpdater.getLastError()?.message).toContain('UPDATE_DISK_SPACE')
  })

  it('does not report or surface check/download/network interruptions', () => {
    const onError = vi.mocked(autoUpdater.on).mock.calls.find(([name]) => name === 'error')![1] as Function
    ;(appUpdater as any).isDownloadInProgress = true
    onError(new Error('net::ERR_CONNECTION_RESET'))
    ;(appUpdater as any).handleError(new Error('net::ERR_TIMED_OUT'), 'check')
    ;(appUpdater as any).handleError(new Error('Startup update check timed out after 30 seconds'), 'startup-check')

    expect(crashReportService.reportDiagnosticError).not.toHaveBeenCalled()
    expect(appUpdater.getLastError()).toBeUndefined()
  })

  describe('_setFeedUrl', () => {
    it('should prefer GitHub proxy feed when it is reachable', async () => {
      vi.mocked(app.getPath).mockReturnValue('/Applications/VectCut.app/Contents/MacOS/VectCut')
      vi.mocked(net.fetch).mockResolvedValue({
        ok: true,
        status: 200
      } as any)

      await (appUpdater as any)._setFeedUrl()

      expect(vi.mocked(autoUpdater.setFeedURL)).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://github.chenc.dev/https://github.com/sun-guannan/CapCutMaker/releases/latest/download',
        channel: 'latest'
      })
      expect(autoUpdater.disableDifferentialDownload).toBe(false)
    })

    it('should try the next GitHub proxy when the first proxy preflight fails', async () => {
      vi.mocked(app.getPath).mockReturnValue('/Applications/VectCut.app/Contents/MacOS/VectCut')
      vi.mocked(net.fetch)
        .mockResolvedValueOnce({
          ok: false,
          status: 504
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          status: 200
        } as any)

      await (appUpdater as any)._setFeedUrl()

      expect(vi.mocked(autoUpdater.setFeedURL)).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://github.tbap.top/https://github.com/sun-guannan/CapCutMaker/releases/latest/download',
        channel: 'latest'
      })
      expect(vi.mocked(net.fetch)).toHaveBeenCalledTimes(2)
    })

    it('should use the bingo GitHub feed when the bingo channel package is detected', async () => {
      vi.mocked(app.getPath).mockReturnValue('C:/Program Files/BingoCut/BingoCut.exe')
      vi.mocked(net.fetch).mockResolvedValue({
        ok: true,
        status: 200
      } as any)

      await (appUpdater as any)._setFeedUrl()

      expect(vi.mocked(autoUpdater.setFeedURL)).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://github.chenc.dev/https://github.com/sun-guannan/CapCutMakerBingo/releases/latest/download',
        channel: 'latest'
      })
      expect(autoUpdater.disableDifferentialDownload).toBe(false)
    })

    it('should fall back to bingo OSS feed when GitHub proxy preflight fails', async () => {
      vi.mocked(app.getPath).mockReturnValue('C:/Program Files/BingoCut/BingoCut.exe')
      vi.mocked(net.fetch).mockResolvedValue({
        ok: false,
        status: 504
      } as any)

      await (appUpdater as any)._setFeedUrl()

      expect(vi.mocked(autoUpdater.setFeedURL)).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://player.install-ai-guider.top/client/latest/bingo',
        channel: 'latest'
      })
    })
  })

  describe('parseMultiLangReleaseNotes', () => {
    const sampleReleaseNotes = `<!--LANG:en-->
🚀 New Features:
- Feature A
- Feature B

🎨 UI Improvements:
- Improvement A
<!--LANG:zh-CN-->
🚀 新功能：
- 功能 A
- 功能 B

🎨 界面改进：
- 改进 A
<!--LANG:END-->`

    it('should return Chinese notes for zh-CN users', () => {
      vi.mocked(configManager.getLanguage).mockReturnValue('zh-CN')

      const result = (appUpdater as any).parseMultiLangReleaseNotes(sampleReleaseNotes)

      expect(result).toContain('新功能')
      expect(result).toContain('功能 A')
      expect(result).not.toContain('New Features')
    })

    it('should return Chinese notes for zh-TW users', () => {
      vi.mocked(configManager.getLanguage).mockReturnValue('zh-TW')

      const result = (appUpdater as any).parseMultiLangReleaseNotes(sampleReleaseNotes)

      expect(result).toContain('新功能')
      expect(result).toContain('功能 A')
      expect(result).not.toContain('New Features')
    })

    it('should return English notes for non-Chinese users', () => {
      vi.mocked(configManager.getLanguage).mockReturnValue('en-US')

      const result = (appUpdater as any).parseMultiLangReleaseNotes(sampleReleaseNotes)

      expect(result).toContain('New Features')
      expect(result).toContain('Feature A')
      expect(result).not.toContain('新功能')
    })

    it('should return English notes for other language users', () => {
      vi.mocked(configManager.getLanguage).mockReturnValue('ru-RU')

      const result = (appUpdater as any).parseMultiLangReleaseNotes(sampleReleaseNotes)

      expect(result).toContain('New Features')
      expect(result).not.toContain('新功能')
    })

    it('should handle missing language sections gracefully', () => {
      const malformedNotes = 'Simple release notes without markers'

      const result = (appUpdater as any).parseMultiLangReleaseNotes(malformedNotes)

      expect(result).toBe('Simple release notes without markers')
    })

    it('should handle malformed markers', () => {
      const malformedNotes = `<!--LANG:en-->English only`
      vi.mocked(configManager.getLanguage).mockReturnValue('zh-CN')

      const result = (appUpdater as any).parseMultiLangReleaseNotes(malformedNotes)

      // Should clean up markers and return cleaned content
      expect(result).toContain('English only')
      expect(result).not.toContain('<!--LANG:')
    })

    it('should handle empty release notes', () => {
      const result = (appUpdater as any).parseMultiLangReleaseNotes('')

      expect(result).toBe('')
    })

    it('should handle errors gracefully', () => {
      // Force an error by mocking configManager to throw
      vi.mocked(configManager.getLanguage).mockImplementation(() => {
        throw new Error('Test error')
      })

      const result = (appUpdater as any).parseMultiLangReleaseNotes(sampleReleaseNotes)

      // Should return original notes as fallback
      expect(result).toBe(sampleReleaseNotes)
    })
  })

  describe('hasMultiLanguageMarkers', () => {
    it('should return true when markers are present', () => {
      const notes = '<!--LANG:en-->Test'

      const result = (appUpdater as any).hasMultiLanguageMarkers(notes)

      expect(result).toBe(true)
    })

    it('should return false when no markers are present', () => {
      const notes = 'Simple text without markers'

      const result = (appUpdater as any).hasMultiLanguageMarkers(notes)

      expect(result).toBe(false)
    })
  })

  describe('processReleaseInfo', () => {
    it('should process multi-language release notes in string format', () => {
      vi.mocked(configManager.getLanguage).mockReturnValue('zh-CN')

      const releaseInfo = {
        version: '1.0.0',
        files: [],
        path: '',
        sha512: '',
        releaseDate: new Date().toISOString(),
        releaseNotes: `<!--LANG:en-->English notes<!--LANG:zh-CN-->中文说明<!--LANG:END-->`
      } as UpdateInfo

      const result = (appUpdater as any).processReleaseInfo(releaseInfo)

      expect(result.releaseNotes).toBe('中文说明')
    })

    it('should not process release notes without markers', () => {
      const releaseInfo = {
        version: '1.0.0',
        files: [],
        path: '',
        sha512: '',
        releaseDate: new Date().toISOString(),
        releaseNotes: 'Simple release notes'
      } as UpdateInfo

      const result = (appUpdater as any).processReleaseInfo(releaseInfo)

      expect(result.releaseNotes).toBe('Simple release notes')
    })

    it('should handle array format release notes', () => {
      const releaseInfo = {
        version: '1.0.0',
        files: [],
        path: '',
        sha512: '',
        releaseDate: new Date().toISOString(),
        releaseNotes: [
          { version: '1.0.0', note: 'Note 1' },
          { version: '1.0.1', note: 'Note 2' }
        ]
      } as UpdateInfo

      const result = (appUpdater as any).processReleaseInfo(releaseInfo)

      expect(result.releaseNotes).toEqual(releaseInfo.releaseNotes)
    })

    it('should handle null release notes', () => {
      const releaseInfo = {
        version: '1.0.0',
        files: [],
        path: '',
        sha512: '',
        releaseDate: new Date().toISOString(),
        releaseNotes: null
      } as UpdateInfo

      const result = (appUpdater as any).processReleaseInfo(releaseInfo)

      expect(result.releaseNotes).toBeNull()
    })
  })

  describe('checkForUpdates', () => {
    it('should reuse an in-flight update check request', async () => {
      vi.spyOn(appUpdater as any, '_setFeedUrl').mockResolvedValue({
        name: 'github-proxy',
        feedUrl: 'https://example.com/latest'
      })

      let resolveCheck: ((value: any) => void) | undefined
      vi.mocked(autoUpdater.checkForUpdates).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveCheck = resolve
          }) as any
      )

      const firstRequest = appUpdater.checkForUpdates()
      const secondRequest = appUpdater.checkForUpdates()

      // Async methods wrap returned promises; assert shared work rather than identity.
      await Promise.resolve()
      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)

      resolveCheck?.({
        isUpdateAvailable: false,
        updateInfo: null
      })

      await expect(firstRequest).resolves.toEqual({
        currentVersion: autoUpdater.currentVersion,
        updateInfo: null,
        downloaded: false
      })
      await expect(secondRequest).resolves.toEqual({
        currentVersion: autoUpdater.currentVersion,
        updateInfo: null,
        downloaded: false
      })
    })

    it('should trigger at most one download within one hour', async () => {
      vi.spyOn(appUpdater as any, '_setFeedUrl').mockResolvedValue({
        name: 'github-proxy',
        feedUrl: 'https://example.com/latest'
      })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      vi.mocked(autoUpdater.checkForUpdates).mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: {
          version: '1.1.0',
          files: [],
          path: '',
          sha512: '',
          releaseDate: new Date().toISOString()
        }
      } as any)
      vi.mocked(autoUpdater.downloadUpdate).mockResolvedValue([] as any)

      await appUpdater.checkForUpdates()
      await appUpdater.checkForUpdates()

      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('should retry a failed download immediately for a manual check but throttle background retries', async () => {
      vi.spyOn(appUpdater as any, '_setFeedUrl').mockResolvedValue({ name: 'legacy-oss' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      vi.mocked(autoUpdater.checkForUpdates).mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: { version: '1.1.0' }
      } as any)
      vi.mocked(autoUpdater.downloadUpdate)
        .mockRejectedValueOnce(new Error('Download failed'))
        .mockResolvedValue([] as any)

      await appUpdater.checkForUpdates()
      await appUpdater.checkForUpdates()
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)

      await appUpdater.checkForUpdates(true, true)
      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3)
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)

      await appUpdater.checkForUpdates()
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
    })

    it('should honor manual download intent when joining an in-flight background check', async () => {
      vi.spyOn(appUpdater as any, '_setFeedUrl').mockResolvedValue({ name: 'legacy-oss' })
      configStore.set('appUpdater.lastDownloadTriggeredAt', Date.now())
      let resolveCheck!: (value: any) => void
      vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => new Promise((resolve) => {
        resolveCheck = resolve
      }) as any)
      vi.mocked(autoUpdater.downloadUpdate).mockResolvedValue([] as any)

      const background = appUpdater.checkForUpdates(false)
      await Promise.resolve()
      const manual = appUpdater.checkForUpdates(true, true)
      resolveCheck({ isUpdateAvailable: true, updateInfo: { version: '1.1.0' } })
      await Promise.all([background, manual])

      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('should not start duplicate downloads for manual checks while a download is in progress', async () => {
      vi.spyOn(appUpdater as any, '_setFeedUrl').mockResolvedValue({ name: 'legacy-oss' })
      vi.mocked(autoUpdater.checkForUpdates).mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: { version: '1.1.0' }
      } as any)
      let resolveDownload!: (files: string[]) => void
      vi.mocked(autoUpdater.downloadUpdate).mockImplementation(() => new Promise((resolve) => {
        resolveDownload = resolve
      }))

      await appUpdater.checkForUpdates(true, true)
      await appUpdater.checkForUpdates(true, true)
      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
      resolveDownload([])
    })
  })

  describe('quitAndInstall', () => {
    const originalPlatform = process.platform

    beforeEach(() => {
      vi.useFakeTimers()
      const testProcess = Object.assign(Object.create(process), {
        getCreationTime: vi.fn(() => 1_700_000_000_123)
      })
      Object.defineProperty(testProcess, 'platform', { value: originalPlatform, configurable: true })
      vi.stubGlobal('process', testProcess)
      for (const key of ['VECTCUT_UPDATE_APP_PID', 'VECTCUT_UPDATE_APP_PATH', 'VECTCUT_UPDATE_APP_CREATED', 'VECTCUT_UPDATE_DIAGNOSTIC_FILE']) {
        vi.stubEnv(key, undefined)
      }
    })

    afterEach(() => {
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform })
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    })

    it('should hand off the Windows main PID, executable and creation identity before installer launch', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      for (const key of ['VECTCUT_UPDATE_APP_PID', 'VECTCUT_UPDATE_APP_PATH', 'VECTCUT_UPDATE_APP_CREATED']) {
        vi.stubEnv(key, undefined)
      }
      vi.mocked(autoUpdater.quitAndInstall).mockImplementationOnce(() => {
        expect(process.env.VECTCUT_UPDATE_APP_PID).toBe(String(process.pid))
        expect(process.env.VECTCUT_UPDATE_APP_PATH).toBe('/test/path/VectCut.exe')
        expect(process.env.VECTCUT_UPDATE_APP_CREATED).toBe('1700000000123')
        expect(process.env.VECTCUT_UPDATE_DIAGNOSTIC_FILE).toMatch(/update-install-diagnostic\.json$/)
      })
      appUpdater.quitAndInstall()
      vi.runAllTimers()
    })

    it('should refuse Windows installation without a creation identity', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(process.getCreationTime).mockReturnValueOnce(null)
      appUpdater.quitAndInstall()
      vi.runAllTimers()
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
      expect(app.isQuitting).toBe(false)
    })

    it('should not add a process handoff on non-Windows', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      vi.stubEnv('VECTCUT_UPDATE_APP_PID', undefined)
      appUpdater.quitAndInstall()
      vi.runAllTimers()
      expect(process.env.VECTCUT_UPDATE_APP_PID).toBeUndefined()
    })

    it('should show installer progress on Windows', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })

      appUpdater.quitAndInstall()
      vi.runAllTimers()

      expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(false, true)
    })

    it('should force exit only after installation starts and graceful quit times out', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      appUpdater.quitAndInstall()
      vi.advanceTimersByTime(20_000)
      expect(app.exit).not.toHaveBeenCalled()

      const listener = vi.mocked(nativeAutoUpdater.once).mock.calls[0][1] as () => void
      listener()
      vi.advanceTimersByTime(9_999)
      expect(app.exit).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(app.exit).toHaveBeenCalledWith(0)
    })

    it('should reset quit state and allow retry after an updater error', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      appUpdater.quitAndInstall()
      vi.runAllTimers()
      const listener = vi.mocked(nativeAutoUpdater.once).mock.calls[0][1] as () => void
      listener()
      const errorListener = vi.mocked(autoUpdater.on).mock.calls.find(([event]) => event === 'error')![1]
      errorListener(new Error('Installer launch failed'))
      vi.runAllTimers()
      expect(app.exit).not.toHaveBeenCalled()
      expect(app.isQuitting).toBe(false)

      appUpdater.quitAndInstall()
      vi.runAllTimers()
      expect(autoUpdater.quitAndInstall).toHaveBeenCalledTimes(2)
    })

    it('should clear the pending quit listener after a synchronous failure', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(autoUpdater.quitAndInstall).mockImplementationOnce(() => {
        throw new Error('Install failed')
      })
      appUpdater.quitAndInstall()
      vi.runAllTimers()
      expect(app.isQuitting).toBe(false)
      expect(nativeAutoUpdater.removeListener).toHaveBeenCalledWith('before-quit-for-update', expect.any(Function))
      expect(app.exit).not.toHaveBeenCalled()
    })

    it('should keep silent installer on non-Windows platforms', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })

      appUpdater.quitAndInstall()
      vi.runAllTimers()

      expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true)
    })

    it('should ignore duplicate install requests while install is already in progress', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })

      appUpdater.quitAndInstall()
      appUpdater.quitAndInstall()
      vi.runAllTimers()

      expect(autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1)
      expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true)
    })
  })

  describe('Windows startup update', () => {
    const originalPlatform = process.platform

    afterEach(() => {
      Object.defineProperty(process, 'platform', { value: originalPlatform })
    })

    it('should never enable install on ordinary quit on Windows', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      const updater = new AppUpdater()
      expect(autoUpdater.autoInstallOnAppQuit).toBe(false)
      updater.setAutoUpdate(true)
      expect(autoUpdater.autoInstallOnAppQuit).toBe(false)
    })

    it('should preserve install on quit on macOS', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      const updater = new AppUpdater()
      expect(autoUpdater.autoInstallOnAppQuit).toBe(true)
    })

    it('should restore a previous session cache before starting installation', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      configStore.set('appUpdater.preparedWindowsUpdate', { version: '1.1.0', installerPath: 'installer.exe' })
      appUpdater = new AppUpdater()
      vi.spyOn(appUpdater, 'checkForUpdates').mockResolvedValue({
        currentVersion: '1.0.0',
        updateInfo: { version: '1.1.0' } as UpdateInfo,
        downloaded: false
      })
      const install = vi.spyOn(appUpdater, 'quitAndInstall').mockResolvedValue(true)
      let finishDownload!: (files: string[]) => void
      vi.mocked(autoUpdater.downloadUpdate).mockImplementationOnce(() => new Promise((resolve) => {
        finishDownload = resolve
      }))
      const pending = appUpdater.installWindowsUpdateOnStartup()
      await vi.waitFor(() => expect(finishDownload).toBeTypeOf('function'))
      expect(install).not.toHaveBeenCalled()
      finishDownload(['installer.exe'])
      expect(await pending).toEqual({ installing: true })
      expect(appUpdater.checkForUpdates).toHaveBeenCalledWith(false)
      expect(install).toHaveBeenCalledOnce()
    })

    it('consumes installer diagnostics once and avoids an automatic failing-install loop', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(readFileSync).mockReturnValueOnce(JSON.stringify({
        code: 'VECTCUT_UPDATE_COPY_FAILED', stage: 'copy', message: 'File copy failed',
        preflightLogTail: 'PID=123 blocked'
      }))
      configStore.set('appUpdater.preparedWindowsUpdate', { version: '1.1.0', installerPath: 'installer.exe' })
      const updater = new AppUpdater()
      const check = vi.spyOn(updater, 'checkForUpdates').mockResolvedValue({ currentVersion: '1.0.0', updateInfo: null, downloaded: false })
      expect(await updater.installWindowsUpdateOnStartup()).toMatchObject({
        installing: false,
        error: { code: 'VECTCUT_UPDATE_COPY_FAILED', stage: 'installer' }
      })
      expect(check).toHaveBeenCalled()
      expect(unlinkSync).toHaveBeenCalledOnce()
      expect(crashReportService.reportDiagnosticError).toHaveBeenCalledWith('update-error',
        expect.objectContaining({ preflightLogTail: 'PID=123 blocked' }))
      const nextLaunch = new AppUpdater()
      vi.spyOn(nextLaunch, 'checkForUpdates').mockResolvedValue({ currentVersion: '1.0.0', updateInfo: null, downloaded: false })
      expect(await nextLaunch.installWindowsUpdateOnStartup()).toMatchObject({
        installing: false, error: { code: 'VECTCUT_UPDATE_COPY_FAILED' }
      })
      expect(crashReportService.reportDiagnosticError).toHaveBeenCalledTimes(1)
    })

    it('continues login when the startup update check never finishes', async () => {
      vi.useFakeTimers()
      try {
        Object.defineProperty(process, 'platform', { value: 'win32' })
        vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
        configStore.set('appUpdater.preparedWindowsUpdate', { version: '1.1.0', installerPath: 'installer.exe' })
        const updater = new AppUpdater()
        vi.spyOn(updater, 'checkForUpdates').mockImplementation(() => new Promise(() => {}))
        const pending = updater.installWindowsUpdateOnStartup()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(await pending).toMatchObject({ installing: false })
        expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
        expect(crashReportService.reportDiagnosticError).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('should continue login silently without installing or reporting when the download fails', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      configStore.set('appUpdater.preparedWindowsUpdate', { version: '1.1.0', installerPath: 'installer.exe' })
      appUpdater = new AppUpdater()
      vi.spyOn(appUpdater, 'checkForUpdates').mockResolvedValue({
        currentVersion: '1.0.0',
        updateInfo: { version: '1.1.0' } as UpdateInfo,
        downloaded: false
      })
      vi.mocked(autoUpdater.downloadUpdate).mockRejectedValueOnce(new Error('Checksum mismatch'))
      expect(await appUpdater.installWindowsUpdateOnStartup()).toMatchObject({ installing: false })
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
      expect(crashReportService.reportDiagnosticError).not.toHaveBeenCalled()
    })

    it('should download in the background on first launch and install only on next launch', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      appUpdater = new AppUpdater()
      vi.mocked(autoUpdater.checkForUpdates).mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: { version: '1.1.0' } as UpdateInfo
      } as any)
      vi.mocked(autoUpdater.downloadUpdate).mockResolvedValue(['installer.exe'])
      expect(await appUpdater.installWindowsUpdateOnStartup()).toEqual({ installing: false })
      await appUpdater.checkForUpdates()
      await Promise.resolve()
      expect(configStore.get('appUpdater.preparedWindowsUpdate')).toEqual({
        version: '1.1.0', installerPath: 'installer.exe'
      })
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
      // Even another call in this process must not install its own fresh download.
      expect(await appUpdater.installWindowsUpdateOnStartup()).toEqual({ installing: false })
      const nextLaunch = new AppUpdater()
      const install = vi.spyOn(nextLaunch, 'quitAndInstall').mockResolvedValue(true)
      expect(await nextLaunch.installWindowsUpdateOnStartup()).toEqual({ installing: true })
      expect(install).toHaveBeenCalledOnce()
    })

    it('should not install when the prepared file is missing', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      configStore.set('appUpdater.preparedWindowsUpdate', { version: '1.1.0', installerPath: 'missing.exe' })
      appUpdater = new AppUpdater()
      vi.mocked(existsSync).mockReturnValueOnce(false)
      vi.spyOn(appUpdater, 'checkForUpdates').mockResolvedValue({ currentVersion: '1.0.0', updateInfo: null, downloaded: false })
      expect(await appUpdater.installWindowsUpdateOnStartup()).toEqual({ installing: false })
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    })

    it('should skip startup installation on macOS or with auto update disabled', async () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(true)
      expect(await appUpdater.installWindowsUpdateOnStartup()).toEqual({ installing: false })
      Object.defineProperty(process, 'platform', { value: 'win32' })
      vi.mocked(configManager.getAutoUpdate).mockReturnValue(false)
      expect(await appUpdater.installWindowsUpdateOnStartup()).toEqual({ installing: false })
      expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
    })
  })

  describe('_fetchUpdateConfig', () => {
    const mockConfig = {
      lastUpdated: '2025-01-05T00:00:00Z',
      versions: {
        '1.6.7': {
          minCompatibleVersion: '1.0.0',
          description: 'Test version',
          channels: {
            latest: {
              version: '1.6.7',
              feedUrls: {
                github: 'https://github.com/test/v1.6.7',
                gitcode: 'https://gitcode.com/test/v1.6.7'
              }
            },
            rc: null,
            beta: null
          }
        }
      }
    }

    it('should fetch config from GitHub mirror', async () => {
      vi.mocked(net.fetch).mockResolvedValue({
        ok: true,
        json: async () => mockConfig
      } as any)

      const result = await (appUpdater as any)._fetchUpdateConfig(UpdateMirror.GITHUB)

      expect(result).toEqual(mockConfig)
      expect(net.fetch).toHaveBeenCalledWith(
        'https://player.install-ai-guider.top/client/config/app-upgrade-config.json',
        expect.any(Object)
      )
    })

    it('should fetch config from GitCode mirror', async () => {
      vi.mocked(net.fetch).mockResolvedValue({
        ok: true,
        json: async () => mockConfig
      } as any)

      const result = await (appUpdater as any)._fetchUpdateConfig(UpdateMirror.GITCODE)

      expect(result).toEqual(mockConfig)
      expect(net.fetch).toHaveBeenCalledWith(
        'https://player.install-ai-guider.top/client/config/app-upgrade-config.json',
        expect.any(Object)
      )
    })

    it('should return null on HTTP error', async () => {
      vi.mocked(net.fetch).mockResolvedValue({
        ok: false,
        status: 404
      } as any)

      const result = await (appUpdater as any)._fetchUpdateConfig(UpdateMirror.GITHUB)

      expect(result).toBeNull()
    })

    it('should return null on network error', async () => {
      vi.mocked(net.fetch).mockRejectedValue(new Error('Network error'))

      const result = await (appUpdater as any)._fetchUpdateConfig(UpdateMirror.GITHUB)

      expect(result).toBeNull()
    })
  })

  describe('_findCompatibleChannel', () => {
    const mockConfig = {
      lastUpdated: '2025-01-05T00:00:00Z',
      versions: {
        '1.6.7': {
          minCompatibleVersion: '1.0.0',
          description: 'v1.6.7',
          channels: {
            latest: {
              version: '1.6.7',
              feedUrls: {
                github: 'https://github.com/test/v1.6.7',
                gitcode: 'https://gitcode.com/test/v1.6.7'
              }
            },
            rc: {
              version: '1.7.0-rc.1',
              feedUrls: {
                github: 'https://github.com/test/v1.7.0-rc.1',
                gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
              }
            },
            beta: {
              version: '1.7.0-beta.3',
              feedUrls: {
                github: 'https://github.com/test/v1.7.0-beta.3',
                gitcode: 'https://gitcode.com/test/v1.7.0-beta.3'
              }
            }
          }
        },
        '2.0.0': {
          minCompatibleVersion: '1.7.0',
          description: 'v2.0.0',
          channels: {
            latest: null,
            rc: null,
            beta: null
          }
        }
      }
    }

    it('should find compatible latest channel', () => {
      vi.mocked(app.getVersion).mockReturnValue('1.5.0')

      const result = (appUpdater as any)._findCompatibleChannel('1.5.0', 'latest', mockConfig)

      expect(result?.config).toEqual({
        version: '1.6.7',
        feedUrls: {
          github: 'https://github.com/test/v1.6.7',
          gitcode: 'https://gitcode.com/test/v1.6.7'
        }
      })
      expect(result?.channel).toBe('latest')
    })

    it('should find compatible rc channel', () => {
      vi.mocked(app.getVersion).mockReturnValue('1.5.0')

      const result = (appUpdater as any)._findCompatibleChannel('1.5.0', 'rc', mockConfig)

      expect(result?.config).toEqual({
        version: '1.7.0-rc.1',
        feedUrls: {
          github: 'https://github.com/test/v1.7.0-rc.1',
          gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
        }
      })
      expect(result?.channel).toBe('rc')
    })

    it('should find compatible beta channel', () => {
      vi.mocked(app.getVersion).mockReturnValue('1.5.0')

      const result = (appUpdater as any)._findCompatibleChannel('1.5.0', 'beta', mockConfig)

      expect(result?.config).toEqual({
        version: '1.7.0-beta.3',
        feedUrls: {
          github: 'https://github.com/test/v1.7.0-beta.3',
          gitcode: 'https://gitcode.com/test/v1.7.0-beta.3'
        }
      })
      expect(result?.channel).toBe('beta')
    })

    it('should return latest when latest version >= rc version', () => {
      const configWithNewerLatest = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.7.0': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.7.0',
            channels: {
              latest: {
                version: '1.7.0',
                feedUrls: {
                  github: 'https://github.com/test/v1.7.0',
                  gitcode: 'https://gitcode.com/test/v1.7.0'
                }
              },
              rc: {
                version: '1.7.0-rc.1',
                feedUrls: {
                  github: 'https://github.com/test/v1.7.0-rc.1',
                  gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
                }
              },
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.6.0', 'rc', configWithNewerLatest)

      // Should return latest instead of rc because 1.7.0 >= 1.7.0-rc.1
      expect(result?.config).toEqual({
        version: '1.7.0',
        feedUrls: {
          github: 'https://github.com/test/v1.7.0',
          gitcode: 'https://gitcode.com/test/v1.7.0'
        }
      })
      expect(result?.channel).toBe('latest') // ✅ 返回 latest 频道
    })

    it('should return latest when latest version >= beta version', () => {
      const configWithNewerLatest = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.7.0': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.7.0',
            channels: {
              latest: {
                version: '1.7.0',

                feedUrls: {
                  github: 'https://github.com/test/v1.7.0',

                  gitcode: 'https://gitcode.com/test/v1.7.0'
                }
              },
              rc: null,
              beta: {
                version: '1.6.8-beta.1',

                feedUrls: {
                  github: 'https://github.com/test/v1.6.8-beta.1',

                  gitcode: 'https://gitcode.com/test/v1.6.8-beta.1'
                }
              }
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.6.0', 'beta', configWithNewerLatest)

      // Should return latest instead of beta because 1.7.0 >= 1.6.8-beta.1
      expect(result?.config).toEqual({
        version: '1.7.0',

        feedUrls: {
          github: 'https://github.com/test/v1.7.0',

          gitcode: 'https://gitcode.com/test/v1.7.0'
        }
      })
    })

    it('should not compare latest with itself when requesting latest channel', () => {
      const config = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.7.0': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.7.0',
            channels: {
              latest: {
                version: '1.7.0',

                feedUrls: {
                  github: 'https://github.com/test/v1.7.0',

                  gitcode: 'https://gitcode.com/test/v1.7.0'
                }
              },
              rc: {
                version: '1.7.0-rc.1',

                feedUrls: {
                  github: 'https://github.com/test/v1.7.0-rc.1',

                  gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
                }
              },
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.6.0', 'latest', config)

      // Should return latest directly without comparing with itself
      expect(result?.config).toEqual({
        version: '1.7.0',

        feedUrls: {
          github: 'https://github.com/test/v1.7.0',

          gitcode: 'https://gitcode.com/test/v1.7.0'
        }
      })
    })

    it('should return rc when rc version > latest version', () => {
      const configWithNewerRc = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.7.0': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.7.0',
            channels: {
              latest: {
                version: '1.6.7',

                feedUrls: {
                  github: 'https://github.com/test/v1.6.7',

                  gitcode: 'https://gitcode.com/test/v1.6.7'
                }
              },
              rc: {
                version: '1.7.0-rc.1',

                feedUrls: {
                  github: 'https://github.com/test/v1.7.0-rc.1',

                  gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
                }
              },
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.6.0', 'rc', configWithNewerRc)

      // Should return rc because 1.7.0-rc.1 > 1.6.7
      expect(result?.config).toEqual({
        version: '1.7.0-rc.1',

        feedUrls: {
          github: 'https://github.com/test/v1.7.0-rc.1',

          gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
        }
      })
    })

    it('should return beta when beta version > latest version', () => {
      const configWithNewerBeta = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.7.0': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.7.0',
            channels: {
              latest: {
                version: '1.6.7',

                feedUrls: {
                  github: 'https://github.com/test/v1.6.7',

                  gitcode: 'https://gitcode.com/test/v1.6.7'
                }
              },
              rc: null,
              beta: {
                version: '1.7.0-beta.5',

                feedUrls: {
                  github: 'https://github.com/test/v1.7.0-beta.5',

                  gitcode: 'https://gitcode.com/test/v1.7.0-beta.5'
                }
              }
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.6.0', 'beta', configWithNewerBeta)

      // Should return beta because 1.7.0-beta.5 > 1.6.7
      expect(result?.config).toEqual({
        version: '1.7.0-beta.5',

        feedUrls: {
          github: 'https://github.com/test/v1.7.0-beta.5',

          gitcode: 'https://gitcode.com/test/v1.7.0-beta.5'
        }
      })
    })

    it('should return lower version when higher version has no compatible channel', () => {
      vi.mocked(app.getVersion).mockReturnValue('1.8.0')

      const result = (appUpdater as any)._findCompatibleChannel('1.8.0', 'latest', mockConfig)

      // 1.8.0 >= 1.7.0 but 2.0.0 has no latest channel, so return 1.6.7
      expect(result?.config).toEqual({
        version: '1.6.7',

        feedUrls: {
          github: 'https://github.com/test/v1.6.7',

          gitcode: 'https://gitcode.com/test/v1.6.7'
        }
      })
    })

    it('should return null when current version does not meet minCompatibleVersion', () => {
      vi.mocked(app.getVersion).mockReturnValue('0.9.0')

      const result = (appUpdater as any)._findCompatibleChannel('0.9.0', 'latest', mockConfig)

      // 0.9.0 < 1.0.0 (minCompatibleVersion)
      expect(result).toBeNull()
    })

    it('should return lower version rc when higher version has no rc channel', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.8.0', 'rc', mockConfig)

      // 1.8.0 >= 1.7.0 but 2.0.0 has no rc channel, so return 1.6.7 rc
      expect(result?.config).toEqual({
        version: '1.7.0-rc.1',

        feedUrls: {
          github: 'https://github.com/test/v1.7.0-rc.1',

          gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
        }
      })
    })

    it('should fallback to latest channel when requested channel is null', () => {
      const configWithoutRc = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.6.7': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.6.7',
            channels: {
              latest: {
                version: '1.6.7',

                feedUrls: {
                  github: 'https://github.com/test/v1.6.7',

                  gitcode: 'https://gitcode.com/test/v1.6.7'
                }
              },
              rc: null,
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.5.0', 'rc', configWithoutRc)

      expect(result).toEqual({
        config: configWithoutRc.versions['1.6.7'].channels.latest,
        channel: 'latest'
      })
    })

    it('should return null when no version has the requested channel or latest channel', () => {
      const configWithoutAny = {
        lastUpdated: '2025-01-05T00:00:00Z',
        versions: {
          '1.6.7': {
            minCompatibleVersion: '1.0.0',
            description: 'v1.6.7',
            channels: {
              latest: null,
              rc: null,
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.5.0', 'rc', configWithoutAny)

      expect(result).toBeNull()
    })
  })

  describe('Upgrade Path', () => {
    const fullConfig = {
      lastUpdated: '2025-01-05T00:00:00Z',
      versions: {
        '1.6.7': {
          minCompatibleVersion: '1.0.0',
          description: 'Last v1.x',
          channels: {
            latest: {
              version: '1.6.7',

              feedUrls: {
                github: 'https://github.com/test/v1.6.7',

                gitcode: 'https://gitcode.com/test/v1.6.7'
              }
            },
            rc: {
              version: '1.7.0-rc.1',

              feedUrls: {
                github: 'https://github.com/test/v1.7.0-rc.1',

                gitcode: 'https://gitcode.com/test/v1.7.0-rc.1'
              }
            },
            beta: {
              version: '1.7.0-beta.3',

              feedUrls: {
                github: 'https://github.com/test/v1.7.0-beta.3',

                gitcode: 'https://gitcode.com/test/v1.7.0-beta.3'
              }
            }
          }
        },
        '2.0.0': {
          minCompatibleVersion: '1.7.0',
          description: 'First v2.x',
          channels: {
            latest: null,
            rc: null,
            beta: null
          }
        }
      }
    }

    it('should upgrade from 1.6.3 to 1.6.7', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.6.3', 'latest', fullConfig)

      expect(result?.config).toEqual({
        version: '1.6.7',

        feedUrls: {
          github: 'https://github.com/test/v1.6.7',

          gitcode: 'https://gitcode.com/test/v1.6.7'
        }
      })
    })

    it('should block upgrade from 1.6.7 to 2.0.0 (minCompatibleVersion not met)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.6.7', 'latest', fullConfig)

      // Should return 1.6.7, not 2.0.0, because 1.6.7 < 1.7.0 (minCompatibleVersion of 2.0.0)
      expect(result?.config).toEqual({
        version: '1.6.7',

        feedUrls: {
          github: 'https://github.com/test/v1.6.7',

          gitcode: 'https://gitcode.com/test/v1.6.7'
        }
      })
    })

    it('should allow upgrade from 1.7.0 to 2.0.0', () => {
      const configWith2x = {
        ...fullConfig,
        versions: {
          ...fullConfig.versions,
          '2.0.0': {
            minCompatibleVersion: '1.7.0',
            description: 'First v2.x',
            channels: {
              latest: {
                version: '2.0.0',

                feedUrls: {
                  github: 'https://github.com/test/v2.0.0',

                  gitcode: 'https://gitcode.com/test/v2.0.0'
                }
              },
              rc: null,
              beta: null
            }
          }
        }
      }

      const result = (appUpdater as any)._findCompatibleChannel('1.7.0', 'latest', configWith2x)

      expect(result?.config).toEqual({
        version: '2.0.0',

        feedUrls: {
          github: 'https://github.com/test/v2.0.0',

          gitcode: 'https://gitcode.com/test/v2.0.0'
        }
      })
    })
  })

  describe('Complete Multi-Step Upgrade Path', () => {
    const fullUpgradeConfig = {
      lastUpdated: '2025-01-05T00:00:00Z',
      versions: {
        '1.7.5': {
          minCompatibleVersion: '1.0.0',
          description: 'Last v1.x stable',
          channels: {
            latest: {
              version: '1.7.5',

              feedUrls: {
                github: 'https://github.com/test/v1.7.5',

                gitcode: 'https://gitcode.com/test/v1.7.5'
              }
            },
            rc: null,
            beta: null
          }
        },
        '2.0.0': {
          minCompatibleVersion: '1.7.0',
          description: 'First v2.x - intermediate version',
          channels: {
            latest: {
              version: '2.0.0',

              feedUrls: {
                github: 'https://github.com/test/v2.0.0',

                gitcode: 'https://gitcode.com/test/v2.0.0'
              }
            },
            rc: null,
            beta: null
          }
        },
        '2.1.6': {
          minCompatibleVersion: '2.0.0',
          description: 'Current v2.x stable',
          channels: {
            latest: {
              version: '2.1.6',

              feedUrls: {
                github: 'https://github.com/test/latest',

                gitcode: 'https://gitcode.com/test/latest'
              }
            },
            rc: null,
            beta: null
          }
        }
      }
    }

    it('should upgrade from 1.6.3 to 1.7.5 (step 1)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.6.3', 'latest', fullUpgradeConfig)

      expect(result?.config).toEqual({
        version: '1.7.5',

        feedUrls: {
          github: 'https://github.com/test/v1.7.5',

          gitcode: 'https://gitcode.com/test/v1.7.5'
        }
      })
    })

    it('should upgrade from 1.7.5 to 2.0.0 (step 2)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.7.5', 'latest', fullUpgradeConfig)

      expect(result?.config).toEqual({
        version: '2.0.0',

        feedUrls: {
          github: 'https://github.com/test/v2.0.0',

          gitcode: 'https://gitcode.com/test/v2.0.0'
        }
      })
    })

    it('should upgrade from 2.0.0 to 2.1.6 (step 3)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('2.0.0', 'latest', fullUpgradeConfig)

      expect(result?.config).toEqual({
        version: '2.1.6',

        feedUrls: {
          github: 'https://github.com/test/latest',

          gitcode: 'https://gitcode.com/test/latest'
        }
      })
    })

    it('should complete full upgrade path: 1.6.3 -> 1.7.5 -> 2.0.0 -> 2.1.6', () => {
      // Step 1: 1.6.3 -> 1.7.5
      let currentVersion = '1.6.3'
      let result = (appUpdater as any)._findCompatibleChannel(currentVersion, 'latest', fullUpgradeConfig)
      expect(result?.config.version).toBe('1.7.5')

      // Step 2: 1.7.5 -> 2.0.0
      currentVersion = result?.config.version!
      result = (appUpdater as any)._findCompatibleChannel(currentVersion, 'latest', fullUpgradeConfig)
      expect(result?.config.version).toBe('2.0.0')

      // Step 3: 2.0.0 -> 2.1.6
      currentVersion = result?.config.version!
      result = (appUpdater as any)._findCompatibleChannel(currentVersion, 'latest', fullUpgradeConfig)
      expect(result?.config.version).toBe('2.1.6')

      // Final: 2.1.6 is the latest, no more upgrades
      currentVersion = result?.config.version!
      result = (appUpdater as any)._findCompatibleChannel(currentVersion, 'latest', fullUpgradeConfig)
      expect(result?.config.version).toBe('2.1.6')
    })

    it('should block direct upgrade from 1.6.3 to 2.0.0 (skip intermediate)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.6.3', 'latest', fullUpgradeConfig)

      // Should return 1.7.5, not 2.0.0, because 1.6.3 < 1.7.0 (minCompatibleVersion of 2.0.0)
      expect(result?.config.version).toBe('1.7.5')
      expect(result?.config.version).not.toBe('2.0.0')
    })

    it('should block direct upgrade from 1.7.5 to 2.1.6 (skip intermediate)', () => {
      const result = (appUpdater as any)._findCompatibleChannel('1.7.5', 'latest', fullUpgradeConfig)

      // Should return 2.0.0, not 2.1.6, because 1.7.5 < 2.0.0 (minCompatibleVersion of 2.1.6)
      expect(result?.config.version).toBe('2.0.0')
      expect(result?.config.version).not.toBe('2.1.6')
    })
  })

  describe('_getGitHubProxyPrefixes', () => {
    beforeEach(() => {
      getGitHubProxyPrefixesSpy.mockRestore()
    })

    it('should use remote-configured proxy prefixes when available', async () => {
      vi.mocked(net.fetch).mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          lastUpdated: '2026-08-28T00:00:00Z',
          githubProxyPrefixes: ['https://proxy-a.example.com', 'https://proxy-b.example.com/'],
          versions: {}
        })
      } as any)

      const proxyPrefixes = await (appUpdater as any)._getGitHubProxyPrefixes()

      expect(proxyPrefixes).toEqual(['https://proxy-a.example.com/', 'https://proxy-b.example.com/'])
    })

    it('should fall back to default proxy prefixes when remote config is unavailable', async () => {
      vi.mocked(net.fetch).mockRejectedValue(new Error('Network error'))

      const proxyPrefixes = await (appUpdater as any)._getGitHubProxyPrefixes()

      expect(proxyPrefixes).toEqual([
        'https://github.chenc.dev/',
        'https://github.tbap.top/',
        'https://github.dpik.top/',
        'https://gh-proxy.org/',
        'https://gh.acmsz.top/'
      ])
    })
  })

  describe('isTransientUpdateNetworkError', () => {
    it.each([
      'net::ERR_QUIC_PROTOCOL_ERROR',
      'net::ERR_HTTP2_PROTOCOL_ERROR',
      'net::ERR_CONNECTION_RESET',
      'net::ERR_CONNECTION_CLOSED',
      'net::ERR_TIMED_OUT',
      'net::ERR_NETWORK_CHANGED',
      'ECONNRESET',
      'socket hang up'
    ])('treats %s as a transient network error', (message) => {
      expect(isTransientUpdateNetworkError(new Error(message))).toBe(true)
    })

    it.each([
      'sha512 checksum mismatch, expected abc, got def',
      'Cannot download "https://example.com/x", status 404: Not Found',
      'net::ERR_ABORTED',
      'ENOSPC: no space left on device'
    ])('treats %s as non-transient', (message) => {
      expect(isTransientUpdateNetworkError(new Error(message))).toBe(false)
    })

    it('treats a CancellationError as non-transient', () => {
      expect(isTransientUpdateNetworkError(new CancellationError())).toBe(false)
    })
  })

  describe('update download retry', () => {
    const updateInfo = { version: '1.8.1' } as UpdateInfo

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('retries a transient network error on a fresh connection and succeeds', async () => {
      vi.mocked(autoUpdater.downloadUpdate)
        .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_RESET'))
        .mockResolvedValueOnce(['installer.exe'] as any)

      const pending = (appUpdater as any)._downloadUpdateWithRetry(updateInfo)
      await vi.advanceTimersByTimeAsync(5000)

      await expect(pending).resolves.toEqual(['installer.exe'])
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
    })

    it('stops after the maximum attempts and surfaces the last error', async () => {
      vi.mocked(autoUpdater.downloadUpdate).mockRejectedValue(new Error('net::ERR_QUIC_PROTOCOL_ERROR'))

      const pending = (appUpdater as any)._downloadUpdateWithRetry(updateInfo)
      const assertion = expect(pending).rejects.toThrow('net::ERR_QUIC_PROTOCOL_ERROR')
      await vi.advanceTimersByTimeAsync(10000)
      await assertion

      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(3)
    })

    it('does not retry a non-transient integrity failure', async () => {
      vi.mocked(autoUpdater.downloadUpdate).mockRejectedValue(new Error('sha512 checksum mismatch'))

      const pending = (appUpdater as any)._downloadUpdateWithRetry(updateInfo)
      await expect(pending).rejects.toThrow('sha512 checksum mismatch')

      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('retries a transient download silently and never reports it', async () => {
      const onError = vi.mocked(autoUpdater.on).mock.calls.find(([name]) => name === 'error')![1] as Function
      vi.mocked(autoUpdater.downloadUpdate).mockImplementation(async () => {
        const error = new Error('net::ERR_HTTP2_PROTOCOL_ERROR')
        onError(error)
        throw error
      })

      const pending = (appUpdater as any)._downloadAvailableUpdate(updateInfo, true)
      await vi.advanceTimersByTimeAsync(10000)
      await pending

      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(3)
      expect(crashReportService.reportDiagnosticError).not.toHaveBeenCalled()
    })
  })
})
