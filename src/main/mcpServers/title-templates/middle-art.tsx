import type { ReactNode } from 'react'
import { clamp, track } from './animation'
import { energyArt } from './energy-art'
import { toastFlight } from './middle-motion'
import type { TitleDesign } from './types'

// All keys are local frames of the 30 fps source. No particle state survives a seek.
const tau = Math.PI * 2
const wave = (f: number, period: number) => Math.sin(tau * f / period)
const pulse = (f: number, peak: number, period: number) => .5 + .5 * Math.cos(tau * (f - peak) / period)
const noise = (i: number) => { const n = Math.sin(i * 123.45 + 1.27) * 43758.5453; return n - Math.floor(n) }
const ref = (id: string) => `url(#${id})`
const pose = (x: number, y: number, s = 1, angle = 0) => `translate(${x} ${y}) rotate(${angle}) scale(${s})`
const star = 'M0-1C.062-.14.12-.07.82 0C.12.07.062.14 0 1C-.062.14-.12.07-.82 0C-.12-.07-.062-.14 0-1Z'

function halo(id: string, color: string, core = '#fffef2') {
  return <radialGradient id={id}>
    <stop stopColor={core} /><stop offset=".16" stopColor={color} stopOpacity=".75" />
    <stop offset=".44" stopColor={color} stopOpacity=".33" /><stop offset="1" stopColor={color} stopOpacity="0" />
  </radialGradient>
}

function review(id: string, f: number) {
  const size = track(f % 90, 0, 1, 8, 1.05, 12, 1.05, 24, .99, 33, .96, 49, 1, 56, 1, 67, .92, 76, .88, 82, .91, 90, 1)
  const swing = Math.asin(wave(f, 45)) * 9.4
  return <>
    <defs>
      {halo(id, '#ffef68', '#fff464')}{halo(`${id}-light`, '#fff592')}{halo(`${id}-heat`, '#ff5c30')}
      <linearGradient id={`${id}-peach`} x2="0" y2="1">
        <stop stopColor="#fff" /><stop offset=".38" stopColor="#fff1ac" /><stop offset="1" stopColor="#ff936b" />
      </linearGradient>
      <path id={`${id}-heart`} d="M0 39C-9 34-43 13-43-12C-43-39-15-48 0-28C15-48 43-39 43-12C43 13 9 34 0 39Z" />
    </defs>
    <ellipse cx="480" cy="279" rx="301" ry="128" fill={ref(id)} opacity=".19" />
    {Array.from({ length: 50 }, (_, i) => {
      const phase = (f / (34 + noise(i) * 53) + noise(i + 55)) % 1
      const x = 225 + 500 * noise(i + 12) + wave(f + i, 59) * 4
      const y = 187 + 187 * noise(i + 26) - (phase - .5) * 18
      return <circle key={i} cx={x} cy={y} r={3 + noise(i + 6) * 3.4} fill={ref(`${id}-light`)} opacity={Math.sin(Math.PI * phase) ** 2 * .75} />
    })}
    {[-1, 1].map(side => <g key={side} transform={pose(483 + 195 * side, 266, size, side * 18 + swing)}>
      <circle r="77" fill={ref(`${id}-heat`)} opacity=".67" />
      <use href={`#${id}-heart`} y="5" fill="#f03d28" /><use href={`#${id}-heart`} fill={ref(`${id}-peach`)} />
    </g>)}
  </>
}

