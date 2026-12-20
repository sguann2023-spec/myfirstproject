import React from 'react'
import { interpolate } from 'remotion'
import type { BendMotion } from '../catalog/combined'

const sample = (t: number, times: number[], values: number[]) =>
  interpolate(t, times, values, { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })

// Offsets are canvas fractions relative to the resting baseline, sampled from the 30 fps export.
const bounceTimes = [0, 1, 2, 3, 4, 5, 6.7, 8, 9, 10, 11.5, 13, 15, 17, 18.5, 21]
export function upperRightBounce(progress: number, width: number, height: number): React.CSSProperties {
  const t = progress * 21
  const x = sample(t, bounceTimes, [.36, .33, .28, .17, .07, 0, 0, 0, -.01, -.01, 0, 0, 0, 0, 0, 0])
  const y = sample(t, bounceTimes, [-.99, -.72, -.68, -.62, -.44, -.15, .30, .195, .065, -.05, -.155, -.04, .04, 0, -.026, 0])
  const angle = sample(t, bounceTimes, [88, 77, 67, 55, 36, 11, -16, -11, -4, 5, 10, 3, -4, 0, 1, 0])
  return {
    transform: `translate3d(${x * width}px,${y * height}px,0) rotate(${angle}deg)`,
    opacity: Math.min(1, t * 1.3),
    filter: t < 5 ? `blur(${(5 - t) * .012}em)` : undefined
  }
}

const overlay: React.CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' }
const heartPath = 'M24 42C19 38 3 28 3 16C3 4 18 1 24 12C30 1 45 4 45 16C45 28 29 38 24 42Z'
const satellites = [
  { x: .10, y: 1.05, angle: -16 }, { x: .69, y: -1.00, angle: 10 }, { x: .92, y: 1.10, angle: 18 }
]

export function HeartbeatMoment({ progress: p, text, glyphs, accent }: { progress: number; text: string; glyphs: string[]; accent: string }) {
  const turn = sample(p, [0, .065, .16, .32, 1], [-88, -53, -10, 0, 0])
  const glow = sample(p, [0, .12, .68, .85, 1], [.5, 1, 1, .28, 0])
  const zoom = sample(p, [0, .16, .5, .80, 1], [1.36, 1.16, 1.12, 1.08, 1])
  const orbit = sample(p, [0, .22, .57, .82, 1], [.3, .75, 1, 1.26, 1.38])
  const mix = sample(p, [.3, .5], [0, 1])
  return (
    <div style={{ position: 'relative', perspective: '12em' }}>
      <div style={{ transform: `scale(${zoom}) rotateY(${turn}deg)`, transformStyle: 'preserve-3d' }}>
        {[-1, 1, 2].map((step) => <span aria-hidden key={step} style={{
          ...overlay, opacity: glow * .34, color: accent, filter: 'blur(.045em)',
          transform: `translateX(${step * glow * .13}em)`
        }}>{text}</span>)}
        <span style={{ position: 'relative', textShadow: glow ? `0 0 ${glow * .10}em white, 0 0 ${glow * .18}em ${accent}, 0 0 ${glow * .30}em ${accent}` : undefined }}>{text}</span>
      </div>
      {satellites.map(({ x, y, angle }, index) => <div aria-hidden key={index} style={{
        position: 'absolute', left: `${(x + (1 - orbit) * .24) * 100}%`, top: '50%', width: '1em', height: '1em', lineHeight: 1,
        opacity: sample(p, [0, .10, .68, .85, 1], [0, 1, 1, 0, 0]),
        transform: `translate(-50%, -50%) translateY(${y * orbit * 1.10}em) rotate(${angle * (1 - mix)}deg) scale(${.64 + orbit * .37})`,
        filter: `drop-shadow(0 0 .12em ${accent})`
      }}>
        <span style={{ ...overlay, opacity: 1 - mix }}>{glyphs[[0, Math.floor(glyphs.length / 2), glyphs.length - 1][index]]}</span>
        <svg viewBox="0 0 48 48" style={{ ...overlay, width: '100%', height: '100%', opacity: mix }}><path fill="white" d={heartPath} /></svg>
      </div>)}
    </div>
  )
}

// Bend the strokes within each glyph. Adjacent strips follow the tangent of the same traveling sine.
function WaveGlyph({ char, index, progress, amount, bend }: {
  char: string; index: number; progress: number; amount: number; bend?: BendMotion
}) {
  const frequency = bend?.frequency ?? 1.57
  const amplitude = bend?.amplitude ?? .32
  return <span style={{ display: 'inline-block', position: 'relative' }}>
    <span style={{ visibility: 'hidden' }}>{char}</span>
    {[0, 1, 2, 3].map((strip) => {
      const phase = (index + (strip + .5) / 4) * frequency - progress * Math.PI * 2 + 1.16
      const dy = Math.sin(phase) * amplitude * amount
      const slope = Math.cos(phase) * amplitude * frequency * amount * (bend?.skew ?? 1)
      return <span key={strip} aria-hidden style={{
        ...overlay, transformOrigin: `${(strip + .5) * 25}% 50%`,
        transform: `translateY(${dy}em) skewY(${Math.atan(slope)}rad)`,
        clipPath: `inset(-60% ${(3 - strip) * 25 - .12}% -60% ${strip * 25 - .12}%)`
      }}>{char}</span>
    })}
  </span>
}

export function GlyphMotion({ lines, progress, mode, amount = 1, bend }: {
  lines: string[][]; progress: number; amount?: number; mode: 'wave' | 'type-in' | 'type-out'; bend?: BendMotion
}) {
  const count = lines.reduce((sum, line) => sum + line.length, 0)
  const typingProgress = mode === 'type-out' ? 1 - progress : Math.max(0, (progress - .16) / .84)
  const visible = Math.min(count, Math.floor(typingProgress * (count + 1)))
  const caretOn = visible < count && (mode !== 'type-out' || progress < 1) && Math.floor(progress * 6) % 3 !== 2
  let index = 0
  let caretPlaced = false
  return <>{lines.map((line, row) => <div key={row} style={{ minHeight: '1.15em' }}>{line.map((char) => {
    const i = index++
    if (mode === 'wave') return <WaveGlyph key={i} char={char} index={i} progress={progress} amount={amount} bend={bend} />
    const caret = caretOn && i === visible && !caretPlaced
    if (caret) caretPlaced = true
    return <span key={i} style={{ display: 'inline-block', position: 'relative' }}>
      <span style={{ visibility: i < visible ? 'visible' : 'hidden' }}>{char}</span>
      {caret && <span style={{ position: 'absolute', left: 0, top: '.99em', width: '.55em', height: '.07em', background: 'currentColor' }} />}
    </span>
  })}</div>)}</>
}
