import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage, webContents } from 'electron'

import VectCutProjectServer from '../src/main/mcpServers/vectcut-project'
import { ProjectStore } from '../src/main/mcpServers/vectcut-project/store'
import { windowService } from '../src/main/services/WindowService'
import { requestPreviewTab, openProjectPreview, capturePreviewFrames, showPreviewTab, recordPreview } from '../src/main/mcpServers/vectcut-project/previewTab'

const ffmpeg = path.join(process.cwd(), 'resources/ffmpeg', process.platform, process.arch, 'ffmpeg')
const rendererRoot = path.join(process.cwd(), 'out/renderer')
const harnessRoot = path.join(process.cwd(), 'out/harness-react')

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json' }

async function main() {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-react-')))
  const clip = path.join(workspace, 'source.mp4')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', '-y', clip])

  const server = new VectCutProjectServer(workspace, 'harness-session')
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await handlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
    const payload = JSON.parse(result.content[0].text)
    if (!payload.success) throw new Error(`${name}: ${payload.error}`)
    return payload.output
  }
  await call('create_project', { project_id: 'react', width: 640, height: 360, name: '真实组件预览' })
  await call('add_video', { project_id: 'react', video_url: clip, start: 0, end: 4 })
  const fonts = await call('list_project_fonts', {})
  const cjk = fonts.fonts.find((item) => item.supports_cjk) || fonts.fonts[0]
  console.log('font', cjk.id, cjk.family)
  const text = await call('add_text', { project_id: 'react', text: '你好vectcut', font_id: cjk.id, font_size: 8, start: 0, end: 3 })
  console.log('text', JSON.stringify(text).slice(0, 200))
  await call('add_video_keyframe', {
    project_id: 'react', material_id: text.material_id,
    property_types: ['uniform_scale', 'alpha', 'uniform_scale', 'uniform_scale'],
    times: [0, 0.5, 0.35, 0.2], values: [0.6, 1, 1.25, 0.9]
  })
  const projectFile = new ProjectStore(workspace).projectPath('react')
  const code = await call('add_code_layer', {
    project_id: 'react',
    name: '代码动效',
    code: `import { AbsoluteFill, useCurrentFrame, interpolate } from 'remotion';
export default function Badge() {
  const frame = useCurrentFrame();
  const scale = interpolate(frame, [0, 15, 30], [0.5, 1.2, 1]);
  return <AbsoluteFill style={{ alignItems: 'flex-end', justifyContent: 'flex-start', display: 'flex' }}>
    <div style={{ margin: 24, padding: 12, backgroundColor: '#FFD93D', color: '#000', fontSize: 28, fontFamily: 'sans-serif', transform: 'scale(' + scale + ')' }}>CODE LIVE</div>
  </AbsoluteFill>;
}`,
    start: 0, end: 4
  })
  console.log('code layer', code.material_id, code.track_name)
  const ticket = await requestPreviewTab(projectFile, workspace)

  // 同一个 URL：带 view 参数给 guest 用真实渲染器入口，不带给宿主用 React 组件页。
  const server2 = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    try {
      let file: string
      if (url.pathname === '/hang') return
      if (url.pathname.startsWith('/harness/')) file = path.join(harnessRoot, url.pathname.slice('/harness/'.length))
      else if (url.pathname === '/' || url.pathname === '/index.html') {
        file = url.searchParams.get('view') === 'vectcut-project-preview'
          ? path.join(rendererRoot, 'index.html')
          : path.join(harnessRoot, 'host.html')
      } else file = path.join(rendererRoot, url.pathname)
      const body = await fs.readFile(file)
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve))
  const port = (server2.address() as any).port
  const base = `http://127.0.0.1:${port}/index.html`

  const host = new BrowserWindow({
    width: 1000, height: 700, show: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true }
  })
  ;(windowService as any).getMainWindow = () => host
  ;(windowService as any).setupContextMenu(host)
  let previewSends = 0
  const originalSend = host.webContents.send.bind(host.webContents)
  host.webContents.send = ((channel: string, ...args: unknown[]) => {
    if (channel === 'app:project-preview-tab') previewSends += 1
    return originalSend(channel, ...args)
  }) as typeof host.webContents.send
  // guest 冷启动期间重复开页只应发一次消息，否则预览面板会被反复重挂载。
  await showPreviewTab(projectFile, workspace, 'harness-session')
  await showPreviewTab(projectFile, workspace, 'harness-session')
  console.log('preview tab sends (expect 1)', previewSends)
  host.webContents.on('console-message', (_e, _level, message) => console.log('HOST', message))
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
      contents.on('console-message', (_ev, _l, message) => console.log('GUEST', message))
      contents.on('did-fail-load', (_ev, code, desc, url) => console.log('GUEST FAIL', code, desc, url))
    }
  })

  await host.loadURL(`${base}?token=${encodeURIComponent(ticket.token)}`)
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && !webContents.getAllWebContents().some((item) => item.getURL().includes('view=vectcut-project-preview'))) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const guest = webContents.getAllWebContents().find((item) => item.getURL().includes('view=vectcut-project-preview'))
  console.log('guest url', guest?.getURL())
  if (!guest) {
    console.log('host html', await host.webContents.executeJavaScript('document.body.innerHTML.slice(0, 800)'))
    throw new Error('guest 未创建')
  }
  // 回归 dev 现场：同屏挂一个永远不就绪的 webview（getWebContentsId 会 throw），截图仍要成功。
  await host.webContents.executeJavaScript(`(() => {
    const w = document.createElement('webview')
    w.setAttribute('src', 'http://127.0.0.1:${port}/hang')
    w.style.cssText = 'position:fixed;left:0;bottom:0;width:10px;height:10px'
    document.body.appendChild(w)
  })()`)
  const size = await openProjectPreview(projectFile, workspace, 'smoke-session')
  console.log('open size', size)
  let frames: { time: number; png: Buffer }[]
  try {
    frames = await capturePreviewFrames(projectFile, workspace, 'smoke-session', [0.05, 0.25, 1.5])
  } catch (error) {
    console.log('settle debug on fail', JSON.stringify(await guest!.executeJavaScript('({ debug: window.__vectcutSettleDebug || null, visibility: document.visibilityState })')))
    throw error
  }
  for (const frame of frames) {
    const file = path.join(workspace, `frame-${frame.time}.png`)
    await fs.writeFile(file, frame.png)
    console.log('frame', frame.time, frame.png.byteLength, file)
  }
  // mac 上 guest.capturePage 会抓黑帧：截图必须互不相同且不是纯黑。
  const lumaOf = (bitmap: Buffer) => {
    let sum = 0
    for (let i = 0; i < bitmap.length; i += 4) sum += (bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3
    return Math.round(sum / (bitmap.length / 4))
  }
  const luma = frames.map((frame) => lumaOf(nativeImage.createFromBuffer(frame.png).toBitmap()))
  console.log('frame luma', JSON.stringify(luma))
  console.log('settle debug', JSON.stringify(await guest!.executeJavaScript('window.__vectcutSettleDebug || null')))
  const fullShot = await host.webContents.capturePage()
  console.log('host full luma', lumaOf(fullShot.toBitmap()))
  const rectInfo = await host.webContents.executeJavaScript(`(() => { const el = [...document.querySelectorAll('webview')].find((n) => { try { return n.getWebContentsId && n.getWebContentsId() === ${guest!.id} } catch { return false } }); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } })()`)
  console.log('webview rect', JSON.stringify(rectInfo))
  if (rectInfo) {
    const crop = await host.webContents.capturePage({ x: Math.round(rectInfo.x), y: Math.round(rectInfo.y), width: Math.round(rectInfo.w), height: Math.round(rectInfo.h) })
    console.log('host crop luma', lumaOf(crop.toBitmap()))
  }
  const exported = await call('export_project_video', { project_id: 'react', output_path: 'exports/final.mp4' })
  console.log('exported', JSON.stringify(exported))
  // AI 视角的操控与录屏：走 MCP tools/call，证明 agent 不只靠截图。
  console.log('mcp seek', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'seek', time: 0.5 })))
  console.log('mcp play', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'play' })))
  await new Promise((resolve) => setTimeout(resolve, 600))
  const mcpState = await call('control_project_preview', { project_id: 'react', action: 'state' })
  console.log('mcp state', JSON.stringify(mcpState))
  if (!mcpState.playing || mcpState.cursor <= 0.5) throw new Error('MCP play 后状态没有前进')
  console.log('mcp rate', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'rate', rate: 2 })))
  console.log('mcp pause', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'pause' })))
  const mcpRecorded = await call('record_project_preview', { project_id: 'react', from: 0, to: 1, fps: 15, output_path: 'exports/mcp-record.mp4' })
  console.log('mcp recorded', JSON.stringify(mcpRecorded))
  const recorded = await recordPreview(projectFile, workspace, 'smoke-session', { from: 0, to: 1, fps: 15, outputPath: 'exports/clip.mp4' })
  console.log('recorded', JSON.stringify(recorded))
  const probe = path.join(workspace, 'record-frame.png')
  execFileSync(ffmpeg, ['-v', 'error', '-i', recorded.file, '-frames:v', '1', '-y', probe])
  const recordBitmap = nativeImage.createFromPath(probe).toBitmap()
  let recordSum = 0
  for (let i = 0; i < recordBitmap.length; i += 4) recordSum += (recordBitmap[i] + recordBitmap[i + 1] + recordBitmap[i + 2]) / 3
  const recordLuma = Math.round(recordSum / (recordBitmap.length / 4))
  console.log('record luma', recordLuma)
  if (recordLuma < 8) throw new Error('录屏是黑帧，frame 捕获路径失效')
  // 录屏要带播放条/轨道：状态栏当前时刻与频谱表是 #02c1cd，裁切正确才扫得到青色像素。
  let teal = 0
  for (let i = 0; i < recordBitmap.length; i += 4) {
    if (Math.abs(recordBitmap[i] - 2) < 40 && Math.abs(recordBitmap[i + 1] - 193) < 40 && Math.abs(recordBitmap[i + 2] - 205) < 40) teal++
  }
  console.log('record teal pixels', teal)
  if (teal < 50) throw new Error('录屏没带上播放条/轨道，pane 裁切失效')
  if (new Set(frames.map((frame) => frame.png.toString('base64'))).size < frames.length) throw new Error('截图帧完全相同，seek 没生效')
  if (luma.some((value) => value < 8)) throw new Error('截图是黑帧，guest 截图路径失效')
  const guestDiag = await guest!.executeJavaScript(`(() => ({
    scripts: [...document.querySelectorAll('script[src]')].map((s) => s.src).filter((s) => s.includes('code-')),
    globals: Object.keys(window).filter((k) => k.startsWith('__vectcutCode')),
    badge: [...document.querySelectorAll('div')].some((d) => d.textContent === 'CODE LIVE'),
    bridge: typeof window.__vectcutProjectBridge
  }))()`)
  console.log('guest diag', JSON.stringify(guestDiag))

  // 宿主播放条 + 轨道：走真实 IPC，验证播放/倍速/暂停/seek 和轨道 DOM。
  const hostCall = (expression: string) => host.webContents.executeJavaScript(expression, true)
  const token = ticket.token
  const status = () => hostCall(`window.ipc.invoke('vectcut-project:preview-status', { token: '${token}' }).then(r => ({ ready: r.state.ready, playing: r.state.playing, cursor: r.state.cursor, rate: r.state.rate, duration: r.state.duration, tracks: r.project.tracks.length, media: Object.keys(r.media).length }))`)
  const control = (type: string, args = {}) => hostCall(`window.ipc.invoke('vectcut-project:preview-control', { token: '${token}', type: '${type}', ...${JSON.stringify(args)} })`)
  console.log('status', JSON.stringify(await status()))
  console.log('dom', JSON.stringify(await hostCall(`({ bar: !!document.querySelector('.chat-project-preview__bar'), rows: document.querySelectorAll('.timeline-editor-edit-row').length, actions: document.querySelectorAll('.pinned-draft-track-view__action').length, cursor: !!document.querySelector('.timeline-editor-cursor') })`)))
  await control('play')
  await new Promise((resolve) => setTimeout(resolve, 600))
  console.log('playing', JSON.stringify(await status()))
  await control('rate', { rate: 2 })
  console.log('rate', JSON.stringify(await status()))
  await control('pause')
  await control('seek', { time: 1 })
  console.log('seeked', JSON.stringify(await status()))
  const cursorLeft = () => hostCall(`(() => { const el = document.querySelector('.timeline-editor-cursor'); if (!el) return 'none'; let node = el; const out = []; for (let i = 0; i < 4 && node; i++) { out.push({ cls: String(node.className).slice(0, 40), style: node.getAttribute('style') }); node = node.parentElement } return JSON.stringify(out) })()`)
  console.log('cursor left after seek 1s', await cursorLeft())
  await control('play')
  await new Promise((resolve) => setTimeout(resolve, 700))
  console.log('cursor left while playing', await cursorLeft(), JSON.stringify(await status()))
  await control('pause')

  // 轨道对人只读：点刻度不 seek，捏合不缩放，光标仍与片段对齐。
  await control('seek', { time: 1 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const beforeClick = await status()
  const clicked = await hostCall(`(() => {
    const el = document.querySelector('.timeline-editor-time-area-interact')
    if (!el) return 'no-interact'
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + rect.width * 0.8, clientY: rect.top + rect.height / 2 }))
    return 'clicked'
  })()`)
  await new Promise((resolve) => setTimeout(resolve, 400))
  const afterClick = await status()
  console.log('ruler click', clicked, beforeClick.cursor, '->', afterClick.cursor)
  const pinch = await hostCall(`(() => {
    const el = document.querySelector('.timeline-editor-edit-area')
    const event = new WheelEvent('wheel', { ctrlKey: true, deltaY: -240, bubbles: true, cancelable: true })
    el.dispatchEvent(event)
    const style = getComputedStyle(document.querySelector('.timeline-editor-cursor'))
    return { prevented: event.defaultPrevented, cursorPointerEvents: style.pointerEvents, labels: [...document.querySelectorAll('.pinned-draft-track-view__scale-label')].slice(0, 4).map((node) => node.textContent) }
  })()`)
  console.log('pinch', JSON.stringify(pinch))
  const align = await hostCall(`(() => {
    const cursor = document.querySelector('.timeline-editor-cursor').getBoundingClientRect()
    const action = document.querySelector('.timeline-editor-action').getBoundingClientRect()
    return { cursorLeft: Math.round(cursor.left), actionLeft: Math.round(action.left), actionWidth: Math.round(action.width) }
  })()`)
  console.log('align', JSON.stringify(align), 'expect cursorLeft ≈', Math.round(align.actionLeft + align.actionWidth * (afterClick.cursor / afterClick.duration)))

  const shot = await host.webContents.capturePage()
  await fs.writeFile('/tmp/vectcut-host-ui.png', shot.toPNG())
  console.log('host screenshot /tmp/vectcut-host-ui.png')
  console.log('OK')
}

app.whenReady().then(async () => {
  ipcMain.on('electron-store-get-data', (event) => { event.returnValue = {} })
  try {
    await main()
    app.exit(0)
  } catch (error) {
    console.error('FAILED', error)
    app.exit(1)
  }
})