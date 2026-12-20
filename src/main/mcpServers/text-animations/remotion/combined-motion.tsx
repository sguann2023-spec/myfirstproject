import React from 'react'
import type { CSSProperties } from 'react'
import type { Phase } from '../catalog'
import type { CombinedMotion, FocusMotion, PaletteMotion, ShapeMotion, TypingMotion } from '../catalog/combined'
import { basicMotionStyle, sampleMotion, trackedStyle } from './basic-motion'

const clamp = (value: number) => Math.max(0, Math.min(1, value))
const settle = (progress: number) => 1 - (1 - progress) ** 1.7

function shapeStyle(motion: ShapeMotion, phase: Phase, p: number): CSSProperties {
  const entering = phase === 'in'
  const feather = motion.softness ?? 10
  const coverage = entering ? settle(p) : (1 - p) ** .84
  if (motion.shape === 'horizon') {
    return { transform: `translateY(${100 * (1 - coverage) ** 1.25}%)` }
  }
  if (motion.shape === 'circle') {
    // The frontal edge follows a curved scan in the references.
    const radius = coverage * (140 + feather)
    const position = entering ? '80% 0%' : '14% 5%'
    return { maskImage: `radial-gradient(ellipse 78% 128% at ${position}, #000 ${radius - feather}%, transparent ${radius}%)` }
  }
  if (motion.shape === 'curtain') {
    const outer = 50 * coverage + feather * coverage
    const inner = Math.max(0, outer - feather)
    return {
      opacity: Math.min(1, coverage * 8),
      maskImage: `linear-gradient(90deg, transparent ${50 - outer}%, #000 ${50 - inner}%, #000 ${50 + inner}%, transparent ${50 + outer}%)`
    }
  }
  const direction = motion.shape === 'right' ? 'to right' : 'to left'
  const edge = settle(p) * (100 + feather)
  const stops = entering
    ? `#000 ${edge - feather}%, transparent ${edge}%`
    : `transparent ${edge - feather}%, #000 ${edge}%`
  return { maskImage: `linear-gradient(${direction}, ${stops})` }
}

export function combinedMotionStyle(
  motion: CombinedMotion, phase: Phase, p: number, width: number, height: number, amount: number | undefined
): CSSProperties {
  switch (motion.kind) {
    case 'shape':
      return shapeStyle(motion, phase, p)
    case 'focus':
      return trackedStyle(motion.tracks, p, width, height)
    case 'typing':
    case 'palette':
    case 'bend':
      return {}
    default:
      return basicMotionStyle(motion, phase === 'in', p, width, height, amount)
  }
}

export function focusParameters(motion: FocusMotion, progress: number, size: number) {
  return {
    x: sampleMotion(motion.horizontal, progress) * size,
    y: sampleMotion(motion.vertical, progress) * size,
    warp: sampleMotion(motion.displacement, progress) * size
  }
}

export function FocusFilter({ id, x, y, warp }: { id: string; x: number; y: number; warp: number }) {
  return <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
    <defs>
      <filter id={id} x="-120%" y="-200%" width="340%" height="500%" colorInterpolationFilters="sRGB">
        {warp > .05 && <>
          <feTurbulence type="fractalNoise" baseFrequency=".067 .135" numOctaves={2} seed={3} result="distortion" />
          <feDisplacementMap in="SourceGraphic" in2="distortion" scale={warp} xChannelSelector="R" yChannelSelector="G" />
        </>}
        {(x > .05 || y > .05) && <feGaussianBlur stdDeviation={`${x} ${y}`} />}
      </filter>
    </defs>
  </svg>
}

