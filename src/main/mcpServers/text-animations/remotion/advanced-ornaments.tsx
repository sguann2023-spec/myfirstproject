import React from 'react'
import type { CSSProperties } from 'react'
import { clamp01, ease, GlyphLines, motionLevel, overlay, seeded, TextLayers, turn } from './advanced-layout'
import type { GraphicProps } from './advanced-layout'
import { FlameText } from './flame'
import { BubbleGlyphs } from './advanced-texture'

type ParticleKind = GraphicProps<'particles'>['motion']['shape']

function ParticleShape({ shape, color }: { shape: ParticleKind; color: string }) {
  if (shape === 'snow') return <svg width="100%" height="100%" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
    <path d="M12 1v22M2.5 6.5l19 11M2.5 17.5l19-11M9 4l3 3 3-3m-6 16 3-3 3 3M4 10l4-1-1-4m10 14-1-4 4-1M4 14l4 1-1 4m10-14-1 4 4 1" />
  </svg>
  if (shape === 'spark') return <svg width="100%" height="100%" viewBox="0 0 24 24">
    <path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" fill={color} />
  </svg>
  if (shape === 'bubble') return <span style={{
    ...overlay, borderRadius: '50%', border: `1px solid ${color}`,
    background: 'radial-gradient(circle at 28% 25%,#ffffffbf 0%,transparent 32%,transparent 55%,#94fcf8a1 92%)'
  }} />
  return <span style={{
    ...overlay, background: color, borderRadius: shape === 'dust' ? '50%' : undefined,
    clipPath: shape === 'shard' ? 'polygon(3% 12%,98% 30%,69% 96%,12% 73%)' : undefined
  }} />
}

export function ParticleText(props: GraphicProps<'particles'>) {
  const { motion, text, phase, progress, amount, color } = props
  const breaking = motion.shape === 'shard' && phase === 'out'
  const burst = motion.behavior === 'burst'
  const loop = phase === 'loop'
  const coverage = phase === 'out' ? 1 - progress : progress
  const alpha = loop ? 1 : phase === 'in' ? ease(progress * 2.5) : 1 - ease(progress * (breaking ? 2.55 : 1.2))
  const textMotion: CSSProperties = {
    ...overlay, opacity: alpha,
    filter: phase === 'in' && motion.glow ? `blur(${motion.glow * .11 * (1 - ease(progress * 2))}em)` : undefined,
    textShadow: motion.glow ? `0 0 ${(1 - coverage) * motion.glow * .22}em ${motion.color}` : undefined,
    transform: motion.behavior === 'fountain' ? `rotate(${Math.sin(progress * turn) * 23 * amount}deg) scale(${.85 + .25 * Math.sin(progress * Math.PI)})` : undefined,
    maskImage: motion.behavior === 'sweep' ? `linear-gradient(to right,#000 ${128 * ease(progress) - 32}%,transparent ${127 * ease(progress) + 8}%)` : undefined
  }
  return <TextLayers text={text} showText={false}>
    {motion.shape === 'bubble' ? <span style={overlay}><BubbleGlyphs {...props} /></span> : <span style={textMotion}>{text}</span>}
    {breaking && Array.from({ length: 32 }, (_, i) => {
      const x = i % 8
      const y = Math.floor(i / 8)
      const r = seeded(i, motion.seed)
      const angle = turn * seeded(i, motion.seed + 90)
      const split = ease((progress - r * .16) / .84)
      const travel = split * motion.speed * (.48 + r * 1.10)
      return <span key={`shard-${i}`} aria-hidden style={{
        ...overlay, opacity: clamp01(split * 8) * (1 - split) ** .6,
        clipPath: `inset(${25 * y}% ${100 - (x + 1) * 12.5}% ${100 - (y + 1) * 25}% ${x * 12.5}%)`,
        transformOrigin: `${(x + .5) * 12.5}% ${(y + .5) * 25}%`,
        transform: `translate(${Math.cos(angle) * travel * 2.1}em,${(Math.sin(angle) * travel + split ** 2 * .51) * 2.1}em)
          rotate(${(r - .5) * 350 * split}deg)`
      }}>{text}</span>
    })}
    {Array.from({ length: motion.count }, (_, i) => {
      const r = seeded(i, motion.seed)
      const s = seeded(i, motion.seed + 31)
      const t = seeded(i, motion.seed + 97)
      const lead = r * .53
      const p = loop ? (progress + r) % 1 : clamp01((progress - lead) / (1 - lead))
      const a = s * turn
      const spread = motion.speed * p
      let x = 100 * r
      let y = (s - .5) * 1.3
      let offset = Math.cos(a) * spread * .24
      if (burst) {
        x = 30 + r * 40
        offset = Math.cos(a) * spread * (1.15 + t)
        y = Math.sin(a) * spread * (1.05 + r) + p ** 2 * .43
      } else if (motion.behavior === 'sweep') {
        x = Math.min(112, -9 + 126 * progress + (s - .5) * 42)
        y += (p - .34) * (t - .55) * 3
      } else if (motion.behavior === 'fall') {
        y += -1.90 + 3.85 * spread
      } else {
        y += -spread * (1.24 + s * .72)
      }
      const tint = motion.shape === 'confetti' ? ['#f9cb5b', '#fc674e', '#fff5d3', motion.color][i % 4]
        : motion.shape === 'shard' ? color : motion.color
      const radius = (motion.shape === 'bubble' ? .34 : motion.shape === 'dust' ? .069 : .155) * (.53 + t)
      return <span key={i} aria-hidden style={{
        position: 'absolute', left: `${x}%`, top: '50%', width: `${radius}em`, height: `${radius}em`, color: tint,
        opacity: clamp01(Math.sin(Math.PI * p) * (1.2 + s)) * amount * (loop ? .76 + .24 * t : 1),
        filter: motion.glow ? `drop-shadow(0 0 ${.12 * motion.glow}em ${tint})` : undefined,
        transform: `translate(${offset}em,${y}em) rotate(${(r - .5) * p * 480}deg)`
      }}><ParticleShape shape={motion.shape} color={tint} /></span>
    })}
  </TextLayers>
}

