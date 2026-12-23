import type { PersonRecipe, PersonSample } from './recipe'
import { body, envelope, frame, key, media, Neon, pathOf, sides, SPARK, unit, type Point } from './people-art'
import { clamp01, fract, indices, noise, TAU, wave } from './visual'

function SonicWave(s: PersonSample) {
  const t = Math.floor(frame(s))
  const radii: [number, number, number][] = [[9, 11, 190], [11, 13, 293], [13, 15, 451], [15, 16, 610], [16, 18, 293], [18, 20, 451], [20, 22, 610], [28, 30, 190], [30, 31, 293], [31, 33, 451], [33, 35, 610], [35, 37, 293], [37, 39, 451], [39, 41, 610], [46, 48, 190], [48, 50, 293], [50, 52, 451], [52, 54, 610]]
  const local = t >= 60 ? t - 36 : t
  const active = radii.find(([start, end]) => local >= start && local < end)
  if (!active) return null
  const radius = active[2]
  const ring = pathOf(165, (v) => {
    const theta = v * TAU
    const r = radius + (noise(Math.round(v * 165) % 165, active[0]) - 0.5) * 12 + 4 * wave(v, 17) + 6 * wave(v, 9, t / 5)
    return [r * Math.cos(theta), r * Math.sin(theta)]
  })
  return <g transform="translate(23 -104)" opacity={radius < 200 ? 0.76 : 0.95}>
    <Neon d={`${ring}Z`} color="#ffc684" core="#fffaf5" size={12 + radius * 0.009} />
    <path d={ring} fill="none" stroke="#fff" strokeWidth={4.5} strokeDasharray="5 12 6 2 22 18" transform="scale(1.024)" />
  </g>
}

function sonicBlur(s: PersonSample) {
  const t = frame(s)
  const blur = key(t >= 60 ? t - 36 : t, [[5, 0], [6, 1], [9, 0.9], [12, 0.09], [14, 0.88], [16, 1], [20, 0.46], [21, 0.17], [22, 1], [24, 0.92], [28, 0.04], [30, 0.6], [33, 1], [37, 0.9], [40, 0.48], [44, 0.01], [46, 0.65], [49, 1], [53, 0.8], [54, 0]])
  if (blur <= 0) return null
  const k = blur * s.strength * Math.min(s.width, s.height) / 720
  return media(s, <feGaussianBlur in="SourceGraphic" stdDeviation={`${17 * k} ${3.7 * k}`} edgeMode="duplicate" />)
}

function Wings(s: PersonSample) {
  const t = frame(s)
  if (t < 1 || t >= 56) return null
  const scale = key(t, [[1, 0.3], [6, 0.7], [12, 1], [32, 1.04], [46, 1.12], [55, 1.25]])
  const open = key(t, [[1, 28], [8, -12], [19, 0], [28, 7], [37, 14], [49, 25]])
  const alpha = envelope(t, 0, 8, 29, 54)
  const outline = 'M96 -168C126 -224 126 -343 183 -332C258 -320 248 -169 153 -67C252 -68 331 -97 398 -139Q436 -154 398 -82C343 25 259 76 162 79C206 111 226 171 180 208Q149 222 121 181'
  const feather = 'M109 -142Q172 -163 194 -276M105 -117Q196 -150 222 -240M109 -92Q207 -115 224 -192M143 -47Q249 -23 365 -95M143 -29Q249 14 349 -44M143 1Q239 47 319 2M152 34Q205 67 262 54M152 113Q192 141 177 180'
  return <g opacity={alpha} transform="translate(-7 4)">
    {sides.map((d) => <g key={d} transform={`scale(${d * scale} ${scale}) rotate(${open} 100 0)`}>
      <g opacity={envelope(t, 0, 4, 26, 42)}>
        <Neon d={outline} color="#66e7ff" core="#eeffff" size={7.5} />
        <path d={feather} fill="none" stroke="#c6ffff" strokeWidth={4} strokeLinecap="round" strokeDasharray="23 5 12 8" opacity={0.86} />
        <path d={outline} fill="none" transform="translate(6 2)" stroke="#fbffff" strokeDasharray="2 13 40 18" strokeWidth={4.5} />
      </g>
      <g style={{ filter: 'drop-shadow(0 0 5px #6edbff)' }}>
        {indices(177).map((i) => {
          const p = noise(i, 1), a = TAU * noise(i, 2), side = i % 3
          const radius = (0.67 + 0.33 * noise(i, 4)) * (1 + clamp01((t - 21) / 23) * noise(i, 5))
          const x = side ? 168 + 57 * radius * Math.sin(a) : 220 + 137 * radius * Math.cos(a)
          const y = side ? -201 + 128 * radius * Math.cos(a) : -6 + 76 * radius * Math.sin(a) - (x - 245) * 0.4
          const drift = Math.max(0, t - 16) * p
          const size = 3.2 + noise(i, 11) ** 2 * 12
          return <path key={i} d={SPARK} transform={`translate(${x + drift * (3 + p)} ${y + drift * (6 * noise(i, 9) - 3)}) rotate(${120 * p + t}) scale(${size})`} fill={i % 4 ? '#f2ffff' : '#99e6ff'} opacity={0.66 + 0.32 * wave(s.time, 2.5, p)} />
        })}
      </g>
    </g>)}
  </g>
}

