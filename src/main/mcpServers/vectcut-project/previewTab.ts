import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { BrowserWindow, ipcMain, webContents, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'

import { loggerService } from '@logger'
import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'

import { serveCaptionAssets } from '../caption-templates/runtime'
import { validatePath } from '../filesystem/types'
import type { Project } from './model'
import { buildProps, resolveServedProps } from './render'

const logger = loggerService.withContext('VectCutProject:PreviewTab')
const execute = promisify(execFile)

const PREVIEW_LONG_EDGE = 960
// 只换编码格式，不降分辨率：截图走 JPEG 后体积约为 PNG 的几分之一。
const PREVIEW_CAPTURE_JPEG_QUALITY = 85
const COMMAND_TIMEOUT_MS = 60_000
// dev 下 vite 要为 guest 冷编译整张渲染模块图，实测最慢一次 90 秒才挂载，留一点余量。
const ATTACH_TIMEOUT_MS = 120_000

type PreviewAssets = { revision: number; ready: Promise<{ urls: Record<string, string>; close: () => Promise<void> }> }
type PreviewTarget = { webContents: WebContents; projectFile: string; workspaceRoot: string; assets?: PreviewAssets }
type PreviewTicket = { token: string; projectFile: string; workspaceRoot: string; title: string }

// 预览跑在产物标签页里的 webview guest 中：guest 有独立 webContents，
// 截图抓到的只有画面本身；录屏按用户要求带播放条和轨道，录宿主窗口再裁预览 pane。
const targets = new Map<number, PreviewTarget>()
const tickets = new Map<string, PreviewTicket>()
// 开页消息带 activate；标签 key 稳定，重复收到只激活已有标签，不会重挂载冷启动中的 guest。
// 但渲染进程回执（preview-tab-opened）之前不能认定开页成功：消息可能早于会话解析被丢，需要补发。
// 渲染进程还会主动拉 preview-pending 兜底，推送丢失也能在下一轮拉取时开页。
const requested = new Map<string, { at: number; firstAt: number; sessionId: string; claimedBy?: string; claimedAt?: number }>()
const openedTabs = new Set<string>()
let lastPullMissLogAt = 0
// 开页推送只发给发起调用的会话；渲染端停在别的会话上时没人接，凭证就一直发不出去。
// 超过这个时间还没人认领，就交给第一个来拉的会话，认领后后续推送和抢前台都跟着认领方走。
const CLAIM_FALLBACK_MS = 3000
// 认领方在这个时间内仍开不出标签页，就认为它的面板已经切走，允许当前会话接手。
const RECLAIM_AFTER_MS = 10_000
type CaptureRegion = { x: number; y: number; width: number; height: number; viewportWidth: number; viewportHeight: number }
type PaneGuard = { id: string; host: WebContents; target: PreviewTarget }
type Recording = PaneGuard & { abort: AbortController; foregroundOnly: boolean; region?: CaptureRegion; granted?: boolean }
const recordings = new Map<number, Recording>()
const previewLeases = new Map<number, string>()
const RESEND_THROTTLE_MS = 2000
// 预览标签页被别的面板顶掉时，推消息切回来并等它真正回到前台的上限。
const FRONT_TIMEOUT_MS = 10_000
const pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; targetId: number }>()
const mediaSessions = new WeakSet<Session>()
let registered = false

function allowFrameCapture(session: Session) {
  if (mediaSessions.has(session)) return
  mediaSessions.add(session)
  // Only a recording with a verified host/pane may capture the host. Never fall back to another source.
  session.setDisplayMediaRequestHandler((request, callback) => {
    const owner = request.frame ? webContents.fromFrame(request.frame) : undefined
    const recording = owner?.hostWebContents && recordings.get(owner.hostWebContents.id)
    if (!request.frame || !recording?.region || recording.granted || recording.target.webContents !== owner || recording.abort.signal.aborted || recording.host.isDestroyed()) {
      callback({})
      return
    }
    if (recording.foregroundOnly && !focusedWindow(recording.target)) {
      recording.abort.abort(new ForegroundPreviewLost())
      callback({})
      return
    }
    recording.granted = true
    callback({ video: recording.host.mainFrame })
  })
}