const starPath = 'M32 4l7 16 18 2-13 13 3 18-15-9-16 9 3-18L6 22l18-2z'

type Asset = GraphicProps<'prop'>['motion']['asset']

function PropArt({ asset, color }: { asset: Asset; color?: string }) {
  const art = (() => {
    switch (asset) {
      case 'star':
        return <><path d={starPath} fill={color ?? '#ffdf59'} stroke="#ffd27a" strokeWidth="3" strokeLinejoin="round" />
          <circle cx="26" cy="31" r="2" fill="#77422d" /><circle cx="37" cy="31" r="2" fill="#77422d" />
          <path d="M28 37q5 5 10 0" fill="none" stroke="#e58748" strokeWidth="2" /></>
      case 'heart':
        return <><path d="M32 57C9 43 1 33 4 21c3-15 20-17 28-5 8-12 25-10 28 5 3 12-5 22-28 36z" fill={color ?? '#fa454f'} />
          <path d="M12 24c-1-7 6-11 12-8" fill="none" stroke="#ffd3bc" strokeWidth="4" strokeLinecap="round" /></>
      case 'note':
        return <g fill={color ?? '#ffe16b'}><path d="M23 39V11L49 4v34h-5V17l-16 5v24h-5z" /><ellipse cx="20" cy="47" rx="9" ry="6" transform="rotate(-20 20 47)" /><ellipse cx="42" cy="39" rx="9" ry="6" transform="rotate(-20 42 39)" /></g>
      case 'sticky':
        return <><path d="M12 9h41v32L39 55H12z" fill={color ?? '#ffdf77'} /><path d="M53 41H39v14z" fill="#f7ae54" /><path d="M18 22h29m-29 8h22m-22 8h15" stroke="#e4a85d" strokeWidth="2" strokeLinecap="round" /></>
      case 'hat':
        return <><path d="M9 46l8-24C24 6 40 7 50 25l4 10-11 4-8-10-5 18z" fill={color ?? '#e54742'} /><rect x="7" y="43" width="34" height="12" rx="5" fill="#fff3e5" /><circle cx="53" cy="38" r="7" fill="#fff3e5" /></>
      case 'cursor':
        return <path d="M14 5l31 33-14 2 8 17-8 4-8-17-10 9z" fill={color ?? '#fff'} stroke="#264256" strokeWidth="2.6" strokeLinejoin="round" />
      case 'megaphone':
        return <><path d="M7 26h16L54 12v40L23 39H7z" fill={color ?? '#f7f2ec'} /><path d="M17 38h12l-4 17h-8z" fill="#fb9c43" /><path d="M52 12v40" stroke="#f59c51" strokeWidth="5" /></>
      case 'rabbit':
        return <><ellipse cx="23" cy="18" rx="8" ry="17" fill="#fffaf7" transform="rotate(-15 23 18)" /><ellipse cx="42" cy="18" rx="8" ry="17" fill="#fffaf7" transform="rotate(13 42 18)" />
          <ellipse cx="23" cy="16" rx="3" ry="11" fill="#ffb9cc" transform="rotate(-15 23 16)" /><ellipse cx="42" cy="17" rx="3" ry="11" fill="#ffb9cc" transform="rotate(13 42 17)" />
          <ellipse cx="32" cy="42" rx="24" ry="17" fill={color ?? '#fffaf7'} /><circle cx="24" cy="40" r="2" fill="#553842" /><circle cx="41" cy="40" r="2" fill="#553842" />
          <ellipse cx="32" cy="47" rx="4" ry="3" fill="#f3819f" /><ellipse cx="16" cy="48" rx="5" ry="3" fill="#fac1d2" /><ellipse cx="48" cy="48" rx="5" ry="3" fill="#fac1d2" /></>
      case 'snow':
        return <><path d="M2 45c6-15 12-13 18-9 4-14 21-21 30-7 6 3 12 7 12 16-20 4-41 4-60 0z" fill={color ?? '#e9f8ff'} /><path d="M5 42c12 2 20-14 29-14s13 12 23 12" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" /><circle cx="18" cy="14" r="2" fill="#fff" /><circle cx="52" cy="17" r="3" fill="#d8f7ff" /></>
      case 'car':
        return <><path d="M7 40l5-11 10-3 5-12h14l9 14h5l5 10-4 9H8z" fill={color ?? '#ffca55'} stroke="#fff1af" strokeWidth="2" /><path d="M27 25l3-7h9l5 8z" fill="#9fe2ff" /><circle cx="18" cy="46" r="7" fill="#252b39" /><circle cx="49" cy="46" r="7" fill="#252b39" /><path d="M10 35h43" stroke="#fff39d" strokeWidth="2" /></>
      case 'candy':
        return <><path d="M21 22 4 13l1 24 16-4m22-11 17-9-1 24-16-4" fill={color ?? '#fa8fc3'} /><circle cx="32" cy="29" r="18" fill="#f7b4d8" /><path d="M24 14c16 5 21 18 17 31m-22-8c8-7 14-6 24-4" fill="none" stroke="#f35a91" strokeWidth="4" /></>
      case 'tree':
        return <><path d="M32 5l-14 18h7L12 36h8L6 51h52L44 36h8L39 23h7z" fill={color ?? '#31c0a0'} /><rect x="27" y="51" width="10" height="8" rx="2" fill="#b86f42" /><path d="M32 3l2.2 4.8 5.4.6-4.1 3.5 1.2 4.9-4.7-2.6-4.6 2.6 1-4.9-4-3.5 5.3-.6z" fill="#ffd76a" /><circle cx="23" cy="32" r="3" fill="#fa8b89" /><circle cx="38" cy="41" r="3" fill="#ffdc7c" /></>
      case 'ghost':
        return <><path d="M9 55c4-7 2-16 3-25C13 15 22 8 32 8s20 7 21 22c1 10 0 16 4 25-8 0-9-5-13-5-4 0-7 6-12 6s-7-6-12-6c-4 0-6 5-11 5z" fill={color ?? '#ff97bc'} /><ellipse cx="26" cy="32" rx="3" ry="4" fill="#5d4268" /><ellipse cx="40" cy="32" rx="3" ry="4" fill="#5d4268" /><path d="M28 42q5 3 10 0" stroke="#794e70" fill="none" strokeWidth="2" /></>
      case 'bag':
        return <><path d="M22 15l-7-10c10-2 23-2 34 0l-7 10c8 8 17 17 16 30-1 12-10 16-26 16S7 57 6 45c-1-13 8-22 16-30z" fill={color ?? '#f04b34'} /><path d="M20 16q12 6 24 0" stroke="#ffc65b" strokeWidth="4" fill="none" /><circle cx="32" cy="39" r="11" fill="#ffcf61" /><path d="M26 39h12m-6-6v12" stroke="#ab4933" strokeWidth="2.6" strokeLinecap="round" /></>
      case 'alarm':
        return <><circle cx="32" cy="34" r="19" fill="#ff6153" stroke="#ffe6cb" strokeWidth="4" /><path d="M32 23v13m0 7v2" stroke="#fff" strokeWidth="4" strokeLinecap="round" /><path d="M11 16l-6-6m48 6 6-6M32 8V1" stroke={color ?? '#ffad67'} strokeWidth="3" strokeLinecap="round" /></>
      case 'loading':
        return <><path d="M13 35a19 19 0 1 1 8 13" fill="none" stroke="#ffffff55" strokeWidth="5" /><path d="M13 35a19 19 0 0 1 19-21" fill="none" stroke={color ?? '#fff'} strokeWidth="5" strokeLinecap="round" /></>
      case 'firework':
        return <><path d="M32 5v53M5 32h54M12 12l40 40m0-40L12 52" stroke={color ?? '#ff7853'} strokeWidth="3" strokeLinecap="round" /><circle cx="32" cy="32" r="7" fill="#ffedaf" /></>
    }
  })()
  return <svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden>{art}</svg>
}