function Fire(s: PersonSample) {
  const t = frame(s) % 63
  if (t < 12 || t > 47) return null
  const phase = clamp01((t - 12) / 10)
  const burn = clamp01((t - 23) / 21)
  const rays = [
    'M-116 36C-419 -58 -344 -389 -120 -487Q-218 -370 -145 -422Q-91 -508 1 -527C-131 -543 -233 -481 -294 -401',
    'M-105 27Q-386 -11 -404 -171Q-372 36 -155 32',
    'M75 -113C304 -112 431 152 294 353Q329 272 297 264Q256 300 175 368C320 198 293 38 75 -113Z',
    'M-319 -525Q-215 -606 -33 -622L-126 -581Q-50 -575 1 -557M62 -627Q248 -611 364 -438Q228 -581 135 -552Q229 -537 303 -413',
    'M-407 342Q-304 529 48 466L-49 503Q122 476 164 427M-365 527Q-216 647 49 594L-98 594Q95 563 174 504'
  ]
  return <g transform={`rotate(${(t - 22) * 1.4}) scale(${0.59 + phase * 0.41})`} opacity={envelope(t, 12, 16, 27, 47)}>
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${Math.max(1, 100 * phase * (1 - burn))} 100`} strokeDashoffset={-92 * burn}>
      {rays.map((d, i) => <g key={i} opacity={i > 2 ? phase : 1}>
        <path d={d} pathLength={100} stroke="#ff673c" strokeWidth={35} style={{ filter: 'blur(13px)' }} />
        <path d={d} pathLength={100} stroke="#ff8062" strokeWidth={16} />
        <path d={d} pathLength={100} stroke="#ffe0c7" strokeWidth={6.5} transform="translate(-2 1)" />
      </g>)}
    </g>
    {indices(44).map((i) => {
      const a = TAU * noise(i, 32)
      const x = (267 + 101 * noise(i, 35)) * Math.sin(a)
      const y = (464 + 176 * noise(i, 36)) * Math.cos(a)
      const z = 2 + 13 * noise(i, 37)
      return <path key={i} d="M0 0C-1 -1 -1 -2 0 -3Q2 0 0 1Z" transform={`translate(${x} ${y - 80 * burn}) rotate(${a * -57}) scale(${z})`} fill="#ffd4ad" stroke="#ff7248" strokeWidth={0.44} />
    })}
  </g>
}

function Rings(s: PersonSample) {
  const t = frame(s)
  const alpha = envelope(t, 15, 29, 72, 80)
  if (!alpha) return null
  const k = 0.81 + 0.0032 * t
  return <g transform={`translate(3 ${13 + (t - 43) * 0.35}) rotate(-5) scale(${k})`} opacity={alpha}>
    {[[-80, 211, 79], [9, 241, 96], [42, 227, 91]].map(([cy, rx, ry], i) => {
      const a = s.time * (i === 1 ? -3.7 : 2.4) + i * 1.43
      const project = (angle: number, r = 1): Point => [rx * r * Math.cos(angle), cy + ry * r * Math.sin(angle)]
      const d = pathOf(118, (p) => project(TAU * p - TAU / 8))
      const id = `${s.uid}-orbit-${i}`
      return <g key={i}>
        <defs><clipPath id={id}>
          <rect x={-320} y={cy - 150} width={190} height={300} /><rect x={130} y={cy - 150} width={190} height={300} />
          <rect x={-131} y={cy} width={262} height={150} />
        </clipPath></defs>
        <g clipPath={`url(#${id})`}>
          <path d={d} stroke="#a1e9ff" strokeWidth={6.4} fill="none" opacity={0.58} style={{ filter: 'blur(3px)' }} />
          <path d={d} stroke="#ddf6ff" strokeWidth={1.9} fill="none" />
          <path d={d} stroke="#fff" strokeWidth={3.3} fill="none" strokeDasharray="4 7 34 3 67 20" strokeDashoffset={a * 45} />
          {indices(9).map((n) => {
            const angle = n / 9 * TAU + a
            const [x, y] = project(angle)
            const deg = Math.atan2(ry * Math.cos(angle), -rx * Math.sin(angle)) * 360 / TAU
            return <g key={n} transform={`translate(${x} ${y}) rotate(${deg})`}>
              <path d="M-19 -1H-9L-6 -5H6L8 -2H14L17 2H-12L-19 0Z" fill={n % 2 ? '#a0d9fc' : '#fff'} stroke="#5e88bd" strokeWidth={0.8} />
              <path d="M-5 -7H9M-14 5H3M12 4H18" fill="none" stroke="#fff" strokeWidth={1.2} />
              {n % 4 === 0 && <circle r={4.8} fill="#f7fafb" stroke="#80c9f8" strokeWidth={2} />}
            </g>
          })}
        </g>
      </g>
    })}
  </g>
}

