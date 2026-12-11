import { loggerService } from '@logger'
import { isMac, isWin } from '@main/constant'
import { findBundledPython } from '@main/utils/process'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'
import { Worker } from 'node:worker_threads'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'

import { configManager } from './ConfigManager'
import { allowCustomChatModelsWindow } from './CustomChatModelsService'
import { registerSessionStreamIpc } from './agents/services/channels/sessionStreamIpc'
import { initializeLocalAggregateMcpService } from './LocalAggregateMcpService'
import { mainHttpClient } from './network/MainHttpClient'
import { isDeterministicHeaderError } from './network/responseHeaders'
import { windowService } from './WindowService'
import { registerTemplateIpc } from '../template/registerTemplateIpc'
import { registerLegacyWeChatSettingsIpc } from './LegacyWeChatSettingsIpc'
import { isTemplatePresetId } from '../../shared/templatePresets'

const logger = loggerService.withContext('LegacyMainCompatIpc')

let registered = false
let authWindow: BrowserWindow | null = null
let settingsWindow: BrowserWindow | null = null
const templateEditWindows = new Set<BrowserWindow>()
const pendingArtistUrlRequests = new Map<string, Worker>()
const activeDownloadWorkers = new Map<number, {
  worker: Worker
  sender: any
  draftId: string
  stopReason: string | null
  lastFileList: any[]
}>()

function safeHandle(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  try {
    ipcMain.handle(channel, handler)
  } catch (error) {
    logger.warn(`Skip duplicate ipcMain.handle registration: ${channel}`, error as Error)
  }
}

function safeOn(channel: string, listener: Parameters<typeof ipcMain.on>[1]) {
  try {
    ipcMain.on(channel, listener)
  } catch (error) {
    logger.warn(`Skip duplicate ipcMain.on registration: ${channel}`, error as Error)
  }
}

function getMainWindow() {
  const mainWindow = windowService.getMainWindow()
  if (!mainWindow || mainWindow.isDestroyed()) return null
  return mainWindow
}

function execFileAsync(file: string, args: string[], options: { windowsHide?: boolean; timeout?: number } = {}) {
  return new Promise<void>((resolve, reject) => {
    execFile(file, args, options, (error) => {
      if (error) {
        reject(error)
        return
      }
      resolve()
    })
  })
}

type EditingAppMode = 'jianying' | 'capcut'

const MAC_APP_CANDIDATES: Record<EditingAppMode, string[]> = {
  jianying: [
    '/Applications/JianyingPro.app',
    '/Applications/剪映专业版.app',
    '/Applications/VideoFusion-macOS.app',
    path.join(process.env.HOME || '', 'Applications', 'JianyingPro.app'),
    path.join(process.env.HOME || '', 'Applications', '剪映专业版.app'),
    path.join(process.env.HOME || '', 'Applications', 'VideoFusion-macOS.app'),
    '/Applications/JianyingPro.app/Contents/MacOS/JianyingPro',
    '/Applications/VideoFusion-macOS.app/Contents/MacOS/VideoFusion-macOS'
  ],
  capcut: [
    '/Applications/CapCut.app',
    path.join(process.env.HOME || '', 'Applications', 'CapCut.app'),
    '/Applications/CapCut.app/Contents/MacOS/CapCut'
  ]
}

const WINDOWS_EXE_CANDIDATES: Record<EditingAppMode, string[]> = {
  jianying: [
    'C:\\Program Files\\JianyingPro\\JianyingPro.exe',
    'C:\\Program Files (x86)\\JianyingPro\\JianyingPro.exe',
    'D:\\JianyingPro\\JianyingPro.exe',
    'D:\\JianyingPro_high\\JianyingPro.exe'
  ],
  capcut: [
    'C:\\Program Files\\CapCut\\CapCut.exe',
    'C:\\Program Files (x86)\\CapCut\\CapCut.exe',
    'D:\\CapCut\\CapCut.exe'
  ]
}

const WINDOWS_EXE_NAMES: Record<EditingAppMode, string[]> = {
  jianying: ['JianyingPro.exe'],
  capcut: ['CapCut.exe']
}

function getEditingAppMode(isCapcut?: boolean): EditingAppMode {
  const resolvedIsCapcut = typeof isCapcut === 'boolean'
    ? isCapcut
    : Boolean(configManager.get('isCapcut', false))
  return resolvedIsCapcut ? 'capcut' : 'jianying'
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.filter(Boolean))]
}

function expandCandidatePath(candidate: string) {
  const trimmed = String(candidate || '').trim().replace(/^"(.*)"$/, '$1')
  if (!trimmed) return ''
  if (trimmed === '~') return path.join(process.env.HOME || '', '')
  if (trimmed.startsWith('~/')) {
    return path.join(process.env.HOME || '', trimmed.slice(2))
  }
  return path.resolve(trimmed)
}

function normalizeExistingMacCandidate(candidate: string) {
  const resolved = expandCandidatePath(candidate)
  if (!resolved) return ''
  if (resolved.endsWith('.app') && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    return resolved
  }
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    return resolved
  }
  return ''
}

function getWindowsExeNames(appMode: EditingAppMode) {
  return WINDOWS_EXE_NAMES[appMode]
}

function normalizeExistingWindowsExecutable(candidate: string, appMode: EditingAppMode) {
  const resolved = expandCandidatePath(candidate)
  if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return ''
  }
  const allowed = new Set(getWindowsExeNames(appMode).map((name) => name.toLowerCase()))
  return allowed.has(path.basename(resolved).toLowerCase()) ? resolved : ''
}

function getEnvExecutableCandidates() {
  return [
    process.env.JY_CLIENT_JIANYING_EXE || '',
    process.env.CLOUD_RENDER_JIANYING_EXE || '',
    process.env.JIANYING_EXE || '',
    process.env.JIANYING_PATH || '',
    process.env.CAPCUT_EXE || '',
    process.env.CAPCUT_PATH || ''
  ]
}

