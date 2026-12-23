import { collageInk } from './paper-art'
import type { FlowerInk, FlowerRun } from './types'

type GradientProps = { ink: FlowerInk; id: string; width: number; left?: number }

export const inkColor = (ink: FlowerInk, id: string) => typeof ink === 'string' ? ink : `url(#${id})`

export function InkGradient({ ink, id, width, left = 0 }: GradientProps) {
  if (typeof ink === 'string') return null
  const horizontal = ink.direction === 'across' || ink.direction === 'line'
  return <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={left} y1={0}
    x2={ink.direction === 'line' ? width : horizontal ? left + 100 : ink.direction === 'diagonal' ? left + 38 : left} y2={horizontal ? 0 : 110}>
    {ink.stops.map(([offset, color], i) => <stop key={i} offset={offset / 100} stopColor={color} />)}
  </linearGradient>
}

const tau = 2 * Math.PI
const unit = (v: number) => v - Math.floor(v)

// A repeated field of tiny irregular quadrilaterals. Separate lithographic
// colors let the chips travel under the live letter shapes in the silver cut.
function chips(seed: number, count: number, radius: number) {
  const rand = () => unit(Math.sin(++seed * 37.71) * 3512.91)
  return Array.from({ length: count }, () => {
    const x = Math.floor(rand() * 60), y = Math.floor(rand() * 60)
    const a = (radius * (.15 + rand())).toFixed(1), b = (radius * (.24 + rand())).toFixed(1)
    return `M${x} ${y}l${a}-${b} ${a} ${a}-.9 ${b}Z`
  }).join('')
}
const scuffs = chips(974, 28, 2.45) + chips(1009, 28, .92) + 'M20 28l8 4 11 14-13-14Zm23 21-9-9 4 2Z'
const granules = chips(735, 520, .85)
const facets = [chips(25, 120, 3.2), chips(253, 120, 2.5), chips(564, 135, 2), chips(826, 231, 1.35)]
const glints = chips(423, 28, .75)
const splits = Array.from({ length: 14 }, (_, i) => {
  const x = (i * 23 + 3) % 80, y = (i * 37 + 15) % 92
  return `M${x} ${y}l.9 5-.3 4 1.5 5-.5 15-.5-9-1.2-2 .6-6Zm-.2 12-1.6-7 .8 9 1.3 6Z`
}).join('')

// Each pose carries a new ink exposure, not a white flash on the whole glyph.
// #50 has a 38.4-frame reflection cycle inside a 28.8-frame pulsing plate.
function GoldReflection({ run }: { run: FlowerRun }) {
  const { id, frame } = run
  const pose = Math.floor(frame / 4.8) % 8
  const y = [94, 87, 74, 65, 57, 46, 35, 28][pose]
  const base = ['#ffbe30', '#ff9b19', '#ffae31', '#ffda28', '#ffbc19', '#ffb223', '#ffc52a', '#ffcf2c'][pose]
  const bright = ['#ffffb8', '#ffffc2', '#fffeb0', '#fffec5', '#ffffb5', '#fffa78', '#ffffbe', '#ffffa0'][pose]
  return <pattern id={`${id}-surface`} patternUnits="userSpaceOnUse" width={200} height={110}>
    <rect width={200} height={110} fill={base} />
    <g transform={`translate(0 ${y})`}>
      <path fill="#fffa14" d="M0-43Q40-2 100-48T200-43V22Q132 48 101 23T0 22Z" />
      <path fill={bright} d="M0-11Q37 19 99-18T200-11V2Q150-23 99-2T0 2Z" />
      <path fill="#ffff88" d="M0-24Q42 3 91-25T200-24V-20Q148-42 91-19T0-20Z" />
      <path fill="#fff734" d="M0 31Q40 49 100 26T200 31V68Q153 51 100 74T0 68Z" />
      <path fill="#fff71c" d="M0-93Q48-64 93-88T200-93V-57Q133-46 90-54T0-57Z" />
      <path fill="#ffffc2" opacity=".8" d="M0 7Q36 36 90 2T200 7V11Q155-8 90 6T0 11Z" />
    </g>
    <path fill="#fffec0" d={`M0 ${y - 67}q32 12 83-5t117 5v6q-60-16-114 2T0 ${y - 61}Z`} />
  </pattern>
}

