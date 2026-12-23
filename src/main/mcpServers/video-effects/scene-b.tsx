import type { Sample, SceneRecipe } from './recipe'
import { clamp01, curve, FILL, fract, indices, noise, radialMotion, TAU, wave } from './visual'

type Art = ReturnType<NonNullable<SceneRecipe['overlay']>>
const unit = ({ width, height }: Sample) => Math.min(width, height) / 720
const ramp = (t: number, a: number, b: number) => clamp01((t - a) / (b - a))

// Edge treatments follow the frame. Central graphics keep their proportions on other aspect ratios.
function stage(s: Sample, art: Art, layout: 'frame' | 'center' | 'pixels' = 'frame') {
  const { width, height, strength } = s
  return <svg style={FILL} width="100%" height="100%" viewBox={layout === 'frame' ? '0 0 720 1280' : `0 0 ${width} ${height}`} preserveAspectRatio="none">
    <g opacity={strength} transform={layout === 'center' ? `translate(${width / 2} ${height / 2}) scale(${unit(s)})` : undefined}>{art}</g>
  </svg>
}

function tint(s: Sample, background: string, opacity = 1, blend?: 'screen' | 'multiply' | 'overlay') {
  return <div style={{ ...FILL, opacity: s.strength * opacity, background, mixBlendMode: blend }} />
}

// Interpolate the final result with untouched media, not the individual primitives of a nonlinear filter.
function filter(s: Sample, art: Art, amount = s.strength) {
  return {
    css: `url(#${s.uid})`,
    definition: <filter id={s.uid} filterUnits="userSpaceOnUse" x={0} y={0} width={s.width} height={s.height} colorInterpolationFilters="sRGB">
      {art}
      {amount < 1 && <feComposite in2="SourceGraphic" operator="arithmetic" k2={amount} k3={1 - amount} />}
    </filter>
  }
}

function matrix(rgb: number[], input = 'SourceGraphic', result?: string) {
  const values = [0, 4, 8].map(i => `${rgb[i]} ${rgb[i + 1]} ${rgb[i + 2]} 0 ${rgb[i + 3]}`).join(' ')
  return <feColorMatrix in={input} result={result} type="matrix" values={`${values} 0 0 0 1 0`} />
}

function curves(r: string, g = r, b = r, result?: string) {
  return <feComponentTransfer result={result}>
    <feFuncR type="table" tableValues={r} /><feFuncG type="table" tableValues={g} /><feFuncB type="table" tableValues={b} />
  </feComponentTransfer>
}