function getMacExecutableCandidates(appMode: EditingAppMode) {
  return uniqueStrings([...getEnvExecutableCandidates(), ...MAC_APP_CANDIDATES[appMode]])
}

function findWindowsExecutablesUnder(rootDir: string, appMode: EditingAppMode, maxDepth = 3) {
  const resolvedRoot = expandCandidatePath(rootDir)
  if (!resolvedRoot || !fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return [] as string[]
  }

  const targetNames = new Set(getWindowsExeNames(appMode))
  const matches: { filePath: string; mtimeMs: number }[] = []
  const walk = (currentDir: string, depth: number) => {
    if (depth > maxDepth) return
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isFile() && targetNames.has(entry.name)) {
        try {
          matches.push({ filePath: fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs })
        } catch {}
        continue
      }
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1)
      }
    }
  }

  walk(resolvedRoot, 0)
  return matches.sort((left, right) => right.mtimeMs - left.mtimeMs).map((item) => item.filePath)
}

function getWindowsExecutableCandidates(appMode: EditingAppMode) {
  const localAppData = process.env.LOCALAPPDATA || ''
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'

  const roots = appMode === 'capcut'
    ? [
        path.join(localAppData, 'CapCut', 'Apps'),
        path.join(localAppData, 'Programs', 'CapCut'),
        path.join(programFiles, 'CapCut'),
        path.join(programFilesX86, 'CapCut')
      ]
    : [
        path.join(localAppData, 'JianyingPro', 'Apps'),
        path.join(localAppData, 'Programs', 'JianyingPro'),
        path.join(programFiles, 'JianyingPro'),
        path.join(programFilesX86, 'JianyingPro')
      ]

  const discovered = roots.flatMap((rootDir) => findWindowsExecutablesUnder(rootDir, appMode, 3))
  return uniqueStrings([
    ...getEnvExecutableCandidates(),
    ...discovered,
    ...WINDOWS_EXE_CANDIDATES[appMode]
  ])
}

function detectEditingExecutable(appMode: EditingAppMode) {
  const candidates = isMac ? getMacExecutableCandidates(appMode) : isWin ? getWindowsExecutableCandidates(appMode) : []
  for (const candidate of candidates) {
    const normalized = isMac
      ? normalizeExistingMacCandidate(candidate)
      : isWin
        ? normalizeExistingWindowsExecutable(candidate, appMode)
        : ''
    if (normalized) return normalized
  }
  return ''
}

function getMacAppName(executablePath: string, appMode: EditingAppMode) {
  const explicit = String(process.env.JY_CLIENT_MAC_APP_NAME || '').trim()
  if (explicit) return explicit

  if (executablePath) {
    const baseName = path.basename(executablePath)
    if (baseName.endsWith('.app')) return baseName.replace(/\.app$/i, '')
    if (baseName) return baseName
  }

  return appMode === 'capcut' ? 'CapCut' : 'JianyingPro'
}

function spawnDetached(command: string) {
  const child = spawn(command, [], {
    detached: true,
    stdio: 'ignore',
    // 启动 exe 时不要再套一层 cmd.exe，避免拿不到真实窗口进程并增加启动延迟。
    shell: false
  })
  child.unref()
  return child
}

async function activateMacEditingApp(executablePath: string, appMode: EditingAppMode) {
  if (executablePath) {
    if (executablePath.endsWith('.app') && fs.existsSync(executablePath) && fs.statSync(executablePath).isDirectory()) {
      await execFileAsync('/usr/bin/open', [executablePath])
    } else {
      spawnDetached(executablePath)
    }
  }

  await execFileAsync('/usr/bin/osascript', ['-e', `tell application "${getMacAppName(executablePath, appMode)}" to activate`])
}

function getWindowsWindowTitleKeywords(appMode: EditingAppMode) {
  return appMode === 'capcut'
    ? ['CapCut']
    : ['JianyingPro', '剪映专业版', '剪映']
}

// 用自带 Python + ctypes 直接调 Win32 API 置顶窗口。
// 旧方案每次冷启动 powershell.exe 在某些机器上要 10 秒左右，
// 打包的 embedded Python 启动只需几百毫秒，能消除这段等待。
const WINDOWS_FOREGROUND_PYTHON_SCRIPT = `
import ctypes
import ctypes.wintypes as wt
import os
import sys
import time

user32 = ctypes.WinDLL('user32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)

SW_RESTORE = 9
INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 2
VK_MENU = 0x12
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

keywords = [k for k in sys.argv[1:] if k]
process_names = ['capcut.exe'] if 'CapCut' in keywords else ['jianyingpro.exe']

EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wt.HWND, wt.LPARAM)


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ('wVk', wt.WORD),
        ('wScan', wt.WORD),
        ('dwFlags', wt.DWORD),
        ('time', wt.DWORD),
        ('dwExtraInfo', ctypes.POINTER(ctypes.c_ulong)),
    ]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ('dx', ctypes.c_long),
        ('dy', ctypes.c_long),
        ('mouseData', wt.DWORD),
        ('dwFlags', wt.DWORD),
        ('time', wt.DWORD),
        ('dwExtraInfo', ctypes.POINTER(ctypes.c_ulong)),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ('uMsg', wt.DWORD),
        ('wParamLo', wt.WORD),
        ('wParamHi', wt.WORD),
    ]


class INPUTUNION(ctypes.Union):
    _fields_ = [('ki', KEYBDINPUT), ('mi', MOUSEINPUT), ('hi', HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [('type', wt.DWORD), ('union', INPUTUNION)]


def press_alt():
    down = INPUT(type=INPUT_KEYBOARD)
    down.union.ki.wVk = VK_MENU
    user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
    up = INPUT(type=INPUT_KEYBOARD)
    up.union.ki.wVk = VK_MENU
    up.union.ki.dwFlags = KEYEVENTF_KEYUP
    user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))


def window_text(hwnd):
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ''
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value


def process_image(pid):
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ''
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wt.DWORD(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return buf.value
        return ''
    finally:
        kernel32.CloseHandle(handle)


def find_window():
    match = {'process': 0, 'title': 0}
    pid_buf = wt.DWORD()

    def callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        title = window_text(hwnd)
        if not title.strip():
            return True
        if not match['process']:
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid_buf))
            image = process_image(pid_buf.value)
            if image and os.path.basename(image).lower() in process_names:
                match['process'] = hwnd
                return False
        if not match['title']:
            lowered = title.lower()
            for keyword in keywords:
                if keyword.lower() in lowered:
                    match['title'] = hwnd
                    break
        return True

    enum_proc = EnumWindowsProc(callback)
    user32.EnumWindows(enum_proc, 0)
    return match['process'] or match['title']


hwnd = 0
deadline = time.time() + 12.0
while time.time() < deadline and not hwnd:
    hwnd = find_window()
    if not hwnd:
        time.sleep(0.1)

if not hwnd:
    sys.exit(1)

user32.ShowWindow(hwnd, SW_RESTORE)
press_alt()
user32.SetForegroundWindow(hwnd)
user32.BringWindowToTop(hwnd)

for _ in range(5):
    if user32.GetForegroundWindow() == hwnd:
        sys.exit(0)
    press_alt()
    time.sleep(0.05)
    user32.SetForegroundWindow(hwnd)
    user32.BringWindowToTop(hwnd)
    time.sleep(0.1)

sys.exit(0 if user32.GetForegroundWindow() == hwnd else 1)
`

