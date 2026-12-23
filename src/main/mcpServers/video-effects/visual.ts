import type { CSSProperties } from 'react'

export type EffectSample<Kind> = {
  kind: Kind
  uid: string
  strength: number
  time: number
  width: number
  height: number
}

export const FILL: CSSProperties = { position: 'absolute', inset: 0 }
export const TAU = Math.PI * 2
export const fract = (value: number) => value - Math.floor(value)
export const clamp01 = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
export const wave = (time: number, hz: number, phase = 0) => Math.sin(TAU * (time * hz + phase))

/** Stable in random-access renders and independent of the order in which clips are mounted. */
export function noise(seed: number, channel: number) {
  let n = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(channel + 3, 0x85ebca77)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 0x100000000
}

export const indices = (count: number) => Array.from({ length: count }, (_, index) => index)

export function curve(t: number, ...keys: [number, number][]) {
  for (let i = 1; i < keys.length; i++) {
    const [x, a] = keys[i - 1]
    const [y, b] = keys[i]
    if (t <= y) return a + (b - a) * clamp01((t - x) / (y - x))
  }
  return keys[keys.length - 1][1]
}

// Center scale and shutter width inferred from the mirrored source edges.
export function radialMotion(progress: number): [number, number] {
  const t = progress * 90
  return [
    curve(t, [0, .4035], [4, .544], [8, .661], [11, .738], [14, .794], [16, .825], [22, .905], [27, .945], [33, .978], [39, .991], [45, .998], [50, 1]),
    curve(t, [0, .095], [4, .102], [11, .124], [14, .138], [22, .128], [27, .105], [33, .096], [39, .065], [45, .049], [54, .017], [59, 0])
  ]
}
