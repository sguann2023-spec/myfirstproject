import type { ReactNode } from 'react'
import { clamp, track } from './animation'
import { Spark } from './particles'
import type { TitleDesign } from './types'

const wave = (f: number, period: number) => Math.sin(2 * Math.PI * f / period)
const pulse = (f: number, period: number) => .5 + .5 * Math.cos(2 * Math.PI * f / period)

function Spring({ f, id, front }: { f: number; id: string; front: boolean }) {
  // The text layer supplies the moving foil mask and fine dust. These larger
  // blooms carry the reflection past the lettering, including the final glint.
  if (front) return f >= 19 ? null : <g>
    <defs><radialGradient id={`${id}-bloom`}>
      <stop stopColor="#fff" /><stop offset=".12" stopColor="#fff5d6" stopOpacity=".82" />
      <stop offset=".38" stopColor="#ffd993" stopOpacity=".22" /><stop offset="1" stopColor="#ffaf61" stopOpacity="0" />
    </radialGradient></defs>
    {[[532, 386, 4, 98], [292, 176, 4, 53], [85, 345, 6, 80], [777, 135, 8, 91], [865, 117, 8, 136], [802, 144, 11, 94]].map(([x, y, at, r]) => {
      const k = clamp(1 - Math.abs(f - at) / 4.5)
      return <g key={x} opacity={k} transform={`translate(${x} ${y}) scale(${k})`}>
        <circle r={r} fill={`url(#${id}-bloom)`} /><Spark x={0} y={0} r={r * .32} color="#fffbe5" thin />
      </g>
    })}
  </g>
  return <g opacity={clamp((f - .3) / 2)}>
    <defs><linearGradient id={`${id}-ridge`} x2="0" y2="1">
      <stop stopColor="#ffe28b" stopOpacity=".54" /><stop offset="1" stopColor="#d2b281" stopOpacity="0" />
    </linearGradient></defs>
    <g fill={`url(#${id}-ridge)`}>
      <path d="M34 434C112 431 164 375 245 390S326 418 465 434Z" />
      <path d="M265 413Q333 364 394 394Q484 317 540 345C602 371 642 362 733 387L775 406Z" />
      <path d="M574 373Q610 356 642 363T695 355Q737 342 789 374Z" opacity=".55" />
    </g>
    <g transform={`translate(396 ${153 + 4 * wave(f, 54)}) scale(${track(f, 0, .82, 4, .97, 10, 1)})`} stroke="#f5d689" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M-104 10C-91 33-77 2-59 12C-48 18-37 16-27 9C-12-2 3-11 24-4L45 2C25-18 46-41 65-30C83-42 105-22 94-4C109 23 74 43 41 29C10 15-1 2-22 15Q-43 35-65 20Q-96 32-104 10Z" fill="#bb0a09" />
      <path d="M-81 17Q-75 9-62 13C-46 21-37 1-49-7C-66-17-73 3-62 7C-53 11-51 2-57 1M-30 13Q-7-8 14 2T52 16C81 21 76-18 57-14C43-12 46 6 57 5C66 4 64-6 58-5M73-12C82-24 97-10 90 0C84 8 75 3 80-3" fill="none" />
    </g>
    <circle cx="914" cy="332" r="23" fill="none" stroke="#a80012" strokeWidth="4" strokeDasharray="117 28" transform={`rotate(${f * 6} 914 332)`} />
  </g>
}

