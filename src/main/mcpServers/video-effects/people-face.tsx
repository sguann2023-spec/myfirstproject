import type { PersonRecipe, PersonSample } from './recipe'
import { Gradient, HEART, Neon, SPARK, curves, envelope, face, faceTilt, frame, key, sides, unit } from './people-art'
import { clamp01, indices, wave } from './visual'

function Halo({ uid, time }: PersonSample) {
  // This halo is a pearl-white foreshortened disc, not a gold wire ring.
  return <g transform={`translate(-1 ${-88 - 3 * wave(time, 0.62, 0.18)})`}>
    <defs>
      <Gradient id={`${uid}-pearl`} colors={['#d8dced', '#fff', '#e8ddd9', '#e5dbd5', '#fff6fa']} />
      <radialGradient id={`${uid}-shell`}><stop stopColor="#fffcff" /><stop offset="1" stopColor="#efebf6" stopOpacity={0} /></radialGradient>
    </defs>
    <ellipse rx={40} ry={14} fill="#fffaf6" opacity={0.4} style={{ filter: 'blur(2px)' }} />
    <ellipse rx={38.5} ry={13.9} fill={`url(#${uid}-pearl)`} />
    <ellipse cy={-1} rx={28} ry={9} fill={`url(#${uid}-shell)`} opacity={0.63} />
    <path d="M-33 -6Q-13 -15 20 -10M-26 9Q-7 15 22 11" stroke="#fff" strokeWidth={1.7} opacity={0.6} fill="none" />
  </g>
}

function Visor({ uid }: PersonSample) {
  const rim = 'M-42 -21Q-27 -10 -9 -8Q0 -7 9 -8Q24 -9 41 -21L38 -1Q36 11 26 14L9 15Q4 14 2 10L-2 10Q-4 14 -10 15L-26 14Q-36 12 -39 -1Z'
  return <g transform="translate(-1 18) rotate(1.5)">
    <defs>
      <Gradient id={`${uid}-visor`} horizontal colors={['#ffd2f1', '#ffb7eb', '#f98ad9', '#fc70cb', '#fc9be4', '#ffc0ee']} />
      <Gradient id={`${uid}-mirror`} colors={['#fd89d8', '#f5a0c0', '#782440', '#ff8ed7']} />
      <linearGradient id={`${uid}-sweep`} x1="0" y1="0" x2="0.35" y2="1">
        <stop stopColor="#fff" stopOpacity={0.86} /><stop offset="0.46" stopColor="#fff" stopOpacity={0.02} />
        <stop offset="0.7" stopColor="#f745b8" stopOpacity={0.14} /><stop offset="1" stopColor="#ffc5f7" stopOpacity={0.55} />
      </linearGradient>
    </defs>
    <path d={rim} fill={`url(#${uid}-visor)`} stroke="#ff9cd5" strokeWidth={0.85} />
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`}>
      <path d="M5 -5L15 -5Q24 -6 31 -11L28 2Q26 11 18 11L10 11Q6 10 5 6Z" fill={`url(#${uid}-mirror)`} opacity={0.39} />
      <path d="M6 -4L15 -5Q23 -6 30 -10L26 2Q24 8 18 10H11Q7 9 6 5Z" fill="#602027" opacity={0.36} />
      <path d="M6 -4Q21 -4 34 -13L34 -9Q21 -2 6 0Z" fill="#ffc0ea" opacity={0.46} />
      <path d="M28 9L35 -12L40 -18L36 -1Q34 6 28 9" fill="#ffe3f7" opacity={0.41} />
      <path d="M5 9L9 13H25M-1 -7H8" fill="none" stroke="#ffe0fc" strokeWidth={1} opacity={0.66} />
    </g>)}
    <path d={rim} fill={`url(#${uid}-sweep)`} />
    <path d="M-4 -6H4L3 6L0 9L-3 6Z" fill="#ff81d7" />
  </g>
}

