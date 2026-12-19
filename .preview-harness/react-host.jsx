import React from 'react'
import { createRoot } from 'react-dom/client'
import ProjectPreviewTab from '../src/components/Chat/ChatShell/ProjectPreviewTab'

const token = new URLSearchParams(window.location.search).get('token') || ''
const { ipcRenderer } = window.require('electron')
window.ipc = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  send: (channel, ...args) => ipcRenderer.send(channel, ...args)
}
// 与 ChatShell 一致：开页后回执，主进程据此停止补推开页消息。
ipcRenderer.send('vectcut-project:preview-tab-opened', { token })
ipcRenderer.on('host-console', () => undefined)

const style = document.createElement('style')
style.textContent = 'html,body,#root{height:100%;margin:0}#root{display:flex}'
document.head.appendChild(style)

createRoot(document.getElementById('root')).render(<ProjectPreviewTab token={token} />)