import { clamp, track } from './animation'

const tau = 2 * Math.PI
const fract = (x: number) => x - Math.floor(x)
// Index a persistent particle, never the frame. Seeking backwards and rendering
// the same composition on multiple workers must give identical positions.
function sample(i: number, lane: number) {
  return fract(Math.sin(i * 138.19 + lane * 74.93) * 43758.546)
}

export function Spark({ x, y, r, color = '#fff8d2', angle = 0, thin = false }: {
  x: number; y: number; r: number; color?: string; angle?: number; thin?: boolean
}) {
  if (r < .25) return null
  return <path transform={`translate(${x} ${y}) rotate(${angle}) scale(${r})`}
    d={thin ? 'M0-1Q.04-.05 .84 0Q.04.05 0 1Q-.04.05-.84 0Q-.04-.05 0-1Z' : 'M0-1Q.15-.19 .87 0Q.15.19 0 1Q-.15.19-.87 0Q-.15-.19 0-1Z'} fill={color} />
}

// Draw heat behind the edited run, in its own centered coordinates. The two
// flame stickers have different cel counts, but both streak up-right/down-left.
export function FireEdge({ f, n, width, height, id, edge }: {
  f: number; n: number; width: number; height: number; id: string; edge: number
}) {
  const compact = n === 43
  const phase = tau * Math.floor(f + .0001) / (compact ? 15 : 30)
  const w = width / 2, h = height * (compact ? .42 : .43)
  const k = Math.min(1, width / 490, height / 210)
  const tongues = Array.from({ length: 36 }, (_, i) => {
    const side = i % 2 ? 1 : -1
    const u = Math.floor(i / 2) / 17
    const theta = phase * (side === 1 ? 2 : 3) + 15 * u + side * 2 + sample(i, 3) * 2
    const crest = .5 + .5 * Math.cos(theta)
    const wave = .5 + .5 * Math.sin(phase * 2 - u * 10 + side)
    const x = (2 * u - 1) * w * .96 - side * (crest * 24 + 2) * k
    const y = side * (h - k * (8 + 33 * sample(i, 8)))
    const radius = k * (18 + 34 * sample(i, 2) + 20 * wave)
    const size = k * (compact ? .9 : 1.13) * (24 + 49 * crest + 28 * wave + (i % 11 ? 0 : 21))
    return { x, y, size, side, radius, crest, wave }
  })
  const flame = 'M-1 0C-1-.49-.86-1.08-.17-.98C.42-1.02.27-.72.67-.65C1.32-.46.84.14.41.35Q-.9.87-1 0Z'
  return <>
    <use href={`#${id}-run`} strokeWidth={edge + k * 34} fill="#e33917" stroke="#ff3217" opacity=".64" />
    {['#eb0c08', '#ff7525', '#ffea35'].map((fill, layer) => <g key={fill} fill={fill} opacity={layer === 1 ? .87 : .94}>
      {tongues.map(({ x, y, side, radius, size, wave, crest }, i) => {
        if (layer === 2 && wave + crest + sample(i, 7) * .54 < 1.58) return null
        const length = size * [1, .87, .79][layer]
        return <path key={i} d={flame} transform={`translate(${x} ${y}) skewX(${-12 - 26 * wave}) scale(${-side * radius * (1 - .08 * layer)} ${-side * length})`} />
      })}
    </g>)}
    {Array.from({ length: 94 }, (_, i) => {
      const side = i % 2 ? 1 : -1
      const life = fract(phase / tau * (2 + i % 3) + sample(i, 5))
      const edgePoint = i % 5 === 0
      const x = (edgePoint ? -side * w : w * (2 * sample(i, 3) - 1)) - side * life * k * 62
      const y = (edgePoint ? h * (2 * sample(i, 4) - 1) : side * (h + k * 31)) + side * life * k * (51 + 46 * sample(i, 7))
      const r = k * (3 + 12 * sample(i, 1)) * Math.sin(Math.PI * life)
      return <path key={i} d="M-1 0L-.37-.69 1-.53 .56.18-.7 1Z" fill={i % 6 ? '#ff1a0e' : '#ff8c29'}
        transform={`translate(${x} ${y}) rotate(${-41 + 85 * sample(i, 9)}) scale(${r * 1.34} ${r * .75})`} />
    })}
  </>
}