function EmberReflection({ run }: { run: FlowerRun }) {
  const p = Math.floor(run.frame / 2.4) % 8
  const y = [29, 36, 45, 58, 67, 77, 12, 19][p]
  const bottom = ['#ffed17', '#ffe128', '#fff60b', '#fff724', '#fff60c', '#ffe11a', '#ffe719', '#ffe916'][p]
  return <pattern id={`${run.id}-surface`} patternUnits="userSpaceOnUse" width={200} height={110}>
    <rect width={200} height={110} fill={`url(#${run.id}-face)`} />
    <path d={`M0 67Q47 ${55 + y / 5} 92 70T200 67V110H0Z`} fill={bottom} />
    <path d={`M0 ${y}q31-21 67-2t62-4q30-12 71 6v17q-23-14-64-6t-59 9Q39 ${y + 4} 0 ${y + 17}Z`}
      fill="#fffedf" opacity=".42" style={{ filter: 'blur(2px)' }} />
  </pattern>
}

function Waterline({ run }: { run: FlowerRun }) {
  const mint = run.preset.number === 7
  const t = run.frame % (mint ? 30 : 60)
  const phase = mint ? .33 + Math.max(0, t - 1) * tau * 6 / 29 : Math.PI
  const period = mint ? 25 : 66.67
  const y = mint ? 53 : 49.5
  const shift = mint ? 0 : 1.05 - Math.abs(t - 35) / (t < 35 ? 35 : 25)
  const wave = Array.from({ length: 121 }, (_, i) => {
    const x = i / 120 * (mint ? 100 : 200)
    const angle = tau * x / period + phase
    const level = mint ? 2.08 * Math.cos(angle) : 4.6 * Math.cos(angle + .08 + shift) + .95 * Math.sin(angle * 2 - shift)
    return `${x.toFixed(2)} ${(y + level).toFixed(2)}`
  }).join('L')
  const width = mint ? 100 : 200
  return <pattern id={`${run.id}-surface`} width={width} height={110} patternUnits="userSpaceOnUse">
    <rect width={width} height={110} fill={mint ? '#b6fcfb' : '#ffba4c'} />
    <path d={`M${wave}V110H0Z`} fill={mint ? '#58d8da' : '#fff264'} />
  </pattern>
}

function Silver({ run }: { run: FlowerRun }) {
  const pose = Math.floor(run.frame / 30) % 2 * 10 + [4, 7, 9, 12, 15, 19, 22, 24, 27].filter(k => run.frame % 30 >= k).length
  const p = tau * pose / 20
  const colors = ['#6483aa', '#ffb1bd', '#9ce8ef', '#fffdf4']
  return <>
    {facets.map((d, i) => <pattern key={i} id={`${run.id}-chips${i}`} patternUnits="userSpaceOnUse" width={60} height={60}
      patternTransform={`translate(${8 * Math.cos(p * 2 + i)} ${12 * Math.sin(p + i)}) rotate(${i * 23})`}>
      <path d={d} fill={colors[i]} opacity={.23 + .22 * (1 + Math.sin(p * 3 + i * 3)) / 2} />
    </pattern>)}
    <pattern id={`${run.id}-surface`} patternUnits="userSpaceOnUse" width={120} height={120}>
      <rect width={120} height={120} fill="#9ca7bc" />
      {colors.map((_, i) => <rect key={i} width={120} height={120} fill={`url(#${run.id}-chips${i})`} />)}
      <path d="M0-20 120 87V113L0 6ZM0 79 45 120H21L0 101Z" opacity=".23" fill="#ffe5dc" transform={`translate(0 ${Math.sin(p) * 17})`} />
      <circle cx={60 + 45 * Math.cos(p)} cy={58 + 42 * Math.sin(p * 2)} r="8.5" fill="#fff" opacity=".82" style={{ filter: 'blur(3px)' }} />
    </pattern>
  </>
}

