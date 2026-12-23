import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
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
const harnessRoot = process.env.VECTCUT_PREVIEW_HARNESS_DIR || path.join(process.cwd(), 'out/harness-react')
const rendererRoot = process.env.VECTCUT_PREVIEW_HARNESS_DIR || path.join(process.cwd(), 'out/renderer')

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json' }

async function main() {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-react-')))
  const clip = path.join(workspace, 'source.mp4')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=lime:s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=700:sample_rate=48000:duration=6',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-map', '3:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', clip])

  const server = new VectCutProjectServer(workspace, 'harness-session')
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const dataFrom = (result: any) => {
    const payload = JSON.parse(result.content[0].text)
    if (!payload.success) throw new Error(payload.error)
    return payload.output
  }
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await handlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
    const payload = JSON.parse(result.content[0].text)
    if (!payload.success) throw new Error(`${name}: ${payload.error}`)
    return payload.output
  }
  await call('create_project', { project_id: 'react', width: 640, height: 360, name: '真实组件预览' })
  const firstVideo = await call('add_video', { project_id: 'react', video_url: clip, start: 2.2, end: 3.2, target_start: 0 })
  const secondVideo = await call('add_video', { project_id: 'react', video_url: clip, start: 4.2, end: 5.8, target_start: 1, speed: 2 })
  await call('add_video', { project_id: 'react', video_url: clip, start: 0.1, end: 1.9, target_start: 1.8 })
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
  const benchmarkProject = process.env.VECTCUT_PREVIEW_BENCHMARK_PROJECT
  if (benchmarkProject) await fs.copyFile(benchmarkProject, projectFile)
  if (benchmarkProject) {
    const times = [0.6, 1.7, 3.2, 6.2, 7.3, 10.6, 13.4, 18.6, 20.7, 25.4]
    const stillStarted = performance.now()
    const result = await handlers.get('tools/call')({ method: 'tools/call', params: { name: 'capture_project_preview', arguments: { project_id: 'react', times } } }, {})
    const stillMs = Math.round(performance.now() - stillStarted)
    assert.equal(dataFrom(result).source, 'offscreen')
    const images = result.content.filter(item => item.type === 'image')
    assert.equal(images.length, times.length)
    for (const [index, image] of images.entries()) await fs.writeFile(path.join(workspace, `offscreen-${times[index]}.jpg`), Buffer.from(image.data, 'base64'))
    const clipStarted = performance.now()
    const clip = await call('record_project_preview', { project_id: 'react', from: 17.5, to: 20.5, output_path: 'previews/offscreen-talking-head.mp4' })
    const clipMs = Math.round(performance.now() - clipStarted)
    assert.equal(clip.source, 'offscreen')
    assert.equal(BrowserWindow.getAllWindows().length, 0)
    console.log('offscreen benchmark', JSON.stringify({ count: images.length, stillMs, clipMs, clip, workspace }))
    return
  }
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
          ? path.join(rendererRoot, process.env.VECTCUT_PREVIEW_HARNESS_DIR ? 'guest.html' : 'index.html')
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
  let frames: { time: number; jpeg: Buffer }[]
  try {
    const started = performance.now()
    frames = await capturePreviewFrames(projectFile, workspace, 'smoke-session', [0, 29 / 30, 1, 1.5, 1.8, 2.5, 0, 0])
    console.log('split seek batch ms', Math.round(performance.now() - started))
  } catch (error) {
    console.log('settle debug on fail', JSON.stringify(await guest!.executeJavaScript('({ debug: window.__vectcutSettleDebug || null, visibility: document.visibilityState })')))
    throw error
  }
  for (const frame of frames) {
    const file = path.join(workspace, `frame-${frame.time}.jpg`)
    await fs.writeFile(file, frame.jpeg)
    console.log('frame', frame.time, frame.jpeg.byteLength, file)
  }
  // mac 上 guest.capturePage 会抓黑帧：截图必须互不相同且不是纯黑。
  const lumaOf = (bitmap: Buffer) => {
    let sum = 0
    for (let i = 0; i < bitmap.length; i += 4) sum += (bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3
    return Math.round(sum / (bitmap.length / 4))
  }
  const luma = frames.map((frame) => lumaOf(nativeImage.createFromBuffer(frame.jpeg).toBitmap()))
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
  // AI 视角的操控与录屏：走 MCP tools/call，证明 agent 不只靠截图。
  console.log('mcp seek', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'seek', time: 0.5 })))
  console.log('mcp play', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'play' })))
  await new Promise((resolve) => setTimeout(resolve, 600))
  const mcpState = await call('control_project_preview', { project_id: 'react', action: 'state' })
  console.log('mcp state', JSON.stringify(mcpState))
  if (!mcpState.playing || mcpState.cursor <= 0.5) throw new Error('MCP play 后状态没有前进')
  console.log('mcp rate', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'rate', rate: 2 })))
  console.log('mcp pause', JSON.stringify(await call('control_project_preview', { project_id: 'react', action: 'pause' })))
  const focusHost = async () => {
    if (process.platform === 'darwin' && !host.isFocused()) app.focus({ steal: true })
    host.focus()
    for (let attempt = 0; !host.isFocused(); attempt++) {
      assert.ok(attempt < 40, 'Electron harness could not focus its own test window')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  await focusHost()
  assert.equal((await call('capture_project_preview', { project_id: 'react', time: 0.5 })).source, 'window')
  await focusHost()
  const mcpRecorded = await call('record_project_preview', { project_id: 'react', from: 0, to: 1, fps: 15, output_path: 'exports/mcp-record.mp4' })
  assert.equal(mcpRecorded.source, 'window')
  console.log('mcp recorded', JSON.stringify(mcpRecorded))
  const recorded = await recordPreview(projectFile, workspace, 'smoke-session', { from: 0.6, to: 3, fps: 15, rate: 1, outputPath: 'exports/clip.mp4' })
  console.log('recorded', JSON.stringify(recorded))
  const probe = path.join(workspace, 'record-frame.jpeg')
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
    if (Math.abs(recordBitmap[i] - 205) < 40 && Math.abs(recordBitmap[i + 1] - 193) < 40 && Math.abs(recordBitmap[i + 2] - 2) < 40) teal++
  }
  console.log('record teal pixels', teal)
  if (teal < 50) throw new Error('录屏没带上播放条/轨道，pane 裁切失效')
  for (const [i, color] of ['green', 'green', 'blue', 'blue', 'red', 'red', 'green', 'green'].entries()) {
    const image = nativeImage.createFromBuffer(frames[i].jpeg)
    const { width, height } = image.getSize()
    const bitmap = image.toBitmap()
    const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
    const [b, g, r] = bitmap.subarray(center, center + 3)
    const dominant = Object.entries({ blue: b, green: g, red: r }).sort((a, b) => b[1] - a[1])[0]
    assert.ok(dominant[0] === color && dominant[1] > 100, `wrong source at ${frames[i].time}: ${[r, g, b]}`)
  }
  assert.ok(luma.every(value => value >= 8), '截图是黑帧')
  const audio = execFileSync(ffmpeg, ['-v', 'error', '-i', recorded.file, '-map', '0:a:0', '-f', 's16le', '-t', '1', '-'])
  assert.ok(audio.some((_, i) => i % 2 === 0 && Math.abs(audio.readInt16LE(i)) > 100), '录屏没有工程原声')

  const pendingCapture = recordPreview(projectFile, workspace, 'smoke-session', { from: 0.6, to: 3.4, fps: 15, rate: 1, outputPath: 'exports/invalidated.mp4' })
  const rejected = assert.rejects(pendingCapture, /预览区域发生变化/)
  for (let attempt = 0; ; attempt++) {
    if (await host.webContents.executeJavaScript('window.__vectcutRecordingGuards?.size > 0')) break
    assert.ok(attempt < 120, '录屏没有进入采集阶段')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  await host.webContents.executeJavaScript(`(() => {
    const pane = document.querySelector('.chat-project-preview-tab');
    pane.style.visibility = 'hidden';
  })()`)
  await rejected
  await assert.rejects(fs.access(path.join(workspace, 'exports/invalidated.mp4')), { code: 'ENOENT' })
  await host.webContents.executeJavaScript(`document.querySelector('.chat-project-preview-tab').style.visibility = ''`)
  await recordPreview(projectFile, workspace, 'smoke-session', { from: 1, to: 2, fps: 15, rate: 1, outputPath: 'exports/retry.mp4' })
  await focusHost()
  const sendsBefore = previewSends
  const pendingHybrid = call('record_project_preview', { project_id: 'react', from: 0.6, to: 3.4, fps: 15, output_path: 'exports/fallback.mp4' })
  for (let attempt = 0; ; attempt++) {
    if (await host.webContents.executeJavaScript('window.__vectcutRecordingGuards?.size > 0')) break
    assert.ok(attempt < 120, '自动录屏没有进入窗口采集阶段')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  await host.webContents.executeJavaScript(`void (document.querySelector('.chat-project-preview-tab').style.visibility = 'hidden')`)
  const fallback = await pendingHybrid
  assert.equal(fallback.source, 'offscreen')
  assert.equal((await call('capture_project_preview', { project_id: 'react', time: 1.5 })).source, 'offscreen')
  assert.equal(previewSends, sendsBefore, '后台采集不应激活预览标签页')
  await host.webContents.executeJavaScript(`void (document.querySelector('.chat-project-preview-tab').style.visibility = '')`)
  console.log('hybrid preview kept the hidden pane inactive')
  await guest!.executeJavaScript(`(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'seeking');
    window.__restoreSeek = () => Object.defineProperty(HTMLMediaElement.prototype, 'seeking', descriptor);
    Object.defineProperty(HTMLMediaElement.prototype, 'seeking', { ...descriptor, get: () => true });
  })()`)
  const timeoutStarted = performance.now()
  try {
    await assert.rejects(capturePreviewFrames(projectFile, workspace, 'smoke-session', [0.7]), /预览素材 seek 超时/)
    assert.ok(performance.now() - timeoutStarted < 11_000, '真正 seek 超时不应再等待第二轮')
  } finally { await guest!.executeJavaScript('void window.__restoreSeek()') }
  await capturePreviewFrames(projectFile, workspace, 'smoke-session', [0.7])
  console.log('recording isolation and seek timeout regressions passed')
  // Legacy projects can retain old transition IDs even when the preset catalog is unpublished.
  await new ProjectStore(workspace).transact('react', undefined, (project) => {
    const clips = project.tracks.find(track => track.type === 'video')!.segments
    clips.find(segment => segment.material_id === secondVideo.material_id)!.transition_in = {
      id: 'cross-dissolve', duration: 0.4,
      from_segment_id: clips.find(segment => segment.material_id === firstVideo.material_id)!.id
    }
  })
  const revision = (await fs.stat(projectFile)).mtimeMs
  for (let attempt = 0; ; attempt++) {
    const active = await guest!.executeJavaScript(`document.querySelectorAll('[data-vectcut-transition-picture]').length`)
    if (active) break
    await capturePreviewFrames(projectFile, workspace, 'smoke-session', [1])
    assert.ok(attempt < 6, `转场工程未刷新 (${revision})`)
    await new Promise(resolve => setTimeout(resolve, 350))
  }
  const [transition] = await capturePreviewFrames(projectFile, workspace, 'smoke-session', [1])
  const transitionImage = nativeImage.createFromBuffer(transition.jpeg)
  const transitionSize = transitionImage.getSize()
  const transitionCenter = (Math.floor(transitionSize.height * 0.7) * transitionSize.width + Math.floor(transitionSize.width / 2)) * 4
  const [transitionBlue, transitionGreen, transitionRed] = transitionImage.toBitmap().subarray(transitionCenter, transitionCenter + 3)
  assert.ok(transitionBlue > 90 && transitionGreen > 90 && Math.min(transitionBlue, transitionGreen) - transitionRed > 35, `转场中应同时出现两个素材画面：${[transitionRed, transitionGreen, transitionBlue]}`)
  console.log('live transition seek passed')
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
  await fs.writeFile(path.join(workspace, 'host-ui.png'), shot.toPNG())
  console.log('host screenshot', path.join(workspace, 'host-ui.png'))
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