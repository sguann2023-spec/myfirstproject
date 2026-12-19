// just import the themeService to ensure the theme is initialized
import './ThemeService'

import { is } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { isLinux, isMac, isWin } from '@main/constant'
import { getFilesDir } from '@main/utils/file'
import { IpcChannel } from '@shared/IpcChannel'
import { app, BrowserWindow, dialog, nativeImage, nativeTheme, screen, shell } from 'electron'
import windowStateKeeper from 'electron-window-state'
import fs from 'node:fs'
import path, { join } from 'path'
import { pathToFileURL } from 'node:url'

import { configManager } from './ConfigManager'
import { contextMenu } from './ContextMenu'
import { crashReportService } from './CrashReportService'
import { isSafeExternalUrl } from './security'
import { initSessionUserAgent } from './WebviewService'
import { installSessionResponseHeaders } from './network/sessionResponseHeaders'

const DEFAULT_MINIWINDOW_WIDTH = 550
const DEFAULT_MINIWINDOW_HEIGHT = 400
const LEGACY_LOGIN_WIDTH = 320
const LEGACY_LOGIN_HEIGHT = 450

// const logger = loggerService.withContext('WindowService')
const logger = loggerService.withContext('WindowService')

// Create nativeImage for Linux window icon (required for Wayland)
const resolveAppIconPath = () => {
  const candidates = [
    path.resolve(__dirname, '../../../public/logo.png'),
    path.resolve(app.getAppPath(), 'public/logo.png'),
    path.resolve(process.cwd(), 'public/logo.png')
  ]
  return candidates.find((item) => fs.existsSync(item)) || candidates[candidates.length - 1]
}
const iconPath = resolveAppIconPath()
const linuxIcon = isLinux ? nativeImage.createFromPath(iconPath) : undefined

export class WindowService {
  private static instance: WindowService | null = null
  private mainWindow: BrowserWindow | null = null
  private miniWindow: BrowserWindow | null = null
  private isPinnedMiniWindow: boolean = false
  //hacky-fix: store the focused status of mainWindow before miniWindow shows
  //to restore the focus status when miniWindow hides
  private wasMainWindowFocused: boolean = false
  private lastRendererProcessCrashTime: number = 0
  private rendererRecoveryPending = false

  public static getInstance(): WindowService {
    if (!WindowService.instance) {
      WindowService.instance = new WindowService()
    }
    return WindowService.instance
  }