function Cloud(s: PersonSample) {
  const { uid, time } = s
  const t = frame(s)
  const puff = 'M-53 -4Q-53 -18 -37 -18C-31 -34 -13 -34 -6 -24Q5 -26 10 -17Q24 -18 27 -6C49 -5 51 23 28 24Q15 31 -4 28Q-24 33 -39 26C-76 30 -76 1 -53 -4Z'
  return <g transform={`rotate(${-faceTilt(s)}) translate(0 ${-78 + 4 * wave(time, 0.45)})`} strokeLinejoin="round">
    <defs>
      <Gradient id={`${uid}-rain`} colors={['#fff', '#d6dce8', '#a1acc5', '#607199']} />
      <pattern id={`${uid}-dots`} width={4} height={4} patternUnits="userSpaceOnUse" patternTransform="rotate(-23)">
        <circle r={0.9} cx={2} cy={2} fill="#253454" />
      </pattern>
    </defs>
    {indices(8).map((i) => {
      const p = (time * 3.2 + i * 0.39) % 1
      return <path key={i} d="M0 0l-4 8q-1 3 2 2l4 -8q1 -3 -2 -2Z" fill="#eef5ff" stroke="#10131c" strokeWidth={1.3}
        opacity={clamp01((1 - p) * 4)} transform={`translate(${i * 14 - 46} ${16 + p * 33})`} />
    })}
    {((t >= 32 && t < 34) || (t >= 38 && t < 42)) && <path d="M-27 20L-35 43H-30L-38 63L-20 34H-26L-17 20Z" fill="#fff025" stroke="#14131c" strokeWidth={2.4} />}
    <g fill={`url(#${uid}-rain)`} stroke="#0e0e12" strokeWidth={2.5}>
      <path d="M15 1Q27 -15 41 -5Q56 -10 61 6Q76 11 67 23Q61 31 51 29Q36 35 21 23Z" />
      <path d={puff} />
    </g>
    <path d={puff} fill={`url(#${uid}-dots)`} opacity={0.42} />
    <path d="M48 24Q59 22 57 15" fill="none" stroke="#14131c" strokeWidth={1.4} />
  </g>
}

function Antlers({ uid }: PersonSample) {
  return <g transform="translate(-2 -38)">
    <defs>
      <Gradient id={`${uid}-chestnut`} colors={['#783e2c', '#672f21', '#36170f']} />
      <radialGradient id={`${uid}-ear`} cx="47%" cy="65%"><stop stopColor="#ffe1be" /><stop offset=".5" stopColor="#c88568" /><stop offset="1" stopColor="#5e2d20" /></radialGradient>
    </defs>
    {sides.map((d) => <g key={d} transform={`scale(${d} 1)`} strokeLinejoin="round">
      <path d="M21 11Q21 -4 27 -15Q32 -20 33 -13L30 -5L35 -9Q41 -10 38 -4Q36 0 29 3L27 12Z" fill={`url(#${uid}-chestnut)`} stroke="#361810" strokeWidth={1.3} />
      <path d="M25 9Q35 -6 48 3Q50 12 30 14Z" fill={`url(#${uid}-ear)`} stroke="#51251b" strokeWidth={1.4} />
      <path d="M24 9Q16 1 20 -3Q25 -1 24 9M25 9Q35 9 32 17Q27 16 25 9" fill="#28432c" />
      <circle cx={22} cy={11} r={5.2} fill="#af313a" stroke="#6a161a" /><circle cx={24} cy={9} r={1.7} fill="#ffd3b7" />
      <path d="M29 10l3 2 -2 3 -3 1 -2 -3Z" fill="#78371f" stroke="#3c1e10" />
    </g>)}
  </g>
}

function SantaHat({ uid }: PersonSample) {
  return <g transform="translate(-20 -58) rotate(-22)">
    <defs><Gradient id={`${uid}-cap`} horizontal colors={['#a60f0b', '#cc1007', '#f5140d', '#d3110c']} />
      <Gradient id={`${uid}-trim`} colors={['#e3d1c6', '#fff', '#f7eee9', '#ccbdb5']} /></defs>
    <path d="M-41 -22Q-16 -52 3 -38Q21 -30 33 6H-27L-21 -21Q-31 -23 -38 -16Z" fill={`url(#${uid}-cap)`} />
    <path d="M-22 -20L-13 -27L-21 -8Z" fill="#980e10" opacity={0.5} />
    <path d="M-30 0Q-27 -8 0 -8Q30 -7 33 -2L34 8Q34 15 25 14Q-5 11 -26 15Q-34 14 -30 0Z" fill={`url(#${uid}-trim)`} />
    <circle cx={-39} cy={-18} r={7.7} fill={`url(#${uid}-trim)`} />
    {indices(25).map((i) => <circle key={i} cx={-29 + i * 2.5} cy={-2 - 5 * Math.sin(i / 24 * Math.PI)} r={1.9} fill="#fff8f5" opacity={0.63} />)}
  </g>
}

