import { useId, type ReactNode } from 'react'
import type { TitleDesign, TitleSlot } from './types'
import { officialArt } from './official-art'
import { clamp as unit, track } from './animation'
import { Spark } from './particles'
import { energyArt } from './energy-art'
import { earlyArt } from './early-refinements'
import { middleArt } from './middle-art'
import { lateArt } from './late-art'

const W = 960
const H = 540
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function slotBox(slot: TitleSlot) {
  const x = (slot.x ?? .5) * W
  const y = (slot.y ?? .5) * H
  const rows = slot.text.split('\n')
  const vertical = slot.orient === 'vertical'
  const units = (row: string) => Array.from(row).reduce((sum, glyph) => sum + (/[\u0020-\u007f]/u.test(glyph) ? .6 : 1), 0)
  const available = Math.max(1, (slot.width ?? .91) * W)
  const longest = Math.max(1, ...rows.map(units))
  const glyphCount = Math.max(1, ...rows.map(row => Array.from(row).length))
  const em = Math.min((slot.size ?? .34) * H, vertical ? 500 / glyphCount : available / longest * .97)
  const advance = (row: string) => units(row) + Array.from(row).length * (slot.tracking ?? 0)
  // Explicit widths are design guides; the nominal glyph advance is a fallback when absent.
  const natural = em * Math.max(1, ...rows.map(advance))
  const w = vertical ? Math.min(em * .98, available) : slot.width === undefined ? Math.min(natural, available) : available
  const lines = vertical ? glyphCount
    : slot.wrap ? rows.reduce((n, row) => n + Math.max(1, Math.ceil(em * advance(row) / available)), 0) : rows.length
  return { x, y, w, h: em * (lines - .1), em }
}

type Box = ReturnType<typeof slotBox>

function union(boxes: Box[]) {
  const left = Math.min(...boxes.map(b => b.x - b.w / 2))
  const right = Math.max(...boxes.map(b => b.x + b.w / 2))
  const top = Math.min(...boxes.map(b => b.y - b.h / 2))
  const bottom = Math.max(...boxes.map(b => b.y + b.h / 2))
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, em: Math.max(...boxes.map(b => b.em)) }
}

function starPath(points: number, outer: number, inner: number, twist = 0) {
  return Array.from({ length: points * 2 }, (_, i) => {
    const a = i * Math.PI / points - Math.PI / 2 + twist
    const r = i % 2 ? inner : outer
    return `${i ? 'L' : 'M'}${Math.cos(a) * r},${Math.sin(a) * r}`
  }).join('') + 'Z'
}

function Glint({ x, y, r, color, outline = false }: { x: number; y: number; r: number; color: string; outline?: boolean }) {
  return <path transform={`translate(${x} ${y}) scale(${r})`}
    d="M0 -1Q.09 -.12 .82 0Q.09 .12 0 1Q-.09 .12 -.82 0Q-.09 -.12 0 -1Z"
    fill={outline ? 'none' : color} stroke={outline ? color : undefined} strokeWidth={.075} />
}

function Heart({ x, y, s, angle, fill, stroke }: { x: number; y: number; s: number; angle: number; fill: string; stroke: string }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${s / 30})`}>
    <path d="M0 28C-4 23-32 7-29-9-27-23-9-25 0-13 9-25 27-23 29-9 32 7 4 23 0 28Z" fill={fill} stroke={stroke} strokeWidth={4} />
    <path d="M-20-4C-23-14-10-18-5-9M0 19C6 15 22 4 22-6" fill="none" stroke={stroke} strokeWidth={2.2} strokeLinecap="round" opacity={.8} />
  </g>
}

function Thumb({ id, flip = false }: { id: string; flip?: boolean }) {
  const palm = flip
    ? 'M-8 61C-54 58-37 20-48-1S-99-39-72-69C-53-90-18-72-17-38L-12-5Q-6 3 15-3L27 50Q22 60-8 61Z'
    : 'M-48 8Q-60 9-55 39T-35 62L-14 54Q-2 65 41 59L35-14Q7-12 10-28C14-62-9-70-19-64S-5-40-19-12L-31 5Z'
  return <g transform={flip ? 'translate(865 346) scale(-.86 .86)' : 'translate(255 124)'}>
    <defs>
      <radialGradient id={`${id}-hand`} cx="43%" cy="37%" r="66%">
        <stop stopColor={flip ? '#ffcf20' : '#ffea96'} /><stop offset=".68" stopColor={flip ? '#ffb312' : '#ffd146'} /><stop offset="1" stopColor={flip ? '#f67309' : '#cc7214'} />
      </radialGradient>
    </defs>
    <path d={palm} fill={`url(#${id}-hand)`} stroke={flip ? '#fff6d2' : '#cd7d16'} strokeWidth={flip ? 6 : 1.5} />
    {[0, 1, 2, 3].map(i => <rect key={i} x={flip ? 1 : 12 + i * 3} y={-15 + i * 19} width={flip ? 64 - i * 7 : 49 - i * 3} height={i === 3 ? 17 : 23} rx="12"
      transform={`rotate(${flip ? 2 : -12} 34 ${i * 19})`} fill={`url(#${id}-hand)`} stroke={flip ? '#ee8b07' : '#c88319'} strokeWidth="1.2" />)}
  </g>
}

// The same baked shapes recur in the toast, carb, and dorayaki stickers. Keep
// their definitions local to the layer: the two SVGs have independent IDs.
function BakeryDefs({ id }: { id: string }) {
  const paint = (name: string) => `url(#${id}-${name})`
  return <defs>
    <radialGradient id={`${id}-bread`} cx="34%" cy="27%" r="74%">
      <stop stopColor="#fff081" /><stop offset=".34" stopColor="#ffad21" /><stop offset=".8" stopColor="#d06509" /><stop offset="1" stopColor="#7b290a" />
    </radialGradient>
    <radialGradient id={`${id}-crumb`} r="62%">
      <stop stopColor="#fffdeb" /><stop offset=".59" stopColor="#fff0bd" /><stop offset=".83" stopColor="#ffcf78" /><stop offset="1" stopColor="#bc4710" />
    </radialGradient>
    <pattern id={`${id}-pores`} patternUnits="userSpaceOnUse" width="29" height="23">
      <path d="M2 3l1-1m16 5 2 1M9 20l1-2m15-3 2-1M5 13h1m7-4 1-1m2 12h1" stroke="#b45116" strokeWidth="2.2" strokeLinecap="round" opacity=".45" />
      <path d="M1 10l3-2m7 5 4 1m9-11h2M20 18l2-4M8 4h2M4 19l2 1" stroke="#fff9d2" strokeWidth="2.6" strokeLinecap="round" opacity=".73" />
    </pattern>
    <g id={`${id}-loaf`} transform="rotate(-23)">
      <path d="M-37 0C-34-25 33-26 37-3Q40 13 19 17C-14 24-40 17-37 0Z" fill={paint('bread')} stroke="#a44210" strokeWidth="2" />
      <path d="M-29-8q8-6 15 11M-13-15q9-3 15 15M4-17Q13-20 20-4M20-15Q26-15 32-5" fill="#fff89c" stroke="#ffcf54" strokeWidth="2" />
      <ellipse cx="-28" cy="0" rx="5" ry="2.5" fill="#fff7b5" />
    </g>
    <g id={`${id}-bun`} transform="rotate(-14)">
      <ellipse cy="3" rx="31" ry="24" fill="#95380c" />
      <ellipse rx="31" ry="24" fill={paint('bread')} />
      <g fill="none" stroke="#ffdd89" strokeWidth="3.3" strokeLinecap="round">
        <path d="M-30-1Q-14-20 13-21M-26 11Q-10-9 23-13M-14 20Q2 3 30 2M-24-12Q-15-10-6 22M-14-20Q1-13 6 22M2-23Q14-20 22 14M17-18Q25-16 29-5" />
      </g>
      <ellipse rx="30" ry="23" fill={paint('pores')} opacity=".6" />
    </g>
    <g id={`${id}-roll`} transform="rotate(19)" stroke="#ad5316" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M-39 8Q-24-13-7-10L5-10Q24-12 39 10Q34 16 12 13H-18Q-35 14-39 8Z" fill={paint('bread')} />
      {[-2, -1, 0, 1, 2].map(i => <path key={i} d="M-9 10Q-15-8-9-15Q-2-21 10-13Q6 0 7 13Q-3 18-9 10Z"
        fill={paint('bread')} transform={`translate(${i * 11} ${Math.abs(i) * 2}) rotate(${i * 16}) scale(${1.28 - Math.abs(i) * .29})`} />)}
      <path d="M-26 6q9-18 12-16m5 20q-2-19 2-25M9 12q-2-10 5-21m7 18q0-7 6-11" fill="none" stroke="#ffdc86" strokeWidth="3" />
    </g>
    <g id={`${id}-pretzel`} transform="rotate(-12)" fill="none" strokeLinecap="round">
      {[14, 10, 3].map((width, i) => <path key={width} d="M-20 17C16-4-4-30-21-17S-23 26 1 22C30 21 35-18 17-21Q3-25-3-12M-3 1Q8 9 23 12"
        stroke={['#803014', '#ca6323', '#fff0ae'][i]} strokeWidth={width} strokeDasharray={i === 2 ? '1 10 2 6' : undefined} />)}
    </g>
  </defs>
}