// Patchy gold first appears *inside* the actual lettering. A fixed noise field
// and a moving threshold uncover the strokes instead of flickering whole words.
export function FoilMask({ f, id }: { f: number; id: string }) {
  const threshold = track(f, 0, 1, 2, .8, 4, .63, 6, .49, 8, .34, 10, .03, 11, -.2)
  return <>
    <filter id={`${id}-noise`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".037 .049" numOctaves={3} seed={14} />
      <feColorMatrix values={`0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  23 0 0 0 ${-23 * threshold}`} />
    </filter>
    <mask id={`${id}-foil`} maskUnits="userSpaceOnUse" x={-550} y={-285} width={1100} height={570}>
      <rect x={-550} y={-285} width={1100} height={570} filter={`url(#${id}-noise)`} />
    </mask>
  </>
}

export function FoilDust({ f, id, width, height }: { f: number; id: string; width: number; height: number }) {
  if (f > 29 || f <= 0) return null
  const flare = track(f, 0, 0, 4, .76, 7, 1, 11, .23, 16, 0)
  return <>
    <defs><radialGradient id={`${id}-gold-dust`}>
      <stop stopColor="#fffee1" /><stop offset=".16" stopColor="#ffedbd" stopOpacity=".7" />
      <stop offset=".38" stopColor="#ffcd73" stopOpacity=".18" /><stop offset="1" stopColor="#ffb65a" stopOpacity="0" />
    </radialGradient></defs>
    <ellipse rx={width * .81} ry={height * 1.87} fill={`url(#${id}-gold-dust)`} opacity={flare * .21} />
    {Array.from({ length: 185 }, (_, i) => {
      const t = (f - sample(i, 1) * 7) / (6 + sample(i, 2) * 16)
      if (t < 0 || t > 1) return null
      const x = (sample(i, 3) - .5) * width * (1 + t * .41)
      const y = (sample(i, 4) - .5) * height * (1.1 + t * 1.8) - t * 15
      const r = (i % 15 === 0 ? 25 : 1 + 6 * sample(i, 5)) * Math.sin(t * Math.PI) ** 2
      return <g key={i}>
        <circle cx={x} cy={y} r={r * 3.7} fill={`url(#${id}-gold-dust)`} />
        <Spark x={x} y={y} r={r * 1.28} angle={28} color="#ffffed" thin />
      </g>
    })}
  </>
}

// The impact streaks radiate out from the lettering. Avoid building multiple
// nested copies of the stroke tree: Chrome can return an empty composite at
// the peak of the zoom, particularly with detailed brush typefaces.
export function ImpactTrails({ id, width, height, color, strength }: {
  id: string; width: number; height: number; color: string; strength: number
}) {
  const w = width * .82, h = height * .83
  return <g opacity={strength} transform={`scale(${w} ${h})`}>
    <defs>
      <radialGradient id={`${id}-impact`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1">
        <stop offset=".26" stopColor="#fffaf3" />
        <stop offset=".49" stopColor={color} stopOpacity=".92" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse rx={1} ry={.84} fill={`url(#${id}-impact)`} opacity=".47" />
    {Array.from({ length: 42 }, (_, i) => {
      const angle = (i % 2 ? 180 : 0) + (Math.floor(i / 2) - 10) * 4.15
      const breadth = .018 + .04 * sample(i, 1)
      return <path key={i} d={`M.19 0L1 ${-breadth}V${breadth}Z`} transform={`rotate(${angle})`}
        fill={`url(#${id}-impact)`} opacity={.33 + .53 * sample(i, 2)} />
    })}
  </g>
}

export function GoldOrbit({ f, id }: { f: number; id: string }) {
  // Opposite comet heads pass 12 o'clock around frames 3 and 40.
  const phase = 76 + 180 * f / 37.5
  // Small dashes with round caps share a path per brightness band. This keeps
  // the two moving tails inexpensive even during the zoomed lettering flash.
  const dust = Array.from({ length: 8 }, () => '')
  for (let i = 0; i < 380; i++) {
    const u = fract(sample(i, 0) + f * .021)
    const a = -u * 1.93
    const radius = 208 + (sample(i, 2) - .5) * (sample(i, 3) > .78 ? 66 : 20) * (.7 + u)
    const glow = Math.sin(Math.PI * u) ** .6 * (.6 + .38 * Math.sin(f * .85 + i))
    const band = Math.floor(glow * 4) + (i % 3 ? 0 : 4)
    dust[band] += `M${(radius * Math.cos(a)).toFixed(1)} ${(radius * Math.sin(a)).toFixed(1)}h.01`
  }
  return <g transform={`translate(480 270) rotate(${phase})`}>
    <defs>
      <linearGradient id={`${id}-comet`} x1="0" x2=".95" y1="0" y2=".25">
        <stop stopColor="#ff9235" stopOpacity="0" /><stop offset=".54" stopColor="#ffa631" stopOpacity=".74" />
        <stop offset=".9" stopColor="#fff8ba" /><stop offset="1" stopColor="#fffce3" />
      </linearGradient>
    </defs>
    {[0, 180].map(angle => <g key={angle} transform={`rotate(${angle})`}>
        <path d="M-23-207A208 208 0 0 1 208 0" fill="none" stroke="#ff9e24" strokeWidth="22" opacity=".19" />
        <path d="M-33-203C122-238 220-118 218-28L210 2Q205 4 199-20C184-137 103-212-33-203Z" fill={`url(#${id}-comet)`} />
        <path d="M42-203A208 208 0 0 1 207-22" fill="none" stroke="#fffad7" opacity=".88" strokeWidth="7" strokeLinecap="round" />
        {dust.map((d, i) => <path key={i} d={d} fill="none" stroke={i < 4 ? '#ffbc55' : '#fffce2'}
          strokeWidth={1.6 + (i % 4) * .75} strokeLinecap="round" opacity={.1 + (i % 4) * .25} />)}
    </g>)}
  </g>
}

export function SnowWake({ f, id, width, height }: { f: number; id: string; width: number; height: number }) {
  if (f < 1 || f > 30) return null
  const sweep = clamp((f - 3) / 13)
  return <>
    <defs><radialGradient id={`${id}-snow`}>
      <stop stopColor="white" /><stop offset=".13" stopColor="#e4f9ff" stopOpacity=".92" />
      <stop offset=".43" stopColor="#bef0ff" stopOpacity=".24" /><stop offset="1" stopColor="#c9eeff" stopOpacity="0" />
    </radialGradient></defs>
    <ellipse cx={(sweep - .5) * width * .85} rx={width * .24} ry={height * 1.07} fill={`url(#${id}-snow)`} opacity={track(f, 1, 0, 4, .8, 9, .55, 18, 0)} />
    {Array.from({ length: 284 }, (_, i) => {
      const u = sample(i, 1)
      const t = (f - u * 11 - sample(i, 2) * 3) / (6 + sample(i, 3) * 10)
      if (t <= 0 || t >= 1) return null
      const x = width * (u - .5) * 1.06 + (sample(i, 4) - .5) * t * 93
      const y = (sample(i, 5) - .5) * height * (1.18 + t * 1.61) + 22 * t
      const r = (.8 + sample(i, 6) ** 3 * 5.8) * Math.sin(Math.PI * t)
      return <g key={i} opacity={.56 + .43 * Math.cos(i + f * .9)}>
        <ellipse cx={x} cy={y} rx={3.5 * r} ry={5 * r} fill={`url(#${id}-snow)`} />
        <ellipse cx={x} cy={y} rx={.52 * r} ry={r} fill="#f4ffff" />
      </g>
    })}
  </>
}
