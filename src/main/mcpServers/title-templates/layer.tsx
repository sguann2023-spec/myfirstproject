import { useId, useMemo, type CSSProperties } from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { clamp, glyphPose, lightPass, slotPose, track } from './animation'
import { TitleArtLayer } from './art'
import { editedSlot } from './ink'
import { getTitleTemplatePreset } from './model'
import { FireEdge, FoilDust, FoilMask, ImpactTrails, SnowWake } from './particles'
import type { TitleDesign, TitleSlot, TitleTemplateProps } from './types'

const glyphs = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const center: CSSProperties = { position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }

// The project font gate has already loaded these faces by the time the layer mounts.
// Measure at one em, then fit the *complete* edited run before applying any reveals.
function layoutText(slot: TitleSlot, family: string) {
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (ctx) ctx.font = `${slot.weight ?? 850} 100px ${family}`
  const vertical = slot.orient === 'vertical'
  const aspect = slot.aspect ?? 1
  const gap = slot.tracking ?? 0
  const width = (slot.width ?? .91) * 960
  const size = (slot.size ?? .34) * 540
  const rows = slot.text.split('\n').map(row => {
    let advance = 0
    const cells = Array.from(glyphs.segment(row), ({ segment: text }) => {
      const metrics = ctx?.measureText(text)
      const w = metrics ? metrics.width / 100 : /^[\x20-\x7e]$/.test(text) ? .6 : 1
      const step = vertical ? 1 : w * aspect
      const pos = advance + step / 2
      advance += step + gap
      return { text, pos, ascent: metrics?.actualBoundingBoxAscent ?? 84, descent: metrics?.actualBoundingBoxDescent ?? 8 }
    })
    // Use the common baseline, not the visual center of every glyph (punctuation and descenders).
    const baseline = (Math.max(0, ...cells.map(cell => cell.ascent)) - Math.max(0, ...cells.map(cell => cell.descent))) / 200
    return { cells, baseline, length: advance - gap }
  })
  const longest = Math.max(.01, ...rows.map(row => row.length))
  const height = vertical ? Math.min(480, 1080 * Math.min(slot.y ?? .5, 1 - (slot.y ?? .5))) : size * 1.07
  const cross = rows.length * 1.07
  const across = vertical ? width : height
  const along = vertical ? height : width
  const stroke = (slot.outline ?? 0) + (slot.edge ? .06 : 0)
  const em = Math.min(size, across / cross, along / (longest + stroke * .55))
  const cells = rows.flatMap((row, r) => row.cells.map(cell => {
    const pos = cell.pos - row.length / 2
    const offset = (r - (rows.length - 1) / 2) * 1.07
    const u = 2 * pos / Math.max(1, row.length)
    const rise = slot.arch ?? 0
    return {
      text: cell.text, baseline: vertical ? (cell.ascent - cell.descent) / 200 : row.baseline,
      x: vertical ? -offset : pos, y: vertical ? pos : offset + rise * (u * u - .5),
      angle: Math.atan(4 * rise * u / Math.max(1, row.length)) * 180 / Math.PI
    }
  }))
  return { cells, em, aspect, width: vertical ? cross * em : longest * em, height: vertical ? longest * em : cross * em }
}

// Face gradients in the catalog use hex stops in CSS degrees. SVG strokes and
// faces share the same paint server, so increasing the ink doesn't flatten the fill.
function InkGradient({ id, paint }: { id: string; paint: string }) {
  const [angle, ...parts] = paint.slice(paint.indexOf('(') + 1, -1).split(',')
  const radians = parseFloat(angle) * Math.PI / 180
  const dx = Math.sin(radians) / 2, dy = -Math.cos(radians) / 2
  const weave = paint.startsWith('repeating-')
  const stops = parts.flatMap((part, i) => {
    const [color, ...offsets] = part.trim().split(/\s+/)
    return (offsets.length ? offsets.map(v => parseFloat(v) / (weave ? 5 : 100)) : [i / (parts.length - 1)]).map(offset => ({ color, offset }))
  })
  return <linearGradient id={id} x1={weave ? 0 : .5 - dx} y1={weave ? 0 : .5 - dy} x2={weave ? 10 * dx : .5 + dx} y2={weave ? 10 * dy : .5 + dy}
    gradientUnits={weave ? 'userSpaceOnUse' : 'objectBoundingBox'} spreadMethod={weave ? 'repeat' : 'pad'}>
    {stops.map(({ color, offset }, i) => <stop key={i} stopColor={color} offset={offset} />)}
  </linearGradient>
}