function BreadAnimals({ id }: { id: string }) {
  const fur = `url(#${id}-fur)`
  return <>
    <defs>
      <radialGradient id={`${id}-fur`} cx="53%" cy="63%" r="65%"><stop stopColor="#b84c21" /><stop offset=".55" stopColor="#eb9253" /><stop offset=".92" stopColor="#ffdd95" /><stop offset="1" stopColor="#fff2be" /></radialGradient>
    </defs>
    <g transform="translate(120 219) rotate(-9)" fill={fur}>
      <circle cx="-52" cy="-35" r="26" /><circle cx="49" cy="-35" r="26" />
      <path d="M-26 28C-51 41-47 100-4 105S32 78 32 65C54 36 39 29 25 31Z" />
      <ellipse cx="-49" cy="65" rx="18" ry="21" />
      <path d="M-48 6C-52-22-31-49 0-49S51-22 47 7C43 55-42 51-48 6Z" />
      <g fill="#57212a"><ellipse cx="-7" cy="3" rx="4" ry="4.8" /><ellipse cx="28" cy="1" rx="4" ry="4.8" /><ellipse cx="12" cy="10" rx="8" ry="13" /></g>
    </g>
    <g transform="translate(861 334) rotate(-4)" fill={fur}>
      <path d="M-52-9Q-62-62-32-49L-18-41Q-3-46 16-42Q49-78 49-18C73 30 40 54-2 54S-69 30-52-9Z" />
      <ellipse cy="22" rx="23" ry="21" />
      {[-1, 1].map(dir => <g key={dir} transform={`scale(${dir} 1)`}>
        <ellipse cx="16" cy="-11" rx="5" ry="4" fill="#ffe29f" /><circle cx="17" cy="5" r="5" fill="#4c2220" />
      </g>)}
      <path d="M-8 15Q0 8 8 15Q6 23 0 24L2 32M0 24Q-7 22-8 15Z" stroke="#441d1c" fill="#401e22" strokeWidth="2.4" strokeLinecap="round" />
    </g>
  </>
}

function bakeryArt(preset: TitleDesign, front: boolean, id: string, time: number) {
  const n = preset.number
  const pastry = (name: string, x: number, y: number, scale = 1) => <use href={`#${id}-${name}`} transform={`translate(${x} ${y}) scale(${scale})`} />
  const pores = `url(#${id}-pores)`
  const crumb = `url(#${id}-crumb)`
  if (n === 41 || n === 86) {
    const caramel = n === 41
    if (front) return caramel ? <>
      <BakeryDefs id={id} />{pastry('pretzel', 681, 119, 1.39)}{pastry('loaf', 882, 232, 1.22)}
      <Glint x={147} y={424} r={19} color="#ffda4e" />
    </> : <>
      <BreadAnimals id={id} />
      {[[226, 37, 22], [674, 12, 27], [166, 139, 20], [184, 441, 37], [265, 466, 24], [673, 506, 44], [735, 535, 22]].map(([x, y, size], i) =>
        <g key={i} transform={`translate(${x} ${y}) rotate(45) scale(${size * (.8 + .25 * Math.sin(time * 7 + i))})`} fill="#fff78a">
          <path d="M0-2C.03-.25.18-.05 1.85 0C.18.04.03.23 0 1.9C-.03.25-.18.04-1.85 0C-.18-.05-.03-.25 0-2Z" />
          {i === 3 && <path d="M-1 0H1M0-1V1" transform="rotate(45)" stroke="#fff489" strokeWidth=".08" />}
        </g>)}
    </>
    const slice = 'M-89-31C-137-108-22-129 34-115Q119-99 91-38L99 83Q103 108 76 106L-80 111Q-102 111-98 81Z'
    const slices = caramel ? [[214, 287, -5], [395, 284, -6], [574, 280, 3], [757, 287, -6]] : [[256, 277, -5], [412, 266, -3], [570, 249, 1], [723, 239, -6]]
    return <><BakeryDefs id={id} />{slices.map(([x, y, angle], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${caramel ? 1 : .91})`}>
      <path d={slice} fill="#96320d" transform="translate(0 9)" stroke="#8a1e08" strokeWidth="4" />
      <path d={slice} fill={crumb} stroke="#be500d" strokeWidth="5" />
      <path d={slice} fill={pores} stroke={pores} strokeWidth="8" />
    </g>)}</>
  }
  if (n === 71) {
    if (front) return <><BakeryDefs id={id} />{pastry('loaf', 380, 145, 1.18)}{pastry('bun', 584, 149, 1.12)}</>
    // The side stickers repeat the *resolved* slot, never the sample wording.
    // Reuse one vector definition so the lettering and both loaves travel together.
    const slot = preset.layout[0]
    const lines = slot.text.split('\n')
    const em = Math.min(200 / lines.length, 410 / Math.max(1, ...lines.map(line => Array.from(line).length)))
    return <>
      <BakeryDefs id={id} />
      <defs><g id={`${id}-copy`}>
        {pastry('loaf', -100, -140, 1.12)}{pastry('bun', 101, -140, 1.08)}
        <text textAnchor="middle" fontFamily="VectCutTemplate-rounded, VectCutProjectCJK, sans-serif" fontSize={em} fontWeight={slot.weight ?? 850} strokeLinejoin="round" paintOrder="stroke" fill="#fffac3" stroke="#a3330b" strokeWidth={em * .19}>
          {lines.map((line, i) => <tspan key={i} x="0" y={(i + .86 - lines.length / 2) * em}>{line}</tspan>)}
        </text>
      </g></defs>
      {[[103, .7, -18, .08, -55], [363, .49, -10, .23, -358], [653, .64, 15, .02, 235]].flatMap(([x, scale, angle, delay, drift], i) => {
        const elapsed = time - delay
        const phase = elapsed % 1
        // Two overlapping waves; the old copies exit at the sides as the new
        // ones rise into frame. Positions are a pure function of source time.
        return [phase, phase + 1].map((p, j) => {
          if (elapsed < j || p > 1.65 || (i === 1 && p > 1.16)) return null
          const fade = i === 1 ? 1.16 : 1.65
          return <use key={`${i}-${j}`} href={`#${id}-copy`} opacity={clamp((fade - p) * 5, 0, 1)}
            transform={`translate(${x + drift * p * p * .56} ${603 - 237 * p}) rotate(${angle * (1.5 - p * .58)}) scale(${scale * (.75 + .31 * p)})`} />
        })
      })}
    </>
  }
  if (!front) return null
  const toastStar = 'M-9-35Q0-55 10-35L18-21 35-18Q55-14 39 2L27 14 29 33Q30 48 13 39L0 32-16 40Q-32 48-29 29L-26 13-41 0Q-54-16-34-18L-17-21Z'
  const curl = 'M683 327C697 412 809 458 800 399C794 365 736 380 754 433Q781 500 863 516M844 471L863 516 812 548'
  const bakedLine = (d: string, weight: number) => <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    {['#a73b0e', '#e5822a', '#ffcf79', '#ffefb7', pores].map((stroke, i) => <path key={stroke} d={d} stroke={stroke} strokeWidth={weight * [1, .86, .68, .48, .93][i]} />)}
  </g>
  return <><BakeryDefs id={id} />
    {n === 90 ? <>
      {pastry('loaf', 250, 155)}{pastry('bun', 393, 154)}{pastry('roll', 578, 157)}{pastry('pretzel', 737, 156, .86)}
      {[56, 901].map(x => <g key={x} transform={`translate(${x} 271)`}>
        <path d={toastStar} fill={crumb} stroke="#c34b10" strokeWidth="3" /><path d={toastStar} fill={pores} />
      </g>)}
    </> : <>
      {pastry('loaf', 261, 36, 1.18)}{pastry('bun', 470, 34, 1.22)}{pastry('roll', 677, 37, 1.23)}
      {bakedLine('M78 141 42 179 78 215M883 141 919 179 883 215', 52)}
      {bakedLine(curl, 27)}
    </>}
  </>
}