/** 渲染端每 1.5s 轮询 preview-pending，所以这些 handler 必须开机就注册，不能等第一次发票据。 */
export function registerPreviewIpc() {
  if (registered) return
  registered = true
  ipcMain.handle('vectcut-project:preview-attach', async (event, payload = {}) => {
    const { windowService } = await import('@main/services/WindowService')
    if (event.sender !== windowService.getMainWindow()?.webContents) throw new Error('Untrusted sender')
    const token = typeof payload.token === 'string' ? payload.token.trim() : ''
    const ticket = tickets.get(token)
    if (!ticket) throw new Error('剪辑工程预览凭证无效')
    const guest = webContents.fromId(Number(payload.webContentsId))
    if (!guest || guest.isDestroyed() || guest.hostWebContents?.id !== event.sender.id) {
      throw new Error('剪辑工程预览页面未就绪')
    }
    targets.set(guest.id, { webContents: guest, projectFile: ticket.projectFile, workspaceRoot: ticket.workspaceRoot })
    allowFrameCapture(guest.session)
    guest.once('destroyed', () => {
      const target = targets.get(guest.id)
      targets.delete(guest.id)
      requested.delete(target?.projectFile || '')
      openedTabs.delete(target?.projectFile || '')
      void target?.assets?.ready.then((server) => server.close()).catch(() => undefined)
    })
    return { projectFile: ticket.projectFile }
  })
  ipcMain.handle('vectcut-project:preview-load', async (event) => {
    const target = targets.get(event.sender.id)
    if (!target) throw new Error('预览页面未注册')
    // The atomic project writer may replace the path while buildProps awaits fonts/code.
    // Read the JSON and revision from the same file handle.
    const file = await fs.open(target.projectFile, 'r')
    const { project, revision } = await (async () => {
      try {
        return { project: JSON.parse(await file.readFile('utf8')) as Project, revision: (await file.stat()).mtimeMs }
      } finally { await file.close() }
    })()
    const { props, files } = await buildProps(project, { allowEmpty: true, workspaceRoot: target.workspaceRoot })
    // guest 用 fetch 取字体，file:// 会被 CSP 的 connect-src 拦掉，所以和截图/导出一样走本地 HTTP。
    if (!target.assets || target.assets.revision !== revision) {
      const previous = target.assets
      target.assets = { revision, ready: serveCaptionAssets(files) }
      void previous?.ready.then((server) => server.close()).catch(() => undefined)
    }
    const { urls } = await target.assets.ready
    const resolved = resolveServedProps(props, urls, (file) => pathToFileURL(file).href)
    return { props: resolved, revision }
  })
  ipcMain.handle('vectcut-project:preview-record-source', async (event, id: string) => {
    const host = event.sender.hostWebContents
    const recording = host && recordings.get(host.id)
    if (!recording || recording.target.webContents !== event.sender || recording.id !== id || recording.region) {
      throw new Error('剪辑工程预览录屏来源无效')
    }
    recording.abort.signal.throwIfAborted()
    const region = await startRecordingGuard(recording)
    if (recording.abort.signal.aborted || recordings.get(host!.id) !== recording) {
      await stopRecordingGuard(recording)
      throw new Error('预览录屏已中止')
    }
    if (!region || (recording.foregroundOnly && !focusedWindow(recording.target))) {
      const error = recording.foregroundOnly ? new ForegroundPreviewLost() : new Error('预览区域已隐藏或被遮挡，无法开始录屏')
      recording.abort.abort(error)
      throw error
    }
    recording.region = region
    // Refresh the user gesture after seek, immediately before getDisplayMedia.
    await event.sender.executeJavaScript('void 0', true)
  })
  ipcMain.handle('vectcut-project:preview-revision', async (event) => {
    const target = targets.get(event.sender.id)
    if (!target) throw new Error('预览页面未注册')
    return (await fs.stat(target.projectFile)).mtimeMs
  })
  ipcMain.handle('vectcut-project:preview-status', async (event, payload = {}) => {
    const ticket = await hostTicket(event, payload)
    const project = JSON.parse(await fs.readFile(ticket.projectFile, 'utf8')) as Project
    const revision = (await fs.stat(ticket.projectFile)).mtimeMs
    const target = liveTarget(ticket.projectFile)
    const state = target ? await command(target, 'state', {}, 5000).catch(() => undefined) : undefined
    const media = target?.assets ? await target.assets.ready.then((server) => server.urls).catch(() => ({})) : {}
    return {
      project,
      revision,
      media,
      state: state ?? { ready: false, cursor: 0, playing: false, rate: 1, duration: project.duration / 1_000_000 }
    }
  })
  ipcMain.handle('vectcut-project:preview-control', async (event, payload = {}) => {
    const ticket = await hostTicket(event, payload)
    const target = liveTarget(ticket.projectFile)
    if (!target) throw new Error('剪辑工程预览尚未就绪')
    const type = String(payload.type || '')
    if (!['play', 'pause', 'seek', 'rate', 'volume'].includes(type)) throw new Error(`不支持的预览操作：${type}`)
    assertPreviewUnlocked(target)
    return command(target, type, { time: Number(payload.time), rate: Number(payload.rate), volume: Number(payload.volume) })
  })
  ipcMain.handle('vectcut-project:preview-export', async (event, payload = {}) => {
    const ticket = await hostTicket(event, payload)
    const project = JSON.parse(await fs.readFile(ticket.projectFile, 'utf8')) as Project
    const { exportProjectVideo } = await import('./render')
    // 与 export_project_video 同一套离屏渲染，输出落工作区 exports/，文件名带时间戳不会撞已存在文件。
    let lastPercent = -1
    return exportProjectVideo(project, ticket.workspaceRoot, path.join('exports', `${project.id}-${Date.now()}.mp4`), new AbortController().signal, (progress) => {
      const percent = Math.round(progress * 100)
      if (percent === lastPercent || event.sender.isDestroyed()) return
      lastPercent = percent
      event.sender.send('vectcut-project:preview-export-progress', { token: ticket.token, progress: percent })
    })
  })
  ipcMain.handle('vectcut-project:preview-pending', async (event, payload = {}) => {
    const { windowService } = await import('@main/services/WindowService')
    if (event.sender !== windowService.getMainWindow()?.webContents) throw new Error('Untrusted sender')
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
    if (!sessionId) return []
    const pending: { token: string; title: string }[] = []
    const waiting: { project: string; sessionId: string; claimedBy?: string; acked: boolean }[] = []
    for (const [projectFile, entry] of requested) {
      // 回执不等于开页成功：guest 没 attach 前继续返回凭证，让渲染端补开（标签被产物面板顶掉等）。
      if (openedTabs.has(projectFile) && liveTarget(projectFile)) continue
      const ticket = [...tickets.values()].find((item) => item.projectFile === projectFile)
      if (!ticket) continue
      waiting.push({ project: path.basename(projectFile), sessionId: entry.sessionId, claimedBy: entry.claimedBy, acked: openedTabs.has(projectFile) })
      if (entry.claimedBy === sessionId) {
        pending.push({ token: ticket.token, title: ticket.title })
        continue
      }
      // 发起调用的会话不在线就永远没人接：过了宽限由第一个来拉的会话认领。
      // 认领方迟迟开不出标签页（面板已切走）就由当前来拉的会话接手，否则预览永远开不出来。
      const takeOver = entry.claimedBy === undefined
        ? entry.sessionId === sessionId || Date.now() - entry.firstAt >= CLAIM_FALLBACK_MS
        : !openedTabs.has(projectFile) && Date.now() - (entry.claimedAt ?? entry.firstAt) >= RECLAIM_AFTER_MS
      if (!takeOver) continue
      const previous = entry.claimedBy ?? (entry.sessionId !== sessionId ? entry.sessionId : undefined)
      entry.claimedBy = sessionId
      entry.claimedAt = Date.now()
      if (previous) logger.info('预览开页改由当前会话接手', { project: path.basename(projectFile), asked: sessionId, previous })
      pending.push({ token: ticket.token, title: ticket.title })
    }
    // 拉取空转是最难查的开页失效：返回空说明没有会话接这批开页请求，留下现场供日志定位。
    if (waiting.length && !pending.length && Date.now() - lastPullMissLogAt > 5000) {
      lastPullMissLogAt = Date.now()
      logger.warn('预览开页无人认领', { asked: sessionId, requested: waiting })
    }
    return pending
  })
  ipcMain.on('vectcut-project:preview-tab-opened', (event, payload: { token?: string } = {}) => {
    void import('@main/services/WindowService').then(({ windowService }) => {
      if (event.sender !== windowService.getMainWindow()?.webContents) return
      const ticket = tickets.get(typeof payload?.token === 'string' ? payload.token.trim() : '')
      if (ticket) {
        openedTabs.add(ticket.projectFile)
        logger.info('预览开页回执', { project: path.basename(ticket.projectFile), attached: Boolean(liveTarget(ticket.projectFile)) })
      }
    })
  })
  ipcMain.on('vectcut-project:preview-reply', (event, message: { id: string; ok: boolean; result?: any; error?: string }) => {
    const entry = pending.get(message.id)
    if (!entry || entry.targetId !== event.sender.id) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.ok) entry.resolve(message.result)
    else entry.reject(new Error(message.error || '预览页面执行失败'))
  })
  // guest 热更新/刷新会重挂载页面，在途指令永远等不到回执：立即中断，让调用方重试而不是干等超时。
  ipcMain.on('vectcut-project:preview-reset', (event) => {
    if (!targets.has(event.sender.id)) return
    for (const [id, entry] of pending) {
      if (entry.targetId !== event.sender.id) continue
      pending.delete(id)
      clearTimeout(entry.timer)
      entry.reject(new Error('预览页面已重置，指令中断'))
    }
  })
}

