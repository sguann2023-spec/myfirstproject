import React, { useId, type CSSProperties, type ReactNode } from 'react'
import { useVideoConfig } from 'remotion'

import { getVideoTransition, type TransitionDirection } from './model'

export type TransitionPictureProps = {
  presetId: string
  /** Normalized progress for the current frame (0 = start, 1 = end). */
  progress: number
  outgoing: ReactNode
  incoming: ReactNode
}

type Point = readonly [number, number]
const FILL: CSSProperties = { position: 'absolute', inset: 0 }
const BOX: CSSProperties = { ...FILL, isolation: 'isolate', overflow: 'hidden', containerType: 'size' }
const LAYER: CSSProperties = { ...FILL, overflow: 'hidden', zIndex: 0 }
const clamp = (p: number) => Math.max(0, Math.min(1, p))
const ease = (p: number) => p * p * (3 - 2 * p)
const vertical = (direction: TransitionDirection) => direction === 'up' || direction === 'down'
const negative = (direction: TransitionDirection) => direction === 'up' || direction === 'left'

function wipe(p: number, direction: TransitionDirection) {
  const edge = `${(1 - p) * 100}%`
  switch (direction) {
    case 'left': return `inset(0 0 0 ${edge})`
    case 'right': return `inset(0 ${edge} 0 0)`
    case 'up': return `inset(${edge} 0 0 0)`
    case 'down': return `inset(0 0 ${edge} 0)`
  }
}

function curtain(p: number, isVertical: boolean) {
  const edge = `${(1 - p) * 50}%`
  return isVertical ? `inset(${edge} 0)` : `inset(0 ${edge})`
}

function blinds(p: number, direction: TransitionDirection) {
  const stripes = 8
  const isVertical = vertical(direction)
  const points: Point[] = []
  // Join the stripes outside the picture so they can clip a single mounted node.
  for (let i = 0; i < stripes; i++) {
    const start = i / stripes * 100
    const end = (i + p) / stripes * 100
    points.push([start, -1], [start, 100], [end, 100], [end, -1])
  }
  points.push([100, -1], [100, -2], [0, -2])
  return `polygon(${points.map(([along, across]) => {
    const offset = negative(direction) ? 100 - along : along
    return isVertical ? `${across}% ${offset}%` : `${offset}% ${across}%`
  }).join(', ')})`
}

const STAR: Point[] = Array.from({ length: 10 }, (_, i) => {
  const angle = i * Math.PI / 5 - Math.PI / 2
  const radius = i % 2 === 0 ? 1 : 0.45
  return [radius * Math.cos(angle), radius * Math.sin(angle)]
})
const HEART: Point[] = Array.from({ length: 64 }, (_, i) => {
  const angle = i * Math.PI / 32
  return [Math.sin(angle) ** 3, (-13 * Math.cos(angle) + 5 * Math.cos(2 * angle) + 2 * Math.cos(3 * angle) + Math.cos(4 * angle)) / 17]
})

function shape(points: readonly Point[], p: number, coverRadius: number) {
  // The concave shapes must grow past the clip box to cover all four corners.
  const radius = p * coverRadius
  return `polygon(${points.map(([x, y]) => `${50 + x * radius}% ${50 + y * radius}%`).join(', ')})`
}

function spin(angle: number) {
  const radians = Math.abs(angle) * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  // The rotated box has to contain the original box. Its required cover scale
  // is cos(theta) + sin(theta) * max(width/height, height/width).
  return `rotate(${angle}deg) scale(calc(${cos} + ${sin} * tan(atan2(100cqmax, 100cqmin))))`
}