function Plate({ slot, n, index, f, light }: { slot: TitleSlot; n: number; index: number; f: number; light: ReturnType<typeof lightPass> }) {
  if (!slot.plate) return null
  const { width = (slot.width ?? .91) * 960, height = (slot.size ?? .34) * 635, dx = 0, dy = 0, skew = 0, radius = '0', polygon, border, shadow } = slot.shape ?? {}
  let sx = 1, shift = 0, origin = n === 50 ? 'center' : 'left'
  if (n === 98) {
    sx = index === 1 ? track(f, 2, 0, 3, .07, 5, .21, 6, .47, 8, .67, 10, .84, 12, .94, 15, 1)
      : track(f, 7, 0, 8, .1, 10, .28, 12, .51, 14, .74, 15, .91, 17, 1)
    if (index === 2) shift = track(f, 8, -64, 12, -12, 15, 0)
  } else if (n === 99) {
    sx = !index ? track(f, 4, 0, 7, .035, 11, .15, 13, .28, 15, .7, 17, .84, 21, .96, 27, 1)
      : track(f, 11, 0, 13, .04, 15, .24, 17, .49, 19, .77, 21, .91, 25, 1)
    if (index) origin = 'right'
  }
  return <div aria-hidden style={{ ...center, width, height, marginLeft: dx + shift, marginTop: dy, transformOrigin: `${origin} center`,
    transform: `translate(-50%,-50%) skewX(${skew}deg) scaleX(${sx}) rotate(${n === 50 ? 45 : 0}deg)`, background: slot.plate, borderRadius: radius, border, boxSizing: 'border-box',
    clipPath: polygon && `polygon(${polygon})`, boxShadow: shadow, overflow: 'hidden' }}>
    {light && (n === 74 || n === 217) && <div style={{ ...center, width: light.radius * 2, height: height * 2, marginLeft: light.x,
      transform: 'translate(-50%,-50%) skewX(-22deg)', background: 'linear-gradient(90deg, transparent, #fff7d6a8, transparent)' }} />}
  </div>
}

