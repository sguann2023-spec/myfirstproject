import type { PersonRecipe, PersonSample } from './recipe'
import { body, envelope, frame, Gradient, key, Neon, pathOf, sides, SPARK, type Point } from './people-art'
import { clamp01, FILL, fract, indices, noise, TAU, wave } from './visual'

function BrokenHeart(s: PersonSample) {
  const t = frame(s)
  if (t < 6 || t >= 63) return null
  const sx = key(t, [[6, 0.04], [11, 0.09], [18, 0.43], [22, 0.92], [25, 1]])
  const sy = key(t, [[6, 0.05], [11, 0.13], [14, 0.45], [19, 0.8], [23, 1]])
  const edge = 'M0 57C-19 39 -62 9 -62 -21C-62 -57 -23 -69 0 -37C23 -69 62 -57 62 -21C62 9 19 39 0 57Z'
  // The outline burns away from its tip upwards. Each bead keeps falling
  // independently after the section of tube that emitted it is gone.
  const burn = (time: number) => key(time, [[29, 64], [38, 39], [44, 1], [48, -26], [52, -65]])
  return <g transform={`translate(0 ${-114 + 18 * sy})`}>
    <defs>
      <clipPath id={`${s.uid}-burn`}><rect x={-95} y={-95} width={190} height={95 + burn(t)} /></clipPath>
      <radialGradient id={`${s.uid}-ember`}>
        <stop stopColor="#fff" /><stop offset=".25" stopColor="#ffffe7" /><stop offset=".43" stopColor="#ffdf83" />
        <stop offset=".65" stopColor="#ff541a" stopOpacity={0.6} /><stop offset="1" stopColor="#ff3525" stopOpacity={0} />
      </radialGradient>
    </defs>
    {t < 52 && <g clipPath={`url(#${s.uid}-burn)`}>
      <g transform={`scale(${sx} ${sy})`}><Neon d={edge} color="#ff7934" core="#ffffdd" size={6.4} halo={1.18} /></g>
    </g>}
    {t < 19 && <circle r={10} fill={`url(#${s.uid}-ember)`} opacity={clamp01((19 - t) / 5)} />}
    {t >= 29 && indices(68).map((i) => {
      const birth = 29 + 22 * Math.sqrt(i / 68)
      const age = t - birth
      const life = 8 + 4 * noise(i, 1)
      if (age < 0 || age >= life) return null
      const y = burn(birth)
      const radius = key(y, [[-60, 31], [-28, 55], [0, 53], [46, 14], [64, 2]])
      const x = (i % 2 ? 1 : -1) * radius * (0.14 + 0.88 * noise(i, 2))
      const fade = clamp01((life - age) / 5)
      return <ellipse key={i} cx={x + (noise(i, 3) - 0.5) * age} cy={y + age * (3.5 + noise(i, 4) * 3) + age * age * 0.18}
        rx={6 + 8 * fade} ry={7 + 10 * fade} fill={`url(#${s.uid}-ember)`} opacity={Math.sqrt(fade)} />
    })}
  </g>
}

function Tail({ time }: PersonSample) {
  const f = wave(time, 0.8, 0.17)
  const h = wave(time, 0.8, 0.03)
  const x = 325 + h * 8
  const y = -47 + 22 * h
  const path = `M${117 - 6 * f} ${-56 - 57 * f}C${186 - h * 8} ${-42 - 157 * f} ${205 + 27 * f} ${-44 + 136 * f} ${x} ${y}`
  return <g>
    <Neon d={path} color="#ffad68" size={11} core="#fff9d9" />
    <g transform={`translate(${x} ${y}) rotate(${-53 * f})`}>
      <Neon d="M-11 -17L15 0L-9 17L-5 0Z" color="#ffc373" size={6} core="#fffbe6" />
    </g>
  </g>
}

