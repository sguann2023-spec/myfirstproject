import type { PersonRecipe, PersonSample } from './recipe'
import { Gradient, face, frame, sides } from './people-art'
import { clamp01, indices, noise, wave } from './visual'

function Pig({ uid }: PersonSample) {
  return <g transform="translate(0 14)">
    <defs>
      <radialGradient id={`${uid}-pig`} cx="64%" cy="24%" r="79%">
        <stop stopColor="#ffe5c9" /><stop offset="0.44" stopColor="#f6ccaf" /><stop offset="0.8" stopColor="#e4a383" /><stop offset="1" stopColor="#bc795e" />
      </radialGradient>
      <Gradient id={`${uid}-ear`} colors={['#f9c197', '#da8d70', '#e3a17b', '#ffcfb3']} />
      <Gradient id={`${uid}-snout`} colors={['#ffdfbf', '#e6a884', '#d78a6a', '#c06e5b']} />
    </defs>
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
      <path d="M24 -51Q31 -82 47 -73Q61 -68 55 -19Z" fill={`url(#${uid}-ear)`} />
      <path d="M28 -51Q40 -73 47 -65Q53 -56 52 -34Z" fill="#db8972" />
    </g>)}
    <path d="M-57 -15C-54 -49 -32 -63 -2 -63C31 -63 53 -48 57 -14C74 33 43 62 0 62C-48 61 -74 31 -57 -15Z" fill={`url(#${uid}-pig)`} />
    <path d="M-16 39Q0 45 16 38Q11 46 0 46Q-11 46 -16 39" fill="#bc785f" opacity={0.61} />
    <ellipse cy={23} rx={21} ry={14} fill="#ac594f" opacity={0.36} style={{ filter: 'blur(4px)' }} />
    <ellipse cy={20} rx={17.8} ry={14} fill={`url(#${uid}-snout)`} />
    <path d="M-13 16Q-7 4 9 11" stroke="#ffe0c1" strokeWidth={2.5} fill="none" opacity={0.66} />
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
      <ellipse cx={7} cy={20} rx={3.3} ry={4.5} fill="#94513f" />
      <ellipse cx={42} cy={13} rx={11} ry={7} fill="#e88176" opacity={0.3} style={{ filter: 'blur(4px)' }} />
    </g>)}
  </g>
}

function Cat({ uid }: PersonSample) {
  return <g transform="translate(-1 1)">
    <defs>
      <Gradient id={`${uid}-hair`} colors={['#191919', '#272726', '#212120', '#101111']} />
      <radialGradient id={`${uid}-skin`} cx="56%" cy="54%" r="56%"><stop stopColor="#fff9db" /><stop offset="0.52" stopColor="#ffe7c5" /><stop offset="1" stopColor="#dc9679" /></radialGradient>
    </defs>
    <path d="M-8 -69Q13 -86 2 -114Q21 -97 11 -69" fill="#242424" />
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
      <path d="M16 -60Q38 -86 73 -77Q64 -63 68 -35L57 -18Z" fill={`url(#${uid}-hair)`} />
      <path d="M31 -55L64 -69L63 -30Z" fill="#6f6865" />
      <path d="M35 -52L56 -64L54 -58L61 -60L57 -45L60 -45L54 -36Z" fill="#f4efe6" />
    </g>)}
    <path d="M-54 29Q-69 -48 -51 -53Q-5 -114 46 -57Q71 -24 73 6L64 4L69 40L58 31L61 51Q42 39 42 22H-46Q-46 46 -58 64Q-63 57 -62 38Q-69 46 -70 54L-67 6L-80 5L-70 -4Q-75 -35 -51 -53" fill={`url(#${uid}-hair)`} />
    <path d="M-51 -8Q-43 -51 0 -55Q51 -54 53 7C52 40 32 68 1 81Q-28 78 -45 41Z" fill={`url(#${uid}-skin)`} />
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
      <ellipse cx={27} cy={16} rx={21} ry={16} fill="#ebac8d" opacity={0.74} />
      <path d="M8 22Q22 37 45 29" fill="none" stroke="#cf9674" opacity={0.45} strokeWidth={1.1} />
      <path d="M12 34Q35 26 41 39Q27 49 12 34" fill="#fff8e1" />
    </g>)}
    <path d="M-6 47Q1 44 7 47Q0 52 -6 47" fill="#d18e77" />
    <path d="M-15 56Q0 64 13 54Q1 69 -15 56" fill="#bb6b63" />
    <path d="M-58 -21Q-49 -80 -3 -81Q44 -82 63 -21L65 8L49 4L54 11Q40 10 30 -6Q33 4 30 8L20 -1Q18 8 2 11L-5 16L-13 4Q-15 10 -13 12Q-36 4 -37 -14L-42 11L-51 5L-61 11Z" fill={`url(#${uid}-hair)`} />
    <path d="M-38 -14Q-32 -68 -1 -72M-22 -11Q-27 -50 -10 -67M20 -5Q29 -46 7 -69M47 -7Q48 -44 15 -67" stroke="#343433" strokeWidth={1.4} opacity={0.63} fill="none" />
  </g>
}