function Word({ slot, index, fontFamily, preset, f }: { slot: TitleSlot; index: number; fontFamily: string; preset: TitleDesign; f: number }) {
  const id = `lettering-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const n = preset.number
  const family = slot.font ? `VectCutTemplate-${slot.font}, ${fontFamily}` : fontFamily
  const { cells, em, aspect, width, height } = useMemo(() => layoutText(slot, family), [slot, family])
  const motion = slotPose(preset, slot, index, f)
  const light = lightPass(n, f, slot)
  const weight = slot.weight ?? 850
  const ink = (slot.ink ?? 0) * em
  const stroke = (slot.outline ?? (slot.stroke ? .105 : 0)) * em + ink
  const edge = stroke + (slot.edge ? .067 * em : 0)
  const [dx, dy] = slot.depth ?? [.028, .056]
  const paints = slot.paints ?? [slot.fill ?? '#fff']
  const letters = cells.map((cell, i) => {
    const g = glyphPose(n, slot, f, i, cells.length, slot.duration ?? preset.duration ?? .44)
    let text = cell.text
    if (slot.entry === 'roll' && /^\d$/.test(text)) {
      const remaining = 30 * (slot.delay ?? 0) + 12 * i / Math.max(1, cells.length - 1) + 6 - f
      if (remaining > 0) text = String((Number(text) + Math.ceil(remaining) * 3) % 10)
    }
    if (n === 68) {
      const phase = (cell.x * em + motion.x) * Math.PI / 482
      g.y -= Math.sin(phase) * 56 / em
      g.angle -= Math.cos(phase) * 20
    }
    const paint = paints[i % paints.length]
    return {
      ...g, text, paint: paint.includes('gradient(') ? `url(#${id}-ink${i % paints.length})` : paint,
      transform: `translate(${(cell.x + g.x) * em} ${(cell.y + g.y) * em}) rotate(${cell.angle + g.angle}) skewX(${slot.italic ? -10 : 0}) scale(${aspect * g.sx} ${g.sy}) translate(0 ${cell.baseline * em})`
    }
  })
  // All outer strokes are painted first, never on top of the neighboring face.
  const paintLayer = (color: string | undefined, thickness: number, x = 0, y = 0) => color && <use href={`#${id}-run`} fill={color} stroke={color} strokeWidth={thickness} x={x} y={y} />
  const vertical = slot.orient === 'vertical'
  const reveal = motion.reveal
  const flash = motion.flash
  const foil = (n === 3 || n === 9 || n === 49 || n === 55) && f < 11
  const impact = [12, 21, 25, 28, 32].includes(n) ? track(f, 2, 0, 6, .92, 9, .61, 15, 0) : 0
  const flashColor = n === 20 || n === 93 || n === 11 ? '#fff2fd' : '#fff1c0'
  // During a zoom the shadows would be evaluated over a surface much larger
  // than the canvas. Keep the flash inside the glyphs and the echoes separate.
  const baseGlow = n === 65 ? `url(#${id}-fibres)` : slot.glow
  const glow = impact > 0 ? '' : [baseGlow, flash > 0 && `drop-shadow(0 0 ${10 * flash}px ${flashColor}) brightness(${1 + flash})`, motion.blur > 0 && `blur(${motion.blur}px)`].filter(Boolean).join(' ')
  const clip = reveal >= 1 ? undefined : vertical ? `inset(-20% -100% ${(1 - reveal) * 100}% -100%)` : `inset(-100% ${(1 - reveal) * 100}% -100% 0)`
  const base: CSSProperties = { position: 'absolute', top: `${(slot.y ?? .5) * 100}%`, left: `${(slot.x ?? .5) * 100}%`, width: Math.max(width, slot.shape?.width ?? 0), height: Math.max(height, slot.shape?.height ?? 0),
    transform: `translate(-50%, -50%) translate(${motion.x}px, ${motion.y}px) rotate(${(slot.rotate ?? 0) + motion.angle}deg) scale(${motion.sx},${motion.sy})`, opacity: motion.alpha,
    pointerEvents: 'none', clipPath: clip }
  const wipe = n === 94 ? (index ? clamp((f - 1) / 13) : clamp((f - 4) / 9))
    : n === 98 ? [clamp((f - 8) / 8), clamp((f - 8) / 6), clamp((f - 13) / 5)][index]
      : n === 99 ? (index ? clamp((f - 17) / 6) : clamp((f - 13) / 8)) : 1
  return <div style={base}>
    <Plate slot={slot} n={n} index={index} f={f} light={light} />
    {n === 98 && index === 0 && <div style={{ ...center, marginLeft: -width * .5 - 24, width: 22, height: 22, borderRadius: '50%', background: '#770b19', opacity: clamp((f - 7) / 2) * (.55 + .45 * Math.cos((f - 9) * Math.PI / 12)) }} />}
    <svg aria-label={slot.text} width={width} height={height} viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}
      style={{ ...center, overflow: 'visible', fontFamily: family, fontWeight: weight, fontSize: em, whiteSpace: 'pre', filter: glow || undefined,
        opacity: wipe === 0 ? 0 : 1, clipPath: wipe < 1 ? n === 99 && index ? `inset(-50% -20% -50% ${(1 - wipe) * 100}%)` : `inset(-50% ${(1 - wipe) * 100}% -50% -20%)` : undefined }}
      textAnchor="middle" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        {paints.map((paint, i) => paint.includes('gradient(') && <InkGradient key={i} paint={paint} id={`${id}-ink${i}`} />)}
        <g id={`${id}-run`}>{letters.map(({ text, transform, alpha }, i) => <text key={i} id={`${id}-${i}`} transform={transform} opacity={alpha}>{text}</text>)}</g>
        {light && <linearGradient id={`${id}-shine`} gradientUnits="userSpaceOnUse" x1={light.x - light.radius} y1={-light.radius * .32} x2={light.x + light.radius} y2={light.radius * .32}>
          <stop stopColor="white" stopOpacity={0} /><stop offset=".35" stopColor="#fff9e8" stopOpacity={light.intensity * .55} />
          <stop offset=".5" stopColor="white" stopOpacity={light.intensity} /><stop offset="1" stopColor="white" stopOpacity={0} />
        </linearGradient>}
        {light && <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x={-600} y={-400} width={1200} height={800}>{paintLayer('#fff', edge)}</mask>}
        {n === 65 && <filter id={`${id}-fibres`} x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".067 .044" numOctaves="2" seed="21" result="weft" />
        <feDisplacementMap in="SourceGraphic" in2="weft" scale="7" xChannelSelector="R" yChannelSelector="B" result="wool" />
        <feColorMatrix in="weft" type="saturate" values="0" result="fibre" />
        <feComposite in="fibre" in2="wool" operator="in" result="grain" />
        <feBlend in="wool" in2="grain" mode="soft-light" />
      </filter>}
        {foil && <FoilMask f={f} id={id} />}
      </defs>
      {n === 315 && cells.map((cell, i) => <circle key={i} cx={cell.x * em} cy={cell.y * em} r={em * .805} fill={i % 2 ? '#ffeb9d' : '#ffcf70'} />)}
      {(n === 4 || n === 43) && <FireEdge n={n} f={f} id={id} width={width} height={height} edge={edge} />}
      {impact > 0 && <ImpactTrails id={id} width={width} height={height} color={slot.stroke ?? flashColor} strength={impact} />}
      <g mask={foil ? `url(#${id}-foil)` : undefined}>
        {paintLayer(slot.shadow, edge + em * .018, dx * em, dy * em)}
        {paintLayer(slot.edge, edge)}
        {paintLayer(slot.stroke, stroke)}
        {letters.map(({ paint, flash: flare, blur }, i) => <use key={i} href={`#${id}-${i}`} fill={paint} stroke={ink ? paint : 'none'} strokeWidth={ink}
          style={{ filter: blur || flare ? `blur(${blur * em}px) brightness(${1 + flare})` : undefined }} />)}
        {flash > 0 && <use href={`#${id}-run`} fill={flashColor} stroke={flashColor} strokeWidth={stroke} opacity={flash * .49} />}
        {light && <rect x={-600} y={-400} width={1200} height={800} mask={`url(#${id}-mask)`} fill={`url(#${id}-shine)`} />}
      </g>
      {(n === 3 || n === 9) && <FoilDust f={f} id={id} width={width} height={height} />}
      {n === 27 && <SnowWake f={f} id={id} width={width} height={height} />}
    </svg>
  </div>
}

