import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, webContents } from 'electron'
import { createServer } from 'vite'

import VectCutProjectServer from '../src/main/mcpServers/vectcut-project'
import { ProjectStore } from '../src/main/mcpServers/vectcut-project/store'
import { windowService } from '../src/main/services/WindowService'
import { requestPreviewTab, openProjectPreview, capturePreviewFrames } from '../src/main/mcpServers/vectcut-project/previewTab'

const ffmpeg = path.join(process.cwd(), 'resources/ffmpeg', process.platform, process.arch, 'ffmpeg')
const harnessRoot = path.join(process.cwd(), 'out/harness-react')

async function main() {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-dev-')))
  const clip = path.join(workspace, 'source.mp4')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', '-y', clip])

  const server = new VectCutProjectServer(workspace)
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await handlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
    const payload = JSON.parse(result.content[0].text)
    if (!payload.success) throw new Error(`${name}: ${payload.error}`)
    return payload.output
  }
  await call('create_project', { project_id: 'dev', width: 640, height: 360, name: 'dev 预览' })
  await call('add_video', { project_id: 'dev', video_url: clip, start: 0, end: 4 })
  const projectFile = new ProjectStore(workspace).projectPath('dev')
  const ticket = await requestPreviewTab(projectFile, workspace)

  const config: any = (await import(path.join(process.cwd(), 'electron.vite.config.mjs'))).default
  const rendererConfig = typeof config === 'function' ? config({ command: 'serve', mode: 'development' }).renderer : config.renderer
  const hostPlugin = {
    name: 'harness-host',
    configureServer(devServer: any) {
      devServer.middlewares.use(async (req: any, res: any, next: any) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        if (url.pathname.startsWith('/harness/')) {
          const file = path.join(harnessRoot, url.pathname.slice('/harness/'.length))
          res.setHeader('content-type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
          res.end(await fs.readFile(file))
          return
        }
        if ((url.pathname === '/' || url.pathname === '/index.html') && url.searchParams.get('view') !== 'vectcut-project-preview') {
          res.setHeader('content-type', 'text/html')
          res.end(await fs.readFile(path.join(harnessRoot, 'host.html')))
          return
        }
        next()
      })
    }
  }
  const dev = await createServer({
    ...rendererConfig,
    configFile: false,
    root: path.join(process.cwd(), 'src/renderer'),
    plugins: [...(rendererConfig.plugins || []), hostPlugin],
    server: { port: 5199, host: '127.0.0.1', strictPort: true }
  })
  await dev.listen()
  console.log('dev server up')

  const host = new BrowserWindow({
    width: 1000, height: 700, show: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true }
  })
  ;(windowService as any).getMainWindow = () => host
  ;(windowService as any).setupContextMenu(host)
  host.webContents.on('console-message', (_e, _level, message) => console.log('HOST', message))
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
      contents.on('console-message', (_ev, _l, message) => console.log('GUEST', message))
      contents.on('did-fail-load', (_ev, code, desc, url) => console.log('GUEST FAIL', code, desc, url))
    }
  })

  const started = Date.now()
  await host.loadURL(`http://127.0.0.1:5199/index.html?token=${encodeURIComponent(ticket.token)}`)
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline && !webContents.getAllWebContents().some((item) => item.getURL().includes('view=vectcut-project-preview'))) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const guest = webContents.getAllWebContents().find((item) => item.getURL().includes('view=vectcut-project-preview'))
  console.log('guest url after', Date.now() - started, 'ms', guest?.getURL())
  if (!guest) throw new Error('guest 未创建')
  const size = await openProjectPreview(projectFile, workspace, 'smoke-session')
  console.log('open size', size, 'elapsed', Date.now() - started)
  const frames = await capturePreviewFrames(projectFile, workspace, 'smoke-session', [1])
  console.log('frame bytes', frames[0].png.byteLength)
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