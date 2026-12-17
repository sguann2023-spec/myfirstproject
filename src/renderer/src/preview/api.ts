import type { ComponentType } from 'react'

import { toFrames, type PreviewNode, type PreviewScene } from '@shared/previewScene'

import {
  collectLocalPaths,
  collectLocalPathsFromValue,
  markFailedPath,
  preloadLocalPaths,
  registerStaticFiles,
  resolveMediaUrl
} from './media'
import { ensureReady } from './ready'
import {
  beginMessageBatch,
  commitMessageBatch,
  describeError,
  messageStore,
  playerRef,
  pushError,
  snapshotStore
} from './store'

export type PreviewStageRect = {
  x: number
  y: number
  width: number
  height: number
  /** 舞台当前相对合成尺寸的缩放（自适应面板后的值）。 */
  scale: number
  devicePixelRatio: number
}

export type PreviewApiContract = {
  setScene(
    bundle: string | null,
    scene: PreviewScene
  ): Promise<{
    errors: string[]
    warnings: string[]
    fps: number
    duration_in_frames: number
    width: number
    height: number
  }>
  seek(frame: number): Promise<void>
  ensureReady(timeoutMs: number): Promise<{ ok: boolean; pending: string[] }>
  getStageRect(): PreviewStageRect | null
  getState(): {
    ready: boolean
    width: number
    height: number
    fps: number
    durationInFrames: number
    frame: number
    errors: string[]
    warnings: string[]
  }
}

let bundleUrl: string | null = null

const loadBundleComponent = async (bundle: string): Promise<ComponentType<any>> => {
  if (bundleUrl) URL.revokeObjectURL(bundleUrl)
  const url = URL.createObjectURL(new Blob([bundle], { type: 'text/javascript' }))
  bundleUrl = url

  const module = (await import(/* @vite-ignore */ url)) as { default?: unknown }
  const component = module.default
  if (typeof component !== 'function') {
    throw new Error('code must default-export a React component')
  }
  return component as ComponentType<any>
}

const resolveNode = async (node: PreviewNode): Promise<PreviewNode> => {
  if (node.kind === 'text') return node
  try {
    const src = await resolveMediaUrl(node.src)
    return { ...node, src } as PreviewNode
  } catch (error) {
    markFailedPath(node.src)
    pushError(`node ${node.id}: failed to load ${node.src}: ${describeError(error)}`)
    return node
  }
}

const setScene = async (bundle: string | null, scene: PreviewScene) => {
  beginMessageBatch()
  try {
    await registerStaticFiles(scene.static_files)
    await preloadLocalPaths([...collectLocalPaths(bundle ?? ''), ...collectLocalPathsFromValue(scene.props)])
    // 放在 preloadLocalPaths 之后：它会清空失败记录，节点失败要留在新场景里。
    const nodes = await Promise.all(scene.nodes.map(resolveNode))

    let component: ComponentType<any> | null = null
    if (bundle) {
      try {
        component = await loadBundleComponent(bundle)
      } catch (error) {
        pushError(`Failed to evaluate code: ${describeError(error)}`)
      }
    }

    const durationInFrames = Math.max(1, toFrames(scene.duration_sec, scene.fps))
    const previous = snapshotStore.get()
    snapshotStore.set({
      revision: previous.revision + 1,
      width: scene.width,
      height: scene.height,
      fps: scene.fps,
      durationInFrames,
      frame: 0,
      nodes,
      component,
      inputProps: {
        fps: scene.fps,
        width: scene.width,
        height: scene.height,
        durationInFrames,
        nodes,
        ...(scene.props ?? {})
      }
    })
    commitMessageBatch()

    const messages = messageStore.get()
    return {
      errors: messages.errors,
      warnings: messages.warnings,
      fps: scene.fps,
      duration_in_frames: durationInFrames,
      width: scene.width,
      height: scene.height
    }
  } catch (error) {
    commitMessageBatch()
    throw error
  }
}

const seek = async (frame: number) => {
  const snapshot = snapshotStore.get()
  const clamped = Math.min(Math.max(0, Math.round(frame)), Math.max(0, snapshot.durationInFrames - 1))
  snapshotStore.set({ ...snapshot, frame: clamped })
  playerRef.current?.seekTo(clamped)
}

const getState = () => {
  const snapshot = snapshotStore.get()
  const messages = messageStore.get()
  return {
    ready: snapshot.revision > 0,
    width: snapshot.width,
    height: snapshot.height,
    fps: snapshot.fps,
    durationInFrames: snapshot.durationInFrames,
    frame: snapshot.frame,
    errors: messages.errors,
    warnings: messages.warnings
  }
}

/** 舞台在页面里的实际矩形（CSS 像素），主进程按它裁剪截图，不会截到面板外。 */
const getStageRect = (): PreviewStageRect | null => {
  const element = document.getElementById('preview-stage')
  if (!element) return null
  const rect = element.getBoundingClientRect()
  const { width } = snapshotStore.get()
  if (rect.width <= 0 || rect.height <= 0 || width <= 0) return null
  return {
    x: rect.left + window.scrollX,
    y: rect.top + window.scrollY,
    width: rect.width,
    height: rect.height,
    scale: rect.width / width,
    devicePixelRatio: window.devicePixelRatio || 1
  }
}

export const installPreviewApi = () => {
  window.addEventListener('error', (event) => {
    pushError(`${event.message} (${event.filename}:${event.lineno})`)
  })
  window.addEventListener('unhandledrejection', (event) => {
    pushError(`Unhandled rejection: ${describeError(event.reason)}`)
  })

  const api: PreviewApiContract = { setScene, seek, ensureReady, getStageRect, getState }
  ;(window as unknown as { __preview?: PreviewApiContract }).__preview = api
}