function SantaStache({ uid }: PersonSample) {
  return <g transform="translate(2 39)">
    <defs><Gradient id={`${uid}-snow`} colors={['#ccc9c7', '#fff', '#f8f7f4', '#c5b9bb']} />
      <radialGradient id={`${uid}-berry`} cx="36%" cy="28%" r="70%"><stop stopColor="#ff7265" /><stop offset="50%" stopColor="#e33417" /><stop offset="1" stopColor="#a51b11" /></radialGradient></defs>
    {sides.map((d) => <path key={d} transform={`scale(${d} 1)`} d="M0 1Q8 -5 13 2L16 6Q5 11 0 5Z" fill={`url(#${uid}-snow)`} />)}
    <ellipse rx={5.8} ry={5} cy={-2.6} fill={`url(#${uid}-berry)`} />
  </g>
}

function Likes(s: PersonSample) {
  const t = frame(s)
  return <g>
    <defs><Gradient id={`${s.uid}-gold`} colors={['#fff37e', '#ffcf45', '#d6992b', '#b47714']} /></defs>
    {[[ -55, -1, 0.89, -21 ], [ -49, 41, 1.22, -26 ], [ -58, 64, 0.69, -14 ], [ 54, -3, 0.59, 28 ], [ 56, 36, 1.16, 29 ]].map(([x, y, size, angle], i) => {
      const pop = clamp01((t - i * 0.75) / 6)
      const bob = wave(s.time, 1.2, i * 0.16)
      return <g key={i} transform={`translate(${x} ${y + 5 * bob}) rotate(${angle + 6 * bob}) scale(${Math.sign(x) * pop * size * (0.88 - 0.16 * bob)} ${size * pop})`}>
        <path d="M-17 5Q-12 -1 -11 -8Q-11 -15 -7 -15Q-2 -14 -4 -6H10Q17 -6 16 0L14 10Q13 15 6 15H-9Q-17 14 -17 5Z" fill={`url(#${s.uid}-gold)`} />
        <path d="M-17 4Q-15 8 -16 14M-4 -5H9Q14 -5 14 -2" fill="none" stroke="#fff083" strokeWidth={2.2} strokeLinecap="round" />
        <path d="M10 3H15M9 8H14" stroke="#aa721b" strokeWidth={1.2} />
      </g>
    })}
    {sides.map((d) => <path key={d} transform={`translate(${d * 36} 54) scale(.14)`} d={HEART} fill="#fa619a" />)}
  </g>
}

function Blush(s: PersonSample) {
  const t = frame(s)
  const amount = envelope(t, 8, 21, 32, 50) + 0.25 * envelope(t, 55, 64, 70, 86)
  if (!amount) return null
  return <g opacity={amount}>
    <ellipse cy={20} rx={45} ry={30} fill="#ff2435" style={{ mixBlendMode: 'multiply', filter: 'blur(10px)' }} opacity={0.28} />
    {sides.map((d) => <g key={d} transform={`translate(${d * 48} 19) scale(${d} 1)`}>
      <path d="M0 0Q12 -6 20 -2C21 -12 30 -12 34 -7C48 -14 53 1 42 2C48 12 33 9 31 5C22 13 14 6 0 0Z" fill="#f4fbff" opacity={0.88} style={{ filter: 'blur(1.3px)' }} />
      <path d="M16 0Q22 -10 29 -3Q30 2 23 3M35 -3Q46 -10 45 0" fill="none" stroke="#fff" strokeWidth={3.7} strokeLinecap="round" />
    </g>)}
  </g>
}