export function TitleTemplateLayer({ presetId, style, fontFamily }: { presetId: string; style: TitleTemplateProps; fontFamily: string }) {
  const frame = useCurrentFrame()
  const { width, height, fps, durationInFrames } = useVideoConfig()
  const design = getTitleTemplatePreset(presetId)
  const preset = useMemo(() => design && ({
    ...design, layout: design.layout.map((slot, i) => editedSlot(slot, style.texts[i] ?? slot.text, fontFamily))
  }), [design, style.texts, fontFamily])
  if (!preset) return null
  // Remotion supplies the enclosing Sequence's local frame and duration. A short
  // edit must still reach the readable hold; longer cuts retain the recorded tempo.
  const duration = durationInFrames / fps
  const time = durationInFrames === 1 ? 1.5 : frame / fps * Math.max(1, 1.6 / duration)
  const progress = clamp(time / Math.max(.04, preset.duration ?? .44))
  const scale = Math.min(width / 960, height / 540) * style.size
  const n = preset.number
  const fade = n === 314 && durationInFrames > 2 ? clamp((durationInFrames - frame - 1) / Math.min(fps / 3, durationInFrames / 4)) : 1
  // The moving tile itself paints its backing. A second static copy would
  // expose the full card before the incoming strip or flip has begun.
  const plateIsBacking = [50, 201, 204, 206, 207, 217, 221, 223, 224, 229].includes(n)
  const artProgress = [1, 2, 5, 9, 11, 14, 19, 22, 23, 27, 30, 33, 37, 48, 60, 83, 89, 102, 201, 209, 210, 211, 215, 217, 302, 303, 304, 307, 308, 310, 311, 312, 313, 318, 320].includes(n) ? 1 : progress
  return <AbsoluteFill style={{ pointerEvents: 'none' }}>
    <div style={{ width: 960, height: 540, position: 'absolute', left: `${style.x * 100}%`, top: `${style.y * 100}%`, transform: `translate(-50%, -50%) scale(${scale})`, opacity: fade }}>
      {!plateIsBacking && <TitleArtLayer preset={preset} progress={artProgress} time={time} />}
      {preset.layout.map((slot, index) => <Word key={index} slot={slot} index={index} fontFamily={fontFamily} preset={preset} f={time * 30} />)}
      <TitleArtLayer preset={preset} progress={artProgress} time={time} foreground />
    </div>
  </AbsoluteFill>
}