function Hurricane(s: PersonSample) {
  const t = frame(s)
  const alpha = envelope(t, 8, 15, 34, 48)
  if (!alpha) return null
  const start = -1.16 + (t - 9) * 0.265
  return <g opacity={alpha} transform="translate(-17 0)">
    {[[0, -28, 256, 73, 0], [22, 120, 186, 52, 7], [5, 207, 131, 42, 11], [18, -213, 205, 57, 22]].map(([x, y, rx, ry, delay], i) => {
      const local = t - delay
      const length = Math.min(4.5, (local - 7) * 0.33)
      const opacity = envelope(local, 7, 12, i === 0 ? 30 : 15, i === 0 ? 40 : 24)
      if (!opacity) return null
      const arc = (width: number) => pathOf(41, (p) => {
        const a = start - delay * 0.25 + p * length
        const radius = 1 + width * Math.sin(p * Math.PI)
        return [x + rx * Math.cos(a) * radius, y + ry * Math.sin(a) * radius - p * 34]
      })
      return <g key={i} opacity={opacity}>
        <Neon d={arc(0)} color="#28deff" size={10 - i} />
        <path d={arc(0.05)} fill="none" stroke="#e8ffff" strokeWidth={3} strokeDasharray="71 11 12 4" strokeDashoffset={t * 6} />
        <path d={arc(-0.058)} fill="none" stroke="#75beff" strokeWidth={4.2} />
      </g>
    })}
    {indices(24).map((i) => {
      const a = start + TAU * noise(i, 31)
      const p = fract((t - 8) / 26 + noise(i, 13))
      return <circle key={i} cx={(142 + 111 * p) * Math.sin(a)} cy={240 - 509 * p + Math.cos(a) * 63} r={3.1 * noise(i, 9)} fill="#ecfbff" />
    })}
  </g>
}

