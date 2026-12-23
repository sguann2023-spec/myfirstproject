import type { CharacterMotion } from './model'
import { FILL, clamp01, fract, indices, noise, wave, type EffectSample } from './visual'

type ArtSample = EffectSample<CharacterMotion>
type CharacterSample = ArtSample & { x: number; y: number; scale: number }

function Sparkle({ x, y, size, opacity, fill = '#fff4d2' }: { x: number; y: number; size: number; opacity: number; fill?: string }) {
  return <path d="M0 -1Q.14 -.15 .7 0Q.14 .15 0 1Q-.14 .15 -.7 0Q-.14 -.15 0 -1Z" fill={fill} opacity={opacity} transform={`translate(${x} ${y}) scale(${size})`} />
}

function Halo({ uid, time }: ArtSample) {
  const y = -36 + 2.2 * wave(time, 0.78)
  return <g transform={`translate(0 ${y}) rotate(-8)`}>
    <defs>
      <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="0.12" y2="1">
        <stop stopColor="#ffb945" /><stop offset="46%" stopColor="#fffdeb" /><stop offset="78%" stopColor="#fff1a7" /><stop offset="100%" stopColor="#feb448" />
      </linearGradient>
      <filter id={`${uid}-halo-glow`} x="-45%" y="-140%" width="190%" height="380%">
        <feGaussianBlur stdDeviation="4" />
      </filter>
    </defs>
    <ellipse rx={47} ry={14} fill="none" stroke="#ffb735" strokeWidth={8} opacity={0.7} filter={`url(#${uid}-halo-glow)`} />
    <ellipse rx={47} ry={14} fill="none" stroke={`url(#${uid}-gold)`} strokeWidth={4} />
    <path d="M-44 5C-31 17 29 19 44 5" fill="none" stroke="#fffbe6" strokeWidth={1.6} strokeLinecap="round" />
    <Sparkle x={-43} y={-14} size={5.8} opacity={0.68 + 0.26 * wave(time, 0.9)} />
    <Sparkle x={36} y={11} size={7.5} opacity={0.64 + 0.28 * wave(time, 1.1, 0.4)} />
    <Sparkle x={55} y={-5} size={3.4} opacity={0.62} />
  </g>
}

const HEART = 'M0 8C-3 4 -13 0 -13 -7C-13 -14 -4 -17 0 -10C4 -17 13 -14 13 -7C13 0 3 4 0 8Z'

function Hearts({ uid, time }: ArtSample) {
  return <>
    <defs>
      <linearGradient id={`${uid}-rose`} x1="0" y1="0" x2="0.65" y2="1">
        <stop stopColor="#ffe1ed" /><stop offset="36%" stopColor="#ff82ac" /><stop offset="83%" stopColor="#ec2d77" /><stop offset="100%" stopColor="#af1d60" />
      </linearGradient>
    </defs>
    {indices(7).map((i) => {
      const progress = fract(i / 7 + time / (1.65 + 0.8 * noise(i, 70)))
      const side = i % 2 === 0 ? -1 : 1
      const x = side * (34 + 45 * noise(i, 71) + 13 * progress) + 6 * wave(progress, 1, noise(i, 73))
      const y = -2 + 25 * noise(i, 74) - progress * 106
      const size = (0.47 + 0.64 * noise(i, 72)) * (0.8 + 0.27 * progress)
      const opacity = Math.min(1, progress * 7, (1 - progress) * 4.5) * 0.94
      return <g key={i} opacity={opacity} transform={`translate(${x} ${y}) rotate(${side * (12 + 14 * progress)}) scale(${size})`}>
        <path d={HEART} fill={`url(#${uid}-rose)`} stroke="#ff97b9" strokeWidth={0.65} />
        <path d="M-9 -7Q-9 -11 -5 -11" fill="none" stroke="#fff0fa" strokeWidth={1.5} strokeLinecap="round" opacity={0.8} />
      </g>
    })}
    <Sparkle x={-64} y={-53} size={5.2} opacity={0.52 + 0.28 * wave(time, 1.23)} fill="#ffcbdf" />
    <Sparkle x={57} y={-35} size={4.2} opacity={0.49 + 0.25 * wave(time, 1.01, 0.4)} fill="#ffcbdf" />
  </>
}

