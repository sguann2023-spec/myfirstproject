import type { CSSProperties } from 'react'

import type { MediaKind, ReferenceClip, ReferenceKeyframe, ReferenceMotion } from './model'

const mix = (from: number, to: number, p: number) => from + (to - from) * p
const percent = (value: number) => `${value * 100}%`
const IDENTITY_MATRIX = [1, 0, 0, 1] as const
const INSET_EDGES = ['top', 'right', 'bottom', 'left'] as const

function clipStyle(from: ReferenceClip | undefined, to: ReferenceClip | undefined, p: number): string | undefined {
  if (from?.kind === 'polygon') {
    const target = to?.kind === 'polygon' && from.points.length === to.points.length ? to.points : from.points
    return `polygon(${from.points.map(([x, y], i) => `${percent(mix(x, target[i][0], p))} ${percent(mix(y, target[i][1], p))}`).join(', ')})`
  }
  // An omitted inset is the full layer. Incompatible crop shapes step at the next point.
  if (to?.kind === 'polygon') to = from
  if (!from && (!to || p === 0)) return undefined
  return `inset(${INSET_EDGES.map((edge) => percent(mix(from?.[edge] ?? 0, to?.[edge] ?? 0, p))).join(' ')})`
}

/** Sample sorted measured points in boundary time, with no additional easing or frame state. */
export function referenceMotionStyle(motion: ReferenceMotion, progress: number, mediaKind?: MediaKind): CSSProperties {
  const frames = (mediaKind ? motion.keyframesByMedia?.[mediaKind] : undefined) ?? motion.keyframes
  if (!frames.length) return {}

  // Upper bound: exact timestamps select their own point, including the end of a hold.
  let lo = 0
  let hi = frames.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (frames[mid].progress <= progress) lo = mid + 1
    else hi = mid
  }
  const from = frames[Math.max(0, lo - 1)]
  const to = lo === 0 || from.hold ? from : frames[lo] ?? from
  const p = from === to ? 0 : (progress - from.progress) / (to.progress - from.progress)
  const channel = (name: 'x' | 'y' | 'scaleX' | 'scaleY' | 'rotation' | 'opacity' | 'blur', neutral: number) =>
    mix(from[name] ?? neutral, to[name] ?? neutral, p)
  const x = channel('x', 0)
  const y = channel('y', 0)
  const rotation = channel('rotation', 0)
  const scaleX = channel('scaleX', 1)
  const scaleY = channel('scaleY', 1)
  const opacity = Math.max(0, Math.min(1, channel('opacity', 1)))
  const blur = Math.max(0, channel('blur', 0))
  const clipPath = clipStyle(from.clip, to.clip, p)

  const transforms: string[] = []
  if (x !== 0 || y !== 0) transforms.push(`translate(${percent(x)}, ${percent(y)})`)
  if (from.matrix || to.matrix) {
    const target = to.matrix ?? IDENTITY_MATRIX
    const matrix = (from.matrix ?? IDENTITY_MATRIX).map((value, i) => mix(value, target[i], p))
    if (matrix.some((value, i) => value !== IDENTITY_MATRIX[i])) transforms.push(`matrix(${matrix.join(', ')}, 0, 0)`)
  }
  if (rotation !== 0) transforms.push(`rotate(${rotation}deg)`)
  if (scaleX !== 1 || scaleY !== 1) transforms.push(`scale(${scaleX}, ${scaleY})`)

  const filters: string[] = []
  if (blur > 0) filters.push(`blur(${blur}px)`)
  // Use a filter even at zero opacity so the preview seek helper still sees active media.
  if (opacity !== 1) filters.push(`opacity(${opacity})`)
  const style: CSSProperties = {}
  if (transforms.length) style.transform = transforms.join(' ')
  if (filters.length) style.filter = filters.join(' ')
  if (clipPath) style.clipPath = clipPath
  return style
}