function Formula({ f, front, color }: { f: number; front: boolean; color: string }) {
  if (front) {
    const dx = 33 * (1 - clamp(f / 13)) ** 2
    return <g fill={color} opacity={clamp(f / 11)}>
      {[-1, 1].map(dir => <path key={dir} transform={`translate(${480 + dir * (378 + dx)} ${270 - dir * 86}) rotate(${dir === 1 ? 0 : 180}) scale(${1 + .034 * wave(f, 12)})`}
        d="M-7 40C35 12 23-4-5-12L-3 3Q-21-19-42-25Q-20-28 1-42L-4-29C51-17 55 16-7 40Z" />)}
    </g>
  }
  const t = (f - 13) % 27
  if (f < 13 || t > 19) return null
  const k = track(t, 0, 0, 3, .64, 6, 1, 9, .83, 11, .46, 15, .08, 19, 0)
  return <g fill="none" stroke="#fff" opacity={clamp(k * 2.6)} strokeWidth="3.3" style={{ filter: 'drop-shadow(0 0 5px #fff) drop-shadow(0 0 7px #fff8)' }}>
    {[-1, 1].map(dir => <ellipse key={dir} cx="480" cy="270" rx={23 + k * 13} ry={k * 154} transform={`rotate(${dir * 29} 480 270)`} />)}
    {[[387, 144], [568, 143], [351, 375], [425, 420], [535, 399]].map(([x, y], i) => <circle key={x} cx={480 + (x - 480) * clamp(t / 11)} cy={270 + (y - 270) * clamp(t / 11)} r={k * (i < 2 ? 31 : 23)} opacity={clamp((t - 8) / 2)} />)}
  </g>
}

function Polka({ f, id, front }: { f: number; id: string; front: boolean }) {
  const step = Math.floor((f + .0001) / 2.5) % 6
  const y = [0, 8, 17, 25, 17, 8][step]
  if (!front) return <g opacity={clamp((f - 3) / 10)}>
    <defs><pattern id={`${id}-dots`} width="22" height="22" patternUnits="userSpaceOnUse">
      <circle cx="5" cy="5" r="2.8" fill="#dedde1" /><circle cx="16" cy="16" r="2.8" fill="#aaa9ae" />
    </pattern></defs>
    <rect x="83" y={175 + y} width="795" height="213" fill={`url(#${id}-dots)`} />
  </g>
  const angle = -42 + 23 * (1 - clamp(f / 14)) + 6 * wave(f, 32)
  return <g opacity={clamp((f - 1) / 5)} fill="none" strokeLinecap="round" strokeLinejoin="round">
    <g transform={`translate(871 ${177 + 8 * wave(f, 43)}) rotate(${angle})`}>
      {['#131e2a', '#98acc3', '#d5edf9'].map((color, i) => <path key={color} stroke={color} strokeWidth={[11, 6, 2][i]} transform={`translate(${-i * .7} 0)`}
        d="M26-39V39C26 84-34 83-34 40V-31C-34-66 10-65 10-33V34C10 55-16 54-16 35V-12" />)}
    </g>
    {[[55, 349, 30], [119, 405, 18]].map(([x, cy, r], i) => <path key={x} transform={`translate(${x} ${cy}) scale(${(.8 + .25 * pulse(f - i * 5, 15)) * r})`} d="M0-1Q.15-.17 .91 0Q.12.15 0 1Q-.15.14-.91 0Q-.12-.19 0-1Z" fill="#ffffff45" stroke="#eee" strokeWidth=".09" />)}
  </g>
}

function LimeRays({ f, id }: { f: number; id: string }) {
  const shift = 78 * wave(f - 18, 49)
  return <>
    <defs><radialGradient id={`${id}-lime`}>
      <stop stopColor="#eeff94" stopOpacity=".85" /><stop offset=".45" stopColor="#c4ec61" stopOpacity=".48" /><stop offset="1" stopColor="#d8ec87" stopOpacity="0" />
    </radialGradient></defs>
    <g transform={`translate(480 ${255 + 14 * wave(f + 3.7, 15)})`} style={{ filter: 'blur(5px)' }}>
      {[-1, 1].map(dir => <g key={dir} transform={`scale(${dir} 1)`}>
        <path d={`M12 0L${47 + shift * dir} -338H570V338H${52 + shift * dir}Z`} fill={`url(#${id}-lime)`} opacity=".65" />
        {Array.from({ length: 9 }, (_, i) => {
          const y = (i - 4) * 103
          return <path key={i} d={`M31 0L${508 + shift * dir} ${y - 49}L${581 + shift * dir} ${y + 28}Z`} fill="#e2ff9c" opacity={.024 + .13 * pulse(f + i * 4, 49)} />
        })}
      </g>)}
    </g>
  </>
}