async function activateWindowsEditingApp(appMode: EditingAppMode) {
  const bundledPythonPath = findBundledPython()
  const pythonExe = bundledPythonPath || 'python.exe'

  await execFileAsync(
    pythonExe,
    ['-I', '-c', WINDOWS_FOREGROUND_PYTHON_SCRIPT, ...getWindowsWindowTitleKeywords(appMode)],
    { windowsHide: true, timeout: 20000 }
  )
}

async function launchEditingApp(isCapcut?: boolean) {
  const appMode = getEditingAppMode(isCapcut)
  const appLabel = appMode === 'capcut' ? 'CapCut' : '剪映'
  const executablePath = detectEditingExecutable(appMode)

  if (isMac) {
    try {
      await activateMacEditingApp(executablePath, appMode)
      logger.info('[DLTRACE][Main] launched editing app on macOS', {
        appLabel,
        appMode,
        executablePath
      })
      return true
    } catch (error) {
      logger.warn('[DLTRACE][Main] failed to launch editing app on macOS', {
        appLabel,
        appMode,
        executablePath,
        error: error instanceof Error ? error.message : String(error)
      })
      return false
    }
  }

  if (isWin) {
    if (!executablePath) {
      logger.warn('[DLTRACE][Main] windows editing executable not found', { appLabel, appMode })
      return false
    }

    try {
      spawnDetached(executablePath)
    } catch (error) {
      logger.warn('[DLTRACE][Main] failed to launch editing app on Windows', {
        appLabel,
        appMode,
        executablePath,
        error: error instanceof Error ? error.message : String(error)
      })
      return false
    }

    let broughtToFront = false
    try {
      await activateWindowsEditingApp(appMode)
      broughtToFront = true
      logger.info('[DLTRACE][Main] launched editing app on Windows', {
        appLabel,
        appMode,
        executablePath,
        broughtToFront
      })
      return true
    } catch (error) {
      logger.warn('[DLTRACE][Main] launched editing app on Windows but failed to foreground it', {
        appLabel,
        appMode,
        executablePath,
        error: error instanceof Error ? error.message : String(error)
      })
      return true
    }
  }

  logger.warn('[DLTRACE][Main] automatic editing app launch is unsupported on this platform', {
    appLabel,
    appMode,
    platform: process.platform
  })
  return false
}

type AbortableDownloadRequest = {
  abort: () => void
}