function motif(preset: TitleDesign, boxes: Box[], front: boolean, id: string, time: number): ReactNode {
  const { art, variant = 0 } = preset
  // Catalog variants have their own motifs, even when the recipe has no `art`
  // or uses the same family name as a very different attachment sticker.
  if (preset.official_id) return officialArt(preset, front, id, time)
  const n = preset.number
  if (n === 41 || n === 71 || n === 86 || n === 90 || n === 91) return bakeryArt(preset, front, id, time)
  const a = preset.accent ?? '#ffd468'
  const b = preset.secondary ?? '#d56e44'
  const group = union(boxes)
  const main = boxes.reduce((big, box) => box.em > big.em ? box : big)
  const { x, y } = group
  const u = group.w / 2
  const v = Math.max(24, group.h / 2)
  const s = clamp(main.em * .15, 13, 38)
  const left = clamp(x - u - s * .7, 15, W - 15)
  const right = clamp(x + u + s * .7, 15, W - 15)
  const ref = (key: string) => `url(#${id}-${key})`
  const sheen = (from = a, to = b) => <defs>
    <linearGradient id={`${id}-sheen`} x2="0" y2="1">
      <stop stopColor={from} /><stop offset=".44" stopColor={to} /><stop offset=".51" stopColor={from} /><stop offset="1" stopColor={to} />
    </linearGradient>
  </defs>
  const glints = (points: number[][], color = a, outline = false) => points.map(([gx, gy, r], i) => (
    <g key={i} opacity={.89 + .11 * Math.cos(time * 3 + i * 1.3)}><Glint x={gx} y={gy} r={r} color={color} outline={outline} /></g>
  ))
  const ends = (color = a) => glints([[left, main.y, s], [right, main.y, s * .95]], color)
  const shortMarks = (gx: number, gy: number, flip = false, color = a) => <g transform={`translate(${gx} ${gy}) scale(${flip ? -1 : 1} 1)`} fill={color}>
    <path d={`M0 0l${-s * 1.28} ${-s * .98} ${s * -.24} ${s * .48}ZM${-s * .05} ${s * .4}l${-s * 1.53} ${s * .44} ${s * .47} ${s * .43}Z`} />
  </g>
  const dots = (color: string, step = 10, radius = 1.25) => <defs><pattern id={`${id}-dots`} width={step} height={step} patternUnits="userSpaceOnUse">
    <circle cx={step / 4} cy={step / 4} r={radius} fill={color} />
    <circle cx={step * .75} cy={step * .75} r={radius * .82} fill={color} />
  </pattern></defs>

  const f = time * 30
  const pulse = (period: number, lag = 0) => .5 - .5 * Math.cos((f - lag) * 2 * Math.PI / period)
  if (n === 30 || n === 89) {
    const beat = f % 23
    const appear = track(f, 0, 0, 3, .59, 6, 1, 9, 1.11, 12, 1)
    return front ? <>
      <g transform={`translate(260 121) rotate(${(pulse(19) - .5) * 13}) scale(${appear}) translate(-255 -124)`}><Thumb id={id} /></g>
      <Spark x={359} y={74} r={track(beat, 0, 29, 6, 37, 8, 0)} color="#ffe86e" angle={9} />
      {[0, 1, 2, 3].map(i => <path key={i} d="M0-28V-39" stroke="#ffdf58" strokeWidth={4} strokeLinecap="round"
        transform={`translate(359 74) rotate(${i * 90 - 12}) scale(${track(beat, 7, 0, 9, .86, 15, 1.14, 17, 0)})`} />)}
    </> : <path d="M88 463L856 405 132 492Z" fill="#ffb819" opacity={unit(f / 6)} />
  }
  switch (art) {
    case 'none':
    case undefined:
      return null
    case 'coin': {
      if (n === 23 || boxes.length > 1) {
        const r = 172
        return front ? <g style={{ filter: 'drop-shadow(0 0 6px #ffa927)' }}>
          {[[301, 140, 30], [255, 297, 45], [657, 220, 52], [717, 172, 31], [717, 310, 39]].map(([cx, cy, r], i) =>
            <g key={cy} stroke="#ff9c32" strokeWidth={.085}><Spark x={cx + 6 * Math.sin(f / 7 + i)} y={cy} r={r * (.87 + .23 * pulse(22, i * 5))} color="#fff6ad" /></g>)}
        </g> : <g transform={`translate(${480 - x} ${270 - y})`}>
          <defs><radialGradient id={`${id}-gold`} cx="35%" cy="28%" r="73%"><stop stopColor="#fffbd2" /><stop offset=".68" stopColor={a} /><stop offset="1" stopColor="#f9a433" /></radialGradient></defs>
          {dots('#de8a30', 9, 1.15)}
          <circle cx={x} cy={y + 5} r={r + 10} fill={b} opacity=".18" />
          <circle cx={x} cy={y} r={r} fill={ref('gold')} stroke={b} strokeWidth="10" />
          <circle cx={x} cy={y} r={r - 8} fill="none" stroke="#fff7bd" strokeWidth="3" />
          <circle cx={x} cy={y} r={r - 13} fill={ref('dots')} opacity=".25" />
        </g>
      }
      const hop = f % 45
      const goldX = track(hop, 0, 160, 6, 241, 15, 367, 24, 529, 33, 661, 42, 797, 44, 801)
      const goldY = track(hop, 0, 195, 6, 155, 9, 154, 15, 192, 21, 151, 24, 153, 29, 190, 36, 151, 38, 151, 44, 193)
      return <>
        {sheen('#fff6ae', a)}
        {front ? <g transform={`translate(${goldX} ${goldY}) rotate(${-7 + 14 * pulse(15)}) scale(1.72 1.95)`}>
          <path d="M-33-8Q-27-19-12-14Q0-10 12-15 27-20 33-8 32 17 13 23-1 27-15 22-31 16-33-8Z" fill={ref('sheen')} stroke="#e68a26" strokeWidth="2" />
          <path d="M-30-9Q-15-18-9-13 0-9 9-14 21-19 30-10 25 1 0 3-23 2-30-9Z" fill="#ffe480" stroke="#fff6bb" strokeWidth="2" />
          <path d="M-24 7Q-10 17 9 13" fill="none" stroke="#fff7b4" strokeWidth="3" strokeLinecap="round" />
        </g> : [[68, 392, -21], [891, 392, 23]].map(([cx, cy, r]) =>
          <g key={cx} transform={`translate(${cx} ${cy}) rotate(${r + 16 * pulse(15)}) scale(1.83)`}>
            <ellipse cy="2" rx="22" ry="20" fill="#ac5b15" /><circle r="20" fill={ref('sheen')} stroke="#ecab3b" strokeWidth="2.5" />
            <circle r="15.5" fill="none" stroke="#fff2a2" strokeWidth="1.8" /><path d="M-5-5H5V5H-5Z" fill="#6e3317" stroke="#ffe67d" strokeWidth="1.3" />
          </g>)}
      </>
    }
    case 'dot': {
      const clip = `translate(${clamp(x + u * .89, s * 2, W - s * 1.55)} ${clamp(y - v, s * 2, H - s * 2)}) rotate(-41) scale(${s / 26})`
      return front ? <>
        <g transform={clip} fill="none" strokeLinecap="round">
          <path d="M8 21V-32C8-55-23-55-23-32V30C-23 44 20 47 20 28V-22" stroke="#1f2937" strokeWidth="8" />
          <path d="M8 21V-32C8-55-23-55-23-32V30C-23 44 20 47 20 28V-22" stroke={a} strokeWidth="4.6" />
          <path d="M-25 29V-32C-25-56 7-56 7-33M19-22V22" stroke={b} strokeWidth="1.9" />
        </g>
        {glints([[left + s * .1, y + v * .56, s], [left + s * .76, y + v * 1.02, s * .53]], a, true)}
      </> : <>{dots(a, 11, 1.4)}<rect x={x - u * .99} y={y - v * 1.06} width={u * 1.98} height={v * 2.17} fill={ref('dots')} opacity=".65" /></>
    }
    case 'comic': {
      if (n === 95 || n === 47) {
        if (front) return null
        const food = n === 95
        const d = food
          ? 'M242 271Q348 255 261 185Q369 234 340 134Q408 198 449 105Q459 186 550 114Q522 188 645 145Q551 228 712 190Q574 261 693 281Q575 267 660 352Q560 298 574 406Q494 312 468 438Q445 318 370 415Q386 311 292 363Q361 294 250 326Q335 287 242 271Z'
          : 'M311 247Q428 246 425 141Q496 243 514 93Q530 194 594 152Q577 203 640 220Q578 242 638 308Q560 270 551 394Q528 283 405 503Q445 269 382 351Q402 261 311 247Z'
        return <>{dots('#932c1e', 10, 1.4)}
          <path d={d} fill={food ? '#fc5d36' : '#ff9e3c'} stroke={food ? '#fff7d1' : '#f16a34'} strokeWidth={food ? 8 : 3} strokeLinejoin="round" />
          <path d={d} fill={ref('dots')} opacity=".46" />
        </>
      }
      const eyes = n === 22
      const appear = track(f, 6, 0, 7, .27, 8, .96, 10, 1.08, 13, 1)
      const beat = pulse(12, 1)
      if (front) return eyes ? <g transform={`translate(608 332) rotate(${-6 + 8 * beat}) scale(${1.57 * appear})`}>
        <g transform={`scale(1 ${.88 + beat * .13})`}>
        <defs><radialGradient id={`${id}-eye`} cx="36%" cy="30%"><stop stopColor="#fff" /><stop offset="1" stopColor="#97999b" /></radialGradient></defs>
        <ellipse cx="-29" cy="4" rx="29" ry="34" fill={ref('eye')} /><ellipse cx="34" cy="7" rx="36" ry="39" fill={ref('eye')} />
        <ellipse cx="-36" cy="0" rx="19" ry="24" fill="#3e3437" /><ellipse cx="24" cy="0" rx="23" ry="28" fill="#3e3437" />
        <ellipse cx="-43" cy="-10" rx="6" ry="7" fill="#fff" opacity=".69" /><ellipse cx="16" cy="-13" rx="7" ry="8" fill="#fff" opacity=".68" />
        </g>
        <g transform={`translate(0 53) scale(${.86 + beat * .22} ${.8 + beat * .36})`}>
          <ellipse rx="35" ry="27" fill={b} stroke="#ad4e67" strokeWidth="3" />
          <ellipse rx={8 + beat * 7} ry={2 + 9 * beat} fill="#48141a" />
          <path d="M-19-8Q-11-16 3-15" fill="none" stroke="#ffd0de" strokeWidth="4" strokeLinecap="round" />
        </g>
      </g> : null
      const pop = track(f, 6, 0, 8, .32, 10, .72, 14, 1.16, 18, 1.07, 23, 1)
      return <g transform={`translate(480 254) scale(${pop}) translate(-480 -240)`}>{sheen('#fff6bd', '#b88932')}
        <path d="M241 94L404 153 402 61 472 133 548 52 539 158 686 118 606 205 734 238 572 271 601 374 506 316 432 416 421 301 230 343 329 251 220 210 345 198Z" fill={ref('sheen')} stroke="#fff4bd" strokeWidth="5" strokeLinejoin="round" />
      </g>
    }
    case 'cloud':
      if (n === 3) return front ? null : <>
        <defs><linearGradient id={`${id}-hill`} x2="0" y2="1"><stop stopColor={b} stopOpacity=".66" /><stop offset="1" stopColor={b} stopOpacity="0" /></linearGradient></defs>
        <path d={`M${x - u} ${y + v * 1.48}q${u * .43} ${-v * .9} ${u * .67} ${-v * .37}q${u * .15} ${v * .21} ${u * .33} ${-v * .23}q${u * .23} ${-v * .57} ${u * .45} ${-v * .06}q${u * .23} ${v * .34} ${u * .52} ${v * .42}Z`} fill={ref('hill')} />
        <g transform={`translate(${x - u * .18} ${y - v * .95}) scale(${s / 26})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M-80 18C-60 25-58-2-42 8c11 7-8 18-12 7m-12 10c34 2 41-18 67-8 30 12 48-28 30-32-13-3-23 13-12 19 8 5 18-5 9-10m-5 4c-3-10 13-16 17-7" stroke={a} strokeWidth="6" />
          <path d="M-80 16C-60 22-58-4-42 6c11 7-8 18-12 7m-12 10c34 2 41-18 67-8 30 12 48-28 30-32-13-3-23 13-12 19" stroke={b} strokeWidth="2" />
        </g>
      </>
      return front ? <g transform={`translate(${x - u * .76} ${y - v * .74}) rotate(-20) scale(${s / 22})`} fill={b}>
        <path d="M-13-26H0l-2 28h-8zM6-30h12L14-3H6z" /><circle cx="-6" cy="9" r="5" /><circle cx="10" cy="5" r="5" />
      </g> : <g transform={`translate(${x} ${y}) scale(${u / 100} ${v / 60})`}>
        <path d="M-86 23Q-111 18-102-8Q-110-32-81-39Q-72-67-42-58Q-17-78 4-59Q24-79 45-54Q83-65 85-32Q107-30 106-5Q116 18 85 30Q81 60 49 58Q27 82 2 67Q-29 81-47 58Q-84 62-86 23Z" fill={a} />
      </g>
    case 'stars': {
      if (n === 33) {
        if (!front) return <>
          <defs><radialGradient id={`${id}-warm`}>
            <stop stopColor="#ffbc78" /><stop offset=".64" stopColor="#eea161" stopOpacity=".38" /><stop offset="1" stopColor="#ff9d4c" stopOpacity="0" />
          </radialGradient></defs>
          <ellipse cx="480" cy="270" rx="469" ry="201" fill={ref('warm')} opacity={track(f, 0, .83, 5, .57, 13, .23)} />
          {Array.from({ length: 68 }, (_, i) => <circle key={i} cx={55 + (i * 203.65) % 850} cy={112 + (i * 347.7 - f * .83 + 3200) % 320}
            r={.65 + i % 3 * .77} fill="#ffc481" opacity={.77 * pulse(22, i * 1.9)} />)}
          <path d="M91 341Q83 283 42 267Q66 279 91 358M869 341Q887 286 924 270Q879 278 869 341" fill="#fff08c" />
        </>
        return <>
          {[79, 872].map((x, i) => <Spark key={x} x={x} y={203} r={25 + 8 * pulse(11, i * 6)} color="#fff4a3" angle={45} />)}
          <g transform={`translate(246 158) rotate(${-32 + 12 * pulse(15)})`} stroke="#ef966b" strokeWidth={2}>
            <defs>
              <linearGradient id={`${id}-horn`} x2="0" y2="1"><stop stopColor="#fffbd5" /><stop offset=".56" stopColor="#ffb5a3" /><stop offset="1" stopColor="#f35a7d" /></linearGradient>
            </defs>
            <path d="M-32 11L-29 71Q-22 78-10 74L-12 21" fill="#ffeeba" />
            <path d="M-52-14Q-74 2-52 18L-35 20Q6 24 42 46V-43Q-10-16-52-14Z" fill={ref('horn')} />
            <ellipse cx="42" rx="21" ry="46" fill="#fff5ba" />
            <ellipse cx="42" rx="17" ry="40" fill={ref('horn')} />
            <ellipse cx="36" rx="7" ry="13" fill="#ff923c" />
          </g>
        </>
      }
      if (n === 9) return front ? <g opacity={unit(f / 4)}>
        {[[79, 213, 39], [86, 334, 34], [874, 187, 35], [880, 302, 40], [39, 193, 10], [54, 293, 10], [904, 226, 11], [920, 324, 10]].map(([cx, cy, r], i) =>
          <Spark key={cx} x={cx} y={cy} r={r * (.51 + .49 * pulse(25, i * 6))} color="#ffba29" />)}
      </g> : <path d="M56 430Q487 335 904 430Q480 366 56 430Z" fill={b} opacity={unit(f / 7)} />
      if (n === 27) return front ? <g fill="none" stroke="#e1eeff" strokeWidth={1.7}>
        {[[83, 213, 0], [882, 295, 10]].map(([cx, cy, delay]) => <g key={cx} transform={`translate(${cx} ${cy}) scale(${.57 + pulse(24, delay) * .46})`} opacity={unit((f - delay + 2) / 2)}>
          <path d="M0-48Q2-3 39 0Q2 2 0 48Q-2 2-39 0Q-2-3 0-48Z" />
        </g>)}
        {[[89, 354], [366, 179], [837, 393]].map(([cx, cy], i) => <g key={cx} transform={`translate(${cx} ${cy}) rotate(${f * 3 + 14 * i}) scale(${.75 + .25 * pulse(12, i)})`}>
          {[0, 60, 120].map(angle => <path key={angle} d="M-27 0L0-1.6 27 0 0 1.6Z" transform={`rotate(${angle})`} fill="#fff" />)}
        </g>)}
      </g> : null
      if (n === 73) return front ? ends() : null
      if (n === 18) return front ? <>
        {[[65, 228, 26], [108, 201, 15], [883, 360, 25], [850, 409, 14]].map(([cx, cy, r], i) =>
          <Spark key={cx} x={cx} y={cy} r={r * (i % 2 ? .18 + .82 * pulse(15, 2) : .98)} color="#fff582" />)}
        <g stroke="#e1f3ff" strokeWidth="1.9" fill="none">
          {[[370, 0], [380, 4], [360, 9], [519, 2], [548, 6], [488, 1], [589, 12]].map(([cx, lag]) => {
            const age = (f + 15 - lag) % 15 / 15
            return <circle key={cx} cx={cx + age * 10} cy={212 - 92 * age} r={3 + 5 * pulse(15, lag)} opacity={Math.sin(age * Math.PI)} />
          })}
        </g>
      </> : null
      if (n === 63) return front ? <g fill={a} stroke={b} strokeWidth="1.8">
        {[[left + s * .58, y + v * .1], [x - u * .45, y - v * 1.28], [x + u * .28, y - v * 1.44], [right - s * .63, y + v * .29], [x + u * .63, y + v * 1.25]].map(([gx, gy], i) => <path key={i} d={starPath(5, s * (i % 2 ? .62 : .86), s * .37)} transform={`translate(${gx} ${gy}) rotate(${i * 22})`} strokeLinejoin="round" />)}
      </g> : null
      if (n === 59 && !front) return <path d={`M${x - u} ${y + v * 1.2}Q${x} ${y + v * .86} ${x + u} ${y + v * 1.02}Q${x + u * .23} ${y + v * .99} ${x - u} ${y + v * 1.3}Z`} fill={b} />
      return front ? <>{glints([[left, main.y - s * .32, s], [right, main.y + s * .07, s * .86], [left + s * .53, main.y - s * 1.24, s * .5], [right - s * .45, main.y + s * 1.13, s * .45]])}
        {n === 82 && [-.8, -.47, .19, .71, .89].map((dx, i) => <path key={dx} d="M-8-3L6-6 9 1-4 5Z" fill={i % 2 ? a : b} transform={`translate(${x + u * dx} ${y + v * (1.05 + i % 3 * .14)}) rotate(${i * 39})`} />)}</> : null
    }
    case 'lines':
      if (n === 1) {
        const y1 = y - v * 1.06, y2 = y + v * 1.03
        return front ? <>{[65, 895].map(cx => <Spark key={cx} x={cx} y={270} r={25 + 15 * pulse(21)} color={b} />)}</> : <g opacity={unit(f / 7)}>
          <defs><linearGradient id={`${id}-line`}><stop stopColor={a} stopOpacity="0" /><stop offset="1" stopColor={a} /></linearGradient></defs>
          <path d={`M${x - u * .04} ${y1}L${x + u * 1.04} ${y1 - 5}l-3 9Z`} fill={ref('line')} />
          <path d={`M${x - u * 1.04} ${y2}l-3 8 ${u * 1.24} -8Z`} fill={a} />
          <path d={`M${x - u} ${y2 + 4}h${u * .74}`} stroke={b} strokeWidth="1.2" opacity=".65" />
        </g>
      }
      if (n === 58 && boxes.length > 1) {
        const divider = (boxes[0].x + boxes[1].x) / 2
        return front ? null : <path d={`M${divider} ${Math.max(6, y - v)}v${Math.min(v * 2, 510)}`} stroke={a} strokeWidth="3" />
      }
      if (n === 28 || n === 62 || variant === 1) return front ? null : <>
        <path d={`M${left - s * .55} ${y - s}l${s * .62} ${s * 1.7}m${-s * 1.03} ${-s * 2.4}l${s * .57} ${s * 1.65}M${right + s * .55} ${y - s}l${-s * .62} ${s * 1.7}m${s * 1.03} ${-s * 2.4}l${-s * .57} ${s * 1.65}`} stroke={a} strokeWidth="5" strokeLinecap="round" />
        {n === 28 && <path d={`M${x - u} ${y + v * 1.1}Q${x} ${y + v * .37} ${x + u} ${y + v * 1.12}Q${x} ${y + v * .65} ${x - u} ${y + v * 1.1}Z`} fill={a} opacity=".74" />}
      </>
      return front ? null : <g fill={a}>
        <path d="M525 145L865 83 859 107Z" />
        <path d="M81 427L444 389 69 457Z" />
      </g>
    case 'doodle': {
      const base = y + v * 1.04
      if (n === 7) return front ? <g fill="none" stroke={a} strokeLinecap="round" strokeLinejoin="round">
        <path d={`M${left + 3} ${y - v * .85}l-7 42m24-44-8 44m-22-29 31 5m-34 9 31 5`} strokeWidth="5.4" />
        <path d={`M${x + u * .21} ${base}q${u * .24} -18 ${u * .42} -4l-18 3q27-17 62-7l-9 2q30-5 53 1`} strokeWidth="4.7" />
      </g> : null
      if (n === 83) return front ? <>
        <g transform={`translate(872 338) rotate(${pulse(15) * 13 - 7}) scale(${track(f, 0, 0, 4, .74, 8, 1.13, 12, 1)}) translate(-865 -346)`}><Thumb id={id} flip /></g>
        <g fill={a} transform={`translate(141 175) scale(${.79 + .28 * pulse(16, 3)})`}><path d="M-48 26l-26-4 4-16 25 10ZM-42 6l-29-18 9-10 26 21ZM-31-14l-19-39 16-6 13 41ZM-12-19l1-30 10 1-2 31ZM14-16l8-35 15 6-18 31Z" /></g>
      </> : null
      if (n === 87) return front ? shortMarks(right - s * .4, y - v * .55, true, b) : <path d={starPath(11, s * 1.8, s * 1.07)} transform={`translate(${left + s * .86} ${y + v * .26})`} fill={a} />
      if (n === 56) return front ? <path d="M259 140 177 79 208 52ZM273 144 282 65 315 75Z" fill={a} /> : <path d="M31 443Q361 342 930 427Q605 399 119 449L75 462Q55 463 98 433Q18 460 31 443Z" fill={a} />
      if (n === 42) return front ? <g fill={b}>
        <ellipse cx="785" cy="129" rx="10" ry="20" /><ellipse cx="832" cy="138" rx="18" ry="35" transform="rotate(35 832 138)" /><ellipse cx="868" cy="179" rx="24" ry="11" />
      </g> : <path d={`M95 403 ${'q18 11 38 1t38-1'.repeat(10)}`} fill="none" stroke={a} strokeWidth="7" strokeLinecap="round" />
      if (n === 39) {
        const wave = 'q12 -7 24 0t24 0'.repeat(10)
        return front ? <path d="M165 265q-9-9 0-17t0-17t0-17t0-17m21 68q-9-9 0-17t0-17t0-17t0-17m21 68q-9-9 0-17t0-17t0-17t0-17" stroke={a} strokeWidth="4" fill="none" /> : <>
          <path d={`M338 333${wave}`} fill="none" stroke={a} strokeWidth="5" strokeLinecap="round" />
          <path d={`M338 345${wave}`} fill="none" stroke={b} strokeWidth="3" />
        </>
      }
      if (n === 92) return front ? glints([[left, y - s * .24, s * .7], [right, y - v * .62, s * .65], [left + s * .24, y + v * 1.12, s * .4]], b) : <path d={`M${x + u} ${y + v * .5}C${x + u * .86} ${y - v * .66} ${x - u * .55} ${y + v * .46} ${x - u * .9} ${y + v * .67}S${x - u * 1.1} ${y + v * 1.17} ${x - u * .61} ${y + v * .8}`} stroke={a} strokeWidth="5" fill="none" />
      if (n === 35) return front ? glints([[60, 201, 16], [92, 182, 11]], a) : <path d="M356 377C429 328 438 422 641 376Q806 330 891 378" fill="none" stroke={a} strokeWidth="6" strokeLinecap="round" />
      return front ? <>{[[110, 145, 36], [60, 195, 29], [880, 141, 30], [908, 216, 36]].map(([x, y, r], i) =>
        <Spark key={x} x={x} y={y} r={r * (i === 0 || i === 3 ? .71 + .3 * pulse(20) : pulse(20, i * 3))} color="#fffdd1" />)}</>
        : <path d="M72 411Q485 335 891 393Q918 409 869 407Q501 383 163 456Q122 454 250 411L73 427Q39 420 72 411Z" fill={a}
          transform={`translate(480 410) scale(${track(f, 0, 0, 4, .72, 8, 1.03, 14, 1)}) translate(-480 -410)`} />
    }
    case 'arrow': {
      if (!front) return null
      if (n === 8) return <><g transform={`translate(${left - s * .47} ${y + v * .54}) scale(${s / 20})`} fill="none" stroke={a} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M0 0Q32-37 1-88q61 15 63-43 11 36 44 14l31-10m-25-5 29 3-1 28" />
      </g><Glint x={right} y={y - v * .22} r={s * .53} color={a} /></>
      if (n === 10) return <g fill={a}>{[[left, y + v * .61, 12], [right, y - v * .63, 192]].map(([gx, gy, r]) => <path key={r} transform={`translate(${gx} ${gy}) rotate(${r}) scale(${s / 30})`} d="M14-32Q-35-13-11 17l-13 8 40 4L1-3l-4 11Q-19-4 14-32Z" />)}</g>
      if (n === 34) return <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {['#71488f', '#fff8c2'].map((color, i) => <path key={color} d="M502 300C526 422 384 436 414 365C434 336 474 418 323 518M341 461L320 520 391 518" stroke={color} strokeWidth={i ? 12 : 19} />)}
      </g>
      return <>
        <g transform={`translate(748 ${354 + 9 * pulse(17)}) scale(${unit(f / 4) * 1.25})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {['#ae3a6f', a].map((color, i) => <path key={color} d="M-23-1C-26 68 63 18 96-59m-41 5 44-10 9 40" stroke={color} strokeWidth={i ? 12 : 16} />)}
        </g>
        <Spark x={119} y={190} r={32 + 15 * pulse(22)} color="#ffefff" />
        <Spark x={88} y={270} r={32 * unit((f - 4) / 4) * (.42 + .58 * pulse(17, 4))} color="#ffefff" />
      </>
    }
    case 'tape': {
      if (front) return n === 45 ? <>{glints([[right, y - v * .63, s * .97]], '#fffaf0')}<circle cx={left - s * .1} cy={y} r={s * .97} stroke={a} strokeWidth="4" fill="none" /><path d={`M${left - s * .38} ${y - s * .54}l${s * .57} ${s * .54}-${s * .57} ${s * .54}`} fill="none" stroke={a} strokeWidth="4" strokeLinejoin="round" /></> : n === 66 ? shortMarks(right, y, true, b) : null
      if (n === 45 || n === 66 || variant === 1 || variant === 2) return <path d={`M${x - u * 1.03} ${y + v * .61}L${x + u * 1.03} ${y + v * .59}l${n === 45 ? 0 : -s * .7} ${s * 1.24}H${x - u * 1.07}Z`} fill={a} stroke={n === 45 ? b : undefined} strokeWidth="2" strokeLinejoin="round" />
      const peach = n === 97
      return <g transform={`translate(${x} ${y})`}>
        <defs><linearGradient id={`${id}-tape`}><stop stopColor={a} /><stop offset="1" stopColor={peach ? b : '#d7f9ff'} /></linearGradient></defs>
        <rect x={-u * (peach ? 1.01 : 1.15)} y={-v * 1.28} width={u * 2.18} height={v * 2.56} rx={peach ? 19 : 1} fill={peach ? a : b} transform={`rotate(${peach ? -6 : -2.9})`} />
        <rect x={-u * 1.09} y={-v * 1.24} width={u * 2.18} height={v * 2.48} rx={peach ? 16 : 1} fill={ref('tape')} stroke={peach ? b : '#b9e1ef'} strokeWidth="1.7" />
      </g>
    }
    case 'ribbon': {
      const base = y + v * .77
      if (n === 55 || variant === 2) return front ? <g fill={a}>{[-.36, -.1, .21].map((dx, i) => <path key={dx} transform={`translate(${x + u * dx} ${y - v - s * (1 + i % 2)}) scale(${s / 27})`} d="M-29 0Q-14-5-9 4q-4-14 1-26 5 20 28 20L9 7 24 16Q8 18-3 9-17 14-29 0Z" />)}</g> : <>{sheen(a, b)}<path d={`M${x - u * 1.12} ${base + 24}Q${x - u * .7} ${base - 68} ${x - u * .3} ${base - 22}T${x + u * 1.11} ${base - 25}Q${x + u * .97} ${base + 57} ${x + u * .31} ${base + 16}T${x - u * 1.12} ${base + 24}Z`} fill={ref('sheen')} /></>
      return front ? <>{[[79, 215], [229, 143], [331, 158], [603, 121], [866, 158], [677, 365]].map(([x, y], i) =>
        <Spark key={x} x={x} y={y} r={34 * pulse(24, i * 5 - 12) ** 3} thin />)}</> : <g transform={`translate(480 ${base}) scale(${track(f, 0, 0, 2, .86, 7, 1.03, 14, 1)}) translate(-480 ${-base})`}>
        <defs><linearGradient id={`${id}-sheen`}>
          {['#f8d587', '#b98531', '#fff2b1', '#edb959', '#fff3b6', '#d39c46', '#ffdf91'].map((color, i) => <stop key={i} offset={[0, .08, .25, .47, .74, .89, 1][i]} stopColor={color} />)}
        </linearGradient></defs>
        <path d={`M${x - u * 1.2} ${base + 4}l${u * .34} -22 5 98-${u * .34} 22 14-56Z M${x + u * 1.2} ${base + 4}l${-u * .34} -22-5 98 ${u * .34} 22-14-56Z`} fill={ref('sheen')} stroke={b} strokeWidth="2" />
        <path d={`M${x - u * 1.02} ${base - 4}Q${x} ${base - 66} ${x + u * 1.02} ${base - 4}l-15 89Q${x} ${base + 3} ${x - u * 1.02 + 15} ${base + 85}Z`} fill={ref('sheen')} stroke={b} strokeWidth="2.6" />
      </g>
    }
    case 'pill': {
      if (n === 74) return front ? <>
        <path d="M130 270H275" stroke={b} strokeWidth="14" strokeLinecap="round" />
        <g transform="translate(106 271) rotate(-25)" strokeLinejoin="round">
          <path d={starPath(5, 56, 31)} fill="#fff0f5" stroke="#c63f81" strokeWidth="10" />
          <path d={starPath(5, 47, 26)} fill="none" stroke="#743953" strokeWidth="3" />
          <path d={starPath(5, 31, 17)} fill="none" stroke="#d99aaf" strokeWidth="8" strokeDasharray="4 6" />
        </g>
      </> : <>
        <defs><pattern id={`${id}-spots`} width="35" height="30" patternUnits="userSpaceOnUse">
          <path d="M2 10Q-1 1 9 4L14 11M21 19Q13 10 18 6M8 19Q15 23 9 29M27 6l5 4M29 21q-5 1-5 7" fill="none" stroke="#d35a9b" strokeWidth="6" strokeLinecap="round" />
        </pattern></defs>
        <rect x="240" y="177" width="670" height="186" rx="72" fill="#f588bd" />
        <rect x="240" y="177" width="670" height="186" rx="72" fill={ref('spots')} opacity=".57" />
      </>
      return front ? glints([[left + s * .3, y + v * .9, s], [right - s * .63, y - v * 1.03, s * 1.08], [right, y - v * .79, s * .43]], b) : <>
        <defs><radialGradient id={`${id}-pill`}><stop stopColor={a} stopOpacity=".1" /><stop offset=".75" stopColor={a} stopOpacity=".48" /><stop offset="1" stopColor={a} stopOpacity=".89" /></radialGradient></defs>
        <ellipse cx={x} cy={y} rx={u * 1.04} ry={v * 1.41} fill={ref('pill')} stroke={b} strokeOpacity=".27" strokeWidth="2.3" />
      </>
    }
    case 'orbit': {
      if (n === 64 || variant === 2) return front ? ends('#fff7ff') : <>
        <defs><linearGradient id={`${id}-duo`} x2=".8" y2="1"><stop stopColor={a} /><stop offset=".5" stopColor={a} stopOpacity=".18" /><stop offset=".54" stopColor={b} stopOpacity=".14" /><stop offset="1" stopColor={b} /></linearGradient></defs>
        <ellipse cx={x} cy={y} rx={u * 1.07} ry={v * 1.07} transform={`rotate(11 ${x} ${y})`} fill={ref('duo')} opacity=".85" />
      </>
      if (n === 11) return front ? <>
        <Spark x={152} y={148} r={24 + 23 * pulse(24, -5)} color="#ff67a6" />
        <Spark x={75} y={208} r={unit((f - 4) / 3) * (18 + 26 * pulse(24))} color="#ffdf58" />
      </> : <g opacity={unit((f - 3) / 4)}>
        {dots('#2d91da', 13, 2.3)}
        <ellipse cx="484" cy="273" rx="279" ry="134" fill={ref('dots')} transform="rotate(-19 484 273)" />
        <ellipse cx="500" cy="275" rx="408" ry="107" fill="none" stroke="#087bdc" strokeWidth="19" transform="rotate(-22 500 275)" />
        <ellipse cx="500" cy="275" rx="418" ry="116" fill="none" stroke="#42c7ff" strokeWidth="3" transform="rotate(-22 500 275)" />
      </g>
      return front ? glints([[left + s * .21, y - v * .65, s * 1.15], [left + s * 1.08, y - v, s * .7]], b) : <g transform={`translate(${x} ${y}) rotate(-19)`} fill="none" stroke={a}>
        <ellipse rx={u * 1.12} ry={v * .84} strokeWidth={s * .37} /><ellipse rx={u * 1.12} ry={v * .88} stroke="#a1e4ff" strokeWidth="3" opacity=".75" />
      </g>
    }
    case 'tech': {
      if (front) return null
      if (n === 52 || variant === 1) return <g fill="none" stroke={a} strokeLinejoin="round">
        <path d={`M${x - u * 1.09} ${y + v * .14}l${s * .95} ${-v * 1.45}h${u * .83}M${x + u * 1.09} ${y - v * .14}l${-s * .95} ${v * 1.45}h${-u * .83}`} strokeWidth="13" opacity=".21" />
        <path d={`M${x - u * 1.09} ${y + v * .14}l${s * .95} ${-v * 1.45}h${u * .83}M${x + u * 1.09} ${y - v * .14}l${-s * .95} ${v * 1.45}h${-u * .83}`} strokeWidth="5" />
      </g>
      return <>
        <g transform={`translate(${x} ${y}) rotate(${time * 9})`} stroke={a} fill="none" opacity=".69">
          {[.71, .89, 1.04, 1.27, 1.65, 1.83].map((r, i) => <circle key={r} r={v * r} strokeWidth={i % 2 ? 1.4 : 2.9} strokeDasharray={i % 2 ? '42 9 4 13' : '86 22 17 42'} opacity={1 - i * .09} />)}
          {Array.from({ length: 28 }, (_, i) => <path key={i} d={`M0 ${v * 1.61}v${i % 7 ? 5 : 11}`} transform={`rotate(${i * 360 / 28})`} />)}
        </g>
        {[left - s * .38, right + s * .38].map(gx => <path key={gx} transform={`translate(${gx} ${y})`} d="M-21-21L21 21m-42 0 42-42" stroke={b} strokeWidth="5" opacity=".58" />)}
      </>
    }
    case 'chevrons': {
      const strip = n === 53 || n === 81 || variant === 2
      if (front) return null
      if (strip) return <>
        <g transform={`translate(${x + u * (n === 81 ? .41 : -.91)} ${y - v * 1.07})`} fill={a}>
          {Array.from({ length: n === 81 ? 6 : 3 }, (_, i) => <path key={i} d={`M0 ${-s * .39}h${s * .24}l${s * .43} ${s * .39}-${s * .43} ${s * .39}H0L${s * .43} 0Z`} transform={`translate(${i * s * .53} 0)`} opacity={.96 - i * .102} />)}
        </g>
        <path d={`M${x - u * (n === 81 ? 1.04 : .52)} ${y + v * 1.13}L${x + u * .99} ${y + v * (n === 81 ? .77 : 1.02)} ${x - u * (n === 81 ? 1.08 : .57)} ${y + v * (n === 81 ? 1.54 : 1.16)}Z`} fill={b} />
      </>
      return <g fill="none" stroke={a} strokeLinejoin="round">
        {[-1, 1].flatMap(dir => Array.from({ length: n === 80 ? 1 : 2 }, (_, i) => <path key={`${dir}-${i}`} d={`M${-s * .45} ${-s * (i ? 1.1 : .83)}L${s * .32} 0 ${-s * .45} ${s * (i ? 1.1 : .83)}`} transform={`translate(${dir < 0 ? Math.max(s * .7, left - s * i) : Math.min(W - s * .7, right + s * i)} ${y}) scale(${dir} 1)`} strokeWidth={i ? 3 : 7} opacity={i ? .66 : 1} />))}
      </g>
    }
    case 'hearts': {
      const size = track(f, 0, 0, 3, 32, 6, 54, 9, 59, 14, 51)
      return front ? <>{[[87, 248, -15], [877, 294, 15]].map(([x, y, angle]) => <g key={x}>
        {[1, .71, .39].map((scale, i) => <Heart key={scale} x={x} y={y} s={size * scale} angle={angle}
          fill={i % 2 ? '#ae2662' : a} stroke={pulse(38, i * 12) > .55 ? '#ffbdd4' : '#f65c9f'} />)}
      </g>)}</> : null
    }
    case 'frame': {
      if (n === 21) {
        const l = 109, r = 851, top = 266, base = 398
        return front ? null : <>
          <path d={`M${l + s * .6} ${top}h${-s * .6}V${base}H${r}V${top}h${-s * .6}M${l + s * .21} ${top + 8}V${base - 7}H${r - s * .21}V${top + 8}`} fill="none" stroke={b} strokeWidth="2.4" />
          <path d="M229 294H703V342H218Z" fill={a} />
        </>
      }
      if (n === 67 || variant === 3) return front ? <g fill={a}>{[-1, 1].map(dir => <g key={dir} transform={`translate(${dir < 0 ? left : right} ${y - v * .88}) rotate(${dir * 12}) scale(${s / 22})`}><rect x="-22" y="-19" width="44" height="38" rx="4" /><path d="M-13 0Q-14-10-2-13q-7 8-5 9h5V8h-11ZM2 0Q1-10 13-13q-7 8-5 9h5V8H2Z" fill="#33180d" transform={dir > 0 ? 'rotate(180)' : undefined} /></g>)}</g> : null
      return front ? n === 70 ? glints([[left + 12, y + v * .73, s * .65], [right - 8, y - v * .78, s * .7]], b) : null : <path d={`M${left} ${y - v * .48}v${-v * .62}h${s * 1.25}M${right} ${y + v * .48}v${v * .62}h${-s * 1.25}`} fill="none" stroke={a} strokeWidth={n === 70 ? 6 : 9} strokeLinejoin="round" strokeLinecap="round" />
    }
    case 'rays': {
      if (n === 72) return front ? <g fill="#fff7ce">
        <path d="M166 265 84 219 73 253ZM150 278 111 291 121 315ZM785 255 819 219 832 248ZM798 273 881 286 867 319Z" />
      </g> : null
      if (n === 85) return front ? <g fill={a}>{[-1, 1].map(dir => <path key={dir} transform={`translate(${dir < 0 ? 159 : 799} 272) scale(${-dir} 1)`} d="M-80-56-37-26-42-21-2-12-42-11-75-24ZM-39 24-26 13-23 21-2 11-18 36-23 30-31 52Z" />)}</g> : null
      const solid = n === 17 || n === 49 || n === 54
      const lengthX = Math.min(u * (n === 17 ? 1.8 : 1.28), W * .53)
      const lengthY = Math.min(v * (solid ? 2.34 : 1.98), H * .6)
      return front ? n === 17 || n === 88 ? glints([[left, y + (n === 17 ? v : -v) * .83, s * .77], [right, y + (n === 17 ? -v : v) * .77, s * .73]], b) : null : <>
        <defs><radialGradient id={`${id}-ray`}><stop stopColor={a} stopOpacity=".88" /><stop offset=".48" stopColor={a} stopOpacity=".58" /><stop offset="1" stopColor={a} stopOpacity=".03" /></radialGradient></defs>
        {solid && <ellipse cx={x} cy={y} rx={lengthX} ry={lengthY} fill={ref('ray')} opacity=".45" />}
        <g transform={`translate(${x} ${y}) scale(${lengthX} ${lengthY})`} fill={solid ? a : b}>
          {Array.from({ length: solid ? 16 : 23 }, (_, i) => <path key={i} d={solid ? 'M.09 0L1 -.11 1 .11Z' : `M${i % 3 ? .69 : .51} 0L${i % 4 ? .96 : 1.12} ${i % 3 ? -.009 : -.02} 1 .015Z`} transform={`rotate(${i * 360 / (solid ? 16 : 23) + (i % 3) * 3})`} opacity={solid ? .13 + (i % 4) * .075 : i % 3 ? .6 : 1} fill={!solid && i % 3 === 0 ? a : undefined} />)}
        </g>
      </>
    }
    case 'burst': {
      if (n === 77 || variant === 4) {
        const price = boxes[boxes.length - 1]
        return front ? null : <g transform={`translate(${price.x} ${price.y}) scale(${price.w * .58 / 100} ${price.h * 1.03 / 100})`}>
          <path d={starPath(11, 100, 72, .22)} fill={a} stroke={b} strokeWidth="3.8" vectorEffect="non-scaling-stroke" />
        </g>
      }
      if (n === 50 || variant === 3) return front ? <>{shortMarks(left, y, false, b)}{shortMarks(right, y, true, b)}</> : <>
        {boxes.map((box, i) => <rect key={i} x={box.x - box.w * .36} y={box.y - box.w * .36} width={box.w * .72} height={box.w * .72} rx={box.w * .12} transform={`rotate(45 ${box.x} ${box.y})`} fill={a} fillOpacity=".84" stroke={b} strokeWidth="2.2" />)}
      </>
      return front ? <g fill={a}>{[-1, 1].map(dir => <path key={dir} transform={`translate(${dir < 0 ? left : right} ${y + s * .13}) scale(${dir * s / 23} ${s / 23})`} d="M-25-35L3-12H-8L20 7 8 9l14 16-39-24 13-2-24-18 14 3Z" />)}</g> : null
    }
    case 'fire': // FireEdge uses the measured text run, including replacement copy.
      return null
    case 'speech': {
      if (n === 60) {
        const d = 'M84 270C84 135 247 112 481 112Q868 104 877 281Q886 403 740 415C658 423 610 501 558 511Q525 520 568 436Q410 446 224 435Q84 425 84 270Z'
        const sx = track(f, 0, .75, 2, .93, 9, 1.01, 16, 1)
        return front ? null : <g transform={`translate(480 506) scale(${sx}) translate(-480 -506)`}>
          <defs>
            <radialGradient id={`${id}-cookie`}><stop stopColor="#ffda74" /><stop offset=".83" stopColor="#ffc038" /><stop offset="1" stopColor="#ee9515" /></radialGradient>
            <filter id={`${id}-bake`} colorInterpolationFilters="sRGB">
              <feTurbulence baseFrequency=".114" numOctaves={2} seed={9} />
              <feColorMatrix values="0 0 0 0 .71  0 0 0 0 .29  0 0 0 0 .02  1.4 0 0 0 -.59" />
              <feComposite in2="SourceGraphic" operator="in" />
            </filter>
          </defs>
          <path d={d} fill={ref('cookie')} stroke="#d47f13" strokeWidth={3} />
          <path d={d} fill="#fff" filter={ref('bake')} />
        </g>
      }
      const price = n === 101
      const box = price ? boxes[boxes.length - 1] : group
      const rx = box.w * (price ? .47 : .61)
      const ry = box.h * (price ? .86 : .69)
      const rich = n === 76
      const neon = n === 48 || variant === 1
      const slanted = n === 46
      const rounded = !neon && !slanted && !price
      const d = price ? 'M-98 0C-111-91 105-106 102-9 104 45 66 89 1 91L-64 116-49 80Q-94 52-98 0Z' : rounded ? 'M-64-94H64Q100-91 100-31V28Q100 82 64 84H-31L-65 135-55 84Q-101 82-101 26V-36Q-101-90-64-94Z' : 'M-73-86H71L103-2 76 72H-4L-37 127-30 72H-75L-103-7Z'
      if (front) return rich ? glints([[box.x - rx, box.y - ry * .74, s * .51], [box.x - rx * 1.13, box.y + ry * .22, s * .83], [box.x + rx * .93, box.y - ry * .92, s * 1.16], [box.x + rx * 1.12, box.y - ry * .42, s * .64]], '#ffdc6c') : price ? <>{shortMarks(box.x - rx * 1.09, box.y, false)}{shortMarks(box.x + rx * 1.06, box.y, true)}</> : null
      return <>
        {dots(rich ? b : '#9c531b', 12, 1.72)}
        <g transform={`translate(${box.x} ${box.y}) rotate(${slanted ? 24 : 0}) scale(${rx / 100} ${ry / 86})`} strokeLinejoin="round">
          <path d={d} fill={neon ? 'none' : a} stroke={b} strokeWidth={neon ? 17 : 10} opacity={neon ? .22 : .83} vectorEffect="non-scaling-stroke" transform="translate(0 8)" />
          <path d={d} fill={neon ? 'none' : a} stroke={neon ? a : rich || slanted ? '#fff5d0' : b} strokeWidth={neon ? 4 : rich ? 5 : 3} vectorEffect="non-scaling-stroke" />
          {!neon && <path d={d} fill={ref('dots')} opacity={rich ? .13 : .35} />}
        </g>
      </>
    }
    case 'check': {
      const gx = left - s * .56
      return front ? <g transform={`translate(${gx} ${y}) scale(${s / 25})`} strokeLinejoin="round">
        <path d="M-39-34H35V34H-39Z" fill="none" stroke={b} strokeWidth="5" /><path d="M-36 1-13 23 45-45l-13 33-45 51Z" fill={a} stroke="#6d3018" strokeWidth="2" />
      </g> : null
    }
    case 'paper': // Both toast layouts are handled by bakeryArt.
      return null
    case 'stitched': {
      if (n === 13) return front ? <>{boxes.map((box, i) => <g key={i} transform={`translate(${box.x} ${box.y}) rotate(${preset.layout[i].rotate ?? 0})`}>
        {[-1, 1].map(dir => <g key={dir} transform={`translate(${dir * box.w * .29} ${-box.h * .52})`}>
          <circle cy="5" r="6" fill="#674515" /><path d="M-5 5C-11-12 5-22 6-6L5 4" fill="none" stroke={b} strokeWidth="3.4" strokeLinecap="round" />
        </g>)}
      </g>)}{glints([[left, y - v * .61, s * .65], [right, y + v * .66, s * .54]], b)}</> : null
      if (n === 65) return front ? glints([[x - u * .58, y - v * 1.08, s * .68], [x - u * .21, y + v * 1.16, s * .6], [x + u * .66, y - v * 1.11, s * .63]], b) : null
      if (front) return null
      const rx = u * 1.16, ry = v * 1.8
      return <g transform={`translate(0 ${track(f, 0, -17, 4, 4, 9, 0)})`}>
        <defs>
          <filter id={`${id}-flecks`} colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".16" numOctaves="4" seed="5" />
              <feColorMatrix values=".88 0 0 0 .28  .88 0 0 0 .27  .88 0 0 0 .26  0 0 0 0 .63" />
              <feGaussianBlur stdDeviation=".7" />
            <feComposite in2="SourceGraphic" operator="in" />
          </filter>
          <linearGradient id={`${id}-felt`} x2="0" y2="1"><stop stopColor="#f0e5e4" /><stop offset=".26" stopColor={a} /><stop offset=".76" stopColor={a} /><stop offset="1" stopColor="#9e9191" /></linearGradient>
          <pattern id={`${id}-pile`} width="11" height="9" patternUnits="userSpaceOnUse"><path d="M-1 3q4-7 6-1m-1 7q5-7 8-2" fill="none" stroke="#fff5f1" strokeWidth="1.5" opacity=".62" /><path d="M1 7q1-4 4-2m3-3 2-2" stroke="#67595d" fill="none" strokeWidth="1" opacity=".53" /></pattern>
        </defs>
        <rect x={x - rx} y={y - ry} width={rx * 2} height={ry * 2} rx={ry * .65} fill={ref('felt')} stroke="#a29697" strokeWidth="5" />
        <rect x={x - rx} y={y - ry} width={rx * 2} height={ry * 2} rx={ry * .65} fill={ref('pile')} opacity=".78" />
        <rect x={x - rx} y={y - ry} width={rx * 2} height={ry * 2} rx={ry * .65} fill="white" filter={ref('flecks')} />
        <rect x={x - rx + 35} y={y - ry + 28} width={rx * 2 - 70} height={ry * 2 - 56} rx={ry * .49} fill="none" stroke="#9e7c82" strokeWidth="11" />
        <rect x={x - rx + 35} y={y - ry + 28} width={rx * 2 - 70} height={ry * 2 - 56} rx={ry * .49} fill="none" stroke={b} strokeWidth="7" strokeDasharray="6 3" />
      </g>
    }
    case 'flowers':
      if (n === 51) return front ? <>
        <Heart x={221} y={157} angle={-7} s={33} fill="#f54b64" stroke="#e95866" />
        <path d={starPath(5, 35, 18)} transform="translate(380 157) rotate(8)" fill={a} stroke="#ffc71e" strokeWidth="7" strokeLinejoin="round" />
        <circle cx="572" cy="153" r="31" fill="#54adf8" />
        <path d="M563 139v10m18-10v10m-25 9q16 23 32 0" stroke="white" strokeWidth="6" strokeLinecap="round" fill="none" />
        <path d="M728 179Q686 168 692 130Q729 127 728 179Q719 132 764 122Q767 159 728 179Z" fill="#97c838" />
        {[83, 879].map(gx => <g key={gx} fill={a}><ellipse cx={gx} cy="233" rx="21" ry="12" transform={`rotate(32 ${gx} 233)`} /><ellipse cx={gx} cy="277" rx="21" ry="12" transform={`rotate(-27 ${gx} 277)`} /></g>)}
      </> : null
      return front ? <g>{[[213, 251, 0], [746, 327, 1]].map(([gx, gy, i]) =>
        <g key={i} transform={`translate(${gx} ${gy}) rotate(${i * 23})`} fill={i % 2 && n !== 68 ? b : a}>
          {[0, 72, 144, 216, 288].map(angle => <ellipse key={angle} cy={-s * .51} rx={s * .29} ry={s * .45} transform={`rotate(${angle})`} />)}<circle r={s * .29} fill="#fff5b1" />
        </g>)}</g> : null
    case 'laurel':
      return front ? null : <>{sheen('#ffefb1', a)}{[-1, 1].map(dir => <g key={dir} transform={`translate(${dir < 0 ? left : right} ${y + v * 1.01}) scale(${dir * s / 24} ${s / 24})`}>
        <path d="M-24 0Q37-10 60-91" fill="none" stroke={b} strokeWidth="3" />
        {[[-14, -3, -39], [1, -10, -29], [15, -22, -24], [25, -36, -7], [36, -55, 5], [47, -76, 17]].map(([lx, ly, r]) => <path key={lx} d="M0 0Q-24-17-8-48 4-35 0 0ZM0 0q18-19 29-20Q23-3 0 0Z" transform={`translate(${lx} ${ly}) rotate(${r})`} fill={ref('sheen')} />)}
      </g>)}</>
    case 'wings':
      return front ? glints([[x - u * .55, y - v * 1.22, s * .39], [x + u * .44, y + v * .96, s * .45]], a) : <>{sheen(a, b)}{[-1, 1].map(dir => <g key={dir} transform={`translate(${x + dir * (u - s * 2.7)} ${y + v * .57}) scale(${dir * s / 31} ${s / 25})`}>
        <path d="M-4 4Q54-13 75-53 96-91 80-130 111-104 106-68 132-83 143-112 145-77 128-53 141-61 150-76 139-40 115-23 124-25 135-30 121-14 98-3 57 19-4 4Z" fill={ref('sheen')} stroke={b} strokeWidth="2" />
        <path d="M15 0Q78-29 97-74M45 3Q90-14 121-54M74 1Q104-6 125-26" stroke={a} strokeWidth="2.4" fill="none" opacity=".83" />
      </g>)}</>
    case 'lantern':
      return front ? glints([[left, y + v * .96, s * .51], [right, y + v * .62, s * .65]], b) : <>{sheen(a, b)}{[left, right].map((gx, i) => <g key={gx} transform={`translate(${gx} ${y - v * (i ? .91 : .73)}) scale(${s / 27})`}>
        <path d="M0-82V-31m0 54v39m-8-18-3 18m19-18 3 18" stroke={b} strokeWidth="3" fill="none" />
        <ellipse rx="33" ry="25" fill={ref('sheen')} stroke={b} strokeWidth="2" /><ellipse rx="19" ry="25" fill="none" stroke={b} opacity=".8" /><ellipse rx="8" ry="25" fill="none" stroke={b} opacity=".77" />
        <path d="M-16-28H16v6h-32ZM-15 21h30v6h-30Z" fill={b} />
      </g>)}</>
  }
}

