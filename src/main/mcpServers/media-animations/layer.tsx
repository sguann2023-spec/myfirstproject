import type { CSSProperties, FC, ReactNode } from 'react'
import { useCurrentFrame } from 'remotion'

import { getMediaAnimation, type MediaAnimations, type MediaKind } from './model'
import { referenceMotionStyle } from './reference-motion'
import { SpecialEntrance } from './special-entrance'
import { sampleMediaAnimation } from './timing'

export type MediaAnimationLayerProps = {
  animations?: MediaAnimations
  durationInFrames: number
  fps: number
  media: ReactNode
  mediaKind?: MediaKind
  mediaAspect?: number
  canvasAspect?: number
  /** Same clip and source time, but muted. Only mounted for active split/echo frames. */
  mutedCopy?: ReactNode
}

type Sample = NonNullable<ReturnType<typeof sampleMediaAnimation>>
const FILL: CSSProperties = { position: 'absolute', inset: 0 }
const TAU = Math.PI * 2
const smooth = (p: number) => p * p * (3 - 2 * p)
const mix = (from: number, to: number, p: number) => from + (to - from) * p
const translate = (x: number, y: number) => `translate(${x * 100}%, ${y * 100}%)`

// The half-plane is swept across the clip's normalized box, then intersected with its four edges.
function diagonalMask(visible: number, angle: number): string | undefined {
  if (visible >= 1) return undefined
  if (visible <= 0) return 'inset(100%)'
  const radians = angle * Math.PI / 180
  const x = Math.cos(radians)
  const y = Math.sin(radians)
  const threshold = Math.min(x, 0) + Math.min(y, 0) + visible * (Math.abs(x) + Math.abs(y))
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]]
  const points = corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length]
    const a = ax * x + ay * y - threshold
    const b = bx * x + by * y - threshold
    const result = a <= 0 ? [[ax, ay]] : []
    if ((a <= 0) !== (b <= 0)) result.push([mix(ax, bx, a / (a - b)), mix(ay, by, a / (a - b))])
    return result
  })
  return `polygon(${points.map(([px, py]) => `${px * 100}% ${py * 100}%`).join(', ')})`
}

function visualStyle({ category, motion, progress, boundaryProgress, rotationProgress, envelope }: Sample, mediaKind?: MediaKind): CSSProperties {
  if (motion.kind === 'reference') return referenceMotionStyle(motion, boundaryProgress, mediaKind)
  if (motion.kind === 'special-entrance') return {}
  const p = motion.easing === 'linear' ? boundaryProgress : smooth(progress)
  const edge = category === 'in' ? 1 - p : category === 'out' ? p : 0
  const { kind, x = 0, y = 0, from, to, angle, axis = 'y', fade, fadeFraction, cycles = 1 } = motion
  const waves = TAU * cycles * progress
  const strength = (category === 'combo' ? 1 : edge) * envelope
  // A zero CSS opacity makes preview's seek helper treat the video as an inactive premount.
  // A filter is visually equivalent here and keeps the active media available to the seek helper.
  const opacity = category === 'in' && fadeFraction ? Math.min(1, boundaryProgress / fadeFraction) : 1 - edge
  const style: CSSProperties = fade || kind === 'fade' ? { filter: `opacity(${opacity})` } : {}
  switch (kind) {
    case 'scale':
      style.transform = `scale(${mix(from ?? (category === 'in' ? 0.1 : 1), to ?? (category === 'out' ? 0.1 : 1), p)})`
      break
    case 'slide':
      style.transform = translate(x * edge, y * edge)
      break
    case 'spin': {
      // A repeating full rotation wraps at 360°, and accelerates in/out when a short clip truncates it.
      const turns = category === 'combo' ? rotationProgress * cycles : edge
      style.transform = `${translate(x * edge, y * edge)} rotate(${(angle ?? 360) * turns}deg) scale(${mix(from ?? 1, to ?? 1, p)})`
      break
    }
    case 'flip':
      style.transform = `perspective(1200px) rotate${axis === 'x' ? 'X' : 'Y'}(${(angle ?? 180) * (category === 'combo' ? p : edge)}deg)`
      break
    case 'wipe':
      if (!angle) style.clipPath = edge === 0 ? undefined : `circle(${(1 - edge) * 72}% at center)`
      else style.clipPath = diagonalMask(1 - edge, angle)
      break
    case 'bounce': {
      const initial = from ?? 0.2
      const final = to ?? 1
      const decay = (1 - progress) ** 3
      style.transform = `scale(${final + (initial - final) * decay * Math.cos(waves)})`
      break
    }
    case 'shake':
      style.transform = translate(x * strength * Math.sin(waves), y * strength * Math.sin(waves * 2))
      break
    case 'pulse': {
      const wave = Math.sin(waves) * strength
      const scale = wave >= 0 ? mix(1, to ?? 1.16, wave) : mix(1, from ?? 0.86, -wave)
      style.transform = `scale(${scale})`
      break
    }
    case 'pan': {
      // Blend in from the base pose briefly; the camera then travels toward (x, y) and settles.
      const blendIn = smooth(Math.min(1, progress * 6))
      const offset = (1 - p) * blendIn
      style.transform = `${translate(-x * offset, -y * offset)} scale(${mix(1, mix(from ?? 1.3, to ?? 1, p), blendIn)})`
      break
    }
    case 'blur': {
      const blur = `blur(${mix(from ?? (category === 'in' ? 32 : 0), to ?? (category === 'out' ? 32 : 0), p)}px)`
      style.filter = style.filter ? `${blur} ${style.filter}` : blur
      style.transform = translate(x * edge, y * edge)
      break
    }
    case 'swing': {
      const swing = Math.sin(waves) * strength
      style.transformOrigin = '50% 8%'
      style.transform = `${translate(x * swing, y * swing)} rotate(${(angle ?? 17) * swing}deg)`
      break
    }
    case 'fade':
    case 'split':
    case 'echo':
      break
  }
  return style
}