function Marquee({ run }: { run: FlowerRun }) {
  const { id, frame } = run
  return <>
    <pattern id={`${id}-lights`} patternUnits="userSpaceOnUse" width="3.92" height="3.92" patternTransform={`translate(.4 ${-(frame * 5 / 6 % 25) * 3.92 / 5})`}>
      <circle cx="2" cy="2" r="1.1" fill="#fffad9" />
    </pattern>
    <pattern id={`${id}-surface`} width={100} height={110} patternUnits="userSpaceOnUse">
      <rect width={100} height={110} fill="#f4937c" />
      <path d="M0 0H25L100 90V110H89L0 14ZM0 13 71 110H46L0 51Z" fill={`url(#${id}-lights)`} />
    </pattern>
  </>
}

// These patterns are painted as SVG fill and stroke, so chips, foil and light
// bands stay inside replacement glyphs (including their counters and accents).
function Surface({ run }: { run: FlowerRun }) {
  const { id, preset } = run
  const n = preset.number
  switch (n) {
    case 7: case 37: return <Waterline run={run} />
    case 48: return <EmberReflection run={run} />
    case 50: return <GoldReflection run={run} />
    case 58: return <Silver run={run} />
    case 61: return <Marquee run={run} />
    case 13: return <pattern id={`${id}-surface`} width="10" height="19.4" patternUnits="userSpaceOnUse">
      <rect width={10} height={19.4} fill="#df2022" /><rect width={10} height="9.7" fill="#f05b54" />
    </pattern>
    case 31: return <>
      <pattern id={`${id}-check`} width={16} height={16} patternUnits="userSpaceOnUse">
        <path d="M0 0H8V8H0ZM8 8H16V16H8Z" fill="#fff" />
      </pattern>
      <pattern id={`${id}-surface`} width={100} height={110} patternUnits="userSpaceOnUse">
        <rect width={100} height={110} fill={`url(#${id}-face)`} />
        <rect y="73" width={100} height={27} fill={`url(#${id}-check)`} />
      </pattern>
    </>
    default: return null
  }
}

function SurfaceDetails({ run }: { run: FlowerRun }) {
  const { id, preset, width, frame } = run
  const n = preset.number
  const foil = n === 3
  const foilColor: FlowerInk = { direction: 'line', stops: [[0, '#f8c757'], [46, '#ffda66'], [47, '#ffafc0'], [100, '#fea6b6']] }
  if (![3, 5, 6, 16, 23, 27, 29, 30, 42, 44, 49, 64, 70].includes(n)) return null
  const ref = `#${id}-letters`
  return <>
    <defs>
      {foil && <InkGradient ink={foilColor} id={`${id}-foil`} width={width} />}
      <pattern id={`${id}-detail`} width={n === 16 ? 80 : 60} height={n === 16 ? 92 : 60} patternUnits="userSpaceOnUse"
        patternTransform={n === 27 ? `translate(${Math.floor(frame / 3) * 5} 0)` : undefined}>
        {n === 16 ? <path d={splits} fill="#281319" />
          : n === 6 ? <path d={scuffs} fill="#161618" />
          : n === 5 ? <path d="M0 0 60 60M-30 0 30 60M30 0 90 60M0-15 75 60M-15 0 45 60M-45 0 15 60M45 0 105 60" stroke="#fff" strokeWidth="1.8" opacity=".09" />
          : n === 27 || n === 70 ? <path d={glints} fill="#fffde9" opacity=".78" />
          : n === 49 ? <path d={granules} fill="#490220" opacity=".42" />
          : <><path d={granules} fill={foil ? '#fff' : '#7b390b'} opacity={foil ? .8 : .28} />
              <path d={facets[2]} fill="#fff" opacity={foil ? .74 : .23} /></>}
      </pattern>
    </defs>
    {foil && <use href={ref} fill={`url(#${id}-foil)`} stroke="#fff" strokeWidth={2.3} />}
    <use href={ref} fill={`url(#${id}-detail)`} opacity={n === 49 ? .55 : 1} />
  </>
}

