import { useId, useMemo } from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'

import { FlowerFaces, InkGradient, InkMarks, inkColor } from './ink-art'
import { getFlowerTextPreset } from './model'
import { FlowerOrnamentArt } from './ornament-art'
import { FlowerPlateArt } from './paper-art'
import type { FlowerRun, FlowerStyle, FlowerTextProps, LetterCell } from './types'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// The source uses a 166.4 px advance at 1080p and the same face even on very
// large backplates. Use the actual advance for Latin text, not a full CJK cell.
function layout(text: string, family: string, preset: FlowerStyle) {
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (ctx) ctx.font = `100px ${family}`
  const decorated = (preset.background && preset.background !== 'stripe') || preset.ornament
  return text.split('\n').map(line => {
    let width = 0
    const cells: LetterCell[] = []
    for (const { segment: glyph } of segmenter.segment(line)) {
      const natural = ctx?.measureText(glyph).width ?? 100
      const advance = Math.max(natural, decorated && glyph.trim() ? 100 : 0) + (preset.tracking ?? 0) * 100
      if (glyph.trim()) cells.push({ glyph, x: width + advance / 2, advance, index: cells.length })
      width += advance
    }
    return { cells, line, width: Math.max(1, width) }
  })
}

// Paint one complete contour at a time. Adjacent letters merge on the outer
// colors without a later letter erasing the previous letter's ink or keylines.
function Lettering({ run }: { run: FlowerRun }) {
  const { id, cells, preset, width } = run
  const n = preset.number
  const letters = `#${id}-letters`
  const contours = [...(preset.contours ?? []), ...(preset.strokes ?? [])]
  const halo = preset.strokes?.[0]?.[1] ?? 0
  const haloWidth = n === 75 ? [39, 28, 17, 8] : n === 43 ? [11, 6] : []
  return <g strokeLinejoin={preset.join ?? 'round'} strokeMiterlimit={2}>
    <defs>
      {cells.map(({ index, x, glyph }) => <text key={index} id={`${id}-${index}`} x={x} y={93} textAnchor="middle" fontSize={100}>{glyph}</text>)}
      <g id={`${id}-letters`}>
        {cells.map(({ index }) => <use key={index} href={`#${id}-${index}`} />)}
      </g>
      {n === 4 && <pattern id={`${id}-hatch`} patternUnits="userSpaceOnUse" width={4.6} height={4.6} patternTransform="rotate(-43)">
        <rect width={4.6} height={4.6} fill="#040303" /><rect width={2.9} height={4.6} fill="#fff" />
      </pattern>}
      {contours.map(([ink], i) => <InkGradient key={i} ink={ink} id={`${id}-edge${i}`} width={width} />)}
    </defs>
    {preset.background && <FlowerPlateArt run={run} />}
    {preset.ornament && <FlowerOrnamentArt run={run} layer="behind" />}
    {preset.glow?.map(([color, blur], i) => <use key={`glow${i}`} href={letters} fill={color} stroke={color}
      strokeWidth={haloWidth[i] ?? halo * 100 + 4} style={{ filter: `blur(${blur * 100}px)` }} />)}
    {preset.shadows?.slice().reverse().map(([color, x, y, blur], i) => <use key={`shadow${i}`} href={letters} x={x * 100} y={y * 100}
      stroke={color} fill={color} strokeWidth={n === 72 ? 14 : halo * 100 + 1.8} style={{ filter: blur ? `blur(${blur * 100}px)` : undefined }} />)}
    {contours.map(([ink, weight, x = 0, y = 0], i) => {
      const color = n === 4 && i === 1 ? `url(#${id}-hatch)` : inkColor(ink, `${id}-edge${i}`)
      return <use key={i} href={letters} fill={color} stroke={color} strokeWidth={weight * 100 + 1.8} x={x * 100} y={y * 100} />
    })}
    <InkMarks run={run} />
    <FlowerFaces run={run} />
    {preset.ornament && <FlowerOrnamentArt run={run} layer="front" />}
  </g>
}

export function FlowerTextLayer({ presetId, style, fontFamily }: { presetId: string; style: FlowerTextProps; fontFamily: string }) {
  const current = useCurrentFrame()
  const { width, height, fps } = useVideoConfig()
  const preset = getFlowerTextPreset(presetId)
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const family = preset?.font === 'serif' ? `VectCutFlowerSerif, ${fontFamily}` : fontFamily
  const lines = useMemo(() => preset ? layout(style.text, family, preset) : [], [style.text, family, preset])
  if (!preset) return null
  // The artwork is on held cels, not interpolated wall-clock CSS animations.
  // Compute every exposure directly, including after a seek or an fps change.
  const frame = Math.max(0, Math.floor(current * 30 / fps + 1e-6))
  const spacing = preset.ornament ? 175 : preset.background ? 155 : 135
  const longest = Math.max(100, ...lines.map(line => line.width))
  const unit = Math.min(
    style.size * Math.min(width, height) * (preset.scale ?? 1) * .963 / 100,
    width * .96 / (longest + (preset.ornament || preset.background ? 62 : 42)),
    height * .95 / (spacing * lines.length)
  )
  return <AbsoluteFill style={{ pointerEvents: 'none' }}>
    {lines.map((line, row) => {
      if (!line.cells.length) return null
      const centerY = height * style.y + (row - (lines.length - 1) / 2) * spacing * unit
      return <svg key={row} aria-label={line.cells.map(c => c.glyph).join('')} viewBox={`0 0 ${line.width} 110`}
        width={line.width * unit} height={110 * unit} fontFamily={family} fontWeight={preset.weight ?? 400}
        fontStyle={preset.italic ? 'italic' : 'normal'} style={{ position: 'absolute', overflow: 'visible',
          left: width * style.x - line.width * unit / 2, top: centerY - 55 * unit }}>
        <Lettering run={{ ...line, id: `flower-${id}-${row}`, preset, frame }} />
      </svg>
    })}
  </AbsoluteFill>
}