function Limit({ f, id, front }: { f: number; id: string; front: boolean }) {
  if (front) return <g opacity={clamp(f / 2)}>
    <defs><radialGradient id={`${id}-flare`}>
      <stop stopColor="#fff" /><stop offset=".24" stopColor="#8cd8ff" stopOpacity=".8" /><stop offset="1" stopColor="#1285ff" stopOpacity="0" />
    </radialGradient></defs>
    {[62, 902].map((x, i) => <g key={x} transform={`translate(${x} 266) rotate(12) scale(${.84 + .27 * pulse(f - 3 * i, 15)})`}>
      <ellipse rx="21" ry="75" fill={`url(#${id}-flare)`} /><ellipse rx="3" ry="74" fill={`url(#${id}-flare)`} />
      <ellipse rx="37" ry="2.7" fill={`url(#${id}-flare)`} />
    </g>)}
  </g>
  const t = f % 29
  const r = track(t, 0, .31, 5, .79, 11, .91, 15, 1, 25, 1.19)
  return <g transform={`translate(469 264) scale(${r})`} fill="#00ceff">
    <g opacity={track(t, 0, 1, 8, 1, 13, .78, 19, .27, 24, 0)}>
      <path d="M0-238L8-89L99-172L36-58L207-33L39-24L155 112L17 38L6 206L-9 52L-134 146L-43 17L-224-12L-28-25L-127-174L-9-92Z" />
      <path d="M-5-209L0-41L4-206M-4 209L1 48L4 208" fill="#effcff" />
    </g>
    <g opacity={track(t, 8, 0, 13, 1, 17, 1, 24, .71, 26, 0)}>
      {[0, 180].map(a => <g key={a} transform={`rotate(${a + (t - 14) * 6})`}>
        <path d="M-139-38C-93-178 24-194 136-94L96-110L115-79C52-134-35-137-100-89L-75-114Q-112-103-139-38Z" opacity={clamp((22 - t) / 6)} />
        <path d="M-92-154Q-44-191 9-177Q-59-172-92-154M36-168Q76-166 89-146Q68-154 36-168M125-104Q157-88 162-52Z" />
      </g>)}
    </g>
  </g>
}

