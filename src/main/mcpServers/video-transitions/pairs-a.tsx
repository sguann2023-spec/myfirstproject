import React, { type CSSProperties, type ReactNode } from 'react'

import type { PairPaint, PairRecipe, PairSample } from './recipe'

type Point = readonly [number, number]
type Sample = PairSample & { f: number }
type Painter = (s: Sample) => PairPaint
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const ramp = (a: number, b: number, x: number) => clamp((x - a) / (b - a))
const smooth = (x: number) => x * x * (3 - 2 * x)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const fract = (x: number) => x - Math.floor(x)
const noise = (i: number) => fract(Math.sin(i * 73.37 + 3.11) * 19341.713)
const list = (n: number) => Array.from({ length: n }, (_, i) => i)
const pct = (x: number) => `${100 * x}%`
const translate = (x: number, y: number) => `translate(${pct(x)},${pct(y)})`
const hidden = { opacity: 0 }
const black = { backgroundColor: '#000' }
const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }
const paint = (background: string, opacity = 1) => <div style={{ ...fill, background, opacity }} />
const art = (children: ReactNode, viewBox = '0 0 100 180') =>
  <svg aria-hidden style={{ ...fill, zIndex: 2 }} viewBox={viewBox} preserveAspectRatio="none">{children}</svg>
const defs = (children: ReactNode) =>
  <svg aria-hidden width="0" height="0" style={{ position: 'absolute' }}><defs>{children}</defs></svg>

// Frame landmarks refer to the 24-frame reference window, not the output fps.
function at(f: number, points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const [b, y] = points[i]
    const [a, x] = points[i - 1]
    if (f <= b) return mix(x, y, ramp(a, b, f))
  }
  return points[points.length - 1][1]
}
function cut(incoming: boolean, style: CSSProperties = {}, overlay?: ReactNode): PairPaint {
  return { out: incoming ? hidden : style, inc: incoming ? style : hidden, overlay }
}
function blend(t: number, style: CSSProperties = {}): PairPaint {
  return { out: { ...style, opacity: 1 - t }, inc: { ...style, opacity: t, mixBlendMode: 'plus-lighter' } }
}
function recipe(english: string, tags: string[], draw: Painter): PairRecipe {
  return { english, tags, paint: s => s.p <= 0 || s.p >= 1 ? cut(s.p >= 1) : draw({ ...s, f: 24 * s.p - 12 }) }
}

// Punch the same outline out of the other shot. Contain-fitted pictures can
// have transparent margins; clipping just the top layer would show both shots.
function reveal(points: Point[]): PairPaint {
  const hole = [...points, points[0]].map(([x, y]) => `${pct(x)} ${pct(y)}`).join(',')
  return {
    out: { clipPath: `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${hole})` },
    inc: { clipPath: `polygon(${hole})` }
  }
}
function matte(maskImage: string): PairPaint {
  return { out: { maskImage: `linear-gradient(#000,#000),${maskImage}`, maskComposite: 'exclude' }, inc: { maskImage } }
}
const oval = (t: number): Point => [Math.cos(t * Math.PI * 2), Math.sin(t * Math.PI * 2)]
function circle({ p, width, height }: Sample) {
  const r = p * Math.hypot(width, height) / 2
  return reveal(list(112).map(i => {
    const [x, y] = oval(i / 112)
    return [.5 + x * r / width, .5 + y * r / height]
  }))
}

// Both shape mattes in the reel have rounded lobes, with the tips of the
// star below its centre line. Coordinates are fractions of the canvas.
function roundShape(heart: boolean): Painter {
  const half: Point[] = heart
    ? [[0, -.36], [.09, -.52], [.23, -.57], [.36, -.51], [.46, -.39], [.5, -.2], [.48, .01], [.39, .22], [.22, .44], [0, .65]]
    : [[0, -.56], [.074, -.545], [.14, -.43], [.182, -.255], [.215, -.23], [.42, -.23], [.49, -.18], [.5, -.097], [.46, -.015], [.265, .14], [.26, .185], [.328, .386], [.32, .485], [.275, .528], [.205, .535], [.04, .402], [0, .38]]
  const outline = [...half, ...half.slice(1, -1).reverse().map(([x, y]): Point => [-x, y])]
  const path = outline.flatMap(([x, y], i) => {
    const [ax, ay] = outline[(i + outline.length - 1) % outline.length]
    const [bx, by] = outline[(i + 1) % outline.length]
    if (heart && (i === 0 || i === half.length - 1)) return [[x, y] as Point]
    return list(5).map(j => {
      const t = j / 5
      return [x + ((ax - x) * (1 - t) ** 2 + (bx - x) * t ** 2) / 2,
        y + ((ay - y) * (1 - t) ** 2 + (by - y) * t ** 2) / 2] as Point
    })
  })
  return ({ p }) => {
    const size = p * (heart ? 2.13 : 2.42)
    return reveal(path.map(([x, y]) => [.5 + x * size, .5 + y * size * (heart ? .84 : .9)]))
  }
}
function blinds({ f }: Sample) {
  const open = at(f, [[-7, 0], [-5, .14], [-2, .29], [0, .44], [5, .73], [10, .98], [12, 1]])
  return matte(`repeating-linear-gradient(to bottom, transparent 0 ${pct((1 - open) / 8)}, #000 ${pct((1 - open) / 8)} 12.5%)`)
}
function panes({ p }: Sample) {
  const stops = list(10).map(i => {
    const edge = (i + 1 - smooth(clamp((15 * p - 1 - i) / 4))) / 10
    return `transparent ${i * 10}% ${pct(edge)}, #000 ${pct(edge)} ${(i + 1) * 10}%`
  })
  return matte(`linear-gradient(to right, ${stops.join(',')})`)
}
function brush({ f }: Sample) {
  // Alternating bristle passes; the trailing strokes close small gaps first.
  const passes = [
    [-11, -5, -15, 13, 125, 37, 33], [-9, -1, 120, 99, -15, 59, 32],
    [-7, -2, 115, 162, -20, 131, 33], [-4, 2, -25, 32, 125, 84, 30],
    [-4, 3, 120, 125, -20, 85, 37], [-2, 5, 115, 143, -20, 107, 35],
    [0, 6, 120, 192, -20, 150, 42], [2, 7, 120, 6, -20, -11, 46]
  ]
  const strokes = passes.map(([a, b, x, y, x2, y2, radius], i) => {
    const t = ramp(a, b, f)
    if (!t) return ''
    return list(12).map(j => {
      const k = i * 17 + j
      const v = j ? mix(-.55, .55, noise(k)) * radius : 0
      const u = clamp(t + (noise(k + 77) - .5) * .095)
      return `<path d="M${x} ${y + v}L${mix(x, x2, u)} ${mix(y, y2, u) + v}" stroke-width="${j ? 1 + noise(k + 33) * 3 : radius * .85}"/>`
    }).join('')
  }).join('')
  if (f >= 6) return cut(true)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 180" preserveAspectRatio="none" stroke="black" stroke-linecap="round">${strokes}</svg>`
  return matte(`url("data:image/svg+xml,${encodeURIComponent(svg)}")`)
}