export function PropText({ motion, text, lines, phase, progress, amount }: GraphicProps<'prop'>) {
  const loop = phase === 'loop'
  const count = lines.reduce((sum, line) => sum + line.length, 0)
  const p = loop ? progress : clamp01(progress * motion.speed)
  const travel = loop ? p : ease(p)
  const hop = Math.abs(Math.sin(travel * Math.PI * (loop ? 4 : 3)))
  const hit = loop ? amount : Math.sin(Math.PI * p) ** .55
  const largeBurst = motion.asset === 'bag'
  const firework = motion.asset === 'firework'
  const follow = motion.asset === 'star' || motion.asset === 'heart' || motion.asset === 'note'
    || motion.asset === 'hat' || motion.asset === 'tree' || motion.asset === 'rabbit' || motion.asset === 'ghost'
  const objectX = follow ? -7 + travel * 111 : motion.asset === 'cursor' ? 20 + 59 * travel : 50 + 29 * Math.sin(travel * turn)
  const objectY = follow ? -.76 - hop * motion.height : motion.asset === 'snow' ? -.72 - .62 * (1 - travel) : -1.1 * hop * motion.height
  const objectAlpha = loop ? amount : follow ? hit : clamp01(hit * 1.5)
  const graphicScale = motion.size * (.72 + .28 * hit)
  const glyphs = <GlyphLines lines={lines} render={(glyph, index) => {
    const contact = Math.max(0, 1 - Math.abs(travel - index / Math.max(1, count - 1)) * Math.min(count, 6)) * hit
    const wobble = motion.asset === 'car' ? Math.sin(p * turn * 4 + index) * (1 - p)
      : loop ? Math.sin(p * turn + index * .67) * amount : contact
    let alpha = loop ? 1 : ease(p * (follow ? 6 : 3) + .03)
    if (firework) alpha = clamp01(progress * (count + 1) - index)
    return <span key={index} style={{
      display: 'inline-block', opacity: alpha,
      transform: `translateY(${wobble * (follow ? .56 : -.24) * motion.height}em)
        rotate(${wobble * (motion.asset === 'cursor' ? 26 : 11)}deg) scale(${1 + wobble * .23})`
    }}>{glyph}</span>
  }} />
  return <div style={{ position: 'relative' }}>
    {glyphs}
    {firework && progress < .94 && <span aria-hidden style={{
      position: 'absolute', top: '.11em', left: `${progress * 100}%`, height: '.91em', width: '.38em', background: '#f04929'
    }} />}
    {largeBurst && Array.from({ length: 5 }, (_, i) => {
      const spread = Math.sin(Math.PI * p)
      return <span key={i} aria-hidden style={{
        ...overlay, opacity: .44 * spread * amount,
        transform: `translate(${(i - 2) * spread * 1.1}em,${(i % 2 ? -1 : 1) * spread * (.6 + .24 * i)}em) rotate(${(i - 2) * 14}deg)`
      }}>{text}</span>
    })}
    {(largeBurst || firework || motion.asset === 'candy' || motion.asset === 'snow') && Array.from({ length: largeBurst ? 38 : 14 }, (_, i) => {
      const r = seeded(i, 27)
      const offset = (p + seeded(i, 15) * .38) % 1
      const distance = motion.height * offset * (1 + seeded(i, 4)) * (largeBurst ? 2.1 : .73)
      const tint = motion.asset === 'snow' ? '#e9f7ff' : ['#ff6850', '#ffd560', '#ffffff', '#ef9151'][i % 4]
      return <span key={i} aria-hidden style={{
        position: 'absolute', left: `${22 + r * 56}%`, top: '50%', width: `${.065 + .12 * r}em`, height: `${.065 + .12 * r}em`,
        opacity: Math.sin(Math.PI * offset) * objectAlpha,
        transform: `translate(${Math.cos(r * turn * 2) * distance}em,${Math.sin(r * turn * 2) * distance + p * p * .57}em) rotate(${r * p * 700}deg)`
      }}><ParticleShape shape={motion.asset === 'snow' ? 'snow' : 'confetti'} color={tint} /></span>
    })}
    <div aria-hidden style={{
      position: 'absolute', left: `${objectX}%`, top: '3%',
      width: `${graphicScale}em`, height: `${graphicScale}em`, opacity: objectAlpha,
      transform: `translate(-50%, -56%) translateY(${objectY}em) rotate(${motion.asset === 'loading' ? p * 360 : (travel - .5) * 54}deg)`
    }}><PropArt asset={motion.asset} color={motion.color} /></div>
    {motion.asset === 'car' && <div aria-hidden style={{
      position: 'absolute', left: `${98 - travel * 62}%`, top: '90%', width: `${motion.size}em`, height: `${motion.size}em`,
      opacity: .66 * hit, transform: 'scaleX(-1) translate(50%,-50%)'
    }}><PropArt asset="car" color="#f0779f" /></div>}
  </div>
}