const STAR = 'M0 -67L19 -29L65 -24L34 7L42 51L0 30L-44 50L-35 6L-66 -24L-19 -30Z'
function StarBurst(s: PersonSample) {
  const t = frame(s)
  if (t < 4 || t >= 41) return null
  const r = key(t, [[6, 0.21], [9, 0.86], [12, 0.97], [20, 1.14], [28, 1.36]])
  const alpha = envelope(t, 6, 9, 17, 29)
  return <>
    <g opacity={alpha}>
      {[[12, -213, 8], [-166, -124, -19], [177, -126, -7], [-201, 92, 21], [208, 78, 9], [136, 209, -7], [-128, 204, 5]].map(([x, y, angle], i) => {
        const turn = angle + 2.4 * (t - 12)
        const scale = key(t, [[6, 0.05], [10, 0.87], [15, 1.06], [25, 1.21]])
        return <g key={i} transform={`translate(${10 + x * r} ${-65 + y * r}) rotate(${turn}) scale(${scale})`}>
          <Neon d={STAR} color="#49e2db" core="#edfffe" size={4.4} />
          <path d={STAR} stroke="#d7fffa" strokeWidth={1.5} strokeDasharray="8 9 20 3" fill="none" transform="rotate(-5) scale(.93)" />
          {indices(7).map((n) => <circle key={n} cx={140 * (noise(i * 7 + n, 41) - 0.5)} cy={145 * (noise(i * 7 + n, 42) - 0.5)} r={noise(i * 7 + n, 43) * 4} fill="white" />)}
        </g>
      })}
    </g>
    {sides.map((d) => <g key={d} opacity={envelope(t, 4, 7, 23, 41)} transform={`translate(${4 + d * 18} ${-191 - 5.9 * Math.max(0, t - 17)})`}>
      <path d={SPARK} transform={`scale(${14 - Math.min(9, t / 4)} ${17 + 9 * wave(s.time, 1.9)})`} fill="#fff2bb" style={{ filter: 'drop-shadow(0 0 3px #ffce8c)' }} />
    </g>)}
  </>
}

function Fireflies(s: PersonSample) {
  const t = frame(s)
  if (t >= 42) return null
  const spread = 0.33 + 0.066 * t
  const shrink = envelope(t, -3, 4, 15, 37)
  const orbit = pathOf(82, (p) => {
    const angle = -0.37 * TAU + TAU * p * 0.89
    return [313 * Math.cos(angle), 118 * Math.sin(angle)]
  })
  return <g opacity={envelope(t, -2, 3, 25, 42)}>
    <defs>
      <radialGradient id={`${s.uid}-mote`}><stop stopColor="#fff" /><stop offset="0.45" stopColor="#fffff8" /><stop offset="0.6" stopColor="#fff1cf" /><stop offset="0.72" stopColor="#ffb35d" stopOpacity={0.81} /><stop offset="1" stopColor="#ef89bd" stopOpacity={0} /></radialGradient>
    </defs>
    <g transform={`rotate(-19) scale(${0.48 + t * 0.047})`} opacity={shrink}>
      <path d={orbit} fill="none" stroke="#fff9f1" strokeWidth={24 * shrink} strokeLinecap="round" style={{ filter: 'blur(5px)' }} />
      <path d={orbit} fill="none" stroke="#fff" strokeWidth={9 * shrink} />
    </g>
    {indices(39).map((i) => {
      const ang = noise(i, 12) * TAU + t * (0.013 + noise(i, 9) * 0.032)
      const a = noise(i, 3) ** 0.39 * 341
      const z = (17 + 34 * noise(i, 4)) * (0.53 + 0.47 * shrink) * envelope(t, -3, noise(i, 6) * 8, 22 + 7 * noise(i, 7), 32 + 10 * noise(i, 8))
      return <circle key={i} cx={Math.cos(ang) * a * spread} cy={Math.sin(ang) * a * spread * (i % 3 ? 0.47 : 0.88) - 41 - t * 2} r={z} fill={`url(#${s.uid}-mote)`} />
    })}
  </g>
}