// Only analytic vector fields go into feImage. SourceGraphic is always the live media wrapper.
function field(s: Sample, svg: string, result = 'field') {
  const { width, height } = s
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg}</svg>`
  return <feImage key={result} x={0} y={0} width={width} height={height} href={`data:image/svg+xml,${encodeURIComponent(doc)}`} preserveAspectRatio="none" result={result} />
}

function mask(s: Sample, svg: string, foreground: string, background: string) {
  return <>
    {field(s, svg, 'matte')}
    <feComposite in={foreground} in2="matte" operator="in" />
    <feComposite in2={background} operator="over" />
  </>
}

// On the SVG fallback path an undecoded vector field must mean no shift,
// not (-scale/2, -scale/2), which can displace the whole image offscreen.
function displacementField(s: Sample, svg: string, result = 'field') {
  return <>
    {field(s, svg, `${result}-map`)}
    <feFlood floodColor="#808000" result="neutral" />
    <feComposite in={`${result}-map`} in2="neutral" operator="over" result={result} />
  </>
}

function warp(s: Sample, svg: string, scale: number, input = 'SourceGraphic', result?: string) {
  return <>
    {displacementField(s, svg)}
    <feDisplacementMap in={input} in2="field" scale={scale} xChannelSelector="R" yChannelSelector="G" result={result} />
  </>
}

const channel = (n: number) => Math.round(255 * clamp01(0.5 + n))
const neutral = '<rect width="100%" height="100%" fill="#808000"/>'

// Orthogonal ramps encode output-to-source offsets. A reflected sample never reveals an empty border.
function remap(s: Sample, scale: number, cx = 0, cy = 0, input = 'SourceGraphic', result?: string) {
  const { width, height } = s
  const delta = Math.abs(1 - 1 / scale) / 2
  const size = 2 * Math.max(width * (delta + Math.abs(cx)), height * (delta + Math.abs(cy)), 1)
  const axis = (x: boolean, center: number, length: number) => {
    const id = x ? 'x' : 'y'
    const points = [0, 1, ...indices(7).map(i => 0.5 + scale * (i - 3.5 - center)).filter(p => p > 0 && p < 1)].sort((a, b) => a - b)
    const stops = points.map(p => {
      const src = 0.5 + center + (p - 0.5) / scale
      const reflected = 1 - Math.abs(2 * fract(src / 2) - 1)
      const v = channel((reflected - p) * length / size)
      return `<stop offset="${p}" stop-color="rgb(${x ? v : 0},${x ? 0 : v},0)"/>`
    }).join('')
    return `<linearGradient id="${id}" x2="${x ? 1 : 0}" y2="${x ? 0 : 1}">${stops}</linearGradient><rect width="100%" height="100%" fill="url(#${id})" style="mix-blend-mode:screen"/>`
  }
  return warp(s, axis(true, cx, width) + axis(false, cy, height), size, input, result)
}

// One displacement per pass doubles the number of samples in the shutter integral.
function motionBlur(s: Sample, span: number, spin: boolean, input = 'SourceGraphic') {
  const { width, height } = s
  const dimension = Math.max(width, height)
  const passes = Math.min(5, Math.max(1, Math.ceil(Math.log2(1 + dimension * span / 5))))
  return indices(passes).flatMap(i => {
    const step = span * 2 ** i / (2 ** passes - 1)
    const source = i ? `pass${i - 1}` : input
    const rx = channel((spin ? -height : width) / (2 * dimension))
    const gy = channel((spin ? width : height) / (2 * dimension))
    const gradients = `<linearGradient id="a" x2="${spin ? 0 : 1}" y2="${spin ? 1 : 0}"><stop stop-color="rgb(${255 - rx},0,0)"/><stop offset="1" stop-color="rgb(${rx},0,0)"/></linearGradient>
      <linearGradient id="b" x2="${spin ? 1 : 0}" y2="${spin ? 0 : 1}"><stop stop-color="rgb(0,${255 - gy},0)"/><stop offset="1" stop-color="rgb(0,${gy},0)"/></linearGradient>
      <rect width="100%" height="100%" fill="url(#a)"/><rect width="100%" height="100%" fill="url(#b)" style="mix-blend-mode:screen"/>`
    return [
      displacementField(s, gradients, `angle${i}`),
      <feDisplacementMap key={`shift${i}`} in={source} in2={`angle${i}`} scale={step * dimension} xChannelSelector="R" yChannelSelector="G" />,
      <feComposite key={`fill${i}`} in2={source} operator="over" />,
      <feComposite key={`mean${i}`} in2={source} operator="arithmetic" k2=".5" k3=".5" result={`pass${i}`} />
    ]
  })
}

function edges(s: Sample, glow: boolean) {
  const radius = Math.max(1, Math.round(unit(s)))
  return filter(s, <>
    <feColorMatrix type="saturate" values="0" result="grey" />
    <feMorphology in="grey" operator="dilate" radius={radius} result="hi" />
    <feMorphology in="grey" operator="erode" radius={radius} result="lo" />
    <feBlend in="hi" in2="lo" mode="difference" />
    {glow ? <>
      <feGaussianBlur stdDeviation={unit(s) * 12} edgeMode="duplicate" />
      <feComposite in2="SourceGraphic" operator="arithmetic" k2="0.84" k3="1" k4="-0.014" />
    </> : <feColorMatrix values="-56 0 0 0 5 0 -56 0 0 5 0 0 -56 0 5 0 0 0 0 1" />}
  </>)
}

function sunset(s: Sample) {
  return filter(s, <>
    {matrix([0.97, 0.58, -0.23, 0, 0.04, 1.07, -0.07, 0, 0, -0.03, 0.82, 0])}
    {curves('0 .23 .47 .65 .79 .87 .92 .97 1', '0 .12 .26 .38 .51 .60 .73 .86 .93', '0 .125 .25 .38 .5 .66 .84 .92 .96')}
  </>)
}

function magnifier(s: Sample) {
  const radius = unit(s) * 192
  return filter(s, <>
    {remap(s, 1.5, 0, 0, 'SourceGraphic', 'zoom')}
    {mask(s, `<circle cx="50%" cy="50%" r="${radius}" fill="white"/>`, 'zoom', 'SourceGraphic')}
  </>)
}

function radialIntro(s: Sample) {
  const t = s.progress * 90
  // The shutter closes around frame 59, leaving a one-design-pixel registration offset.
  const registration = `translate(${s.strength / 7.2}%,${-s.strength / 12.8}%)`
  if (t >= 59) return { css: 'none', transform: registration }
  const [zoom, width] = radialMotion(s.progress)
  const span = width / zoom
  const fx = filter(s, <>
    {remap(s, zoom * (1 + span / 2), 0, 0, 'SourceGraphic', 'mirrored')}
    {motionBlur(s, span, false, 'mirrored')}
  </>)
  return { ...fx, transform: registration }
}

function negative(s: Sample) {
  const { width, height } = s
  // The centre stays positive; a ragged negative develops in from the two ends.
  const vignette = `<radialGradient id="v" r=".51" gradientTransform="translate(-.25 0) scale(1.5 1)">
    <stop offset=".55" stop-color="white" stop-opacity="0"/><stop offset=".72" stop-color="white" stop-opacity=".12"/>
    <stop offset=".91" stop-color="white" stop-opacity=".93"/><stop offset="1" stop-color="white"/></radialGradient><rect width="100%" height="100%" fill="url(#v)"/>`
  return filter(s, <>
    <feColorMatrix type="saturate" values="0" result="mono" />
    <feOffset dx={-3 * unit(s)} />
    <feColorMatrix values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="red" />
    <feOffset in="mono" dx={3 * unit(s)} />
    <feColorMatrix values="0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0" />
    <feBlend in2="red" mode="screen" result="split" />
    <feColorMatrix in="mono" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0" result="inverse" />
    {field(s, vignette, 'ends')}
    <feTurbulence type="fractalNoise" baseFrequency={`${6 / width} ${10 / height}`} numOctaves={3} seed="41" />
    <feDisplacementMap in="ends" scale={0.31 * height} xChannelSelector="R" yChannelSelector="G" result="rough" />
    <feComposite in="inverse" in2="rough" operator="in" />
    <feComposite in2="split" operator="over" />
  </>)
}

function glass(s: Sample) {
  const t = s.progress * 90
  if (t >= 49) return null
  const shift = [43, 36, 23, 2, -20, -34, -41, -45, -46, -44, -44, -42, -40, -37, -35, -32, -28, -25, -21, -17, -11, -7, 9, 15, 20, 24, 28, 31, 34, 37, 39, 42, 43, 44, 45, 45]
  const pitch = s.width / 20
  const stops = shift.map((x, i) => `<stop offset="${i / 36}" stop-color="rgb(${channel(x / 94)},128,0)"/>`).join('')
  const map = `<linearGradient id="ribs" gradientUnits="userSpaceOnUse" x2="${pitch}" spreadMethod="repeat">${stops}</linearGradient><rect width="100%" height="100%" fill="url(#ribs)"/>`
  return t < 39 ? filter(s, <>
    <feGaussianBlur stdDeviation={1.35 * unit(s)} edgeMode="duplicate" result="soft" />
    {warp(s, map, pitch * 94 / 36, 'soft', 'glass')}
    <feComposite in="glass" in2="SourceGraphic" operator="over" />
  </>) : null
}

function camera(s: Sample) {
  const t = s.progress * 90
  if (t >= 53) return null
  const zoom = curve(t, [0, 3.2], [3, 3.26], [7, 3.38], [9, 3.1], [11, 2.715], [14, 2.157], [17, 1.79], [20, 1.487], [24, 1.196], [26, 1.08], [28, .991], [30, .925], [32, .9], [34, .914], [36, .946], [38, .982], [40, 1])
  const x = curve(t, [0, 21.15], [3, 24.5], [6, 39.1], [9, 54.6], [11, 61.5], [12, 60.8], [14, 50.8], [17, 28.8], [20, 5.2], [22, -7.3], [24, -14.9], [26, -17.9], [28, -16.1], [30, -12], [33, -4.35], [36, -.48], [38, 0]) / 180
  const y = curve(t, [0, -95.5], [3, -96.1], [6, -89.45], [8, -82.6], [10, -70.9], [12, -57.63], [14, -51.67], [18, -50], [20, -46.34], [22, -39.45], [26, -18.1], [28, -8.6], [30, -1.6], [32, 1.46], [33, 1.53], [37, 0]) / 320
  const light = curve(t, [0, .216], [3, .498], [5, .819], [6, 1.105], [8, 1.98], [9, 2.28], [10, 2.22], [11, 2.03], [13, 1.51], [15, 1.14], [17, 1], [36, 1], [37, .93], [39, .645], [41, .538], [42, .725], [43, 1.3], [44, 1.645], [45, 1.625], [47, 1.483], [50, 1.138], [52, 1.01], [53, 1])
  const blur = curve(t, [0, 8], [3, 6], [6, 12], [11, 5.5], [13, 11.5], [18, 15], [22, 12.4], [28, 7.7], [33, 3.35], [37, 2.3], [40, 0], [42, 7.7], [44, 14], [46, 11], [48, 4.4], [50, 1.4], [53, 0]) * unit(s)
  return filter(s, <>
    {t < 40 && remap(s, zoom, x, y)}
    <feGaussianBlur stdDeviation={t < 41 ? `${blur * zoom} ${blur * zoom * .54}` : `${blur * .32} ${blur * 1.3}`} edgeMode="duplicate" />
    <feComponentTransfer><feFuncR type="linear" slope={light} /><feFuncG type="linear" slope={light} /><feFuncB type="linear" slope={light} /></feComponentTransfer>
  </>)
}

function spotColor(s: Sample) {
  const frames = [
    [0, 142, 494, 228, 1, -0.14, 0, 0, 0, 0.96, 0, 0.12, -0.24, 0.19, 0.94, 0.06],
    [450, 432, 244, 414, 1.23, -0.32, -0.1, -0.03, 0.15, 0.7, 0, -0.025, -0.23, 0.11, 0.89, 0.21],
    [24, 824, 486, 198, 1.24, -0.38, 0, -0.03, 0.38, 0.55, 0, 0.12, 0.12, 0, 0.78, 0.24],
    [376, 846, 292, 292, 1.1, -0.21, 0, 0.15, 0.2, 0.65, 0, 0.09, 0.14, 0.15, 0.55, -0.04],
    [190, 242, 340, 340, 1.1, 0.07, -0.18, 0.06, 0.08, 0.85, 0.05, 0.12, -0.19, 0.13, 1.02, 0]
  ]
  const beat = Math.max(0, Math.floor((s.time * 30 - .9999) / 15))
  const [x, y, w, h, ...color] = frames[beat % frames.length]
  return filter(s, <>
    <feColorMatrix type="saturate" values="0" />
    {curves('.043 .047 .071 .102 .149 .20 .255 .314 .36 .399 .423 .438 .454 .462 .47 .481 .486', undefined, undefined, 'gray')}
    {matrix(color, 'SourceGraphic', 'accent')}
    {mask(s, `<rect x="${x / 7.2}%" y="${y / 12.8}%" width="${w / 7.2}%" height="${h / 12.8}%" fill="white"/>`, 'accent', 'gray')}
  </>)
}

function player(s: Sample) {
  const side = Math.min(s.width * 0.91, s.height * 0.512)
  return filter(s, <>
    <feGaussianBlur stdDeviation={unit(s) * 23} edgeMode="duplicate" />
    <feComponentTransfer result="dim"><feFuncR type="linear" slope=".46" /><feFuncG type="linear" slope=".46" /><feFuncB type="linear" slope=".46" /></feComponentTransfer>
    {mask(s, `<rect x="${(s.width - side) / 2}" y="${s.height * 0.353 - side / 2}" width="${side}" height="${side}" fill="white"/>`, 'SourceGraphic', 'dim')}
  </>)
}

function roundScreen(s: Sample) {
  const t = s.progress * 90
  const pitch = Math.min(s.width, s.height)
  const radius = pitch * curve(t, [0, .033], [4, .034], [5, .057], [6, .135], [8, .21], [9, .34], [10, .431], [11, .48], [13, .508], [50, .508], [52, .496], [53, .477], [54, .416], [55, .32], [56, .242], [58, .085], [59, .034], [65, .026], [67, .09], [68, .128], [69, .214], [70, .35], [71, .435], [72, .46], [73, .504], [76, .555], [82, .567], [89, .621])
  const offset = curve(t, [0, 0], [59, 0], [67, -.193], [69, -.13], [73, -.0025], [79, .1885], [80, .1975])
  const vertical = s.height >= s.width
  const zoom = curve(t, [82, 1], [83, 1.032], [86, 1.185], [89, 1.325])
  const copies = Math.ceil(Math.max(s.height, s.width) / pitch / 2)
  const positions = indices(copies * 2 + 1).map(i => i - copies)
  const source = zoom > 1 ? 'closeup' : 'SourceGraphic'
  const shift = pitch * offset * zoom
  return filter(s, <>
    {zoom > 1 && remap(s, zoom, 0, 0, 'SourceGraphic', source)}
    <feFlood floodColor="black" result="black" />
    {positions.map(i => <feOffset key={i} in={source} dx={vertical ? 0 : i * pitch + shift} dy={vertical ? i * pitch + shift : 0} result={`tile${i}`} />)}
    {positions.map(i => {
      const cx = s.width / 2 + (vertical ? 0 : i * pitch)
      const cy = s.height / 2 + (vertical ? i * pitch : 0)
      // Keep the seams fixed even when the opening grows wider than one tile.
      const box = `<rect x="${cx - pitch / 2}" y="${cy - pitch / 2}" width="${pitch}" height="${pitch}"/>`
      return field(s, `<clipPath id="cell">${box}</clipPath><circle clip-path="url(#cell)" fill="white" cx="${cx}" cy="${cy}" r="${radius}"/>`, `circle${i}`)
    })}
    {positions.map(i => <feComposite key={i} in={`tile${i}`} in2={`circle${i}`} operator="in" result={`cut${i}`} />)}
    <feMerge><feMergeNode in="black" />{positions.map(i => <feMergeNode key={i} in={`cut${i}`} />)}</feMerge>
  </>)
}

function softBubbles(s: Sample) {
  return filter(s, <>
    <feGaussianBlur stdDeviation={8.5 * unit(s)} edgeMode="duplicate" />
    <feComposite in2="SourceGraphic" operator="arithmetic" k2=".52" k3=".48" />
    {curves('.01 .18 .335 .465 .57 .66 .72 .76 .78')}
  </>)
}

function blueFilm(s: Sample) {
  return filter(s, <>
    <feGaussianBlur stdDeviation={7 * unit(s)} edgeMode="duplicate" />
    <feComposite in2="SourceGraphic" operator="arithmetic" k2=".27" k3=".73" result="soft" />
    {matrix([1.1, -0.26, 0.08, 0, 0.23, 0.66, 0.11, 0, 0.35, 0.03, 0.62, 0.068], 'soft')}
    {curves('.015 .072 .15 .24 .38 .58 .76 .84 .86', '.015 .08 .17 .27 .43 .64 .84 .91 .93', '.015 .105 .22 .34 .52 .73 .9 .96 .97')}
  </>)
}

function reflection(s: Sample) {
  const { width, height, time } = s
  const water = 0.652
  const scale = height * 0.88
  // Offset halfway down first so that the vertical ramp fits in a single color channel.
  const stops = indices(161).map(i => {
    const u = i / 160
    const a = wave(time, 2 / 3, 6.5 * Math.sqrt(u))
    const b = wave(time, -4 / 3, 3.7 * u)
    const dx = (0.009 + 0.018 * u) * width * (a + b * 0.49)
    const dy = (1 - water) * (1 - 2 * u) * height + height * (0.059 * b + 0.024 * a) * Math.min(1, u * 8)
    return `<stop offset="${u}" stop-color="rgb(${channel(dx / scale)},${channel(dy / scale)},0)"/>`
  }).join('')
  const map = `<linearGradient id="waves" x2="0" y2="1">${stops}</linearGradient><rect y="65.2%" width="100%" height="34.8%" fill="url(#waves)"/>`
  return filter(s, <>
    <feGaussianBlur stdDeviation={`${unit(s) * 3} ${unit(s) * 2}`} edgeMode="duplicate" />
    <feOffset dy={(1 - water) * height} result="down" />
    {warp(s, map, scale, 'down', 'reflection')}
    {matrix([0.79, 0, 0, 0.025, 0, 0.84, 0, 0.027, 0, 0, 0.95, 0.06], 'reflection', 'pool')}
    {mask(s, '<rect y="65.2%" width="100%" height="34.8%" fill="white"/>', 'pool', 'SourceGraphic')}
  </>)
}

function postage(s: Sample) {
  return filter(s, <>
    <feGaussianBlur stdDeviation={20 * unit(s)} edgeMode="duplicate" result="back" />
    {remap(s, 0.763, 0, 0, 'SourceGraphic', 'small')}
    {mask(s, '<rect x="14.8%" y="14.75%" width="70.5%" height="70.8%" fill="white"/>', 'small', 'back')}
  </>)
}

// Only the ascending rows of squares rotate. The gradient vector of each channel is one row
// of the inverse rotation matrix, so corners sample the adjacent picture rather than painted tiles.
function rotatingTiles(s: Sample) {
  const side = Math.min(s.width, s.height) / 7
  const rows = [[0, 3, 5, 6], [0, 2, 3, 6], [2, 4, 5, 6], [1, 2], [0, 1, 2, 4, 5]]
  const scale = 2.5 * side
  const tiles = rows.map((cols, row) => {
    const age = s.progress * 90 - 13 - row * 15
    if (age <= 0) return ''
    return cols.map(col => {
      const p = clamp01(age / (24 + noise(col, row) * 14))
      const angle = (noise(row, col + 10) > 0.5 ? 1 : -1) * TAU * p
      const a = Math.cos(angle) - 1
      const b = Math.sin(angle)
      const x = col * side + (s.width - 7 * side) / 2
      const y = s.height - (row + 1) * side
      const grad = (red: boolean, u: number, v: number) => {
        const id = `r${row}c${col}${red ? 'x' : 'y'}`
        const length = Math.hypot(u, v) || 1
        const dx = u / length * 0.5
        const dy = v / length * 0.5
        const tone = (sign: number) => {
          const c = channel(sign * length * side * 0.5 / scale)
          return `rgb(${red ? c : 0},${red ? 0 : c},0)`
        }
        return `<linearGradient id="${id}" x1="${.5 - dx}" y1="${.5 - dy}" x2="${.5 + dx}" y2="${.5 + dy}"><stop stop-color="${tone(-1)}"/><stop offset="1" stop-color="${tone(1)}"/></linearGradient><rect x="${x}" y="${y}" width="${side}" height="${side}" fill="url(#${id})" ${red ? '' : 'style="mix-blend-mode:screen"'}/>`
      }
      return p >= 1 ? '' : grad(true, a, -b) + grad(false, b, a)
    }).join('')
  }).join('')
  return tiles ? filter(s, <>{warp(s, neutral + tiles, scale)}<feComposite in2="SourceGraphic" operator="over" /></>) : null
}

function autumn(s: Sample) {
  const f = ramp(s.progress, 0.297, 0.5)
  return filter(s, <>
    <feColorMatrix type="saturate" values="1.23" result="spring" />
    {matrix([0.31, 0.9, -0.24, 0.06, 0.05, 0.73, 0.16, 0.026, 0.15, -0.23, 1.04, -0.026])}
    {curves('0 .18 .32 .48 .63 .73 .81 .87 .94', '0 .14 .28 .42 .54 .65 .76 .85 .95', '0 .11 .24 .39 .53 .65 .76 .87 .96')}
    <feComposite in2="spring" operator="arithmetic" k2={f} k3={1 - f} />
  </>)
}

function tornPaper(s: Sample) {
  const edge = (bottom: boolean, lip: boolean) => {
    const path = indices(181).map(i => {
      const y = (bottom ? 42 : 31) + 8 * wave(i, 0.007, bottom ? 0.48 : -0.2) + 3 * wave(i, 0.046) + 8 * noise(i, bottom ? 44 : 45)
      return `L${i * 4} ${y + (lip ? 7 + noise(i, 46) * 4 : 0)}`
    }).join(' ')
    return `M0 0 ${path} V0Z`
  }
  return stage(s, [false, true].map(bottom => <g key={String(bottom)} transform={bottom ? 'translate(0 1280) scale(1 -1)' : undefined}>
    <path d={edge(bottom, true)} fill="#fffdf7" />
    <path d={edge(bottom, false)} fill="#6577d3" />
    <path d={bottom ? 'M36 -7L63 33L69 -8M231 0l10 44 11 -52M478 -4l9 28 14 -33M630 6q8 17 11 -9' : 'M68 -12L80 12L89 -7M209 -12Q242 33 242 -8M468 -9L485 32L501 -10M658 -4L642 9'} stroke="#fff" strokeWidth="11" fill="none" strokeLinejoin="round" />
  </g>))
}

function blossoms(s: Sample) {
  const { uid, time, width, height } = s
  const flowers = [[.25, .25, 125, .19], [.72, .06, 85, .44], [.72, .53, 138, .7], [.94, .2, 68, .03], [.2, .31, 80, .88], [.86, -.07, 122, .36], [.04, .04, 89, .48], [.98, .49, 102, .69]]
  return <>
    {tint(s, 'radial-gradient(ellipse at 51% 54%, transparent 30%, #ffb7bf33 81%, #ffccd38c), linear-gradient(#ff9aab0d,#ff99a326)', 0.91, 'screen')}
    {stage(s, <>
      <defs>
        <linearGradient id={`${uid}-petal`} x2="0" y2="1"><stop stopColor="#fff7f7" /><stop offset=".55" stopColor="#f6c0ca" /><stop offset="1" stopColor="#d97e91" /></linearGradient>
        <g id={`${uid}-bloom`}>
          {indices(5).map(i => <path key={i} transform={`rotate(${i * 72})`} fill={`url(#${uid}-petal)`} d="M0 2C-28 -13 -18 -52 -6 -48L0 -42L6 -48C24 -50 26 -15 0 2Z" />)}
          {indices(9).map(i => <path key={i} transform={`rotate(${i * 40})`} d="M0 0L2 -12" stroke="#fff0c7" strokeWidth="1.6" strokeLinecap="round" />)}
          <circle r="5" fill="#f6ae76" />
        </g>
      </defs>
      {flowers.map(([x, y, size, peak], i) => {
        const age = fract(time / 3 - peak + 0.5) - 0.5
        const reveal = Math.max(0, 1 - Math.abs(age) * 3.35)
        const radius = size * unit(s) * Math.sqrt(reveal) / 100
        return <use key={i} href={`#${uid}-bloom`} opacity={reveal * .95} transform={`translate(${(x + .045 * wave(age, 1.4, i * .3)) * width} ${(y + age * .44) * height}) rotate(${i * 49 + age * 95}) scale(${radius})`} />
      })}
      {indices(15).map(i => <ellipse key={i} cx={width * fract(noise(i, 20) - .035 * time)} cy={height * fract(noise(i, 21) + .09 * time)} rx={unit(s) * (5 + 8 * noise(i, 22))} ry={unit(s) * 6} fill="#ffced7" opacity={.2 + .2 * wave(time, .4, i * .48)} />)}
    </>, 'pixels')}
  </>
}