// 播放条和轨道在宿主标签页里（webview 外面），截图/录屏才不会被控件污染。
async function hostTicket(event: IpcMainInvokeEvent, payload: any): Promise<PreviewTicket> {
  const { windowService } = await import('@main/services/WindowService')
  if (event.sender !== windowService.getMainWindow()?.webContents) throw new Error('Untrusted sender')
  const ticket = tickets.get(typeof payload?.token === 'string' ? payload.token.trim() : '')
  if (!ticket) throw new Error('剪辑工程预览凭证无效')
  return ticket
}

function command(target: PreviewTarget, type: string, args: Record<string, unknown> = {}, timeoutMs = COMMAND_TIMEOUT_MS, signal?: AbortSignal): Promise<any> {
  signal?.throwIfAborted()
  if (target.webContents.isDestroyed()) throw new Error('预览页面已关闭')
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      pending.delete(id)
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (error: Error) => { cleanup(); reject(error) }
    const cancel = (error: Error) => {
      if ((type === 'seek' || type === 'record') && !target.webContents.isDestroyed()) {
        try { target.webContents.send('vectcut-project:preview-command', { type: 'cancel', operationId: id }) } catch { /* guest closed */ }
      }
      fail(error)
    }
    const onAbort = () => cancel(signal?.reason ?? new Error('预览操作已中止'))
    const timer = setTimeout(() => cancel(new Error(`预览指令超时：${type}`)), timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    pending.set(id, { resolve: (value) => { cleanup(); resolve(value) }, reject: fail, timer, targetId: target.webContents.id })
    try { target.webContents.send('vectcut-project:preview-command', { id, type, ...args }) } catch (error) { fail(error as Error) }
  })
}

