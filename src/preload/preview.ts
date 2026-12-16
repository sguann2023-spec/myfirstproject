import { contextBridge, ipcRenderer } from 'electron'

// 预览 webview 是沙箱 guest，沙箱 preload 不能 require 相对文件；import @shared/IpcChannel 会把枚举拆成共享 chunk，
// 加载时直接失败、window.previewApi 整个消失，所以通道名只能内联（与 IpcChannel.Preview_ReadMedia 保持一致）。
const PREVIEW_READ_MEDIA = 'preview:read-media'

const readMedia = async (target: string): Promise<ArrayBuffer> => {
  const data = (await ipcRenderer.invoke(PREVIEW_READ_MEDIA, target)) as Uint8Array
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBufferLike)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

const previewApi = { readMedia }

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('previewApi', previewApi)
} else {
  ;(globalThis as typeof globalThis & { previewApi?: typeof previewApi }).previewApi = previewApi
}