function Horns({ uid }: ArtSample) {
  const silhouette = 'M26 -4C20 -10 20 -20 28 -32C36 -44 45 -52 48 -71C58 -60 64 -42 61 -29C59 -15 50 -5 37 0Q30 2 26 -4Z'
  return <>
    <defs>
      <linearGradient id={`${uid}-red`} x1="0" y1="0" x2="1" y2="0.66">
        <stop stopColor="#ff8e5b" /><stop offset="39%" stopColor="#f1404b" /><stop offset="76%" stopColor="#9a173b" /><stop offset="100%" stopColor="#4e0d2b" />
      </linearGradient>
    </defs>
    {[-1, 1].map((side) => <g key={side} transform={`scale(${side} 1)`}>
      <path d={silhouette} fill={`url(#${uid}-red)`} stroke="#441231" strokeWidth={1.8} strokeLinejoin="round" />
      <path d="M25 -13C26 -32 45 -41 49 -61C48 -42 43 -31 29 -17Z" fill="#ffad83" opacity={0.56} />
      <path d="M24 -16Q39 -2 55 -19M28 -29Q43 -20 59 -32M37 -41Q48 -36 60 -45" fill="none" stroke="#611032" strokeWidth={1.2} opacity={0.52} />
    </g>)}
  </>
}

function Hat({ uid }: ArtSample) {
  const trim = 'M-60 -14C-61 -26 -54 -29 -46 -28C-17 -38 24 -38 52 -29C62 -28 67 -23 65 -14C70 -4 63 4 52 5C13 1 -22 1 -52 7C-64 7 -68 -4 -60 -14Z'
  return <g transform="rotate(-8)">
    <defs>
      <linearGradient id={`${uid}-cap`} x1="0" y1="0" x2="0.88" y2="1">
        <stop stopColor="#ff7b68" /><stop offset="38%" stopColor="#eb3847" /><stop offset="72%" stopColor="#a81936" /><stop offset="100%" stopColor="#640d2a" />
      </linearGradient>
      <linearGradient id={`${uid}-fur`} x1="0" y1="0" x2="0.26" y2="1">
        <stop stopColor="#d5c6cb" /><stop offset="30%" stopColor="#fff6eb" /><stop offset="61%" stopColor="#fffef5" /><stop offset="100%" stopColor="#c6bad1" />
      </linearGradient>
    </defs>
    <path d="M-54 -18C-47 -43 -34 -81 -11 -99C10 -114 37 -110 55 -89C70 -72 78 -55 82 -39L66 -35C55 -47 48 -59 40 -59C49 -46 51 -36 58 -24C25 -19 -20 -20 -54 -18Z" fill={`url(#${uid}-cap)`} stroke="#781b37" strokeWidth={1.6} />
    <path d="M-41 -37C-30 -66 -14 -91 4 -96C30 -105 50 -83 64 -62C50 -78 30 -96 8 -85C-5 -79 -18 -60 -30 -39Z" fill="#ff8f82" opacity={0.58} />
    <path d="M41 -71C43 -66 43 -62 40 -59C34 -61 29 -59 22 -48M-12 -69C-16 -55 -26 -47 -26 -35" fill="none" stroke="#7e1834" strokeWidth={2} strokeLinecap="round" opacity={0.56} />
    <path d={trim} fill={`url(#${uid}-fur)`} stroke="#b8a8bb" strokeWidth={1.25} />
    <path d="M-52 -13C-21 -23 20 -25 55 -17M-49 -3C-29 -9 -7 -10 10 -10" fill="none" stroke="#fffef8" strokeWidth={1.6} strokeLinecap="round" opacity={0.82} />
    <path d="M87 -46Q94 -45 96 -38Q103 -33 98 -25Q97 -16 88 -15Q81 -10 73 -16Q65 -17 65 -25Q60 -31 65 -37Q67 -45 76 -45Q81 -50 87 -46Z" fill={`url(#${uid}-fur)`} stroke="#beafc4" strokeWidth={1.4} />
    <path d="M71 -33Q73 -41 83 -40" fill="none" stroke="#fffdf4" strokeWidth={2} strokeLinecap="round" />
  </g>
}

const ANTLER = 'M24 3C30 -20 45 -35 54 -55C60 -69 56 -83 49 -94 M35 -25C27 -39 27 -55 30 -67 M44 -42C61 -45 75 -56 83 -72 M67 -51C73 -64 69 -78 65 -87 M56 -67C42 -74 40 -88 42 -100 M79 -64C91 -67 97 -76 101 -85'