function assertPreviewUnlocked(target: PreviewTarget) {
  if (previewLeases.has(target.webContents.id)) throw new Error('预览正在抓图或录屏')
}

async function withPreviewLease<T>(target: PreviewTarget, task: (lease: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
  assertPreviewUnlocked(target)
  const id = target.webContents.id
  const lease = randomUUID()
  previewLeases.set(id, lease)
  try {
    await command(target, 'reserve', { lease }, 12_000, signal)
    return await task(lease)
  } finally {
    await Promise.resolve().then(() => command(target, 'release', { lease }, 1_000)).catch(() => undefined)
    previewLeases.delete(id)
  }
}

function liveTarget(projectFile: string): PreviewTarget | undefined {
  for (const target of targets.values()) {
    if (target.projectFile === projectFile && !target.webContents.isDestroyed()) return target
  }
  return undefined
}

// mac 整窗被遮挡时合成器停帧、rVFC 停回调；救场才 show 抢前台，正常路径只 showInactive 不抢焦点。
function bringToFront(target: PreviewTarget) {
  const host = target.webContents.hostWebContents
  const win = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null
  win?.show()
}

// Runs in the host renderer, not the guest. Sample the same pane used for cropping.
function paneRegion(guestId: number): CaptureRegion | null {
  const el = [...document.querySelectorAll('webview')].find((node) => {
    try { return (node as Electron.WebviewTag).getWebContentsId() === guestId } catch { return false }
  })
  const pane = el?.closest('.chat-project-preview-tab')
  if (!pane || pane.closest('.is-hidden') || document.visibilityState !== 'visible') return null
  const box = pane.getBoundingClientRect()
  if (box.width < 2 || box.height < 2 || box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) return null
  const style = getComputedStyle(pane)
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.99) return null
  for (const fx of [0.05, 0.5, 0.95]) {
    for (const fy of [0.05, 0.5, 0.95]) {
      const top = document.elementFromPoint(box.x + box.width * fx, box.y + box.height * fy)
      if (!top || !pane.contains(top)) return null
    }
  }
  return { x: box.x, y: box.y, width: box.width, height: box.height, viewportWidth: innerWidth, viewportHeight: innerHeight }
}

async function isPaneInFront(target: PreviewTarget): Promise<boolean> {
  const host = target.webContents.hostWebContents
  if (!host || host.isDestroyed()) return false
  return Boolean(await host.executeJavaScript(`(${paneRegion.toString()})(${target.webContents.id})`))
}

class ForegroundPreviewLost extends Error {
  constructor(reason = '目标预览不在前台') { super(reason) }
}

function focusedWindow(target: PreviewTarget): BrowserWindow | null {
  if (target.webContents.isDestroyed()) return null
  const host = target.webContents.hostWebContents
  const win = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null
  return win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused() ? win : null
}

async function requireForeground(target: PreviewTarget) {
  if (!focusedWindow(target)) throw new ForegroundPreviewLost('预览窗口未聚焦')
  if (!await isPaneInFront(target).catch(() => false)) throw new ForegroundPreviewLost('预览标签页已隐藏或被遮挡')
  if (!focusedWindow(target)) throw new ForegroundPreviewLost('预览窗口已失焦')
}

// No activation or retries here. A typed loss is the only reason to switch an in-progress attempt to offscreen.
async function withForegroundPreview<T>(projectFile: string, signal: AbortSignal, task: (target: PreviewTarget, signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  signal.throwIfAborted()
  for (const target of targets.values()) {
    if (target.projectFile !== projectFile) continue
    const win = focusedWindow(target)
    if (!win) continue
    const lost = new AbortController()
    const onLost = () => lost.abort(new ForegroundPreviewLost('预览窗口已失焦、隐藏或关闭'))
    const active = AbortSignal.any([signal, lost.signal])
    win.on('blur', onLost)
    win.on('hide', onLost)
    win.on('minimize', onLost)
    win.on('closed', onLost)
    target.webContents.on('destroyed', onLost)
    let started = false
    let checking = false
    const watcher = setInterval(() => {
      if (checking || active.aborted) return
      checking = true
      void requireForeground(target).catch((error) => lost.abort(error)).finally(() => { checking = false })
    }, 120)
    try {
      await requireForeground(target)
      const state = await command(target, 'state', {}, 1_000, active).catch(() => undefined)
      active.throwIfAborted()
      if (!state?.ready || state.visible === false) continue
      started = true
      return await task(target, active)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof ForegroundPreviewLost)) throw error
      if (started) return undefined
    } finally {
      clearInterval(watcher)
      win.removeListener('blur', onLost)
      win.removeListener('hide', onLost)
      win.removeListener('minimize', onLost)
      win.removeListener('closed', onLost)
      if (!target.webContents.isDestroyed()) target.webContents.removeListener('destroyed', onLost)
    }
  }
  signal.throwIfAborted()
  return undefined
}

