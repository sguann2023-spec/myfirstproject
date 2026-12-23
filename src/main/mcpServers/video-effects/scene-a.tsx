import type { Sample, SceneRecipe } from './recipe'
import { clamp01, FILL, fract, indices, noise, TAU, wave } from './visual'

type Art = ReturnType<NonNullable<SceneRecipe['overlay']>>
type Curve = readonly (readonly [number, number])[]
const unit = ({ width, height }: Sample) => Math.min(width, height) / 720
const ramp = (x: number, a: number, b: number) => clamp01((x - a) / (b - a))
const mix = (a: number, b: number, p: number) => a + (b - a) * p
function curve(x: number, keys: Curve) {
  for (let i = 1; i < keys.length; i++) {
    const [from, a] = keys[i - 1]
    const [to, b] = keys[i]
    if (x <= to) return mix(a, b, ramp(x, from, to))
  }
  return keys[keys.length - 1][1]
}

// All drawings are in design units, never in device pixels. The layer provides clip-local time.
function plate(s: Sample, children: Art, screen = false) {
  return <svg width="100%" height="100%" viewBox="0 0 720 1280" preserveAspectRatio="none"
    style={{ ...FILL, opacity: s.strength, mixBlendMode: screen ? 'screen' : 'normal' }}>{children}</svg>
}
function wash(s: Sample, background: string, alpha = 1, screen = false) {
  return <div style={{ ...FILL, background, opacity: s.strength * alpha, mixBlendMode: screen ? 'screen' : 'normal' }} />
}
function fx(s: Sample, nodes: Art, amount = s.strength) {
  return {
    css: `url(#${s.uid})`,
    definition: <filter id={s.uid} x={0} y={0} width={s.width} height={s.height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
      {nodes}
      {amount < 1 && <feComposite operator="arithmetic" in2="SourceGraphic" k2={amount} k3={1 - amount} />}
    </filter>
  }
}
const tone = (values: string, input = 'SourceGraphic', result = 'tone') =>
  <feColorMatrix in={input} type="matrix" values={`${values} 0 0 0 1 0`} result={result} />
const luma = '.299 .587 .114 0 0'
const gray = (input = 'SourceGraphic') => tone(`${luma} ${luma} ${luma}`, input, 'gray')
const soft = (amount: number | string, result = 'soft', input = 'SourceGraphic') =>
  <feGaussianBlur in={input} stdDeviation={amount} edgeMode="duplicate" result={result} />

// feImage inputs below contain only analytic masks or displacement vectors. SourceGraphic
// supplies every picture sample, including the repeated panels and the film-strip ends.
function vectorImage(s: Sample, content: string, result = 'map') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}" viewBox="0 0 720 1280" preserveAspectRatio="none">${content}</svg>`
  return <feImage href={`data:image/svg+xml,${encodeURIComponent(svg)}`} x={0} y={0} width={s.width} height={s.height} preserveAspectRatio="none" result={result} />
}
function displace(scale: number, input = 'SourceGraphic', result = 'shift') {
  return <feDisplacementMap in={input} in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" result={result} />
}
const rect = (fill: string) => `<rect width="720" height="1280" fill="${fill}"/>`
const byte = (n: number) => Math.round(clamp01(n) * 255)
function rampMap(name: string, x: boolean, from: number, to: number, period: number, start = 0) {
  const c = (value: number) => x ? `rgb(${byte(.5 + value)},0,0)` : `rgb(0,${byte(.5 + value)},0)`
  return `<linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="${x ? start : 0}" x2="${x ? start + period : 0}" y1="${x ? 0 : start}" y2="${x ? 0 : start + period}" spreadMethod="repeat"><stop stop-color="${c(from)}"/><stop offset="1" stop-color="${c(to)}"/></linearGradient>`
}
const xyMap = (x: string, y: string) => `${rect(`url(#${x})`)}<g style="mix-blend-mode:screen">${rect(`url(#${y})`)}</g>`

// A small computed vector field is enough for a smooth radial lens. Use a top-down BMP
// so identical samples produce identical vectors without a canvas or a resource fetch.
function lensMap(s: Sample, offset: (x: number, y: number, r: number) => [number, number]) {
  const n = 96
  const bytes = new Uint8Array(54 + 3 * n * n)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0x4d42, true)
  view.setUint32(2, bytes.length, true)
  view.setUint32(10, 54, true)
  view.setUint32(14, 40, true)
  view.setInt32(18, n, true)
  view.setInt32(22, -n, true)
  view.setUint16(26, 1, true)
  view.setUint16(28, 24, true)
  const fields: [number, number][] = []
  let peak = .001
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = ((i + .5) / n - .5) * s.width
      const y = ((j + .5) / n - .5) * s.height
      const [dx, dy] = offset(x, y, Math.hypot(x, y))
      peak = Math.max(peak, Math.abs(dx), Math.abs(dy))
      fields.push([dx, dy])
    }
  }
  fields.forEach(([dx, dy], i) => {
    bytes[55 + 3 * i] = byte(.5 + dy / (2 * peak))
    bytes[56 + 3 * i] = byte(.5 + dx / (2 * peak))
  })
  return fx(s, <>
    <feImage x={0} y={0} width={s.width} height={s.height} preserveAspectRatio="none" result="map"
      href={`data:image/bmp;base64,${btoa(String.fromCharCode(...bytes))}`} />
    {displace(2 * peak * s.strength)}
  </>, 1)
}
function fisheye(s: Sample) {
  const radius = Math.max(s.width, s.height) / 2
  return lensMap(s, (x, y, r) => {
    const q = (r / radius) ** 2
    const k = Math.min(0, -.496 + q * (.187 + q * (-.007 + .0175 * q)))
    return [x * k, y * k]
  })
}
function ripple(s: Sample) {
  const t = s.time
  if (t >= 1.12) return null
  const u = unit(s)
  return lensMap(s, (x, y, radius) => {
    const d = radius / u - t * 1660
    const ring = Math.exp(-((d / 165) ** 2)) + .32 * Math.exp(-(((d + 270) / 280) ** 2))
    const shift = 42 * u * Math.sin(d * .032) * ring * ramp(t, 1.12, .23) / Math.max(radius, u)
    return [x * shift, y * shift]
  })
}

function mosaic(s: Sample) {
  const cell = 1 + 47 * unit(s) * s.strength
  const size = 2 * cell
  const x = cell / s.width * 720
  const y = cell / s.height * 1280
  // The native grid is bottom-aligned with the first full row sampling near its lower edge.
  const map = `<defs>${rampMap('x', true, .25, -.25, x)}${rampMap('y', false, 5 / 12, -1 / 12, y, 1280 - y / 3)}</defs>${xyMap('x', 'y')}`
  return fx(s, <>{vectorImage(s, map)}{displace(size)}</>, 1)
}
function nineGrid(s: Sample) {
  const scale = Math.max(s.width, s.height) * 4 / 3
  const ax = s.width / scale
  const ay = s.height / scale
  // Each third has its own linear slope; a discontinuity at the seam resets sampling to zero.
  const defs = indices(3).map(i => rampMap(`x${i}`, true, -i * ax / 3, (2 - i) * ax / 3, 240, i * 240)
    + rampMap(`y${i}`, false, -i * ay / 3, (2 - i) * ay / 3, 1280 / 3, i * 1280 / 3)).join('')
  const columns = indices(3).map(i => `<rect x="${240 * i}" width="240" height="1280" fill="url(#x${i})"/>`).join('')
  const rows = indices(3).map(i => `<rect y="${1280 * i / 3}" width="720" height="${1280 / 3}" fill="url(#y${i})"/>`).join('')
  return fx(s, <>
    {soft(1.3 * unit(s))}
    {vectorImage(s, `<defs>${defs}</defs>${columns}<g style="mix-blend-mode:screen">${rows}</g>`)}
    {displace(scale, 'soft')}
  </>)
}
const panels = ['32,64 446,64 368,547 32,606', '462,64 688,64 688,490 384,544', '32,622 688,506 688,1216 32,1216']
function comicPanels(s: Sample) {
  const scale = Math.max(s.width * 1.04, s.height * .65)
  const w = s.width / scale
  const h = s.height / scale
  const defs = rampMap('lx', true, .13 * w, .33 * w, 720) + rampMap('ly', false, .09 * h, .29 * h, 1280)
    + rampMap('rx', true, -.5 * w, -.2 * w, 720) + rampMap('ry', false, .1 * h, .4 * h, 1280)
  const cropped = panels.slice(0, 2).map((points, i) => {
    const id = i ? 'r' : 'l'
    return `<clipPath id="${id}"><polygon points="${points}"/></clipPath><g clip-path="url(#${id})">${xyMap(`${id}x`, `${id}y`)}</g>`
  }).join('')
  return fx(s, <>
    {vectorImage(s, `<defs>${defs}</defs>${rect(`rgb(128,${byte(.5 - .28 * h)},0)`)}${cropped}`)}
    {displace(scale)}
  </>)
}
function gutters(s: Sample) {
  return plate(s, <>
    <path d={`M0 0H720V1280H0Z ${panels.map(p => `M${p}Z`).join(' ')}`} fill="white" fillRule="evenodd" />
    {panels.map(p => <polygon key={p} points={p} fill="none" stroke="#151515" strokeWidth={7} />)}
  </>)
}