  public createMainWindow(): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.show()
      this.mainWindow.focus()
      return this.mainWindow
    }

    const initialWidth = LEGACY_LOGIN_WIDTH
    const initialHeight = LEGACY_LOGIN_HEIGHT
    const mainWindowState = windowStateKeeper({
      defaultWidth: initialWidth,
      defaultHeight: initialHeight,
      fullScreen: false,
      maximize: false
    })
    const appVersion = app.getVersion()
    const versionCode = appVersion

    this.mainWindow = new BrowserWindow({
      width: initialWidth,
      height: initialHeight,
      center: true,
      minWidth: initialWidth,
      minHeight: initialHeight,
      show: false,
      autoHideMenuBar: true,
      frame: false,
      transparent: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: isWin ? false : true,
      trafficLightPosition: { x: 12, y: 10 },
      minimizable: true,
      maximizable: true,
      resizable: true,
      darkTheme: nativeTheme.shouldUseDarkColors,
      ...(isLinux ? { icon: linuxIcon } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        nodeIntegration: true,
        contextIsolation: false,
        sandbox: false,
        webSecurity: false,
        webviewTag: true,
        allowRunningInsecureContent: true,
        additionalArguments: [`--app-version=${appVersion}`, `--version-code=${versionCode}`],
        zoomFactor: configManager.getZoomFactor(),
        backgroundThrottling: false
      }
    })

    this.setupMainWindow(this.mainWindow, mainWindowState)

    //preload miniWindow to resolve series of issues about miniWindow in Mac
    const enableQuickAssistant = configManager.getEnableQuickAssistant()
    if (enableQuickAssistant && !this.miniWindow) {
      this.miniWindow = this.createMiniWindow(true)
    }

    //init the MinApp webviews' useragent
    initSessionUserAgent()

    return this.mainWindow
  }

  private setupMainWindow(mainWindow: BrowserWindow, mainWindowState: any) {
    mainWindowState.manage(mainWindow)

    // Keep legacy login behavior: startup always opens as a small non-maximized window.
    this.setupMaximize(mainWindow, false)
    this.setupContextMenu(mainWindow)
    this.setupSpellCheck(mainWindow)
    this.setupWindowEvents(mainWindow)
    this.setupWebContentsHandlers(mainWindow)
    this.setupWindowLifecycleEvents(mainWindow)
    this.setupMainWindowMonitor(mainWindow)
    this.startProcessMemoryMonitoring(mainWindow)
    this.loadMainWindowContent(mainWindow)
  }

  private setupSpellCheck(mainWindow: BrowserWindow) {
    const enableSpellCheck = configManager.get('enableSpellCheck', false)
    if (enableSpellCheck) {
      try {
        const spellCheckLanguages = configManager.get('spellCheckLanguages', []) as string[]
        spellCheckLanguages.length > 0 && mainWindow.webContents.session.setSpellCheckerLanguages(spellCheckLanguages)
      } catch (error) {
        logger.error('Failed to set spell check languages:', error as Error)
      }
    }
  }

  private startProcessMemoryMonitoring(mainWindow: BrowserWindow) {
    if (!app.isPackaged) return

    const sampleProcessMemory = () => {
      if (mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
      try {
        const rendererPid = mainWindow.webContents.getOSProcessId()
        const processes = app.getAppMetrics()
          .filter((metric) =>
            metric.pid === process.pid || metric.pid === rendererPid ||
            metric.type === 'GPU' || metric.type === 'Utility'
          )
          .map((metric) => ({
            pid: metric.pid,
            type: metric.type,
            name: metric.name,
            serviceName: metric.serviceName,
            memory: {
              workingSetSize: metric.memory.workingSetSize,
              peakWorkingSetSize: metric.memory.peakWorkingSetSize,
              privateBytes: metric.memory.privateBytes
            }
          }))
        crashReportService.recordProcessMemorySample(processes)
      } catch (error) {
        logger.warn('Failed to sample Electron process memory', error as Error)
      }
    }

    sampleProcessMemory()
    const timer = setInterval(sampleProcessMemory, 30_000)
    timer.unref()
    mainWindow.once('closed', () => clearInterval(timer))
  }

  private setupMainWindowMonitor(mainWindow: BrowserWindow) {
    mainWindow.webContents.on('render-process-gone', (_, details) => {
      let rendererPid = 0
      let processMetrics: Array<Record<string, unknown>> = []
      try {
        rendererPid = mainWindow.webContents.getOSProcessId()
        processMetrics = app.getAppMetrics()
          .filter((metric) => metric.pid === rendererPid || metric.type === 'GPU' || metric.type === 'Utility')
          .map((metric) => ({
            pid: metric.pid,
            type: metric.type,
            name: metric.name,
            serviceName: metric.serviceName,
            memory: metric.memory
          }))
      } catch (error) {
        logger.warn('Failed to collect renderer crash context', error as Error)
      }
      const crashContext = {
        ...details,
        rendererPid,
        url: mainWindow.webContents.getURL(),
        isVisible: mainWindow.isVisible(),
        isFocused: mainWindow.isFocused(),
        isLoading: mainWindow.webContents.isLoading(),
        windowBounds: mainWindow.getBounds(),
        processMetrics,
        appUptimeSeconds: Math.round(process.uptime())
      }
      logger.error(`Renderer process gone with context: ${JSON.stringify(crashContext)}`)
      crashReportService.record('render-process-gone', crashContext, details.reason === 'crashed' || details.reason === 'oom')
      if (app.isQuitting || mainWindow.isDestroyed() || details.reason === 'clean-exit') {
        crashReportService.record('renderer-recovery-action', {
          action: 'skip',
          reason: app.isQuitting ? 'app-quitting' : 'window-destroyed',
          windowId: mainWindow.id,
          rendererReason: details.reason,
          rendererExitCode: details.exitCode
        })
        return
      }

      // Chromium can report several failures while the previous renderer tears down.
      if (this.rendererRecoveryPending) return

      const currentTime = Date.now()
      const lastCrashTime = this.lastRendererProcessCrashTime
      this.lastRendererProcessCrashTime = currentTime
      this.rendererRecoveryPending = true
      if (!lastCrashTime || currentTime - lastCrashTime > 60 * 1000) {
        crashReportService.record('renderer-recovery-action', {
          action: 'reload',
          windowId: mainWindow.id,
          elapsedSincePreviousCrashMs: lastCrashTime ? currentTime - lastCrashTime : null
        })
        // Wait until Chromium has finished tearing down the failed renderer before
        // asking it to create a replacement. Reloading from inside
        // `render-process-gone` can race renderer teardown on Windows.
        setTimeout(() => {
          this.rendererRecoveryPending = false
          if (app.isQuitting || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
          try {
            mainWindow.webContents.reload()
          } catch (error) {
            logger.error('Renderer reload failed', error as Error)
            void this.showRendererRecovery(mainWindow)
          }
        }, 100)
      } else {
        crashReportService.record('renderer-recovery-action', {
          action: 'prompt',
          windowId: mainWindow.id,
          elapsedSincePreviousCrashMs: currentTime - lastCrashTime
        }, true)
        void this.showRendererRecovery(mainWindow)
      }
    })
  }

  private async showRendererRecovery(mainWindow: BrowserWindow) {
    this.rendererRecoveryPending = true
    try {
      if (app.isQuitting || mainWindow.isDestroyed()) return
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: '客户端恢复',
        message: '页面连续发生异常，请选择恢复方式。',
        detail: '重试将重新加载页面。若仍然异常，可关闭硬件加速并重启客户端。已经提交的生成任务不会在此处重复提交。',
        buttons: ['重新加载', '关闭硬件加速并重启', '退出客户端'],
        defaultId: 0,
        cancelId: 2,
        noLink: true
      })
      if (app.isQuitting || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
      crashReportService.record('renderer-recovery-action', { action: ['retry', 'restart-without-gpu', 'quit'][response] })
      if (response === 0) {
        this.lastRendererProcessCrashTime = 0
        mainWindow.webContents.reload()
      } else if (response === 1) {
        configManager.setDisableHardwareAcceleration(true)
        app.relaunch()
        app.quit()
      } else {
        app.quit()
      }
    } catch (error) {
      logger.error('Failed to show renderer recovery', error as Error)
    } finally {
      this.rendererRecoveryPending = false
    }
  }

  private setupMaximize(mainWindow: BrowserWindow, isMaximized: boolean) {
    if (isMaximized) {
      // 如果是从托盘启动，则需要延迟最大化，否则显示的就不是重启前的最大化窗口了
      configManager.getLaunchToTray()
        ? mainWindow.once('show', () => {
            mainWindow.maximize()
          })
        : mainWindow.maximize()
    }
  }

  private setupContextMenu(mainWindow: BrowserWindow) {
    contextMenu.contextMenu(mainWindow.webContents)
    // setup context menu for all webviews like miniapp
    app.on('web-contents-created', (_, webContents) => {
      contextMenu.contextMenu(webContents)
    })

    mainWindow.webContents.on('will-attach-webview', (_, webPreferences, params) => {
      const src = String(params?.src || '')
      // 剪辑工程预览是自家页面：要播 file:// 素材、要无手势自动播、录屏时不能被后台节流。
      if (src.includes('view=vectcut-project-preview')) {
        const previewPreloadPath = join(__dirname, '../preload/projectPreviewEnv.js')
        webPreferences.preload = previewPreloadPath
        ;(webPreferences as typeof webPreferences & { preloadURL?: string }).preloadURL =
          pathToFileURL(previewPreloadPath).toString()
        webPreferences.webSecurity = false
        webPreferences.autoplayPolicy = 'no-user-gesture-required'
        webPreferences.backgroundThrottling = false
        return
      }
      // Use a dedicated preload for guest webviews instead of exposing the full app bridge.
      const guestPreloadPath = join(__dirname, '../preload/webviewEnv.js')
      webPreferences.preload = guestPreloadPath
      ;(webPreferences as typeof webPreferences & { preloadURL?: string }).preloadURL =
        pathToFileURL(guestPreloadPath).toString()
      webPreferences.additionalArguments = [
        ...(webPreferences.additionalArguments || []),
        `--vectcut-webview-src=${encodeURIComponent(src)}`
      ]
    })
  }

  private setupWindowEvents(mainWindow: BrowserWindow) {
    mainWindow.once('ready-to-show', () => {
      mainWindow.webContents.setZoomFactor(configManager.getZoomFactor())

      // show window only when laucn to tray not set
      // const isLaunchToTray = configManager.getLaunchToTray()
      // if (!isLaunchToTray) {
      //   //[mac]hacky-fix: miniWindow set visibleOnFullScreen:true will cause dock icon disappeared
      //   void app.dock?.show()
      //   mainWindow.show()
      // }

      //[mac]hacky-fix: miniWindow set visibleOnFullScreen:true will cause dock icon disappeared
      void app.dock?.show()
      mainWindow.show()
    })

    // 处理全屏相关事件
    mainWindow.on('enter-full-screen', () => {
      mainWindow.webContents.send(IpcChannel.FullscreenStatusChanged, true)
    })

    mainWindow.on('leave-full-screen', () => {
      mainWindow.webContents.send(IpcChannel.FullscreenStatusChanged, false)
    })

    // set the zoom factor again when the window is going to resize
    //
    // this is a workaround for the known bug that
    // the zoom factor is reset to cached value when window is resized after routing to other page
    // see: https://github.com/electron/electron/issues/10572
    //
    // and resize ipc
    //
    mainWindow.on('will-resize', () => {
      mainWindow.webContents.setZoomFactor(configManager.getZoomFactor())
      mainWindow.webContents.send(IpcChannel.Windows_Resize, mainWindow.getSize())
    })

    // set the zoom factor again when the window is going to restore
    // minimize and restore will cause zoom reset
    mainWindow.on('restore', () => {
      mainWindow.webContents.setZoomFactor(configManager.getZoomFactor())
    })

    // ARCH: as `will-resize` is only for Win & Mac,
    // linux has the same problem, use `resize` listener instead
    // but `resize` will fliker the ui
    if (isLinux) {
      mainWindow.on('resize', () => {
        mainWindow.webContents.setZoomFactor(configManager.getZoomFactor())
        mainWindow.webContents.send(IpcChannel.Windows_Resize, mainWindow.getSize())
      })
    }

    mainWindow.on('unmaximize', () => {
      mainWindow.webContents.send(IpcChannel.Windows_Resize, mainWindow.getSize())
    })

    mainWindow.on('maximize', () => {
      mainWindow.webContents.send(IpcChannel.Windows_Resize, mainWindow.getSize())
    })

    // 添加Escape键退出全屏的支持
    // mainWindow.webContents.on('before-input-event', (event, input) => {
    //   // 当按下Escape键且窗口处于全屏状态时退出全屏
    //   if (input.key === 'Escape' && !input.alt && !input.control && !input.meta && !input.shift) {
    //     if (mainWindow.isFullScreen()) {
    //       // 获取 shortcuts 配置
    //       const shortcuts = configManager.getShortcuts()
    //       const exitFullscreenShortcut = shortcuts.find((s) => s.key === 'exit_fullscreen')
    //       if (exitFullscreenShortcut == undefined) {
    //         mainWindow.setFullScreen(false)
    //         return
    //       }
    //       if (exitFullscreenShortcut?.enabled) {
    //         event.preventDefault()
    //         mainWindow.setFullScreen(false)
    //         return
    //       }
    //     }
    //   }
    //   return
    // })
  }

  private setupWebContentsHandlers(mainWindow: BrowserWindow) {
    // Fix for Electron bug where zoom resets during in-page navigation (route changes)
    // This complements the resize-based workaround by catching navigation events
    mainWindow.webContents.on('did-navigate-in-page', () => {
      mainWindow.webContents.setZoomFactor(configManager.getZoomFactor())
    })

    mainWindow.webContents.on('will-navigate', (event, url) => {
      if (url.includes('localhost:517')) {
        return
      }

      event.preventDefault()
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url)
      } else {
        logger.warn(`Blocked navigation to untrusted URL scheme: ${url}`)
      }
    })

    mainWindow.webContents.setWindowOpenHandler((details) => {
      const { url } = details

      const oauthProviderUrls = [
        'https://account.siliconflow.cn/oauth',
        'https://cloud.siliconflow.cn/bills',
        'https://cloud.siliconflow.cn/expensebill',
        'https://console.aihubmix.com/token',
        'https://console.aihubmix.com/topup',
        'https://console.aihubmix.com/statistics',
        'https://dash.302.ai/sso/login',
        'https://dash.302.ai/charge',
        'https://maas.aiionly.com/login'
      ]

      if (oauthProviderUrls.some((link) => url.startsWith(link))) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: {
              partition: 'persist:webview'
            }
          }
        }
      }

      if (url.includes('http://file/')) {
        const fileName = url.replace('http://file/', '')
        if (!fileName) {
          logger.warn('Blocked empty file name in http://file/ URL')
          return { action: 'deny' }
        }
        const storageDir = getFilesDir()
        const filePath = path.resolve(storageDir, fileName)
        // Prevent path traversal: ensure resolved path is within storageDir
        if (!filePath.startsWith(path.resolve(storageDir) + path.sep)) {
          logger.warn(`Blocked path traversal attempt: ${fileName}`)
        } else {
          shell.openPath(filePath).catch((err) => logger.error('Failed to open file:', err))
        }
      } else if (isSafeExternalUrl(details.url)) {
        void shell.openExternal(details.url)
      } else {
        logger.warn(`Blocked shell.openExternal for untrusted URL scheme: ${details.url}`)
      }

      return { action: 'deny' }
    })

    this.setupWebRequestHeaders(mainWindow)
  }

  private setupWebRequestHeaders(mainWindow: BrowserWindow) {
    installSessionResponseHeaders(mainWindow.webContents.session, { allowEmbedding: true })
  }

  private loadMainWindowContent(mainWindow: BrowserWindow) {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
      // mainWindow.webContents.openDevTools()
    } else {
      void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  public getMainWindow(): BrowserWindow | null {
    return this.mainWindow
  }

  public attachMainWindow(mainWindow: BrowserWindow | null): void {
    if (!mainWindow || mainWindow.isDestroyed()) {
      this.mainWindow = null
      return
    }
    this.mainWindow = mainWindow
  }

  private setupWindowLifecycleEvents(mainWindow: BrowserWindow) {
    // Windows sends this before logging off, shutting down, or restarting. Chromium
    // child processes may then be killed by the OS; do not try to resurrect them.
    mainWindow.on('query-session-end', () => {
      app.isQuitting = true
      crashReportService.record('windows-session-ending', { phase: 'query-session-end' })
    })
    mainWindow.on('session-end', () => {
      app.isQuitting = true
      crashReportService.record('windows-session-ending', { phase: 'session-end' })
    })

    mainWindow.on('close', (_event) => {
      crashReportService.record('main-window-close', { windowId: mainWindow.id, isQuitting: Boolean(app.isQuitting) })
      // save data before when close window
      try {
        mainWindow.webContents.send(IpcChannel.App_SaveData)
      } catch (error) {
        logger.error('Failed to save data:', error as Error)
      }

      // 如果已经进入退出流程，避免重复触发 app.quit()
      if (app.isQuitting) {
        return
      }

      // 关闭窗口直接退出进程，不进入托盘
      app.isQuitting = true
      return app.quit()

      // 托盘及关闭行为设置
      // const isShowTray = configManager.getTray()
      // const isTrayOnClose = configManager.getTrayOnClose()

      // 没有开启托盘，或者开启了托盘，但设置了直接关闭，应执行直接退出
      // if (!isShowTray || (isShowTray && !isTrayOnClose)) {
      //   // 如果是Windows或Linux，直接退出
      //   // mac按照系统默认行为，不退出
      //   if (isWin || isLinux) {
      //     return app.quit()
      //   }
      // }

      /**
       * 上述逻辑以下:
       * win/linux: 是"开启托盘+设置关闭时最小化到托盘"的情况
       * mac: 任何情况都会到这里，因此需要单独处理mac
       */

      // if (!mainWindow.isFullScreen()) {
      //   event.preventDefault()
      // }

      // mainWindow.hide()

      //for mac users, should hide dock icon if close to tray
      // if (isMac && isTrayOnClose) {
      //   app.dock?.hide()

      //   mainWindow.once('show', () => {
      //     //restore the window can hide by cmd+h when the window is shown again
      //     // https://github.com/electron/electron/pull/47970
      //     void app.dock?.show()
      //   })
      // }
    })

    mainWindow.on('closed', () => {
      this.mainWindow = null
    })

    mainWindow.on('show', () => {
      if (this.miniWindow && !this.miniWindow.isDestroyed()) {
        this.miniWindow.hide()
      }
    })
  }

  public showMainWindow() {
    if (this.miniWindow && !this.miniWindow.isDestroyed()) {
      this.miniWindow.hide()
    }

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
        return
      }

      /**
       * [Linux] Special handling for window activation
       * When the window is visible but covered by other windows, simply calling show() and focus()
       * is not enough to bring it to the front. We need to hide it first, then show it again.
       * This mimics the "close to tray and reopen" behavior which works correctly.
       */
      if (isLinux && this.mainWindow.isVisible() && !this.mainWindow.isFocused()) {
        this.mainWindow.hide()
        setImmediate(() => {
          if (this.mainWindow && !this.mainWindow.isDestroyed()) {
            this.mainWindow.show()
            this.mainWindow.focus()
          }
        })
        return
      }

      /**
       * About setVisibleOnAllWorkspaces
       *
       * [macOS] Known Issue
       *  setVisibleOnAllWorkspaces true/false will NOT bring window to current desktop in Mac (works fine with Windows)
       *  AppleScript may be a solution, but it's not worth
       *
       * [Linux] Known Issue
       *  setVisibleOnAllWorkspaces 在 Linux 环境下（特别是 KDE Wayland）会导致窗口进入"假弹出"状态
       *  因此在 Linux 环境下不执行这两行代码
       */
      if (!isLinux) {
        this.mainWindow.setVisibleOnAllWorkspaces(true)
      }

      /**
       * [macOS] After being closed in fullscreen, the fullscreen behavior will become strange when window shows again
       * So we need to set it to FALSE explicitly.
       * althougle other platforms don't have the issue, but it's a good practice to do so
       *
       *  Check if window is visible to prevent interrupting fullscreen state when clicking dock icon
       */
      if (this.mainWindow.isFullScreen() && !this.mainWindow.isVisible()) {
        this.mainWindow.setFullScreen(false)
      }

      this.mainWindow.show()
      this.mainWindow.focus()
      if (!isLinux) {
        this.mainWindow.setVisibleOnAllWorkspaces(false)
      }
    } else {
      this.mainWindow = this.createMainWindow()
    }
  }

  public toggleMainWindow() {
    // should not toggle main window when in full screen
    // but if the main window is close to tray when it's in full screen, we can show it again
    // (it's a bug in macos, because we can close the window when it's in full screen, and the state will be remained)
    if (this.mainWindow?.isFullScreen() && this.mainWindow?.isVisible()) {
      return
    }

    if (this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isVisible()) {
      if (this.mainWindow.isFocused()) {
        // if tray is enabled, hide the main window, else do nothing
        if (configManager.getTray()) {
          this.mainWindow.hide()
          app.dock?.hide()
        }
      } else {
        this.mainWindow.focus()
      }
      return
    }

    this.showMainWindow()
  }

  public createMiniWindow(isPreload: boolean = false): BrowserWindow {
    if (this.miniWindow && !this.miniWindow.isDestroyed()) {
      return this.miniWindow
    }

    const miniWindowState = windowStateKeeper({
      defaultWidth: DEFAULT_MINIWINDOW_WIDTH,
      defaultHeight: DEFAULT_MINIWINDOW_HEIGHT,
      file: 'miniWindow-state.json'
    })

    this.miniWindow = new BrowserWindow({
      x: miniWindowState.x,
      y: miniWindowState.y,
      width: miniWindowState.width,
      height: miniWindowState.height,
      minWidth: 350,
      minHeight: 380,
      maxWidth: 1024,
      maxHeight: 768,
      show: false,
      autoHideMenuBar: true,
      transparent: isMac,
      vibrancy: 'under-window',
      visualEffectState: 'followWindow',
      frame: false,
      alwaysOnTop: true,
      useContentSize: true,
      ...(isMac ? { type: 'panel' } : {}),
      skipTaskbar: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        webSecurity: false,
        webviewTag: true
      }
    })

    this.setupWebContentsHandlers(this.miniWindow)

    miniWindowState.manage(this.miniWindow)

    //miniWindow should show in current desktop
    this.miniWindow?.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true
    })
    //make miniWindow always on top of fullscreen apps with level set
    //[mac] level higher than 'floating' will cover the pinyin input method
    this.miniWindow.setAlwaysOnTop(true, 'floating')

    this.miniWindow.on('ready-to-show', () => {
      if (isPreload) {
        return
      }

      this.wasMainWindowFocused = this.mainWindow?.isFocused() || false
      this.miniWindow?.center()
      this.miniWindow?.show()
    })

    this.miniWindow.on('blur', () => {
      if (!this.isPinnedMiniWindow) {
        this.hideMiniWindow()
      }
    })

    this.miniWindow.on('closed', () => {
      this.miniWindow = null
    })

    this.miniWindow.on('hide', () => {
      this.miniWindow?.webContents.send(IpcChannel.HideMiniWindow)
    })

    this.miniWindow.on('show', () => {
      this.miniWindow?.webContents.send(IpcChannel.ShowMiniWindow)
    })

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      void this.miniWindow.loadURL(process.env['ELECTRON_RENDERER_URL'] + '/miniWindow.html')
    } else {
      void this.miniWindow.loadFile(join(__dirname, '../renderer/miniWindow.html'))
    }

    return this.miniWindow
  }

  public showMiniWindow() {
    const enableQuickAssistant = configManager.getEnableQuickAssistant()

    if (!enableQuickAssistant) {
      return
    }

    if (this.miniWindow && !this.miniWindow.isDestroyed()) {
      this.wasMainWindowFocused = this.mainWindow?.isFocused() || false

      // [Windows] hacky fix
      // the window is minimized only when in Windows platform
      // because it's a workaround for Windows, see `hideMiniWindow()`
      if (this.miniWindow?.isMinimized()) {
        // don't let the window being seen before we finish adjusting the position across screens
        this.miniWindow?.setOpacity(0)
        // DO NOT use `restore()` here, Electron has the bug with screens of different scale factor
        // We have to use `show()` here, then set the position and bounds
        this.miniWindow?.show()
      }

      const miniWindowBounds = this.miniWindow.getBounds()

      // Check if miniWindow is on the same screen as mouse cursor
      const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const miniWindowDisplay = screen.getDisplayNearestPoint(miniWindowBounds)

      // Show the miniWindow on the cursor's screen center
      // If miniWindow is not on the same screen as cursor, move it to cursor's screen center
      if (cursorDisplay.id !== miniWindowDisplay.id) {
        const workArea = cursorDisplay.bounds

        // use current window size to avoid the bug of Electron with screens of different scale factor
        const currentBounds = this.miniWindow.getBounds()
        const miniWindowWidth = currentBounds.width
        const miniWindowHeight = currentBounds.height

        // move to the center of the cursor's screen
        const miniWindowX = Math.round(workArea.x + (workArea.width - miniWindowWidth) / 2)
        const miniWindowY = Math.round(workArea.y + (workArea.height - miniWindowHeight) / 2)

        this.miniWindow.setPosition(miniWindowX, miniWindowY, false)
        this.miniWindow.setBounds({
          x: miniWindowX,
          y: miniWindowY,
          width: miniWindowWidth,
          height: miniWindowHeight
        })
      }

      this.miniWindow?.setOpacity(1)
      this.miniWindow?.show()

      return
    }

    if (!this.miniWindow || this.miniWindow.isDestroyed()) {
      this.miniWindow = this.createMiniWindow()
    }

    this.miniWindow.show()
  }

  public hideMiniWindow() {
    if (!this.miniWindow || this.miniWindow.isDestroyed()) {
      return
    }

    //[macOs/Windows] hacky fix
    // previous window(not self-app) should be focused again after miniWindow hide
    // this workaround is to make previous window focused again after miniWindow hide
    if (isWin) {
      this.miniWindow.setOpacity(0) // don't show the minimizing animation
      this.miniWindow.minimize()
      return
    } else if (isMac) {
      this.miniWindow.hide()
      const majorVersion = parseInt(process.getSystemVersion().split('.')[0], 10)
      if (majorVersion >= 26) {
        // on macOS 26+, the popup of the mimiWindow would not change the focus to previous application.
        return
      }
      if (!this.wasMainWindowFocused) {
        app.hide()
      }
      return
    }

    this.miniWindow.hide()
  }

  public closeMiniWindow() {
    this.miniWindow?.close()
  }

  public toggleMiniWindow() {
    if (this.miniWindow && !this.miniWindow.isDestroyed() && this.miniWindow.isVisible()) {
      this.hideMiniWindow()
      return
    }

    this.showMiniWindow()
  }

  public setPinMiniWindow(isPinned) {
    this.isPinnedMiniWindow = isPinned
  }

  /**
   * 引用文本到主窗口
   * @param text 原始文本（未格式化）
   */
  public quoteToMainWindow(text: string): void {
    try {
      this.showMainWindow()

      const mainWindow = this.getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) {
        setTimeout(() => {
          mainWindow.webContents.send(IpcChannel.App_QuoteToMain, text)
        }, 100)
      }
    } catch (error) {
      logger.error('Failed to quote to main window:', error as Error)
    }
  }

  public sendTextToMainWindow(text: string): void {
    try {
      const normalizedText = String(text || '').trim()
      logger.info('Received request to send text to main window', {
        textLength: normalizedText.length,
        hasMainWindow: Boolean(this.mainWindow && !this.mainWindow.isDestroyed())
      })
      this.showMainWindow()

      const mainWindow = this.getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) {
        setTimeout(() => {
          logger.info('Dispatching text to main window renderer', {
            textLength: normalizedText.length,
            webContentsId: mainWindow.webContents.id
          })
          mainWindow.webContents.send(IpcChannel.App_SendTextToMain, text)
        }, 100)
      } else {
        logger.warn('Unable to dispatch text because main window is unavailable', {
          textLength: normalizedText.length
        })
      }
    } catch (error) {
      logger.error('Failed to send text to main window:', error as Error)
    }
  }
}

export const windowService = WindowService.getInstance()