function Angry({ uid, time }: PersonSample) {
  return <g>
    <defs>
      <radialGradient id={`${uid}-anger`} cx="42%" cy="29%" r="70%"><stop stopColor="#ffda43" /><stop offset="1" stopColor="#ff8313" /></radialGradient>
      <Gradient id={`${uid}-flame`} colors={['#fff9b7', '#ffdd5b', '#f1850d']} />
    </defs>
    <g transform={`translate(1 ${-40 + 2 * wave(time, 1.5)}) rotate(${10 * wave(time, 1.1)})`}>
      <circle r={18.5} fill={`url(#${uid}-anger)`} />
      <g transform={`rotate(${17 * wave(time, 1.8)} 2 -10)`}>
        <path d="M-5 -10Q-7 -15 -1 -19L-1 -25L4 -17L7 -21Q13 -10 3 -8Q-2 -7 -5 -10Z" fill={`url(#${uid}-flame)`} stroke="#e77d0f" />
        <path d="M-2 -12L1 -19L4 -13Q1 -8 -2 -12" fill="#fff7a1" />
      </g>
      {sides.map((d) => <ellipse key={d} cx={5 * d} cy={5} rx={1.5} ry={2.2} fill="#6c1610" />)}
      <path d="M-2 10Q0 7 2 10" fill="none" stroke="#8f2a16" strokeWidth={1.4} strokeLinecap="round" />
    </g>
    {[[ -39, -58, 0.52 ], [ -53, 5, 1 ], [ 39, -6, 0.8 ], [ 47, 27, 0.55 ], [ 15, -50, 0.32 ]].map(([x, y, size], i) =>
      <g key={i} transform={`translate(${x} ${y}) rotate(${22 * wave(time, 1.3, i * 0.17)}) scale(${size * (1 + 0.13 * wave(time, 2, i * 0.3))})`}>
        {indices(4).map((n) => <path key={n} d="M-11 -3Q-4 -3 -4 -10L1 -12Q1 1 -13 1Z" transform={`rotate(${90 * n})`} fill="#ff551a" stroke="#d74316" strokeWidth={0.7} />)}
      </g>)}
  </g>
}

function SnowTears(s: PersonSample) {
  // Very small translucent highlights, staggered between the eyes. The
  // native streaks descend only about 30 local units before disappearing.
  const t = frame(s) % 46
  if (t < 10 || t > 36) return null
  return <g fill="#d8f7ff" stroke="#f2fcff" strokeLinecap="round">
    {[[ -21, 12, 32, 17, 0.4 ], [ -26, 15, 26, 10, 0.27 ], [ 12, 17, 28, 20, 0.34 ], [ 25, 21, 34, 13, 0.32 ]].map(([x, start, end, dy, opacity], i) => {
      const p = clamp01((t - start) / (end - start))
      return <g key={i} transform={`translate(${x + 2 * wave(p, 0.87, i * 0.23)} ${21 + (i % 2 ? 4 : 7) + dy * p})`} opacity={opacity * envelope(t, start, start + 3, end - 1, end + 3)}>
        <path d="M0 -8Q-1 -4 -1 0T0 5Q3 5 2 0L0 -8Z" strokeWidth={0.8} />
        <path d="M0 -3V4M-3 -1L3 2M-3 2L3 -1" strokeWidth={0.9} />
      </g>
    })}
  </g>
}

function Drool(s: PersonSample) {
  const height = key(frame(s) % 66, [[0, 0], [6, 3], [12, 18], [23, 33], [32, 25], [44, 0]])
  if (height < 1) return null
  return <g transform={`translate(4 54) scale(1 ${height / 33})`}>
    <path d="M-7 0Q-4 -2 4 1Q10 1 9 8L6 20Q8 30 3 32Q-2 34 0 26Q6 10 3 6Q2 4 -7 3Z" fill="#7fd2f4" stroke="#477fa7" strokeWidth={1.2} />
    <path d="M0 2Q7 2 6 10M3 26V29" fill="none" stroke="#dcf6ff" strokeWidth={1.9} strokeLinecap="round" />
  </g>
}

function Kiss() {
  const lips = 'M-10 0Q-4 -6 0 -3Q4 -6 10 0Q3 5 0 4Q-6 5 -10 0M-7 0Q-3 2 0 1Q5 2 7 0Q4 -2 0 -1Q-4 -2 -7 0Z'
  return <g opacity={0.65}>
    {[[ -28, 30, 53, 1.41 ], [ 31, 28, -48, 1.3 ], [ 3, 28, 2, 0.73 ], [ 15, 3, -21, 0.78 ], [ -17, 51, 23, 0.75 ]].map(([x, y, a, z], i) =>
      <path key={i} transform={`translate(${x} ${y}) rotate(${a}) scale(${z})`} d={lips} fill="#ab1619" fillRule="evenodd" />)}
    {sides.map((d) => <path key={d} transform={`scale(${d} 1)`} d="M9 18Q16 11 26 16Q18 21 9 18" fill="#862521" />)}
    <path d="M-10 49Q0 55 10 46" fill="none" stroke="#7c271f" strokeWidth={2.5} strokeLinecap="round" />
  </g>
}