function bulletin(id: string, f: number) {
  // The point of the tail stays put as the panel opens, then the oscillation dies out.
  const t = Math.floor(f / 2) * 2
  const s = track(t, 0, .35, 2, .68, 4, 1, 6, 1.13, 8, 1.16, 10, 1.1, 12, 1, 14, .91, 16, .9, 18, .94, 20, 1, 22, 1.05, 24, 1.06, 26, 1.04, 28, 1, 30, .97, 34, 1, 38, 1.02, 44, .99, 48, 1, 52, 1.01, 57, 1)
  const angle = track(t, 0, 14, 2, 6.6, 4, -.8, 6, -6.6, 8, -7.9, 10, -5.6, 12, -.8, 16, 3.7, 18, 1.9, 20, -.8, 24, -3.4, 28, -.8, 30, .6, 34, -.8, 38, -1.9, 44, .1, 49, -.7, 53, -1, 59, -.7)
  return <g transform={`${pose(track(f, 0, 212, 4, 206), 369, s, angle)} translate(-206 -369)`} strokeLinejoin="round">
    <defs>
      <pattern id={`${id}-lines`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(-19)">
        <rect width="12" height="12" fill="#f91e34" /><rect width="12" height="2.4" fill="#ff525f" />
      </pattern>
      <path id={id} d="M206 369L268 329 212 276 225 176 330 79 665 228 678 385 545 464 327 369Z" />
    </defs>
    <use href={`#${id}`} y="10" fill="#153988" stroke="#153988" strokeWidth="9" />
    <use href={`#${id}`} fill={ref(`${id}-lines`)} stroke="white" strokeWidth="5" />
  </g>
}

function sunburst(id: string, f: number, gold: boolean) {
  const tint = gold ? '#ffcf3c' : '#ff5731'
  // The 16 spokes repeat every 22.5°. Sparse samples alias to a much slower
  // rotation; the 30 fps original advances four degrees on each source frame.
  return <g transform={pose(480, 270, 1, f * 4)}>
    <defs>
      <radialGradient id={id}>
        <stop stopColor={tint} /><stop offset=".37" stopColor={tint} stopOpacity={gold ? .84 : .6} />
        <stop offset=".7" stopColor={tint} stopOpacity={gold ? .34 : .27} /><stop offset="1" stopColor={tint} stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-beam`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={gold ? 377 : 350}>
        <stop stopColor={tint} /><stop offset=".4" stopColor={tint} stopOpacity={gold ? .69 : .42} /><stop offset="1" stopColor={tint} stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle r={gold ? 364 : 106} fill={ref(id)} />
    <g fill={ref(`${id}-beam`)}>{Array.from({ length: 16 }, (_, i) => <path key={i} transform={`rotate(${i * 22.5})`} d={gold ? 'M0-7L380-23V23L0 7Z' : 'M0-5L354-30V30L0 5Z'} />)}</g>
  </g>
}

function goldTwinkles(id: string, f: number) {
  const flare = track(f, 2, 0, 5, 1, 11, .85, 15, 0)
  return <>
    <defs>{halo(id, '#ff7df4')}{halo(`${id}-blue`, '#a7dfff')}</defs>
    {flare > 0 && <g opacity={flare}>
      <circle cx="96" cy="349" r="141" fill={ref(id)} opacity=".61" />
      <circle cx="750" cy="169" r="81" fill={ref(`${id}-blue`)} opacity=".63" />
      <path d={star} transform={pose(750, 169, 76, 18)} fill="#fff" opacity=".7" />
    </g>}
    {[[53, 361, 30, 0], [896, 164, 30, 0], [22, 320, 9, 8], [927, 204, 9, 8], [201, 279, 12, 6], [746, 245, 12, 6], [189, 373, 8, 4], [759, 150, 8, 4]].map(([x, y, r, delay], i) => {
      const p = pulse(f, delay, 30)
      return <path key={i} d={star} transform={pose(x, y, r * (.11 + .89 * p))} opacity={.45 + .55 * p} fill="#fffce6" />
    })}
  </>
}

function redTwinkles(f: number) {
  const show = track(f % 60, 0, 0, 3, 0, 7, .78, 12, 1, 50, 1, 54, .56, 57, 0)
  return <g fill="#fff88c" opacity={show}>
    {[[64, 203, 28, 11], [76, 184, 14, 11], [43, 238, 13, 13], [49, 341, 32, 17], [68, 354, 14, 17], [887, 203, 21, 11], [915, 211, 31, 17], [921, 314, 13, 12], [902, 348, 28, 11], [891, 367, 15, 12], [727, 176, 13, 20], [746, 357, 16, 20]].map(([x, y, r, peak], i) => {
      const p = pulse(f, peak, 24)
      return <g key={i} transform={pose(x, y, r * (.17 + .83 * p), 45)} opacity={.34 + .66 * p}>
        <path d={star} />{(i === 3 || i === 6) && <path d={star} transform="rotate(45) scale(.45)" />}
      </g>
    })}
  </g>
}

// Dust blooms are reused within a single SVG layer. Each burst has its own birth,
// center, drift and decay; after the opening flash no dust remains on the lettering.
const redBursts = [[2, 30, 218, -40, 110], [2, 210, 108, 34, 46], [2, 646, 96, -34, 32], [2, 875, 205, 103, -66], [2, 544, 412, -66, -42], [3, 308, 181, -38, 35], [3, 743, 357, 7, 66], [5, 44, 342, -30, 118], [6, 840, 87, -99, 52], [7, 681, 421, 94, -63], [8, 711, 90, 105, 109]]
const silkBursts = [[2, 887, 165, 76, 20], [2, 75, 321, 31, -40], [2, 253, 156, -54, 102], [2, 555, 341, 80, -25], [2, 723, 178, 124, -5], [3, 419, 316, 11, 58], [4, 799, 330, 175, 5], [6, 99, 220, -40, -53], [7, 650, 145, -86, 80], [7, 43, 317, 82, -50]]

function dust(id: string, f: number, silk: boolean) {
  if (f < 1 || f >= 23) return null
  const alpha = track(f, 1, 0, 4, .92, 6, 1, 10, .75, 14, .4, 18, .08, 23, 0)
  return <g opacity={alpha}>
    <defs>
      {halo(id, '#ffd985')}{halo(`${id}-dust`, '#fff2c3')}
      <g id={`${id}-cloud`} fill={ref(`${id}-dust`)}>
        {Array.from({ length: 54 }, (_, i) => {
          const r = noise(i) ** 1.6 * 88
          return <circle key={i} cx={Math.cos(i * 2.4) * r} cy={Math.sin(i * 2.4) * r} r={2 + 9 * noise(i + 27) ** 3} opacity={.22 + noise(i + 66) * .74} />
        })}
      </g>
    </defs>
    <ellipse cx="480" cy="270" rx="668" ry="326" fill={ref(id)} opacity=".27" />
    {(silk ? silkBursts : redBursts).map(([birth, x, y, dx, dy], i) => {
      const p = (f - birth) / 11
      if (p <= 0 || p >= 1) return null
      const flash = Math.max(0, 1 - Math.abs(p - .28) * 4.4)
      return <g key={i} transform={pose(x + dx * p, y + dy * p, .67 + .69 * p, i * 73 + p * 27)} opacity={track(p, 0, 0, .14, 1, .55, .94, 1, 0)}>
        <use href={`#${id}-cloud`} />
        {flash > 0 && <g opacity={flash}>
          <circle r="167" fill={ref(id)} opacity=".44" /><circle r="39" fill={ref(`${id}-dust`)} />
          <path d={star} transform="scale(28)" fill="white" /><circle r="7" fill="white" />
        </g>}
      </g>
    })}
    {f < 11 && <g opacity={track(f, 1, 0, 4, .84, 6, 1, 8, .2, 11, 0)}>
      {Array.from({ length: 24 }, (_, i) => <use key={i} href={`#${id}-cloud`} transform={pose(91 + 771 * noise(i + 15), 260 + (noise(i + 40) - .5) * (silk ? 126 : 185) + (f - 5) * (i % 2 ? 4 : -5), .52 + noise(i) * .42, i * 41 + f * 7)} />)}
    </g>}
  </g>
}