function countdown(s: Sample) {
  const t = 90 * s.progress
  const n = [0, 18, 39, 57, 77].filter(k => t >= k).length
  const age = t - [0, 18, 39, 57, 77][n - 1]
  const r = curve(age, [0, 0], [3, .38], [6, 1.12], [12, .96], [16, .83], [18, 0])
  return <>
    {stage(s, <g fill="white" opacity=".82">
      <rect x="58" y="78" width="605" height="1126" rx="43" fill="none" stroke="white" strokeWidth="4" strokeDasharray="68 554 68 1040" />
      <text x="79" y="117" fontFamily="sans-serif" fontWeight="bold" fontSize="22">REC</text><circle cx="135" cy="109" r="8" />
      <rect x="580" y="105" width="58" height="29" rx="9" fill="none" stroke="white" strokeWidth="3" /><path d="M643 115v10M589 110v19m9 -19v19m9 -19v19m9 -19v19m9 -19v19" stroke="white" strokeWidth="5" />
    </g>)}
    {stage(s, <text fill="white" opacity={.95 * clamp01(r * 2)} fontFamily="Arial, sans-serif" fontStyle="italic" fontSize="185" textAnchor="middle" y="64" transform={`scale(${r})`}>{6 - n}</text>, 'center')}
  </>
}

