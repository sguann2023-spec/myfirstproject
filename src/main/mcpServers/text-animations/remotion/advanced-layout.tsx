import React from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Phase } from '../catalog'
import type { GraphicMotion } from '../catalog/advanced'

export type GraphicContext = {
  text: string
  lines: string[][]
  phase: Phase
  progress: number
  amount: number
  width: number
  height: number
  size: number
  color: string
  accent: string
}

export type GraphicProps<Kind extends GraphicMotion['kind']> = GraphicContext & {
  motion: Extract<GraphicMotion, { kind: Kind }>
}

export const overlay: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' }
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
export const ease = (t: number) => { const p = clamp01(t); return p * p * (3 - 2 * p) }
export const turn = Math.PI * 2

export function seeded(index: number, seed: number) {
  let n = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 0x100000000
}

export function motionLevel(phase: Phase, progress: number, amount: number) {
  if (phase === 'loop') return amount * (.49 - .49 * Math.cos(progress * turn))
  return ease(phase === 'out' ? progress : 1 - progress)
}

export function GlyphLines({ lines, render }: {
  lines: string[][]; render: (glyph: string, index: number, column: number, line: string[]) => ReactNode
}) {
  let index = 0
  return <>{lines.map((line, row) => <div key={row} style={{ minHeight: '1.15em' }}>
    {line.map((glyph, column) => render(glyph, index++, column, line))}
  </div>)}</>
}

export function TextLayers({ text, children, showText = true, textOpacity, style }: {
  text: string; children: ReactNode; showText?: boolean; textOpacity?: number; style?: CSSProperties
}) {
  return <div style={{ position: 'relative', ...style }}>
    <span style={{ position: 'relative', visibility: showText ? undefined : 'hidden', opacity: textOpacity }}>{text}</span>
    {children}
  </div>
}

export function ScatterText({ motion, lines, phase, progress, amount }: GraphicProps<'scatter'>) {
  return <GlyphLines lines={lines} render={(glyph, index) => {
    const r = seeded(index, motion.seed)
    const s = seeded(index, motion.seed + 61)
    const t = seeded(index, motion.seed + 107)
    const loop = phase === 'loop'
    const delay = motion.direction ? (index % 8) * .047 : r * .44
    const p = loop ? (progress + r) % 1 : clamp01((progress - delay) / (1 - delay))
    const travel = loop ? Math.sin(Math.PI * p) * amount : phase === 'in' ? 1 - ease(p) : ease(p)
    const jump = motion.path === 'jump' ? -.85 * Math.sin(p * Math.PI * 2) * (loop ? amount : travel) : 0
    const vertical = motion.path === 'rise' ? s + .25 : motion.path === 'fall' ? -.25 - s : 2 * s - 1
    const horizontal = motion.direction ? motion.direction * (.48 + r) : 2 * r - 1
    const x = horizontal * motion.horizontal * travel
    const y = vertical * motion.vertical * travel + jump
    const rotation = (t - .5) * 2 * motion.turn * travel
    const scale = motion.path === 'fly' || motion.path === 'gather' ? 1 - .36 * travel : 1 + .19 * jump
    const fade = motion.path === 'flicker' && !loop ? .37 + .63 * seeded(index + Math.floor(p * 12), motion.seed) : 1
    const opacity = loop ? 1 : clamp01((1 - travel) * 2.7) * (1 - travel * (1 - fade))
    return <span key={index} style={{
      display: 'inline-block', opacity,
      filter: motion.blur && travel ? `blur(${motion.blur * travel}em)` : undefined,
      transform: `translate(${x}em, ${y}em) rotate(${rotation}deg) scale(${scale})`
    }}>{glyph}</span>
  }} />
}