async function startRecordingGuard({ host, target, id }: PaneGuard): Promise<CaptureRegion | null> {
  return host.executeJavaScript(`(() => {
    const snapshot = () => (${paneRegion.toString()})(${target.webContents.id})
    const region = snapshot()
    if (!region) return null
    const guards = window.__vectcutRecordingGuards ??= new Map()
    const guard = { invalid: '', timer: 0 }
    const inspect = () => {
      if (guard.invalid) return guard.invalid
      const next = snapshot()
      if (!next) guard.invalid = '预览区域已隐藏或被遮挡'
      else if (Object.keys(region).some(key => Math.abs(next[key] - region[key]) > 0.5)) guard.invalid = '预览区域尺寸或位置变化'
      return guard.invalid
    }
    const check = () => { if (!inspect()) guard.timer = requestAnimationFrame(check) }
    guard.inspect = inspect
    guard.dispose = () => { cancelAnimationFrame(guard.timer); document.removeEventListener('visibilitychange', inspect); window.removeEventListener('resize', inspect) }
    guards.set(${JSON.stringify(id)}, guard)
    document.addEventListener('visibilitychange', inspect)
    window.addEventListener('resize', inspect)
    guard.timer = requestAnimationFrame(check)
    return region
  })()`)
}

async function recordingGuardFailure({ host, id }: PaneGuard): Promise<string> {
  if (host.isDestroyed()) return '预览宿主已关闭'
  return host.executeJavaScript(`window.__vectcutRecordingGuards?.get(${JSON.stringify(id)})?.inspect() ?? '预览宿主页已重置'`)
}

async function stopRecordingGuard({ host, id }: PaneGuard) {
  if (host.isDestroyed()) return
  await host.executeJavaScript(`(() => {
    const guards = window.__vectcutRecordingGuards
    guards?.get(${JSON.stringify(id)})?.dispose()
    guards?.delete(${JSON.stringify(id)})
  })()`).catch(() => undefined)
}

/** 标签页已开时也照发开页消息：渲染端按稳定的 tabId 只激活已有标签，不会重挂载 guest。 */
async function pushActivate(projectFile: string, sessionId: string): Promise<void> {
  const ticket = [...tickets.values()].find((item) => item.projectFile === projectFile)
  const { windowService } = await import('@main/services/WindowService')
  const main = windowService.getMainWindow()
  if (!ticket || !main) return
  // 标签页开在认领它的那个会话里，抢前台的消息也要发给它，否则被遮挡时永远切不回来。
  main.webContents.send('app:project-preview-tab', { sessionId: requested.get(projectFile)?.claimedBy ?? sessionId, token: ticket.token, title: ticket.title })
}