function filmStrip(s: Sample) {
  const step = .82 * s.height
  return fx(s, <>
    {tone('.91 .02 -.01 0 .078  .02 .92 -.036 0 .05  .047 -.098 .788 0 .174')}
    <feOffset in="tone" dy={-step} result="previous" />
    <feOffset in="tone" dy={step} result="next" />
    <feMerge><feMergeNode in="tone" /><feMergeNode in="previous" /><feMergeNode in="next" /></feMerge>
  </>)
}
function sprockets(s: Sample) {
  const tick = Math.floor(s.time * 12)
  const left = 83 + 4 * wave(s.time, .8)
  const aperture = (y: number, bottom: number) => `M${left + 19} ${y}H640Q662 ${y} 662 ${y + 24}V${bottom - 12}Q662 ${bottom} 645 ${bottom}H${left + 13}Q${left} ${bottom} ${left} ${bottom - 18}V${y + 25}Q${left} ${y} ${left + 19} ${y}Z`
  return plate(s, <>
    <defs>
      <linearGradient id={`${s.uid}-stock`} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#10182b" /><stop offset=".47" stopColor="#090e14" /><stop offset=".52" stopColor="#010205" /><stop offset="1" stopColor="#050812" /></linearGradient>
      <radialGradient id={`${s.uid}-burn`} cx="0%" cy="100%" r="68%"><stop stopColor="#ff6438" stopOpacity={.52}/><stop offset="1" stopColor="#e0480a" stopOpacity={0}/></radialGradient>
    </defs>
    <rect width={720} height={1280} fill={`url(#${s.uid}-burn)`} opacity={.44 + .24 * wave(s.time, .7)} />
    <path fillRule="evenodd" fill={`url(#${s.uid}-stock)`} d={`M0 0H720V1280H0Z${aperture(-8, 224)}${aperture(237, 1043)}${aperture(1057, 1299)}`} />
    <path d="M32 0L32 555L75 558L76 0M32 574V1280H76V572" fill="#527381" opacity={.23 + .05 * wave(s.time, 2)} />
    <path d="M24 570L74 570M34 1141H73" stroke="#cae4ed" opacity={.19} strokeWidth={5}/>
    {indices(45).map(i => <ellipse key={i} cx={89 + 560 * noise(i, tick)} cy={1280 * noise(i + 95, tick)} rx={.5 + noise(i, 7)} ry={1.6 * noise(i, 6)} opacity={.24} fill="white" />)}
    <path d={`M${120 + 445 * noise(tick, 3)} 240l1 799`} stroke="white" opacity={.14} />
  </>)
}
function dvFrame(s: Sample) {
  const tick = Math.max(0, Math.floor((s.time * 30 - .9999) / 10))
  const seconds = Math.floor(tick / 9) * 3 + (tick % 9 >= 8 ? 3 : tick % 9 >= 5 ? 2 : tick % 9 >= 3 ? 1 : 0)
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n, i) => i ? String(n).padStart(2, '0') : n).join(':')
  const level = [11, 25, 15, 13, 17, 24, 13, 21, 19][tick % 9]
  return plate(s, <g fontFamily="Arial, sans-serif" fontWeight={500} fill="#fff" stroke="#151318" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
    <path d="M0 0H720V1280H0Z M18 32H702V1248H18Z" fillRule="evenodd" stroke="none" fill="black"/>
    <text x={41} y={78} fontSize={40} textLength={81} lengthAdjust="spacingAndGlyphs">REC</text>
    {tick % 8 >= 1 && tick % 8 <= 4 && <circle cx={143} cy={63} r={13.5} strokeWidth={1} fill="#ff1203" />}
    <text x={41} y={137} fontSize={43} textLength={155} lengthAdjust="spacingAndGlyphs">{clock}</text>
    <rect x={505} y={50} width={76} height={35} rx={4} stroke="white" strokeWidth={2} fill="#080808" />
    <text x={507} y={82} fontSize={38} textLength={71} lengthAdjust="spacingAndGlyphs" fontWeight={800}>HDV</text>
    <g fill="#08bf0d" strokeWidth={3.5}>
      <path d="M620 49H668V78H620V71H613V55H620Z"/><rect x={638} y={64} width={42} height={24} rx={2}/>
      <circle cx={649} cy={76} r={7}/><circle cx={668} cy={76} r={7}/>
    </g>
    <path d="M608 136L623 112H630V136Z"/><text x={635} y={137} fontSize={32}>LW</text>
    <text x={608} y={186} fontSize={32}>AWB</text>
    <rect x={42} y={1186} width={51} height={44} rx={5} fill="#060609" stroke="#55c4ec" />
    <text x={48} y={1223} fontSize={39}>Tv</text><path d="M102 1201L114 1189L126 1201Z M102 1216L114 1228L126 1216Z"/>
    <text x={131} y={1223} fontSize={41}>60</text>
    <g fontSize={29} strokeWidth={2} letterSpacing={1}><text x={302} y={1198}>-dB40</text><text x={544} y={1198}>12</text><text x={663} y={1198}>0</text></g>
    <rect x={336} y={1206} width={23} height={21} rx={2} strokeWidth={1.5}/><text x={338} y={1225} fontWeight={800} fontSize={21} fill="black" stroke="none">M</text>
    <rect x={365} y={1205} width={317} height={27} fill="#121214" opacity={.84} stroke="none"/>
    <path d="M374 1206v10M562 1206v10M672 1206v10" stroke="white"/>
    {indices(level).map(i => <path key={i} d={`M${374 + i * 11.1} 1218v10`} stroke="#f5f5f3" strokeWidth={2.8} />)}
  </g>)
}
function newspaper(s: Sample) {
  return plate(s, <>
    <defs>
      <filter id={`${s.uid}-pulp`}><feTurbulence baseFrequency=".45" type="fractalNoise" numOctaves={2} seed={31} /><feColorMatrix type="saturate" values="0" /></filter>
    </defs>
    <path d="M0 0H720V1280H0Z M61 119H658V1112H61Z" fill="#deddd5" fillRule="evenodd"/>
    <rect x={56} y={114} width={607} height={1003} stroke="#2a2823" strokeWidth={3} fill="none" />
    <path d="M56 99H663M55 1138H665M426 1153V1280" stroke="#23211a" strokeWidth={3}/>
    <text x={355} y={78} fontFamily="Songti SC, SimSun, serif" textAnchor="middle" fontSize={150} fontWeight={900} fill="#1f1e1a" letterSpacing={8}>今日热门</text>
    <g fill="#302f2b" fontFamily="Songti SC, SimSun, serif" fontWeight={800}>
      <text x={55} y={1176} fontSize={22}>城 市 生 活　/　影 像 记 录</text><text x={455} y={1184} fontSize={30}>特别报道</text>
      {indices(3).map(c => <g key={c} transform={`translate(${57 + c * 193} 1194)`}>
        {indices(8).map(row => <path key={row} d={`M0 ${row * 13}h${151 + 29 * noise(row, c)}`} stroke="#615d54" strokeWidth={6} strokeDasharray={`${5 + 9 * noise(c, row)} 2 6 2 8 3`}/>)}
      </g>)}
    </g>
    <rect width={720} height={1280} opacity={.23} filter={`url(#${s.uid}-pulp)`}/>
  </>)
}

// RGB separation is continuous in the native picture; horizontal tracking drift moves
// in several soft bands rather than occasional solid rectangles.
function splitChannels(offset: number, input: string) {
  return <>
    <feOffset in={input} dx={-offset} result="red" />
    <feOffset in={input} dx={offset} result="blue" />
    {tone('1 0 0 0 0  0 0 0 0 0  0 0 0 0 0', 'red', 'r')}
    {tone('0 0 0 0 0  0 1 0 0 0  0 0 0 0 0', input, 'g')}
    {tone('0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', 'blue', 'b')}
    <feBlend in="r" in2="g" mode="screen" result="rg" />
    <feBlend in="rg" in2="b" mode="screen" />
  </>
}
function tracking(s: Sample, shutdown = false) {
  const t = s.time
  const lines = indices(161).map(i => {
    const y = i / 160
    let v = .06 * wave(t, 7, y * 46) + .1 * wave(t, 2, y * 31)
    if (shutdown) v = .58 * wave(t, 8, y * 7) + .21 * wave(t, 4, y * 19) + .18 * wave(t, 6, y * 2)
    else for (let j = 0; j < 3; j++) {
      const mid = fract([.28, .69, .88][j] + (t - 1) * [.25, -.37, .46][j])
      v += (j === 1 ? -.69 : .67) * Math.exp(-(((y - mid) / .048) ** 2))
    }
    return `<stop offset="${y}" stop-color="rgb(${byte(.5 + .5 * v)},128,0)"/>`
  }).join('')
  const map = `<linearGradient id="drift" x2="0" y2="1">${lines}</linearGradient>${rect('url(#drift)')}`
  const u = unit(s) * s.strength
  return fx(s, <>
    {vectorImage(s, map)}{displace((shutdown ? 142 : 19) * u)}
    {splitChannels(u * (shutdown ? 21 * ramp(fract(t / 1.2), 0, .13) : 4.75), 'shift')}
  </>, 1)
}
function interlace(s: Sample) {
  const row = 4 * unit(s) * 1280 / s.height
  const count = Math.ceil(1280 / row)
  const tick = Math.floor(s.time * 30)
  const lines = indices(count).map(i => `<rect y="${(i + .5) * row}" width="720" height="${row / 2}" fill="rgb(${128 + Math.round(126 * noise(i, tick))},128,0)"/>`).join('')
  return fx(s, <>
    {vectorImage(s, rect('rgb(128,128,0)') + lines)}{displace(unit(s) * 16)}
    <feComponentTransfer in="shift">
      <feFuncR type="table" tableValues="0 .12 .24 .37 .53 .70 .86 .96 1" />
      <feFuncG type="table" tableValues="0 .12 .24 .37 .53 .70 .86 .96 1" />
      <feFuncB type="table" tableValues="0 .12 .24 .37 .53 .70 .86 .96 1" />
    </feComponentTransfer>
  </>)
}