export function OrbitText({ motion, text, lines, phase, progress, amount }: GraphicProps<'orbit'>) {
  if (motion.path === 'ring') {
    const rows = motion.direction === -1 ? 2 : 1
    const glyphs = lines.flat()
    const count = Math.max(12, Math.min(34, glyphs.length * 4))
    return <TextLayers text={text} textOpacity={1 - amount}>
      {Array.from({ length: count * rows }, (_, i) => {
        const layer = Math.floor(i / count)
        const angle = ((i % count) / count + progress * motion.turns) * turn
        const x = Math.cos(angle) * motion.horizontal * (1 - layer * .28)
        const y = Math.sin(angle) * motion.vertical * (1 - layer * .34)
        const z = (Math.sin(angle) + 1) / 2
        return <span key={i} aria-hidden style={{
          position: 'absolute', left: '50%', top: '50%', fontSize: rows === 2 ? '.47em' : '.39em',
          opacity: (.34 + z * .66) * amount,
          transform: `translate(-50%,-50%) translate(${x * 2}em,${y * 2}em) rotate(${angle + Math.PI / 2}rad) scale(${.75 + z * .26})`
        }}>{glyphs[i % glyphs.length]}</span>
      })}
    </TextLayers>
  }
  return <GlyphLines lines={lines} render={(glyph, index) => {
    const delay = (index % 9) * .048
    const p = phase === 'loop' ? progress : clamp01((progress - delay) / (1 - delay))
    const t = phase === 'in' ? 1 - p : p
    const direction = motion.direction ?? 1
    const angle = t * motion.turns * turn * direction
    const strength = phase === 'loop' ? amount : ease(t)
    const x = motion.path === 'somersault' ? .18 * Math.sin(angle) : motion.horizontal * (Math.cos(angle + .58) - Math.cos(.58))
    const y = motion.vertical * (motion.path === 'spiral' ? 1.4 * direction + Math.sin(angle)
      : motion.path === 'somersault' ? Math.sin(Math.PI * t) : Math.sin(angle + .58) - Math.sin(.58))
    const flipped = motion.path === 'flip' || motion.path === 'slide'
    return <span key={index} style={{
      display: 'inline-block',
      opacity: phase === 'loop' ? 1 : clamp01((1 - t) * 3.6),
      transform: `translate(${x * strength}em,${y * strength}em) perspective(480px)
        rotateX(${motion.path === 'somersault' ? angle : 0}rad) rotateY(${flipped ? angle : 0}rad)
        rotate(${motion.path === 'spiral' ? Math.sin(angle) * .76 * strength : .1 * Math.sin(angle) * strength}rad)`
    }}>{glyph}</span>
  }} />
}

export function TrailText({ motion, text, phase, progress, amount, accent }: GraphicProps<'trail'>) {
  const level = motionLevel(phase, progress, amount)
  const slide = phase === 'out' ? progress ** 1.6 : (1 - progress) ** 1.6
  const travel = phase === 'loop' ? Math.sin(progress * turn) * .3 * amount : slide * .45
  const opacity = phase === 'loop' ? 1 : 1 - slide
  const outlinedLoop = phase === 'loop' && motion.mode === 'outline' && motion.colors
  const sourceStyle: CSSProperties = {
    transform: `translate(${motion.x * travel}em, ${motion.y * travel}em) scale(${1 + (motion.scale ?? 0) * travel})`,
    opacity: Math.max(opacity, phase === 'loop' ? 1 : .09),
    color: outlinedLoop ? `color-mix(in srgb, currentColor ${100 * (1 - amount)}%, transparent)` : undefined,
    WebkitTextStroke: outlinedLoop ? `${.031 * amount}em ${motion.colors?.[0]}` : undefined
  }
  return <TextLayers text={text} style={sourceStyle}>
    {Array.from({ length: motion.count }, (_, i) => {
      const fade = 1 - i / (motion.count + 1)
      const stage = phase === 'loop' ? Math.sin(progress * turn + i * .69) * level : level * (i + 1) / motion.count
      const color = motion.colors?.[i % motion.colors.length]
      const outline = motion.mode === 'outline' || motion.mode === 'streak'
      const band = motion.mode === 'slice' ? `inset(${i * (94 / motion.count)}% -75% ${(motion.count - 1 - i) * (94 / motion.count)}% -75%)` : undefined
      return <span aria-hidden key={i} style={{
        ...overlay,
        opacity: fade * (.24 + .5 * level) * (level === 0 ? 0 : 1),
        color: outline ? 'transparent' : color,
        WebkitTextStroke: outline ? `.025em ${color ?? accent}` : undefined,
        textShadow: 'none', clipPath: band,
        filter: motion.blur ? `blur(${motion.blur * (i + 1) * .18 * Math.abs(stage)}em)` : undefined,
        transform: `translate(${stage * motion.x}em,${stage * motion.y}em) scale(${1 + stage * (motion.scale ?? 0)})`,
        mixBlendMode: motion.colors && !outline ? 'screen' : undefined
      }}>{text}</span>
    })}
  </TextLayers>
}

