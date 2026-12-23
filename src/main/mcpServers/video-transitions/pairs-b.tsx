import React, { type CSSProperties, type ReactNode } from 'react'
import type { PairPaint, PairRecipe, PairSample } from './recipe'
import { roundSplitMotion } from './round-split'
import { vibrationMotion } from './vibration'

// Landmarks are relative to the cut in the 24-frame native transition, not
// composition frames. Keep the curves continuous when retimed or sampled at 60 fps.
type Sample = PairSample & { f: number; unit: number }
type Painter = (s: Sample) => PairPaint
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const ramp = (v: number, a: number, b: number) => clamp((v - a) / (b - a))
const smooth = (v: number, a: number, b: number) => {
  const t = ramp(v, a, b)
  return t * t * (3 - 2 * t)
}
function at(f: number, ...keys: [number, number][]) {
  for (let i = 1; i < keys.length; i++) {
    const [a, start] = keys[i - 1]
    const [b, end] = keys[i]
    if (f <= b) return start + (end - start) * ramp(f, a, b)
  }
  return keys[keys.length - 1][1]
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const noise = (i: number) => {
  const k = Math.sin(i * 34.37 + 9.31) * 15971.74
  return k - Math.floor(k)
}
const TAU = Math.PI * 2
const hidden = { opacity: 0 }
const fill: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' }
const plane = (style: CSSProperties) => React.createElement('div', { 'aria-hidden': true, style: { ...fill, ...style } })
const black = plane({ backgroundColor: '#000' })
const svg = (children: ReactNode, viewBox = '0 0 108 192') =>
  <svg aria-hidden width="100%" height="100%" style={fill} viewBox={viewBox} preserveAspectRatio="none">{children}</svg>
const cut = (s: Sample, style: CSSProperties = {}, when = 0): PairPaint =>
  s.f < when ? { out: style, inc: hidden } : { out: hidden, inc: style }
const mix = (t: number, style: CSSProperties = {}): PairPaint => ({
  out: { ...style, opacity: 1 - t }, inc: { ...style, opacity: t, mixBlendMode: 'plus-lighter' }
})
function recipe(english: string, tags: string[], paint: Painter): PairRecipe {
  return { english, tags, paint: (s) => {
    if (s.p <= 0) return { inc: hidden }
    if (s.p >= 1) return { out: hidden }
    return paint({ ...s, f: s.p * 24 - 12, unit: Math.min(s.width, s.height) / 108 })
  } }
}

// The two layers can have transparent margins. Cut holes in *both* for a
// stationary reveal, rather than leaving the old frame in the new letterbox.
function reveal(mask: (inside: string, outside: string) => string): PairPaint {
  return { inc: { maskImage: mask('#000', 'transparent') }, out: { maskImage: mask('transparent', '#000') } }
}
const wipe = (direction: string): Painter => ({ p }) =>
  reveal((a, b) => `linear-gradient(to ${direction}, ${a} ${100 * p}%, ${b} 0)`)
function scan({ p }: Sample): PairPaint {
  return reveal((a, b) => `conic-gradient(${b} ${360 * (1 - p)}deg, ${a} 0)`)
}
function windmill({ p, width, height }: Sample): PairPaint {
  // Eight blades rotate in normalized picture coordinates, not a circular clock.
  const arc = Math.min(45, p * 57.3)
  if (arc === 45) return { out: hidden }
  const point = (degrees: number) => {
    const angle = degrees * Math.PI / 180
    return `${width * (.5 + Math.sin(angle))} ${height * (.5 - Math.cos(angle))}`
  }
  const wedges = range(8).map(i => {
    const a = i * 45 - 2 * arc
    return `M${width / 2} ${height / 2}L${point(a)}L${point(a + arc)}Z`
  }).join(' ')
  return {
    inc: { clipPath: `path('${wedges}')` },
    out: { clipPath: `path(evenodd, 'M0 0H${width}V${height}H0Z ${wedges}')` }
  }
}
function curtain({ p }: Sample): PairPaint {
  const inset = Math.max(0, 50 - 100 * p)
  return reveal((a, b) => `linear-gradient(${b} ${inset}%, ${a} 0 ${100 - inset}%, ${b} 0)`)
}
function compare({ f, unit }: Sample): PairPaint {
  const x = at(f, [-12, -9], [-8, -5], [-5, -1.5], [-2, 6.5], [0, 16], [2, 32], [5, 79], [7, 92], [9, 100], [12, 112])
  const w = 6.1 * smooth(f, 11.7, 8)
  return {
    ...reveal((a, b) => `linear-gradient(to right, ${a} ${Math.max(0, x)}%, ${b} 0)`),
    overlay: plane({ left: `${x - w}%`, width: `${2 * w}%`, backgroundColor: 'white', boxShadow: `0 0 ${6 * unit}px #fff`, filter: `blur(${unit * .9}px)` })
  }
}
function hearts(s: Sample): PairPaint {
  const { uid } = s
  const f = s.f - .5 // the compositor samples the centre of each frame
  if (f <= -11 || f >= 6) return cut(s)
  const heart = (x: number, y: number, r: number, tilt: number) =>
    <path transform={`translate(${x} ${y}) rotate(${tilt}) scale(${r})`} d="M0 .91C-.29 .6 -1 .15 -1 -.38C-1 -.97 -.4 -1.1 0 -.65C.41 -1.1 1 -.97 1 -.38C1 .15 .29 .6 0 .91Z" />
  const rise = ramp(f, -11, 6)
  // Independent lobes enter from below. The last one keeps the bottom covered
  // while the leading hearts clear the upper corners.
  return {
    inc: { clipPath: `url(#${uid}-hearts)`, backgroundColor: '#000' },
    overlay: svg(<defs><clipPath id={`${uid}-hearts`} clipPathUnits="objectBoundingBox" transform="scale(.00925926 .00520833)">
      {heart(27 - 16 * Math.sin(3 * rise), 151 - 142 * rise, 40 * rise, -14)}
      {f > -6 && heart(9, 201 - (f + 5) * 11, 26 + (f + 5) * 4.2, 7)}
      {f > -2.9 && heart(119 - (f + 2) * 6, 162 - (f + 2) * 13, 29 + (f + 2) * 4.5, -12)}
      {f > -1.8 && heart(56, 249 - (f + 1) * 15, 85 + (f + 1) * 6, 0)}
      {f > -.8 && heart(94 - 9 * f, 179 - f * 15, 76 + 10 * f, -8)}
    </clipPath></defs>)
  }
}
function pushDown({ p }: Sample): PairPaint {
  const t = p < .5 ? .5 * (2 * p) ** 5 : 1 - .5 * (2 - 2 * p) ** 5
  return { out: { transform: `translateY(${100 * t}%)` }, inc: { transform: `translateY(${100 * (t - 1)}%)` } }
}
function pageTurn(s: Sample): PairPaint {
  const d = Math.abs(s.f)
  const y = at(d, [0, .62], [3, .64], [6, .69], [9, .76], [11, .91], [12, 1])
  const x = y * at(d, [0, 0], [1, .59], [2, .86], [3, .95], [6, 1])
  return { ...cut(s, { transform: `scale(${x}, ${y})` }), backdrop: black }
}
function stretchLeft(s: Sample): PairPaint {
  const f = s.f - .5
  const out = f < -4.75
  const span = out
    ? at(f, [-12, 1], [-10, .76], [-8, .487], [-6, .193], [-5, .04], [-4.75, .018])
    : at(f, [-4.75, .018], [-4, .112], [-2, .39], [0, .594], [2, .746], [5, .884], [8, .963], [12, 1])
  return cut(s, { transformOrigin: out ? 'right center' : 'left center', transform: `scaleX(${1 / span})` }, -4.25)
}
function blink(s: Sample): PairPaint {
  const d = Math.abs(s.f - .5)
  if (d >= 6) return cut(s)
  const opening = at(d, [0, .049], [1, .15], [2, .27], [3, .375], [4, .46], [5, .524], [6, .57])
  const blur = 1 - smooth(d, 0, 2)
  // Hold the outgoing slit through the cut; release the mask completely.
  return { ...cut(s, {
    maskImage: `radial-gradient(ellipse 185% ${opening * 100}% at center, #000 88%, transparent 106%)`,
    filter: `blur(${s.unit * 1.65 * blur}px) brightness(${1 - .54 * blur})`
  }, .8), backdrop: black }
}
function viewfinder(s: Sample): PairPaint {
  const { f, unit, width, height } = s
  const d = Math.abs(f)
  const radius = Math.hypot(width, height) * at(d, [0, 0], [1, .147], [2, .265], [3, .372], [4, .435], [6, .525])
  const blur = at(f, [-11, 0], [-9, 2.2], [-7, .3], [-6, 0], [-3, 0], [-1, 3], [5, 2.5], [8, 1.5], [12, 0])
  return {
    ...cut(s, { maskImage: `radial-gradient(circle, #000 ${Math.max(0, radius - unit * 2)}px, transparent ${radius}px)`, filter: `blur(${blur * unit}px)` }),
    backdrop: black,
    overlay: svg(<g fill="none" stroke="#aaa" strokeWidth=".55" opacity={.76 * smooth(f, -5, -2) * smooth(f, 10, 6)}>
      <path d="M54 7v20M54 165v20M4 96h17m66 0h17M41 85V80h5m16 0h5v5m0 22v5h-5m-16 0h-5v-5" />
      <circle cx="54" cy="96" r="3.5"/><path d="M50 96h8" />
    </g>)
  }
}
function strobe(s: Sample): PairPaint {
  const tick = Math.floor(s.f + 12 + 1e-6)
  return [1, 5, 10, 11, 12, 16, 17, 22, 23].includes(tick) ? { out: hidden } : { inc: hidden }
}
function overexpose(s: Sample): PairPaint {
  const d = Math.abs(s.f)
  const exposure = at(d, [0, 32], [2, 24], [4, 13], [6, 5.15], [8, 2.25], [10, 1.26], [12, 1])
  return { ...cut(s, { filter: `brightness(${exposure})` }), overlay: plane({ background: 'white', opacity: 2 ** -d }) }
}
function additive({ f }: Sample): PairPaint {
  const a = clamp(1 - f / 12)
  return { out: { opacity: a ** 1.35 }, inc: { mixBlendMode: 'plus-lighter', opacity: clamp(1 + f / 12) } }
}

// Filters operate on the single mounted picture. All definitions live inside
// this pair's SVG so concurrent cuts have independent IDs and motion fields.
function filter(s: Sample, nodes: ReactNode, suffix = '') {
  return <filter id={`${s.uid}${suffix}`} filterUnits="userSpaceOnUse" x="0" y="0" width={s.width} height={s.height} colorInterpolationFilters="sRGB">{nodes}</filter>
}
const definitions = (nodes: ReactNode) => svg(<defs>{nodes}</defs>)
const url = (s: Sample, suffix = '') => `url(#${s.uid}${suffix})`
const blurXY = (x: number, y: number) => <feGaussianBlur stdDeviation={`${x} ${y}`} edgeMode="duplicate" />
function verticalBlur(s: Sample): PairPaint {
  const d = Math.abs(s.f)
  if (d >= 5) return cut(s)
  const blur = s.height * at(d, [0, .071], [1, .059], [2, .039], [3, .025], [4, .011], [5, 0])
  return { ...mix(at(s.f, [-1.5, 0], [-1, .067], [0, .5], [1, .933], [1.5, 1]), { filter: url(s) }),
    overlay: definitions(filter(s, blurXY(0, blur))) }
}
function lumaKey(s: Sample): PairPaint {
  const level = s.p * 1.05
  return {
    out: { filter: url(s), zIndex: 1 },
    overlay: definitions(filter(s, <>
      <feColorMatrix type="luminanceToAlpha" />
      <feComponentTransfer><feFuncA type="linear" slope="21" intercept={.7 - level * 21} /></feComponentTransfer>
      <feComposite in="SourceGraphic" operator="in" />
    </>))
  }
}

// Only the sampling coordinates go into feImage. Red and green encode the
// horizontal and vertical distances from the current pixel to SourceGraphic.
function field(s: Sample, body: string, result = 'field') {
  const data = `<svg xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}">${body}</svg>`
  return <feImage href={`data:image/svg+xml,${encodeURIComponent(data)}`} width={s.width} height={s.height} preserveAspectRatio="none" result={result} />
}
function displace(scale: number, source = 'SourceGraphic', map = 'field', result = 'shifted') {
  return <feDisplacementMap in={source} in2={map} scale={scale} xChannelSelector="R" yChannelSelector="G" result={result} />
}
const rect = (color: string, attrs = '') => `<rect width="100%" height="100%" fill="${color}" ${attrs}/>`
const stop = (t: number, color: string) => `<stop offset="${t}" stop-color="${color}"/>`
const channel = (n: number) => Math.round(clamp(n) * 255)
const rgb = (x: number, y: number) => `rgb(${channel(x)},${channel(y)},0)`
const mirror = (x: number) => 1 - Math.abs(((x % 2 + 2) % 2) - 1)

// Two axis ramps can describe a full affine transform, including the reflected
// overscan visible during the roll and diagonal whips. Average each ramp with
// its inverse identity ramp to convert absolute coordinates into offsets.
function affine(s: Sample, angle: number, dx = 0, dy = 0, sx = 1, sy = sx) {
  const { width: w, height: h } = s
  const span = Math.max(w, h)
  const theta = angle * Math.PI / 180
  const c = Math.cos(theta), z = Math.sin(theta)
  const axis = (vertical: boolean) => {
    const key = vertical ? 'y' : 'x'
    const size = vertical ? h : w
    const length = size * (vertical ? sy : sx)
    const x = (vertical ? -z : c) * length, y = (vertical ? c : z) * length
    const color = (v: number) => vertical ? rgb(0, v) : rgb(v, 0)
    const stops = stop(0, color(.5 - .5 * size / span)) + stop(1, color(.5 + .5 * size / span))
    const cx = w * (.5 + dx), cy = h * (.5 + dy)
    const ramp = (id: string, x1: number, y1: number, x2: number, y2: number) =>
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" spreadMethod="reflect">${stops}</linearGradient>`
    return ramp(key, cx - x / 2, cy - y / 2, cx + x / 2, cy + y / 2) + ramp(`i${key}`, vertical ? 0 : w, vertical ? h : 0, 0, 0) +
      `<g style="mix-blend-mode:screen">${rect(`url(#${key})`)}${rect(`url(#i${key})`, 'opacity=".5"')}</g>`
  }
  return <>
    {field(s, axis(false) + axis(true), 'coordinates')}
    <feFlood floodColor="#808000" result="neutral" />
    <feComposite in="coordinates" in2="neutral" operator="over" result="field" />
    {displace(2 * span)}
  </>
}
function moving(s: Sample, motion: ReactNode, blur: number, when = 0): PairPaint {
  return { ...cut(s, { filter: url(s) }, when),
    overlay: definitions(filter(s, <>{motion}{blur > 0 && blurXY(blur * s.unit, blur * s.unit)}</>)) }
}
function zoomOut(s: Sample): PairPaint {
  const { f } = s
  const scale = f < 0 ? at(f, [-9, 1], [-6, .984], [-4, .94], [-2, .83], [-1, .76], [0, .65])
    : at(f, [0, 2.01], [1, 1.48], [2, 1.25], [3, 1.14], [4, 1.07], [5, 1.034], [8, 1])
  if (scale < .98) return moving(s, affine(s, 0, 0, 0, scale), (1 - scale) * 3)
  return cut(s, { transform: `scale(${scale})`, filter: `blur(${s.unit * .96 * smooth(Math.abs(f), 6, 0)}px)` })
}
function counterclockwise(s: Sample): PairPaint {
  const { f } = s
  const angle = f < 0 ? -190 * (1 + f / 12) ** 3 : 170 * clamp(1 - f / 11.5) ** 3
  const blur = 1.62 * (1 - Math.abs(f) / 12)
  if (Math.abs(angle) < 4) return cut(s, { transform: `rotate(${angle}deg)`, filter: `blur(${s.unit * blur}px)` })
  return moving(s, affine(s, angle), blur)
}
function diagonal(sign: number): Painter {
  return s => {
    const { f } = s
    const offset = f < 0 ? (1 + f / 12) ** 3 : -(.98 * (1 - f / 12) ** 3)
    if (Math.abs(offset) < .007) return cut(s, { transform: `translate(${100 * sign * offset}%, ${-100 * offset}%)` })
    return moving(s, affine(s, 0, sign * offset, -offset), 2.6 * (1 - Math.abs(f) / 12) ** 2)
  }
}
function lowerLeft(s: Sample): PairPaint {
  const { f } = s
  const x = at(f, [-12, 0], [-8, -.048], [-5, -.16], [-2, -.52], [-1, .65], [0, .34], [1, .035], [5, -.08], [12, 0])
  const y = at(f, [-12, 0], [-10, .017], [-6, .125], [-4, .3], [-3, .55], [-2, .6], [-1, -.69], [0, -.51], [1, -.31], [3, -.16], [6, -.034], [12, 0])
  const turn = at(f, [-12, 0], [-6, -2], [-4, -6], [-2, -21], [0, -15], [2, -4], [9, 0])
  return moving(s, affine(s, turn, x, y), at(f, [-12, 0], [-6, .6], [-3, 3.7], [0, 4], [2, 2.2], [7, .55], [12, 0]), -1)
}
function vibrate(s: Sample): PairPaint {
  const [x, y, dx, dy] = vibrationMotion(s.p)
  if (!x && !y && !dx && !dy) return cut(s)
  return { ...cut(s, { filter: url(s) }, -.5), overlay: definitions(filter(s, <>
    {affine(s, 0, x, y)}{blurXY(Math.abs(dx) * s.width / 3.46, Math.abs(dy) * s.height / 3.46)}
  </>)) }
}
function shake(s: Sample): PairPaint {
  const f = s.f - .5
  const angle = at(f, [-12, 0], [-8, -7], [-5, 6], [-4, 17], [-2, 34], [0, 27], [1, 16], [2, -11], [4, -5], [6, 0], [8, 3], [12, 0])
  const x = at(f, [-12, 0], [-8, -.12], [-6, -.14], [-5, -.086], [-4, .08], [-2, .23], [0, .17], [2, .08], [6, 0], [8, -.05], [12, 0])
  const y = at(f, [-12, 0], [-7, -.043], [-4, .023], [-1, .118], [0, .036], [2, -.042], [6, 0], [8, .014], [12, 0])
  const b = s.unit * at(f, [-12, 0], [-8, 1.15], [-4, 1.48], [0, 3], [2, 1.95], [6, .35], [12, 0])
  // Keep both pictures on the compositor through the jolt, independent of
  // displacement image decoding. Overscan follows the rotated viewport.
  const turn = angle * Math.PI / 180
  const w = 1 + 2 * Math.abs(x), h = 1 + 2 * Math.abs(y)
  const c = Math.abs(Math.cos(turn)), z = Math.abs(Math.sin(turn))
  const scale = Math.max(w * c + h * z * s.height / s.width, h * c + w * z * s.width / s.height)
  const motion = (zoom: number) => ({ transform: `translate(${100 * x}%, ${100 * y}%) rotate(${angle}deg) scale(${zoom})`, filter: `blur(${b / zoom}px)` })
  const handoff = smooth(f, -1.65, 1.65)
  return { out: { ...motion(scale), opacity: 1 - handoff },
    inc: { ...motion(1 + .09 * smooth(f, 5, 0)), opacity: handoff, mixBlendMode: 'plus-lighter' } }
}
function elastic(s: Sample): PairPaint {
  const { f } = s
  const sx = f < 0 ? at(f, [-12, 1], [-9, .98], [-7, .99], [-5, 1.05], [-3, 1.2], [-2, 1.37], [-1, 1.59], [0, 1.91])
    : at(f, [0, .75], [1, .97], [2, 1], [4, 1.015], [8, 1])
  const sy = f < 0 ? at(f, [-9, 1], [-4, 1.035], [-3, 1.01], [-2, .92], [-1, .7], [0, .62])
    : at(f, [0, 1.29], [1, 1.07], [2, 1.03], [5, 1])
  if (Math.min(sx, sy) < .95) return moving(s, affine(s, 0, 0, 0, sx, sy), smooth(f, -3, 0) * 1.24)
  return cut(s, { transform: `scale(${sx},${sy})` })
}
function roundSplit(s: Sample): PairPaint {
  const { width, height } = s
  const [angle, offset] = roundSplitMotion(s.p)
  if (!angle) return cut(s)
  const radius = Math.min(width, height) * .378
  const blur = Math.abs(offset) * 4 * s.unit
  const circle = `<circle cx="${width / 2}" cy="${height / 2}" r="${radius}" fill="white"/>`
  return { ...cut(s, { filter: url(s) }, .5), overlay: definitions(filter(s, <>
    {affine(s, angle)}{blurXY(blur, blur)}
    <feColorMatrix type="saturate" values="1" result="center" />
    {affine(s, 0, offset)}
    {field(s, circle, 'disc')}
    <feComposite in="center" in2="disc" operator="in" result="rotor" />
    <feComposite in="rotor" in2="shifted" operator="over" />
  </>)) }
}

// A short radial integration rather than a uniform defocus. The center stays
// legible while the periphery streaks outward. The second look starts earlier
// and has a much wider exposure interval and handoff than the first.
function radial(long: boolean): Painter {
  return s => {
    const { width, height, unit } = s
    const f = s.f - (long ? .5 : 0)
    const d = Math.abs(f)
    const t = long ? clamp(1 - d / 12) ** 1.8 : clamp(1 - d / 9.6) ** 2.4
    const handoff = long ? [0, .5, .69, .805, .88, .933, .97, .99, 1] : [0, .5, .778, .902, .957, .983, .994, 1]
    const weight = at(d, ...handoff.slice(1).map((v, i) => [i, v] as [number, number]))
    const paint = mix(f < 0 ? 1 - weight : weight, { filter: url(s) })
    if (t < .003) return cut(s)
    const span = Math.max(width, height)
    if (long) {
      // A local vector ramp avoids a new external feImage decode on every
      // sample. Use neutral displacement on any not-yet-painted pixels.
      const axis = (y: boolean) => {
        const extent = (y ? height : width) / span / 2
        const color = (n: number) => y ? rgb(0, n) : rgb(n, 0)
        return <linearGradient id={`${s.uid}-${y ? 'y' : 'x'}`} x2={y ? 0 : 1} y2={y ? 1 : 0}>
          <stop stopColor={color(.5 + extent)}/><stop offset="1" stopColor={color(.5 - extent)}/>
        </linearGradient>
      }
      return { ...paint, overlay: definitions(<>
        {axis(false)}{axis(true)}
        <g id={`${s.uid}-ramp`} style={{ isolation: 'isolate' }}>
          <rect width={width} height={height} fill={`url(#${s.uid}-x)`}/>
          <rect width={width} height={height} fill={`url(#${s.uid}-y)`} style={{ mixBlendMode: 'screen' }}/>
        </g>
        {filter(s, <>
          <feGaussianBlur stdDeviation={unit * Math.sqrt(t) * .62} edgeMode="duplicate" result="sample"/>
          <feImage href={`#${s.uid}-ramp`} width={width} height={height} result="ramp"/>
          <feFlood floodColor="#808000" result="neutral"/>
          <feComposite in="ramp" in2="neutral" operator="over" result="field"/>
          {range(8).flatMap(i => [
            <feDisplacementMap key={`d${i}`} in="sample" in2="field" scale={span * t * .045 * (i + 1)} xChannelSelector="R" yChannelSelector="G" result={`tap${i}`}/>,
            <feComposite key={`b${i}`} in={`tap${i}`} in2={i ? `sum${i - 1}` : 'sample'} operator="arithmetic" k2={1 / (i + 2)} k3={(i + 1) / (i + 2)} result={`sum${i}`}/>
          ])}
        </>)}
      </>) }
    }
    const rampAxis = (v: boolean) => {
      const ratio = (v ? height : width) / span
      const color = (k: number) => v ? rgb(0, k) : rgb(k, 0)
      const id = v ? 'y' : 'x'
      return `<linearGradient id="${id}" x2="${v ? 0 : 1}" y2="${v ? 1 : 0}">${stop(0, color(.5 + .5 * ratio))}${stop(1, color(.5 - .5 * ratio))}</linearGradient>` + rect(`url(#${id})`, 'style="mix-blend-mode:screen"')
    }
    return { ...paint, overlay: definitions(filter(s, <>
      <feGaussianBlur stdDeviation={unit * Math.sqrt(t) * 1.35} edgeMode="duplicate" result="sample" />
      {field(s, rampAxis(false) + rampAxis(true))}
      {range(6).flatMap(i => [
        <feDisplacementMap key={`d${i}`} in="sample" in2="field" scale={span * t * (long ? .084 : .065) * (i + 1)} xChannelSelector="R" yChannelSelector="G" result="tap" />,
        <feComposite key={`b${i}`} in="tap" in2={i ? 'sum' : 'sample'} operator="arithmetic" k2={1 / (i + 2)} k3={(i + 1) / (i + 2)} result="sum" />
      ])}
    </>)) }
  }
}

// Unequal bands share an axis, but run at different rates. A reflected ramp
// folds the picture back at the moving seam instead of exposing black gaps.
const bands = [0, .096, .137, .288, .366, .546, .71, .8, .85, .922, 1]
const rates = [1, .594, 2.45, 1, 1.51, 2.1, 1.07, 1.75, .93, 1.95]
function strips(vertical: boolean): Painter {
  return s => {
    const { width, height } = s
    const p = vertical ? s.p : clamp(s.p - .5 / 24)
    if (!vertical) {
      // Clip each ribbon after shifting, including the transparent margins.
      const layer = (incoming: boolean) => filter(s, <>
        {rates.map((rate, i) => {
          const top = Math.round(height * bands[i])
          const dy = Math.round(height * bands[i + 1]) - top
          const seam = Math.round(width * (1 - p) ** rate)
          return <feOffset key={i} in="SourceGraphic" dx={incoming ? seam : seam - width}
            x={incoming ? seam : 0} y={top} width={incoming ? width - seam : seam} height={dy} result={`strip${i}`} />
        })}
        <feMerge>{rates.map((_, i) => <feMergeNode key={i} in={`strip${i}`}/>)}</feMerge>
      </>, incoming ? '-in' : '')
      return { out: { filter: url(s) }, inc: { filter: url(s, '-in') },
        overlay: definitions(<>{layer(false)}{layer(true)}</>) }
    }
    const axis = vertical ? height : width
    const across = vertical ? width : height
    const make = (incoming: boolean) => {
      const body = rates.map((rate, i) => {
        const travel = incoming ? -2 * (1 - p) ** rate : 2 * (1 - (1 - p) ** rate)
        const shift = (t: number) => {
          const offset = .5 + .5 * (mirror(t + travel) - t)
          return stop(t, vertical ? rgb(.5, offset) : rgb(offset, .5))
        }
        const edge = Math.ceil(travel) - travel
        const start = Math.round(across * bands[i])
        const size = Math.round(across * bands[i + 1]) - start
        const box = vertical ? `x="${start}" width="${size}" height="100%"` : `y="${start}" height="${size}" width="100%"`
        return `<linearGradient id="b${i}" x2="${+!vertical}" y2="${+vertical}">${shift(0)}${shift(edge)}${shift(1)}</linearGradient><rect ${box} fill="url(#b${i})"/>`
      }).join('')
      return filter(s, <>{field(s, body)}{displace(2 * axis)}</>, incoming ? '-in' : '')
    }
    return { out: { filter: url(s), opacity: 1 - p }, inc: { filter: url(s, '-in'), mixBlendMode: 'plus-lighter', opacity: p },
      overlay: definitions(<>{make(false)}{make(true)}</>) }
  }
}
function split(s: Sample): PairPaint {
  const { f, width, unit } = s
  const travel = (v: number) => at(v, [-12, 0], [-8, .082], [-5, .172], [-3, .267], [-2, .34], [-1, .45], [0, .65], [1, .72], [2, .766], [5, .86], [8, .928], [12, 1])
  const top = travel(f), bottom = travel(f - .55) + .013 * smooth(f, 2, 12)
  const slide = (incoming: boolean) => {
    const x = 2 * width
    const row = (v: number, second: boolean) => {
      const offset = (incoming ? v - 1 : v) * (second ? -1 : 1)
      return `<rect width="100%" y="${second ? '50%' : 0}" height="50%" fill="${rgb(.5 + offset / 2, .5)}"/>`
    }
    return filter(s, <>{field(s, row(top, false) + row(bottom, true))}{displace(x)}
      {blurXY(unit * 2.55 * smooth(Math.abs(f + 1), 4, 0), 0)}
    </>, incoming ? '-in' : '')
  }
  return { out: { filter: url(s) }, inc: { filter: url(s, '-in') }, overlay: definitions(<>{slide(false)}{slide(true)}</>) }
}
function tracking(s: Sample, snow: boolean): PairPaint {
  const { f, width, height, unit } = s
  const t = snow ? at(f, [-12, .14], [-8, .25], [-2, .55], [0, 1], [5, .67], [10, .35], [12, 0])
    : at(f, [-12, 0], [-8, .39], [-2, .8], [2, 1], [6, .2], [12, 0])
  const tick = Math.floor(s.p * 24)
  const seed = 14 + tick
  const strength = width * t * (snow ? .166 : .38)
  const fx = filter(s, <>
    <feTurbulence type="fractalNoise" baseFrequency={`${.001 / unit} ${(snow ? .59 : .91) / unit}`} numOctaves={2} seed={seed} />
    <feColorMatrix values="1 0 0 0 0  0 0 0 0 .5  0 0 0 0 0  0 0 0 0 1" result="field" />
    {displace(strength)}
    {!snow && blurXY(3.1 * unit * t, .17 * unit * t)}
  </>)
  const style = { filter: url(s), transform: `scaleX(${1 + t * (snow ? .037 : .09)})` }
  return { ...(snow ? cut(s, style) : mix(s.p, style)), overlay: svg(<>
    <defs>{fx}</defs>
    <g opacity={t * (snow ? .29 : .15)} stroke="#eee">
      {range(snow ? 86 : 145).map(i => {
        const n = seed * 153 + i
        const y = height * noise(n)
        return <path key={i} d={`M${width * noise(n + 33)} ${y}h${width * noise(n + 95) ** 2 * (snow ? .115 : .35)}`} strokeWidth={unit * (.17 + .38 * noise(n + 3))} />
      })}
    </g>
  </>, `0 0 ${width} ${height}`) }
}
function redShift(dx: number) {
  return <>
    <feColorMatrix values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
    <feOffset dx={dx} result="fringe" />
    <feColorMatrix in="SourceGraphic" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" />
    <feOffset dx={-dx} />
    <feBlend in2="fringe" mode="screen" />
  </>
}
function blackBlocks(s: Sample): PairPaint {
  const { uid, unit } = s
  const f = s.f - .5
  const d = Math.abs(f)
  const blocked = d < 1.45
  const chopped = f > -6.5 && f < 10.5
  const bright = f < -1.45 && f > -5.8 || f > 1.45 && f < 6.55
  const skew = Math.min(1, (12 - d) / 2)
  const y = f <= 0 ? 51 : at(f, [2, 96], [5, 96], [6, 79], [8, 52], [10, 15])
  const blocks = `M0 ${y}L22 ${y - 3}V${y}L108 ${y - 10}V${f < 0 ? y + 82 : 176}L22 ${f < 0 ? y + 96 : 188}V${f < 0 ? y + 78 : 153}L0 ${f < 0 ? y + 82 : 156}Z`
  return { ...cut(s, {
    clipPath: chopped ? `url(#${uid}-blocks)` : undefined,
    opacity: blocked ? .055 : 1, filter: `${url(s)} brightness(${bright ? 1.32 : 1}) contrast(${bright ? .65 : 1.15})`
  }), backdrop: black, overlay: svg(<>
    <defs>{filter(s, redShift(skew * unit * (bright ? .48 : 1.97)))}
      <clipPath id={`${uid}-blocks`} clipPathUnits="objectBoundingBox" transform="scale(.00925926 .00520833)">
        <path d={blocks}/>{f > 3 && <path d={`M0 ${y - 34}L108 ${y - 48}v30L0 ${y - 5}Z`} />}
      </clipPath>
    </defs>
    {range(blocked ? 30 : 9).map(i => <rect key={i} x={noise(i) * 95} y={blocked ? 83 + noise(i + 1) * 23 : 192 * noise(i + 8)}
      width={3 + 28 * noise(i + 4)} height={.25 + 3 * noise(i + 22)} fill={i % 2 ? '#e00000' : '#000'} opacity={skew * .46} />)}
  </>) }
}
function quickFlash(s: Sample): PairPaint {
  // Segmented flashes alternate between the middle band and the frame edges.
  const frame = Math.floor(s.p * 24 + 1e-6)
  const flashes: Record<number, [number, number, number][]> = {
    1: [[.31, .45, 2.7]], 2: [[.35, .66, 3.4]], 6: [[.36, .68, 4.9]], 7: [[.36, .67, 5.6]],
    11: [[.3, .45, 4.5]], 14: [[.31, .69, 6]], 15: [[0, .25, 3.5], [.8, 1, 4]],
    17: [[.34, .86, 4.5]], 18: [[0, .35, 4.5], [.67, 1, 4.6]], 19: [[0, .3, 4.3], [.94, 1, 4]],
    20: [[.96, 1, 3]], 21: [[0, .3, 3], [.94, 1, 4]], 23: [[0, .19, 1.9]]
  }
  const zones = flashes[frame]
  if (!zones) return cut(s, {}, 3)
  const strip = zones.map(([a, b]) => `<rect width="100%" y="${a * 100}%" height="${(b - a) * 100}%" fill="white"/>`).join('')
  const k = zones[0][2]
  return { ...cut(s, { filter: url(s) }, 3), overlay: definitions(filter(s, <>
    {redShift(1.2 * s.unit)}
    <feGaussianBlur stdDeviation={.94 * s.unit} />
    <feComponentTransfer result="burst">
      <feFuncR type="linear" slope={k}/><feFuncG type="linear" slope={k}/><feFuncB type="linear" slope={k}/>
    </feComponentTransfer>
    {field(s, strip)}<feGaussianBlur stdDeviation={`${s.unit * 2} ${s.unit * 5}`} />
    <feComposite in="burst" operator="in" />
    <feComposite in2="SourceGraphic" operator="over" />
  </>)) }
}
function fog(s: Sample): PairPaint {
  const { f, unit } = s
  const t = at(f, [-12, 0], [-7, .035], [0, .082], [2, .175], [4, .39], [5, .58], [6, .83], [8, .99], [10, 1])
  const cloud = .39 * Math.sin(Math.PI * t ** .52)
  return { out: { filter: url(s), opacity: 1 - t }, inc: { filter: url(s), opacity: t, mixBlendMode: 'plus-lighter' },
    overlay: definitions(filter(s, <>
      <feTurbulence type="fractalNoise" baseFrequency={`${.019 / unit} ${.023 / unit}`} seed={11} numOctaves={3} result="field" />
      {displace(unit * cloud * 32)}{blurXY(unit * cloud * 3.2, unit * cloud * 3.2)}
    </>)) }
}
function cloudBank(s: Sample): PairPaint {
  const f = s.f - .5
  if (f <= -5 || f >= 11) return cut(s)
  const opacity = at(f, [-5, 0], [-2, .4], [0, .69], [2, .79], [5, .86], [8, .9], [11, 1])
  const left = at(f, [-5, -50], [-2, 6], [0, 26], [2, 49], [5, 71], [8, 84], [11, 122])
  const front = `linear-gradient(99deg, #000 ${left - 9}%, #0008 ${left + 13}%, transparent ${left + 38}%)`
  const banks = [front, ...range(7).map(i => {
    const x = left + 19 * Math.sin(f * .62 + i * 3)
    return `radial-gradient(ellipse 29% 19% at ${x}% ${100 * noise(i)}%, #000b, transparent)`
  })].join(',')
  // A drifting translucent front darkens the top left first; the very last
  // trace of the outgoing clip persists in the lower right until the tail.
  return { out: { opacity: 1 - smooth(f, 8, 11) }, inc: {
    opacity, maskImage: banks, backgroundColor: 'black'
  } }
}
function whiteSmoke(s: Sample): PairPaint {
  const { f, uid } = s
  const opacity = at(f, [-12, 0], [-10, .66], [-8, .94], [-5, .998], [-1, 1], [0, .973], [2, .92], [5, .714], [8, .46], [10, .256], [12, 0])
  const y = at(f, [-12, 228], [-10, 147], [-8, 83], [-6, 26], [-4, -40])
  const density = .83 + .16 * opacity
  return { ...cut(s), overlay: svg(<>
    <defs>
      <linearGradient id={`${uid}-rise`} x1=".36" y1="0" x2=".64" y2="1">
        <stop stopColor="#fff" stopOpacity="0"/><stop offset=".22" stopColor="#fff" stopOpacity=".91"/><stop offset=".63" stopColor="#fff" />
      </linearGradient>
      <filter id={`${uid}-clouds`} colorInterpolationFilters="sRGB" x="-30%" y="-30%" width="160%" height="160%">
        <feTurbulence type="fractalNoise" baseFrequency=".026 .033" numOctaves={4} seed={9} result="clouds" />
        <feDisplacementMap in="SourceGraphic" in2="clouds" scale="53" xChannelSelector="R" yChannelSelector="G" result="bank" />
        <feColorMatrix in="clouds" values={`0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .85 0 0 0 ${density - .35}`} />
        <feComposite in="bank" operator="in" />
      </filter>
    </defs>
    <rect x="-45" y={y - 65} width="201" height="340" opacity={opacity} fill={`url(#${uid}-rise)`} filter={`url(#${uid}-clouds)`} />
  </>) }
}

function stage(s: Sample): PairPaint {
  const { width, height } = s
  const p = clamp((s.f + 11.5) / 24)
  if (!p) return cut(s)
  const size = 1 / (3 - 2 * p)
  const leaf = width * (1 - p) / 2
  const travel = width / 2 - leaf
  // Clip the translated halves independently. A single self-intersecting
  // polygon used to discard both wings of the stage in Chromium.
  const door = (right: boolean) => <feOffset in="SourceGraphic" dx={right ? travel : -travel}
    x={right ? width - leaf : 0} y="0" width={leaf} height={height} result={right ? 'right' : 'left'} />
  return { backdrop: black,
    out: { filter: url(s), transform: `translateY(${-5 * p ** 2}%) scaleY(${1 + .36 * p ** 2})`, zIndex: 1, backgroundColor: '#000' },
    inc: { transform: `scale(${size})`, WebkitBoxReflect: 'below 2px linear-gradient(transparent 40%, #0005)' },
    overlay: definitions(filter(s, <>
      {door(false)}{door(true)}
      <feMerge><feMergeNode in="left"/><feMergeNode in="right"/></feMerge>
    </>)) }
}
function memory(s: Sample): PairPaint {
  const { height, unit } = s
  const f = s.f - .5
  const edge = at(f, [-12, 0], [-8, .004], [-5, .039], [-3, .085], [-2, .13], [0, .316], [1, .47], [2, .642], [4, .866], [5, .945], [8, .995], [11, 1])
  const glow = at(f, [-12, 0], [-9, .22], [-5, .82], [-2, .96], [0, 1], [3, .94], [6, .38], [10, 0])
  const size = 1 + .32 * glow
  const outY = edge - .02 * glow
  const inY = edge - (size + 1) * .5
  const streak = unit * at(f, [-8, 0], [-3, 1.5], [0, 4], [2, 12], [5, 5.6], [9, 1.3], [12, 0])
  const picture = (dy: number) => ({ transform: `translateY(${dy * 100}%) scale(${size})`, filter: `${url(s)} brightness(${1 + 1.22 * glow})` })
  return { out: picture(outY), inc: picture(inY), backdrop: black,
    overlay: <>{definitions(filter(s, blurXY(unit * glow * .7, streak)))}
      {plane({ opacity: glow, background: `radial-gradient(ellipse at 50% 50%, transparent 17%, #fff4 62%, #ffffffb0), linear-gradient(0deg,transparent 0%,transparent ${100 - edge * 100 - 8}%, #fff9 ${100 - edge * 100}%, transparent ${100 - edge * 100 + 5}%)`, filter: `blur(${height * .018}px)` })}
    </> }
}

// Illustrated transitions use a 108 by 192 design grid. No artwork below
// depends on the contents of the clips, a clock, or an external asset.
function blueLines(s: Sample): PairPaint {
  const { uid } = s
  const f = s.f - .5
  if (f <= -8 || f >= 11) return cut(s)
  const leading = at(f, [-8, -162], [-6, -64], [-5, 27], [-2, 93], [-1, 164], [2, 260])
  const trailing = at(f, [2, -170], [4, -125], [6, -76], [8, 36], [10, 100], [11, 175])
  return { ...cut(s), overlay: svg(<>
    <defs>
      <linearGradient id={`${uid}-ice`} gradientUnits="userSpaceOnUse" x1="-96" y1="-40" x2="75" y2="28"><stop stopColor="#7ea6ff"/><stop offset=".55" stopColor="#7bd6ff"/><stop offset="1" stopColor="#78fcff"/></linearGradient>
      <linearGradient id={`${uid}-sky`} gradientUnits="userSpaceOnUse" x1="90" y1="-35" x2="-55" y2="28"><stop stopColor="#73e6ff"/><stop offset=".63" stopColor="#7ba9ff"/><stop offset="1" stopColor="#829bfb"/></linearGradient>
    </defs>
    <g transform="translate(54 96) rotate(137)" strokeLinecap="round">
      {[[-107, 62, -88], [-65, 50, -36], [82, 68, -56], [26, 54, -29], [-12, 64, 7], [53, 18, -26], [-49, 9, 63]].map(([y, w, delta], i) => {
        const a = trailing + [6, -12, 1, 20, -22, 19, 4][i]
        const b = Math.max(a, leading + delta)
        if (b <= a) return null
        return <g key={i}>
          <path d={`M${a} ${y + 2}H${b}`} stroke="#3b53cf" strokeOpacity=".48" strokeWidth={w + 6} style={{ filter: 'blur(4px)' }}/>
          <path d={`M${a} ${y}L${b} ${y + 1}`} stroke={`url(#${uid}-${i % 2 ? 'ice' : 'sky'})`} strokeWidth={w}/>
        </g>
      })}
    </g>
  </>) }
}
function waterfall(s: Sample): PairPaint {
  const { f, uid } = s
  const enter = at(f, [-11, -55], [-9, -13], [-8, 25], [-7, 55], [-6, 99], [-5, 189], [-3, 255])
  const leave = at(f, [-3, -105], [-2, -39], [-1, 8], [0, 54], [2, 75], [5, 99], [7, 127], [8, 159], [11, 212])
  const path = (a: number, b: number) => `M-20 ${a + 72}C19 ${a + 49} 7 ${a - 7} 74 ${a}Q110 ${a + 4} 128 ${a - 8}V${b - 9}C70 ${b - 14} 61 ${b + 59} -20 ${b + 51}Z`
  return { ...cut(s, {}, -1.5), overlay: svg(<>
    <defs>
      <linearGradient id={`${uid}-water`} x1="0" y1="0" x2=".9" y2=".25"><stop stopColor="#70b8ff"/><stop offset=".6" stopColor="#8acaff"/><stop offset="1" stopColor="#6bb6ff"/></linearGradient>
      <linearGradient id={`${uid}-foam`}><stop stopColor="#9ed8fe"/><stop offset="1" stopColor="#a6e3fa"/></linearGradient>
    </defs>
    <path d={path(leave, enter)} fill={`url(#${uid}-water)`}/>
    <path d={path(leave + 26 + 5 * Math.sin(f * .8), enter - 31)} fill={`url(#${uid}-foam)`}/>
  </>) }
}
function arrows(s: Sample): PairPaint {
  const { f, uid } = s
  const x = at(f, [-9, -40], [-8, 4], [-6, 78], [-5, 90], [-3, 160], [0, 212], [2, 242], [5, 301], [8, 371])
  const contour = (a: number) => `M${a - 41} -15L${a - 4} 76Q${a + 4} 96 ${a - 4} 116L${a - 41} 207H${x - 267}L${x - 230} 116Q${x - 222} 96 ${x - 230} 76L${x - 267} -15Z`
  return { ...cut(s), overlay: svg(<>
    <defs>
      {['#ff945e', '#ffae72', '#ffdc82', '#ffb578'].map((c, i) => <linearGradient id={`${uid}-chevron${i}`} key={i}>
        <stop stopColor="#ffea9d"/><stop offset=".61" stopColor={c}/><stop offset="1" stopColor={i === 2 ? '#ffe99b' : '#ffbb85'}/>
      </linearGradient>)}
    </defs>
    {[0, 51, 70, 144].map((offset, i) => <path key={i} d={contour(x - offset)} fill={`url(#${uid}-chevron${i})`} style={{ filter: 'drop-shadow(5px 0px 7px #a34b2e70)' }}/>)}
  </>) }
}
function foldingFan(s: Sample): PairPaint {
  const { f } = s
  const half = f < -.75 ? at(f, [-12, 0], [-11, 8], [-10, 47], [-8, 112], [-5, 162], [-2, 176], [-.75, 180])
    : at(f, [-.75, 180], [0, 146], [1, 90], [2, 58], [5, 17], [8, 2], [9, 0])
  const side = f < -.75 ? 1 : -1
  const point = (angle: number, r: number) => `${54 + r * Math.sin(angle)} ${96 + r * Math.cos(angle) * side}`
  const colors = ['#a4ace9', '#8d9cdd', '#a3a8e7', '#999fde', '#a7afe9', '#8d99dd', '#a0a7eb']
  return { ...cut(s, {}, -.75), overlay: svg(<>
    {range(14).map(i => {
      const a = (i / 7 - 1) * half * Math.PI / 180
      const b = ((i + 1) / 7 - 1) * half * Math.PI / 180
      return <path key={i} d={`M54 96L${point(a, 135)}L${point(b, 135)}Z`} fill={colors[i % 7]} stroke={colors[i % 7]} strokeWidth=".37"/>
    })}
    {[-1, 1].map(sideX => <path key={sideX} d={`M54 96L${point(sideX * half * .006, 90)}Q54 ${96 + side * 98} 54 96`} fill="#c7c9ff" opacity=".17"/>)}
  </>) }
}
function whiteWhirl(s: Sample): PairPaint {
  const { f } = s
  const open = f < 0
  const scale = open ? at(f, [-12, 0], [-11, .39], [-9, .56], [-7, 1.48], [-5, 2.2], [-2, 3.8], [0, 5])
    : at(f, [0, 4.2], [2, 2.95], [4, 1.5], [5, .84], [6, .55], [8, .336], [10, .13], [11, 0])
  const angle = open ? (f + 8) * 29 : 17 + (f - 5) * 34
  const x = open ? at(f, [-12, -15], [-8, 18], [-5, 54]) : 54
  const y = open ? at(f, [-12, -3], [-8, 31], [-5, 96]) : 96
  const hole = open ? clamp((-f - 1) / 7) : clamp((f - 1) / 4)
  return { ...cut(s), overlay: svg(<g fill="#fff" transform={`translate(${x} ${y}) rotate(${angle}) scale(${scale})`}>
    <path d="M-57 -6C-64 49 16 82 46 20C76 -42 12 -70 -5 -31C-19 3 15 -9 5 9C-8 32 -49 21 -57 -6Z" />
    <circle r={43 * (1 - hole)} />
    {open && f > -8.5 && <path opacity={smooth(f, -8.5, -6.1)} fillRule="evenodd" d="M-160 -160H160V160H-160Z M-68 0C-68 -83 91 -80 81 10C74 93 -71 86 -68 0Z"/>}
    {range(5).map(i => <ellipse key={i} transform={`rotate(${i * 73})`} cy={-70 - 3 * i} rx={6 + i} ry={1.2 + .27 * i} />)}
  </g>) }
}

function fire(s: Sample): PairPaint {
  const { uid } = s
  const f = s.f - .5
  if (f >= 5) return cut(s)
  const reach = at(f, [-12, 6], [-11, 76], [-10, 118], [-8, 146], [-5, 173], [-3, 132], [0, 150], [4, 165])
  const gap = at(f, [-1, 0], [0, 43], [1, 58], [2, 81], [3, 106], [5, 180])
  const rays = (r: number, spread: number) => range(40).map(i => {
    const a = TAU * i / 40 + .036 * f
    const radius = r * (1 + spread * (noise(i) - .29) * (i % 2 ? -.72 : 1) + .092 * Math.sin(2 * f + i))
    return `${i ? 'L' : 'M'}${54 + radius * Math.cos(a)} ${96 + radius * Math.sin(a)}`
  }).join('') + 'Z'
  const flare = rays(reach, .87) + (gap ? rays(gap, .57) : '')
  return { ...cut(s), overlay: svg(<>
    <defs><filter id={`${uid}-burn`} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <path d={flare} fillRule="evenodd" fill="#ff5600" stroke="#ff3200" strokeWidth="17" filter={`url(#${uid}-burn)`}/>
    <path d={flare} fillRule="evenodd" fill="#fffa96" stroke="#ff8b00" strokeWidth="11" strokeLinejoin="round"/>
    <path d={flare} fillRule="evenodd" fill="#fffba0" stroke="#ffec00" strokeWidth="5" strokeLinejoin="round" style={{ filter: 'blur(1.6px)' }}/>
    {range(23).map(i => {
      const a = i * 137 + f * 4
      const r = gap ? gap * (.48 + noise(i) * .69) : (14 + 82 * noise(i))
      const k = (.3 + noise(i + 37)) * (gap ? smooth(f, 5, 0) : .53)
      return <path key={i} transform={`translate(54 96) rotate(${a}) translate(${r} 0) scale(${k})`} d="M-7 0L4 -2L10 0L3 2Z" fill="#ffff91" stroke={gap ? '#ff6200' : '#fff66e'} strokeWidth={gap ? 1.6 : .65}/>
    })}
  </>) }
}

function bubbles(s: Sample): PairPaint {
  const f = s.f - .5
  if (f < -7 || f >= 9) return cut(s)
  const colors = ['#050505', '#fff', '#bfff00']
  const rows: [string, number, number, number, number, number][] = [
    ['在吗？', 1, 5, 97, 23, 0], ['厉害害啊！', -1, 9, 132, 25, 2],
    ['Miss You ♥', 1, 36, 137, 36, 1], ['•••', -1, 56, 65, 28, 1],
    ['在吗？宝宝', 1, 135, 151, 27, 0], ['haha!', -1, 175, 111, 38, 1],
    ['爱了爱了', 1, 174, 110, 32, 2], ['好喜欢!', -1, 93, 176, 63, 2]
  ]
  return { ...cut(s), overlay: svg(<g fontFamily="Arial, PingFang SC, sans-serif" fontWeight="900" fontStyle="italic" textAnchor="middle">
    {rows.map(([text, sign, y, w, h, color], i) => {
      const t = f + [1.2, -.82, -.94, .36, 1, .9, .65, .06][i]
      const x = 54 + sign * at(t, [-7, 205], [-5, 113], [-2, 59], [0, 0], [2, -59], [5, -110], [8, -206])
      const zoom = .57 + .49 * smooth(Math.abs(t), 6, 1)
      return <g key={i} transform={`translate(${x} ${y}) scale(${zoom})`}>
        <path d={`M${-.24 * sign * w} ${h / 2 - 3}l${sign * -5} 13l${sign * 20} -12`} fill={colors[color]} stroke="#000" strokeWidth="2.5" />
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} stroke="black" strokeWidth="2.7" fill={colors[color]}/>
        <text y={h * .205} textLength={w * .81} lengthAdjust="spacingAndGlyphs" fontSize={h * .64} fill={color ? '#020202' : 'white'}>{text}</text>
      </g>
    })}
  </g>) }
}

function clapper(s: Sample): PairPaint {
  const { f } = s
  if (f <= -12 || f >= 1.4) return cut(s)
  const x = at(f, [-12, -50], [-11, -13], [-10, 32], [-9, 50], [-5, 47], [-2, 54], [0, 45], [1, 350])
  const y = at(f, [-12, 116], [-9, 100], [-5, 93], [-2, 96], [0, 104])
  const scale = at(f, [-12, .65], [-9, 1], [-2, 1], [-1, 1.29], [0, 6.2], [1, 9])
  const turn = at(f, [-11, 9], [-9, -15], [-5, -23], [-2, 1], [0, 12])
  const tilt = at(f, [-11, 0], [-8, -13], [-6, -26], [-4, -24], [-2, 0])
  const stripe = (side: number) => <>
    <rect width="80" height="10" rx="1.6" fill="#131316" stroke="#070708"/>
    {[11, 30, 49, 68].map(k => <path key={k} fill="#fafafa" d={`M${k} 0h9l${5 * side} 10h-9Z`}/>)}
  </>
  return { ...cut(s, {}, 1), overlay: svg(<g transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale}) translate(-40 -23)`} opacity={smooth(f, 1.38, .8)} style={{ filter: 'drop-shadow(1px 3px 1.5px #0009)' }}>
    <rect x="-1" y="0" width="82" height="56" rx="2" fill="#212124" stroke="#080808" strokeWidth="2"/>
    <g transform={`translate(0 -3) rotate(${tilt} 4 3) translate(0 -9)`}>{stripe(-1)}</g>
    <g transform="translate(0 0)">{stripe(1)}</g>
    <circle cx="4" cy="4" r="7" fill="#ffdb1a" stroke="black" strokeWidth="1.7"/>
    <path d="M0 4Q4 10 8 4M1 1v2m5 -2v2" fill="none" stroke="#191919" strokeWidth="1.5"/>
    <path d="M7 22h66M7 31h66M7 41h66M7 49h66M32 32v16M51 32v16" stroke="#ccc" strokeWidth=".5"/>
    <g fontSize="4.1" fontFamily="Arial, sans-serif" fontWeight="bold" fill="#eee">
      <text x="7" y="19">PRODUCTION</text><text x="7" y="28">DIRECTOR</text><text x="7" y="38">DATE</text><text x="37" y="38">TAKE</text><text x="54" y="38">SCENE</text>
    </g>
  </g>) }
}

function duckRush(s: Sample): PairPaint {
  const { uid } = s
  const f = s.f - .5
  if (f < -10.5 || f > 4) return cut(s)
  const wave = at(f, [-5, 150], [-4, 111], [-3, 69], [-2, 46], [-1, -12], [0, -167], [1, -209], [3, -264])
  const tail = wave + 175
  return { ...cut(s), overlay: svg(<>
    <defs><g id={`${uid}-duck`} stroke="#252529" strokeWidth="1" strokeLinejoin="round">
      <path d="M1 9L9 3L11 10Z" fill="#ffcf13"/>
      <path d="M8 4Q13 -3 19 5C32 22 49 20 61 13Q63 35 44 39C28 41 26 24 18 15Q14 11 8 9Z" fill="#fff"/>
      <path d="M33 22Q40 25 55 23Q48 37 36 30" fill="white"/><path d="M47 33l7 -3l-1 5l-6 1" fill="#ffd62a"/>
      <circle cx="14" cy="5" r="1.3"/>
    </g></defs>
    {f < -5 && <g transform={`translate(${at(f, [-10.5, 131], [-8, 22], [-5, -151])} 79)`}>
      <use href={`#${uid}-duck`}/>
      <text x="-37" y="26" fontSize="17" fontWeight="900" fontStyle="italic" stroke="black" strokeWidth="2" paintOrder="stroke" fill="white">冲鸭!!</text>
    </g>}
    {f >= -5 && <>
      <rect x={wave} width="175" height="192" fill="white"/>
      {range(18).map(i => <ellipse key={i} cx={tail + noise(i) * 23} cy={192 * noise(i + 8)} rx={26 * smooth(f, 3, -1)} ry={21 * smooth(f, 3, -1)} fill="white"/>)}
      {range(13).map(i => <use key={i} href={`#${uid}-duck`} transform={`translate(${wave - 75 + 78 * noise(i + 21)} ${-16 + i * 15}) scale(${.53 + .46 * noise(i + 33)})`}/>)}
      {f >= -.5 && range(44).map(i => <ellipse key={i} transform={`translate(${108 * noise(i + 5) - f * 7} ${192 * noise(i + 72)}) rotate(${i * 73})`} rx={(1 + 10 * noise(i)) * smooth(f, 4, 0)} ry={(1 + 6 * noise(i)) * smooth(f, 4, 0)} fill="white"/>)}
    </>}
  </>) }
}