function windowLight(s: Sample) {
  return <>
    {tint(s, 'linear-gradient(74deg, transparent 67%, #1e17101a 84%, #100d0b55 100%), linear-gradient(169deg, transparent 21%, #100d103b 25%, transparent 29%), linear-gradient(88deg, transparent 11%, #18151247 22%, transparent 29%, transparent 73%, #17131444 81%, transparent 90%)', 1, 'multiply')}
    {tint(s, 'linear-gradient(87deg,#fff8d542, transparent 17%, transparent 23%, #fff9eb44 34%, #fffbe927 49%, #fffbeb4a 65%, transparent 82%,#fffde735)', .94, 'overlay')}
  </>
}

function rgbSplit(s: Sample) {
  const dx = unit(s) * 6 * s.strength
  return filter(s, <>
    <feOffset dx={-dx} result="left" />
    {matrix([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'left', 'red')}
    <feOffset in="SourceGraphic" dx={dx} result="right" />
    {matrix([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], 'right', 'blue')}
    {matrix([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0], 'SourceGraphic')}
    <feBlend in2="red" mode="screen" /><feBlend in2="blue" mode="screen" />
  </>)
}

function loading(s: Sample) {
  const t = s.progress * 90
  const f = Math.floor(t)
  const label = t < 59 ? '100%' : 'COMPLETE'
  const art = t < 18 ? <circle r="58" fill="none" stroke="currentColor" strokeWidth="39" strokeDasharray="286 78" transform={`rotate(${t * 22})`} />
    : t < 42 ? <>
      <rect x="-212" y="-19" width="424" height="38" fill="none" stroke="currentColor" strokeWidth="6" />
      <rect x="-210" y="-17" width={420 * ramp(t, 18, 40)} height="34" />
      <text y="51" fontSize="25" letterSpacing="12" textAnchor="middle">LOADING...</text>
    </> : label.split('').map((c, i) => {
      const gap = t < 59 ? 68 : 73
      const cut = t > 55 && t < 59 && i === 2 || t > 80 && t > 80 + Math.floor(noise(i, 41) * 11)
      return cut ? null : <text key={i} fontFamily="Arial, sans-serif" fontWeight="900" fontSize="133" x={(i - (label.length - 1) * .5) * gap} y="46" textAnchor="middle" textLength={gap} lengthAdjust="spacingAndGlyphs">{c}</text>
    })
  return <>
    {stage(s, ['#ff3355', '#41fcff', 'white'].map((stroke, i) => <path key={i} transform={`translate(${(i - 1) * 7} ${i * 3})`} d="M119 43H48V116M601 43H672V116M119 1230H48V1159M601 1230H672V1159" fill="none" stroke={stroke} strokeWidth="11" />))}
    {stage(s, <g fontFamily="monospace" fontWeight="bold">
      {['#ff183b', '#25fbfc', 'white'].map((color, i) => <g key={i} color={color} fill={color} opacity={i === 2 ? .96 : .87} transform={`translate(${[ -9, 9, 0 ][i] + (noise(f, i) - .5) * 6} ${i - 1})`}>{art}</g>)}
      {indices(5).map(i => <rect key={i} x={noise(f, i + 3) * 390 - 250} y={noise(f, i + 9) * 120 - 60} width={12 + noise(f, i + 16) * 85} height={2 + noise(f, i + 22) * 6} fill={i % 2 ? '#2dfbfc' : '#ff4981'} opacity=".45" />)}
    </g>, 'center')}
  </>
}

function glassFlare(s: Sample) {
  const t = s.progress * 90
  if (t >= 49) return null
  return <>
    {t < 39 && <div style={{ ...FILL, opacity: s.strength, background: 'linear-gradient(90deg,#ffffff0d,transparent 10% 60%,#ffffffaf 61%,#ffffff82 72%,#ffffff16) 0 0 / 5% 100%', mixBlendMode: 'screen' }} />}
    {t > 30 && tint(s, '#fff', curve(t, [30, 0], [34, .48], [38, .93], [39, .98], [49, 0]))}
  </>
}

const equations = ['A = ½ b·h', 'x²+y² = r²', 'aₙ = a₁ + nd', '∫ x² dx', 'x = −b ± √Δ', 'Σ aᵢ', 'sin α', 'P(A|B)', '√(a²+b²)', 'πr²', 'n!', 'Δt']
function calculation(s: Sample) {
  return stage(s, <g fill="white" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic">
    {indices(14).map(i => {
      const p = fract(s.time / 2.4 + noise(i, 42))
      const scale = .45 + 1.1 * p
      return <text key={i} x={360 + (noise(i, 43) - .5) * 760 * scale} y={640 + (noise(i, 44) - .5) * 1330 * scale} opacity={.75 * Math.sin(TAU * p / 2)} fontSize={(18 + noise(i, 45) * 30) * scale}>{equations[i % equations.length]}</text>
    })}
    {indices(4).map(i => {
      const p = fract(s.time / 2.4 + .86 - .25 * i)
      return p > .27 ? null : <text key={i} x="345" y={570 + 108 * wave(i, .32)} opacity={.81 * Math.sin(Math.PI * p / .27)} fontSize={46 + p * 232}>{equations[(i * 3) % equations.length]}</text>
    })}
  </g>)
}

function butterflies(s: Sample) {
  const { time, width, height, uid } = s
  return stage(s, <>
    <defs><path id={`${uid}-wing`} d="M0 1C8 -34 36 -51 49 -36C54 -19 40 -5 28 -2C45 11 33 31 24 33Q8 36 0 1Z" /></defs>
    <g fill="white" style={{ filter: `blur(${3 * unit(s)}px) drop-shadow(0 0 ${7 * unit(s)}px #fff)` }}>
      {indices(19).map(i => {
        const age = fract(noise(i, 13) + time * (.16 + .16 * noise(i, 19)))
        const x = width * fract(noise(i, 16) + .15 * wave(age, 1, i * .34))
        const y = height * (1.13 - 1.26 * age)
        const size = (i < 6 ? 1.05 + noise(i, 17) * .6 : .17 + noise(i, 17) * .35) * unit(s)
        const flap = .26 + .74 * Math.abs(wave(time, 2.3, noise(i, 18)))
        return <g key={i} opacity={i < 6 ? .98 : .65} transform={`translate(${x} ${y}) rotate(${55 * wave(age, 1.6, i * .23)}) scale(${size * flap} ${size})`}>
          <use href={`#${uid}-wing`} /><use href={`#${uid}-wing`} transform="scale(-1 1)" /><ellipse rx="4" ry="21" />
        </g>
      })}
    </g>
    {indices(46).map(i => <circle key={i} cx={width * noise(i, 31)} cy={height * fract(noise(i, 33) - .16 * time)} r={unit(s) * (1.5 + noise(i, 32) * 4)} opacity={.4 + .38 * wave(time, 1.7, noise(i, 34))} fill="white" />)}
  </>, 'pixels')
}

function grain(s: Sample, color: string, frequency: string, opacity: number, moving = false) {
  return stage(s, <>
    <defs><filter id={`${s.uid}-grain`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feTurbulence type="fractalNoise" numOctaves="3" baseFrequency={frequency} seed={moving ? 17 + Math.floor(12 * s.time) % 400 : 17} />
      <feColorMatrix values={color} />
    </filter></defs>
    <rect width="720" height="1280" filter={`url(#${s.uid}-grain)`} opacity={opacity} />
  </>)
}

function crease(s: Sample) {
  return <>
    {tint(s, 'linear-gradient(89deg,#ffffff2a, transparent 4%, #ffffff09 30%, transparent 84%,#ffffff42 85%, #ffffff0c 85.6%,transparent 86%),linear-gradient(178deg,#fff3, transparent 18%, transparent 59%, #ffffff25 62%,transparent 64%,#ffffff09 90%, #ffffff2a)', .8, 'screen')}
    {grain(s, '0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 3 0 0 0 -1.24', '.235 .24', .12)}
    {stage(s, <g stroke="#fff" fill="none" opacity=".47" strokeWidth="2">
      <path d="M612 0Q604 156 614 298L609 585L611 655L604 765L610 923L604 1053L603 1280M0 815L102 806L266 802L449 797L518 793L617 795L720 790" />
      <path d="M606 364L615 516L607 675M523 788L413 794L373 791L236 803M2 4L30 80L20 187M2 1101L4 1254L96 1277" strokeWidth="4" opacity=".51" />
    </g>)}
  </>
}

function embers(s: Sample) {
  return stage(s, <g fill="#ffa65b" style={{ filter: `drop-shadow(0 0 ${3 * unit(s)}px #ff661e)` }}>
    {indices(48).map(i => {
      const p = fract(noise(i, 8) + s.time * (.33 + .26 * noise(i, 9)))
      const r = unit(s) * (1.5 + 2.8 * noise(i, 12))
      const x = s.width * fract(noise(i, 11) + .12 * p + .019 * wave(p, 2, i))
      return <ellipse key={i} rx={r} ry={r * (1.5 + noise(i, 13))} transform={`translate(${x} ${s.height * (1 - p)}) rotate(20)`} opacity={ramp(s.time, 0, .18) * .77 * Math.sin(Math.PI * p) ** 2 * (.7 + .3 * wave(s.time, .4, .98))} />
    })}
  </g>, 'pixels')
}

function controls(s: Sample) {
  const u = Math.min(s.width / 720, s.height / 1280)
  return stage(s, <g transform={`translate(${s.width / 2} ${s.height * .83}) scale(${u})`} fill="white" fontFamily="Arial, sans-serif">
    <path d="M-332 -130H332" stroke="white" strokeWidth="3" opacity=".39" />
    <path d="M-332 -130H-204" stroke="white" strokeWidth="3" /><circle cx="-204" cy="-130" r="9" />
    <g fontSize="18" opacity=".86"><text x="-330" y="-148">00:38</text><text x="330" textAnchor="end" y="-148">03:17</text></g>
    <circle r="76" stroke="white" fill="none" strokeWidth="2" opacity=".64" />
    <rect x="-23" y="-33" width="16" height="66" rx="2" /><rect x="7" y="-33" width="16" height="66" rx="2" />
    {[-1, 1].map(i => <g key={i} transform={`scale(${i} 1)`}>
      <path d="M122 -21L144 -4V-21L172 0L144 21V4L122 21Z" />
      <path d="M247 -15Q263 -19 269 0T290 15M284 10L290 15L284 21M247 16Q264 16 270 0T290 -15M284 -21L290 -15L284 -9" fill="none" stroke="white" strokeWidth="3" opacity=".58" />
    </g>)}
  </g>, 'pixels')
}

function frost(s: Sample) {
  const t = s.progress * 90
  const ice = `${s.uid}-ice`
  return <>
    {tint(s, 'radial-gradient(ellipse 64% 61% at 53% 49%,#e1efff17 0%,#d9edff23 53%,#c7e9ff63 76%,#d9f3ffd6)', ramp(t, 0, 40), 'screen')}
    {tint(s, 'radial-gradient(ellipse 41% 37% at 0 49%, #f1ffffa8, transparent 84%)', ramp(t, 0, 21), 'screen')}
    {stage(s, <>
      <defs>
        <radialGradient id={`${ice}-fade`} r=".65"><stop offset=".42" stopColor="white" stopOpacity="0" /><stop offset="1" stopColor="white" /></radialGradient>
        <mask id={`${ice}-rim`}><rect width="720" height="1280" fill={`url(#${ice}-fade)`} /></mask>
        <filter id={ice} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".067 .049" numOctaves="5" seed="13" />
          <feColorMatrix values="0 0 0 0 .91 0 0 0 0 .98 0 0 0 0 1 4 1 0 0 -2.14" />
        </filter>
      </defs>
      <rect width="720" height="1280" mask={`url(#${ice}-rim)`} filter={`url(#${ice})`} opacity={.9 * ramp(t, 8, 42)} />
    </>)}
  </>
}

function spectrum(s: Sample) {
  const t = Math.min(s.progress * 3, 2.99999)
  const y = 50 + (Math.floor(t) % 2 ? 1 : -1) * (fract(t) - .5) * 125
  return <div style={{ ...FILL, opacity: s.strength, mixBlendMode: 'screen', background: 'linear-gradient(90deg,#4c28ff,#38f7ff 27%,#dfff48 54%,#ffce8f 72%,#ff5afd)', maskImage: `linear-gradient(transparent ${y - 4.9}%,#0009 ${y - 2.2}%,#000 ${y}%,#000a ${y + 1.8}%,transparent ${y + 4.4}%)` }} />
}

function blocks(s: Sample) {
  return stage(s, indices(20).map(i => {
    const k = i + 20 * Math.floor(s.time * (1.8 + noise(i, 6) * 1.8) + noise(i, 7))
    const side = 16.5 * unit(s)
    const color = `rgb(${[1, 2, 3].map(c => Math.round(noise(k, c) * 255)).join(',')})`
    return <rect key={i} x={noise(k, 4) * s.width - side / 2} y={noise(k, 5) * s.height - side / 2} width={side} height={side} fill={color} />
  }), 'pixels')
}

function warning(s: Sample) {
  const f = Math.floor(s.time * 30 + .001)
  const flash = [0, 0, 0, .22, .22, .72, .72, 1, 1, .78, .78, .31, .31, .08, .08][f % 15]
  return <>
    {tint(s, 'radial-gradient(ellipse at center,#e200000a 10%, #dd000027 48%,#ff000076 100%)', flash)}
    {stage(s, <g opacity={flash} transform={`scale(${.88 + .12 * flash})`}>
      <path d="M-24 -177Q0 -210 24 -177L222 167Q245 210 197 210H-197Q-245 210 -222 167Z" fill="#b70008" fillOpacity=".39" stroke="#df0000" strokeOpacity=".77" strokeWidth="25" strokeLinejoin="round" />
      <path d="M-24 -54C-29 -99 28 -99 24 -54L14 44C12 63 -12 63 -14 44Z" fill="#ffdb19" /><circle cy="114" r="28" fill="#ffdb19" />
    </g>, 'center')}
  </>
}

// The card pitches about the horizontal centre: the receding edge narrows while the near edge clips.
function flip(s: Sample) {
  const t = s.progress * 90
  if (t <= 28 || t >= 50) return null
  const angle = (t < 38.7 ? 1 : -1) * 88 * ramp(t, t < 38.7 ? 28 : 50, 38.7) ** 2.15 * s.strength
  return { css: 'none', transform: `perspective(${s.height * .79}px) rotateX(${angle}deg)` }
}

function flipMatte(s: Sample) {
  const t = s.progress * 90
  if (t <= 28 || t >= 50) return null
  const a = (t < 38.7 ? 1 : -1) * 88 * ramp(t, t < 38.7 ? 28 : 50, 38.7) ** 2.15 * s.strength * TAU / 360
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const k = 1 / (1 - y * Math.sin(a) / 1.58)
    return `${360 + x * 360 * k} ${640 + y * 640 * Math.cos(a) * k}`
  })
  return stage(s, <path d={`M0 0H720V1280H0Z M${corners.join('L')}Z`} fillRule="evenodd" fill="white" />)
}