export function LightText({ motion, text, phase, progress, amount, color }: GraphicProps<'light'>) {
  const energy = motionLevel(phase, progress, amount)
  const pulse = phase === 'loop' ? .48 + energy * .52 : Math.sin(Math.PI * progress) ** .7
  const beam = phase === 'out' ? 1 - progress : progress
  const x = 135 * beam - 18
  const spread = motion.spread
  const intensity = pulse * motion.power
  const glow = `0 0 ${.11 * spread}em ${motion.color},0 0 ${.29 * spread}em ${motion.color}`
  const alpha = phase === 'loop' ? 1 : ease(phase === 'in' ? progress * 2.3 : (1 - progress) * 2.3)
  const scan = motion.mode === 'scan' || motion.mode === 'engrave'
  const mask = motion.mode === 'engrave'
    ? `linear-gradient(to right, #000 ${x - 7}%, transparent ${x + 3}%)`
    : undefined
  return <TextLayers text={text} style={{
    opacity: alpha, maskImage: mask,
    textShadow: motion.mode === 'bloom' ? glow : undefined
  }}>
    {motion.mode === 'rays' && [-41, -17, 21, 44].map((angle, i) => <span key={angle} aria-hidden style={{
      ...overlay, color: motion.color, opacity: intensity * .22,
      transform: `skew(${angle + 12 * Math.sin(progress * turn + i)}deg) scaleY(${1.1 + energy * 1.2})`,
      filter: `blur(${.095 * spread}em)`
    }}>{text}</span>)}
    <span aria-hidden style={{
      ...overlay, opacity: intensity,
      color: motion.mode === 'edge' ? 'transparent' : motion.color,
      WebkitTextStroke: motion.mode === 'edge' ? `.032em ${motion.color}` : undefined,
      textShadow: glow,
      maskImage: scan ? `linear-gradient(to right, transparent ${x - 24}%, #000 ${x}%, transparent ${x + 24}%)` : undefined,
      filter: motion.mode === 'bloom' ? `blur(${.055 * energy * spread}em)` : undefined
    }}>{text}</span>
    {scan && <span aria-hidden style={{
      ...overlay, opacity: intensity * .84, color, textShadow: glow,
      maskImage: `radial-gradient(ellipse 23% 105% at ${x}% 50%,black,transparent)`
    }}>{text}</span>}
  </TextLayers>
}

export function LayoutText({ motion, text, progress, amount, width, height, color }: GraphicProps<'layout'>) {
  if (motion.motion === 'plate') return text
  const marquee = motion.motion === 'horizontal' || motion.motion === 'vertical'
  return <TextLayers text={text} textOpacity={1 - amount}>
    {Array.from({ length: motion.rows }, (_, row) => {
      const p = (progress + row / motion.rows) % 1
      const travel = (2 * p - 1) * (motion.direction ?? -1)
      const center = row - (motion.rows - 1) / 2
      const pulse = Math.sin(Math.PI * p)
      const x = marquee && motion.motion === 'horizontal' ? `${travel * width * 1.05}px`
        : `${center * .48 + Math.sin(p * turn) * (motion.motion === 'emphasis' ? .85 : .23)}em`
      const y = marquee && motion.motion === 'vertical' ? `${travel * height * .78}px`
        : `${center * 1.05 + (motion.motion === 'rows' ? travel * .85 : 0)}em`
      const isOutline = motion.outline && row !== Math.floor(motion.rows / 2)
      return <span aria-hidden key={row} style={{
        ...overlay,
        width: 'max-content', minWidth: '100%',
        color: isOutline ? 'transparent' : color,
        WebkitTextStroke: isOutline ? `.024em ${color}` : undefined,
        opacity: amount * (marquee ? 1 : Math.min(1, pulse * (1.35 - Math.abs(center) * .085))),
        textShadow: motion.glow ? `0 0 .15em ${color},0 0 .31em ${color}` : undefined,
        filter: motion.glow ? `blur(${(1 - pulse) * .075}em)` : undefined,
        transform: `translate(${x},${y}) rotate(${motion.motion === 'emphasis' ? 21 * travel : 0}deg)`
      }}>{text}</span>
    })}
  </TextLayers>
}