/** Composites two already-timed pictures; source timing and audio belong to the caller. */
export function TransitionPicture({ presetId, progress, outgoing, incoming }: TransitionPictureProps) {
  const preset = getVideoTransition(presetId)
  const p = clamp(Number.isNaN(progress) ? 0 : progress)
  const { width, height } = useVideoConfig()
  const uid = `transition-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  if (preset?.recipe && 'paint' in preset.recipe) {
    const painted = preset.recipe.paint({ p, width, height, uid })
    return <div style={BOX}>
      {painted.backdrop}
      <div style={{ ...LAYER, ...painted.out }}>{outgoing}</div>
      <div style={{ ...LAYER, ...painted.inc }}>{incoming}</div>
      {painted.overlay}
    </div>
  }
  const t = ease(p)
  const direction = preset?.direction ?? 'left'
  const isVertical = vertical(direction)
  const sign = negative(direction) ? -1 : 1
  const invert = preset?.invert ?? false
  const motion = preset?.motion ?? 'dissolve'
  const color = preset?.color ?? '#fff'
  const blackIngress = motion === 'flash' && /^(?:#000|#000000|black)$/i.test(color.trim())

  let out: CSSProperties = { opacity: p === 1 || blackIngress ? 0 : 1 }
  let inc: CSSProperties = { opacity: p === 0 ? 0 : 1 }
  let overlay: CSSProperties | undefined

  if (blackIngress) {
    // The black preset starts on black and reveals only the incoming picture.
    inc = { opacity: t }
  } else if (p > 0 && p < 1) {
    // Reveal masks clip the stationary layer, never a scaled/translated child.
    const reveal = (mask: (visible: number) => string) => {
      if (invert) out = { clipPath: mask(1 - t), zIndex: 1 }
      else inc = { clipPath: mask(t) }
    }
    // Add the two weighted pictures within the isolated box. A normal
    // source-over fade would retain outgoing content in incoming letterbox areas.
    const blend = (weight: number, outgoingStyle: CSSProperties = {}, incomingStyle: CSSProperties = {}) => {
      out = { ...outgoingStyle, opacity: 1 - weight }
      inc = { ...incomingStyle, opacity: weight, mixBlendMode: 'plus-lighter' }
    }
    const axis = isVertical ? 'Y' : 'X'

    switch (motion) {
      case 'dissolve':
        blend(p)
        break
      case 'push': {
        // A one-pixel overlap prevents a gap when the two translated edges
        // are sampled at fractional pixels. Keep the incoming offset on its side of zero.
        const offset = (1 - t) * 100
        const entry = sign < 0 ? `max(0px, ${offset}% - 1px)` : `min(0px, ${-offset}% + 1px)`
        out = { transform: `translate${axis}(${sign * t * 100}%)` }
        inc = { transform: `translate${axis}(${entry})` }
        break
      }
      case 'wipe':
        reveal((visible) => wipe(visible, direction))
        break
      case 'iris':
        reveal((visible) => `circle(${visible * 72}% at center)`)
        break
      case 'flash':
        blend(ease(clamp((p - 0.38) / 0.24)))
        overlay = { ...FILL, backgroundColor: color, opacity: Math.sin(Math.PI * p) ** 3, pointerEvents: 'none', zIndex: 2 }
        break
      case 'zoom':
        blend(t,
          { transform: `scale(${1 + (invert ? 0.18 : 0.65) * t})` },
          { transform: `scale(${1 + (invert ? 0.65 : 0.18) * (1 - t)})` })
        break
      case 'blur': {
        const amount = Math.sin(Math.PI * p)
        // Overscan the blurred edge; relative blur caps keep even small boxes covered.
        const style = { filter: `blur(min(${18 * amount}px, ${3 * amount}cqmin))`, transform: `scale(${1 + 0.3 * amount})` }
        blend(t, style, style)
        break
      }
      case 'spin': {
        const sweep = (invert ? -1 : 1) * 45
        blend(t, { transform: spin(sweep * t) }, { transform: spin(-sweep * (1 - t)) })
        break
      }
      case 'blinds':
        reveal((visible) => blinds(visible, preset?.direction ?? 'down'))
        break
      case 'split':
        reveal((visible) => curtain(visible, isVertical))
        break
      case 'flip': {
        const angle = sign * (invert ? -1 : 1) * (1 - t) * 90
        inc = { transform: `perspective(100cqmax) rotate${isVertical ? 'X' : 'Y'}(${angle}deg)`, backfaceVisibility: 'hidden', opacity: ease(clamp(3 * p)) }
        break
      }
      case 'star':
        reveal((visible) => shape(STAR, visible, 141))
        break
      case 'heart':
        reveal((visible) => shape(HEART, visible, 171))
        break
    }
  }

  return <div style={blackIngress && p < 1 ? { ...BOX, backgroundColor: color } : BOX}>
    <div style={{ ...LAYER, ...out }}>{outgoing}</div>
    <div style={{ ...LAYER, ...inc }}>{incoming}</div>
    {overlay && <div aria-hidden style={overlay} />}
  </div>
}
