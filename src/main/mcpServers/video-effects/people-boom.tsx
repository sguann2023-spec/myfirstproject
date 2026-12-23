import type { PersonSample } from './recipe'
import { envelope, frame, key, pathOf, type Point } from './people-art'
import { clamp01, indices, noise, TAU } from './visual'

const B = 'M-39 -49Q-26 -58 5 -57C38 -57 44 -20 26 -7C49 -2 48 42 23 49Q-8 58 -38 51Z M-15 -33L4 -34C21 -33 19 -14 3 -14L-15 -13Z M-15 9L6 8C24 8 24 29 7 30L-15 31Z'
const O = 'M-43 -22Q-42 -55 -7 -57Q39 -60 42 -25L42 20Q42 54 4 56Q-40 59 -43 26Z M-16 -17Q-17 -32 0 -33Q17 -33 17 -15L17 16Q17 32 1 32Q-16 32 -16 14Z'
const M = 'M-52 48L-56 -46Q-55 -57 -39 -56L-25 -55L0 -20L22 -54Q44 -61 51 -51L54 48Q53 55 29 53L23 13L6 34Q0 39 -7 35L-25 15L-24 52Q-42 56 -52 48Z'
const EXCLAMATION = 'M-16 -50Q-8 -57 12 -54L8 19Q0 23 -12 20Z M-15 39Q-15 26 -1 26Q14 26 13 40Q12 55 -2 54Q-16 53 -15 39Z'

function Tube({ path, width }: { path: string; width: number }) {
  return <g strokeLinecap="round" strokeLinejoin="round" fill="none">
    <path d={path} stroke="#823fee" strokeWidth={width * 4.5} opacity={0.62} style={{ filter: 'blur(10px)' }} />
    <path d={path} stroke="#ff789c" transform="translate(-3 -1)" strokeWidth={width * 1.8} style={{ filter: 'blur(3px)' }} />
    <path d={path} stroke="#896dff" transform="translate(3 1)" strokeWidth={width * 1.8} style={{ filter: 'blur(3px)' }} />
    <path d={path} stroke="#ffecff" strokeWidth={width} />
  </g>
}

function Lettering({ t, id }: { t: number; id: string }) {
  const z = key(t, [[29, 0.34], [32, 0.74], [36, 0.93], [40, 1], [44, 1.17], [52, 1.51]])
  const y = key(t, [[29, -43], [32, -58], [38, -83], [42, -94], [52, -93]])
  const letters: [string, number, number, number][] = [[B, -137, 28, -23], [O, -52, -3, -11], [O, 36, -12, 0], [M, 129, -4, 11], [EXCLAMATION, 205, 9, 17]]
  return <g transform={`translate(-5 ${y}) scale(${z})`} opacity={envelope(t, 28, 31, 44, 53)} strokeLinejoin="round">
    <defs><g id={id}>{letters.map(([d, x, y, r], i) => <path key={i} transform={`translate(${x} ${y}) rotate(${r})`} d={d} />)}</g></defs>
    <use href={`#${id}`} fill="#512472" fillOpacity={0.27} stroke="#ba6bf6" strokeWidth={27} opacity={0.63} style={{ filter: 'blur(12px)' }} />
    <use href={`#${id}`} fill="none" stroke="#ff848d" transform="translate(-3)" strokeWidth={11} style={{ filter: 'blur(4px)' }} />
    <use href={`#${id}`} fill="none" stroke="#9586ff" transform="translate(3)" strokeWidth={11} style={{ filter: 'blur(4px)' }} />
    <use href={`#${id}`} fill="none" stroke="#fffafa" strokeWidth={6.3} />
  </g>
}