function celebration(id: string, f: number) {
  const spread = track(f, 0, .81, 1, .87, 4, .95, 10, .98, 18, 1)
  return <>
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="#ff4249" /><stop offset=".23" stopColor="#bd0c14" /><stop offset=".45" stopColor="#700510" />
        <stop offset=".64" stopColor="#ff343b" /><stop offset=".82" stopColor="#84101b" /><stop offset="1" stopColor="#f82f34" />
      </linearGradient>
      <linearGradient id={`${id}-wing`} x2=".5" y2="1"><stop stopColor="#cd0007" /><stop offset="1" stopColor="#ff4516" /></linearGradient>
      <path id={`${id}-bird`} d="M-24 10L-42 21Q-39 31-26 35L-21 18Q2 33 34 29L26 26L42 26Q15 15-3 9L-1 2L6-3Q3-6-1-5L-8-2L-11 2Q-10-21-24-32L-35-35L-30-29L-36-31L-30-24L-37-26L-31-20L-37-19L-32-14L-38-14L-32-9L-38-9Q-37 4-24 10" />
    </defs>
    <g transform={`translate(480 0) scale(${spread} 1) translate(-480 0)`} opacity={clamp(f / 3)}>
      <path fill={ref(id)} d="M25 399C171 249 323 353 478 353C623 297 794 392 935 313L921 354C796 453 663 353 508 363C342 417 218 314 25 399Z" />
      <path fill="#fd3436" opacity=".76" d="M41 377C169 254 282 349 458 356C276 356 174 284 41 377ZM349 382C501 376 528 308 713 350C507 323 542 381 349 382Z" />
      <path fill="#ff6760" opacity=".57" d="M51 362Q133 296 248 322Q132 302 48 372ZM681 373Q835 417 922 341Q864 421 681 373Z" />
    </g>
    <g fill={ref(`${id}-wing`)}>
      {[[459, 126, 1, 0], [342, 173, .82, 5], [569, 155, .61, 8]].map(([x, y, s, born], i) => f < born ? null :
        <g key={i} transform={pose(x, y + 5 * pulse(Math.floor(f / 4) * 4, 12, 22.5), s)}>
          <use href={`#${id}-bird`} transform={i === 1 ? 'scale(1 .72) rotate(-9)' : undefined} />
        </g>)}
    </g>
  </>
}

function fortune(id: string, f: number) {
  // The red and gold drops move out in discrete cels, then break up at the tips.
  const t = f % 29.5
  const step = [4, 8, 11, 15, 18, 22, 26, 29].filter(k => t >= k).length
  const distance = [0, 22, 40, 56, 64, 66, 66, 67, 0][step]
  const gap = [0, 0, 0, 0, 0, 16, 35, 52, 0][step]
  return <>
    <defs>{halo(id, '#ffac16')}</defs>
    {Array.from({ length: 28 }, (_, i) => {
      const p = (noise(i) + f / 50) % 1
      const y = (i % 2 ? 455 : 167) - 90 * p + noise(i + 79) * 30
      return <ellipse key={i} cx={96 + noise(i + 49) * 754 + 13 * p} cy={y} rx={3 + 5 * noise(i + 30)} ry="3.5" fill={ref(id)} opacity={Math.sin(p * Math.PI) * .65} />
    })}
    {distance > 0 && [-1, 1].map(side => <g key={side} transform={`translate(${480 + side * 389} 285) scale(${side} ${side})`}>
      {[-85, -52, 0, 38, 88].map((a, i) => {
        const len = distance * (i % 2 ? .89 : i === 2 ? 1 : 1.29)
        const end = Math.max(4, len - gap)
        const r = Math.min(8, end * .19)
        return <path key={a} fill={i % 2 ? '#ffca45' : '#fa1009'} transform={`rotate(${a}) translate(${gap} 0)`}
          d={`M0 0Q${end * .96} ${-2 * r} ${end} 0Q${end} ${2 * r} 0 0Z`} />
      })}
      <circle cx={distance * .87} cy={-distance * .43} r="5" fill="#f81a0d" />
      <circle cx={distance * .41} cy={distance * 1.03} r="5" fill="#ffbe36" />
      <path d={`M${distance * .53} 26q30 -6 24 4q-5 9-24-4`} fill="#ffcb43" transform={`scale(${distance / 65})`} />
    </g>)}
  </>
}

const fivePoint = 'M0-1L.31-.37 .99-.31 .49.18 .59.83 0 .53-.59.83-.49.18-.99-.31-.31-.37Z'

function cute(f: number) {
  const phase = pulse(f, 8, 15)
  const sx = track(f, 0, 0, 2, .42, 5, 1, 8, .68, 10, 1, 12, .89, 15, 1)
  return <>
    {[<path key="heart" fill="#fa576b" d="M0 29C-60-5-20-49 0-21C25-48 56-5 0 29" />,
      <path key="star" d={fivePoint} transform="scale(32)" fill="#ffd324" stroke="#ffd324" strokeWidth=".09" strokeLinejoin="round" />,
      <g key="smile"><circle r="30" fill="#57b7f7" /><path d="M-9-9v6M9-9v6M-16 6Q0 23 16 6" fill="none" stroke="white" strokeWidth="6" strokeLinecap="round" /></g>,
      <path key="leaf" d="M0 24Q-39 18-35-21Q-6-29 0 15Q4-29 35-24Q42 12 0 24" fill="#9cc73a" />].map((icon, i) =>
      <g key={i} transform={`translate(${[222, 380, 574, 728][i] + (i % 2 ? 1 : -1) * phase * 13} 193) rotate(${(i % 2 ? 1 : -1) * (phase - .5) * 16}) scale(${sx} 1)`}>{icon}</g>)}
    {[-1, 1].map(side => <g key={side} transform={`translate(${480 + side * (396 - phase * 6)} ${295 - side * 7 * phase}) scale(${-side} 1)`} fill="#ffdb45">
      <path d="M22-15C18-36-14-51-21-34C-30-13 19 5 22-15M19 12C10 1-24 16-22 32C-16 54 30 23 19 12" />
    </g>)}
  </>
}

// Birth frame, first visible center, last center, full radius, arrival, disappearance.
// The source uses a 32-frame cycle with held pairs; several stars leave the canvas.
const starFlights = [
  [4, 454, 45, 422, -47, 35, 14, 22], [4, 571, 164, 621, 31, 21, 18, 30], [4, 736, 174, 850, 87, 31, 16, 29],
  [4, 644, 387, 818, 448, 28, 18, 29], [6, 435, 417, 456, 543, 22, 21, 30], [6, 381, 477, 288, 575, 30, 15, 24],
  [8, 571, 407, 639, 555, 29, 20, 28], [8, 505, 150, 540, 92, 14, 20, 30], [10, 470, 165, 413, 50, 28, 22, 32],
  [10, 306, 356, 217, 394, 22, 22, 31], [14, 155, 180, 115, 149, 32, 18, 24]
]

function flyingStars(f: number) {
  const t = Math.floor(f % 31.5 / 2) * 2
  return <g fill="#fff29a" stroke="#ffeab1" strokeWidth=".11" strokeLinejoin="round">
    {starFlights.map(([birth, x, y, tx, ty, size, end, gone], i) => {
      if (t < birth || t >= gone) return null
      const p = 1 - (1 - clamp((t - birth) / (end - birth))) ** 1.7
      const s = size * (i === 0 ? 1 : .53 + .47 * clamp((t - birth) / 4)) * clamp((gone - t) / (gone - end))
      return <path key={i} d={fivePoint} transform={pose(x + (tx - x) * p, y + (ty - y) * p, s, i * 71 + p * (i % 2 ? 85 : -67))} />
    })}
  </g>
}