function contours(s: Sample, ink: boolean) {
  const size = Math.max(1, 2 * unit(s))
  return fx(s, <>
    {ink && gray()}
    <feMorphology in={ink ? 'gray' : 'SourceGraphic'} operator="dilate" radius={size} result="high" />
    <feMorphology in={ink ? 'gray' : 'SourceGraphic'} operator="erode" radius={size} result="low" />
    <feComposite in="high" in2="low" operator="arithmetic" k2={ink ? 1 : 2.46} k3={ink ? -1 : -2.46} k4={ink ? 0 : -.025} result="edges" />
    {ink && <>
      {tone('-12 0 0 0 4.82  0 -12 0 0 4.82  0 0 -12 0 4.82', 'edges', 'ink')}
      {soft(1.24 * unit(s))}
      <feComponentTransfer in="soft" result="paint">
        <feFuncR type="discrete" tableValues=".10 .22 .32 .41 .49 .55 .61 .68 .73 .78 .82 .86 .90 .94 .97 1" />
        <feFuncG type="discrete" tableValues=".10 .22 .32 .41 .49 .55 .61 .68 .73 .78 .82 .86 .90 .94 .97 1" />
        <feFuncB type="discrete" tableValues=".10 .22 .32 .41 .49 .55 .61 .68 .73 .78 .82 .86 .90 .94 .97 1" />
      </feComponentTransfer>
      <feBlend in="paint" in2="ink" mode="multiply" />
    </>}
  </>)
}
function bloom(s: Sample) {
  return fx(s, <>
    {tone('.67 1.32 .26 0 -1.1  .52 1.02 .2 0 -.85  .10 .20 .04 0 -.16', 'SourceGraphic', 'hot')}
    {soft(27 * unit(s), 'glow', 'hot')}
    {tone('1.03 -.035 -.025 0 -.023  .04 .981 -.03 0 -.036  -.02 .045 .925 0 -.008', 'SourceGraphic', 'base')}
    <feComposite in="base" in2="glow" operator="arithmetic" k2={1} k3={.85} />
  </>)
}
function tiltShift(s: Sample) {
  const mask = `<linearGradient id="a" x2="0" y2="1"><stop stop-opacity="1"/><stop offset=".13" stop-opacity=".91"/><stop offset=".28" stop-opacity=".48"/><stop offset=".42" stop-opacity="0"/><stop offset=".55" stop-opacity="0"/><stop offset=".72" stop-opacity=".58"/><stop offset="1" stop-opacity="1"/></linearGradient>${rect('url(#a)')}`
  return fx(s, <>
    {tone('1.30 -.22 -.05 0 -.052  -.12 1.19 -.04 0 -.052  -.13 -.22 1.38 0 -.052')}
    {soft(9 * unit(s), 'defocus', 'tone')}
    {vectorImage(s, mask, 'falloff')}
    <feComposite in="defocus" in2="falloff" operator="in" result="ends" />
    <feComposite in="ends" in2="tone" operator="over" />
  </>)
}
function halftone(s: Sample, sepia: boolean) {
  // Rotate a dot screen against the image; the sampled luminance sets the dot area.
  // The second print has a much finer, square registration and retains its source inks.
  const pitch = (sepia ? 7.43 : 2.29) * unit(s)
  const w = pitch * 720 / s.width
  const h = pitch * 1280 / s.height
  const screen = `<defs><radialGradient id="dot" r="71%"><stop stop-color="#fff"/><stop offset=".54" stop-color="#999"/><stop offset=".88" stop-color="#181818"/><stop offset="1"/></radialGradient><pattern id="raster" patternUnits="userSpaceOnUse" width="${w}" height="${h}" patternTransform="rotate(${sepia ? 30 : 0})"><rect width="${w}" height="${h}" fill="url(#dot)"/></pattern></defs>${rect('url(#raster)')}`
  return fx(s, <>
    {vectorImage(s, screen, 'screen')}
    {gray()}
    <feComposite in="gray" in2="screen" operator="arithmetic" k2={sepia ? 3.1 : 2.26} k3={sepia ? 2.18 : 2.8} k4={sepia ? -2.01 : -1.95} result="dots" />
    {sepia ? <>
      <feComposite in="gray" in2="dots" operator="arithmetic" k2={.23} k3={.79} k4={-.035} result="density" />
      {tone('.81 0 0 0 .21  0 .905 0 0 .112  0 0 .98 0 .028', 'density')}
    </> : <>
      {tone('.81 .18 .03 0 .012  .08 .83 .09 0 -.018  .015 .28 .68 0 -.01', 'SourceGraphic', 'inks')}
      <feComposite in="inks" in2="dots" operator="arithmetic" k2={.57} k3={.45} k4={-.015} />
    </>}
  </>)
}
function falseColor(s: Sample) {
  // One turn of the spectral lookup for each luminance octave, scrolling at 1.3 turns/s.
  const stops = [[.88, .19, .115], [.95, .86, .30], [.58, .95, .31], [.45, .95, .38], [.46, .93, .94], [.03, .17, .86], [.5, .17, .90], [.88, .21, .72]]
  const table = (channel: number) => indices(65).map(i => {
    const v = fract(i / 64 + s.time * 1.3) * stops.length
    const j = Math.floor(v)
    return mix(stops[j][channel], stops[(j + 1) % stops.length][channel], fract(v)).toFixed(3)
  }).join(' ')
  return fx(s, <>
    {gray()}
    <feComponentTransfer in="gray"><feFuncR type="table" tableValues={table(0)} /><feFuncG type="table" tableValues={table(1)} /><feFuncB type="table" tableValues={table(2)} /></feComponentTransfer>
  </>)
}
function graphPaper(s: Sample) {
  const uid = `${s.uid}-weave`
  return plate(s, <>
    <defs>
      <pattern id={uid} patternUnits="userSpaceOnUse" width={6.25} height={3.5}>
        <path d="M0 0H6.25M1 0V3.5" strokeWidth={1.2} stroke="#fffefa" opacity={.32}/>
        <path d="M4 0V3.5M0 2.4H6.25" strokeWidth={.7} stroke="#41352d" opacity={.12}/>
      </pattern>
      <filter id={`${uid}-fiber`}><feTurbulence seed={47} baseFrequency=".32 .58" numOctaves={2} type="fractalNoise"/><feColorMatrix type="saturate" values="0"/></filter>
    </defs>
    <rect width={720} height={1280} fill="#fffefb" opacity={.05} />
    <rect width={720} height={1280} fill={`url(#${uid})`} opacity={.63}/>
    <rect width={720} height={1280} filter={`url(#${uid}-fiber)`} opacity={.21}/>
  </>)
}
function motionBlur(s: Sample) {
  // Retain a sharp central exposure between two horizontal streaks.
  return fx(s, <>
    {soft(`${unit(s) * 60} 0`)}
    <feComposite in="SourceGraphic" in2="soft" operator="arithmetic" k2={.31} k3={.69} />
  </>)
}
function prism(s: Sample) {
  const u = unit(s)
  const t = s.time
  const edges = `<radialGradient id="v" r="68%"><stop offset=".37" stop-opacity="0"/><stop offset=".68" stop-opacity=".21"/><stop offset="1" stop-opacity=".84"/></radialGradient>${rect('url(#v)')}`
  return fx(s, <>
    {soft(10 * u)}
    <feOffset in="soft" dx={u * (41 + 24 * wave(t, .4))} dy={u * (-16 + 12 * wave(t, .48))} result="copy"/>
    {splitChannels(u * (16 + 7 * wave(t, .52)), 'copy')}
    <feComposite in2="soft" operator="arithmetic" k2={.56} k3={.44} result="ghost" />
    {vectorImage(s, edges, 'perimeter')}
    <feComposite in="ghost" in2="perimeter" operator="in" result="rim" />
    <feComposite in="rim" in2="SourceGraphic" operator="over" />
  </>)
}
function prismFlares(s: Sample) {
  const t = s.time
  return plate(s, <>
    <defs>
      <linearGradient id={`${s.uid}-rainbow`} x1="0" x2="0" y1="0" y2="1">
        {['#f62321', '#ffb80a', '#e7ff51', '#6fffc0', '#22abf5', '#6a43fb'].map((c, i) => <stop key={c} offset={i / 5} stopColor={c} stopOpacity={i === 0 || i === 5 ? 0 : .62} />)}
      </linearGradient>
    </defs>
    {indices(10).map(i => {
      const x = 360 + (i % 2 ? 1 : -1) * (170 + 160 * noise(i, 1) + 49 * wave(t, .32, noise(i, 13)))
      const y = 110 + 1050 * noise(i, 9) + 84 * wave(t, .48, noise(i, 19))
      return <path key={i} d="M-95 0L-60 -7L72 -11L110 6L28 13Z" fill={`url(#${s.uid}-rainbow)`} style={{ filter: 'blur(3px)' }} opacity={.2 + .75 * Math.max(0, wave(t, .5, noise(i, 12)))} transform={`translate(${x} ${y}) rotate(${i * 41 + 32 * wave(t, .23)}) scale(${.46 + .7 * noise(i, 5)})`} />
    })}
  </>, true)
}
function tyndall(s: Sample) {
  // Light is almost additive. A plain screen wash dulls the highlights and lifts the blacks too far.
  const t = s.time * 30 % 48
  const power = curve(t, [[0, .824], [1, .824], [4, .986], [6, 1], [15, 1], [19, .849], [23, .89], [26, .84], [28, .85], [32, .756], [34, .769], [37, .707], [38, .719], [40, .826], [42, .868], [45, .869], [48, .824]])
  const drift = 2.8 * wave(t, 1 / 48, -.21)
  // Broad skylight, two crossing shafts, a hot core and cool reflections below it.
  const beams = [
    [537, -212, 984, 621, -4, 120, .68, .5], [278, 117, 630, 55, -36, 22, .66, .48],
    [658, 537, 192, 472, 40 + drift, 52, .7, .51], [525, 259, 62, 373, 32 + drift, 35, .64, .46],
    [559, -35, 201, 153, 45, 70, .7, .55], [752, 878, 121, 138, 51, 24, 1.2, 2.42],
    [134, 1051, 125, 191, 38, 8, 1.04, 1.54]
  ]
  const light = beams.map(([x, y, w, h, angle, peak, green, blue], i) => {
    const color = `rgb(${Math.round(peak / 2)},${Math.round(peak * green / 2)},${Math.round(peak * blue / 2)})`
    const stops = [1, .946, .801, .607, .411, .249, .135, .066, .029, 0].map((a, j) => `<stop offset="${j / 9}" stop-color="${color}" stop-opacity="${a}"/>`).join('')
    return `<radialGradient id="b${i}">${stops}</radialGradient><ellipse rx="${w * 3}" ry="${h * 3}" transform="translate(${x} ${y}) rotate(${angle})" fill="url(#b${i})" style="mix-blend-mode:screen"/>`
  }).join('')
  return fx(s, <>
    {vectorImage(s, rect('black') + light, 'light')}
    <feComposite in="SourceGraphic" in2="light" operator="arithmetic" k1={-.61 * power} k2={1} k3={2.21 * power} />
  </>)
}
function lightLeak(s: Sample) {
  const t = s.time * 30
  const hot = curve(t, [[0, 0], [29, .02], [34, .08], [38, 1], [42, .9], [50, .35], [58, .05], [65, 0]])
  const power = curve(t, [[0, .05], [8, .08], [15, .18], [23, .41], [31, .55], [35, .75], [38, 1], [47, .99], [55, .86], [64, .61], [72, .38], [83, .23], [90, .16]])
  const x = 120 - 1.6 * t
  return <>
    {wash(s, `radial-gradient(ellipse 113% 84% at ${x}% 21%, #ff6f0c, #f34c00ac 59%, #be180051), linear-gradient(75deg, #c62c01aa, #f4421396)`, power, true)}
    {wash(s, `radial-gradient(ellipse 85% 71% at ${x}% 30%, #ffeabc, #ffc879a6 56%, #ff921369), linear-gradient(90deg, #fd75038f, #f99545b5)`, hot, true)}
  </>
}
function dapple(s: Sample) {
  const lights = [[.91,.19,149],[.74,.25,76],[1.01,.49,108],[.91,.78,94],[.43,.98,124],[.1,.83,64],[.67,.9,83],[.14,.34,48],[.8,.56,87],[.94,.09,65]]
  return plate(s, <>
    <defs><radialGradient id={`${s.uid}-sun`}><stop stopColor="#fffef2"/><stop offset=".29" stopColor="#fffdd9" stopOpacity={.8}/><stop offset=".63" stopColor="#fffec5" stopOpacity={.3}/><stop offset="1" stopColor="#fffadc" stopOpacity={0}/></radialGradient></defs>
    {lights.map(([x, y, r], i) => <g key={i} transform={`translate(${720 * x + 18 * wave(s.time, .41, i * .13)} ${1280 * y + 29 * wave(s.time, .26, i * .81)})`} opacity={.63 + .32 * wave(s.time, .8 + .45 * noise(i, 6), i * .36)}>
      <circle r={r} fill={`url(#${s.uid}-sun)`}/>
      <ellipse rx={r * .55} ry={r * .48} cx={r * .34} cy={-r * .26} fill={`url(#${s.uid}-sun)`} />
    </g>)}
  </>, true)
}
function vapor(s: Sample) {
  const drift = 4 * wave(s.time, .28)
  return <>
    {wash(s, `linear-gradient(106deg, #15dde440, transparent 45%, #ff19a250 87%), radial-gradient(ellipse at ${68 + drift}% 29%, #964eff66, transparent 55%)`, .9, true)}
    <div style={{ ...FILL, background: `linear-gradient(92deg, #62c5ff, #ae8cff ${49 + drift}%, #ff299b)`, mixBlendMode: 'overlay', opacity: .46 * s.strength }}/>
  </>
}
function frosted(s: Sample) {
  const id = `${s.uid}-ice`
  return plate(s, <>
    <defs>
      <filter id={id} x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence type="fractalNoise" baseFrequency=".024 .016" numOctaves={3} seed={5} result="ice" />
        <feDisplacementMap in="SourceGraphic" in2="ice" scale={79} xChannelSelector="R" yChannelSelector="G" />
        <feGaussianBlur stdDeviation={4}/>
      </filter>
    </defs>
    <path d="M-60 -60H780V1340H-60Z M34 113Q146 150 205 40L536 20Q678 103 681 186L681 975Q642 1230 542 1253L239 1248Q195 1190 47 1127L28 846L40 437Z" fillRule="evenodd" fill="#f6f8ff" fillOpacity={.28} filter={`url(#${id})`} />
    <path d="M0 0H720V1280H0Z M5 9H715V1271H5Z" fill="#fff" fillRule="evenodd" opacity={.19}/>
  </>)
}
function smoke(s: Sample) {
  const strength = ramp(s.time, 0, 1.2)
  const id = `${s.uid}-mist`
  return plate(s, <g opacity={strength}>
    <defs>
      <filter id={id} x="-25%" y="-25%" width="150%" height="150%">
        <feTurbulence type="fractalNoise" baseFrequency=".006 .009" numOctaves={4} seed={25} result="vapor" />
        <feDisplacementMap in="SourceGraphic" in2="vapor" scale={196} xChannelSelector="R" yChannelSelector="G"/>
        <feGaussianBlur stdDeviation={15}/>
      </filter>
      <linearGradient id={`${id}-fade`} x2="0" y2="1"><stop stopColor="#fff"/><stop offset=".27" stopColor="#e6ffff" stopOpacity={.13}/><stop offset=".55" stopColor="#cdf5f1" stopOpacity={0}/><stop offset="1" stopColor="#e6ffe9" stopOpacity={.15}/></linearGradient>
    </defs>
    <rect width={720} height={1280} fill={`url(#${id}-fade)`} opacity={.79} />
    <g filter={`url(#${id})`} transform={`translate(${40 * wave(s.time, .17)} ${-21 * s.time})`} fill="none" stroke="#ebfffd">
      <path d="M-180 495Q75 396 94 122T645 167T811 445M-65 1370Q94 1158 37 950Q-43 757 120 530" strokeWidth={155} opacity={.29}/>
      <path d="M620 -74Q416 308 203 174T47 543M742 1028Q537 914 719 682L766 397" strokeWidth={89} opacity={.34}/>
      <path d="M-174 76Q237 20 481 175Q626 216 786 66" strokeWidth={187} opacity={.36}/>
    </g>
  </g>, true)
}