function clouds(s: Sample) {
  const id = `${s.uid}-cloud`
  const puffs = [[.84, .045, 1.24, .13], [.97, .17, 1.31, .2], [.03, .17, 1.16, .05], [.01, .48, 1.21, 0], [.94, .47, .93, .17], [.8, .78, 1.65, .09], [.09, .9, 1.79, .2], [.28, 1.02, 1.4, .12]]
  return stage(s, <>
    <defs>
      <radialGradient id={id} cx=".35" cy=".12" r=".93"><stop stopColor="white" /><stop offset=".55" stopColor="#eee" /><stop offset=".9" stopColor="#c3c3c3" /><stop offset="1" stopColor="#aaa" /></radialGradient>
      <g id={`${id}-cluster`} fill={`url(#${id})`}>
        <ellipse rx="89" ry="37" cy="21" /><circle cx="-57" r="38" /><circle cx="50" cy="-7" r="43" /><circle cx="-10" cy="-12" r="57" />
        <ellipse rx="66" ry="31" cy="24" opacity=".6" />
      </g>
    </defs>
    {puffs.map(([x, y, size, delay], i) => {
      const approach = 1 - ramp(s.progress, delay, delay + .18)
      const cx = (x + Math.sign(x - .5) * approach * .38) * s.width
      const cy = (y + .019 * wave(s.time, .62, i * .24) + approach * (y - .55) * .41) * s.height
      return <use key={i} href={`#${id}-cluster`} transform={`translate(${cx} ${cy}) rotate(${wave(s.time, .28, i / 8) * 13}) scale(${size * unit(s)})`} />
    })}
  </>, 'pixels')
}