export function TitleArtLayer({ preset, progress, time, foreground = false }: {
  preset: TitleDesign
  progress: number
  time: number
  foreground?: boolean
}) {
  const id = `title-art-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  if (!preset.layout.length) return null
  const seconds = Number.isFinite(time) ? time : 0
  const n = preset.number
  const original = () => motif(preset, preset.layout.map(slotBox), foreground, id, seconds)
  // undefined falls back to the generic motif. null intentionally leaves this
  // side of the text empty. An authored track controls its own visibility.
  const override = n <= 34 ? earlyArt(preset, foreground, id, seconds, original)
    : n <= 68 ? middleArt(preset, foreground, id, seconds, original)
      : n <= 102 ? lateArt(preset, foreground, id, seconds, original) : undefined
  const timed = override === undefined ? energyArt(n, foreground, id, seconds * 30) : override
  const art = timed === undefined ? original() : timed
  if (!art) return null
  const animated = timed === undefined && preset.motion && preset.motion !== 'static'
  const opacity = animated ? clamp((Number.isFinite(progress) ? progress : 1) * (foreground ? 1.6 : 2.5), 0, 1) : 1
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 960 540" width="100%" height="100%"
    style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'block' }}>
    <g opacity={opacity}>{art}</g>
  </svg>
}