async function downloadViaWindowSession(
  worker: Worker,
  payload: { reqId?: string; url?: string; localFilename?: string; timeout?: number; headers?: Record<string, string> },
  draftId: string,
  jobId: number
) {
  const reqId = String(payload?.reqId || '')
  const url = String(payload?.url || '')
  const localFilename = String(payload?.localFilename || '')
  const timeout = Math.max(1000, Number(payload?.timeout || 180000))

  const reply = (message: Record<string, unknown>) => {
    worker.postMessage({
      reqId,
      ...message
    })
  }

  if (!reqId || !url || !localFilename) {
    reply({
      type: 'session-download-response',
      success: false,
      error: 'invalid session download payload'
    })
    return
  }

  const mainWindow = getMainWindow()
  if (!mainWindow) {
    reply({
      type: 'session-download-response',
      success: false,
      error: 'mainWindow unavailable for session download'
    })
    return
  }

  let activeRequest: AbortableDownloadRequest | null = null
  let timeoutError: Error | null = null
  let timer: NodeJS.Timeout | null = null
  const resetTimeout = () => {
    if (timer) {
      clearTimeout(timer)
    }
    timer = setTimeout(() => {
      timeoutError = new Error(`session download timeout after ${timeout}ms without progress`)
      activeRequest?.abort()
    }, timeout)
  }
  let completed = false
  let downloadedBytes = 0
  let totalBytes = 0

  try {
    await fs.promises.mkdir(path.dirname(localFilename), { recursive: true })

    logger.info('[DLTRACE][Main] session download start', {
      jobId,
      draftId,
      reqId,
      url,
      localFilename
    })
    resetTimeout()

    const buildRequestHeaders = async (targetUrl: string) => {
      const headers: Record<string, string> = {
        ...(payload?.headers || {})
      }

      if (!headers.Cookie && !headers.cookie) {
        try {
          const cookies = await mainWindow.webContents.session.cookies.get({ url: targetUrl })
          if (cookies.length > 0) {
            headers.Cookie = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
          }
        } catch (error) {
          logger.warn('[DLTRACE][Main] read session cookies failed', error as Error)
        }
      }

      return headers
    }

    const downloadWithSessionFetch = async (targetUrl: string) => {
      const abortController = new AbortController()
      activeRequest = {
        abort: () => {
          abortController.abort()
        }
      }

      const response = await mainWindow.webContents.session.fetch(targetUrl, mainHttpClient.buildRequestInit(targetUrl, {
        method: 'GET',
        headers: payload?.headers || {},
        signal: abortController.signal
      }))

      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`)
      }

      if (!response.body) {
        throw new Error('empty response body')
      }

      totalBytes = Number(response.headers.get('content-length') || 0)
      const source = Readable.fromWeb(response.body as NodeReadableStream)

      source.on('data', (chunk) => {
        resetTimeout()
        downloadedBytes += Buffer.byteLength(chunk)
        reply({
          type: 'session-download-progress',
          downloadedBytes,
          totalBytes
        })
      })

      await pipeline(source, fs.createWriteStream(localFilename))
    }

    const waitForSessionFetchRetry = async () => {
      const delayMs = 5000 + Math.floor(Math.random() * 5001)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      return delayMs
    }

    const downloadWithNodeRequest = async (targetUrl: string, redirectCount = 0): Promise<void> => {
      if (redirectCount >= 5) {
        throw new Error('session download exceeded redirect limit')
      }

      const requestHeaders = await buildRequestHeaders(targetUrl)
      const requestInit = mainHttpClient.buildRequestInit(targetUrl, { headers: requestHeaders })
      const normalizedHeaders = Object.fromEntries(new Headers(requestInit.headers || requestHeaders).entries())
      const redirectUrl = await new Promise<string | null>((resolve, reject) => {
        let settled = false

        const finish = (error?: Error, nextUrl?: string | null) => {
          if (settled) return
          settled = true
          if (error) {
            reject(error)
            return
          }
          resolve(nextUrl || null)
        }

        const parsedUrl = new URL(targetUrl)
        const client = parsedUrl.protocol === 'https:' ? https : http
        const request = client.request(
          {
            protocol: parsedUrl.protocol,
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || undefined,
            path: `${parsedUrl.pathname}${parsedUrl.search}`,
            method: 'GET',
            headers: normalizedHeaders
          },
          (response) => {
            const statusCode = Number(response.statusCode || 0)
            const locationHeader = response.headers.location
            const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader

            if (statusCode >= 300 && statusCode < 400 && location) {
              response.resume()
              finish(undefined, new URL(location, targetUrl).toString())
              return
            }

            if (statusCode < 200 || statusCode >= 300) {
              response.resume()
              finish(new Error(`Request failed with status ${statusCode || 'unknown'}`))
              return
            }

            const contentLengthHeader = response.headers['content-length']
            const contentLengthValue = Array.isArray(contentLengthHeader) ? contentLengthHeader[0] : contentLengthHeader
            totalBytes = Number(contentLengthValue || 0)

            response.on('data', (chunk) => {
              resetTimeout()
              downloadedBytes += Buffer.byteLength(chunk)
              reply({
                type: 'session-download-progress',
                downloadedBytes,
                totalBytes
              })
            })

            response.on('aborted', () => {
              finish(new Error('session download aborted'))
            })

            pipeline(response, fs.createWriteStream(localFilename))
              .then(() => finish())
              .catch((error) => finish(error instanceof Error ? error : new Error(String(error))))
          }
        )

        activeRequest = {
          abort: () => {
            request.destroy(timeoutError || new Error('session download aborted'))
          }
        }

        request.on('error', (error) => {
          finish(timeoutError || (error instanceof Error ? error : new Error(String(error))))
        })

        request.end()
      })

      if (redirectUrl) {
        await downloadWithNodeRequest(redirectUrl, redirectCount + 1)
      }
    }

    const nodeMaxAttempts = 3
    let nodeAttempt = 0
    let nodeError: unknown = null

    while (nodeAttempt < nodeMaxAttempts) {
      nodeAttempt += 1
      try {
        await downloadWithNodeRequest(url)
        nodeError = null
        break
      } catch (error) {
        nodeError = error
        const message = timeoutError?.message || (error instanceof Error ? error.message : String(error))

        downloadedBytes = 0
        totalBytes = 0
        try {
          await fs.promises.unlink(localFilename)
        } catch {}

        if (nodeAttempt < nodeMaxAttempts && !timeoutError) {
          logger.warn('[DLTRACE][Main] node request failed, retrying node request', {
            jobId,
            draftId,
            reqId,
            url,
            attempt: nodeAttempt,
            maxAttempts: nodeMaxAttempts,
            error: message
          })
          continue
        }

        logger.warn('[DLTRACE][Main] node request failed, fallback to session.fetch', {
          jobId,
          draftId,
          reqId,
          url,
          attempts: nodeAttempt,
          error: message
        })

        const sessionFetchMaxAttempts = 3
        let sessionFetchAttempt = 0

        while (sessionFetchAttempt < sessionFetchMaxAttempts) {
          sessionFetchAttempt += 1
          try {
            await downloadWithSessionFetch(url)
            nodeError = null
            break
          } catch (sessionFetchError) {
            const sessionFetchMessage = timeoutError?.message || (sessionFetchError instanceof Error ? sessionFetchError.message : String(sessionFetchError))

            downloadedBytes = 0
            totalBytes = 0
            try {
              await fs.promises.unlink(localFilename)
            } catch {}

            // Header conversion/rejection is deterministic; retries cannot fix it.
            const invalidResponseHeaders = isDeterministicHeaderError(sessionFetchMessage)
            if (sessionFetchAttempt >= sessionFetchMaxAttempts || timeoutError || invalidResponseHeaders) {
              throw sessionFetchError
            }

            const retryDelayMs = await waitForSessionFetchRetry()
            logger.warn('[DLTRACE][Main] session.fetch failed, retrying session.fetch', {
              jobId,
              draftId,
              reqId,
              url,
              attempt: sessionFetchAttempt,
              maxAttempts: sessionFetchMaxAttempts,
              retryDelayMs,
              error: sessionFetchMessage
            })
          }
        }

        if (!nodeError) {
          break
        }
      }
    }

    if (nodeError) {
      throw nodeError
    }

    completed = true

    reply({
      type: 'session-download-progress',
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes
    })
    reply({
      type: 'session-download-response',
      success: true
    })

    logger.info('[DLTRACE][Main] session download complete', {
      jobId,
      draftId,
      reqId,
      url,
      downloadedBytes,
      totalBytes
    })
  } catch (error) {
    try {
      await fs.promises.unlink(localFilename)
    } catch {}

    const message = error instanceof Error ? error.message : String(error)
    logger.error('[DLTRACE][Main] session download failed', {
      jobId,
      draftId,
      reqId,
      url,
      error: message
    })
    reply({
      type: 'session-download-response',
      success: false,
      error: message
    })
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
    if (!completed) {
      activeRequest?.abort()
    }
  }
}

function resolveWorkerScriptPath() {
  const candidates = [
    path.resolve(process.cwd(), 'util/downloadWorker.js'),
    path.resolve(app.getAppPath(), 'util/downloadWorker.js'),
    path.resolve(app.getAppPath(), 'out/util/downloadWorker.js')
  ]
  return candidates.find((filePath) => fs.existsSync(filePath)) || ''
}

function registerLegacyLoginInitChannels() {
  safeHandle('app:register-extended-ipc', async () => ({ success: true }))
  safeHandle('app:initialize-login-services', async () => {
    // Schema readiness is blocking; DatabaseManager shares in-flight initialization.
    // Deferred transcript maintenance remains owned by DatabaseManager in the background.
    const { DatabaseManager } = await import('./agents/database/DatabaseManager')
    await DatabaseManager.getInstance()

    // 登录期并行预热：让首消息关键路径上的 shell env 探测与模型列表拉取
    // 提前发生在登录/初始化阶段，首次业务调用直接命中缓存。
    // 全部 fire-and-forget，不阻塞登录流程。
    try {
      const { preheatShellEnv } = await import('@main/utils/shell-env')
      preheatShellEnv()
    } catch (error) {
      logger.warn('preheat shell env failed to schedule', error as Error)
    }
    try {
      const { modelsService } = await import('../apiServer/services/models')
      void modelsService.getModels({}).catch((error) => {
        logger.warn('preheat models list failed', error as Error)
      })
    } catch (error) {
      logger.warn('preheat models list failed to schedule', error as Error)
    }
    return { success: true }
  })
  safeHandle('app:initialize-agent-services', async () => {
    registerSessionStreamIpc()
    await initializeLocalAggregateMcpService()
    return { success: true }
  })
}

function registerLegacySettingsChannels() {
  safeHandle('get-draft-folder', () => {
    const draftFolder = configManager.get('draftFolder', '') as string
    const isCapcut = configManager.get('isCapcut', false) as boolean
    const apiHost = configManager.get('apiHost', '') as string
    const autoOpenEditingAppAfterDownload = configManager.get('autoOpenEditingAppAfterDownload', true) as boolean
    return { draftFolder, isCapcut, apiHost, autoOpenEditingAppAfterDownload }
  })

  safeHandle('select-draft-folder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths?.length) return null
    return result.filePaths[0]
  })

  safeOn('save-settings', (_event, settings: any = {}) => {
    const updated: Record<string, any> = {}
    if (typeof settings?.draftFolder === 'string') {
      configManager.set('draftFolder', settings.draftFolder)
      updated.draftFolder = settings.draftFolder
    }
    if (typeof settings?.presetFolder === 'string') {
      configManager.set('presetFolder', settings.presetFolder)
      updated.presetFolder = settings.presetFolder
    }
    if (typeof settings?.isCapcut === 'boolean') {
      configManager.set('isCapcut', settings.isCapcut)
      updated.isCapcut = settings.isCapcut
    }
    if (typeof settings?.apiHost === 'string') {
      configManager.set('apiHost', settings.apiHost)
      updated.apiHost = settings.apiHost
    }
    if (typeof settings?.autoOpenEditingAppAfterDownload === 'boolean') {
      configManager.set('autoOpenEditingAppAfterDownload', settings.autoOpenEditingAppAfterDownload)
      updated.autoOpenEditingAppAfterDownload = settings.autoOpenEditingAppAfterDownload
    }
    if (typeof settings?.language === 'string' && settings.language.trim()) {
      const normalizedLanguage = settings.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
      configManager.setLanguage(normalizedLanguage)
      updated.language = normalizedLanguage
    }
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) win.webContents.send('settings-updated', updated)
    })
  })
}

function registerLegacyWindowChannels() {
  registerTemplateIpc()
  safeOn('close-window', () => {
    const win = BrowserWindow.getFocusedWindow() || getMainWindow()
    if (!win || win.isDestroyed()) return
    win.close()
  })

  safeOn('minimize-window', () => {
    const win = BrowserWindow.getFocusedWindow() || getMainWindow()
    if (!win || win.isDestroyed()) return
    win.minimize()
  })

  safeOn('maximize-window', () => {
    const win = BrowserWindow.getFocusedWindow() || getMainWindow()
    if (!win || win.isDestroyed()) return
    win.isMaximized() ? win.unmaximize() : win.maximize()
  })

  safeOn('resize-main-window', (_event, size: { width: number; height: number }) => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return
    const width = Number(size?.width || 0)
    const height = Number(size?.height || 0)
    if (width > 0 && height > 0) {
      mainWindow.setSize(width, height)
      mainWindow.center()
    }
  })

  safeOn('window-controls', (_event, action: string) => {
    // Prefer operating on the window that sent the event (works for both main and settings windows)
    const senderWin = BrowserWindow.fromWebContents(_event.sender)
    const win =
      (senderWin && !senderWin.isDestroyed() ? senderWin : null) ||
      BrowserWindow.getFocusedWindow() ||
      getMainWindow()
    if (!win || win.isDestroyed()) return
    if (action === 'minimize') {
      win.minimize()
    } else if (action === 'maximize') {
      win.isMaximized() ? win.unmaximize() : win.maximize()
    } else if (action === 'close') {
      win.close()
    }
  })

  safeOn('open-template-edit-window', (_event, input = 'empty') => {
    const templatePath = typeof input === 'object' && input ? String((input as any).templatePath || '') : ''
    const presetId = typeof input === 'string' ? input : String((input as any)?.presetId || 'empty')
    if (!templatePath && !isTemplatePresetId(presetId)) {
      logger.warn('Cannot open unsupported template preset', { presetId })
      const owner = BrowserWindow.fromWebContents(_event.sender)
      const options = {
        type: 'warning' as const,
        title: '无法打开模版',
        message: '当前客户端不支持这个模版',
        detail: '如果刚更新了内置模版，请重新构建并重启开发客户端后再试。',
        buttons: ['知道了']
      }
      void (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options))
      return
    }
    const search = templatePath
      ? `?view=template-edit&templatePath=${encodeURIComponent(templatePath)}`
      : `?view=template-edit&preset=${encodeURIComponent(presetId)}`
    const templateEditWindow = new BrowserWindow({
      title: '新模版',
      width: 1440,
      height: 810,
      minWidth: 1440,
      minHeight: 810,
      useContentSize: true,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        nodeIntegration: true,
        contextIsolation: false,
        additionalArguments: [`--app-version=${app.getVersion()}`, `--version-code=${app.getVersion()}`]
      }
    })
    templateEditWindows.add(templateEditWindow)

    if (process.env['ELECTRON_RENDERER_URL']) {
      void templateEditWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}${search}`)
    } else {
      void templateEditWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { search })
    }

    templateEditWindow.on('closed', () => {
      templateEditWindows.delete(templateEditWindow)
    })
  })

  let pendingSettingsTab: string | undefined
  const settingsTabs = new Set(['account-security', 'general', 'models', 'wechat', 'help', 'about', 'policy'])
  registerLegacyWeChatSettingsIpc(() => settingsWindow, () =>
    process.env['ELECTRON_RENDERER_URL'] || pathToFileURL(path.join(__dirname, '../renderer/index.html')).href, getMainWindow)
  safeOn('open-settings-window', (_event, payload?: { tab?: string }) => {
    const tab = typeof payload?.tab === 'string' && settingsTabs.has(payload.tab) ? payload.tab : undefined
    const mainWindow = getMainWindow()
    if (!mainWindow) return

    if (settingsWindow && !settingsWindow.isDestroyed()) {
      if (tab) {
        if (settingsWindow.webContents.isLoadingMainFrame()) pendingSettingsTab = tab
        else settingsWindow.webContents.send('settings:navigate', { tab })
      }
      settingsWindow.focus()
      return
    }

    pendingSettingsTab = tab
    settingsWindow = new BrowserWindow({
      width: 1100,
      height: 730,
      autoHideMenuBar: true,
      frame: false,
      transparent: isWin ? false : true,
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 12, y: 10 },
      titleBarOverlay: isWin ? false : true,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        nodeIntegration: true,
        contextIsolation: false,
        webSecurity: false,
        allowRunningInsecureContent: true,
        additionalArguments: [`--app-version=${app.getVersion()}`, `--version-code=${app.getVersion()}`]
      }
    })

    allowCustomChatModelsWindow(settingsWindow)
    const openedWindow = settingsWindow
    openedWindow.webContents.on('did-finish-load', () => {
      if (openedWindow !== settingsWindow || openedWindow.isDestroyed()) return
      if (pendingSettingsTab) openedWindow.webContents.send('settings:navigate', { tab: pendingSettingsTab })
      pendingSettingsTab = undefined
    })
    const search = `?view=settings${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`
    if (process.env['ELECTRON_RENDERER_URL']) {
      void settingsWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}${search}`)
    } else {
      void settingsWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { search })
    }

    settingsWindow.on('closed', () => {
      pendingSettingsTab = undefined
      settingsWindow = null
      const draftFolder = String(configManager.get('draftFolder', '') || '')
      if (!draftFolder && !mainWindow.isDestroyed()) {
        if (process.env['ELECTRON_RENDERER_URL']) {
          void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
        } else {
          void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
        }
        mainWindow.setSize(320, 450, true)
        mainWindow.center()
      }
    })
  })

  safeHandle('restart-beginner-guide', async (_event) => {
    const senderWindow = BrowserWindow.fromWebContents(_event.sender)
    const mainWindow = windowService.createMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return { success: false }

    mainWindow.show()
    mainWindow.focus()

    const notifyRenderer = () => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send('restart-beginner-guide')
      }
    }

    if (mainWindow.webContents.isLoadingMainFrame()) {
      await new Promise<void>((resolve) => {
        const handleReady = () => {
          resolve()
        }

        mainWindow.webContents.once('did-finish-load', handleReady)
        mainWindow.once('closed', handleReady)
      })
    }
    notifyRenderer()

    const targetWindow = senderWindow && !senderWindow.isDestroyed()
      ? senderWindow
      : (settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null)

    if (targetWindow && !targetWindow.isDestroyed()) {
      targetWindow.close()
    }
    return { success: true }
  })
}

function registerLegacyUpdaterChannels() {
  safeOn('check-for-updates', (event) => {
    event.reply('update-message', '请在新版设置页中检查更新')
  })

  safeOn('restart-and-update', () => {
    app.isQuitting = true
    app.quit()
  })
}

function registerLegacyDownloadChannels() {
  safeOn('open-download-directory', async (_event, directoryPath: string) => {
    if (!directoryPath) return
    await shell.openPath(directoryPath)
  })

  safeOn('check-file-existence', (event, payload: { id: string; expectedPath: string }) => {
    const filePath = String(payload?.expectedPath || '')
    if (!filePath) return
    if (fs.existsSync(filePath)) {
      event.reply('file-found', {
        id: payload.id,
        filePath
      })
    }
  })

  safeOn('process-parameters', (event, params: any = {}) => {
    const draftId = String(params?.draft_id || '').trim()
    const jobId = Number(params?.jobId || 0) || Date.now()
    if (!draftId) {
      event.reply('download-error', 'missing draft_id')
      return
    }

    const workerScriptPath = resolveWorkerScriptPath()
    if (!workerScriptPath) {
      event.reply('download-error', 'download worker script not found')
      return
    }

    const worker = new Worker(workerScriptPath, {
      workerData: {
        ...params
      }
    })

    const runtime = {
      worker,
      sender: event.sender,
      draftId,
      stopReason: null,
      lastFileList: [] as any[]
    }
    activeDownloadWorkers.set(jobId, runtime)
    worker.on('message', (message: any) => {
      const activeRuntime = activeDownloadWorkers.get(jobId)
      if (!activeRuntime || activeRuntime.worker !== worker) return

      if (message?.type === 'log') {
        const moduleName = String(message.module || 'LegacyWorker')
        const logMessage = String(message.message || '')
        const meta = Array.isArray(message.meta) ? message.meta : []
        const scopedLogger = loggerService.withContext(moduleName)
        const level = String(message.level || 'info')

        if (level === 'error') scopedLogger.error(logMessage, ...meta)
        else if (level === 'warn') scopedLogger.warn(logMessage, ...meta)
        else if (level === 'debug') scopedLogger.debug(logMessage, ...meta)
        else scopedLogger.info(logMessage, ...meta)
        return
      }

      if (message?.type === 'artist-effect-url-request') {
        const reqId = String(message.reqId || '')
        if (reqId) {
          pendingArtistUrlRequests.set(reqId, worker)
        }
        const mainWindow = getMainWindow()
        if (mainWindow) {
          mainWindow.webContents.send('resolve-artist-effect-url', {
            effectId: message.effectId,
            reqId: message.reqId
          })
        }
        return
      }

      if (message?.type === 'session-download-request') {
        void downloadViaWindowSession(worker, message, draftId, jobId)
        return
      }

      if (message?.type === 'progress') {
        if (Array.isArray(message.fileList)) activeRuntime.lastFileList = message.fileList
        activeRuntime.sender.send('download-progress', {
          jobId,
          progress: Number(message.progress || 0),
          text: String(message.message || ''),
          fileList: message.fileList
        })
        return
      }

      if (message?.type === 'complete') {
        activeDownloadWorkers.delete(jobId)
        logger.info('[DLTRACE][Main] worker complete', {
          jobId,
          draftId,
          message: String(message.message || 'download complete')
        })
        activeRuntime.sender.send('download-complete', {
          jobId,
          draft_id: draftId,
          message: message.message || 'download complete',
          fileList: activeRuntime.lastFileList
        })
        const shouldAutoOpenEditingApp = Boolean(configManager.get('autoOpenEditingAppAfterDownload', true))
        if (shouldAutoOpenEditingApp) {
          void launchEditingApp().then((launched) => {
            if (!launched) {
              logger.warn('[DLTRACE][Main] editing app launch skipped after download completion', {
                jobId,
                draftId,
                isCapcut: Boolean(configManager.get('isCapcut', false))
              })
            }
          })
        } else {
          logger.info('[DLTRACE][Main] skip auto launch after download by config', {
            jobId,
            draftId
          })
        }
        return
      }

      if (message?.type === 'error') {
        activeDownloadWorkers.delete(jobId)
        if (activeRuntime.stopReason) {
          logger.info('[DLTRACE][Main] worker stopped by user action', {
            jobId,
            draftId,
            action: activeRuntime.stopReason
          })
          return
        }
        logger.error('[DLTRACE][Main] worker error', {
          jobId,
          draftId,
          error: String(message.error || 'download failed'),
          message: String(message.message || ''),
          fileListCount: Array.isArray(activeRuntime.lastFileList) ? activeRuntime.lastFileList.length : -1
        })
        activeRuntime.sender.send('download-error', {
          jobId,
          error: String(message.error || 'download failed'),
          fileList: activeRuntime.lastFileList
        })
      }
    })

    worker.on('error', (error) => {
      const activeRuntime = activeDownloadWorkers.get(jobId)
      activeDownloadWorkers.delete(jobId)
      if (activeRuntime?.stopReason) {
        logger.info('[DLTRACE][Main] worker error ignored after user stop', {
          jobId,
          draftId,
          action: activeRuntime.stopReason
        })
        return
      }
      if (error instanceof Error) logger.error('Download worker failed', error)
      else logger.error('Download worker failed', { error: String(error) })
      const message = error instanceof Error ? error.message : String(error)
      event.sender.send('download-error', {
        jobId,
        error: message || 'download worker error'
      })
    })
    worker.on('exit', (code) => {
      const activeRuntime = activeDownloadWorkers.get(jobId)
      activeDownloadWorkers.delete(jobId)
      logger.info('[DLTRACE][Main] worker exit', {
        jobId,
        draftId,
        code
      })

      if (!activeRuntime?.stopReason && code !== 0) {
        logger.error('[DLTRACE][Main] worker exit with non-zero code', {
          jobId,
          draftId,
          code,
          fileListCount: Array.isArray(activeRuntime?.lastFileList) ? activeRuntime.lastFileList.length : -1
        })
        activeRuntime?.sender.send('download-error', {
          jobId,
          error: `download worker exited unexpectedly with code ${code}`,
          fileList: activeRuntime?.lastFileList
        })
      }
    })
  })

  safeHandle('control-download-worker', async (_event, payload: any = {}) => {
    const jobId = Number(payload?.jobId || 0)
    const action = String(payload?.action || 'stop')

    if (!jobId) {
      return { ok: false, error: 'missing jobId' }
    }

    const runtime = activeDownloadWorkers.get(jobId)
    if (!runtime) {
      return { ok: true, alreadyStopped: true, action }
    }

    runtime.stopReason = action
    try {
      const exitCode = await runtime.worker.terminate()
      return { ok: true, action, exitCode }
    } catch (error) {
      logger.error('[DLTRACE][Main] terminate worker failed', {
        jobId,
        action,
        message: error instanceof Error ? error.message : String(error)
      })
      return {
        ok: false,
        action,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  safeOn('resolve-artist-effect-url-response', (_event, payload: any) => {
    const reqId = String(payload?.reqId || '')
    if (!reqId) return
    const worker = pendingArtistUrlRequests.get(reqId)
    pendingArtistUrlRequests.delete(reqId)
    if (!worker) return
    worker.postMessage({
      type: 'artist-effect-url-response',
      reqId,
      url: payload?.url,
      error: payload?.error
    })
  })
}

function registerLegacyAuthChannels() {
  safeOn('open-auth-guard-window', (_event, authUrl: string) => {
    const mainWindow = getMainWindow()
    if (!mainWindow || !authUrl) return

    // Keep legacy behavior: always close previous auth window before opening a new one.
    if (authWindow && !authWindow.isDestroyed()) authWindow.close()
    authWindow = null

    const chromeUA =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    authWindow = new BrowserWindow({
      width: 420,
      height: 550,
      show: false,
      parent: mainWindow,
      modal: false,
      resizable: false,
      frame: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        javascript: true
      }
    })

    const closeAuthWindow = () => {
      if (authWindow && !authWindow.isDestroyed()) authWindow.close()
      authWindow = null
    }

    authWindow.webContents.setUserAgent(chromeUA)
    authWindow.webContents.setWindowOpenHandler(() => ({ action: 'allow' }))

    authWindow.webContents.on('will-redirect', (event, url) => {
      try {
        const parsed = new URL(url)
        if (parsed.hostname !== 'localhost' || parsed.pathname !== '/authing-guard-callback') return
        event.preventDefault()
        const code = parsed.searchParams.get('code')
        const error = parsed.searchParams.get('error')
        if (code) mainWindow.webContents.send('guard-auth-code', code)
        if (error) mainWindow.webContents.send('guard-auth-error', error)
        closeAuthWindow()
      } catch (err) {
        logger.warn('Failed to parse auth callback url', err as Error)
      }
    })

    authWindow.on('closed', () => {
      authWindow = null
    })

    void authWindow.loadURL(authUrl, { userAgent: chromeUA })
    authWindow.show()
  })
}

function registerLegacyMiscChannels() {
  safeHandle('upload-logs', async (_event, payload: { url?: string; meta?: Record<string, any>; limitBytes?: number } = {}) => {
    try {
      const targetUrl = String(payload?.url || '').trim()
      if (!targetUrl) {
        return { ok: false, error: 'missing upload url' }
      }

      const logsDir = typeof (loggerService as any).getLogsDir === 'function' ? (loggerService as any).getLogsDir() : ''
      const candidates = fs.existsSync(logsDir)
        ? fs
            .readdirSync(logsDir)
            .filter((name) => name.startsWith('app') && name.endsWith('.log'))
            .map((name) => path.join(logsDir, name))
        : []

      if (candidates.length === 0) {
        return { ok: false, error: 'no log files found' }
      }

      const latest = candidates
        .map((filePath) => ({ filePath, mtime: fs.statSync(filePath).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)[0]
      if (!latest) {
        return { ok: false, error: 'no log files found' }
      }

      const stat = fs.statSync(latest.filePath)
      const limitBytes = Math.max(1024, Number(payload?.limitBytes || 512 * 1024))
      let content = ''
      if (stat.size > limitBytes) {
        const fd = fs.openSync(latest.filePath, 'r')
        try {
          const buf = Buffer.alloc(limitBytes)
          fs.readSync(fd, buf, 0, limitBytes, stat.size - limitBytes)
          content = buf.toString('utf8')
        } finally {
          fs.closeSync(fd)
        }
      } else {
        content = fs.readFileSync(latest.filePath, 'utf8')
      }

      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meta: payload?.meta || {},
          fileName: path.basename(latest.filePath),
          size: stat.size,
          content
        })
      })
      return { ok: res.ok, status: res.status }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  safeHandle('get-translation', (_event, key: string) => key)
  safeOn('log-message', (_event, payload: { level?: string; messages?: unknown[] } = {}) => {
    const level = String(payload.level || 'info')
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    const [firstMessage, ...restMessages] = messages as any[]
    if (firstMessage === undefined) return
    const messageText = firstMessage instanceof Error ? firstMessage.message : String(firstMessage)
    const context = restMessages.length > 0
      ? { payload: firstMessage, extraMessages: restMessages }
      : (firstMessage instanceof Error ? firstMessage : { payload: firstMessage })
    if (level === 'error') logger.error(messageText, context)
    else if (level === 'warn') logger.warn(messageText, context)
    else if (level === 'debug') logger.debug(messageText, context)
    else logger.info(messageText, context)
  })
}

export function registerLegacyMainCompatIpc(): void {
  if (registered) return
  registered = true

  registerLegacyLoginInitChannels()
  registerLegacySettingsChannels()
  registerLegacyWindowChannels()
  registerLegacyUpdaterChannels()
  registerLegacyDownloadChannels()
  registerLegacyAuthChannels()
  registerLegacyMiscChannels()

  // Legacy renderer still sends this event during login; keep it harmless.
  safeOn('login-success', () => undefined)

  // Old flow emits guider-finished and expects it back in renderer.
  safeOn('guider-finished', () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return
    mainWindow.webContents.send('guider-finished')
  })
}
