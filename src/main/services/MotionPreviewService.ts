import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { webContents, type WebContents } from 'electron'

import { loggerService } from '@logger'
import { validatePath } from '@main/mcpServers/filesystem/types'
import { IpcChannel } from '@shared/IpcChannel'

import { windowService } from './WindowService'

const logger = loggerService.withContext('MotionPreviewService')

const MAX_MEDIA_BYTES = 512 * 1024 * 1024
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const isPreviewPageUrl = (url: string) => /preview\.html(\?|#|$)/.test(url)

const isGuestVisible = async (guest: WebContents): Promise<boolean> => {
  try {
    return (await guest.executeJavaScript('document.visibilityState', true)) === 'visible'
  } catch {
    return false
  }
}

/**
 * 动效预览面板的进程间协调：让渲染进程打开/关闭预览标签页，记住预览 webview 的 webContents，
 * 并为预览页提供受限的媒体读取。
 */
class MotionPreviewService {
  private guestWebContentsId: number | null = null
  private guardedWebContentsIds = new Set<number>()
  private workspaceRoot: string = process.cwd()
  private readRoots: string[] = []

  public configure(options: { workspaceRoot?: string; readRoots?: string[] }): void {
    if (options.workspaceRoot) this.workspaceRoot = path.resolve(options.workspaceRoot)
    if (options.readRoots) this.readRoots = options.readRoots.map((root) => path.resolve(root))
  }

  public requestOpen(): void {
    const mainWindow = windowService.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('Main window unavailable')
    }
    mainWindow.webContents.send(IpcChannel.Preview_Open)
  }

  public requestClose(): void {
    const mainWindow = windowService.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IpcChannel.Preview_Close)
    this.guestWebContentsId = null
  }

  public attachWebContents(webContentsId: number): void {
    const contents = webContents.fromId(webContentsId)
    if (!contents || contents.isDestroyed() || contents.getType() !== 'webview') {
      throw new Error('Preview webview is unavailable')
    }
    if (!isPreviewPageUrl(contents.getURL())) {
      throw new Error('Refusing to attach a webview that is not the preview page')
    }
    this.guardNavigation(contents)
    this.guestWebContentsId = webContentsId
    logger.info('Preview webview attached', { webContentsId })
  }

  public getGuest(): WebContents | null {
    if (!this.guestWebContentsId) return null
    const contents = webContents.fromId(this.guestWebContentsId)
    if (!contents || contents.isDestroyed()) {
      this.guestWebContentsId = null
      return null
    }
    return contents
  }

  /**
   * 每次调用都重新要求渲染进程激活预览标签页，并等到 guest 真正可见 —— 标签页未激活或面板折叠时
   * webview 不绘制，抓帧会拿到空白图。
   */
  public async ensureGuest(timeoutMs = 20_000): Promise<WebContents> {
    this.requestOpen()

    const deadline = Date.now() + timeoutMs
    let guest: WebContents | null = null
    while (Date.now() < deadline) {
      guest = this.getGuest()
      if (guest && (await isGuestVisible(guest))) return guest
      await sleep(100)
    }

    throw new Error(
      guest
        ? 'The preview panel is not visible (tab inactive, panel collapsed or window occluded)'
        : 'Timed out waiting for the preview panel to open'
    )
  }

  public async readMedia(pathOrUrl: string): Promise<Buffer> {
    const requested = /^file:/i.test(pathOrUrl) ? fileURLToPath(pathOrUrl) : pathOrUrl
    let lastError: unknown
    for (const root of [this.workspaceRoot, ...this.readRoots]) {
      try {
        const resolved = await validatePath(requested, root)
        const stats = await fs.stat(resolved)
        if (!stats.isFile()) throw new Error('Not a regular file')
        if (stats.size > MAX_MEDIA_BYTES) throw new Error('Media file is too large to load into the preview')
        return await fs.readFile(resolved)
      } catch (error) {
        lastError = error
      }
    }
    logger.warn('Preview media rejected', { pathOrUrl, error: lastError })
    throw new Error(`Preview media is missing or outside the allowed workspace/read roots: ${pathOrUrl}`)
  }

  private guardNavigation(contents: WebContents): void {
    if (this.guardedWebContentsIds.has(contents.id)) return
    this.guardedWebContentsIds.add(contents.id)

    contents.on('will-navigate', (event, url) => {
      if (!isPreviewPageUrl(url)) event.preventDefault()
    })
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }
}

export const motionPreviewService = new MotionPreviewService()