function knit(id: string, f: number) {
  const p = track(f, 0, 0, 2, .18, 4, .48, 8, .86, 12, 1)
  return <g opacity={p}>
    {[[246, 135, 1, 0], [515, 392, 1, 1], [766, 155, .82, 2], [225, 387, .48, 2], [397, 140, .4, 2], [649, 156, .42, 1], [769, 374, .42, 0]].map(([x, y, size, tint], i) => {
      const [top, base, low] = [['#f5fbff', '#94baf0', '#477ac1'], ['#ffeddd', '#ff8b82', '#c74240'], ['#fff3c3', '#f6ca65', '#c0842e']][tint]
      const fill = `${id}-${i}`
      return <g key={i} transform={pose(x, y, size * (.48 + .52 * p), wave(f - 2 * i, 15) * 5)}>
        <defs>
          <radialGradient id={fill} cx=".54" cy=".29" r=".78"><stop stopColor={top} /><stop offset=".42" stopColor={base} /><stop offset="1" stopColor={low} /></radialGradient>
        </defs>
        {i < 3 && Array.from({ length: 5 }, (_, j) => <g key={j} transform={`rotate(${j * 72 + i * 8})`}>
          <ellipse rx="12.4" ry="16" cy="-14.5" fill={ref(fill)} />
          <path d="M-8-24Q-12-14-2-5M-3-27Q-7-16-1-6M4-26Q0-14 2-6M9-22Q6-11 5-7" fill="none" stroke={low} strokeWidth="1.5" opacity=".22" />
        </g>)}
        <circle r={i < 3 ? 9 : 29} fill={ref(fill)} /><circle r={i < 3 ? 9 : 29} fill={top} opacity=".54" />
      </g>
    })}
  </g>
}

function clovers(f: number) {
  const size = track(f, 0, 0, 1, .21, 2, .41, 4, .75, 6, .97, 8, 1.09, 12, 1.01, 15, 1)
  const swing = f < 15 ? 0 : Math.asin(wave(f - 15, 15)) * 9.5
  return <g fill="#ffdb00">{[[206, 247], [750, 308]].map(([x, y], i) => <g key={i} transform={pose(x, y, size, -23 + (i ? -1 : 1) * swing)}>
    {[0, 90, 180, 270].map(a => <path key={a} transform={`rotate(${a})`} d="M0 6C-18-4-27-38-3-38C24-38 19-7 0 6" />)}
  </g>)}</g>
}

const pop = (f: number) => track(f, 1, 0, 2, .35, 4, .66, 6, .89, 8, 1.03, 10, 1.04, 15, 1)
const around = (x: number, y: number, scale: number, angle = 0) => `${pose(x, y, scale, angle)} translate(${-x} ${-y})`
const wink = (f: number) => Math.floor((f + .01) / 8) % 2

function diamonds(f: number, points: number[][]) {
  return <g fill="#fff1ff" style={{ filter: 'drop-shadow(0 0 3px #ffaffc88)' }}>
    {points.map(([x, y, radius, peak], i) => {
      const p = pulse(f, peak, 30)
      return <path key={i} transform={pose(x, y, radius * (.08 + .92 * p))} opacity={.47 + .53 * p} d={star} />
    })}
  </g>
}

function beauty(f: number, front: boolean, id: string, diary: boolean) {
  const p = clamp((f - 1) / 11)
  if (!diary) {
    if (front) {
      const size = track(f, 7, 0, 8, 25, 10, 22, 12, 29, 17, 35) + (f >= 17 ? 7 * wave(f - 17, 22.5) : 0)
      return <path d={star} transform={pose(877, 198, size)} fill="#fff7fa" />
    }
    const scale = track(f, 0, 0, 1, .2, 3, .6, 5, .88, 7, 1.06, 8, 1.1, 9, 1.1, 12, 1.02, 15, 1)
    return <>
      <defs><linearGradient id={id}>
        <stop stopColor="#fffdf2" /><stop offset=".029" stopColor="#fff4bc" /><stop offset=".965" stopColor="#fff2bd" /><stop offset="1" stopColor="#eaa93e" />
      </linearGradient></defs>
      <rect x="165" y="321" width="719" height="53" rx="19" ry="5" fill={ref(id)} opacity={clamp(f / 8)} transform={around(524, 348, track(f, 0, .53, 3, .72, 7, .914, 9, .97, 12, 1))} />
      <g transform={pose(112 + 2 * wave(f + 5, 26), 270, scale)}>
        <circle r="38.5" stroke="#fff1b9" strokeWidth="5" fill="none" />
        <path d="M-15-25H-4L21 0-4 25H-15L10 0Z" fill="#fff2bd" transform={`translate(${wave(f + 1, 15) * 3} 0)`} />
      </g>
    </>
  }
  if (front) {
    const s = 22 + 15 * pulse(f, 19, 22.5)
    return <g fill="#fff7f9">
      <path transform={pose(852, 176, 15 + pulse(f, 11, 22.5) * 12)} d={star} />
      {f >= 8 && <>
        <path transform={pose(880, 225, s)} d={star} />
        <path transform={pose(69, 329, s)} d={star} />
      </>}
    </g>
  }
  const shift = (1 - p) ** 2
  return <g opacity={p}>
    {['#ec83bd', '#90dcff'].map((color, i) => <g key={i}>
      <defs><radialGradient id={`${id}-${i}`} cx={i ? '.15' : '.85'} cy={i ? '.06' : '.94'} r=".96">
        <stop stopColor={color} stopOpacity="0" /><stop offset=".5" stopColor={color} stopOpacity=".1" /><stop offset="1" stopColor={color} stopOpacity=".82" />
      </radialGradient></defs>
      <ellipse rx="216" ry="71" transform={pose(i ? 646 + 380 * shift : 292 - 380 * shift, i ? 326 : 216, 1, 4)} fill={ref(`${id}-${i}`)} />
    </g>)}
  </g>
}