function rain(s: Sample) {
  const f = s.time * 30
  if (f < 10) return null
  const density = curve(f, [[10, .12], [15, .21], [23, .52], [37, .8], [45, .92], [50, 1], [65, .9], [80, .75], [90, .88]])
  return plate(s, <g opacity={density}>
    <defs><radialGradient id={`${s.uid}-rain`}><stop stopColor="#f8faff"/><stop offset=".42" stopColor="#eef3ff" stopOpacity={.6}/><stop offset="1" stopColor="#e8ebff" stopOpacity={0}/></radialGradient></defs>
    {indices(153).map(i => {
      const depth = noise(i, 12)
      const near = i < 6
      const phase = noise(i, 7) + s.time * (1.36 + depth * 2.9)
      const y = fract(phase) * 1960 - 340
      const x = noise(i + 191 * Math.floor(phase), 8) * 746 - 13 - y * .008
      const rx = near ? 10 + depth * 15 : 1.4 + 4 * depth ** 2
      const ry = near ? 234 + 105 * depth : 72 + 122 * depth
      return <ellipse key={i} cx={x} cy={y} rx={rx} ry={ry} fill={`url(#${s.uid}-rain)`} opacity={.036 + .128 * depth} transform={`rotate(.47 ${x} ${y})`} />
    })}
  </g>, true)
}
function snow(s: Sample) {
  const t = Math.floor(s.time * 14 + .0001) / 14
  // Near flakes cross the focus plane much faster than the small background snow.
  const near = [[0, 200, 678, -470, 1530, 25, 48], [.7, 706, 972, -1370, 2100, 20, 36],
    [1.5, 396, 912, -1850, 1840, 34, 41], [1.5, 76, 314, -780, 1680, 36, 56],
    [2.57, 394, 336, -500, 7860, 27, 77]]
  const flake = (i: number, x: number, y: number, rx: number, ry: number, angle: number, opacity: number) =>
    <ellipse key={i} cx={x} cy={y} rx={rx} ry={ry} fill={`url(#${s.uid}-flake)`} opacity={opacity} transform={`rotate(${angle} ${x} ${y})`} />
  return plate(s, <>
    <defs><radialGradient id={`${s.uid}-flake`}><stop stopColor="white"/><stop offset=".35" stopColor="#fafaff" stopOpacity={.76}/><stop offset="1" stopColor="#eefaff" stopOpacity={0}/></radialGradient></defs>
    {indices(23).map(i => {
      const depth = noise(i, 93) ** 2
      const x = 800 * fract(noise(i, 42) - t * (.17 + depth * .53) + .048 * wave(t, .51, noise(i, 8))) - 40
      const y = 1360 * fract(noise(i, 7) + t * (.26 + depth * .55)) - 40
      const r = 4 + 16 * depth
      const intensity = .17 + .56 * (.5 + .5 * wave(t, .78, noise(i, 3))) ** 2
      return flake(i, x, y, r, r * (1 + .58 * noise(i, 29)), 26 + 14 * wave(t, .32, i * .8), intensity)
    })}
    {near.map(([center, x, y, dx, dy, w, h], i) => {
      const age = t - center
      if (Math.abs(age) > .32) return null
      return flake(i + 30, x + dx * age, y + dy * age, w, h, Math.atan2(-dx, dy) * 360 / TAU, (i === 2 ? .94 : .68) * Math.exp(-((age / .16) ** 2)))
    })}
  </>, true)
}
function confetti(s: Sample) {
  const colors = ['#00cdff', '#ff4046', '#ffeb6e', '#7045ec', '#f348ed', '#25ecff', '#ffbb51', '#f8e8ff']
  // The cannon is cel-animated on twelves. A second, slower shower descends from above.
  const tick = Math.floor(s.time * 12 + .0001)
  if (!tick) return null
  return plate(s, <>
    {indices(228).map(i => {
      const falling = i >= 160
      if (!falling && tick > 8) return null
      const depth = noise(i, 8)
      const age = falling ? tick - (5 + 35 * noise(i, 5)) : tick
      if (age < 0) return null
      const y = falling ? -36 + age * (11 + depth * 34)
        : 1470 - age * (262 + 160 * noise(i, 9)) + 12 * age ** 2 + (noise(i, 5) - .5) * 210
      const x = falling ? 780 * noise(i, 1) - 30 + 74 * wave(age, .054, noise(i, 55))
        : 165 + age * 60 + (noise(i, 2) - .5) * (300 + 113 * age)
      if (x < -65 || x > 785 || y < -65 || y > 1345) return null
      const angle = 360 * (noise(i, 22) + age * (.055 + noise(i, 8) * .07))
      const k = (.4 + depth * 1.08) * (falling ? .64 + .39 * ramp(tick, 18, 35) : 1.17 - .09 * Math.abs(3 - tick))
      const fold = .18 + .82 * Math.abs(wave(age, .16, i * .512))
      return <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${k} ${k * fold})`}>
        <path d={i % 3 ? 'M-22 -10Q-3 2 22 -11L19 5Q-3 18 -21 5Z' : 'M-23 10Q-9 -25 23 -10L17 2Q-7 -11 -21 18Z'} fill={colors[i % colors.length]} />
        <path d={i % 3 ? 'M-19 -7Q-4 4 19 -8' : 'M-19 6Q-8 -13 20 -7'} stroke="white" opacity={.45} fill="none" strokeWidth={2.4}/>
      </g>
    })}
  </>)
}
function fireworks(s: Sample) {
  const shells = [[.10, 587, 179, 170], [.46, 96, 45, 213], [2.08, 582, 182, 197], [2.51, 121, 129, 223]]
  return plate(s, <>
    <defs><radialGradient id={`${s.uid}-spark`}><stop stopColor="#fffbe7"/><stop offset=".23" stopColor="#ffda83" stopOpacity={.63}/><stop offset="1" stopColor="#ff8341" stopOpacity={0}/></radialGradient></defs>
    {shells.map(([birth, x, y, radius], j) => {
      const t = s.time - birth
      if (t < 0 || t > 1.16) return null
      const alpha = ramp(t, 1.16, .39)
      const distance = radius * (1 - Math.exp(-t * 5))
      return <g key={j} opacity={alpha} transform={`translate(${x} ${y + 133 * t * t})`}>
        <circle r={47 + 130 * t} fill={`url(#${s.uid}-spark)`} opacity={Math.exp(-5 * t)} />
        {indices(66).map(i => {
          const k = i + j * 67
          const a = TAU * (i + noise(k, 1)) / 66
          const v = .39 + .77 * noise(k, 5)
          const end = distance * v
          const start = end * (.22 + .6 * ramp(t, 0, .5))
          const x1 = Math.cos(a) * end
          const y1 = Math.sin(a) * end
          return <g key={i} opacity={.62 + .37 * wave(t, 7 + noise(k, 9), noise(k, 41))}>
            <path d={`M${Math.cos(a) * start} ${Math.sin(a) * start - 60 * t * t}Q${x1 * .81} ${y1 * .81 - 26 * t * t} ${x1} ${y1}`} fill="none" stroke={i % 3 ? '#ffe9a9' : '#ff9759'} strokeDasharray={i % 3 ? '11 3 1 3' : undefined} strokeWidth={1.7 + noise(k, 8) * 3} />
            <circle cx={x1} cy={y1} r={4 + 5 * noise(k, 8)} fill={`url(#${s.uid}-spark)`} />
          </g>
        })}
      </g>
    })}
  </>, true)
}
function autumn(s: Sample) {
  // Foreground leaves sweep past the lens much faster than the small, sharply focused layer.
  const leaves = [[0,46,477,602,416,34],[0,455,348,523,198,31],[.35,208,691,1860,3260,128],[.44,6,265,469,430,32],[.51,565,233,463,748,24],[1.21,-60,502,612,344,30],[1.37,-11,346,287,468,22],[1.69,-70,238,1480,517,171],[2.05,0,287,388,377,22],[2.22,509,398,449,425,25],[2.34,-15,1006,392,254,27],[2.55,194,474,237,339,31]]
  const colors = ['#a8340d', '#d86411', '#d48c2b', '#bb4907', '#f89917']
  return plate(s, <>
    {leaves.map(([start, x, y, vx, vy, radius], i) => {
      const age = s.time - start
      const near = radius > 100
      const xx = x + age * vx + 23 * wave(age, 1.2, i * .61)
      const yy = y + age * vy + 28 * age ** 2
      if (age < 0 || xx > 740 + radius || yy > 1300 + radius) return null
      const flip = .7 + .29 * wave(age, 1.7, noise(i, 42))
      return <g key={i} transform={`translate(${xx} ${yy}) rotate(${88 * i + age * 183}) scale(${radius * flip / 33} ${radius / 33})`} style={{ filter: `blur(${near ? 4.4 : 1.55}px)` }} opacity={near ? .76 : .97}>
        <path d="M0 29Q-18 31 -24 7L-20 5L-25 -8L-19 -7Q-20 -19 3 -36Q2 -25 17 -22L15 -17L23 -9L19 -7L25 8L20 8Q17 25 0 29Z" fill={colors[i % colors.length]} />
        <path d="M0 34Q5 1 3 -31M3 -9L-15 -17M3 1L17 -11M2 16L-17 6M2 20L16 9" stroke="#ffb43a" fill="none" strokeWidth={1.7} opacity={.8}/>
      </g>
    })}
  </>)
}

