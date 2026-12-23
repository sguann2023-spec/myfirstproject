import { contextBridge, ipcRenderer } from 'electron'

const INVOKE_CHANNELS = new Set(['vectcut-project:preview-load', 'vectcut-project:preview-revision', 'vectcut-project:preview-record-source', 'app:log-to-main'])
const COMMAND_CHANNEL = 'vectcut-project:preview-command'
const SEND_CHANNELS = new Set(['vectcut-project:preview-reply', 'vectcut-project:preview-reset'])

type Listener = (event: Electron.IpcRendererEvent, ...args: any[]) => void

contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => (
      INVOKE_CHANNELS.has(channel)
        ? ipcRenderer.invoke(channel, ...args)
        : Promise.reject(new Error(`剪辑工程预览不允许调用：${channel}`))
    ),
    send: (channel: string, payload: unknown) => {
      if (SEND_CHANNELS.has(channel)) ipcRenderer.send(channel, payload)
    },
    on: (channel: string, listener: Listener) => {
      if (channel === COMMAND_CHANNEL) ipcRenderer.on(channel, listener)
    },
    removeListener: (channel: string, listener: Listener) => {
      if (channel === COMMAND_CHANNEL) ipcRenderer.removeListener(channel, listener)
    }
  }
})