// The glowing spirit doubles back several times. Interpolate a position-only
// spline and sample its recent history to get a deterministic tapered trail.
const FLIGHT: Point[] = [[155, 383], [217, 425], [301, 474], [380, 538], [456, 590], [501, 600], [526, 565], [529, 523], [478, 462], [382, 428], [286, 410], [228, 424], [245, 447], [327, 439], [402, 412], [453, 404], [438, 453], [352, 551], [251, 631], [206, 698], [254, 733], [339, 760], [429, 803], [480, 844], [490, 900], [441, 953], [361, 977], [279, 979], [204, 934], [180, 877], [220, 793], [235, 704], [210, 639], [111, 601], [24, 532], [30, 448], [123, 402], [259, 415], [370, 496], [480, 574], [557, 641], [619, 727], [651, 810], [673, 920], [700, 1030]]
function ghostAt(t: number): Point {
  const i = Math.min(FLIGHT.length - 2, Math.floor(Math.max(0, t) / 2))
  const f = clamp01(t / 2 - i)
  const a = FLIGHT[Math.max(0, i - 1)], b = FLIGHT[i], c = FLIGHT[i + 1], d = FLIGHT[Math.min(i + 2, FLIGHT.length - 1)]
  const coord = (axis: number) => b[axis] + 0.5 * f * ((c[axis] - a[axis]) + f * (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis] + f * (3 * (b[axis] - c[axis]) + d[axis] - a[axis])))
  return [coord(0), coord(1)]
}
function Ghost(s: PersonSample) {
  const t = frame(s)
  const [x, y] = ghostAt(t)
  const trail = pathOf(28, (p) => ghostAt(t - p * 5.8))
  return <g transform="translate(-346 -666)" opacity={envelope(t, 0, 5, 80, 88)}>
    <Neon d={trail} color="#df37fc" size={9} />
    <path d={pathOf(16, (p) => ghostAt(t - p * 2.5))} stroke="#fff8fb" strokeLinecap="round" strokeWidth={11} fill="none" />
    <ellipse cx={x} cy={y} rx={32} ry={29} fill="#ff52cc" opacity={0.76} style={{ filter: 'blur(9px)' }} />
    <path transform={`translate(${x} ${y}) rotate(${20 * wave(s.time, 2)})`} d="M-18 11Q-21 -15 -6 -17Q14 -24 18 -4L19 17L8 12L1 19L-7 13L-17 19Z" fill="#fff0fe" />
    <path d={`M${x - 6} ${y - 3}v5m11 -5v5`} stroke="#c143df" strokeWidth={3.6} strokeLinecap="round" />
  </g>
}

function Notes(s: PersonSample) {
  const t = frame(s)
  const appear = clamp01((t - 3) / 14)
  if (appear <= 0) return null
  return <g opacity={appear} style={{ filter: 'drop-shadow(0 0 7px #18ddeb)' }}>
    {sides.map((d) => <g key={d} transform={`translate(${d * 111 - 10} ${7 + 14 * wave(s.time, 0.44, d * 0.2)})`}>
      {indices(7).map((i) => {
        const p = fract(t / 38 + i / 7)
        const x = (noise(i, 15) - 0.5) * (32 + 57 * p) + 12 * wave(s.time, 1.1, i / 7)
        const y = 17 - p * 80 + (d === 1 && i % 2 ? clamp01((t - 62) / 16) * 222 : 0)
        return <g key={i} opacity={(1 - p * p) * clamp01((t - 2 - i * 2.4) / 9)} transform={`translate(${x} ${y}) rotate(${27 * wave(s.time, 1.03, i * 0.8)}) scale(${(1.6 - p) * (0.61 + noise(i, 31) * 0.67)})`}>
          <path d={i % 2 ? 'M-9 6V-10L9 -14V2M-9 -5L9 -9' : 'M-5 6V-13Q7 -11 8 -4'} stroke="#64faff" strokeWidth={3.1} fill="none" />
          <ellipse cx={i % 2 ? -12 : -8} cy={7} rx={5.6} ry={4.2} fill="#fff" />
          {i % 2 === 1 && <ellipse cx={6} cy={3} rx={5.6} ry={4.2} fill="#fff" />}
        </g>
      })}
    </g>)}
  </g>
}

function Arrow(s: PersonSample) {
  const t = frame(s) % 69
  if (t >= 62) return null
  // Flow from below the left shoulder, over the crown and down the left
  // edge, around the front of the waist and up behind the right shoulder.
  const waypoints: [number, number, number, number, number, number][] = [
    [0, -207, 297, -117, 0.23, 0.65], [4, -241, 157, -108, 0.4, 0.72], [9, -216, 31, -53, 0.54, 0.66],
    [13, -139, -149, -45, 0.6, 0.66], [16, -39, -296, -21, 0.98, 0.84], [20, -137, -241, -39, 0.85, 0.75],
    [25, -250, -201, -36, 0.8, 0.82], [29, -344, -141, 85, 0.51, 0.86], [34, -296, -32, 80, 0.97, 0.86],
    [37, -271, 14, 67, 1.42, 1], [41, -119, 119, 23, 1.32, 1.09], [43, 46, 162, -1, 1.58, 1.13], [45, 202, 148, -11, 1.47, 1],
    [48, 391, 104, -57, 0.95, 1], [52, 418, -64, -102, 0.52, 0.66], [55, 319, -118, -108, 0.36, 0.64], [62, 411, -65, -134, 0.16, 0.42]
  ]
  const value = (j: number) => key(t, waypoints.map((k) => [k[0], k[j]]))
  return <g transform={`translate(${value(1)} ${value(2)}) rotate(${value(3)}) scale(${value(4)} ${value(5)})`} opacity={envelope(t, -1, 3, 59, 62)}>
    <Neon d="M-191 -79Q-58 -19 109 -48L105 -82L208 -22L113 82L117 49Q-57 95 -229 13L-137 -6Z" color="#ffb526" core="#fffde0" size={10} />
    <path d="M-191 -79Q-58 -19 109 -48M117 49Q-57 95 -229 13" fill="none" stroke="#f2ffff" strokeWidth={3.6} transform="translate(1 4)" />
  </g>
}