// Follow the fuse backwards from the bomb's neck. The remaining length,
// tip position and ball squash all change on the same held animation cels.
function Fuse({ t }: { t: number }) {
  const lean = key(t, [[2, -6], [10, -3], [16, 2], [22, 5], [27, -5]])
  const size = key(t, [[2, 1], [8, 0.98], [18, 1.05], [22, 1.12], [28, 1.3]])
  const line = 'M-28 -68C-41 -37 -80 -26 -79 12C-79 57 -37 76 4 74C56 71 87 27 76 -13C68 -54 35 -66 1 -69L-6 -82Q-21 -88 -28 -68Z'
  const p = key(t, [[2, 1], [4, 0.95], [6, 0.9], [8, 0.82], [10, 0.71], [12, 0.61], [14, 0.5], [16, 0.38], [17, 0.28], [19, 0.16], [21, 0.065], [23, 0]])
  const curve = (a: number): Point => {
    if (a < 0.68) {
      const u = a / 0.68, v = 1 - u
      return [-16 * v ** 3 - 3 * 15 * u * v ** 2 - 3 * 88 * u ** 2 * v - 132 * u ** 3, -79 * v ** 3 - 3 * 164 * u * v ** 2 - 3 * 153 * u ** 2 * v - 46 * u ** 3]
    }
    const u = (a - 0.68) / 0.32
    return [-132 - 86 * u, -46 + 21 * Math.sin(u * Math.PI) - 24 * u]
  }
  const [x, y] = curve(p)
  const spark = key(t, [[2, 22], [4, 7], [8, 16], [14, 12], [17, 18], [21, 9], [23, 0]])
  return <g transform={`translate(${35 + lean} -18) rotate(${lean})`} opacity={envelope(t, 0, 2, 28, 31)}>
    <g transform={`scale(${size})`}>
      <Tube path={line} width={6} />
      <path d="M-73 16Q-67 47 -46 56M38 -55Q66 -45 71 -20M-27 -69L-8 -63L2 -68" fill="none" stroke="#ffdeff" strokeWidth={4} strokeLinecap="round" />
    </g>
    {p > 0 && <>
      <Tube path={pathOf(36, (v) => curve(v * p))} width={6.3} />
      <circle cx={x} cy={y} r={spark + 13} fill="#e990ff" style={{ filter: 'blur(9px)' }} />
      <circle cx={x} cy={y} r={spark} fill="white" />
    </>}
  </g>
}

function Flash({ t }: { t: number }) {
  const zoom = key(t, [[23, 1], [25, 2.27], [27, 2.69], [29, 2.97], [32, 3.36]])
  const plume = pathOf(128, (p) => {
    const a = p * TAU
    const radius = 313 + 41 * Math.sin(5 * a + 0.6) + 24 * Math.cos(8 * a) + 12 * Math.sin(13 * a)
    return [radius * Math.cos(a), radius * 1.13 * Math.sin(a)]
  })
  const opening = key(t, [[23, 1], [26, 0.94], [28, 1.55], [32, 2.65]])
  return <g opacity={envelope(t, 22, 23, 26, 33)}>
    <g transform={`translate(0 -42) scale(${zoom})`}>
      <path d={plume} fill="none" stroke="#cf87ff" strokeWidth={43} opacity={0.74} style={{ filter: 'blur(16px)' }} />
      <path d={`${plume}Z M${-143 * opening / zoom} 0a${143 * opening / zoom} ${259 * opening / zoom} 0 1 0 ${286 * opening / zoom} 0a${143 * opening / zoom} ${259 * opening / zoom} 0 1 0 ${-286 * opening / zoom} 0`} fill="#fff" fillRule="evenodd" style={{ filter: 'blur(3px)' }} />
    </g>
  </g>
}

function Burst({ t }: { t: number }) {
  const progress = clamp01((t - 26) / 16)
  const ray = 'M-12 -255L-26 -615Q0 -683 18 -615L9 -257Q4 -224 -12 -255Z'
  const arcs = 'M-128 -145Q-218 -79 -169 38M-159 73Q-128 143 -66 156M81 -170Q180 -126 170 11M169 36Q155 104 97 141'
  return <g transform="translate(6 -40)">
    <g opacity={envelope(t, 26, 27, 30, 37)} transform={`scale(${0.9 + 1.17 * progress})`}>
      <Tube path={arcs} width={11} />
      {[ -61, -39, -3, 51, 122, 154, 186, 216, 238 ].map((a, i) => <g key={i} transform={`rotate(${a}) scale(${0.55 + noise(i, 1)} ${0.64 + noise(i, 2) * 0.62})`}>
        <path d={ray} fill="#c579f9" stroke="#e393ff" strokeWidth={23} style={{ filter: 'blur(18px)' }} />
        <path d={ray} fill="#fff6ff" />
      </g>)}
    </g>
    <g opacity={envelope(t, 27, 29, 38, 48)} fill="#fff" style={{ filter: 'drop-shadow(0 0 8px #bb62ff) drop-shadow(0 0 4px #f8a3ff)' }}>
      {indices(39).map((i) => {
        const angle = 360 * noise(i, 4)
        const r = (113 + progress * 108) * (0.67 + 1.7 * noise(i, 3))
        const size = (1.7 - progress) * (3 + 10 * noise(i, 5))
        return <ellipse key={i} transform={`rotate(${angle})`} cy={-r} rx={size} ry={size * (1 + 1.6 * noise(i, 6))} />
      })}
    </g>
  </g>
}

export function Boom(s: PersonSample) {
  const f = Math.floor(frame(s))
  const t = f < 17 || f >= 34 && f < 49 ? f - f % 2 : f - (f + 1) % 2
  if (t < 2 || t > 52) return null
  return <>
    {t >= 23 && t < 33 && <Flash t={t} />}
    {t >= 27 && t < 48 && <Burst t={t} />}
    {t < 31 && <Fuse t={t} />}
    {t > 28 && <Lettering t={t} id={`${s.uid}-burst-type`} />}
  </>
}
