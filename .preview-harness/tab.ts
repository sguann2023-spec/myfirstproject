import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, ipcMain, webContents } from 'electron'

import VectCutProjectServer from '../src/main/mcpServers/vectcut-project'
import { ProjectStore } from '../src/main/mcpServers/vectcut-project/store'
import { windowService } from '../src/main/services/WindowService'
import { requestPreviewTab, openProjectPreview, capturePreviewFrames, recordPreview, isPreviewOpen } from '../src/main/mcpServers/vectcut-project/previewTab'

const ffmpeg = path.join(app.getAppPath(), 'resources/ffmpeg', process.platform, process.arch, 'ffmpeg')
let hostWindow: BrowserWindow | undefined
let guestRef: Electron.WebContents | undefined

async function main() {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-tab-')))
  const clip = path.join(workspace, 'source.mp4')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-af', 'volume=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', '-y', clip])

  const server = new VectCutProjectServer(workspace)
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await handlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
    const payload = JSON.parse(result.content[0].text)
    if (!payload.success) throw new Error(`${name}: ${payload.error}`)
    return payload.output
  }
  await call('create_project', { project_id: 'tab', width: 640, height: 360, name: '标签页预览' })
  await call('add_video', { project_id: 'tab', video_url: clip, start: 2, end: 5 })
  const projectFile = new ProjectStore(workspace).projectPath('tab')

  const ticket = await requestPreviewTab(projectFile, workspace)
  console.log('ticket', ticket)

  // 用真实的 WindowService will-attach-webview 分支，只是把「主窗口」换成脚手架窗口。
  const host = new BrowserWindow({
    width: 1000, height: 700, show: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true, webSecurity: false }
  })
  ;(windowService as any).getMainWindow = () => host
  hostWindow = host
  ;(windowService as any).setupContextMenu(host)

  const rendererIndex = path.join(process.cwd(), 'out/renderer/index.html')
  const guestSrc = `${pathToFileURL(rendererIndex).href}?view=vectcut-project-preview&token=${encodeURIComponent(ticket.token)}`
  const hostHtml = path.join(workspace, 'host.html')
  await fs.writeFile(hostHtml, `<!doctype html><meta charset="utf-8"><body style="margin:0">
    <webview id="guest" src="${guestSrc}" style="width:960px;height:540px"></webview>
    <script>
      const { ipcRenderer } = require('electron')
      const guest = document.getElementById('guest')
      guest.addEventListener('console-message', (event) => ipcRenderer.send('harness-console', event.message))
      guest.addEventListener('did-fail-load', (event) => ipcRenderer.send('harness-console', 'did-fail-load ' + event.errorDescription))
      guest.addEventListener('dom-ready', async () => {
        try {
          await ipcRenderer.invoke('vectcut-project:preview-attach', { token: ${JSON.stringify(ticket.token)}, webContentsId: guest.getWebContentsId() })
          ipcRenderer.send('harness-attached', 'ok')
        } catch (error) { ipcRenderer.send('harness-attached', String(error)) }
      })
    </script></body>`)
  const attached = new Promise<string>((resolve) => ipcMain.once('harness-attached', (_e, value) => resolve(value)))
  await host.loadFile(hostHtml)
  const attachResult = await attached
  console.log('attach', attachResult)
  if (attachResult !== 'ok') throw new Error(attachResult)

  console.log('preview open', isPreviewOpen(projectFile))
  const guestContents = webContents.getAllWebContents().find((item) => item.getURL().includes('view=vectcut-project-preview'))
  guestRef = guestContents
  console.log('guest probe install', await guestContents?.executeJavaScript(
    `window.__probe = []; window.electron.ipcRenderer.on('vectcut-project:preview-command', (_e, m) => window.__probe.push(m.type)); JSON.stringify({ bridge: typeof window.electron?.ipcRenderer?.on, url: location.href })`
  ))
  const size = await openProjectPreview(projectFile, workspace, 'smoke-session')
  console.log('open size', size)

  const frames = await capturePreviewFrames(projectFile, workspace, 'smoke-session', [1])
  console.log('frame bytes', frames[0].png.byteLength)

  const output = path.join(workspace, 'previews', 'record.mp4')
  const recording = await recordPreview(projectFile, workspace, 'smoke-session', { from: 0, to: 2, fps: 30, outputPath: output })
  console.log('recording', recording)
  const probe = spawnSync(ffmpeg, ['-hide_banner', '-i', output, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' })
  console.log('probe', String(probe.stderr).split('\n').filter((line) => line.includes('mean_volume') || line.includes('max_volume') || line.includes('Duration') || line.includes('Stream #')).join(' | '))
  console.log('OK')
}

app.whenReady().then(async () => {
  ipcMain.on('electron-store-get-data', (event) => { event.returnValue = {} })
  ipcMain.on('harness-console', (_event, message) => console.log('GUEST', message))
  try {
    await main()
    app.exit(0)
  } catch (error) {
    console.error('FAILED', error)
    try {
      const text = await hostWindow?.webContents.executeJavaScript(
        `document.getElementById('guest').executeJavaScript('document.body.innerText + " | media:" + document.querySelectorAll("video,audio").length')`
      )
      console.error('GUEST DOM', text)
      const probe = await guestRef?.executeJavaScript('JSON.stringify(window.__probe)')
      console.error('GUEST PROBE', probe)
    } catch (dumpError) { console.error('dump failed', String(dumpError)) }
    app.exit(1)
  }
})