function Coins(s: PersonSample) {
  const z = Math.min(s.width, s.height) / 720
  const tracks = [
    // Native coin streams are concentrated at the two sides of the frame.
    // x, first y, initial speed, acceleration, radius, axis, spin phase
    [19, 363, 19.5, 0.32, 92, -34, 1.72], [138, 141, 24, 0.27, 32, 27, 0.48],
    [655, 580, 33, 0.21, 46, 73, 1.11], [88, 4, 10.1, 0.22, 22, 18, -0.52],
    [441, -15, 26, 0.39, 45, 81, 0.02], [24, -14, 28, 0.2, 25, 44, 1.7],
    [679, -688, 24, 0.29, 68, 14, 0.17], [173, -203, 7.4, 0.15, 34, -25, -0.15],
    [111, -210, 14, 0.37, 44, -23, 0.3], [29, -872, 10, 0.18, 88, 11, 0.92],
    [645, -1315, 18, 0.18, 60, -46, -0.25]
  ]
  return <svg viewBox={`0 0 ${s.width} ${s.height}`} width="100%" height="100%" style={FILL}>
    <defs>
      <Gradient id={`${s.uid}-metal`} colors={['#fee390', '#ffcf63', '#eba343', '#dd7631', '#fbbb54']} />
      <Gradient id={`${s.uid}-edge`} colors={['#ffce78', '#c56522', '#ffda76', '#bc5a27', '#eb9d4a']} />
    </defs>
    <g opacity={s.strength}>
      {tracks.map(([x, initial, speed, acceleration, r, angle, phase], i) => {
        const t = (s.time * 30) % 69
        const y = initial + speed * t + acceleration * t * t
        if (y < -r || y > 1280 + r) return null
        const spin = phase + t * (0.17 + i % 3 * 0.04)
        const thin = Math.max(0.09, Math.abs(Math.cos(spin)))
        const thickness = 7.8 * Math.abs(Math.sin(spin))
        const scale = z * r / 50
        return <g key={i} transform={`translate(${(x + 12 * wave(t, 0.016, i / 5)) * s.width / 720} ${y * s.height / 1280}) rotate(${angle + t * 0.95}) scale(${scale})`}>
          <ellipse cy={thickness} rx={50} ry={50 * thin} fill={`url(#${s.uid}-edge)`} />
          <g transform={`scale(1 ${thin})`}>
            <circle r={49} fill={`url(#${s.uid}-metal)`} stroke="#ffc266" strokeWidth={2} />
            <circle r={36} fill="none" stroke="#e78336" strokeWidth={4} />
            <path d="M-39 -13Q-31 -38 -5 -41M20 34Q39 23 39 9" stroke="#ffe689" fill="none" strokeWidth={5} />
            <rect x={-13} y={-13} width={26} height={26} rx={3} fill="#c35e25" stroke="#ffd879" strokeWidth={4} />
            <path d={SPARK} transform="translate(-27 -27) scale(13)" fill="#fffaf0" opacity={Math.abs(wave(t, 0.073, i)) ** 8} />
          </g>
        </g>
      })}
    </g>
  </svg>
}

export const motionEffects: Record<string, PersonRecipe> = {
  金币掉落: { english: 'Falling coins', tags: ['gold', 'money', 'spin'], anchor: 'screen', overlay: Coins },
  箭头环绕: body('Orbiting arrow', ['yellow', 'neon', 'ribbon'], Arrow),
  破碎的心: body('Broken heart', ['crack', 'heartbreak', 'neon'], BrokenHeart),
  音符拖尾: body('Note trails', ['music', 'cyan', 'hands'], Notes),
  星光放射: body('Star radiance', ['burst', 'stars', 'sparkle'], StarBurst),
  恶魔尾巴: body('Devil tail', ['arrow', 'neon', 'wiggle'], Tail),
  幽灵: body('Ghost', ['purple', 'spirit', 'trail'], Ghost),
  萤火: body('Fireflies', ['orbit', 'glowing', 'particles'], Fireflies)
}