function Television({ uid, time }: PersonSample) {
  const sweep = (time * 39) % 128
  return <g transform="translate(-5 -5) rotate(1)">
    <defs>
      <Gradient id={`${uid}-case`} colors={['#504f4b', '#1e1f1d', '#343536', '#101110']} />
      <Gradient id={`${uid}-glass`} colors={['#fff', '#fffffe', '#eef6ff', '#a3cafd']} />
      <clipPath id={`${uid}-crt`}><rect x={-61} y={-46} width={117} height={85} rx={10} /></clipPath>
    </defs>
    <path d="M69 -63L99 -41Q104 -36 104 39L78 60L56 53Z" fill="#242521" />
    {indices(7).map((i) => <path key={i} d={`M86 ${-31 + i * 6}l10 4`} stroke="#0f1111" strokeWidth={2} />)}
    <rect x={-84} y={-64} width={163} height={128} rx={10} stroke="#41413e" strokeWidth={3} fill={`url(#${uid}-case)`} />
    <rect x={-78} y={-58} width={147} height={112} rx={8} fill="#14191a" />
    <rect x={-67} y={-52} width={128} height={98} rx={13} fill="#565b62" stroke="#363637" strokeWidth={2} />
    <g clipPath={`url(#${uid}-crt)`}>
      <rect x={-61} y={-46} width={117} height={86} fill={`url(#${uid}-glass)`} />
      <rect x={-62} y={31 - sweep} width={121} height={94} fill="#fff" opacity={0.73} />
      <path d={`M-65 ${38 - sweep}H60M-65 ${42 - sweep}H60`} stroke="#578dea" strokeWidth={2.1} opacity={0.23} />
      <text x={-3} y={3} fontWeight="bold" textAnchor="middle" fontSize={10} fontFamily="monospace" fill="#6087bd" opacity={0.7}>NO SIGNAL</text>
      <path d={`M${23 + 21 * wave(time, 0.34)} -41l-11 82h-19l4 -82Z`} fill="#76a8e0" opacity={0.33} />
      {indices(31).map((i) => <path key={i} d={`M-62 ${i * 2.9 - 46}h120`} stroke="#729ad5" strokeWidth={0.7} opacity={0.08 + 0.1 * noise(i, Math.floor(time * 20))} />)}
    </g>
    <circle cx={67} cy={44} r={2.3} fill="#9ca394" />
  </g>
}

function LittleDevils(s: PersonSample) {
  const t = frame(s)
  const opacity = clamp01((t - 3) / 5)
  if (!opacity) return null
  return <g opacity={opacity}>
    <defs>
      <Gradient id={`${s.uid}-imp`} colors={['#e2e6ff', '#ced0f4', '#99adee', '#7583af']} />
      <Gradient id={`${s.uid}-horn`} colors={['#a9b7fa', '#546898', '#2b3656']} />
    </defs>
    <path d="M-108 67Q-101 -75 -9 -75Q89 -77 110 48" stroke="#2a365a" strokeWidth={57} opacity={0.86} style={{ filter: 'blur(8px)' }} fill="none" />
    {[[-35, -79, 1], [87, 16, 0.81], [-80, 38, 0.69]].map(([x, y, scale], i) => {
      const pop = clamp01((t - i * 6 - 6) / 18) * (0.94 + 0.09 * wave(s.time, 1.1, i / 3))
      const bob = wave(s.time, 0.57, i * 0.43)
      return <g key={i} transform={`translate(${x + 8 * bob} ${y + 9 * bob}) rotate(${i === 1 ? 22 : -17}) scale(${scale * pop})`}>
        {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
          <path d="M16 -14Q31 -24 31 -40Q43 -18 23 -4" fill={`url(#${s.uid}-horn)`} />
          <path d="M21 8Q45 -3 53 7L45 11L48 21Q39 16 34 26L22 16Z" fill="#91a6e1" />
        </g>)}
        <ellipse rx={28} ry={26} fill={`url(#${s.uid}-imp)`} stroke="#556484" strokeWidth={2.4} />
        <path d="M-20 -10L-5 -5Q-12 4 -20 -10M20 -10L5 -5Q12 4 20 -10M-16 4Q0 16 18 3Q2 25 -16 4" fill="#2c334a" />
        <path d="M-9 9L-5 15L-2 10M5 10L8 14L12 8Z" fill="#ecedff" />
      </g>
    })}
  </g>
}

export const masks: Record<string, PersonRecipe> = {
  小恶魔: face('Little devils', ['horns', 'blue', 'imp'], LittleDevils),
  猫耳女孩: face('Cat-ear girl', ['cat', 'mask', 'bangs'], Cat),
  无信号: face('No signal', ['television', 'crt', 'static'], Television),
  可爱猪: face('Cute pig', ['piglet', 'snout', 'mask'], Pig)
}
