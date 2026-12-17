import type { PlayerRef } from '@remotion/player'
import type { ComponentType } from 'react'

import type { PreviewNode } from '@shared/previewScene'

export type PreviewSnapshot = {
  /** 每次 setScene 自增，用来重挂 Player。 */
  revision: number
  width: number
  height: number
  fps: number
  durationInFrames: number
  frame: number
  nodes: PreviewNode[]
  component: ComponentType<any> | null
  inputProps: Record<string, unknown>
}

export type PreviewMessages = {
  errors: string[]
  warnings: string[]
}

const createStore = <T>(initial: T) => {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next: T) => {
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

export const snapshotStore = createStore<PreviewSnapshot>({
  revision: 0,
  width: 720,
  height: 1280,
  fps: 30,
  durationInFrames: 120,
  frame: 0,
  nodes: [],
  component: null,
  inputProps: {}
})

export const messageStore = createStore<PreviewMessages>({ errors: [], warnings: [] })

export const playerRef: { current: PlayerRef | null } = { current: null }

let messageBatch: PreviewMessages | null = null

const push = (key: keyof PreviewMessages, message: string) => {
  const current = messageBatch ?? messageStore.get()
  if (current[key].includes(message)) return
  const next = { ...current, [key]: [...current[key], message] }
  if (messageBatch) {
    messageBatch = next
    return
  }
  messageStore.set(next)
}

export const pushError = (message: string) => push('errors', message)

export const pushWarning = (message: string) => push('warnings', message)

/**
 * setScene 准备阶段先把消息攒起来，等新快照一起提交：清空消息会触发仍挂载的旧场景重渲染，
 * 把过期告警重新推回刚清空的消息区。
 */
export const beginMessageBatch = () => {
  messageBatch = { errors: [], warnings: [] }
}

export const commitMessageBatch = () => {
  if (!messageBatch) return
  const next = messageBatch
  messageBatch = null
  messageStore.set(next)
}

export const isMessageBatchOpen = () => messageBatch !== null

export const describeError = (error: unknown): string => {
  if (error instanceof Error) return error.stack || error.message
  return String(error)
}