function matrixRain(s: Sample) {
  const t = s.progress * 90
  const step = Math.floor(s.time * 15)
  if (t < 4 || t >= 85) return null
  const down = curve(t, [4, 385], [11, 464], [22, 519], [33, 816], [45, 989], [56, 1110], [67, 1225], [81, 1342])
  const up = curve(t, [36, 528], [45, 328], [56, 195], [67, 57], [76, -168])
  return stage(s, <g fontFamily="monospace" fontWeight="bold" fontSize="16" style={{ filter: 'drop-shadow(0 0 4px #00fc61)' }}>
    {indices(96).map(i => {
      const rising = i >= 52
      const x = 720 * noise(i, 1) ** (rising ? 1.03 : .75)
      const extent = rising ? ramp(t, 36, 55) * ramp(t, 77, 65) : ramp(t, 4, 21) * ramp(t, 85, 60)
      if (!extent) return null
      const len = 6 + Math.floor(9 * noise(i, 3))
      const center = (rising ? up : down) + (noise(i, 2) - .5) * 326 + (x - 360) * (rising ? -.26 : .35)
      const top = center - len * 8
      if (top > 1280 || top < -len * 16) return null
      const string = indices(len).map(j => noise(i * 27 + j, step) < .5 ? '0' : '1').join('')
      return <g key={i} transform={`translate(${x} ${top})`} opacity={Math.min(.96, extent * 1.56) * (.59 + .41 * noise(i, 9))} fill={i % 4 ? '#00ff59' : '#00ffcb'}>
        <rect width="8" height={len * 16} opacity=".15" />
        <text x="4" y="0" style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>{string}</text>
      </g>
    })}
  </g>)
}

function crows(s: Sample) {
  const t = s.progress * 90
  const dusk = `${s.uid}-dusk`
  return stage(s, <>
    <defs>
      <linearGradient id={dusk} x2="0" y2="1"><stop stopColor="#1c1029" /><stop offset="1" stopColor="#522c6a" stopOpacity="0" /></linearGradient>
    </defs>
    <g opacity={ramp(t, 0, 23)}>
      <rect width="720" height="273" fill={`url(#${dusk})`} />
      {indices(61).map(i => <path key={i} d={`M${i * 12} 0v${92 + noise(i, 30) * 127}`} stroke={`url(#${dusk})`} strokeWidth={3 + noise(i, 4) * 5} />)}
    </g>
    {indices(3).map(i => {
      const x = 970 + 456 * i - 20.7 * t
      const y = 189 + 75 * wave(t, .026, i * .23)
      const flap = .85 * wave(Math.floor(t / 3), .27, i * .2)
      return <g key={i} transform={`translate(${x} ${y})`} fill="#211e25">
        <path d="M-50 2L-91 15L-55 20Q-35 48 11 32L67 19L56 11L74 4L18 -5Q-19 -53 -50 2Z" />
        <path d="M-1 12Q16 -102 53 -79L50 -65L63 -69L65 -54L78 -56Q77 -9 18 22Z" transform={`scale(1 ${flap})`} />
        <circle cx="-31" cy="-2" r="21" fill="white" /><circle cx="-34" cy="-2" r="7" fill="#201824" />
        <path d="M-18 33l2 9 -11 4M-1 35l2 9 -10 4" fill="none" stroke="#251a1c" strokeWidth="4" />
      </g>
    })}
  </>)
}

function pastel(s: Sample) {
  const id = `${s.uid}-pastel`
  return stage(s, <>
    <defs><linearGradient id={id} x1=".15" y1="1" x2=".69" y2="0"><stop stopColor="#fadce0" /><stop offset=".25" stopColor="#fbefaf" /><stop offset=".56" stopColor="#fff7d2" /><stop offset=".78" stopColor="#fbefb0" /><stop offset="1" stopColor="#fff1ec" /></linearGradient></defs>
    <path fillRule="evenodd" fill={`url(#${id})`} d="M0 0H720V1280H0Z M50 29H670Q694 29 694 53V1227Q694 1251 670 1251H50Q26 1251 26 1227V53Q26 29 50 29Z" />
  </>)
}

function stamp(s: Sample) {
  const id = `${s.uid}-perforation`
  return stage(s, <>
    <defs>
      <mask id={id}>
        <rect x="52" y="135" width="614" height="1011" fill="white" />
        <rect x="107" y="189" width="508" height="906" />
        {[52, 666].map(x => <path key={x} d={`M${x} 146v998`} fill="none" stroke="black" strokeWidth="31" strokeLinecap="round" strokeDasharray="1 44" />)}
        {[135, 1146].map(y => <path key={y} d={`M75 ${y}h575`} fill="none" stroke="black" strokeWidth="30" strokeLinecap="round" strokeDasharray="1 44" />)}
      </mask>
    </defs>
    <g style={{ filter: 'drop-shadow(3px 8px 8px #0006)' }}><rect width="720" height="1280" fill="#f8f7ed" mask={`url(#${id})`} /></g>
  </>)
}

const star = 'M0 -50L14 -16L49 -15L22 8L30 43L0 24L-30 43L-22 8L-49 -15L-14 -16Z'

function rating(s: Sample) {
  const p = curve(s.progress, [0, 0], [.105, 0], [.17, .66], [.22, 1.08], [.29, 1])
  if (!p) return null
  const u = Math.min(s.width / 720, s.height / 780)
  return stage(s, <g transform={`translate(${s.width / 2} ${s.height + 10}) scale(${u * p})`} strokeLinejoin="round">
    {indices(11).map(i => {
      const phase = fract(s.time * .77 + noise(i, 11))
      const x = (noise(i, 13) - .5) * 670
      return <path key={i} transform={`translate(${x} ${-70 - phase * 470}) rotate(${phase * 190 + i * 65}) scale(${.25 + .43 * noise(i, 12)})`} d={star} opacity={Math.sin(phase * Math.PI)} fill={i % 2 ? '#ffd840' : '#ff744e'} stroke="white" strokeWidth="5" />
    })}
    <path d="M-324 -3L-329 -81L-248 -68L-289 -161L-167 -120L-106 -222L-35 -160L26 -243L87 -165L177 -207L190 -115L302 -155L270 -70L337 -67L323 -3Z" fill="#ff9233" stroke="#ffcf58" strokeWidth="13" />
    <path d="M-294 -8L-311 -100L-190 -89L-101 -194L-21 -105L133 -185L161 -90L299 -114L267 -9Z" fill="#ec4f42" />
    <path d="M-243 -10Q-200 -125 -149 -113Q-121 -156 -68 -121Q14 -176 80 -111Q179 -159 196 -91L260 -8Z" fill="#fff9e7" stroke="#87c8db" strokeWidth="9" />
    {indices(5).map(i => <g key={i} transform={`translate(${(i - 2) * 111} ${-109 + 12 * (i - 2) ** 2 + 6 * wave(s.time, 2, i * .13)}) rotate(${(i - 2) * 9}) scale(${i === 2 ? 1.53 : 1.12})`}>
      <path d={star} fill="#ffbc21" stroke="white" strokeWidth="13" />
      <path d={star} fill="#ffdb4d" stroke="#ed7a26" strokeWidth="5" />
      <path d="M-33 -10L-10 -11L-1 -34" stroke="white" strokeWidth="5" fill="none" strokeLinecap="round" />
    </g>)}
  </g>, 'pixels')
}