export function TypingText({ lines, progress, phase, motion }: {
  lines: string[][]; progress: number; phase: Phase; motion: TypingMotion
}) {
  const p = motion.rhythm ? sampleMotion(motion.rhythm, progress) : progress
  const count = lines.reduce((sum, line) => sum + line.length, 0)
  const revealed = clamp(phase === 'out' ? 1 - p : p) * (count + 1)
  const cursorAt = Math.min(Math.floor(revealed), count - 1)
  const showCursor = motion.cursor && p < .98 && revealed < count
  let i = 0
  return <>{lines.map((line, row) => <div key={row} style={{ minHeight: '1.15em' }}>
    {line.map((glyph, column) => {
      const index = i++
      const rank = motion.order === 'reverse' ? count - 1 - index : index
      const distance = revealed - rank
      const scramble = motion.exposure === 'scramble' && distance > 0 && distance < 1 && glyph.trim()
      const alternatives = /\p{Script=Han}/u.test(glyph) ? '音格向形变影行光' : 'AEKR09VX'
      const visibleGlyph = scramble ? alternatives[(index * 3 + Math.floor(progress * 54)) % alternatives.length] : glyph
      let opacity = distance >= 1 ? 1 : 0
      if (motion.exposure === 'soft') opacity = clamp(distance)
      if (motion.exposure === 'preview' && distance < 1 && (phase !== 'out' || p < 1)) {
        opacity = .33 * clamp((distance + 2) / 2) * (phase === 'out' ? Math.min(1, (1 - p) * 8) : 1)
      }
      if (scramble) opacity = .7
      const caret = showCursor && rank === cursorAt
      if (motion.center && !opacity && !caret) return null
      return <span key={column} style={{ display: 'inline-block', position: 'relative' }}>
        <span style={{ opacity }}><span style={{ visibility: scramble ? 'hidden' : undefined }}>{glyph}</span></span>
        {scramble && <span aria-hidden style={{ position: 'absolute', inset: 0, opacity }}>{visibleGlyph}</span>}
        {caret && <span aria-hidden style={{
          position: 'absolute', top: '.09em', bottom: '.08em', left: motion.order === 'reverse' ? 'auto' : 0,
          right: motion.order === 'reverse' ? 0 : 'auto',
          width: motion.cursor === 'block' ? '.14em' : '.035em', background: 'currentColor'
        }} />}
      </span>
    })}
  </div>)}</>
}

const typingColors = ['#ff742e', '#f2e83d', '#ff362d', '#2737fa']
const mappingColors = ['#f226ed', '#6eff65', '#6ffaef', '#ffe455', '#ff5638']

function tint(first: string, second: string, weight: number) {
  const a = Number.parseInt(first.slice(1), 16)
  const b = Number.parseInt(second.slice(1), 16)
  const rgb = [16, 8, 0].map(shift => Math.round(((a >> shift) & 255) * (1 - weight) + ((b >> shift) & 255) * weight))
  return `rgb(${rgb.join(',')})`
}

export function PaletteText({ lines, progress, amount, motion, accent }: {
  lines: string[][]; progress: number; amount: number; motion: PaletteMotion; accent: string
}) {
  const count = lines.reduce((sum, line) => sum + line.length, 0)
  const exposure = progress * (count + 1)
  let index = 0
  return <>{lines.map((line, row) => <div key={row} style={{ minHeight: '1.15em' }}>
    {line.map((glyph, column) => {
      const i = index++
      const { mode } = motion
      const colors = motion.colors ?? (mode === 'typing' ? typingColors : mappingColors)
      const colorStep = Math.floor(progress * colors.length)
      let color: string | undefined
      let opacity = 1
      let mapping = false
      if (mode === 'typing') {
        opacity = clamp(exposure - i)
        color = progress < .97 ? colors[(colorStep + colors.length - (i % colors.length)) % colors.length] : undefined
      } else if (mode === 'karaoke') {
        const hit = clamp(1 - Math.abs(exposure - i - 1))
        color = hit ? tint('#ffffff', accent.length >= 7 ? accent.slice(0, 7) : '#fff06b', hit) : undefined
      } else if (mode === 'mapping') {
        color = progress < .76 ? colors[(colorStep + i) % colors.length] : undefined
        opacity = clamp(progress * 13)
        mapping = progress < .76
      } else if (mode === 'switch') {
        const band = progress * colors.length
        const base = Math.floor(band)
        const painted = tint(colors[(i + base) % colors.length], colors[(i + base + 1) % colors.length], clamp((band - base - .68) / .32))
        color = amount === 1 ? painted : `color-mix(in srgb, ${painted} ${amount * 100}%, currentColor)`
      } else {
        const turn = (count > 1 ? i / (count - 1) * (colors.length - 1) : (colors.length - 1) / 2)
          + (motion.drift ?? .35) * Math.sin(progress * Math.PI * 2)
        const band = Math.max(0, Math.min(colors.length - 1, turn))
        const painted = tint(colors[Math.floor(band)], colors[Math.min(colors.length - 1, Math.ceil(band))], band % 1)
        color = amount === 1 ? painted : `color-mix(in srgb, ${painted} ${amount * 100}%, currentColor)`
      }
      return <span key={column} style={{ display: 'inline-block', position: 'relative', opacity }}>
        {mapping && <span aria-hidden style={{
          position: 'absolute', inset: 0, color: colors[(i + colorStep + 2) % colors.length],
          transform: `translate(${.08 * (1 - progress)}em, ${.31 * (1 - progress)}em)`,
          clipPath: 'polygon(0 35%, 100% 31%, 100% 88%, 0 98%)', opacity: (1 - progress) * .9
        }}>{glyph}</span>}
        <span style={{ position: 'relative', color }}>{glyph}</span>
      </span>
    })}
  </div>)}</>
}
