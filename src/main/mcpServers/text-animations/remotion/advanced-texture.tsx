import React, { useId } from 'react'
import { clamp01, ease, GlyphLines, motionLevel, OrbitText, overlay, seeded, TextLayers, turn } from './advanced-layout'
import type { GraphicProps } from './advanced-layout'

export function TextureText(props: GraphicProps<'texture'>) {
  const { motion, text, lines, phase, progress, amount, size, color } = props
  const filterId = `text-surface-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const level = motionLevel(phase, progress, amount)
  const alpha = phase === 'loop' ? 1 : 1 - level ** 2
  const phaseTick = Math.floor(progress * 11)
  const brush = motion.color ?? color
  const rocking = Math.sin(progress * turn)
  if (motion.surface === 'vortex') {
    return <OrbitText {...props} motion={{
      kind: 'orbit', path: 'ring', horizontal: 1.45 * motion.depth,
      vertical: .94 * motion.depth, turns: -1, direction: -1
    }} />
  }
  if (motion.surface === 'lens') {
    const x = 50 + 52 * rocking
    return <TextLayers text={text}>
      <span aria-hidden style={{
        ...overlay, opacity: .81 * amount, transform: `scale(${1 + .47 * amount})`, transformOrigin: `${x}% 50%`,
        maskImage: `radial-gradient(ellipse 22% 72% at ${x}% 50%,#000 55%,transparent 97%)`
      }}>{text}</span>
    </TextLayers>
  }
  if (motion.surface === 'paper') {
    return <TextLayers text={text} showText={false}>
      <span aria-hidden style={{
        ...overlay, inset: '-.21em -.41em', background: 'repeating-linear-gradient(0deg,#ece4d9 0 17%,#d6bab2 18% 20%)',
        filter: `url("#${filterId}")`, boxShadow: '0 0 .09em #e05d81',
        transform: `rotate(${rocking * 2.4 * amount}deg) scaleX(${.96 + .07 * level})`
      }} />
      <span aria-hidden style={{ ...overlay, color: '#422e37', transform: `translateY(${rocking * .05 * amount}em)`, WebkitTextStroke: '0' }}>{text}</span>
      <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
        <defs><filter id={filterId} x="-12%" y="-25%" width="124%" height="150%">
          <feTurbulence type="fractalNoise" baseFrequency=".25 .16" numOctaves={2} seed={motion.seed} result="grain" />
          <feDisplacementMap in="SourceGraphic" in2="grain" scale={size * .16 * amount} />
        </filter></defs>
      </svg>
    </TextLayers>
  }
  if (motion.surface === 'scribble' || motion.surface === 'circles') {
    const pulse = Math.sin(progress * turn)
    return <TextLayers text={text} showText={false}>
      {motion.surface === 'circles' && <svg viewBox="0 0 250 80" preserveAspectRatio="none" aria-hidden style={{
        ...overlay, inset: '-70% -10%', width: '120%', height: '240%', overflow: 'visible'
      }}><ellipse cx="125" cy="40" rx="118" ry="33" fill="none" stroke={brush} strokeWidth="2" opacity={.55 * amount}
        strokeDasharray="15 4 3 3" strokeDashoffset={progress * 100} transform={`rotate(${pulse * 8} 125 40)`} /></svg>}
      <span aria-hidden style={{
        ...overlay, color: 'transparent', WebkitTextStroke: `.034em ${brush}`, opacity: .62 * amount,
        transform: `translate(${pulse * .065}em,${pulse * .045}em) skewX(${pulse * 9}deg)`
      }}>{text}</span>
      <span style={{
        ...overlay, transform: `scale(${1 - .42 * level * motion.depth}) rotate(${pulse * 3 * amount}deg)`,
        color: motion.surface === 'circles' ? brush : undefined
      }}>{text}</span>
    </TextLayers>
  }

  const rough = motion.surface === 'chalk' || motion.surface === 'graffiti'
  const granular = motion.surface === 'dust' || motion.surface === 'spray' || motion.surface === 'drip' || rough
  const wash = motion.surface === 'ripple' || motion.surface === 'distort' || motion.surface === 'ink' || motion.surface === 'drip'
  const density = (motion.surface === 'ink' ? .025 : motion.surface === 'drip' ? .42 : .13) * motion.detail
  const vertical = motion.surface === 'drip' ? density * .085 : density
  const threshold = phase === 'loop' ? .25 + .18 * level : .13 + .76 * level
  const displacement = size * motion.depth * level * (motion.surface === 'distort' ? .67 : .44)
  const opacity = wash && !granular ? alpha : phase === 'loop' ? 1 : clamp01(alpha * 1.6)
  const shift = motion.surface === 'drip' ? `translateY(${level * (phase === 'out' ? -1.08 : .87)}em) scaleY(${1 + level * 1.7})` : undefined
  const lineMask = motion.surface === 'ink'
    ? `linear-gradient(96deg,#000 ${(1 - level) * 108 - 14}%,transparent ${(1 - level) * 108 + 25}%)` : undefined
  return <TextLayers text={text} showText={false}>
    <span aria-hidden style={{
      ...overlay, color: rough ? 'transparent' : brush, opacity, transform: shift, maskImage: lineMask,
      WebkitTextStroke: rough ? `.041em ${brush}` : undefined,
      filter: `url("#${filterId}")`
    }}>{text}</span>
    {motion.surface === 'graffiti' && <span aria-hidden style={{
      ...overlay, color: 'transparent', WebkitTextStroke: `.020em ${brush}`,
      transform: `translate(${.06 * rocking}em,${.04 * rocking}em)`, opacity: .7 * amount
    }}>{text}</span>}
    {(rough || phase === 'loop') && amount < .95 && <span style={{ ...overlay, opacity: 1 - amount }}>{text}</span>}
    <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
      <defs><filter id={filterId} x="-60%" y="-165%" width="220%" height="430%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency={`${density} ${vertical}`} numOctaves={2}
          seed={motion.seed + (rough || motion.surface === 'ripple' ? phaseTick : 0)} result="grain" />
        {wash ? <feDisplacementMap in="SourceGraphic" in2="grain" scale={displacement} xChannelSelector="R" yChannelSelector="G" result="paint" />
          : <feOffset in="SourceGraphic" dx={rough ? .045 * size * rocking : 0} result="paint" />}
        {granular ? <>
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .333 .333 .333 0 0" result="noiseAlpha" />
          <feComponentTransfer in="noiseAlpha" result="grainMask"><feFuncA type="linear" slope={14} intercept={-14 * threshold} /></feComponentTransfer>
          <feComposite in="paint" in2="grainMask" operator="in" />
        </> : <feGaussianBlur in="paint" stdDeviation={motion.surface === 'distort' ? size * .13 * level : 0} />}
      </filter></defs>
    </svg>
  </TextLayers>
}