export function EnergyText(props: GraphicProps<'energy'>) {
  const { motion, text, phase, progress, amount } = props
  if (motion.mode === 'flame') return <FlameText {...props} />
  const alpha = phase === 'loop' ? amount : Math.sin(Math.PI * progress) ** .72
  const glow = motion.colors[1]
  const visible = phase === 'loop' ? 1 : Math.min(1, progress * 3.8)
  const frame = Math.floor(progress * 31)
  return <TextLayers text={text} style={{ opacity: visible, textShadow: `0 0 ${motion.size * .17 * alpha}em ${glow}` }}>
    <svg viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden style={{
      ...overlay, inset: '-26% -8%', width: '116%', height: '152%', overflow: 'visible'
    }}>{Array.from({ length: motion.mode === 'bolt' ? 3 : 2 }, (_, i) => {
      const points = Array.from({ length: 17 }, (_, j) => {
        const x = j / 16 * 360
        const wave = i === 0 ? Math.sin(j * .49 + progress * turn) * 20 : Math.cos(j * .58 - progress * 5) * 18
        const y = (i % 2 ? 70 : 27) + wave + (seeded(j + frame * 17, motion.seed + i * 17) - .5) * 26 * motion.size
        return `${x},${y}`
      }).join(' ')
      return <g key={i} opacity={alpha * (.54 + .44 * seeded(frame, motion.seed + i))}>
        <polyline points={points} fill="none" stroke={glow} strokeWidth={3.8 * motion.size}
          strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 6px ${glow})` }} />
        <polyline points={points} fill="none" stroke={motion.colors[0]} strokeWidth={1.35}
          strokeLinejoin="round" pathLength={100} strokeDasharray={motion.mode === 'bolt' ? '61 14 25' : '41 19 26 14'}
          strokeDashoffset={-100 * progress} />
      </g>
    })}</svg>
  </TextLayers>
}
