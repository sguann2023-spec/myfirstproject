import type { ReactNode } from 'react'

export type Sample = {
  uid: string
  width: number
  height: number
  strength: number
  /** Effect-local time in seconds and fraction of its active window. */
  time: number
  progress: number
}
export type PersonSample = Sample & { x: number; y: number; scale: number }
type Recipe<T> = {
  english: string
  tags: string[]
  filter?: (sample: T) => { css: string; definition?: ReactNode; transform?: string } | null
  overlay?: (sample: T) => ReactNode
}
export type SceneRecipe = Recipe<Sample>
export type PersonRecipe = Recipe<PersonSample> & { anchor?: 'face' | 'body' | 'screen' }