function HeartEyes({ uid, time }: PersonSample) {
  const pulse = Math.pow(0.5 + 0.5 * wave(time, 2, 0.015), 3)
  return <g>
    <defs><Gradient id={`${uid}-pink`} colors={['#ff85bb', '#ffc3e0', '#ff6aab']} /></defs>
    {sides.map((side) => <g key={side} transform={`translate(${side * 16.5} 19) scale(${0.061 + 0.03 * pulse})`}>
      <path d={HEART} fill="#ff2779" stroke="#ff2779" strokeWidth={36} style={{ filter: 'blur(29px)' }} />
      <path d={HEART} fill={`url(#${uid}-pink)`} stroke="#ff5199" strokeWidth={6} />
      <path d={SPARK} transform="translate(-17 -18) scale(16)" fill="#fff2fa" />
    </g>)}
  </g>
}

function LaserEyes(s: PersonSample) {
  const u = unit(s)
  if (!(u > 0)) return null
  const length = Math.max(411, Math.hypot(s.width, s.height) / u)
  // Roll moves the eye sockets, but the rays sweep towards the lean, not
  // along the chin axis. At steep angles the pair is nearly parallel.
  const tilt = faceTilt(s)
  const lean = Math.tanh(tilt / 13)
  const aim = 0.29 * lean + 0.059 * wave(s.time, 0.8, 0.15) + 0.021 * wave(s.time, 1.6)
  const spread = 0.047 - 0.042 * lean * lean
  const flare = 1.6 + 0.003 * length + 0.019 * Math.max(0, length - 410)
  const beam = `M-1.35 0L-2.6 410L${-flare} ${length}H${flare}L2.6 410L1.35 0Z`
  return <g>{sides.map((side) => {
    const angle = Math.atan(aim + side * spread) * 180 / Math.PI
    return <g key={side} transform={`translate(${2 + 19 * side} 20)`}>
      <g transform={`rotate(${-tilt - angle})`}>
        <path d={beam} fill="#ffedcf" stroke="#ffdebb" strokeWidth={13} opacity={0.36} style={{ filter: 'blur(8px)' }} />
        <path d={beam} fill="#fff" stroke="#fff6ef" strokeWidth={4} opacity={0.74} style={{ filter: 'blur(2.4px)' }} />
        <path d={beam} fill="#fffef6" />
      </g>
      <ellipse rx={9} ry={4} fill="#ffb672" style={{ filter: 'blur(3px)' }} />
      <path d="M-9 -1Q-1 1 8 -1Q3 4 -4 2Z" fill="#fff" />
      <path d={SPARK} transform={`scale(3 ${6 + 2 * wave(s.time, 4, side * 0.14)})`} fill="#fff" />
    </g>
  })}</g>
}

function Headphones(s: PersonSample) {
  const t = frame(s)
  if (t < 3) return null
  const age = clamp01((t - 3) / 16)
  const path = 'M-53 10V-27A53 53 0 0 1 53 -27V12M-53 -17C-93 -17 -93 39 -53 39ZM53 -17C93 -17 93 39 53 39ZM-39 5Q-27 0 -5 6Q-5 26 -24 26Q-38 26 -39 5M39 5Q27 0 5 6Q5 26 24 26Q38 26 39 5M-6 9Q0 4 6 9M-39 6L-52 2M39 6L52 2'
  return <g opacity={age} transform="translate(-1 0)">
    <path d={path} stroke="#b3fff7" fill="none" strokeWidth={27} strokeLinejoin="round" opacity={0.55} style={{ filter: 'blur(9px)' }} />
    <path d={path} stroke="#a7faff" fill="none" strokeWidth={11} opacity={0.6} style={{ filter: 'blur(6px)' }} />
    <Neon d={path} color="#98ffef" size={3.8 + 0.48 * wave(s.time, 3)} />
    {sides.map((d) => <path key={d} d="M16 10L12 17M23 9L17 21" stroke="#dcfff8" strokeWidth={1.8} transform={`scale(${d} 1)`} />)}
  </g>
}