function glowUp(id: string, f: number) {
  const bounce = track(f, 0, 0, 2, .35, 4, .65, 6, .88, 8, 1.02, 10, 1.08, 17, 1)
  return <>
    <defs>
      {halo(id, '#008bff', '#0498ff')}
      <path id={`${id}-up`} d="M696 374C683 460 775 427 875 279L834 284 820 267 900 251 918 324 897 318 887 289C792 449 650 505 680 387Z" />
    </defs>
    <ellipse cx="423" cy="358" rx="354" ry="51" fill={ref(id)} opacity={.54 * clamp(f / 5)} />
    <g transform={around(801, 344, bounce, 2 * wave(f, 15))}>
      <use href={`#${id}-up`} fill="#ff82b3" x="3" y="5" /><use href={`#${id}-up`} fill="#42b5f5" />
    </g>
  </>
}

function neonWave(id: string, f: number, front: boolean) {
  const t = Math.floor((f + .001) / 2)
  const glow = 'drop-shadow(0 0 5px #3eec74)'
  if (front) {
    const rise = track(f, 0, 24, 2, 110, 3, 132, 5, 163, 7, 193, 9, 210, 11, 218, 13, 219)
    const path = Array.from({ length: 6 }, (_, i) => `q${i % 2 ? 8 : -8} 5 0 11`).join('')
    return <g opacity={clamp(f / 7)} strokeWidth="5" strokeLinecap="round" fill="none" stroke={ref(id)} style={{ filter: glow }}>
      <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="#69ad81" /><stop offset="1" stopColor="#fff9dd" /></linearGradient></defs>
      {[162, 185, 209, 232].map((x, i) => <path key={x} d={`M0-33${path}`} transform={pose(x, rise + [0, 2, 0, -2][i] + wave(t + i, 7) * 1.4, 1, wave(t + i, 5) * 3.5)} />)}
    </g>
  }
  const line = Array.from({ length: 116 }, (_, i) => `${i ? 'L' : 'M'}${337 + i * 3.97} ${337 + wave(i + t * .73, 13.7) * (3.6 + 1.35 * wave(i, 87)) + 1.7 * wave(i, 72)}`).join('')
  return <g fill="none" stroke={ref(id)} strokeWidth="4.2" strokeLinecap="round" style={{ filter: glow }}>
    <defs><linearGradient id={id}><stop stopColor="#559a72" /><stop offset=".66" stopColor="#faf8db" /><stop offset="1" stopColor="#fffde5" /></linearGradient></defs>
    <path d={line} /><path d={line} transform="translate(0 9.5)" />
  </g>
}

function foodUnderline(f: number) {
  const upper: string[] = [], lower: string[] = []
  const t = Math.floor(f / 2.5)
  for (let i = 0; i <= 150; i++) {
    const x = 87 + i * 4.99
    const y = 414 + wave(i + t, 16 + .012 * i) * 4.4 + wave(i - 14, 198) * 4.6 + 2 * wave(i + 4, 25)
    const half = 3.3 + 1.2 * wave(i, 12) + 2.9 * (1 - i / 150) ** 10
    upper.push(`${x} ${y - half}`); lower.push(`${x} ${y + half}`)
  }
  return `M${upper.join('L')}L${lower.reverse().join('L')}Z`
}

function inkRing(id: string, f: number) {
  const size = track(f, 0, .46, 3, .68, 7, .87, 14, 1)
  return <>
    <defs>
      <linearGradient id={id} x2="0" y2="1"><stop stopColor="#a18356" /><stop offset=".36" stopColor="#ffe3a6" /><stop offset=".61" stopColor="#deb273" /><stop offset="1" stopColor="#e8bb72" stopOpacity="0" /></linearGradient>
      <linearGradient id={`${id}-ink`}><stop stopColor="#888587" /><stop offset=".52" stopColor="#716f73" stopOpacity=".79" /><stop offset="1" stopColor="#333237" stopOpacity=".1" /></linearGradient>
    </defs>
    <rect x="421" width="7" y="-7" height="490" fill={ref(id)} opacity={clamp(f / 10)} transform={around(424, 187, size)} />
    <g opacity={clamp(f / 11) * .68} transform={pose(537, 119, size, (f - 46) * 4)} fill="none" stroke={ref(`${id}-ink`)} strokeLinecap="round">
      <path d="M26-83C-30-89-79-53-81-7C-87 55-25 92 29 79C89 64 93-26 71-52" strokeWidth="23" opacity=".58" />
      {Array.from({ length: 26 }, (_, i) => <ellipse key={i} rx={68 + noise(i) * 29} ry={70 + noise(5 + i) * 19} strokeWidth={1 + 7 * noise(i + 2)}
        strokeDasharray={`${64 + 113 * noise(i)} 51 17 370`} transform={`rotate(${78 + i * 4})`} opacity={.13 + .5 * noise(i + 7)} />)}
      {Array.from({ length: 56 }, (_, i) => <circle key={i} r={.6 + noise(i + 37) * 3.1} transform={`rotate(${75 + noise(i) * 209}) translate(${74 + 27 * noise(i + 15)} 0)`} opacity={.46 * noise(i + 5)} />)}
    </g>
  </>
}

function speed(id: string, f: number) {
  return <>
    <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="265" x2="890"><stop stopColor="#04f8ed" /><stop offset=".65" stopColor="#16c6fa" /><stop offset="1" stopColor="#2931dd" /></linearGradient></defs>
    <path d="M265 404L277 396H677L692 384H720L700 404ZM716 404L736 384H776L756 404ZM774 404L794 384H890L869 404Z" fill={ref(id)} opacity={clamp(f / 7)} transform={around(578, 394, .74 + pop(f) * .26)} />
    {[0, 1, 2].map(i => {
      const t = f - i * 4
      const p = clamp((t - 3) / 6)
      const lit = f < 16 ? 0 : Math.max(0, 1 - Math.abs(((f - 8 * i - 10 + 24) % 24) - 12) / 6)
      return <path key={i} transform={pose(138 + 42 * i - 26 * (1 - p), 152, .68 + .32 * p)} d="M0-37L63 0 0 37V20L35 0 0-20Z"
        stroke="#29daef" strokeWidth="2" fill="#03defb" fillOpacity={lit} opacity={.82 * p + lit * .18} />
    })}
  </>
}