function cloneStyles({ motion, progress, envelope }: Sample): { primary: CSSProperties; copies: CSSProperties[] } | undefined {
  if (motion.kind !== 'split' && motion.kind !== 'echo') return undefined
  const { axis = 'x', cycles = 1, x = 0, y = 0, angle = 0 } = motion
  const strength = Math.sin(Math.PI * progress * cycles) ** 2 * envelope
  if (strength < 0.001) return undefined
  const parts = Math.max(2, Math.min(6, Math.round(motion.parts ?? 2)))
  if (motion.kind === 'split') {
    const slices: CSSProperties[] = Array.from({ length: parts }, (_, i) => {
      const start = i / parts * 100
      const end = (parts - 1 - i) / parts * 100
      const offset = (2 * i / (parts - 1) - 1) * strength
      return {
        clipPath: axis === 'x' ? `inset(0 ${end}% 0 ${start}%)` : `inset(${start}% 0 ${end}% 0)`,
        transform: translate(x * offset, y * offset)
      }
    })
    return { primary: slices[0], copies: slices.slice(1) }
  }
  return {
    primary: { zIndex: 1, transform: `scale(${1 - 0.22 * strength})` },
    copies: Array.from({ length: parts - 1 }, (_, i) => {
      const direction = (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 1) * strength
      return {
        opacity: 0.72 * strength,
        transform: `${translate(x * direction, y * direction)} rotate(${angle * direction}deg) scale(${1 - 0.12 * strength})`
      }
    })
  }
}

/** Mount inside the clip's Sequence. Existing clip transforms and alpha belong to the host. */
export const MediaAnimationLayer: FC<MediaAnimationLayerProps> = ({ animations, durationInFrames, fps, media, mediaKind, mediaAspect, canvasAspect, mutedCopy }) => {
  const frame = useCurrentFrame()
  const sample = animations && sampleMediaAnimation(animations, durationInFrames, fps, frame)
  const clones = sample && mutedCopy != null ? cloneStyles(sample) : undefined
  const entrance = animations?.in && getMediaAnimation(animations.in.id)?.motion
  const primary = entrance?.kind === 'special-entrance'
    ? <SpecialEntrance effect={entrance.effect} progress={sample?.motion.kind === 'special-entrance' ? sample.boundaryProgress : 1} media={media} mediaAspect={mediaAspect} canvasAspect={canvasAspect} />
    : media
  return <div style={{ ...FILL, isolation: 'isolate' }}>
    {/* Keep the primary media mounted and at the same source time across every phase. */}
    <div style={{ ...FILL, ...(sample && visualStyle(sample, mediaKind)), ...clones?.primary }}>{primary}</div>
    {clones?.copies.map((style, index) => <div key={index} aria-hidden style={{ ...FILL, ...style }}>{mutedCopy}</div>)}
  </div>
}