/** 抓图/录屏前确认预览标签页真的在前台：被别的面板顶掉就推消息把它切回来，等它回到前台再继续。 */
async function ensurePaneInFront(projectFile: string, sessionId: string, target: PreviewTarget): Promise<void> {
  const host = target.webContents.hostWebContents
  if (!host || host.isDestroyed()) throw new Error('预览标签页宿主不可用，无法确认是否在前台')
  const win = BrowserWindow.fromWebContents(host)
  if (win && (!win.isVisible() || win.isMinimized())) win.show()
  if (await isPaneInFront(target)) return
  const deadline = Date.now() + FRONT_TIMEOUT_MS
  let lastPush = 0
  while (Date.now() < deadline) {
    if (Date.now() - lastPush >= RESEND_THROTTLE_MS) {
      lastPush = Date.now()
      win?.show()
      await pushActivate(projectFile, sessionId).catch(() => undefined)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    if (await isPaneInFront(target)) return
  }
  throw new Error('预览标签页不在前台，被其他面板遮挡，无法抓图/录屏：请先切回预览标签页')
}

/** 预览标签页是否已经开着：调用方据此避免重复抢焦点。 */
export function isPreviewOpen(projectFile: string): boolean {
  return Boolean(liveTarget(projectFile))
}

async function issueTicket(projectFile: string, workspaceRoot: string): Promise<PreviewTicket> {
  registerPreviewIpc()
  const existing = [...tickets.values()].find((item) => item.projectFile === projectFile)
  if (existing) return existing
  const raw = JSON.parse(await fs.readFile(projectFile, 'utf8')) as { name?: string }
  const ticket: PreviewTicket = {
    token: randomUUID(),
    projectFile,
    workspaceRoot,
    title: String(raw.name || '').trim() || path.basename(path.dirname(projectFile))
  }
  tickets.set(ticket.token, ticket)
  return ticket
}

/** 产物卡片点开预览：只发凭证，标签页由渲染进程自己开，路径不经过渲染进程。 */
export async function requestPreviewTab(projectFile: string, workspaceRoot: string): Promise<{ token: string; title: string }> {
  const ticket = await issueTicket(projectFile, workspaceRoot)
  return { token: ticket.token, title: ticket.title }
}

async function previewSize(projectFile: string): Promise<{ width: number; height: number }> {
  const raw = JSON.parse(await fs.readFile(projectFile, 'utf8')) as { canvas_config?: { width?: number; height?: number } }
  const width = Number(raw.canvas_config?.width) || 1080
  const height = Number(raw.canvas_config?.height) || 1920
  const scale = PREVIEW_LONG_EDGE / Math.max(width, height)
  return { width: Math.max(2, Math.round(width * scale)), height: Math.max(2, Math.round(height * scale)) }
}

/** 只把预览标签页开出来就返回，不等 guest 挂载：编辑是毫秒级改 JSON，不该被 dev 冷编译拖成一分多钟。 */
export async function showPreviewTab(projectFile: string, workspaceRoot: string, sessionId: string): Promise<{ width: number; height: number }> {
  const ticket = await issueTicket(projectFile, workspaceRoot)
  const size = await previewSize(projectFile)
  // 渲染进程已回执且 guest 真的 attach 了才算开页成功：只收到回执就停推，
  // 标签被产物面板顶掉/guest 没挂载时截图会干等满超时。
  if (openedTabs.has(projectFile) && liveTarget(projectFile)) return size
  const existing = requested.get(projectFile)
  if (existing && Date.now() - existing.at < RESEND_THROTTLE_MS) return size
  const { windowService } = await import('@main/services/WindowService')
  const main = windowService.getMainWindow()
  if (!main) throw new Error('主窗口不可用，无法打开剪辑工程预览')
  const now = Date.now()
  // firstAt 只记第一次：补推会刷新 at，用它算认领宽限会被自己的补推一直续上。
  requested.set(projectFile, { at: now, firstAt: existing?.firstAt ?? now, sessionId, claimedBy: existing?.claimedBy, claimedAt: existing?.claimedAt })
  const target = existing?.claimedBy ?? sessionId
  logger.info('推送剪辑工程开页', { project: path.basename(projectFile), sessionId: target, acked: openedTabs.has(projectFile), attached: Boolean(liveTarget(projectFile)) })
  main.webContents.send('app:project-preview-tab', { sessionId: target, token: ticket.token, title: ticket.title })
  return size
}

/** 打开（或复用）剪辑工程预览标签页，等 guest 挂载并就绪：截图/录屏前要拿到真实画面。 */
export async function openProjectPreview(projectFile: string, workspaceRoot: string, sessionId: string): Promise<{ width: number; height: number }> {
  const size = await showPreviewTab(projectFile, workspaceRoot, sessionId)
  // mac 上窗口被完全遮挡时合成器停帧，guest 的 rVFC 不再回调，settle 会干等超时；showInactive 不抢焦点。
  const { windowService } = await import('@main/services/WindowService')
  windowService.getMainWindow()?.showInactive()
  const deadline = Date.now() + ATTACH_TIMEOUT_MS
  let target = liveTarget(projectFile)
  while (!target && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    // 等待期间持续补推开页（内部 2s 节流）：首推被渲染端错过时不至于干等满 120s。
    void showPreviewTab(projectFile, workspaceRoot, sessionId).catch(() => undefined)
    target = liveTarget(projectFile)
  }
  if (!target) throw new Error('剪辑工程预览标签页未能打开')
  await waitReady(target)
  return size
}

async function waitReady(target: PreviewTarget): Promise<void> {
  const deadline = Date.now() + ATTACH_TIMEOUT_MS
  let fronted = false
  while (Date.now() < deadline) {
    const state = await command(target, 'state', {}, 1500).catch(() => undefined)
    if (state?.ready) return
    if (state?.visible === false && !fronted) {
      fronted = true
      bringToFront(target)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('剪辑工程预览加载超时')
}

/** mac 上整窗只有一个合成 surface，webview guest 没有自己的 surface，guest.capturePage 只会抓到黑帧；
 *  改从宿主窗口按 webview 的矩形裁，裁出来的仍然只有画面本身。 */
async function captureGuestPicture(target: PreviewTarget, foregroundOnly = false) {
  const host = target.webContents.hostWebContents
  if (host && !host.isDestroyed()) {
    const id = target.webContents.id
    const rect = await host.executeJavaScript(`(() => {
      const el = [...document.querySelectorAll('webview')].find((node) => {
        // 同屏可能有别的未就绪 webview：getWebContentsId 会直接 throw，不能让它炸掉整段脚本。
        try { return node.getWebContentsId && node.getWebContentsId() === ${id} } catch { return false }
      })
      if (!el) return null
      const box = el.getBoundingClientRect()
      return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
    })()`)
    if (rect && rect.width > 0 && rect.height > 0) {
      if (foregroundOnly && !focusedWindow(target)) throw new ForegroundPreviewLost()
      return host.capturePage(rect, foregroundOnly ? { stayHidden: true } : undefined)
    }
  }
  if (foregroundOnly) throw new ForegroundPreviewLost()
  return target.webContents.capturePage()
}

/** 在预览标签页里把光标移到指定时间，等媒体 seek 完成后截取真实画面。 */
export async function capturePreviewFrames(projectFile: string, workspaceRoot: string, sessionId: string, times: number[], signal?: AbortSignal): Promise<{ time: number; jpeg: Buffer }[]> {
  signal?.throwIfAborted()
  await openProjectPreview(projectFile, workspaceRoot, sessionId)
  const capture = async () => {
    const target = liveTarget(projectFile)
    if (!target) throw new Error('预览页面已关闭')
    await ensurePaneInFront(projectFile, sessionId, target)
    return withPreviewLease(target, async (lease) => {
      const frames: { time: number; jpeg: Buffer }[] = []
      for (const time of times) {
        signal?.throwIfAborted()
        await command(target, 'seek', { time, lease }, 10_000, signal)
        if (!await isPaneInFront(target)) throw new Error('预览窗口被遮挡，无法抓图')
        const image = await captureGuestPicture(target)
        if (image.isEmpty() || !await isPaneInFront(target)) throw new Error('预览画面已隐藏，无法抓图')
        frames.push({ time, jpeg: image.toJPEG(PREVIEW_CAPTURE_JPEG_QUALITY) })
      }
      return frames
    }, signal)
  }
  try {
    return await capture()
  } catch (error) {
    signal?.throwIfAborted()
    if (!/页面已重置|窗口被遮挡|画面已隐藏/.test(String(error))) throw error
    const target = liveTarget(projectFile)
    if (!target) throw error
    bringToFront(target)
    await waitReady(target)
    return capture()
  }
}

export async function captureForegroundPreviewFrames(projectFile: string, times: number[], signal: AbortSignal) {
  return withForegroundPreview(projectFile, signal, (target, active) => withPreviewLease(target, async (lease) => {
    const host = target.webContents.hostWebContents
    if (!host) throw new ForegroundPreviewLost()
    const guard = { id: lease, host, target }
    const check = async () => {
      active.throwIfAborted()
      if (await recordingGuardFailure(guard).catch(() => '预览已关闭') || !focusedWindow(target)) throw new ForegroundPreviewLost()
      active.throwIfAborted()
    }
    try {
      if (!await startRecordingGuard(guard).catch(() => null)) throw new ForegroundPreviewLost()
      const frames: { time: number; jpeg: Buffer }[] = []
      for (const time of times) {
        await check()
        await command(target, 'seek', { time, lease }, 10_000, active).catch(async (error) => {
          await check()
          throw error
        })
        await check()
        const image = await captureGuestPicture(target, true)
        await check()
        if (image.isEmpty()) throw new ForegroundPreviewLost('预览画面不可采集')
        frames.push({ time, jpeg: image.toJPEG(PREVIEW_CAPTURE_JPEG_QUALITY) })
      }
      return frames
    } finally {
      await stopRecordingGuard(guard)
    }
  }, active))
}

export type PreviewRecording = { file: string; bytes: number; from: number; to: number; rate: number }
type RecordOptions = { from: number; to: number; fps: number; rate: number; outputPath: string }

/** AI 操控预览的入口：与播放条同一条指令通道；标签页没开时先开页等就绪。 */
export async function controlPreview(
  projectFile: string,
  workspaceRoot: string,
  sessionId: string,
  type: string,
  args: { time?: number; rate?: number; volume?: number } = {}
): Promise<Record<string, unknown>> {
  if (!['play', 'pause', 'seek', 'rate', 'volume', 'state'].includes(type)) throw new Error(`不支持的预览操作：${type}`)
  await openProjectPreview(projectFile, workspaceRoot, sessionId)
  const target = liveTarget(projectFile)!
  if (type !== 'state') assertPreviewUnlocked(target)
  return command(target, type, { time: Number(args.time), rate: Number(args.rate), volume: Number(args.volume) })
}

/** 抓预览 guest 这一帧的画面与声音（getDisplayMedia），落盘后转成 MP4。 */
export async function recordPreview(
  projectFile: string,
  workspaceRoot: string,
  sessionId: string,
  options: RecordOptions,
  signal?: AbortSignal
): Promise<PreviewRecording> {
  signal?.throwIfAborted()
  await openProjectPreview(projectFile, workspaceRoot, sessionId)
  const target = liveTarget(projectFile)
  if (!target) throw new Error('剪辑工程预览宿主不可用')
  return recordPreviewTarget(target, workspaceRoot, options, signal, () => ensurePaneInFront(projectFile, sessionId, target), false)
}

export async function recordForegroundPreview(projectFile: string, workspaceRoot: string, options: RecordOptions, signal: AbortSignal) {
  return withForegroundPreview(projectFile, signal, (target, active) =>
    recordPreviewTarget(target, workspaceRoot, options, active, () => requireForeground(target), true, signal))
}

async function recordPreviewTarget(
  target: PreviewTarget,
  workspaceRoot: string,
  options: RecordOptions,
  signal: AbortSignal | undefined,
  checkPane: () => Promise<void>,
  foregroundOnly: boolean,
  outputSignal = signal
): Promise<PreviewRecording> {
  const { from, to, fps, rate, outputPath } = options
  if (!(to > from)) throw new Error('录屏结束时间必须大于开始时间')
  signal?.throwIfAborted()
  const host = target.webContents.hostWebContents
  if (!host || host.isDestroyed()) throw foregroundOnly ? new ForegroundPreviewLost() : new Error('剪辑工程预览宿主不可用')
  if (recordings.has(host.id)) throw new Error('该窗口已有录屏在进行中')
  return withPreviewLease(target, async (lease) => {
    if (recordings.has(host.id)) throw new Error('该窗口已有录屏在进行中')
    const abort = new AbortController()
    const captureSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal
    const recording: Recording = { id: lease, host, target, abort, foregroundOnly }
    recordings.set(host.id, recording)
    let staging: string | undefined
    let guardTimer: NodeJS.Timeout | undefined
    let checking = false
    let captureFinished = false
    const invalidate = (reason = '宿主窗口或预览页面已变化') => {
      if (!captureFinished) {
        const message = `录屏期间预览区域发生变化，已丢弃录屏：${reason}`
        abort.abort(foregroundOnly ? new ForegroundPreviewLost(message) : new Error(message))
      }
    }
    const onWindowChange = () => invalidate()
    const win = BrowserWindow.fromWebContents(host)
    try {
      await checkPane()
      const output = await validatePath(outputPath, workspaceRoot)
      if (!output.toLowerCase().endsWith('.mp4')) throw new Error('录屏输出必须是 .mp4')
      if (await fs.stat(output).then(() => true, (error) => {
        if (error.code !== 'ENOENT') throw error
        return false
      })) throw new Error(`输出文件已存在，拒绝覆盖：${output}`)
      await fs.mkdir(path.dirname(output), { recursive: true })
      const validatedOutput = await validatePath(output, workspaceRoot)
      staging = await fs.mkdtemp(path.join(path.dirname(validatedOutput), '.vectcut-record-'))
      const webm = path.join(staging, 'capture.webm')
      const mp4 = path.join(staging, 'capture.mp4')
      win?.on('resize', onWindowChange)
      win?.on('hide', onWindowChange)
      win?.on('minimize', onWindowChange)
      host.on('destroyed', onWindowChange)
      target.webContents.on('destroyed', onWindowChange)
      guardTimer = setInterval(() => {
        if (!recording.region || checking) return
        checking = true
        void recordingGuardFailure(recording).then(reason => { if (reason) invalidate(reason) }, () => invalidate()).finally(() => { checking = false })
      }, 100)
      await checkPane()
      const { bytes } = await command(target, 'record', { from, to, fps, rate, lease }, Math.max(COMMAND_TIMEOUT_MS, ((to - from) * 1000) / rate + 30_000), captureSignal)
      if (foregroundOnly) await requireForeground(target)
      const failure = recording.region && recording.granted ? await recordingGuardFailure(recording) : '录屏来源未就绪'
      if (failure) invalidate(failure)
      captureSignal.throwIfAborted()
      clearInterval(guardTimer)
      guardTimer = undefined
      captureFinished = true
      win?.removeListener('resize', onWindowChange)
      win?.removeListener('hide', onWindowChange)
      win?.removeListener('minimize', onWindowChange)
      await stopRecordingGuard(recording)
      await fs.writeFile(webm, Buffer.from(bytes))
      const probe = await execute(path.join(path.dirname(resolveFfmpegPath()), 'ffprobe'), [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', webm
      ], { signal: outputSignal, windowsHide: true, timeout: 60_000 })
      const [videoWidth, videoHeight] = String(probe.stdout).trim().split(',').map(Number)
      const { x, y, width, height, viewportWidth, viewportHeight } = recording.region!
      if (!(videoWidth > 0 && videoHeight > 0 && viewportWidth > 0 && viewportHeight > 0)) throw new Error('无法确定录屏裁切区域')
      const scaleX = videoWidth / viewportWidth
      const scaleY = videoHeight / viewportHeight
      const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2)
      const cropWidth = even(Math.min(width * scaleX, videoWidth))
      const cropHeight = even(Math.min(height * scaleY, videoHeight))
      const cropX = Math.max(0, Math.min(Math.round(x * scaleX), videoWidth - cropWidth))
      const cropY = Math.max(0, Math.min(Math.round(y * scaleY), videoHeight - cropHeight))
      await execute(resolveFfmpegPath(), [
        '-v', 'error', '-i', webm, '-vf', `crop=${cropWidth}:${cropHeight}:${cropX}:${cropY}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', mp4
      ], { signal: outputSignal, windowsHide: true, timeout: Math.max(5 * 60_000, ((to - from) * 1000) / rate), maxBuffer: 4 * 1024 * 1024 })
      const stat = await fs.stat(mp4)
      if (!stat.size) throw new Error('录屏输出为空')
      outputSignal?.throwIfAborted()
      await fs.link(mp4, validatedOutput)
      return { file: validatedOutput, bytes: stat.size, from, to, rate }
    } catch (error) {
      logger.warn('剪辑工程预览录屏失败', { error: String(error) })
      throw error
    } finally {
      if (guardTimer) clearInterval(guardTimer)
      win?.removeListener('resize', onWindowChange)
      win?.removeListener('hide', onWindowChange)
      win?.removeListener('minimize', onWindowChange)
      host.removeListener('destroyed', onWindowChange)
      if (!target.webContents.isDestroyed()) target.webContents.removeListener('destroyed', onWindowChange)
      recordings.delete(host.id)
      await stopRecordingGuard(recording)
      if (staging) await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }, signal)
}