// A pair of offset scan bands is held for two frames at a time. The upper
// and lower edges split in opposite directions before the lettering resolves.
function power(id: string, f: number, front: boolean) {
  if (!front) {
    const slide = track(f, 0, 241, 2, 165, 4, 111, 6, 68, 8, 39, 10, 16, 13, 0)
    return <>
      <defs><linearGradient id={id} x2="0" y2="1">
        <stop stopColor="#df0013" stopOpacity="0" /><stop offset=".29" stopColor="#ce000c" stopOpacity=".65" />
        <stop offset=".72" stopColor="#c6000e" stopOpacity=".63" /><stop offset="1" stopColor="#af0018" stopOpacity="0" />
      </linearGradient></defs>
      <rect x="88" y="121" width="777" height="292" rx="93" fill={ref(id)} opacity={track(f, 0, .64, 9, .56, 17, .29)} style={{ filter: 'blur(26px)' }} />
      {[0, 1].map(i => <g key={i} opacity={clamp(f / 6)} transform={`rotate(${i * 180} 480 270) translate(${-slide} 0)`}>
        <path fill="#fff" d="M60 293L102 156H382L362 164H106Z" />
        <path fill="#df0015" d="M58 291L98 153H380L360 161H103Z" />
      </g>)}
    </>
  }
  if (f < 4 || f >= 17) return null
  const t = Math.floor((f + .001) / 2)
  const bands = [
    [[306, 567, 191, 265, .41]],
    [[231, 632, 191, 269, .67], [542, 837, 269, 344, .56]],
    [[39, 304, 193, 268, .87], [391, 829, 191, 268, 1], [410, 766, 269, 344, 1]],
    [[66, 728, 192, 268, .73], [65, 598, 269, 344, .97], [665, 895, 269, 344, .91]],
    [[113, 553, 191, 268, .68], [645, 889, 191, 268, .84], [63, 482, 269, 344, .89], [657, 877, 269, 344, .91]],
    [[95, 705, 194, 266, .49], [74, 826, 270, 341, .5]],
    [[378, 636, 268, 349, .7]]
  ][t - 2]
  return <g>
    <defs><linearGradient id={id}>
      <stop stopColor="#ed0013" stopOpacity="0" /><stop offset=".16" stopColor="#d70015" /><stop offset=".23" stopColor="#fcf5ef" />
      <stop offset=".72" stopColor="#fff" /><stop offset=".78" stopColor="#00ced7" /><stop offset="1" stopColor="#03c1c6" stopOpacity="0" />
    </linearGradient></defs>
    {bands.map(([x, end, top, bottom, opacity], i) => <g key={i} opacity={opacity}>
      <rect x={x} y={top} width={end - x} height={bottom - top} fill={ref(id)} />
      {[0, 1, 2, 3, 4].map(j => <rect key={j} x={x + (noise(i + 5 * j + t) - .5) * 67} y={top + (j === 0 ? -3 : j === 4 ? bottom - top : j * 15)} width={end - x} height={j % 2 ? 2 : 5} fill={ref(id)} opacity=".85" />)}
    </g>)}
  </g>
}

function benefits(id: string, f: number) {
  const p = track(f, 7, 0, 9, .37, 10, .61, 12, .95, 13, 1)
  return <>
    <defs>
      {halo(id, '#fff67d')}
      <linearGradient id={`${id}-trail`}><stop stopColor="#ffcc67" stopOpacity="0" /><stop offset="1" stopColor="#fff9cd" /></linearGradient>
    </defs>
    {p > 0 && p < 1 && <g opacity={Math.sin(p * Math.PI) * .83} transform={`translate(${797 - 643 * p} 220)`}>
      {Array.from({ length: 18 }, (_, i) => <rect key={i} height={3 + noise(i) * 3} width={206 + noise(i) * 134} x={noise(i + 29) * 65} y={i * 5.7} fill={ref(`${id}-trail`)} />)}
    </g>}
    {[[164, 236, 55, 10, 15], [192, 324, 39, 10, 15], [805, 266, 35, 0, 7]].map(([x, y, r, start, peak]) => !start || f >= start ?
      <g key={x} transform={pose(x, y, r * (.51 + pulse(f, peak, 15) * .49))}>
        <circle r=".72" fill={ref(id)} opacity=".49" /><path d={star} fill="#fff8b3" transform="scale(1.22 1)" /><circle r=".064" fill="#fff" />
      </g> : null)}
  </>
}

function newSeason(f: number, front: boolean) {
  if (!front) return <path fill="#138efc" opacity={clamp(f / 6)} transform={around(422, 422, pop(f))}
    d="M68 435Q336 389 437 404Q293 401 89 452Q47 455 68 435M426 436L496 402 445 410 520 397 460 430Q661 383 790 397Q660 394 450 439Z" />
  return <g fill="#ffde40">
    {[[108, 144, 35, 8], [163, 104, 28, 0], [112, 244, 27, 0], [73, 125, 7, 8], [87, 212, 8, 8], [885, 268, 25, 0], [877, 354, 32, 8], [838, 385, 20, 0], [906, 301, 8, 8], [906, 376, 7, 8]].map(([x, y, s, peak], i) =>
      <path key={i} d="M0-1Q.06-.06.74 0Q.06.06 0 1Q-.06.06-.74 0Q-.06-.06 0-1" transform={pose(x, y, s * (.54 + .46 * pulse(f, peak, 21)), wave(f + i, 22) * 9)} />)}
  </g>
}

