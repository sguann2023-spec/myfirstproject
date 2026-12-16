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

const push = (key: keyof PreviewMessages, message: string) => {
  const current = messageStore.get()
  if (current[key].includes(message)) return
  messageStore.set({ ...current, [key]: [...current[key], message] })
}

export const pushError = (message: string) => push('errors', message)

export const pushWarning = (message: string) => push('warnings', message)

export const resetMessages = () => messageStore.set({ errors: [], warnings: [] })

export const describeError = (error: unknown): string => {
  if (error instanceof Error) return error.stack || error.message
  return String(error)
}