// The native countdown switches between a positive numeral and reversed paper cutouts.
const digits = [
  'M-56 -154L12 -172H100L8 174H-104L-40 -68L-91 -55Z',
  'M-118 -96Q-54 -174 29 -174Q155 -174 155 -78Q155 -19 90 32L-4 88H125V174H-153V83L9 -19Q51 -43 37 -65Q17 -95 -53 -33Z',
  'M-89 -172H160V-85L77 -33Q142 -15 142 53Q141 173 -24 173Q-109 173 -159 108L-88 43Q-58 78 -15 78Q32 78 32 51Q33 26 -19 26H-53V-18L34 -84H-89Z'
]
function countdown(s: Sample) {
  const f = Math.floor(s.time * 30 + .001)
  if (f >= 68 || f === 45 || f === 46) return null
  const id = `${s.uid}-cutout`
  if (f < 19) {
    const scale = [14, 7.8, 4.7, 2.14][Math.floor(f / 2)] ?? 1
    const blur = [0, 38, 30, 13][Math.floor(f / 2)] ?? 0
    return plate(s, <g opacity={.9} style={{ filter: blur ? `blur(${blur}px)` : undefined }}>
      {f < 2 ? <rect width={720} height={1280} fill="white"/> : <path transform={`translate(360 640) scale(${scale})`} d={digits[2]} fill="white"/>}
    </g>)
  }
  const two = f < 45
  const scale = f === 19 || f === 20 ? 1.64 : f === 21 || f === 22 ? 1.34 : f >= 66 ? 3.95 : 1
  // The last quadrant wipes diagonally in and out rather than advancing a whole tile.
  const cover = two
    ? f === 44 ? 'M0 0H368V642L0 424Z'
      : f < 21 || f >= 42 ? 'M0 0H368V678H0Z'
      : f < 23 || f >= 40 ? 'M0 0H368V1280H0Z'
      : f < 25 || f >= 38 ? 'M0 0H368V636H720V1280H0Z'
      : f < 27 ? 'M0 0H368V636L720 188V1280H0Z' : ''
    : f < 49 ? 'M360 0H720V638H360Z'
      : f < 51 ? 'M360 0H720V1280H360Z'
      : f < 53 ? 'M360 0H720V1280H0V636H360Z'
      : f < 55 ? 'M360 0H720V1280H0V424L360 632Z' : ''
  return plate(s, <g opacity={.9}>
    <defs><mask id={id} maskUnits="userSpaceOnUse" x={0} y={0} width={720} height={1280}>
      <path d={cover || 'M0 0H720V1280H0Z'} fill="white" />
      <g style={{ filter: f >= 66 ? 'blur(39px)' : undefined }}>
        <path transform={`translate(360 640) scale(${scale})`} d={digits[two ? 1 : 0]} fill="black" />
      </g>
    </mask></defs>
    <rect width={720} height={1280} fill="white" mask={`url(#${id})`}/>
  </g>)
}
function questions(s: Sample) {
  const frame = s.time * 30
  if (frame < 1 || frame >= 66) return null
  const drop = curve(frame, [[1, -1250], [3, -1070], [6, -671], [9, -671], [12, -415], [16, -259], [20, -159], [24, -85], [31, -25], [39, 0]])
  return plate(s, <>
    <defs>
      <linearGradient id={`${s.uid}-gold`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ffdf04"/><stop offset="1" stopColor="#fffbd5"/></linearGradient>
      <path id={`${s.uid}-question`} d="M-39 -23C-41 -50 -28 -72 1 -72C40 -72 52 -27 26 -5Q9 8 10 30H-10Q-13 1 7 -18C27 -38 10 -63 -9 -49Q-18 -42 -18 -23ZM-11 47H11V70H-11Z" />
    </defs>
    {indices(25).map(i => {
      const row = Math.floor(i / 5)
      const x = (i % 5 - 2) * 196 + 360
      const y = 118 + row * 249 + drop
      const fade = ramp(frame, 60 + row * 1.5, 53 + row * 1.5)
      if (y < -90 || !fade) return null
      return <g key={i} transform={`translate(${x} ${y})`} opacity={fade}>
        <use href={`#${s.uid}-question`} transform="translate(3 4)" stroke="#130e05" strokeWidth={11} strokeLinejoin="round"/>
        <use href={`#${s.uid}-question`} stroke="#161002" strokeWidth={5} fill={`url(#${s.uid}-gold)`} />
      </g>
    })}
  </>)
}
function laughter(s: Sample) {
  const rows: Array<[number, number, number, string, string, number]> = [
    [-1.2, 173, 312, '哈哈哈哈哈哈哈哈哈哈哈哈', '#fff', 52], [-.37, 573, 441, '笑不活了哈哈哈哈哈哈哈哈', '#fff', 44],
    [-1.66, 882, 365, '哈哈哈哈', '#fff', 46], [.42, 723, 336, '哈哈哈哈哈哈哈哈哈哈', '#fff', 45],
    [.83, 1169, 295, '哈哈哈哈笑死我了哈哈哈', '#00d7fa', 49], [.97, 446, 247, '哈哈哈哈哈哈哈哈哈哈', '#fff', 47],
    [1.1, 143, 238, '233333333333333333', '#ffec13', 67], [1.23, 231, 273, '哈哈哈哈哈哈哈哈哈', '#00eee7', 54],
    [1.43, 863, 307, '哈哈哈哈哈', '#fff', 47], [1.53, 315, 286, '哈哈哈哈哈哈哈', '#05faee', 51],
    [1.73, 1083, 336, '哈哈哈哈哈哈哈', '#fff', 53], [1.93, 371, 245, '笑出声哈哈哈哈', '#f1433e', 47],
    [2.24, 508, 257, '2333333333', '#fff', 49], [2.54, 792, 334, '哈哈哈哈哈哈哈', '#fff', 47], [2.81, 53, 323, '哈哈哈哈', '#fff', 45]
  ]
  return plate(s, <g fontWeight={900} fontFamily="PingFang SC, Microsoft YaHei, sans-serif" stroke="#201e25" strokeLinejoin="round" paintOrder="stroke" strokeWidth={4}>
    {rows.map(([start, y, speed, text, color, size], i) => {
      const t = s.time - start
      return t < 0 ? null : <text key={i} x={720 - t * speed} y={y} fill={color} fontSize={size} letterSpacing={1}>{text}</text>
    })}
  </g>)
}
function nightFinder(s: Sample) {
  const id = `${s.uid}-scope`
  const beam = .85 + .13 * wave(s.time, 1.47, .1)
  return plate(s, <>
    <defs>
      <radialGradient id={id}><stop stopColor="#ff3b73" stopOpacity={.61}/><stop offset=".48" stopColor="#ff4569" stopOpacity={.29}/><stop offset="1" stopColor="#ff3154" stopOpacity={0}/></radialGradient>
      <filter id={`${id}-blur`} x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation={6}/></filter>
      <path id={`${id}-marks`} d="M45 130V58H113 M607 58H675V130 M45 1150V1222H113 M607 1222H675V1150 M325 640H395 M360 605V675" />
    </defs>
    <ellipse cx={416} cy={639} rx={264} ry={232} fill={`url(#${id})`} opacity={beam}/>
    <g fill="none" opacity={beam}>
      <use href={`#${id}-marks`} stroke="#ff3057" strokeWidth={18} filter={`url(#${id}-blur)`}/>
      <use href={`#${id}-marks`} stroke="#ff5463" strokeWidth={9}/>
      <use href={`#${id}-marks`} stroke="#fffde7" strokeWidth={3.2}/>
    </g>
    <g transform="translate(544 89)" fill="#ffecea" stroke="#ec3e4c" strokeWidth={1.8}>
      <rect width={81} height={25} rx={3} fill="none" strokeWidth={4}/>
      {indices(5).map(i => <rect key={i} x={4 + i * 15} y={4} width={13} height={17}/>) }
      <path d="M83 6h6v13h-6Z"/>
    </g>
  </>, true)
}
function binoculars(s: Sample) {
  const f = s.time * 30
  const x = curve(f, [[0, -480], [3, -336], [6, 127], [9, 296], [13, 344], [29, 293], [45, 356], [52, 368], [63, 360]])
  const y = 498 + 12 * wave(s.time, .51, -.16)
  const id = `${s.uid}-eyes`
  return plate(s, <>
    <defs><mask id={id} maskUnits="userSpaceOnUse" x={0} y={0} width={720} height={1280}>
      <rect width={720} height={1280} fill="white" />
      <g style={{ filter: `blur(${10 + 15 * ramp(f, 20, 0)}px)` }}>
        <circle cx={x - 133} cy={y} r={208} fill="black"/><circle cx={x + 133} cy={y} r={208} fill="black"/>
      </g>
    </mask></defs>
    <rect width={720} height={1280} mask={`url(#${id})`}/>
  </>)
}

function pushIn(s: Sample) {
  const f = s.time * 30
  if (f <= 4) return null
  const z = curve(f, [[4, 1], [6, 1.022], [8, 1.062], [11, 1.136], [15, 1.241], [18, 1.302], [19, 1.302], [21, 1.257], [24, 1.157], [26, 1.102], [29, 1.036], [31, .978], [33, .946], [34, .943], [36, .978], [38, 1.05], [40, 1.145], [42, 1.217], [43, 1.231], [44, 1.318], [45, 1.495], [46, 1.689], [47, 1.848], [48, 1.9], [49, 1.817], [51, 1.625], [54, 1.544], [55, 1.53]])
  const dx = curve(f, [[43, 0], [44, -38], [45, -47], [46, -35], [47, -9], [48, 9.4]])
  const dy = curve(f, [[24, 0], [26, -12.7], [29, -37.7], [31, -51.8], [34, -61.3], [36, -54.2], [39, -27], [41, -8.4], [43, 0], [44, -66], [45, -98], [46, -111], [47, -143], [48, -162], [49, -164.5]])
  const amount = s.strength
  const gain = curve(f, [[4, 1], [18, 1.06], [29, 1], [43, 1], [46, 1.28], [49, 1.59], [51, 1.31], [54, 1]])
  const blur = curve(f, [[4, 0], [18, 1.6], [26, .6], [38, 1], [41, 4], [44, 9.5], [45, 8.7], [47, 4.5], [49, 1.6], [54, 0]])
  const css = `blur(${blur * amount * unit(s)}px) brightness(${mix(1, gain, amount)})`
  if (f < 43) {
    // The first push bows outward, then reverses curvature as the centre pulls back.
    const bow = curve(f, [[4, 0], [11, .067], [18, .147], [24, .076], [26, .021], [29, -.065], [31, -.124], [34, -.18], [36, -.147], [38, -.085], [40, -.017], [43, 0]])
    const shift = dy * s.height / 1280
    const reflect = (p: number, half: number) => Math.min(half, Math.max(-half, p)) * 2 - p
    const lens = lensMap(s, (x, y, r) => {
      const q = (2 * r / Math.max(s.width, s.height)) ** 2
      const distortion = bow > 0 ? q * (1 - q + .54 * q ** 2) : q
      const stretch = (1 + bow * distortion) / z
      return [reflect(x * stretch, s.width / 2) - x, reflect(y * stretch + shift, s.height / 2) - y]
    })
    return { ...lens, css: `${lens.css} ${css}` }
  }
  return { css, transform: `translate(${-dx / 7.2 * z * amount}%,${-dy / 12.8 * z * amount}%) scale(${mix(1, z, amount)})` }
}
function swing(s: Sample) {
  const f = s.time * 30
  const dx = curve(f, [[0, 2.3], [12, 24.6], [14, 26], [26, 16.6], [30, 15.7], [43, 25.7], [57, 0], [75, 26], [90, 45]]) / 720 * s.width
  const dy = curve(f, [[0, -.35], [12, -3.3], [26, 5], [33, 10.35], [43, 16.9], [57, -2.9], [72, 3.1], [75, 3.3], [89, -4.5]]) / 1280 * s.height
  // Reflect the narrow exposed edges instead of zooming the whole image to hide them.
  const reflect = (p: number, d: number, edge: number) => Math.max(-edge, Math.min(edge, p + d)) * 2 - (p + d) - p
  return lensMap(s, (x, y) => [reflect(x, dx, s.width / 2), reflect(y, dy, s.height / 2)])
}
const crtFrame = (s: Sample) => Math.floor(s.time * 30 + .0001)
function shutdownSlip(s: Sample) {
  const frame = crtFrame(s)
  const f = frame % 36
  if (f >= 7 || (frame > 0 && !f)) return null
  // The set rolls vertically before the phosphors separate. Only the last two fields split RGB.
  const cycle = Math.floor(frame / 36) % 3
  const amplitude = [[2, 4, 11, 7, 16, 4, 14], [0, 7, 2, 4, 18, 4, 2], [0, 11, 13, 4, 9, 2, 14]][cycle][f]
  const roll = [[-7.5, -10, 12, -19, 15, -5, -2], [0, -3, 10, -8, 11, -1, -3], [0, -7, 14, -16, 9, -4, -4]][cycle][f]
  const phase = [.57, .53, -.105, .36, .71, .11, .54][f]
  const scale = Math.max(s.width / 5, s.height / 8)
  const stops = indices(201).map(i => {
    const y = i / 200
    const dx = wave(y, 8.75, phase) * amplitude / 180
    const dy = Math.max(.002 - y, Math.min(.998 - y, roll / 320))
    return `<stop offset="${y}" stop-color="rgb(${byte(.5 + dx * s.width / scale)},${byte(.5 + dy * s.height / scale)},0)"/>`
  }).join('')
  return fx(s, <>
    {vectorImage(s, `<linearGradient id="roll" x2="0" y2="1">${stops}</linearGradient>` + rect('url(#roll)'))}
    {displace(scale)}
    <feComposite in="shift" in2="SourceGraphic" operator="over" result="rolled" />
    {f >= 5 && splitChannels((f === 5 ? 19 : 28) * s.width / 720, 'rolled')}
  </>)
}
function shutdown(s: Sample) {
  const frame = crtFrame(s)
  const f = frame % 36
  if (f < 7) return frame && !f ? wash(s, 'black') : null
  if (f >= 13) return wash(s, 'black')
  const [rx, ry, value, blur] = [[780, 1020, 253, 24], [465, 663, 253, 22], [324, 238, 253, 20], [227, 25, 169, 13], [146, 21, 112, 14], [24, 24, 65, 15]][f - 7]
  return plate(s, <>
    <rect width={720} height={1280} fill="black" />
    <ellipse cx={358} cy={623} rx={rx} ry={ry} fill={`rgb(${value},${value},${value})`} style={{ filter: `blur(${blur}px)` }} />
    {(f === 10 || f === 11) && <path d="M0 619H720" stroke="#fff" strokeWidth={6} opacity={.056} />}
  </>)
}
function impact(s: Sample) {
  const f = s.time * 30
  if (f <= 0 || f >= 80) return null
  const radius = 44 * f
  const strength = curve(f, [[0, 0], [5, 1], [10, .87], [22, .69], [35, .51], [62, .4], [79, .33]])
  return <>
    {wash(s, `radial-gradient(ellipse 66% 47% at 49% 48%, #ff271800, #ff252d89 46%, #fc3636d9), linear-gradient(14deg, #ff210f65, #ef06145c)`, strength, true)}
    {f < 21 && plate(s, <>
      <defs>
        <filter id={`${s.uid}-heat`} x="-45%" y="-45%" width="190%" height="190%">
          <feTurbulence type="fractalNoise" numOctaves={3} baseFrequency=".018" seed={Math.floor(f / 2)} result="heat" />
          <feDisplacementMap in="SourceGraphic" in2="heat" scale={78} xChannelSelector="R" yChannelSelector="G" />
          <feGaussianBlur stdDeviation={6}/>
        </filter>
      </defs>
      <g transform="translate(350 625)" opacity={ramp(f, 21, 8)}>
        <circle r={radius} stroke="#ff382b" strokeWidth={148} fill="none" style={{ filter: 'blur(36px)' }}/>
        <g filter={`url(#${s.uid}-heat)`}>
          <circle r={radius} stroke="#ffede0" strokeWidth={47} fill="none"/>
          <circle r={radius * 1.11} stroke="#ff9d89" strokeWidth={16} fill="none"/>
        </g>
      </g>
    </>, true)}
  </>
}
function shockLens(s: Sample) {
  if (s.time <= 0 || s.time > .7) return null
  const u = unit(s)
  return lensMap(s, (x, y, r) => {
    const d = (r / u - s.time * 1320) / 94
    const scale = -82 * u * Math.exp(-(d * d)) / Math.max(r, 1)
    return [scale * x, scale * y]
  })
}
function electric(s: Sample) {
  const f = Math.floor(s.time * 30 + .0001) % 38
  if (f < 5 || f >= 25) return null
  if (f >= 11 && f < 17) return wash(s, '#fdfdfd')
  if (f >= 23) return plate(s, <g fill="#fffdd9" style={{ filter: 'drop-shadow(0 0 8px #ffdc59)' }}>
    {indices(11).map(i => <ellipse key={i} rx={4} ry={7 + noise(i, 4) * 10} transform={`translate(${720 * noise(i, 21)} ${1280 * noise(i, 19)}) rotate(${i * 73})`} />)}
  </g>, true)
  // Each drawing holds for two frames. The centre stays open until the two arms meet.
  const entry = f < 11
  const phase = Math.floor((f - 5) / 2)
  const width = [30, 103, 183, 0, 0, 0, 360, 164, 40][phase]
  const angle = [2, -24, -53, 0, 0, 0, 48, 19, -13][phase]
  const color = entry ? '#00f2ff' : '#ffec81'
  const arm = 'M0 12C58 -15 85 -174 75 -265C52 -487 236 -620 572 -596C322 -556 187 -431 179 -292C175 -111 77 12 0 12Z'
  const sparks = 'M-33 -24Q-105 -202 4 -406M195 -183Q264 -373 567 -423M-64 -71Q-267 -328 -91 -686M305 -68Q494 -175 672 -54'
  return plate(s, <g transform={`translate(360 652) rotate(${angle})`}>
    {indices(2).map(i => <g key={i} transform={`rotate(${i * 180}) translate(${phase === 0 ? 103 : 0} ${phase === 0 ? -182 : 0}) scale(${entry ? 1 : -1} 1)`}>
      <g strokeLinejoin="round" fill="white">
        <path d={arm} stroke="#233bff" strokeWidth={width + 72} style={{ filter: 'blur(29px)' }} />
        <path d={arm} stroke={color} strokeWidth={width + (entry ? 54 : 18)} style={{ filter: 'blur(13px)' }}/>
        <path d={arm} stroke="white" strokeWidth={width} style={{ filter: 'blur(4px)' }}/>
      </g>
      <g fill="none">
        <path d={sparks} stroke={color} strokeWidth={width * .56 + 12} style={{ filter: 'blur(11px)' }}/>
        <path d={sparks} stroke="white" strokeWidth={width * .36} style={{ filter: 'blur(3px)' }}/>
      </g>
    </g>)}
  </g>, true)
}

function bokeh(s: Sample) {
  // A shallow, off-centre focus band, not a field of synthetic luminous circles.
  const focus = `<linearGradient id="depth" x2="0" y2="1">${[.12, .53, .76, .62, .26, .29, .13, .05, 0].map((v, i) => `<stop offset="${i / 8}" stop-opacity="${v}"/>`).join('')}</linearGradient>${rect('url(#depth)')}`
  return fx(s, <>
    {soft(3.25 * unit(s))}
    {vectorImage(s, focus, 'depth')}
    <feComposite in="soft" in2="depth" operator="in" />
    <feComposite in2="SourceGraphic" operator="over" />
  </>)
}

function inkWash(s: Sample) {
  const f = s.time * 30 % 90
  const id = `${s.uid}-bleed`
  const spots = [
    [140, -10, 127, 168, curve(f, [[0, 1], [21, .84], [51, .46], [73, .86], [90, 1]])],
    [-14, 235, 171, 242, curve(f, [[0, 1], [18, .36], [30, .28], [46, .78], [90, 1]])],
    [738, 833, 139, 117, curve(f, [[0, 1], [39, 1], [59, .18], [90, 1]])],
    [1, 1074, 213, 200, curve(f, [[0, 1], [41, .9], [78, .61], [84, .45], [90, 1]])],
    [635, 1276, 212, 264, curve(f, [[0, 1], [22, .98], [37, .32], [46, .32], [62, .85], [90, 1]])]
  ]
  return plate(s, <>
    <defs>
      <radialGradient id={`${id}-pool`}><stop offset=".29"/><stop offset=".57" stopOpacity={.93}/><stop offset=".77" stopOpacity={.53}/><stop offset="1" stopOpacity={0}/></radialGradient>
      <filter id={id} x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence type="fractalNoise" seed={37} baseFrequency=".014 .018" numOctaves={4} result="fiber"/>
        <feDisplacementMap in="SourceGraphic" in2="fiber" scale={117} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
    <g filter={`url(#${id})`} fill={`url(#${id}-pool)`}>
      {spots.map(([x, y, w, h, spread], i) => <g key={i} transform={`translate(${x} ${y}) scale(${spread})`}>
        <ellipse rx={w * 1.34} ry={h * 1.28}/>
        {indices(13).map(j => <ellipse key={j} cx={w * .82 * Math.sin(j * 2.4)} cy={h * .76 * Math.cos(j * 2.4)} rx={w * (.23 + .35 * noise(j, i))} ry={h * (.26 + .22 * noise(i, j))} opacity={.62} />)}
      </g>)}
    </g>
  </>)
}

// Start, exclusive end and the two endpoint heights of each purple light sweep.
const neonStrokes = [
  [0, 5, 863, 660], [0, 4, 36, 238], [2, 4, 330, 258], [7, 8, 560, 712], [10, 11, 688, 574],
  [16, 17, 629, 687], [17, 19, 105, 197], [22, 25, 664, 812], [22, 23, 1200, 1035],
  [34, 35, 704, 545], [35, 37, 1154, 856], [35, 38, 760, 428], [40, 44, 1050, 811],
  [40, 44, 384, 508], [43, 44, 1100, 820], [46, 47, 448, 948], [55, 58, 245, 349],
  [55, 58, 997, 872], [62, 65, 819, 627], [62, 65, 234, 358], [64, 65, 980, 620],
  [68, 70, 748, 588], [70, 73, 1040, 666], [71, 73, 744, 825], [73, 74, 251, 468],
  [80, 82, 752, 604], [80, 82, 1060, 875], [83, 85, 284, 485], [83, 85, 1216, 811],
  [86, 88, 1216, 919], [88, 90, -32, 132], [88, 90, 1024, 879]
]
function neon(s: Sample) {
  const f = Math.floor(s.time * 30 + .0001) % 90
  const strokes = neonStrokes.filter(([start, end]) => f >= start && f < end)
  if (!strokes.length) return null
  const d = strokes.map(([, , a, b]) => `M-4 ${a}L724 ${b}`).join('')
  return plate(s, <g fill="none" opacity={strokes.length > 1 ? .97 : .83}>
    <path d={d} stroke="#a40bff" strokeWidth={47} style={{ filter: 'blur(26px)' }}/>
    <path d={d} stroke="#ed5aff" strokeWidth={25} style={{ filter: 'blur(10px)' }}/>
    <path d={d} stroke="#fff5ff" strokeWidth={12} style={{ filter: 'blur(3px)' }}/>
  </g>, true)
}

function shattered(s: Sample) {
  const f = s.time * 30
  if (f >= 90) return null
  const radius = curve(f, [[0, 0], [6, 79], [13, 247], [20, 551], [25, 663]])
  const fall = ramp(f, 23, 86)
  const point = (i: number, ring: number) => {
    const a = (i + .54 * noise(i % 19, ring)) * TAU / 19
    const d = radius * Math.min(1, ring * (.159 + .06 * noise(i % 19, ring + 9)))
    return `${Math.cos(a) * d} ${Math.sin(a) * d}`
  }
  return plate(s, <>
    <rect width={720} height={1280} fill="#f4f9ff" opacity={.104 * ramp(f, 28, 21)}/>
    {f < 29 && <g transform="translate(372 591)" opacity={ramp(f, 29, 23)} fill="none" strokeLinejoin="round">
      {indices(19).map(i => <g key={i}>
        <path d={`M0 0${indices(6).map(j => `L${point(i, j + 1)}`).join('')}`} stroke="#fcfeff" strokeWidth={1 + 3 * noise(i, 4)} opacity={.52}/>
        {indices(5).map(j => noise(i, j + 41) < .48 ? null : <path key={j} d={`M${point(i, j + 1)}L${point(i + 1, j + 1)}L${point(i + 1, j + 2)}Z`} fill="#e0f2ff" fillOpacity={.09} stroke="white" strokeOpacity={.46} strokeWidth={1.8}/>)}
      </g>)}
      <circle r={radius * .09} stroke="white" strokeWidth={3} strokeDasharray="6 4" />
    </g>}
    {f > 22 && <g opacity={ramp(f, 22, 29) * ramp(f, 89, 72)}>
      {indices(98).map(i => {
        const a = i * 2.4
        const distance = 174 + noise(i, 8) * 490 + fall * 280
        const x = 360 + Math.cos(a) * distance
        const y = 630 + Math.sin(a) * distance + fall ** 2 * (420 + noise(i, 4) * 680)
        const scale = .17 + .96 * noise(i, 12) ** 2
        if (x < -100 || x > 820 || y > 1430) return null
        return <g key={i} transform={`translate(${x} ${y}) rotate(${i * 67 + fall * (380 + i)}) scale(${scale} ${scale * (.25 + .75 * Math.abs(wave(fall, 2, i * .41)))})`}>
          <path d="M-41 -64L32 -17L10 71L-20 29Z" fill="#eafaff" fillOpacity={.21} stroke="white" strokeWidth={3} strokeOpacity={.78}/>
          <path d="M-41 -64L32 -17L13 -21L10 71L-1 -25Z" fill="white" opacity={.56 + .42 * wave(fall, 3, i * .71)}/>
        </g>
      })}
    </g>}
  </>)
}

export const SCENE_A: Record<string, SceneRecipe> = {
  卡通渲染: { english: 'Cartoon Render', tags: ['cel shading', '描边', '动漫'], filter: s => contours(s, true) },
  丁达尔光线: { english: 'Tyndall Beams', tags: ['light', '光线', '阳光'], filter: tyndall },
  DV录制框: {
    english: 'DV Recording Frame', tags: ['rec', 'camcorder', '录制', '边框'],
    filter: s => fx(s, <>
      {tone('.672 .139 .092 0 .111  .135 .726 .091 0 .064  .042 .189 .715 0 .07')}
      <feComponentTransfer>
        <feFuncR type="table" tableValues=".04 .11 .235 .38 .517 .625 .74 .837 .885" />
        <feFuncG type="table" tableValues=".05 .12 .228 .363 .517 .629 .75 .843 .885" />
        <feFuncB type="table" tableValues=".06 .12 .25 .365 .52 .651 .76 .843 .87" />
      </feComponentTransfer>
    </>), overlay: dvFrame
  },
  下雨: { english: 'Rain', tags: ['weather', 'particles', '天气', '雨滴'], overlay: rain },
  色差故障: { english: 'Chromatic Glitch', tags: ['rgb', '色散', '故障'], filter: s => tracking(s) },
  三格漫画: { english: 'Three Comic Panels', tags: ['comic', '连环画', '分屏'], filter: comicPanels, overlay: gutters },
  柔和辉光: { english: 'Soft Glow', tags: ['bloom', '光晕', '暖光'], filter: bloom },
  鱼眼: { english: 'Fisheye', tags: ['lens', '畸变', '广角'], filter: fisheye },
  庆祝彩带: { english: 'Confetti Cannon', tags: ['party', '彩纸', '庆祝'], overlay: confetti },
  变黑白: { english: 'Black and White', tags: ['grayscale', '黑白'], filter: s => fx(s, gray(), s.strength * clamp01(s.time / 2)) },
  胶片: { english: 'Film', tags: ['filmstrip', 'vintage', '复古', '颗粒'], filter: filmStrip, overlay: sprockets },
  荧光线描: { english: 'Fluorescent Outline', tags: ['neon', '线稿', '轮廓'], filter: s => contours(s, false) },
  冲击波: { english: 'Shock Wave', tags: ['blast', '能量', '冲击'], filter: shockLens, overlay: impact },
  飘雪: { english: 'Falling Snow', tags: ['weather', 'particles', '天气', '雪花'], overlay: snow },
  报纸_今日热门: {
    english: 'Newspaper Headlines', tags: ['press', '报刊', '头条'],
    filter: s => fx(s, tone('.688 .29 .073 0 .019  .087 .851 .16 0 -.02  -.099 .423 .723 0 -.018')), overlay: newspaper
  },
  彩虹棱镜: { english: 'Rainbow Prism', tags: ['prism', '色散', '折射'], filter: prism, overlay: prismFlares },
  移轴模糊: { english: 'Tilt Shift', tags: ['miniature', '微缩', '虚化'], filter: tiltShift },
  倒计时: {
    english: 'Countdown', tags: ['timer', '数字', '开场'],
    filter: s => s.time < 1.94 ? fx(s, soft(10.4 * ramp(s.time, 1.94, 0) * unit(s))) : null, overlay: countdown
  },
  水波纹: { english: 'Water Ripple', tags: ['wave', '涟漪', '水面'], filter: ripple },
  网点丝印: { english: 'Halftone Screen Print', tags: ['sepia', '印刷', '网点'], filter: s => halftone(s, true) },
  马赛克: { english: 'Mosaic', tags: ['pixel', '像素'], filter: mosaic },
  光斑虚化: { english: 'Bokeh Defocus', tags: ['焦外', '柔焦', 'depth of field'], filter: bokeh },
  电影感画幅: {
    english: 'Cinema Letterbox', tags: ['cinema', 'letterbox', '画幅'],
    overlay: s => wash(s, 'linear-gradient(#000 14.0625%, transparent 14.0625% 85.9375%, #000 85.9375%)')
  },
  树影: { english: 'Dappled Sunlight', tags: ['sunbeam', '树荫', '光斑'], overlay: dapple },
  变焦推镜: { english: 'Zoom Push', tags: ['punch in', '运镜', '推进'], filter: pushIn },
  满屏问号: { english: 'Question Marks', tags: ['reaction', '疑问', '搞笑'], overlay: questions },
  彩色负片: { english: 'Color Negative', tags: ['spectrum', '反色', '热成像'], filter: falseColor },
  烟花: { english: 'Fireworks', tags: ['spark', '烟火', '庆典'], overlay: fireworks },
  毛玻璃: { english: 'Frosted Glass', tags: ['frost', '冰霜', '玻璃'], overlay: frosted },
  隔行扫描: { english: 'Interlaced Scanlines', tags: ['retro', 'vhs', '扫描'], filter: interlace },
  复古漫画: { english: 'Vintage Comic', tags: ['print', '网点', '漫画'], filter: s => halftone(s, false) },
  流动烟雾: { english: 'Drifting Mist', tags: ['smoke', '薄雾', '云雾'], filter: s => ({ css: `brightness(${1 + s.strength * .074}) saturate(${1 + s.strength * .12})` }), overlay: smoke },
  聚光灯: {
    english: 'Spotlight', tags: ['stage', '舞台', '聚焦'],
    overlay: s => wash(s, `radial-gradient(circle ${unit(s) * (643 + 16 * wave(s.time, 2.1))}px at 50% 49%, transparent 46%, #0001 56%, #0004 67%, #000b 82%, black 100%)`)
  },
  望远镜: { english: 'Binoculars', tags: ['night vision', '夜视', '镜头'], filter: s => fx(s, tone('.25 0 0 0 0  0 .95 0 0 0  0 0 .4 0 0')), overlay: binoculars },
  回弹摇摆: { english: 'Rebound Swing', tags: ['bounce', '摆动', '运镜'], filter: swing },
  胶片漏光: { english: 'Film Light Leak', tags: ['warm', 'flare', '暖光'], overlay: lightLeak },
  格纹纸质: { english: 'Woven Paper', tags: ['paper', '格纹', '纸张'], overlay: graphPaper },
  电光漩涡: { english: 'Electric Vortex', tags: ['spiral', '电光', '闪白'], overlay: electric },
  镜像: { english: 'Mirror', tags: ['flip', '水平翻转'], filter: () => ({ css: 'none', transform: 'scaleX(-1)' }) },
  电视关机: { english: 'TV Shutdown', tags: ['crt', '电视', '关屏'], filter: shutdownSlip, overlay: shutdown },
  水墨晕染: { english: 'Ink Wash', tags: ['水墨', '晕染', 'ink bleed'], overlay: inkWash },
  夜视框: { english: 'Night Viewfinder', tags: ['scope', '瞄准', '取景框'], overlay: nightFinder },
  落叶: { english: 'Falling Leaves', tags: ['autumn', '秋天', '枫叶'], overlay: autumn },
  暗角: { english: 'Vignette', tags: ['lens', '暗边', '镜头'], overlay: s => wash(s, 'radial-gradient(ellipse closest-side, transparent 54%, #0001 72%, #0004 91%, #000a 127%, #000d 142%)') },
  九屏: { english: 'Nine Screens', tags: ['tile', '九宫格', '分屏'], filter: nineGrid },
  霓虹灯: { english: 'Neon Lights', tags: ['紫光', '霓虹', 'laser'], filter: s => fx(s, tone('.85 0 0 0 0  0 .808 0 0 0  0 0 .9 0 0')), overlay: neon },
  动感模糊: { english: 'Motion Blur', tags: ['speed', '拖影', '横向模糊'], filter: motionBlur },
  哈哈弹幕: { english: 'Laughing Comments', tags: ['danmaku', '弹幕', '搞笑'], overlay: laughter },
  玻璃破碎: { english: 'Shattered Glass', tags: ['玻璃', '裂纹', 'shards'], overlay: shattered },
  蒸汽波: { english: 'Vaporwave', tags: ['synthwave', '复古', '渐变'], overlay: vapor }
}
