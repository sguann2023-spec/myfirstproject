import type { CSSProperties } from 'react'
import type { Phase } from '../catalog'
import type { BasicMotion, MotionTracks } from '../catalog/basic'

const directionVector = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1]
} as const

export function sampleMotion(track: readonly number[] | undefined, progress: number, neutral = 0, amount = 1) {
  if (!track) return neutral
  const position = progress * (track.length - 1)
  const index = Math.min(track.length - 2, Math.floor(position))
  const value = track[index] + (track[index + 1] - track[index]) * (position - index)
  return neutral + (value - neutral) * amount
}

export function trackedStyle(tracks: MotionTracks, progress: number, width: number, height: number, amount = 1): CSSProperties {
  const x = sampleMotion(tracks.x, progress, 0, amount) * width
  const y = sampleMotion(tracks.y, progress, 0, amount) * height
  const scale = sampleMotion(tracks.scale, progress, 1, amount)
  const scaleX = tracks.scaleX ? ` scaleX(${sampleMotion(tracks.scaleX, progress, 1, amount)})` : ''
  const scaleY = tracks.scaleY ? ` scaleY(${sampleMotion(tracks.scaleY, progress, 1, amount)})` : ''
  const rotation = sampleMotion(tracks.rotation, progress, 0, amount)
  const perspective = tracks.pitch || tracks.yaw
    ? ` perspective(450px) rotateX(${sampleMotion(tracks.pitch, progress, 0, amount)}deg) rotateY(${sampleMotion(tracks.yaw, progress, 0, amount)}deg)`
    : ''
  const skew = sampleMotion(tracks.skew, progress, 0, amount)
  return {
    transform: `translate3d(${x}px,${y}px,0) rotate(${rotation}deg)${perspective} skewX(${skew}deg) scale(${scale})${scaleX}${scaleY}`,
    transformOrigin: tracks.origin ? `center ${tracks.origin}` : undefined,
    opacity: sampleMotion(tracks.opacity, progress, 1, amount),
    filter: tracks.blur ? `blur(${sampleMotion(tracks.blur, progress, 0, amount)}em)` : undefined,
    letterSpacing: tracks.spacing ? `${sampleMotion(tracks.spacing, progress, 0, amount)}em` : undefined
  }
}

export function glyphProgress(
  progress: number, phase: Phase, motion: Extract<BasicMotion, { kind: 'glyphs' }>, index: number, count: number
) {
  if (phase === 'loop') return (progress + index * motion.stagger) % 1
  if (count < 2) return progress
  const last = count - 1
  const delay = Math.min(.68, last * motion.stagger)
  let position = index / last
  if (motion.order === 'reverse') position = 1 - position
  if (motion.order === 'edges') position = Math.min(index, last - index) / Math.max(1, Math.floor(last / 2))
  return Math.max(0, Math.min(1, (progress - delay * position) / (1 - delay)))
}

export function basicMotionStyle(
  motion: BasicMotion, entering: boolean, progress: number, width: number, height: number, amount = 1
): CSSProperties {
  const remaining = 1 - progress
  switch (motion.kind) {
    case 'fade':
      return { opacity: entering ? 1 - remaining ** 1.8 : remaining ** 1.8 }
    case 'slide': {
      const [x, y] = directionVector[motion.direction]
      const distance = motion.distance * (entering ? -(remaining ** 2.15) : progress ** 1.9)
      const opacity = entering
        ? 1 - Math.max(0, 1 - progress / .76) ** 1.55
        : 1 - .32 * progress ** 2
      return {
        transform: `translate3d(${x * width * distance}px,${y * height * distance}px,0)`,
        opacity
      }
    }
    case 'wipe-in': {
      // The reference moves the line under a stationary window. Its trailing glyphs enter first.
      const offset = 100 * remaining ** 1.75
      const [x, y] = directionVector[motion.direction]
      return { transform: `translate(${-x * offset}%,${-y * offset}%)` }
    }
    case 'wipe-fixed':
    case 'wipe-out': {
      // A fixed wipe moves the crop edge while the glyphs stay aligned to the resting text.
      const reveal = motion.kind === 'wipe-fixed'
      const hidden = 100 * (reveal ? remaining ** 1.65 : progress ** 1.12)
      const edges = [-100, -100, -100, -100]
      const leadingEdge = { up: 2, right: 3, down: 0, left: 1 }[motion.direction]
      edges[(leadingEdge + (reveal ? 2 : 0)) % 4] = hidden
      return { clipPath: `inset(${edges.map(edge => `${edge}%`).join(' ')})` }
    }
    case 'diagonal-wipe': {
      const edge = -8 + 116 * (entering ? 1 - remaining ** 1.65 : progress)
      const [before, after] = entering ? ['black', 'transparent'] : ['transparent', 'black']
      return { maskImage: `linear-gradient(to bottom right, ${before} ${edge - 8}%, ${after} ${edge}%)` }
    }
    case 'rotate':
      return { transform: `rotate(${360 * progress}deg)` }
    case 'tracks':
      return trackedStyle(motion.tracks, motion.reverse ? 1 - progress : progress, width, height, amount)
    case 'layers':
      return trackedStyle(motion.tracks, progress, width, height, amount)
    case 'glyphs':
      return {}
  }
}