/** An unhandled number falls through; null suppresses the generic opposite layer. */
export function earlyArt(preset: TitleDesign, front: boolean, id: string, time: number, original: () => ReactNode): ReactNode {
  const f = time * 30
  const accent = preset.accent ?? '#fff'
  switch (preset.number) {
    case 3: return <Spring f={f} id={id} front={front} />
    case 7: {
      if (!front) return null
      const tilt = track(f, 1, -94, 4, -132, 6, -93, 9, -45, 12, 12, 15, -9) + 7 * wave(f, 17)
      return <g fill="none" stroke={accent} strokeLinecap="round" strokeLinejoin="round">
        <path d="M-6-24L-10 25M8-27L5 24M-16-9L16-11M-17 7L15 5" strokeWidth="5.5" transform={`translate(76 221) rotate(${tilt}) scale(${track(f, 1, 0, 4, .54, 8, .82, 13, 1.05, 16, 1)})`} />
        <path d="M-145 6Q-81-10-28-4L-40 3Q3-14 62-8L54 0Q100-7 148-4" strokeWidth="4.3" transform={`translate(705 ${377 + 3 * wave(f, 17)}) scale(${track(f, 1, 0, 3, .86, 7, 1)})`} />
      </g>
    }
    case 8: {
      if (!front) return null
      const step = Math.floor((f + .0001) / 2.5)
      return <>
        <path transform={`translate(${10 * wave(step, 4)} ${12 * wave(step * 3, 5)})`} d="M54 308Q123 266 54 191Q153 230 144 130Q190 211 247 145M220 150L247 145L250 169" stroke={accent} strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Spark x={889} y={247} r={19} color={accent} angle={19 * wave(step, 5)} />
      </>
    }
    case 10: return <Formula f={f} front={front} color={accent} />
    case 15: {
      if (front) return <g opacity={clamp(f / 4)}>
        {[[97, 392], [859, 154]].map(([x, y], i) => <g key={x}>
          <Spark x={x} y={y} r={22 + 21 * pulse(f - 3, 21)} color="#fff3b2" />
          <Spark x={x + (i ? 31 : -29)} y={y + (i ? 40 : -42)} r={clamp((f - 12) / 4) * (9 + 12 * pulse(f + 5, 21))} color="#ffd4e8" />
        </g>)}
      </g>
      return <g opacity={clamp(f)}>
        <defs><radialGradient id={`${id}-rim`}>
          <stop offset=".53" stopColor={accent} stopOpacity="0" /><stop offset=".78" stopColor={accent} stopOpacity=".17" />
          <stop offset=".96" stopColor="#b0678e" stopOpacity=".58" /><stop offset="1" stopColor="#cf8bae" stopOpacity=".56" />
        </radialGradient></defs>
        <ellipse cx="480" cy="271" rx={335 + 9 * wave(f, 37)} ry={149 + 5 * wave(f - 9, 39)} fill={`url(#${id}-rim)`} stroke="#c988a9" strokeWidth="1.6" />
      </g>
    }
    case 16: return <Polka f={f} id={id} front={front} />
    case 17: return front ? <>{[[226, 384], [267, 410], [735, 150], [694, 129]].map(([x, y], i) => <Spark key={x} x={x} y={y} r={(i % 2 ? 19 : 27) + 5 * wave(f - i * 2, 15)} color={i % 2 ? '#b7de40' : '#ffdc0c'} />)}</> : <LimeRays f={f} id={id} />
    case 20: return front ? <g opacity={clamp(f / 2)} style={{ filter: `brightness(${1 + .18 * pulse(f - 4, 15)}) drop-shadow(0 1px 0 #ffd0e9)` }}>{original()}</g> : null
    case 25: return <Limit f={f} id={id} front={front} />
    case 28: {
      if (front) return null
      const s = track(f, 0, 0, 2, .43, 4, .8, 7, 1.04, 10, 1)
      return <g opacity={clamp(f / 2)}>
        <defs><radialGradient id={`${id}-arc`}>
          <stop stopColor="#fa1000" stopOpacity=".87" /><stop offset="1" stopColor="#ce0300" stopOpacity="0" />
        </radialGradient></defs>
        <g transform={`translate(480 351) scale(${s})`}>
          <ellipse rx="322" ry="27" fill={`url(#${id}-arc)`} opacity=".7" />
          <path d="M-317 22Q0-53 317 22Q0-24-317 22" fill={`url(#${id}-arc)`} />
        </g>
        {[-1, 1].map(dir => <g key={dir} transform={`translate(${478 - dir * 394} ${278 + 4 * wave(f - 4, 15)}) scale(${dir * s} ${s})`}>
          <path d="M-60-72L-29-60L42 75Z" fill={accent} />
          <path d="M-2-26L15-17L46 65Z" fill="#fffedf" />
        </g>)}
      </g>
    }
    case 34: {
      if (!front) return null
      const y = track(f, 0, -267, 3, -166, 6, -111, 9, -52, 12, -14, 15, 0)
      return <g transform={`translate(0 ${y + 2 * wave(f, 15)})`} opacity={clamp(f / 12)} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {['#38285f', accent, '#fffdf5'].map((color, i) => <g key={color} stroke={color} transform={`translate(${2 - i} ${2 - i})`}>
          <path strokeWidth={[17, 11, 4][i]} d="M503 296C526 399 421 466 391 400C371 354 426 341 420 395Q414 447 361 484" />
          <path strokeWidth={[29, 23, 18][i]} d="M337 465Q326 497 308 522Q341 520 383 522" />
        </g>)}
      </g>
    }
    default: return undefined
  }
}