function Dazed(s: PersonSample) {
  const t = frame(s)
  if (t < 11 || t >= 15) return null
  return <g opacity={envelope(t, 10, 11, 14, 15)}>
    <path d="M-76 -8Q-117 -165 -25 -189Q67 -218 58 -81L37 -29M-53 -83Q21 -148 67 -135M-46 -68L55 -95" fill="none" stroke="#95d4eb" strokeWidth={24} opacity={0.3} />
    {[[ -68, 58, 1 ], [ 59, -57, 1.05 ], [ 70, 48, 0.66 ]].map(([x, y, size], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${5 * wave(s.time, 4, i * 0.2)}) scale(${size})`}>
      <path d="M-30 0Q-30 -17 -10 -17H10Q30 -17 30 0Q30 17 9 17H-9L-16 27L-15 16Q-30 13 -30 0Z" fill="#fff" stroke="#363337" strokeWidth={1.4} transform={`scale(${i === 0 ? -1 : 1} 1)`} />
      <path d="M-8 -11H4L8 -8V-3L2 1V4H-4V-1L1 -5V-7H-3V-5H-8ZM-4 6H2V11H-4Z" fill="#101013" transform="skewX(-10)" />
    </g>)}
  </g>
}

export const faceEffects: Record<string, PersonRecipe> = {
  天使环: face('Pearl halo', ['angel', 'floating'], Halo),
  未来眼镜: face('Futuristic glasses', ['pink', 'visor', 'cyber'], Visor),
  点赞: face('Likes', ['thumbs up', 'gold', 'hearts'], Likes, (s) => curves(s, [0, 35, 72, 104, 140, 169, 197, 225, 250], [0, 38, 75, 111, 141, 171, 200, 225, 250], [12, 47, 77, 111, 141, 171, 200, 228, 251])),
  脸红: face('Blushing', ['pink', 'steam', 'shy'], Blush),
  阴云密布: face('Storm cloud', ['rain', 'gloomy'], Cloud),
  电光眼: face('Laser eyes', ['beams', 'light'], LaserEyes, (s) => curves(s, [1, 20, 40, 62, 95, 120, 146, 184, 251], [1, 22, 46, 66, 92, 118, 148, 170, 252], [11, 27, 52, 70, 95, 120, 144, 185, 255]), 'visible'),
  小鹿角: face('Little antlers', ['deer', 'ears', 'holiday'], Antlers),
  圣诞帽: face('Christmas hat', ['santa', 'holiday'], SantaHat),
  雪花眼泪: face('Snowflake tears', ['cry', 'ice', 'sparkles'], SnowTears, (s) => curves(s, [0, 28, 63, 96, 127, 162, 195, 226, 250], [0, 26, 60, 96, 127, 161, 194, 224, 252], [0, 30, 63, 97, 133, 165, 196, 225, 252])),
  生气: face('Angry', ['orange', 'reaction'], Angry, (s) => curves(s, [2, 65, 127, 187, 235], [5, 68, 130, 188, 233], [0, 59, 123, 185, 237])),
  电光耳机: face('Electric headphones', ['neon', 'glasses', 'music'], Headphones),
  视线遮挡: face('Black eye bar', ['censor', 'privacy'], () => <rect x={-54} y={-1.5} width={111} height={21} fill="#090808" />),
  懵: face('Dazed', ['eyes', 'surprise'], Dazed),
  流口水: face('Drooling', ['blue', 'reaction'], Drool),
  爱心眼: face('Heart eyes', ['love', 'pink'], HeartEyes, (s) => curves(s, [1, 24, 47, 72, 105, 132, 160, 196, 251], [1, 25, 51, 75, 103, 130, 161, 186, 253], [9, 29, 56, 78, 104, 131, 158, 196, 254])),
  吻痕坏笑: face('Kisses and smirk', ['lipstick', 'cheek'], Kiss),
  圣诞胡子: face('Christmas moustache', ['santa', 'red nose'], SantaStache)
}