function Totem(s: PersonSample) {
  const t = frame(s)
  if (t < 14 || t > 65) return null
  const grow = key(t, [[14, 0.71], [38, 1], [43, 1.06], [51, 1.4], [63, 2.5]])
  return <g transform="translate(-9 -11)">
    {sides.map((d) => <g key={d} transform={`scale(${d * grow} ${grow})`} opacity={envelope(t, d < 0 ? 14 : 22, d < 0 ? 24 : 31, 42, 46)}>
      <Neon d="M91 -161Q159 -128 171 -45L186 -23L178 4Q200 29 173 69L158 66L148 105L119 135M143 -107L138 -63L155 -71L140 -27L162 -42L188 10M181 30L155 47L172 9L157 -1L144 27" color="#f9c573" size={6.6} />
      <path d="M116 -135L168 -90L156 -83L191 -47M158 53L140 81L160 70L139 115M113 139L95 158" fill="none" stroke="#bbf7ff" strokeWidth={4.7} />
    </g>)}
    {t >= 46 && <g transform={`rotate(${(t - 55) * 3.5}) scale(${0.76 + (t - 48) * 0.048})`} opacity={envelope(t, 46, 51, 58, 64)}>
      <Neon d="M-32 -320A320 320 0 0 1 302 -79M-284 -26A287 287 0 0 0 -33 280M-369 -309L-40 -18M-271 -283L-5 -22M-164 -127L-16 -25M-25 21L-160 180M8 10L400 139M27 38L353 194M57 83L137 406M87 68L196 408M120 -312L340 -705M170 -259L440 -550M-189 230L-470 563" color="#f7ca6e" core="#fffeda" size={10} />
      <path d="M-302 -275L-44 -14M132 -305L304 -660M26 48L151 497M24 21L403 184" stroke="#9fefff" strokeWidth={4} transform="translate(9 -2)" />
    </g>}
  </g>
}

function Lightning(s: PersonSample) {
  const t = Math.floor(frame(s))
  if (t >= 30) return null
  const phase = Math.floor(t / 4)
  const extend = key(t, [[0, 0.15], [5, 0.39], [8, 0.71], [10, 1], [18, 1.19], [26, 1.41]])
  const opacity = envelope(t, 0, 5, 16, 24)
  if (t >= 23) return <g opacity={envelope(t, 22, 23, 26, 30)}>{sides.map((d) => <path key={d} transform={`translate(${d * 242} 88) scale(11)`} d={SPARK} fill="#eafaff" />)}</g>
  return <g transform="translate(10 489)" opacity={opacity}>
    {sides.map((d) => <g key={d} transform={`scale(${d * extend} ${extend})`}>
      <Neon d="M2 -5L82 -123L74 -110L147 -205L131 -201L262 -361M21 -3L99 -82L113 -74L172 -122L214 -108L351 -198M33 -7L101 -51L147 -35L225 -60L251 -52L383 -74M-18 -11L-3 -108L-12 -126L36 -181" color="#26caff" size={9.5} />
      {indices(9).map((i) => {
        const angle = -62 + 78 * noise(i, phase + 1)
        const end = 98 + noise(i, 4) * 238
        return <path key={i} d={`M-1 0L${end * 0.5} -11L${end} -1L${end * 0.54} 1Z`} transform={`translate(${i * 8} -21) rotate(${angle})`} fill={i % 2 ? '#fff' : '#adeeff'} />
      })}
    </g>)}
  </g>
}

function channelKick(s: PersonSample) {
  const t = Math.floor(frame(s))
  const age = t < 8 ? t : t >= 17 && t < 23 ? t - 15 : t >= 31 && t < 37 ? t - 30 : 0
  if (!age) return null
  const p = s.strength * age / 7
  const dx = 9 * p * unit(s)
  const effect = media(s, <>
    <feOffset in="SourceGraphic" dx={dx} dy={-1.8 * dx} result="shiftR" />
    <feOffset in="SourceGraphic" dx={-dx * 0.58} dy={1.4 * dx} result="shiftG" />
    <feColorMatrix in="shiftR" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="r" />
    <feColorMatrix in="shiftG" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="g" />
    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="b" />
    <feBlend in="r" in2="g" mode="screen" result="rg" />
    <feBlend in="rg" in2="b" mode="screen" />
  </>)
  return { ...effect, transform: `scale(${1 + 0.23 * p})` }
}

export const energyEffects: Record<string, PersonRecipe> = {
  声波: body('Sound wave', ['pulse', 'blur', 'shockwave'], SonicWave, sonicBlur),
  天使翅膀: body('Angel wings', ['sparkles', 'feathers', 'fairy'], Wings),
  火焰环绕: body('Fire swirl', ['flame', 'orange', 'spiral'], Fire),
  机械环绕_I: body('Mechanical orbit I', ['sci-fi', 'rings', 'hologram'], Rings),
  飓风: body('Hurricane', ['wind', 'swirl', 'cyan'], Hurricane),
  图腾: body('Totem', ['runes', 'gold', 'burst'], Totem),
  闪电炸裂: body('Lightning burst', ['rgb split', 'electric', 'zoom'], Lightning, channelKick)
}