export function OutlineText({ motion, text, phase, progress, amount, color }: GraphicProps<'outline'>) {
  const level = motionLevel(phase, progress, amount)
  const coverage = 1 - level
  const stroke = motion.color ?? color
  const scale = motion.mode === 'bounce' ? .30 + .70 * coverage + .13 * Math.sin(coverage * turn * 1.65) * level : 1
  return <TextLayers text={text} showText={false} style={{
    transform: `translateY(${motion.mode === 'bounce' ? .65 * level : 0}em) scale(${scale})`
  }}>
    {motion.mode === 'double' && <span aria-hidden style={{
      ...overlay, color: 'transparent', WebkitTextStroke: `${motion.weight * 2.9}em ${stroke}`, opacity: .65
    }}>{text}</span>}
    <span aria-hidden style={{
      ...overlay, color: 'transparent', WebkitTextStroke: `${motion.weight}em ${stroke}`,
      opacity: phase === 'loop' ? amount : Math.min(1, coverage * 5)
    }}>{text}</span>
    <span aria-hidden style={{
      ...overlay, color: motion.mode === 'double' ? '#18181b' : color,
      opacity: motion.mode === 'double' ? amount : coverage,
      clipPath: motion.mode === 'fill' ? `inset(${(1 - coverage) * 100}% -10% -10% -10%)` : undefined
    }}>{text}</span>
  </TextLayers>
}

const codeChars = '<#@%/!?=+*'
const families = ['inherit', 'serif', 'monospace', 'sans-serif']

export function CodeText({ motion, phase, text, lines, progress, amount }: GraphicProps<'code'>) {
  const p = phase === 'out' ? 1 - progress : progress
  if (motion.mode === 'countdown') {
    if (progress > .90) return <span style={{ opacity: ease((progress - .9) * 10) }}>{text}</span>
    const count = progress * (3 / .9)
    return <TextLayers text={text} showText={false}>
      <span aria-hidden style={{
        ...overlay, fontFamily: 'monospace', fontWeight: 700,
        transform: `scale(${2.32 - .6 * (count % 1)})`, filter: `blur(${.34 * (count % 1) ** 3}em)`
      }}>{3 - Math.floor(count)}</span>
    </TextLayers>
  }
  const fontTick = Math.floor(progress * 7)
  const glyphCount = lines.reduce((sum, line) => sum + line.length, 0)
  return <GlyphLines lines={lines} render={(glyph, i) => {
    const reveal = p * (glyphCount + 1) - i
    const step = Math.floor(progress * 28)
    const r = seeded(i + step * 13, motion.seed)
    const font = motion.mode === 'font'
    const jitter = font ? amount * Math.sin(progress * turn * 3 + i) : (1 - p) * (r - .5)
    const stable = (motion.mode === 'typing' ? reveal >= 1 : r < p || p > .9) || font
    const appear = font || motion.mode !== 'typing' || reveal > -.75
    const substitute = stable || !glyph.trim() ? glyph : codeChars[Math.floor(r * codeChars.length)]
    return <span key={i} style={{
      display: 'inline-block', position: 'relative', opacity: appear ? (stable ? 1 : .48 + r * .5) : 0,
      transform: font ? `skewX(${jitter * 9}deg) scaleY(${1 + jitter * .12})` : `translateX(${jitter * .21}em)`,
      fontFamily: font ? families[(fontTick + i) % families.length] : undefined,
      fontStyle: font && fontTick % 4 === 1 ? 'italic' : undefined,
      fontWeight: font ? 460 + (fontTick % 4) * 150 : undefined
    }}>
      <span style={{ visibility: substitute === glyph ? undefined : 'hidden' }}>{glyph}</span>
      {substitute !== glyph && <span aria-hidden style={overlay}>{substitute}</span>}
    </span>
  }} />
}