function caramelToast(preset: TitleDesign, id: string, f: number, front: boolean) {
  if (front) {
    const grow = track(f, 0, 0, 2, .24, 5, .54, 9, .79, 14, 1, 17, 1.04, 21, 1)
    const turn = track(f, 0, -525, 3, -305, 6, -180, 9, -83, 12, -28, 15, 0)
    return <>
      <defs>
        <linearGradient id={`${id}-pretzel`} x2=".24" y2="1">
          <stop stopColor="#f9c981" /><stop offset=".38" stopColor="#b75a22" /><stop offset=".72" stopColor="#813513" /><stop offset="1" stopColor="#db8640" />
        </linearGradient>
        <radialGradient id={`${id}-roll`} cx=".4" cy=".28" r=".76"><stop stopColor="#ffbc39" /><stop offset=".64" stopColor="#d4780a" /><stop offset="1" stopColor="#853607" /></radialGradient>
        <path id={`${id}-loop`} d="M-26 26C7 6 16-25-6-31C-29-37-48-12-32 14C-14 45 30 28 37-5C43-38 7-47-4-20Q-12 4 29 27" />
      </defs>
      <g transform={pose(682, 119, grow, turn - 13 + 15 * wave(f - 18, 27))} fill="none" strokeLinecap="round">
        <use href={`#${id}-loop`} stroke="#7b3519" strokeWidth="16" y="2" />
        <use href={`#${id}-loop`} stroke={ref(`${id}-pretzel`)} strokeWidth="14" />
        <use href={`#${id}-loop`} stroke="#ffcc97" strokeWidth="4" y="-3" opacity=".58" />
        <use href={`#${id}-loop`} stroke="#fff6dd" strokeDasharray=".3 13 .6 20 .2 9" strokeWidth="3.2" />
      </g>
      <g transform={pose(884, 231, grow, turn - 24 + 16 * wave(f - 17, 27))}>
        <path d="M-47 1C-48-22 10-30 35-18C54-8 52 12 29 18C5 26-47 22-47 1" fill={ref(`${id}-roll`)} />
        {[-24, -8, 9, 24].map((x, i) => <path key={x} d="M-5 0Q4-2 13 18Q1 6-5 6Z" transform={`translate(${x} ${i === 0 ? -14 : -19})`} fill="#ffc358" opacity=".81" />)}
        <ellipse cx="-31" cy="-4" rx="8" ry="3" fill="#ffde80" opacity=".46" />
      </g>
      <g fill="#ffcf34">
        {[[105, 443, 27, 3], [170, 447, 23, 6], [119, 412, 23, 9], [50, 399, 23, 9], [74, 350, 19, 14], [147, 424, 20, 39], [105, 371, 19, 45], [49, 380, 18, 49]].map(([x, y, r, birth], i) => {
          const age = f % 72 - birth
          const size = track(age, 0, 0, 6, .51, 11, 1, 17, .98, 23, .48, 28, 0)
          return size > 0 && <path key={i} transform={pose(x, y, r * size, i < 3 ? 24 + i * 9 : 0)} d="M0-1Q.1-.16.97 0Q.11.08 0 1Q-.1.13-.97 0Q-.14-.16 0-1" />
        })}
      </g>
    </>
  }
  const slice = 'M-97-18C-135-52-104-97-47-111Q6-127 53-111C99-97 126-55 95-22C104-3 99 32 106 69Q113 111 91 114C19 104-55 116-87 114Q-110 112-104 79C-99 48-107 7-97-18Z'
  return <>
    <defs>
      <radialGradient id={`${id}-crumb`} cx=".51" cy=".52" r=".64">
        <stop stopColor="#fff9df" /><stop offset=".58" stopColor="#fff0cd" /><stop offset=".8" stopColor="#ffdb92" /><stop offset=".93" stopColor="#cc6418" /><stop offset="1" stopColor="#982f0e" />
      </radialGradient>
      <pattern id={`${id}-pores`} width="57" height="49" patternUnits="userSpaceOnUse">
        {Array.from({ length: 107 }, (_, i) => <ellipse key={i} cx={noise(i) * 57} cy={noise(i + 171) * 49} rx={.4 + 2.3 * noise(i + 212) ** 3} ry={.45 + noise(i + 33)} fill={i % 3 ? '#fffdf0' : '#b85211'} opacity={i % 3 ? .74 : .18 + .35 * noise(i + 5)} transform={`rotate(-30 ${noise(i) * 57} ${noise(i + 171) * 49})`} />)}
      </pattern>
      <g id={`${id}-slice`} strokeLinejoin="round">
        <path d={slice} transform="translate(0 10)" fill="#b13a0a" stroke="#8c2304" strokeWidth="3" />
        <path d={slice} fill={ref(`${id}-crumb`)} stroke="#d06516" strokeWidth="3.5" />
        <path d={slice} fill={ref(`${id}-pores`)} stroke={ref(`${id}-pores`)} strokeWidth="6" />
        <path d="M-95-18Q-115-42-96-67M-87 109Q-24 100 73 106M92-22Q103-49 96-63" stroke="#ffbf69" strokeWidth="4" fill="none" opacity=".66" />
      </g>
    </defs>
    {preset.layout.map((slot, i) => {
      const m = toastFlight(f, i)
      return m.alpha > 0 && <g key={i} opacity={m.alpha} transform={pose((slot.x ?? .5) * 960, (slot.y ?? .5) * 540 + m.y, 1, m.angle)}>
        <use href={`#${id}-slice`} transform={`translate(${[1, -4, 0, 4][i]} -1) rotate(${[-6, -4, -3, -5][i]})`} />
      </g>
    })}
  </>
}