function flames(s: Sample) {
  const t = Math.floor(s.time * 12) / 12
  const swirl = 'M-87 0C-80 55 -31 40 -56 105C-28 99 -12 83 -16 65C22 113 -31 137 -25 186C-2 148 41 144 44 96C46 66 20 55 45 31Q54 62 77 65L85 0Z'
  return stage(s, <g style={{ filter: 'drop-shadow(0 0 8px #ff5618)' }}>
    {[0, 1].map(k => <g key={k} transform={k ? 'translate(720 1280) rotate(180)' : undefined}>
      <path d="M0 0H720V49Q665 24 619 57T487 55T321 42T183 64T0 55Z" fill="#ff4b01" />
      {indices(7).map(i => {
        const seed = i + k * 11
        const h = .51 + .8 * noise(seed, 56) + .28 * wave(t, 1.5, noise(seed, 57))
        const x = i * 120 + 30 * wave(t, 1, noise(seed, 58))
        return <g key={i} transform={`translate(${x} -9) skewX(${16 * wave(t, 1.2, seed * .24)}) scale(1 ${h})`}>
          <path d={swirl} fill="#f63b00" /><path d={swirl} fill="#ff8a00" transform="scale(.88 .81)" /><path d={swirl} fill="#ffff91" transform="scale(.76 .64)" />
          <path d="M-21 198Q-67 216 -42 251Q-48 231 -26 219Z" fill="#ff6a00" opacity={.5 + .5 * wave(t, 1.3, seed * .23)} />
        </g>
      })}
      <g transform={`translate(720 ${385 + 79 * wave(t, 1.1, k * .4)}) rotate(83) scale(.8 .53)`}>
        <path d={swirl} fill="#fa4c02" /><path d={swirl} fill="#ffdd30" transform="scale(.75)" /><path d={swirl} fill="#ffffad" transform="scale(.58)" />
      </g>
      {indices(16).map(i => {
        const p = fract(.74 * t + noise(i, k + 51))
        const x = (i % 2 ? 720 : 0) + (i % 2 ? -1 : 1) * (15 + noise(i, k + 71) * 101)
        return <ellipse key={i} cx={x} cy={160 + p * 353} rx={2 + noise(i, 17) * 6} ry={7 + noise(i, 18) * 11} fill={i % 3 ? '#ff8500' : '#fff176'} opacity={Math.sin(p * Math.PI)} />
      })}
    </g>)}
  </g>)
}

function carWindow(s: Sample) {
  const id = `${s.uid}-trim`
  return stage(s, <>
    <defs><linearGradient id={id} x2="1" y2=".35"><stop stopColor="#626362" /><stop offset=".18" stopColor="#131313" /><stop offset=".78" stopColor="#08080b" /><stop offset="1" stopColor="#4e4e50" /></linearGradient></defs>
    <path d="M0 0H720V1280H0Z M128 55H592Q669 55 669 132V1068Q669 1144 592 1144H128Q51 1144 51 1068V132Q51 55 128 55Z" fillRule="evenodd" fill="black" />
    <rect x="57" y="60" width="606" height="1079" rx="68" fill="none" stroke={`url(#${id})`} strokeWidth="12" />
    <rect x="62" y="66" width="596" height="1068" rx="63" fill="none" stroke="#000" strokeWidth="6" opacity=".78" />
    <rect x="65" y="69" width="590" height="1062" rx="61" fill="none" stroke="#000" strokeWidth="11" opacity=".43" style={{ filter: 'blur(5px)' }} />
  </>)
}

// Alternate two- and three-frame holds. The centred beats also change the line density.
const sprintBeats = [0, 3, 6, 8, 11, 13, 15, 18, 21, 23, 26, 28, 30, 33, 36, 38, 41, 43, 45, 48, 51, 53, 56, 58, 60, 63, 66, 68, 71, 73]
function sprintTick(s: Sample) {
  const f = Math.floor(s.time * 30 + .0001)
  return 30 * Math.floor(f / 75) + sprintBeats.filter(b => b <= f % 75).length - 1
}
function dash(s: Sample) {
  const pos = [[1, -1], [1, 1], [-1, 1], [-1, -1], [0, 0], [-1, -1], [-1, 1], [1, 1], [1, -1], [0, 0]]
  const [x, y] = pos[sprintTick(s) % pos.length]
  return { css: 'none', transform: `translate(${x * s.strength * .69}%,${y * s.strength * .695}%)` }
}

function speedLines(s: Sample) {
  const frame = sprintTick(s)
  const count = Math.round(130 * curve(frame, [0, 1], [4, .77], [9, 1.32], [14, .86], [19, 1.06], [24, .96], [29, 1.04]))
  return stage(s, <g fill="black">
    {indices(count).map(i => {
      const k = frame * 197 + i
      const angle = (i + noise(k, 21)) / count * TAU
      const x = Math.sin(angle)
      const y = Math.cos(angle)
      const r = Math.min(360 / Math.max(.01, Math.abs(x)), 640 / Math.max(.01, Math.abs(y)))
      const start = r * (.53 + .32 * noise(k, 22))
      const width = (2.8 + noise(k, 23) ** 3 * 16) * r / 480
      return <path key={i} transform={`translate(360 640) rotate(${-angle * 360 / TAU})`} d={`M0 ${start}L${width} ${r + 22}H${-width * .68}Z`} opacity={.27 + .72 * noise(k, 24)} />
    })}
  </g>)
}

function starburst(s: Sample) {
  const t = (s.time * 30) % 55.5
  if (t < 1 || t >= 24) return null
  const reveal = curve(t, [1, 0], [3, .83], [5, 1], [7, .82], [10, .27], [15, .11], [24, 0])
  const halo = `${s.uid}-halo`
  return stage(s, <>
    <defs><radialGradient id={halo}><stop stopColor="white" /><stop offset=".32" stopColor="#ffffaf" stopOpacity=".92" /><stop offset="1" stopColor="#fff981" stopOpacity="0" /></radialGradient></defs>
    {indices(57).map(i => {
      const angle = TAU * noise(i, 1)
      const dist = (57 + 335 * noise(i, 2)) * Math.min(2.1, .18 + .16 * t)
      const radius = (i < 16 ? 60 + 54 * noise(i, 3) : 9 + 21 * noise(i, 3)) * (.65 + reveal * .42)
      return <g key={i} opacity={reveal} transform={`rotate(${angle * 360 / TAU}) translate(${dist} 0) scale(${radius / 100})`}>
        <circle r="103" fill={`url(#${halo})`} />
        <path d="M-93 0Q-9 -6 0 -48Q6 -8 81 0Q12 10 0 48Q-9 7 -93 0Z" fill="#ffffed" />
      </g>
    })}
  </>, 'center')
}

function lanterns(s: Sample) {
  const id = `${s.uid}-paper`
  return stage(s, <>
    <defs>
      <radialGradient id={id} cx=".48" cy=".72" r=".8"><stop stopColor="#fff7aa" /><stop offset=".35" stopColor="#f3ab3d" /><stop offset=".75" stopColor="#c45819" /><stop offset="1" stopColor="#85351d" /></radialGradient>
      <g id={`${id}-light`}>
        <path d="M-18 -16Q0 -28 18 -16L15 13Q0 25 -15 13Z" fill={`url(#${id})`} />
        <path d="M-17 -15L-5 -11L17 -15M-5 -11L-4 16" stroke="#ffde86" strokeWidth="1.4" opacity=".56" fill="none" />
        <ellipse cy="13" rx="13" ry="4.5" fill="#ad521e" /><ellipse cy="10" rx="3.5" ry="6" fill="#fffada" />
      </g>
    </defs>
    <g style={{ filter: `drop-shadow(0 0 ${3.4 * unit(s)}px #ffaf54)` }}>
      {indices(16).map(i => {
        const p = fract(s.time / 2.4 + noise(i, 22))
        const x = fract(noise(i, 21) + .08 * wave(p, 1, noise(i, 19)))
        const y = .78 - p * .95
        const size = (i < 3 ? 1.71 : .43 + noise(i, 23) * .54) * unit(s)
        return <use key={i} href={`#${id}-light`} transform={`translate(${s.width * x} ${s.height * y}) rotate(${22 * wave(p, 1.3, noise(i, 28))}) scale(${size})`} opacity={Math.sin(Math.PI * p) * .83} />
      })}
    </g>
  </>, 'pixels')
}

function lasers(s: Sample) {
  // Stationary beams switch in short groups, with unlit beats in between.
  const beams = [[148, 0, 5, 1280], [230, 0, 429, 1280], [834, 0, 541, 1280], [563, 0, 604, 1280], [179, 0, 570, 1280], [756, 0, 0, 1280], [211, 0, -90, 1280], [195, 0, 914, 1280]]
  const beats = ['012', '0123', '13', '', '', '4', '', '', '012', '036', '', '012', '134', '', '', '', '', '5', '036', '', '13', '134', '6', '5', '', '', '', '', '27', '', '', '13', '134', '', '5', '5', '67', '', '', '', '045', '', '057', '036', '27']
  const index = Math.floor(s.time * 15) % beats.length
  if (!beats[index]) return null
  const color = index < 17 ? '#fffbe0' : index < 33 ? '#ff6bfc' : '#79efff'
  return stage(s, <g stroke={color} style={{ filter: `drop-shadow(0 0 6px ${color})` }}>
    {beats[index].split('').map(n => {
      const [x1, y1, x2, y2] = beams[Number(n)]
      return <g key={n}><line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="12" opacity=".56" /><line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="5" stroke="white" /></g>
    })}
  </g>)
}