function Slice({ run }: { run: FlowerRun }) {
  const { id, width } = run
  // Only the exposed edge of a second print 0.09 em to the left survives.
  // Mask the group rather than the translated use so the knockout stays put.
  return <>
    <defs>
      <mask id={`${id}-slice`} maskUnits="userSpaceOnUse" x={-25} y={-5} width={width + 50} height={120}>
        <rect x={-25} y={-5} width={width + 50} height={120} fill="white" />
        <use href={`#${id}-letters`} fill="black" stroke="black" strokeWidth={1.8} />
      </mask>
    </defs>
    <g mask={`url(#${id}-slice)`}>
      <use href={`#${id}-letters`} x={-9} fill="white" stroke="white" strokeWidth={1.8} />
    </g>
  </>
}

// The frost flashes belong to the lower bevel, not to the entire line's fill.
export function InkMarks({ run }: { run: FlowerRun }) {
  const { id, frame, preset, cells, width } = run
  const n = preset.number
  if (n !== 40 && n !== 19 && n !== 55 && n !== 56) return null
  const on = [6, 12, 19, 25].filter(k => frame % 30 >= k).length % 2 === 0
  return <>
    <defs>
      <mask id={`${id}-edgeMask`} maskUnits="userSpaceOnUse" x={-16} y={-10} width={width + 32} height={135}>
        <use href={`#${id}-letters`} fill="white" stroke="white" strokeWidth={n === 40 ? 15 : 11} y={n === 40 ? 2.5 : 0} />
      </mask>
      <pattern id={`${id}-facet`} patternUnits="userSpaceOnUse" width={50} height={110}>
        <path d="M0 0H50L11 34ZM10 92 20 73 11 103ZM25 97 37 78 45 110ZM36 38 49 12 41 56Z" fill="#fff" opacity=".2" />
        {on && <path d="M0 88 7 101 13 85 15 101 25 90 29 108 18 104 16 109 2 106Z" fill="#c2e9ff" opacity=".58" />}
      </pattern>
    </defs>
    <g mask={`url(#${id}-edgeMask)`}>
      {n === 40 && <rect x={-10} width={width + 20} height={116} fill={`url(#${id}-facet)`} />}
      {cells.map(({ index, x }) => <g key={index} transform={`translate(${x} 0)`}>
        <circle cx={-23} cy={27} r="1.7" fill="#fff" /><circle cx={27} cy={84} r="2" fill="#fff" />
        <path d="M-47 16-35 13-41 21ZM-24 93-18 88-17 98Z" fill="#fff" opacity=".58" />
      </g>)}
    </g>
  </>
}

export function FlowerFaces({ run }: { run: FlowerRun }) {
  const { preset, cells, width, id } = run
  const n = preset.number
  if (n === 22) return <Slice run={run} />
  const surface = [7, 13, 31, 37, 48, 50, 58, 61].includes(n)
  const perCell = preset.palette || n === 11 || n === 32 || (typeof preset.fill !== 'string' && preset.fill.direction === 'across')
  const fill = surface ? `url(#${id}-surface)` : inkColor(preset.fill, `${id}-face`)
  const beveled = [15, 19, 20, 29, 40, 47, 55, 56, 63].includes(n)
  return <g style={{ filter: n === 43 ? 'blur(1.35px)' : undefined }}>
    <defs>
      <InkGradient id={`${id}-face`} width={width} ink={preset.fill} />
      {surface && <Surface run={run} />}
    </defs>
    {perCell ? cells.map(({ x, index }) => {
      const ink = n === 11 || n === 32 ? collageInk(run, index) : preset.palette?.[index % preset.palette.length] ?? preset.fill
      const key = `${id}-face${index}`
      const color = inkColor(ink, key)
      return <g key={index}>
        <defs><InkGradient id={key} ink={ink} width={width} left={x - 50} /></defs>
        <use href={`#${id}-${index}`} fill={color} stroke={color} strokeWidth={1.8} />
      </g>
    }) : <use href={`#${id}-letters`} fill={fill} stroke={fill} strokeWidth={1.8} />}
    <SurfaceDetails run={run} />
  </g>
}