export function GlitchText({ motion, text, phase, progress, amount, color }: GraphicProps<'glitch'>) {
  const tick = Math.floor(progress * (motion.mode === 'shake' ? 28 : 19))
  const initial = phase === 'loop' ? motionLevel(phase, progress, amount) : phase === 'in' ? 1 - progress : progress
  const jitter = motion.depth * (.28 + .72 * seeded(tick, motion.seed)) * initial
  const fault = motion.mode === 'signal'
  const vhs = motion.mode === 'vhs'
  const useColor = motion.mode === 'rgb' || vhs || fault
  const bands = fault ? 9 : vhs ? 6 : 5
  const visibility = phase === 'loop' ? 1 - jitter * .32 : clamp01((1 - initial) * (motion.mode === 'flash' ? 2.5 : 1.5))
  const scanlines = 'repeating-linear-gradient(to bottom, black 0 2px, rgba(0,0,0,.30) 3px 4px)'
  return <TextLayers text={text} showText={false}>
    <span style={{
      ...overlay, opacity: visibility, color: vhs ? '#ddeaff' : color,
      textShadow: vhs ? '0 0 .16em #6579fc' : undefined,
      maskImage: vhs ? scanlines : undefined,
      filter: vhs ? `blur(${.012 + .021 * jitter}em)` : undefined
    }}>{text}</span>
    {Array.from({ length: bands }, (_, i) => {
      const x = (seeded(i + tick * 11, motion.seed) - .5) * jitter
      const y = seeded(i + tick * 13 + 7, motion.seed) * 86
      const h = fault ? 4 + (i % 5) * 3.5 : 15 + i % 3 * 2
      return <span key={i} aria-hidden style={{
        ...overlay,
        opacity: (fault ? .86 : .68) * clamp01(jitter * 2.3), color: useColor ? ['#34f4f5', '#ff3654', '#fff1ff'][i % 3] : color,
        clipPath: `inset(${y}% -110% ${Math.max(0, 100 - y - h)}% -110%)`,
        transform: `translate(${x * (fault ? 2.7 : 1.75)}em,${x * (motion.mode === 'shake' ? .34 : .12)}em)
          scaleX(${1 + jitter * .24})`,
        filter: motion.mode === 'flash' ? `blur(${jitter * .12}em)` : undefined,
        mixBlendMode: useColor ? 'screen' : undefined
      }}>{text}</span>
    })}
  </TextLayers>
}