// Perspective mapping of a rectangle to a trapezoid with two vertical edges.
// Scaling after rotateY would leave the two faces at different seam heights.
function face(width: number, height: number, x0: number, x1: number, h0: number, h1: number, reflection: number): CSSProperties {
  const k = h0 / h1
  const a = x1 * k - x0
  const b = (k - 1) * height / (2 * width)
  return {
    ...black, transformOrigin: '0 0',
    transform: `matrix3d(${a},${b},0,${(k - 1) / width},0,${h0},0,0,0,0,1,0,${x0 * width},${(1 - h0) * height / 2},0,1)`,
    WebkitBoxReflect: `below 1px linear-gradient(transparent 32%,rgba(0,0,0,${reflection}))`
  }
}
function cube({ p, width, height }: Sample): PairPaint {
  const q = Math.min(p, 1 - p)
  const inset = .275 * q - .1 * q ** 2
  const seam = .5 + (p - .5) * (.8 + .8 * (p - .5) ** 2)
  const mid = 1 - 2 * inset
  return {
    backdrop: paint('#000'),
    inc: face(width, height, inset, seam, mid / (1 + .51 * (1 - p)), mid, .25),
    out: face(width, height, seam, 1 - inset, mid, mid / (1 + .51 * p), .25)
  }
}
function reflection({ f, width, height }: Sample): PairPaint {
  function panel(t: number, right: boolean) {
    const w = at(t, [[-12, 0], [-11, .085], [-8, .275], [-5, .356], [-2, .408], [0, .45], [5, .594], [8, .725], [11, .917], [12, 1]])
    const h = at(t, [[-12, .33], [-8, .39], [-4, .45], [0, .51], [5, .627], [8, .74], [11, .917], [12, 1]])
    const far = h * (1 - (1 - w) * .13)
    const near = h * (1 + (1 - w) * .13)
    return right ? face(width, height, 1 - w, 1, far, near, .2) : face(width, height, 0, w, near, far, .2)
  }
  return { backdrop: paint('#000'), out: { ...panel(-f, false), zIndex: f < 0 ? 1 : 0 }, inc: panel(f, true) }
}
function push(dx: number, dy: number): Painter {
  return ({ f }) => {
    // A fifth-power push: at +/-5 frames only 3.4% of the other shot is on screen.
    const approach = .5 * (1 - Math.abs(f) / 12) ** 5
    const t = f <= 0 ? approach : 1 - approach
    return { out: { transform: translate(t * dx, t * dy) }, inc: { transform: translate((t - 1) * dx, (t - 1) * dy) } }
  }
}
function slide({ f }: Sample) {
  const left = at(f, [[-12, 1], [-11, .89], [-10, .71], [-8, .442], [-6, .258], [-4, .142], [-2, .072], [0, .033], [2, .011], [5, 0]])
  return {
    out: { transform: translate(Math.min(0, left - 1 - .1 * ramp(-12, -11, f)), 0) },
    inc: { transform: translate(left, 0) }, backdrop: paint('#000')
  }
}
function bounce({ f }: Sample): PairPaint {
  const y = at(f, [[-12, 0], [-11, .136], [-10, .389], [-9, .692], [-8, 1], [-7, .741], [-6, .56], [-5, .48], [-4, .5], [-3, .59], [-2, .723], [-1, .869], [0, 1], [1, .905], [2, .853], [3, .844], [5, .905], [7, .98], [8, 1], [9, .992], [12, 1]])
  return { out: { ...black, zIndex: 1, transform: translate(0, y) } }
}
function flip({ f }: Sample) {
  const width = at(Math.abs(f), [[0, 0], [1, .192], [2, .356], [3, .491], [4, .612], [5, .706], [6, .786], [8, .9], [10, .967], [12, 1]])
  return { ...cut(f >= 0, { transform: `scaleX(${width})` }), backdrop: paint('#000') }
}
function flash(color: string): Painter {
  return ({ f }) => cut(f >= 0, {}, paint(color, 1 - Math.abs(f) / 12))
}
function focus({ f, width, height }: Sample) {
  const sigma = at(f, [[-10, 0], [-8, .5], [-5, 1.25], [0, 2.75], [2, 3.25], [4, 3.25], [6, 3], [8, 2.5], [10, 1.25], [12, 0]])
  return blend(smooth(ramp(0, 9.5, f)), { filter: `blur(${sigma * Math.min(width, height) / 216}px)` })
}
function projector(s: Sample): PairPaint {
  const f = s.f - .5
  const edge = f < 0 ? at(f, [[-8, 116], [-6, 78], [-5, 52], [-4, 22], [-3, -8]]) : at(f, [[3, -10], [4, 12], [5, 34], [6, 59], [7, 79], [8, 103], [9, 110]])
  const degrees = f < 0 ? 55 : 313
  return { ...cut(f >= 0, {
    maskImage: `linear-gradient(${degrees}deg,#000 ${edge - 6}%,transparent ${edge + 4}%)`,
    filter: `brightness(${1 + .055 * ramp(9, 4, Math.abs(f))})`
  }), backdrop: paint('#000') }
}
function page({ f, uid }: Sample): PairPaint {
  if (f > 6) return cut(true)
  const tilt = .172 * ramp(-12, -9, f)
  const x = at(f, [[-12, 1], [-11, 1.04], [-10, 1.045], [-9, 1.008], [-8, .95], [0, .39], [6, -.03]])
  const w = at(f, [[-12, 0], [-8, .008], [-5, .115], [-2, .315], [0, .316], [5, .21]])
  return {
    out: { ...black, zIndex: 1, clipPath: `polygon(0 0,${pct(x)} 0,${pct(x - tilt)} 100%,0 100%)` },
    overlay: art(<g transform={`matrix(1 0 ${-tilt * 100 / 180} 1 ${x * 100} 0)`}>
      <defs>
        <linearGradient id={uid}>
          <stop stopColor="#fff" stopOpacity=".97" /><stop offset=".52" stopColor="#dedede" stopOpacity=".88" />
          <stop offset=".87" stopColor="#f6f6f6" stopOpacity=".92" /><stop offset="1" stopColor="#aaa" />
        </linearGradient>
        <linearGradient id={`${uid}-shade`}><stop stopOpacity=".66" /><stop offset="1" stopOpacity="0" /></linearGradient>
      </defs>
      <rect width="13" height="180" fill={`url(#${uid}-shade)`} />
      <path d={`M0 0H${-w * 100}V${180 - 45 * w}L0 178Z`} fill={`url(#${uid})`} />
    </g>)
  }
}
function tear({ f }: Sample): PairPaint {
  // The paper drops in held poses, not as a continuous wipe.
  if (f < -8) return cut(false, {}, paint('#fff', at(f, [[-12, 0], [-10, .76], [-8, .07]])))
  const pose = f < -1 ? 0 : f < 2 ? 1 : f < 7 ? 2 : f < 9 ? 3 : 4
  const y = [.085, .381, .59, .786, .967][pose]
  const turn = [0, 11, -6, -2, 4][pose]
  const dy = [-.68, -.531, -.364, -.224, -.018][pose]
  const transform = `${translate(0, y + .01)} rotate(${turn}deg) scale(1.035)`
  const edge = list(90).map(i => `${i / 89 * 100}% ${(noise(i) + Math.sin(i * .09)) * .72}%`)
  return {
    backdrop: paint('#000'), inc: { transform: translate(0, dy) },
    out: { zIndex: 1, transform, clipPath: `polygon(${edge.join(',')},100% 100%,0 100%)` },
    overlay: <div style={{ ...fill, transform, zIndex: 2 }}>
      {art(<path d={`M${list(90).map(i => `${i / 89 * 100},${(noise(i) + Math.sin(i * .09)) * 1.3}`).join('L')}`} fill="none" stroke="white" strokeWidth="1.1" />)}
    </div>
  }
}