export function middleArt(preset: TitleDesign, front: boolean, id: string, time: number, _original?: () => ReactNode): ReactNode {
  const f = time * 30
  switch (preset.number) {
    case 35: return front ? <g fill="#fff794">
      {[[60, 201, 17.5, 0], [90, 171, 10, 7]].map(([x, y, r, delay]) => {
        const age = f - delay
        const size = track(age, 0, 0, 3, .53, 6, 1, 8, 1.12, 12, 1)
        return <path key={x} transform={pose(x, y, r * size * (.95 + .12 * pulse(f, 7, 15)))} d="M0-1C.22-.87.15-.38.75-.1Q1 .04.69.17C.15.34.21 1 0 1S-.19.34-.69.17Q-1 .04-.75-.1C-.15-.38-.22-.87 0-1" />
      })}
    </g> : <path fill="#fff78e" opacity={clamp(f / 2)} transform={around(625, 371, .923 + .077 * (1 - (1 - clamp(f / 12)) ** 2))}
      d="M358 368C374 346 414 354 449 365C613 427 773 298 890 364Q899 372 888 375C754 297 632 440 447 369Q388 345 366 374Q356 379 358 368Z" />
    case 36: return front ? null : <g fill="#fff77e">
      <path transform={around(wink(f) ? 96 : 73, 341, pop(f), wink(f) ? -4 : 2)} d={wink(f) ? 'M50 287L119 350 94 344 127 368 108 364 145 405 69 347 85 348 52 329 76 329Z' : 'M26 287L96 351 71 344 104 368 85 364 120 400 45 347 61 348 28 329 52 329Z'} />
      <path transform={around(826, 283, pop(f), wink(f) ? -3 : 6)} d={wink(f) ? 'M893 224L845 282H887L834 317H850L758 385 814 320 795 321 841 291 805 294Z' : 'M915 196L857 251 894 248 838 286 855 286 791 333 828 284 805 285 846 257 826 257Z'} />
    </g>
    case 37: return front ? null : review(id, f)
    case 38: return front ? <g transform={around(146, 270, pop(f))}>
      <path d="M181 272V328H87V233H166" stroke="#e84b0b" fill="none" strokeWidth="6" />
      <path d="M96 288L119 277 135 298Q168 245 203 215Q195 232 199 251Q163 277 135 320Z" fill="#ffce38" />
    </g> : null
    case 39: return neonWave(id, f, front)
    case 40: return front ? diamonds(f, [[67, 148, 12, 1], [118, 131, 29, 20], [91, 190, 13, 9], [65, 228, 14, 27], [124, 211, 14, 13]]) : glowUp(id, f)
    case 41: return caramelToast(preset, id, f, front)
    case 42: return front ? <g transform={around(833, 151, 1, Math.floor(f / 7.5) % 2 ? 0 : -9)} fill="#ff8a00">
      <path d="M790 160C770 160 769 112 790 118C802 122 804 160 790 160M810 176C801 156 826 100 853 121C878 141 819 201 810 176M846 194C847 174 895 173 896 190C895 211 846 211 846 194" />
    </g> : <g transform={around(461, 416, track(f, 0, .49, 3, .68, 7, .86, 11, .97, 15, 1))} opacity={clamp(f / 13)}>
      <path d={foodUnderline(f)} fill="#ffda19" />
    </g>
    case 44: return front ? diamonds(f, [[67, 204, 13, 1], [122, 181, 32, 20], [97, 249, 14, 9], [73, 306, 28, 27], [132, 319, 11, 15], [878, 223, 23, 27], [862, 290, 15, 9], [838, 359, 32, 20], [898, 327, 12, 1]]) : null
    case 45: return beauty(f, front, id, false)
    case 46: return front ? null : bulletin(id, f)
    case 47: return front ? null : <g transform={around(476, 282, track(Math.floor(f / 2) * 2, 0, 0, 2, .31, 4, .68, 6, .96, 8, 1.01, 10, 1.03, 14, .98, 18, .96, 24, .98, 30, 1))}>
      <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="#ffea60" /><stop offset=".24" stopColor="#ffdb70" /><stop offset=".55" stopColor="#ff9744" /><stop offset="1" stopColor="#f34319" /></linearGradient></defs>
      <path fill={ref(id)} style={{ filter: 'drop-shadow(0 0 7px #ff4c2696)' }} d="M324 228Q392 233 350 155Q449 257 433 116Q506 247 516 78Q524 196 595 150Q543 197 622 217Q544 248 626 347Q527 294 526 410Q489 231 396 480Q439 231 376 340Q402 244 324 228Z" />
    </g>
    case 48: return front ? null : <g fill="none" stroke="#fff6fe" strokeWidth="6.4" strokeLinejoin="round" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 3px #e578ec) drop-shadow(0 0 6px #e18ded)' }}>
      <path d="M583 181L326 174 287 233 328 299 480 307 454 352 519 307H622L674 258 629 183 601 182" />
    </g>
    case 49: return front ? <>{redTwinkles(f)}{dust(id, f, false)}</> : sunburst(id, f, false)
    case 50: return front ? fortune(id, f) : null
    case 51: return front ? null : cute(f)
    case 52: return power(id, f, front)
    case 53: return front ? null : speed(id, f)
    case 54: return front ? goldTwinkles(id, f) : sunburst(id, f, true)
    case 55: return front ? dust(id, f, true) : celebration(id, f)
    case 56: return front ? <path d={wink(f) ? 'M202 107L222 78 272 153ZM278 57L331 58 281 150Z' : 'M185 91L208 63 270 150ZM279 90L315 82 283 148Z'} fill="#ffe72a" /> :
      <path transform={around(475, 437, pop(f))} d="M28 451C304 384 725 405 924 441Q932 453 908 448Q459 401 83 482Q49 483 112 451Q18 480 28 451" fill="#ffe42a" />
    case 57: return front ? null : benefits(id, f)
    case 58: return front ? null : inkRing(id, f)
    case 59: return newSeason(f, front)
    case 61: return energyArt(29, front, id, f)
    case 62: return front ? <g fill="#ffed06">
      {[-1, 1].map(side => <g key={side} transform={`translate(${482 + side * 406} 293) scale(${-side * pop(f)} ${pop(f)}) rotate(${wink(f) ? -4 : 2})`}>
        <path d="M-28-38Q-32-53-18-46L13 42Q16 53 8 45ZM4-26Q5-37 13-32L23 23Q24 31 18 25Z" />
      </g>)}
      <path transform={pose(257, 182, 20 * pop(f), 12 + wave(f, 15) * 7)} d={star} />
    </g> : null
    case 63: return front ? null : flyingStars(f)
    case 64: return beauty(f, front, id, true)
    case 65: return front ? null : knit(id, f)
    case 66: return front ? <path fill="#fff27a" transform={around(866, 253, pop(f))} d={wink(f) ? 'M838 253L882 202 910 216ZM832 286L889 284 894 313Z' : 'M843 239L868 197 886 211ZM835 295L883 278 892 302Z'} /> :
      <path d="M67 347H838L817 412H47Z" transform={`translate(${track(f, 0, -730, 4, -339, 6, -216, 8, -49, 10, -47, 12, -24, 16, 0)} 0)`} fill="#008ff8" opacity={clamp(f / 12)} />
    case 67: return front ? <g opacity={clamp(f / 9)}>
      {[-1, 1].map(side => <g key={side} transform={`translate(${480 + side * (409 + 38 * (1 - clamp(f / 15)) ** 2)} 210) rotate(${-side * 6}) scale(${-side} 1)`}>
        <rect x="-25.5" y="-25.5" width="51" height="51" fill="#ffca43" />
        {[-10, 10].map(x => <path key={x} transform={`translate(${x} 0)`} fill="#171521" d="M7-15Q-10-11-8 6C-7 17 8 17 8 7Q8-2 0 0Q0-8 7-10Z" />)}
      </g>)}
    </g> : null
    case 68: return front ? null : clovers(f)
    default: return undefined
  }
}