export const PAIRS_B: Record<string, PairRecipe> = {
  '云朵': recipe('Cloud Drift', ['云层', '柔和', 'dissolve'], cloudBank),
  '拉远': recipe('Zoom Out', ['缩放', '拉镜', 'zoom'], zoomOut),
  '圆形扫描': recipe('Radial Scan', ['扇形', '逆时针', 'wipe'], scan),
  '震动': recipe('Vibration', ['震动', '动感模糊', 'shake'], vibrate),
  '蓝色线条': recipe('Blue Ribbons', ['蓝色', '斜线', 'ribbons'], blueLines),
  '向左擦除': recipe('Wipe Left', ['左移', '擦除', 'wipe'], wipe('left')),
  '爱心上升': recipe('Rising Hearts', ['爱心', '上升', 'mask'], hearts),
  '前后对比_II': recipe('Before and After II', ['对比', '白线', 'wipe'], compare),
  '叠加': recipe('Additive Blend', ['加亮', '叠化', 'additive'], additive),
  '横线': recipe('Horizontal Interference', ['横线', '干扰', 'glitch'], s => tracking(s, false)),
  '逆时针旋转': recipe('Counterclockwise Spin', ['逆时针', '旋转', 'spin'], counterclockwise),
  '竖向拉幕': recipe('Vertical Curtain', ['上下', '拉幕', 'split'], curtain),
  '冲鸭': recipe('Duck Rush', ['鸭子', '卡通', 'splash'], duckRush),
  '向下流动': recipe('Flow Down', ['水波', '下落', 'wave'], waterfall),
  '岁月的痕迹': recipe('Traces of Time', ['回忆', '径向模糊', 'zoom'], radial(false)),
  '黑色块': recipe('Black Blocks', ['色差', '黑块', 'glitch'], blackBlocks),
  '气泡转场': recipe('Chat Bubbles', ['气泡', '聊天', 'speech'], bubbles),
  '下移': recipe('Push Down', ['下移', '推移', 'push'], pushDown),
  '放射': recipe('Radial Burst', ['放射', '径向模糊', 'zoom'], radial(true)),
  '竖向模糊': recipe('Vertical Motion Blur', ['竖向', '拖影', 'blur'], verticalBlur),
  '箭头向右': recipe('Right Chevrons', ['箭头', '向右', 'wipe'], arrows),
  '圆形分割_II': recipe('Circular Split II', ['圆形', '旋转', 'split'], roundSplit),
  '白色烟雾': recipe('White Smoke', ['白烟', '烟雾', 'mist'], whiteSmoke),
  '向右上': recipe('Whip Up Right', ['右上', '镜像', 'whip'], diagonal(1)),
  '拉伸': recipe('Elastic Stretch', ['拉伸', '弹性', 'stretch'], elastic),
  '雪花故障': recipe('Static Glitch', ['雪花', '干扰', 'glitch'], s => tracking(s, true)),
  '向下擦除': recipe('Wipe Down', ['向下', '擦除', 'wipe'], wipe('bottom')),
  '开幕': recipe('Opening Stage', ['开幕', '折门', 'curtain'], stage),
  '中心旋转': recipe('Center Fan', ['旋转', '扇面', 'fan'], foldingFan),
  '泛白': recipe('Overexposure', ['过曝', '泛白', 'flash'], overexpose),
  '横向分割': recipe('Horizontal Slices', ['横向', '分条', 'split'], strips(false)),
  '动漫火焰': recipe('Anime Flames', ['动漫', '火焰', 'burst'], fire),
  '频闪': recipe('Strobe Cut', ['频闪', '硬切', 'strobe'], strobe),
  '翻篇': recipe('Page Turn', ['翻页', '缩小', 'flip'], pageTurn),
  '向左上': recipe('Whip Up Left', ['左上', '镜像', 'whip'], diagonal(-1)),
  '动漫漩涡': recipe('Cartoon Whirlpool', ['动漫', '白色', 'swirl'], whiteWhirl),
  '抖动': recipe('Camera Jolt', ['晃动', '旋转', 'shake'], shake),
  '渐变擦除': recipe('Luminance Wipe', ['亮度', '渐变', 'luma'], lumaKey),
  '拍摄器': recipe('Viewfinder', ['相机', '取景器', 'shutter'], viewfinder),
  '左下角_II': recipe('Lower Left II', ['左下', '斜移', 'whip'], lowerLeft),
  '打板转场_I': recipe('Clapperboard I', ['场记板', '打板', 'cinema'], clapper),
  '雾化': recipe('Mist Dissolve', ['雾化', '柔焦', 'mist'], fog),
  '向左拉伸': recipe('Stretch Left', ['横向', '拉伸', 'stretch'], stretchLeft),
  '眨眼': recipe('Blink', ['闭眼', '眨眼', 'mask'], blink),
  '竖向分割': recipe('Vertical Slices', ['竖向', '分条', 'split'], strips(true)),
  '回忆下滑': recipe('Memory Slide', ['回忆', '下滑', 'glow'], memory),
  '分割': recipe('Opposing Halves', ['上下分割', '左右滑动', 'split'], split),
  '白光快闪': recipe('White Light Pulses', ['白光', '色散', 'flash'], quickFlash),
  '向右擦除': recipe('Wipe Right', ['向右', '擦除', 'wipe'], wipe('right')),
  '风车': recipe('Pinwheel', ['风车', '扇叶', 'spin'], windmill)
}