// Sample the *one* SourceGraphic of a layer. The image here encodes only the
// analytic RG vector field. No canvas readback, second player or source pixels.
const mirror = (v: number) => 1 - Math.abs(2 * fract(v / 2) - 1)
type Field = (x: number, y: number) => Point
function displacement({ width, height }: Sample, sample: Field) {
  const n = 96
  const vectors = new Float32Array(2 * n * n)
  let limit = .001
  for (let i = 0; i < n * n; i++) {
    const u = (i % n + .5) / n
    const v = (Math.floor(i / n) + .5) / n
    const [x, y] = sample(u, v)
    const dx = (mirror(x) - u) * width
    const dy = (mirror(y) - v) * height
    vectors[2 * i] = dx
    vectors[2 * i + 1] = dy
    limit = Math.max(limit, Math.abs(dx), Math.abs(dy))
  }
  // Uncompressed top-down RGB; n is divisible by four so no row padding.
  const bytes = new Uint8Array(54 + 3 * n * n)
  const header = new DataView(bytes.buffer)
  header.setUint16(0, 0x4d42, true)
  header.setUint32(2, bytes.length, true)
  header.setUint32(10, 54, true)
  header.setUint32(14, 40, true)
  header.setInt32(18, n, true)
  header.setInt32(22, -n, true)
  header.setUint16(26, 1, true)
  header.setUint16(28, 24, true)
  const scale = limit * 2
  for (let i = 0; i < n * n; i++) {
    bytes[56 + 3 * i] = Math.round(255 * (.5 + vectors[2 * i] / scale))
    bytes[55 + 3 * i] = Math.round(255 * (.5 + vectors[2 * i + 1] / scale))
  }
  const map = `data:image/bmp;base64,${btoa(String.fromCharCode(...bytes))}`
  return <>
    <feImage href={map} x="0" y="0" width={width} height={height} preserveAspectRatio="none" result="shift" />
    <feDisplacementMap in="SourceGraphic" in2="shift" scale={scale} xChannelSelector="R" yChannelSelector="G" result="warped" />
  </>
}
function filter({ width, height, uid }: Sample, children: ReactNode) {
  return defs(<filter id={uid} x="0" y="0" width={width} height={height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">{children}</filter>)
}
function aberration(x: number, y: number) {
  return <>
    <feOffset dx={x} dy={y} result="right" />
    <feColorMatrix values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
    <feOffset in="right" dx={-2 * x} dy={-2 * y} />
    <feColorMatrix values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" />
    <feBlend in2="red" mode="screen" />
  </>
}
function warp(s: Sample, incoming: boolean, field: Field, blur = 0, rgb = 0): PairPaint {
  const sigma = blur * Math.min(s.width, s.height)
  return cut(incoming, { ...black, filter: `url(#${s.uid})` }, filter(s, <>
    {displacement(s, field)}
    {sigma > .01 && <feGaussianBlur stdDeviation={sigma} edgeMode="duplicate" />}
    {rgb > .0001 && aberration(rgb * s.width, 0)}
  </>))
}
function rotation(kind: 'spin' | 'vortex' | 'chromatic'): Painter {
  return s => {
    const { f, width, height } = s
    const d = Math.abs(f)
    const spin = kind === 'spin'
    const chroma = kind === 'chromatic'
    const angle = spin ? 180 * (1 - d / 12) ** (f < 0 ? 2 : 3) * (f < 0 ? 1 : -1)
      : chroma ? at(f, [[-10, 0], [-5, -10], [-2, -34], [0, -69], [1, -92], [2, 41], [4, 23], [6, 12], [10, 1], [12, 0]])
        : (f < 0 ? 1 : -1) * 432 * (1 - d / 12) ** 3
    if (Math.abs(angle) < .1) return cut(f >= 0)
    const pulse = (1 - d / 12) ** 2
    return warp(s, f >= 0, (x, y) => {
      const u = (x - .5) * width
      const v = (y - .5) * height
      const r = Math.hypot(u, v) / Math.min(width, height)
      const taper = spin ? 1 : Math.max(0, 1 - r * (chroma ? .68 : .87))
      const a = Math.PI / 180 * angle * taper
      const cos = Math.cos(a), sin = Math.sin(a)
      const zoom = chroma && f > 1 ? 1 + pulse * 1.52 : 1
      return [.5 + (cos * u + sin * v) / width / zoom, .5 + (cos * v - sin * u) / height / zoom]
    }, spin ? .012 * pulse : chroma ? .006 * pulse : 0, chroma ? .017 * pulse : 0)
  }
}
function diagonal(s: Sample) {
  const { f } = s
  const offset = f < 0
    ? at(f, [[-12, 0], [-8, .04], [-6, .12], [-5, .21], [-4, .31], [-3, .45], [-2, .58], [-1, .81], [0, 1]])
    : at(f, [[0, -.96], [1, -.74], [2, -.56], [3, -.39], [5, -.18], [8, -.03], [12, 0]])
  return warp(s, f >= 0, (x, y) => [x - offset, y - offset], .025 * (1 - Math.abs(f) / 12) ** 3)
}
function split(s: Sample) {
  const { uid } = s
  const f = s.f - .5
  if (f <= -12 || f >= 10) return cut(f >= 0)
  const amount = smooth(ramp(-7, -1, f)) * smooth(ramp(9, 3, f))
  const v = at(f, [[-12, 0], [-11, .02], [-8, .18], [-5, .56], [-2, 1.12], [0, 1.56], [2, 1.83], [5, 1.94], [8, 1.985], [10, 2]])
  const fold = (x: number, y: number): Point => {
    const slice = Math.floor((x - y) * 3.2)
    const lag = (noise(slice + 3) - .5) * amount
    return [x - .13 * lag, y - v - .32 * lag]
  }
  const style = { ...black, filter: `url(#${uid}) brightness(${1 - .29 * amount})` }
  return { ...blend(smooth(ramp(-4.8, 4.8, f)), style), overlay: filter(s, displacement(s, fold)) }
}
function glitch(s: Sample) {
  const { f } = s
  const tick = Math.floor(f)
  const amplitude = at(f, [[-11, 0], [-8, .037], [-5, 0], [-3, .04], [-1, .137], [1, .163], [5, .108], [8, .046], [11, 0]])
  if (amplitude < .002) return cut(f >= 0)
  const bands = list(6).map(i => {
    const seed = i * 97 + tick * 7
    return { top: noise(seed) * .9, span: .015 + .15 * noise(seed + 1), shift: (noise(seed + 2) * 2 - 1) * amplitude }
  })
  return warp(s, f >= 0, (x, y) => [x + (bands.find(b => y >= b.top && y < b.top + b.span)?.shift ?? 0), y])
}
function streaks(s: Sample) {
  const { p, f, uid } = s
  const offset = at(f, [[-12, 0], [-3, .62], [0, .76], [1, .9], [2, 1]])
  const intensity = smooth(ramp(-12, -1, f)) * smooth(ramp(5, 0, f))
  const field = (x: number, y: number): Point => {
    const stripe = Math.floor(x * 200)
    return [x, fract(y - offset + intensity * (.23 * (noise(stripe) - .5) + .15 * (x - .5)))]
  }
  if (f >= 5) return blend(p)
  return { ...blend(p, { ...black, filter: `url(#${uid})` }), overlay: filter(s, <>
    {displacement(s, field)}
    <feTurbulence type="fractalNoise" baseFrequency=".61 .014" seed="48" numOctaves={2} result="lines" />
    <feColorMatrix in="lines" values="0 0 0 0 .5  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1" result="vertical" />
    <feDisplacementMap in="warped" in2="vertical" scale={s.height * .14 * intensity} xChannelSelector="R" yChannelSelector="G" />
  </>) }
}
function compression(s: Sample): PairPaint {
  const { p, uid, height } = s
  return {
    inc: {}, out: { ...black, transform: `scaleY(${1 - p})`, zIndex: 1, filter: `url(#${uid})` },
    overlay: filter(s, aberration(0, height * .017 * ramp(0, .23, p)))
  }
}
function colorDissolve(s: Sample): PairPaint {
  const { p, uid } = s
  // Dark values give way first; bright sky and other highlights hang on.
  const contrast = 1.95 * Math.sin(Math.PI * p)
  const bias = (1 - p) ** 2 - contrast * p
  return {
    out: { ...black, zIndex: 1, filter: `url(#${uid})` },
    overlay: filter(s, <feColorMatrix values={`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${contrast * .25} ${contrast * .65} ${contrast * .1} 0 ${bias}`} />)
  }
}
function bloom({ f, width, height }: Sample) {
  const d = Math.abs(f)
  const exposure = at(d, [[0, 12], [1, 11], [2, 8], [3, 3.7], [4, 2.32], [5, 1.78], [8, 1.17], [12, 1]])
  const blur = .014 * Math.min(width, height) * (1 - d / 12) ** 1.45
  return cut(f >= 0, { ...black, filter: `blur(${blur}px) brightness(${exposure}) saturate(${1 + .6 * ramp(8, 2, d)})` })
}
function zoom(s: Sample) {
  const { f } = s
  const size = at(f, [[-7, 1], [-4, 1.04], [-2, 1.28], [-1, 1.52], [0, .72], [2, .86], [5, .975], [8, 1]])
  if (size === 1) return cut(f >= 0)
  return warp(s, f >= 0, (x, y) => [.5 + (x - .5) / size, .5 + (y - .5) / size], .016 * (1 - Math.abs(f) / 12) ** 3)
}
function suction(s: Sample) {
  const f = s.f - .5
  const incoming = f >= -4
  const power = at(f, [[-12, 0], [-9, -.08], [-8, -.14], [-7, .08], [-6, .29], [-5, .79], [-4, -.28], [-3, -.18], [0, -.035], [5, 0]])
  return warp(s, incoming, (x, y) => {
    const u = x - .5, v = y - .5
    const radius = Math.hypot(u, v)
    const pull = power * (1 - 1.46 * radius)
    return [.5 + u * (1 + pull), .5 + v * (1 + pull * (incoming ? .9 : 1.53))]
  }, .012 * ramp(6, 0, Math.abs(f + 4)))
}
function stretch(s: Sample) {
  const { f } = s
  const size = at(f, [[-12, 1], [-9, 1.1], [-8, 1.37], [-6, 2.8], [-5, 6.6], [-4, 2.75], [-2, 2.2], [0, 1.61], [2, 1.31], [5, 1.11], [8, 1.035], [12, 1]])
  const shift = at(f, [[-12, 0], [-8, .21], [-6, .78], [-5, 1.7], [-4, -.9], [-2, -.62], [0, -.3], [2, -.14], [5, -.053], [12, 0]])
  return warp(s, f >= -4, (x, y) => [.5 + (x - .5 - shift) / size, y], .006 * ramp(5, 0, Math.abs(f + 5)))
}
function space(s: Sample): PairPaint {
  const { f, uid } = s
  const shift = at(f, [[-12, 0], [-5, .107], [-2, .24], [-1, .34], [0, .48], [2, -.27], [4, -.13], [7, -.05], [12, 0]])
  const bend = .26 * ramp(7, 0, Math.abs(f))
  const edge = at(f, [[-3, -.24], [-1, -.03], [0, .21], [1, .43], [2, .67], [4, .9], [5, 1]])
  const points = list(37).map(i => `${pct(edge + bend * (2 * i / 36 - 1) ** 2)} ${pct(i / 36)}`)
  const filterRef = `url(#${uid})`
  return {
    out: { ...black, zIndex: 1, filter: filterRef, clipPath: `polygon(100% 0,${points.join(',')},100% 100%)` },
    inc: { filter: `${filterRef} brightness(${.4 + .6 * ramp(0, 4, f)})` },
    overlay: filter(s, displacement(s, (x, y) => [x - shift - bend * (2 * y - 1) ** 2, .5 + (y - .5) * (1 + bend * (x - .5))]))
  }
}

// Drawn mattes and accents use the native portrait design grid, scaled by
// the enclosing SVG, so their contact points remain anchored on other ratios.
function lightning({ f }: Sample) {
  if (f < -10 || f >= 10) return cut(f >= 0)
  const enter = at(f, [[-10, -22], [-9, 80], [-8, 95], [-7, 111], [-6, 193], [-4, 223], [-2, 280]])
  const leave = at(f, [[2, -65], [5, 14], [6, 37], [7, 119], [8, 122], [9, 141], [10, 255]])
  const edge = f < 0 ? enter : leave
  return cut(f >= 0, {}, art(<g transform="skewY(-24)">
    <rect x="-4" y={leave} width="108" height={enter - leave} fill="white" />
    <g transform={`translate(0 ${edge}) scale(1 ${f < 0 ? 1 : -1})`}>
      <path d="M-10 1L46 -1L32 3L106 -1L119 1L40 5L47 2L-10 6Z" fill="#42bff4" opacity=".85" style={{ filter: 'blur(2px)' }} />
      <path d="M-7 0L60 -1L35 2L108 0L52 5L56 3L-7 4Z" fill="#b4ffff" />
      {list(10).map(i => {
        const y = -8 - noise(i + Math.floor(f)) * 77
        const x = noise(i + 35) * 110 - 44
        return <path key={i} d={`M${x} ${y}l65 -2 -18 2 53 -1 -83 5 10 -3Z`} fill={i % 3 ? '#9afafa' : '#37d8fc'} />
      })}
    </g>
  </g>))
}
function rollingWave({ f }: Sample) {
  if (f < -10 || f >= 9) return cut(f >= 0)
  const y = f < 0 ? at(f, [[-10, 190], [-9, 132], [-8, 79], [-7, 43], [-6, -2], [-5, -35], [-3, -102]])
    : at(f, [[0, 201], [1, 166], [2, 125], [3, 82], [4, 53], [5, 26], [6, -8], [8, -55]])
  return cut(f >= 0, {}, art(<g fill="white" transform={`translate(0 ${y})`}>
    {f < 0 ? <path d="M-5 42C13 -2 46 -28 38 20S14 84 4 100C45 71 76 56 85 25Q104 -18 115 8V320H-5Z" />
      : <path d="M-8 -300H110V18C98 8 94 54 76 80C70 85 86 0 67 20C47 46 44 -45 19 12C1 52 -16 64 -8 6Z" />}
    {list(20).map(i => <ellipse key={i} cx={100 * noise(i)} cy={(f < 0 ? 1 : -1) * (noise(i + 63) * 97 - 4)}
      rx={.7 + 4 * noise(i + 60)} ry={1.5 + 13 * noise(i + 9)} transform={`rotate(22 ${100 * noise(i)} 0)`} />)}
  </g>))
}
function waveRight({ f }: Sample) {
  if (f < -10 || f >= 10) return cut(f >= 0)
  const x = at(f, [[-10, -51], [-9, -26], [-8, 34], [-7, 71], [-6, 89], [-4, 150], [0, 170], [2, 122], [3, 86], [4, 42], [5, 13], [6, -4], [9, -54]])
  const trailing = f >= 0
  return cut(trailing, {}, art(<g transform={trailing ? 'translate(100 0) scale(-1 1)' : undefined} fill="white">
    <g transform={`translate(${x} 0)`}>
      <path d="M-200 -4H19Q42 18 6 27C-12 30 -26 31 -23 37C-19 44 49 38 22 55C-5 64 -30 63 -19 70Q6 76 1 86C-8 97 -28 98 8 104S39 128 8 127S-2 141 -20 145Q-46 163 13 167L40 190H-200Z" />
      {list(25).map(i => <ellipse key={i} cx={-8 + 64 * noise(i)} cy={180 * noise(80 + i)} rx={1.1 + 12 * noise(i + 22) ** 3} ry={.7 + 4 * noise(i + 55) ** 2} />)}
    </g>
  </g>))
}
function clouds({ f: sample }: Sample) {
  const f = sample - .5
  if (f < -5) {
    const r = at(f, [[-12, 0], [-11, 22], [-10, 41], [-9, 62], [-8, 89], [-7, 126], [-6, 207]])
    const spikes = list(48).map(i => {
      const [x, y] = oval(i / 48)
      const length = r * (i % 2 ? .5 + noise(i) * .11 : .74 + noise(i) * .83)
      return `${50 + length * x},${90 + length * y}`
    })
    return cut(false, {}, art(<polygon fill="white" points={spikes.join(' ')} />))
  }
  if (f > 8) return cut(true)
  const size = at(f, [[-2, 1.25], [0, 1.04], [2, .78], [4, .6], [6, .32], [8, 0]])
  const radius = at(f, [[-2, 36], [0, 46], [2, 66], [5, 87], [8, 112]])
  return cut(f >= -2, {}, art(<>
    {f < -2 && <rect width="100" height="180" fill="white" />}
    {list(46).map(i => {
      const [dx, dy] = oval(i / 46)
      const r = size * (16 + noise(i + 61) * 26)
      return <g key={i} transform={`translate(${50 + dx * radius * .79} ${90 + dy * radius * 1.45})`}>
        <circle r={r} fill="#ebebeb" /><circle cy={-r * .13} r={r * .97} fill="white" />
      </g>
    })}
    {list(41).map(i => <circle key={i} fill="white" cx={noise(i + 30) * 100} cy={noise(i) * 180 - 3 * f} r={size * (1.1 + 11 * noise(i + 90) ** 3)} />)}
  </>))
}
function ink({ f, uid }: Sample) {
  if (f > 8) return cut(true)
  const incoming = f >= -1
  const radius = at(f, [[-12, .5], [-11, 3], [-9, 14], [-8, 44], [-7, 73], [-5, 119], [-2, 180], [0, 4], [2, 16], [3, 48], [4, 91], [7, 173]])
  const tips = [72, 48, 65, 108, 43, 63, 102, 88, 49, 80, 105, 50, 122, 83, 69, 87]
  const splat = <g transform="translate(50 91)">
    <circle r={radius} />
    {tips.map((length, i) => {
      const long = length * ramp(-12, i === 14 ? -11 : -8, f) + radius * .56
      const w = radius * (.22 + noise(i + 40) * .47)
      return <path key={i} transform={`rotate(${i * 22.5})`} d={`M${-w} 0Q${-w * .05} ${-long * .66} ${-w * .25} ${-long}Q0 ${-long - w * .3} ${w * .25} ${-long}Q${w * .08} ${-long * .7} ${w} 0Z`} />
    })}
  </g>
  return cut(incoming, {}, art(<>
    {incoming ? <>
      <defs><mask id={uid}><rect width="100" height="180" fill="white" /><g fill="black">{splat}</g></mask></defs>
      <rect width="100" height="180" mask={`url(#${uid})`} fill="white" />
    </> : <g fill="white">{splat}</g>}
    {list(24).map(i => <ellipse key={i} fill="white" cx={100 * noise(i)} cy={180 * noise(i + 160)} rx={1.2 * ramp(8, 3, f)} ry={2.5 * ramp(8, 3, f)} />)}
  </>))
}
function lilac({ f, uid }: Sample) {
  const x = at(f, [[-10, -100], [-9, -58], [-8, 0], [-7, 75], [-6, 105], [-3, 140]])
  const y = at(f, [[-9, 113], [-8, 121], [-7, 124], [-6, 142], [-5, 147], [-3, 190]])
  const clear = at(f, [[-1, -66], [0, -22], [1, 36], [2, 97], [3, 121]])
  const pool = at(f, [[0, 120], [1, 128], [2, 136], [5, 151], [8, 175], [10, 190]])
  return cut(f >= -2, {}, art(<>
    <defs><linearGradient id={uid} x1="0" y1="1" x2="1" y2="0"><stop stopColor="#af9acc" /><stop offset="1" stopColor={f < 0 ? '#ccb1d8' : '#ad97cb'} /></linearGradient></defs>
    <g fill={`url(#${uid})`}>
      {f < -1 ? <path d={`M-10 0H${x}C${x + 22} 33 ${x + 85} 66 ${x + 78} 102Q${x + 75} ${y + 12} -10 ${y}Z`} />
        : <path d={`M${clear} 0H182V215H-2V${pool + 2}C32 ${pool - 7} 57 ${pool + 13} 103 ${pool - 3}L${clear} ${pool}Q${clear + 88} 97 ${clear} 48Z`} />}
    </g>
  </>))
}
function halftone({ f, uid }: Sample) {
  if (f < -6 || f > 11) return cut(f >= 0)
  const enter = f < 4
  const phase = at(f, [[-6, 0], [-5, .116], [-3, .38], [-2, .63], [0, 1.04], [2, 1.26], [4, 1.35], [6, 1.11], [8, .6], [9, .25], [10, .02], [11, -.26]])
  const dots = list(9).map(i => {
    const r = Math.max(0, 7.5 * ((enter ? phase : 1.36 - phase) - i * .068))
    return <g key={i} transform={`translate(${4 + i * 11.45} 0)`}>{list(16).map(j => <circle key={j} cy={3 + 11.6 * j} r={r} />)}</g>
  })
  return cut(f >= 0, {}, art(<>
    <defs>
      <mask id={uid}>
        {!enter && <rect width="100" height="180" fill="white" />}
        <g fill={enter ? 'white' : 'black'}>{dots}</g>
      </mask>
      <linearGradient id={`${uid}-cream`}><stop stopColor={f < 1 ? '#fae1b6' : '#fff0d6'} /><stop offset="1" stopColor={f < 3 ? '#f6d9a6' : '#fff0d6'} /></linearGradient>
    </defs>
    <rect width="100" height="180" mask={`url(#${uid})`} fill={`url(#${uid}-cream)`} />
  </>))
}
function pinkPanels({ f }: Sample) {
  const travel = at(f, [[-9, 0], [-8, .24], [-7, .52], [-6, .78], [-5, .84], [-4, .97], [-3, 1], [7, 1], [8, .61], [9, 0]])
  const seam = at(f, [[-6, .04], [-2, .16], [0, .78], [2, 1.25]])
  return cut(f >= 0, {}, <>
    {[0, 1].map(i => {
      const left = (f < 0 ? !i : i) ? 0 : 1 - travel
      const shade = `linear-gradient(${i ? 90 : 270}deg,transparent ${pct(seam - .13)},#a2315d47 ${pct(seam)},#ffebef45 ${pct(seam + .012)},transparent ${pct(seam + .13)})`
      const edge = `linear-gradient(${i ? 'to bottom' : 'to top'}, #c1517788, transparent 12%)`
      return <div key={i} style={{ ...fill, top: i ? '51%' : 0, left: pct(left), width: pct(travel), height: i ? '49%' : '51.2%',
        background: `${shade},${edge},linear-gradient(to right,#fca3ad,#fba3c6)`, boxShadow: '0 0 2px #90304f55' }} />
    })}
  </>)
}

function particles(s: Sample): PairPaint {
  const f = s.f - .5
  if (f < -11 || f > 10) return cut(f > 0)
  const size = at(f, [[-11, 1], [-9, 1.15], [-7, 1.55], [-5, 2.15], [-3, 1.23], [-2, 1.1], [0, 1.05], [5, 1.014], [10, 1]])
  const grit = at(f, [[-11, 0], [-9, .044], [-6, .15], [-4, .18], [-2, .29], [0, .13], [2, .073], [8, 0]])
  const t = Math.floor(f * 2)
  const result = warp(s, f >= -7, (x, y) => {
    const u = x - .5, v = y - .5
    const ray = Math.round(Math.atan2(v, u) * 80)
    const r = 1 / size + grit * (2 * noise(ray + t) - 1)
    return [.5 + u * r, .5 + v * r]
  }, grit * .044)
  const reach = at(f, [[-11, 0], [-8, 1], [-6, 1.35], [-5, 1.24], [-4, .75], [-2, .29], [0, .075], [5, 0]])
  const dispersion = at(f, [[-10, .92], [-6, .88], [-4, .65], [-2, .32], [0, .72], [5, 1.8]])
  return { ...result, overlay: <>{result.overlay}{reach > 0 && art(<>
    {list(122).map(i => {
      const [x, y] = oval(noise(i + 17))
      const radius = dispersion * (5 + 80 * noise(i))
      const r = reach * (.7 + 29 * noise(i + 123) ** 4) * (f < -3 ? 1.45 : .73)
      return <circle key={i} cx={50 + radius * x} cy={90 + radius * y} r={r} fill={i % 3 ? '#0c142e' : '#05091b'} />
    })}
  </>)}</> }
}
function comments({ f: sample }: Sample) {
  const f = sample - .5
  if (f < -11 || f >= 4) return cut(f >= 0)
  const x = at(f, [[-11, 142], [-9, 108], [-8, 87], [-6, 71], [-5, 57], [-4, 51], [-2, 51], [0, 49], [1, 46], [2, 1]])
  const y = at(f, [[-10, 99], [-8, 98], [-6, 97], [-5, 78], [-4, 73], [-3, 86], [-2, 101], [0, 96], [1, 94], [2, 91]])
  const tilt = at(f, [[-10, -5], [-7, -6], [-6, -4], [-5, 15], [-4, 21], [-3, 6], [-2, -8], [0, 0], [1, -2], [2, 5]])
  const zoom = at(f, [[0, 1], [1, 1.43], [1.6, 4], [2, 11.8], [3, 15]])
  const phrases = ['绝绝子！', '支持！', '太厉害了！', '哈哈哈哈', '好看！', '精彩！']
  return cut(f >= 0, {}, art(<g fontFamily="PingFang SC, Microsoft YaHei, sans-serif" fontWeight="900">
    {list(22).map(i => {
      const bubble = i % 3 === 1
      const dx = 143 - ((-1 + 12 + f) * (5 + 9 * noise(i)) + 57 * i) % 194
      return <g key={i} transform={`translate(${dx} ${10 + i % 11 * 15.8}) skewX(-10)`} opacity={ramp(-10, -6, f)}>
        {bubble && <rect x="-3" y="-6.4" width="44" height="8.3" rx="4" fill="white" />}
        <text fontSize={bubble ? 5 : 8} fill={bubble ? '#111' : 'white'} stroke={bubble ? 'none' : 'black'} strokeWidth="1.7" paintOrder="stroke">{phrases[i % phrases.length]}</text>
      </g>
    })}
    <g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${zoom})`} opacity={ramp(3.9, 2, f)} stroke="#0b0b0b" fill="white" strokeLinejoin="round">
      <path strokeWidth="3.3" d="M-17 22Q-28 18 -27 10L-28 -5Q-29 -14 -18 -16L-16 -28Q-14 -36 -9 -33Q-4 -32 -6 -17L25 -15V22Z" />
      {list(4).map(i => <rect key={i} strokeWidth="1.6" x={-31 + i * .6} y={-13 + i * 8} width="18" height="9" rx="4.5" />)}
      <rect x="23" y="-15" width="13" height="37" fill="#d6ff00" strokeWidth="3.2" />
      <text x="-10" y="14" fontSize="27" strokeWidth="3.1" paintOrder="stroke">赞!</text>
    </g>
    {f >= 2 && <rect width="100" height="180" opacity={f < 3 ? .75 : .12} />}
  </g>))
}
function tv({ f }: Sample) {
  if (f < -4 || f >= 5) {
    const pulse = f >= 5 ? ramp(12, 5, f) : ramp(-12, -4, f) * .35
    return cut(f >= 0, {}, art(<g opacity={pulse * .31}>
      {list(5).map(i => <rect key={i} x={noise(i + Math.floor(f)) * 100 - 20} y={noise(i * 48 + Math.floor(f)) * 180} width="67" height={i === 2 ? 18 : 4} fill={i % 2 ? '#1206f8' : '#db0627'} />)}
    </g>))
  }
  const palette = ['#1620c7', '#ababab', '#f5be08', '#05cebd', '#035f06', '#800c9f', '#760628', '#351836']
  const base = ['#17151b', '#a6aa93', '#181219', '#0a1b13', '#bdc006', '#8b897c', '#10361c', '#0b090d']
  const roll = (f + 2) * 9
  return cut(f >= 0, {}, <>
    {art(<g style={{ filter: 'blur(.72px)' }}>
      {list(48).map(i => {
        const y = i * 4 - 4
        const band = fract((y + roll - 21) / 180)
        const colors = band < .65 ? palette : base
        const dx = 5 * Math.sin(1.41 * f + y * .17) + (noise(Math.floor(i / 9) + Math.floor(f)) - .5) * 6
        return <g key={i} transform={`translate(${dx} ${y})`}>
          {list(10).map(j => <rect key={j} x={(j - 1) * 14} width="14.5" height="4.3" fill={colors[(j + 7 + (band > .84 ? 4 : 0)) % 8]} />)}
        </g>
      })}
    </g>)}
    <div style={{ ...fill, background: 'repeating-linear-gradient(#ff2b1660 0 .5%,#17002399 1%,#2209ea44 2%,#00ffa733 3%,#28113077 4%)' }} />
  </>)
}
function smoke({ f, uid }: Sample) {
  const y = at(f, [[-11, 231], [-9, 140], [-7, 89], [-5, 47], [-3, 5], [0, -53], [4, -15], [6, 22], [8, 77], [10, 122], [12, 210]])
  return cut(f >= 0, {}, art(<>
    <defs>
      <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1"><stop stopOpacity="0" /><stop offset=".48" stopOpacity=".63" /><stop offset="1" /></linearGradient>
      <filter id={`${uid}-puffs`} x="-40%" width="180%" y="-50%" height="200%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".022 .028" numOctaves={4} seed={19} result="vapor" />
        <feDisplacementMap in="SourceGraphic" in2="vapor" scale="124" xChannelSelector="R" yChannelSelector="B" />
        <feGaussianBlur stdDeviation="1.3" />
      </filter>
    </defs>
    <g transform={f > 0 ? 'translate(100 180) scale(-1 -1)' : undefined}>
      <g transform={`translate(${f * 1.2} ${y})`} filter={`url(#${uid}-puffs)`}>
        <rect x="-65" y="-54" width="230" height="103" fill={`url(#${uid})`} />
        <rect x="-65" y="46" width="230" height="280" />
      </g>
    </g>
  </>))
}
function frost({ f, uid }: Sample) {
  if (f < -10 || f >= 11) return cut(f >= 0)
  const r = at(f, [[-10, 0], [-8, 27], [-6, 63], [-4, 93], [-2, 121], [0, 132]])
  const thaw = at(f, [[-1, 0], [0, 6], [2, 35], [3, 53], [4, 67], [6, 111], [10, 170]])
  return cut(f >= 0, {}, art(<>
    <defs>
      <linearGradient id={uid} x1="0" y1="0" x2=".2" y2="1"><stop stopColor="#dceafa" /><stop offset="1" stopColor="#9fb9d9" /></linearGradient>
      <filter id={`${uid}-veins`} x="-35%" y="-35%" width="170%" height="170%">
        <feTurbulence type="fractalNoise" baseFrequency=".045 .073" numOctaves="4" seed="31" result="grain" />
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="62" xChannelSelector="R" yChannelSelector="B" />
      </filter>
      <mask id={`${uid}-edge`}>
        <g filter={`url(#${uid}-veins)`}>
          <ellipse cx="49" cy="77" rx={r} ry={r} fill="white" />
          <ellipse cx="32" cy="73" rx={thaw * 1.3} ry={thaw} fill="black" />
        </g>
      </mask>
      <g id={`${uid}-fern`} stroke="currentColor" fill="none">
        <path d="M0 0Q12 -8 38 -2" strokeWidth="1.3" />
        {list(16).map(i => <path key={i} strokeWidth=".5" transform={`translate(${i * 2.25} ${-4 * Math.sin(i / 6)})`} d="M0 0L-6 -7M0 0L-5 5M0 .3L-9 3" />)}
      </g>
    </defs>
    <g mask={`url(#${uid}-edge)`}>
      <rect width="100" height="180" fill={`url(#${uid})`} opacity=".94" />
      {list(108).map(i => <use key={i} href={`#${uid}-fern`} opacity={.15 + noise(i + 18) * .27} color={i % 3 ? '#f6fdff' : '#8ca0be'}
        transform={`translate(${100 * noise(i)} ${180 * noise(i + 98)}) rotate(${i * 57}) scale(${.4 + noise(i + 297)})`} />)}
    </g>
  </>))
}

export const PAIRS_A: Record<string, PairRecipe> = {
  '叠化': { english: 'Cross Dissolve', tags: ['dissolve', '淡入淡出'], classic: true },
  '立方体': recipe('Cube', ['3D', '旋转'], cube),
  '撕纸拉屏': recipe('Paper Rip', ['纸张', '撕裂'], tear),
  '动漫闪电': recipe('Anime Lightning', ['漫画', '闪电'], lightning),
  '圆形遮罩': recipe('Circular Reveal', ['iris', '遮罩'], circle),
  '水波卷动': recipe('Rolling Wave', ['水花', '卷动'], rollingWave),
  '百叶窗': recipe('Venetian Blinds', ['blinds', '分割'], blinds),
  '故障': recipe('Glitch', ['撕裂', '错位'], glitch),
  '画笔擦除': recipe('Paintbrush Wipe', ['笔刷', '擦除'], brush),
  '推近': recipe('Zoom In', ['zoom', '推进'], zoom),
  '闪黑': recipe('Dip to Black', ['flash', '黑场'], flash('#000')),
  '动漫云朵': recipe('Cartoon Clouds', ['漫画', '云朵'], clouds),
  '斜向分割': recipe('Diagonal Split', ['斜切', '分屏'], split),
  '复古放映': recipe('Projector Shutter', ['电影', '投影'], projector),
  '镜像翻转': recipe('Mirror Flip', ['flip', '翻转'], flip),
  '粒子': recipe('Particle Rush', ['颗粒', '飞散'], particles),
  '左移': recipe('Push Left', ['push', '平移'], push(-1, 0)),
  '弹幕转场': recipe('Comment Barrage', ['弹幕', '点赞'], comments),
  '模糊': recipe('Blur Through', ['blur', '失焦'], focus),
  '竖线': recipe('Vertical Streaks', ['条纹', '故障'], streaks),
  '星星': recipe('Star Reveal', ['star', '遮罩'], roundShape(false)),
  '_3D空间': recipe('3D Space', ['空间', '透视'], space),
  '白色墨花': recipe('White Ink Splash', ['水墨', '泼墨'], ink),
  '压缩': recipe('Compression', ['挤压', '色差'], compression),
  '色彩溶解': recipe('Color Dissolve', ['溶解', '亮度'], colorDissolve),
  '向上擦除': recipe('Wipe Up', ['wipe', '擦除'], ({ p }) => ({ out: { clipPath: `inset(0 0 ${pct(p)})` }, inc: { clipPath: `inset(${pct(1 - p)} 0 0)` } })),
  '弹跳': recipe('Bounce Drop', ['弹性', '下落'], bounce),
  '向右流动': recipe('Flow Right', ['流体', '紫色'], lilac),
  '窗格': recipe('Staggered Panes', ['竖条', '擦除'], panes),
  '顺时针旋转': recipe('Clockwise Spin', ['spin', '旋转'], rotation('spin')),
  '翻页': recipe('Page Curl', ['纸张', '翻书'], page),
  '泛光': recipe('Bloom', ['光晕', '曝光'], bloom),
  '波点向右': recipe('Halftone Right', ['圆点', '漫画'], halftone),
  '吸入': recipe('Suction', ['吸入', '缩放'], suction),
  '向右下': recipe('Down Right', ['斜移', '运动模糊'], diagonal),
  '倒影': recipe('Reflected Panels', ['3D', '镜面'], reflection),
  '横向拉幕': recipe('Horizontal Curtain', ['split', '开幕'], ({ p }) => {
    const x = Math.min(.5, p)
    return reveal([[.5 - x, 0], [.5 + x, 0], [.5 + x, 1], [.5 - x, 1]])
  }),
  '电视故障_I': recipe('TV Glitch I', ['电视', '彩条'], tv),
  '冰雪结晶': recipe('Ice Crystals', ['结霜', '冰雪'], frost),
  '上移': recipe('Push Up', ['push', '平移'], push(0, -1)),
  '爱心': recipe('Heart Reveal', ['heart', '遮罩'], roundShape(true)),
  '向右拉伸': recipe('Stretch Right', ['弹性', '水平拉伸'], stretch),
  '漩涡': recipe('Whirlpool', ['扭曲', '旋转'], rotation('vortex')),
  '右移': recipe('Push Right', ['push', '平移'], push(1, 0)),
  '黑色烟雾': recipe('Black Smoke', ['黑场', '烟雾'], smoke),
  '矩形分割': recipe('Rectangle Split', ['矩形', '粉色'], pinkPanels),
  '色差逆时针': recipe('Chromatic Counterclockwise', ['色差', '旋转'], rotation('chromatic')),
  '滑动': recipe('Fast Slide', ['滑入', '平移'], slide),
  '水波向右': recipe('Water Wave Right', ['水花', '白色'], waveRight),
  '闪白': recipe('White Flash', ['flash', '白场'], flash('#fff'))
}