export function FoldText({ motion, text, phase, progress, amount }: GraphicProps<'fold'>) {
  const level = motionLevel(phase, progress, amount)
  const direction = motion.direction ?? 1
  const alongX = motion.axis === 'x'
  if (motion.shape === 'space') {
    const angle = progress * 360 * direction
    const rotation = ((angle + 540) % 360 - 180) * amount
    return <span style={{
      display: 'inline-block',
      transform: `perspective(580px) translateZ(${Math.sin(progress * turn) * 50 * motion.depth * amount}px)
        rotate${alongX ? 'Y' : 'X'}(${rotation}deg)`
    }}>{text}</span>
  }
  if (motion.shape === 'page') {
    const pct = ease(phase === 'loop' ? progress : phase === 'in' ? progress : 1 - progress)
    const folded = phase === 'loop' ? level : 1 - pct
    return <TextLayers text={text} showText={false}>
      <span aria-hidden style={{
        ...overlay, clipPath: alongX ? `inset(-10% ${folded * 60}% -10% -10%)` : `inset(-10% -10% ${folded * 59}% -10%)`,
        opacity: phase === 'loop' ? 1 : clamp01(pct * 2.5)
      }}>{text}</span>
      <span aria-hidden style={{ ...overlay,
        clipPath: alongX ? `inset(-10% -10% -10% ${(1 - folded * .6) * 100}%)` : `inset(${(1 - folded * .59) * 100}% -10% -10% -10%)`,
        transformOrigin: alongX ? `${(1 - folded * .6) * 100}% center` : `center ${(1 - folded * .59) * 100}%`,
        transform: `perspective(420px) rotate${alongX ? 'Y' : 'X'}(${folded * 136 * direction}deg)`,
        opacity: .56 + .35 * pct
      }}>{text}</span>
    </TextLayers>
  }
  return <TextLayers text={text} showText={false}>
    {Array.from({ length: motion.sections }, (_, i) => {
      const from = i * 100 / motion.sections
      const to = (i + 1) * 100 / motion.sections
      const center = (from + to) / 2
      const stagger = motion.shape === 'cylinder' ? (i - (motion.sections - 1) / 2) * 23 : i % 2 ? 101 : -101
      const angle = stagger * level * motion.depth * direction
      const shift = (center - 50) * -.74 * level
      return <span aria-hidden key={i} style={{
        ...overlay,
        clipPath: alongX ? `inset(-12% ${100 - to - .1}% -12% ${from - .1}%)` : `inset(${from - .1}% -12% ${100 - to - .1}% -12%)`,
        transformOrigin: alongX ? `${center}% center` : `center ${center}%`,
        transform: `perspective(400px) translate${alongX ? 'X' : 'Y'}(${shift}%) rotate${alongX ? 'Y' : 'X'}(${angle}deg)`,
        backfaceVisibility: 'hidden',
        opacity: clamp01((1.18 - level) * 2) * (.52 + .48 * Math.abs(Math.cos(angle * Math.PI / 180)))
      }}>{text}</span>
    })}
  </TextLayers>
}

export function BubbleGlyphs({ lines, progress, amount, phase, motion }: GraphicProps<'particles'>) {
  return <GlyphLines lines={lines} render={(glyph, index) => {
    const jump = (progress + index * .21) % 1
    const scale = Math.sin(Math.PI * jump)
    return <span key={index} style={{
      display: 'inline-block', transform: `translateY(${-.65 * scale * amount * motion.speed}em) scale(${1 + .48 * scale * amount})`,
      opacity: phase === 'loop' ? .68 + .32 * scale : 1
    }}>{glyph}</span>
  }} />
}