function iris(s: Sample) {
  const t = s.progress * 90
  if (t < 5) return null
  if (t > 71) return tint(s, '#000')
  const size = unit(s)
  const radius = curve(t, [5, Math.hypot(s.width, s.height) * .59 / size], [10, 602], [16, 412], [22, 304], [26, 279], [32, 278], [48, 260], [56, 145], [63, 52], [71, 0])
  const r = (d: number) => `${Math.max(0, radius + d) * size}px`
  return tint(s, `radial-gradient(circle at center, transparent ${r(-109)}, #08021428 ${r(-42)}, #0d022682 ${r(0)}, #0d0026c9 ${r(40)}, #060012ed ${r(94)}, #000 ${r(131)})`)
}

export const SCENE_B: Record<string, SceneRecipe> = {
  黑白线描: { english: 'Ink Contours', tags: ['素描', 'monochrome', 'edges'], filter: s => edges(s, false) },
  夕阳: {
    english: 'Sunset', tags: ['黄昏', '金色', 'warm'], filter: sunset,
    overlay: s => tint(s, 'linear-gradient(9deg, #1d0d24a1 6%,#160d2285 14%,transparent 23%),radial-gradient(ellipse 23% 82% at 7% 31%,#130e1f7a,transparent 84%),linear-gradient(169deg,#210e325c,transparent 19%)', 1, 'multiply')
  },
  撕纸涂鸦边框: { english: 'Torn Doodle Border', tags: ['纸张', '蓝色', 'paper'], overlay: tornPaper },
  春日樱花: { english: 'Spring Blossoms', tags: ['花朵', '粉色', 'sakura'], overlay: blossoms },
  圆形虚线放大镜: {
    english: 'Dashed Magnifier', tags: ['局部放大', 'lens'], filter: magnifier,
    overlay: s => stage(s, <circle r="192" fill="none" stroke="white" strokeWidth="6.6" strokeDasharray="23.5 8.25" strokeLinecap="round" />, 'center')
  },
  // The reference is a fixed shadow/midtone curve, not moving TV color bars.
  电视彩虹屏: {
    english: 'TV Rainbow Screen', tags: ['电视', 'tone curve'],
    filter: s => filter(s, curves('0 .045 .094 .149 .203 .258 .315 .375 .437 .499 .565 .633 .703 .776 .848 .924 .992'))
  },
  强锐化: {
    english: 'Strong Sharpen', tags: ['锐化', '清晰', 'unsharp mask'],
    filter: s => filter(s, <><feGaussianBlur stdDeviation={1.3 * unit(s)} edgeMode="duplicate" /><feComposite in2="SourceGraphic" operator="arithmetic" k2="-3" k3="4" /></>)
  },
  粒子放射: { english: 'Radial Rush', tags: ['镜像', '缩放', 'zoom blur'], filter: radialIntro },
  旋焦: {
    english: 'Spin Focus', tags: ['模糊', '旋转', 'spin blur'],
    filter: s => filter(s, motionBlur(s, .157 * (1 - Math.abs(2 * s.progress - 1)), true))
  },
  唱片封面: { english: 'Record Cover Countdown', tags: ['倒计时', '录制', 'countdown'], overlay: countdown },
  暗黑剪影: { english: 'Dark Negative', tags: ['负片', '色散', 'monochrome'], filter: negative },
  窗格光: { english: 'Window Light', tags: ['窗影', '光影', 'shadow'], overlay: windowLight },
  故障读条: { english: 'Glitch Loading', tags: ['加载', '进度条', 'rgb'], filter: rgbSplit, overlay: loading },
  长虹玻璃: { english: 'Fluted Glass', tags: ['折射', '纹理', 'ribbed'], filter: glass, overlay: glassFlare },
  S形运镜: { english: 'S-Curve Camera', tags: ['摇镜', '推拉', 'pan'], filter: camera },
  飞速计算: { english: 'Rapid Calculation', tags: ['数学', '公式', 'equations'], overlay: calculation },
  蝴蝶: { english: 'White Butterflies', tags: ['飞舞', '发光', 'wings'], overlay: butterflies },
  局部色彩: { english: 'Color Windows', tags: ['局部彩色', '黑白', 'spot color'], filter: spotColor },
  折痕: { english: 'Paper Creases', tags: ['纸纹', '折叠', 'folds'], overlay: crease },
  星火: { english: 'Embers', tags: ['火花', '微粒', 'sparks'], overlay: embers },
  油画纹理: {
    english: 'Oil Canvas', tags: ['笔触', '画布', 'paint'],
    filter: s => filter(s, <>
      {matrix([.96, .08, -.10, 0, 0, .9, 0, 0, 0, .19, .85, .02])}
      {curves('0 .17 .28 .39 .5 .58 .65 .71 .75', '0 .15 .26 .37 .46 .54 .61 .675 .72', '0 .16 .3 .43 .54 .64 .7 .76 .81')}
    </>),
    overlay: s => grain(s, '1.8 0 0 0 -.4 1.8 0 0 0 -.4 1.8 0 0 0 -.4 0 0 0 0 1', '.32 .15', .21)
  },
  播放器: { english: 'Music Player', tags: ['暂停', '进度条', 'music'], filter: player, overlay: controls },
  冰霜: { english: 'Frost', tags: ['冰冻', '冬天', 'ice'], overlay: frost },
  圆形分屏: { english: 'Circular Split Screen', tags: ['多屏', '圆形', 'repeater'], filter: roundScreen },
  彩虹气泡: { english: 'Bubble Haze', tags: ['柔焦', '朦胧', 'soft focus'], filter: softBubbles },
  扫描光条: {
    english: 'Spectrum Scanner', tags: ['彩虹', '扫描线', 'rainbow'], overlay: spectrum,
    filter: s => {
      const phase = Math.min(2, Math.floor(s.progress * 3))
      return filter(s, matrix([.71, 0, 0, .315, 0, .9, 0, [.017, .055, .107][phase], 0, 0, .93, phase === 2 ? -.018 : .026]))
    }
  },
  复古蓝调: {
    english: 'Vintage Blue', tags: ['蓝色', '冷色', 'film'], filter: blueFilm,
    overlay: s => tint(s, 'linear-gradient(90deg,#070918 0.55%,transparent 1.2% 99.1%,#060c17 99.8%)')
  },
  随机色块: { english: 'Random Color Blocks', tags: ['彩色', '像素', 'pixels'], overlay: blocks },
  失焦: { english: 'Defocus', tags: ['虚焦', '模糊', 'blur'], filter: s => ({ css: `blur(${6.6 * unit(s) * s.strength}px) contrast(${1 + .07 * s.strength}) brightness(${1 - .09 * s.strength})` }) },
  // 80–81 require a subject matte; neither can be reproduced by filtering the whole frame.
  预警: { english: 'Warning', tags: ['警报', '感叹号', 'alert'], overlay: warning },
  中轴旋转: { english: 'Horizontal Axis Flip', tags: ['翻转', '透视', 'perspective'], filter: flip, overlay: flipMatte },
  云朵绵绵: { english: 'Soft Clouds', tags: ['白云', '天空', 'sky'], overlay: clouds },
  数字矩阵: {
    english: 'Digital Matrix', tags: ['代码', '数字雨', 'code rain'], overlay: matrixRain,
    filter: s => ({ css: `brightness(${1 - .505 * s.strength * ramp(s.progress, 1, .9)})` })
  },
  边缘发光: { english: 'Edge Glow', tags: ['轮廓', '柔光', 'bloom'], filter: s => edges(s, true) },
  乌鸦飞过: { english: 'Passing Crows', tags: ['飞鸟', '尴尬', 'comic'], overlay: crows },
  粉黄渐变: { english: 'Pink and Yellow Frame', tags: ['渐变边框', 'pastel'], overlay: pastel },
  水波倒影: { english: 'Water Reflection', tags: ['镜像', '涟漪', 'ripples'], filter: reflection },
  邮票边框: { english: 'Postage Stamp', tags: ['齿孔', '相框', 'perforated'], filter: postage, overlay: stamp },
  五星好评: {
    english: 'Five-Star Rating', tags: ['星星', '贴纸', 'review'], overlay: rating,
    filter: s => filter(s, matrix([1.19, -.09, -.02, -.06, .06, 1.02, -.01, -.06, -.04, .16, .91, -.04]))
  },
  火光包围: { english: 'Flame Surround', tags: ['火焰', '边框', 'fire'], overlay: flames },
  车窗: { english: 'Car Window', tags: ['黑框', '圆角', 'frame'], overlay: carWindow },
  冲刺: { english: 'Sprint', tags: ['速度线', '抖动', 'speed lines'], filter: dash, overlay: speedLines },
  星光绽放: { english: 'Starburst', tags: ['闪光', '金色', 'sparkles'], overlay: starburst },
  孔明灯: { english: 'Sky Lanterns', tags: ['灯笼', '祈福', 'lantern'], overlay: lanterns },
  迪斯科: { english: 'Disco Lasers', tags: ['激光', '舞厅', 'beams'], overlay: lasers },
  变秋天: { english: 'Autumn Shift', tags: ['秋色', '金黄', 'foliage'], filter: autumn },
  旋转方块: { english: 'Rotating Tiles', tags: ['方格', '错位', 'blocks'], filter: rotatingTiles },
  全剧终: { english: 'Closing Iris', tags: ['片尾', '黑场', 'iris out'], overlay: iris }
}