function Antlers({ uid }: ArtSample) {
  return <>
    <defs>
      <linearGradient id={`${uid}-bone`} x1="0" y1="1" x2="0.1" y2="0">
        <stop stopColor="#5f3530" /><stop offset="28%" stopColor="#95634a" /><stop offset="70%" stopColor="#d5a67e" /><stop offset="100%" stopColor="#f2dbb6" />
      </linearGradient>
    </defs>
    {[-1, 1].map((side) => <g key={side} transform={`scale(${side} 1)`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={ANTLER} stroke="#4b2e2c" strokeWidth={7.2} />
      <path d={ANTLER} stroke={`url(#${uid}-bone)`} strokeWidth={5.5} />
      <path d="M23 0C29 -23 43 -35 53 -57C58 -69 54 -83 49 -92M43 -43C63 -47 75 -57 81 -69" stroke="#f1c89f" strokeWidth={1.3} opacity={0.78} />
      <path d="M25 -9l5 2M28 -17l5 2M33 -26l5 2.4M47 -48l4 2" stroke="#60382e" strokeWidth={1.1} opacity={0.76} />
    </g>)}
  </>
}

const WING = 'M23 11C42 -41 94 -59 144 -83C144 -62 133 -45 118 -32C132 -38 143 -43 150 -50C146 -27 129 -10 111 0C119 -2 128 -6 136 -11C129 9 115 21 96 25L116 23C102 43 84 47 68 47L82 49C68 61 50 59 37 55C20 48 16 35 23 11Z'
const FEATHER = 'M0 0C14 1 34 -8 51 -17C45 -5 32 5 15 11C7 14 1 11 0 0Z'

function Wings({ uid, time }: ArtSample) {
  const flap = wave(time, 0.74)
  return <>
    <defs>
      <linearGradient id={`${uid}-wing`} x1="0" y1="1" x2="0.85" y2="0">
        <stop stopColor="#8b9dcc" /><stop offset="48%" stopColor="#dce5fa" /><stop offset="82%" stopColor="#fffaf0" /><stop offset="100%" stopColor="#fffefa" />
      </linearGradient>
      <linearGradient id={`${uid}-feather`} x1="0" y1="0" x2="0.2" y2="1">
        <stop stopColor="#fffefa" /><stop offset="54%" stopColor="#edf2fe" /><stop offset="100%" stopColor="#b3c2e5" />
      </linearGradient>
    </defs>
    {[-1, 1].map((side) => <g key={side} transform={`scale(${side * (0.95 + 0.05 * flap)} 1) rotate(${7 * flap})`}>
      <path d={WING} fill={`url(#${uid}-wing)`} stroke="#848fb5" strokeWidth={1.25} />
      <path d="M25 19Q52 -40 136 -72M31 29Q68 -15 126 -35M39 39Q73 15 119 -4M51 48Q72 38 91 28" fill="none" stroke="#929fca" strokeWidth={1.1} opacity={0.56} />
      {indices(5).map((i) => <path key={i} d={FEATHER} transform={`translate(${39 + i * 10} ${29 - i * 10}) rotate(${-4 - i * 5}) scale(${0.73 + i * 0.058})`} fill={`url(#${uid}-feather)`} stroke="#acb9d7" strokeWidth={0.8} />)}
      <path d="M22 20Q39 -1 70 -18Q60 0 40 15Q47 18 53 13Q42 36 29 39Q20 35 22 20Z" fill="#fbf6f1" opacity={0.95} />
    </g>)}
  </>
}

/** Anchor coordinates are fractions of the clip box (positive right/down); scale 1 uses the default size. */
export function CharacterOverlay(sample: CharacterSample) {
  const { kind, x, y, scale, width, height, strength } = sample
  if (!Number.isFinite(scale) || scale <= 0) return null
  const size = scale * Math.min(width, height) / 640
  const cx = width * (Number.isFinite(x) ? clamp01(x) : 0.5)
  const cy = height * (Number.isFinite(y) ? clamp01(y) : 0.5)
  const Art = { halo: Halo, hearts: Hearts, horns: Horns, hat: Hat, antlers: Antlers, wings: Wings }[kind]
  if (!Art) return null
  return <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} style={FILL}>
    <g transform={`translate(${cx} ${cy}) scale(${size})`} opacity={strength}>
      <Art {...sample} />
    </g>
  </svg>
}
