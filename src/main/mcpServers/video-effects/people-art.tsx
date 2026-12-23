import type { ReactNode } from 'react'
import type { PersonRecipe, PersonSample } from './recipe'
import { clamp01, FILL, indices } from './visual'

export type Art = (s: PersonSample) => ReactNode
export type Filter = NonNullable<PersonRecipe['filter']>
export type Point = [number, number]
export type Key = [number, number]

// Local design units are pixels at a 108 px face width. Use an isotropic viewBox
// even on landscape/square clips; the caller supplies the tracked anchor.
export const unit = (s: PersonSample) => Math.min(s.width, s.height) * s.scale / 720
export const frame = (s: PersonSample) => (s.time * 30 + 1e-6) % 90
export function key(t: number, keys: Key[]) {
  for (let i = 1; i < keys.length; i++) {
    const [end, b] = keys[i]
    if (t <= end) {
      const [start, a] = keys[i - 1]
      return a + (b - a) * clamp01((t - start) / (end - start))
    }
  }
  return keys[keys.length - 1][1]
}
export const envelope = (t: number, a: number, b: number, c: number, d: number) =>
  clamp01(Math.min((t - a) / (b - a), (d - t) / (d - c)))

export function canvas(s: PersonSample, art: ReactNode, tilt = 0, overflow?: 'visible') {
  const { width, height, strength, x, y } = s
  if (!art || !(unit(s) > 0) || !(strength > 0)) return null
  return <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} style={{ ...FILL, pointerEvents: 'none', overflow }}>
    <g transform={`translate(${width * x} ${height * y}) rotate(${tilt}) scale(${unit(s)})`} opacity={strength}>
      {art}
    </g>
  </svg>
}

const FACE_TILT = 4
// The layer applies the tracked roll outside the SVG. Level screen-oriented
// details about their own pivots, not the face origin, to retain tracking.
export const faceTilt = (s: PersonSample & { rotation?: number }) => FACE_TILT + (s.rotation ?? 0)

export function face(english: string, tags: string[], art: Art, filter?: Filter, overflow?: 'visible'): PersonRecipe {
  return { english, tags, anchor: 'face', overlay: (s) => canvas(s, art(s), FACE_TILT, overflow), filter }
}
export function body(english: string, tags: string[], art: Art, filter?: Filter): PersonRecipe {
  return { english, tags, anchor: 'body', overlay: (s) => canvas(s, art(s)), filter }
}

// One silhouette is drawn three times: a broad soft emission, a colored
// inner edge and the almost-white hand-drawn tube on top.
export function Neon({ d, color, size, core = '#fff', halo = 1, opacity = 1 }: {
  d: string; color: string; size: number; core?: string; halo?: number; opacity?: number
}) {
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={opacity}>
    <path d={d} stroke={color} strokeWidth={size * 2.7} opacity={0.72} style={{ filter: `blur(${size * halo}px)` }} />
    <path d={d} stroke={color} strokeWidth={size * 1.6} opacity={0.86} style={{ filter: `blur(${size * 0.33}px)` }} />
    <path d={d} stroke={core} strokeWidth={size} />
  </g>
}

export function Gradient({ id, colors, horizontal }: { id: string; colors: string[]; horizontal?: boolean }) {
  return <linearGradient id={id} x1="0" x2={horizontal ? 1 : 0} y1="0" y2={horizontal ? 0 : 1}>
    {colors.map((color, i) => <stop key={i} offset={i / (colors.length - 1)} stopColor={color} />)}
  </linearGradient>
}

export const HEART = 'M0 45C-12 33 -51 12 -51 -15C-51 -42 -19 -55 0 -30C19 -55 51 -42 51 -15C51 12 12 33 0 45Z'
export const SPARK = 'M0 -1Q.1 -.12 .85 0Q.1 .12 0 1Q-.1 .12 -.85 0Q-.1 -.12 0 -1Z'
export const sides = [-1, 1]
export const pathOf = (n: number, point: (t: number) => Point) =>
  'M' + indices(n + 1).map((i) => point(i / n).map((v) => +v.toFixed(2)).join(' ')).join('L')

export function media(s: PersonSample, primitives: ReactNode) {
  return {
    css: `url(#${s.uid})`,
    definition: <filter id={s.uid} x={0} y={0} width={s.width} height={s.height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
      {primitives}
    </filter>
  }
}

export function drawing(width: number, height: number, svg: string) {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg}</svg>`)}`
}

export function curves(s: PersonSample, red: number[], green = red, blue = green) {
  const table = (values: number[]) => values.map((v, i) =>
    (i / (values.length - 1) * (1 - s.strength) + v / 255 * s.strength).toFixed(4)).join(' ')
  return media(s, <feComponentTransfer>
    <feFuncR type="table" tableValues={table(red)} />
    <feFuncG type="table" tableValues={table(green)} />
    <feFuncB type="table" tableValues={table(blue)} />
  </feComponentTransfer>)
}
