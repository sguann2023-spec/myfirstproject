import type { ReactNode } from 'react'
import { clamp, track } from './animation'
import type { TitleDesign } from './types'

// Both recommendation variants use the same six held cel exposures. The
// advancing cut is perpendicular to each arm, not a left-to-right wipe.
function recommendation(id: string, f: number) {
  const step = Math.min(6, Math.floor(f / 3))
  if (step < 1) return null
  const cut = [
    '', 'M-10 10H80V103L-10 145Z', 'M-10 10H85V126L-10 205Z',
    'M-10 10H48L112 147V211H-10Z', 'M-10 10H81L162 115V211H-10Z',
    'M-10 10H116L204 80V211H-10Z'
  ][step]
  const y = 147 + 2.6 * Math.sin((f - 7) * Math.PI / 10.5)
  return <g transform={`translate(91 ${y})`}>
    <defs>
      {cut && <clipPath id={`${id}-cut`}><path d={cut} /></clipPath>}
      <linearGradient id={`${id}-check`} x2="0" y2="1"><stop stopColor="#fff5c0" /><stop offset=".55" stopColor="#fff5c2" /><stop offset="1" stopColor="#ffd46a" /></linearGradient>
    </defs>
    <g clipPath={cut ? `url(#${id}-cut)` : undefined}>
      <path d="M0 83Q9 74 41 72Q50 102 67 131Q144 33 173 8Q191-3 213 4Q136 95 82 173Q58 198 34 167Q14 135 0 83Z" fill={`url(#${id}-check)`} stroke="#ce6415" strokeWidth="6" strokeLinejoin="round" />
      <path d="M32 166Q56 196 81 170L212 5Q153 75 86 172Q61 202 32 166Z" fill="#f2450b" />
    </g>
  </g>
}

function hashtag(front: boolean, f: number) {
  if (front) return f < 2 ? null : <path d={f < 4 ? 'M265 303L290 323' : f < 6 ? 'M265 303L288 323 311 296' : 'M265 303L288 323 318 287'}
    fill="none" stroke="#8ef955" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round" />
  if (f < 6) return null
  const end = f < 8 ? 354 : f < 10 ? 464 : f < 12 ? 608 : f < 14 ? 689 : 692
  return <path d={`M335 309L${end} ${309 - (end - 335) * .125}`} fill="none" stroke="white" strokeWidth="23" strokeLinecap="round" />
}

// Independent droplet tracks, sampled in the 960 × 540 title canvas. A new
// drop is already forming while the preceding one expands and fades.
function sweat(f: number) {
  const t = (f + 11) % 22
  const drops = [
    [8, 579, 146, 6, 602, 112, 10, 690, 45, 24, 757, 21, 34, -39],
    [12, 573, 166, 8, 572, 145, 10, 583, 89, 16, 611, 50, 21, -56],
    [18, 597, 152, 11, 613, 139, 13, 722, 103, 27, 871, 110, 44, -17],
    [10, 595, 177, 15, 639, 154, 22, 781, 149, 43, 879, 176, 55, 4],
    [0, 586, 197, 9, 618, 190, 14, 721, 194, 31, 784, 205, 39, 7],
    [14, 615, 196, 13, 644, 197, 16, 697, 211, 22, 731, 229, 26, 13]
  ]
  return drops.map(([start, x, y, r, x1, y1, r1, x2, y2, r2, x3, y3, r3, angle], i) => {
    const age = (t - start + 22) % 22
    const end = i === 5 ? 14 : 20
    const a = age * 20 / end
    const value = (b: number, c: number, d: number, e: number) => track(a, 0, b, 6, c, 12, d, 18, e)
    if (a >= 20) return null
    return <path key={i} d="M-1 0C-.43-.84 .94-.86 .98-.05C1 .63-.26 .88-1 0Z" fill="#a7e6ff" stroke="#74a9f1" strokeWidth=".085"
      transform={`translate(${value(x, x1, x2, x3)} ${value(y, y1, y2, y3)}) rotate(${angle}) scale(${value(r, r1, r2, r3)})`}
      opacity={track(a, 0, .83, 10, .98, 13, .95, 18, .32, 20, 0)} />
  })
}

function eyes(n: number, id: string, f: number) {
  const sneaky = n === 303
  const x = sneaky ? 324 : 328
  const y = sneaky ? 158 : n === 311 ? 168 : 165
  const gaze = sneaky ? -10 : n === 311 ? 17 * Math.cos(f * Math.PI / 15) : Math.abs((f % 30) - 15) - 2
  const size = sneaky ? 1 : track(f, 0, 0, 2, .42, 4, .76, 6, .98, 8, 1.09, 11, 1)
  const phase = f % 30
  const count = f < 13 ? 0 : phase < 5 ? 3 : phase < 13 ? 0 : phase < 20 ? 1 : phase < 28 ? 2 : 3
  return <>
    <defs>
      <radialGradient id={`${id}-white`} cx="67%" cy="33%" r="70%"><stop stopColor="white" /><stop offset=".6" stopColor="#fffef9" /><stop offset="1" stopColor="#b6b7c9" /></radialGradient>
      <linearGradient id={`${id}-rim`} x2=".65" y2="1"><stop stopColor="#983e10" /><stop offset=".4" stopColor="#ffe171" /><stop offset="1" stopColor="#e3931b" /></linearGradient>
      <radialGradient id={`${id}-dot`} cx="40%" cy="25%" r="70%"><stop stopColor="white" /><stop offset=".65" stopColor="#92b8fb" /><stop offset="1" stopColor="#2838ba" /></radialGradient>
    </defs>
    {[-1, 1].map(dir => <g key={dir} transform={`translate(${x + dir * (sneaky ? 44 : 51) * size} ${y}) scale(${size})`}>
      {!sneaky && <ellipse rx="51" ry="46" fill={`url(#${id}-rim)`} stroke="#8c5220" strokeWidth="1.5" />}
      <ellipse rx={sneaky ? 40 : 44} ry={sneaky ? 47 : 32} fill={sneaky ? '#fff' : `url(#${id}-white)`} />
      <g transform={`translate(${gaze} ${sneaky ? 4 : -4})`}>
        <ellipse rx={sneaky ? 20 : 14} ry={sneaky ? 24 : 16} fill={sneaky ? '#08070a' : '#2f3036'} />
        <circle cx="-5" cy="-4" r="2.6" fill="white" opacity={sneaky ? 1 : .3} />
        {sneaky && <circle cx="15" cy="2" r="3" fill="white" />}
      </g>
    </g>)}
    {sneaky ? sweat(f) : [774, 823, 872].slice(0, count).map(cx => <circle key={cx} cx={cx} cy="293" r="18" fill={`url(#${id}-dot)`} stroke="#2f1957" strokeWidth="5" />)}
  </>
}

// The starburst is behind the editable word. The second burst starts 58
// reference frames after the first, with no residual glow between them.
function cityBurst(f: number) {
  const t = f % 58
  if (t <= 3 || t >= 40) return null
  const distance = track(t, 3, 30, 6, 110, 8, 150, 10, 179, 12, 213, 15, 255, 21, 309, 35, 352)
  const radius = track(t, 3, 0, 6, 20, 10, 26, 12, 26, 15, 21, 19, 16, 24, 10, 30, 5, 40, 0)
  const length = track(t, 3, 0, 7, 34, 10, 62, 12, 55, 15, 28, 21, 1, 23, 0)
  return <g transform="translate(480 270)" style={{ filter: 'drop-shadow(0 0 6px #ffb0d2) drop-shadow(0 0 12px #ffd4ed)' }}>
    {[1, -1].map(dir => <g key={dir} transform={`scale(${dir})`}>
      {[-39, 1.5, 43, 70].map((a, i) => <g key={a} transform={`rotate(${a}) translate(0 ${-distance * (i === 3 ? .85 : 1.02)}) scale(${radius * (i === 3 ? .58 : 1)})`}>
        <path d={`M-.91 0H.91L.24 ${length / radius}H-.24Z`} fill="#fff9ee" />
        <path d="M0-1 .31-.44 .92-.31 .58 .22 .6 .84 0 .63-.65 .84-.56 .16-.96-.28-.33-.42Z" fill={t < 17 ? '#fff' : '#ffedb8'} />
      </g>)}
      {[-25, 1, 23, 40].map((a, i) => <path key={a} fill="#fff1b7" d="M0-1Q.09-.22 .53 0Q.09.22 0 1Q-.09.22-.53 0Q-.09-.22 0-1Z"
        transform={`rotate(${a}) translate(0 ${-distance * [.84, .68, 1.32, .52][i]}) scale(${track(t, 3, 0, 9, 32, 13, 23, 18, 11, 23, 6, 36, 2, 40, 0)})`} />)}
    </g>)}
  </g>
}

function impactRays(id: string, f: number) {
  const scale = track(f, 0, 0, 1, .54, 2, 1.13, 3, 1.38, 4, 1.31, 6, .91, 8, .95, 10, 1.02, 14, 1)
  return <>
    <defs>
      <linearGradient id={`${id}-ray`} x2="0" y2="1"><stop stopColor="#ffcca2" /><stop offset="1" stopColor="#f6572d" /></linearGradient>
      <radialGradient id={`${id}-ember`}><stop stopColor="#ffce90" /><stop offset=".4" stopColor="#fa6024" /><stop offset="1" stopColor="#ff2d08" stopOpacity="0" /></radialGradient>
    </defs>
    {[-1, 1].map(dir => <g key={dir} transform={`translate(${dir < 0 ? 164 : 790} 272) scale(${-dir * scale} ${scale})`}>
      <path d="M40 66-69-78-36-70 48 72ZM51 68 8-36 31-26 61 71Z" fill={`url(#${id}-ray)`} stroke="#90321c" strokeWidth="2" style={{ filter: 'drop-shadow(0 0 3px #ff774288)' }} />
    </g>)}
    {[[113, 323, 10, 7], [200, 147, 6, 5], [242, 117, 5, 10], [212, 239, 4, 14], [777, 109, 6, 1], [791, 192, 8, 11], [827, 311, 6, 8], [852, 166, 4, 6]].map(([x, y, r, phase]) => (
      <circle key={x} cx={x} cy={y} r={r} fill={`url(#${id}-ember)`} opacity={clamp((f - phase + 5) / 5) * (.5 + .46 * Math.cos((f - phase) * Math.PI / 7))} />
    ))}
  </>
}

function vegetables(time: number) {
  const tilt = Math.floor(time * 4) % 2 ? -6 : 5
  return <>
    <g transform={`translate(268 166) rotate(${-21 + tilt})`}>
      <path d="M-52 0C-51-23-26-44-6-34C9-26 30-40 48-23S51 28 19 31C-8 33-10 18-31 29Q-66 43-52 0Z" fill="#fff7df" stroke="#f3ddbd" strokeWidth="4" />
      <circle cy="-2" r="20" fill="#ffbc38" stroke="#f2a532" strokeWidth="3" /><path d="M-13-6q4-10 14-9" fill="none" stroke="#ffe384" strokeWidth="4" strokeLinecap="round" />
    </g>
    <g transform={`translate(795 165) rotate(${-9 + tilt})`}>
      <path d="M12 32C-16 3-59-5-35-36C-16-56 7-52 10-25C11-9 54-15 34 19L27 25 36 44 24 56Z" fill="#0ba465" stroke="#209965" strokeWidth="4" />
      <path d="M-18-29Q-4-10 28 37M-19-6 0-3 0-20M3 17 18 19 22 5" fill="none" stroke="#6dc657" strokeWidth="4" strokeLinecap="round" />
    </g>
    <g transform={`translate(633 397) rotate(${34 - tilt})`}>
      <path d="M-9-20L-24-41-11-47-4-32-5-55 9-52 7-31 19-43 26-34 9-16Z" fill="#31b258" />
      <path d="M-28-7Q-27-35 0-35T28-7C25 15 10 37 0 36S-28 13-28-7Z" fill="#ff8b23" stroke="#ed6418" strokeWidth="3" />
      <path d="M-26-11l17-4m19 12 14-3M-15 12l14-5" stroke="#ec6719" strokeWidth="4" />
    </g>
    <path d="M213 340C148 353 139 418 168 406S145 334 128 444M111 418L128 452 158 433" stroke="white" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </>
}

function daisyCard(front: boolean) {
  if (!front) return <>
    <path d="M191 293Q165 259 214 218L245 192Q269 172 285 194Q319 176 336 202Q369 184 392 203Q414 184 435 207Q473 180 495 209Q554 178 572 202Q599 183 622 208Q655 182 680 202Q719 172 742 201C805 224 775 307 700 326L311 325Q274 340 251 310Q210 320 191 293Z" fill="#c56376" />
    <path d="M260 317Q275 281 310 294Q336 281 360 296Q400 279 421 297Q452 280 476 295Q507 279 530 296Q576 279 603 295Q626 280 657 296C718 279 715 350 672 351Q655 361 625 345Q587 360 570 347Q539 374 505 350Q471 365 444 346Q411 368 386 347Q343 357 322 345C282 354 247 350 260 317Z" fill="#d5a7cb" />
  </>
  return <g>
    {[[264, 174, 12], [416, 183, 15], [699, 192, 13], [175, 321, 14], [276, 359, 14], [668, 365, 16]].map(([x, y, r], i) => <g key={x} transform={`translate(${x} ${y}) rotate(${i * 43})`}>
      {[0, 72, 144, 216, 288].map(angle => <circle key={angle} cy={-r * .58} r={r * .47} transform={`rotate(${angle})`} fill="#fffdfa" />)}
      <circle r={r * .32} fill="#ffdc53" />
    </g>)}
    {[[152, 292], [235, 341], [295, 174], [531, 182], [673, 190], [757, 195], [702, 359]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="3.4" fill="white" />)}
  </g>
}

function actionCard(front: boolean, f: number) {
  const size = track(f, 0, 0, 2, .45, 6, 1.03, 9, 1)
  const panel = track(f, 0, 0, 2, .45, 5, .87, 8, 1.02, 10, 1)
  if (front) return <g transform={`translate(791 207) scale(${size})`}>
    <path d="M-88 15-61-1-84-20-43-23-55-47-25-33-26-79 4-40 24-62 30-32 73-59 52-24 83-24 63-4 95 7 63 17 81 40 41 32 46 54 15 39 5 67-9 49-25 81-26 35-50 46-47 26-78 35-58 16Z" fill="#fffefa" stroke="#21181b" strokeWidth="4" />
    {[-23, -3, 17].map(x => <path key={x} transform={`translate(${x} 0) skewX(-6)`} d="M-4-27H5L2 11H-3ZM-4 18H4V29H-4Z" fill="#191416" />)}
  </g>
  return <>
    <rect x={513 - panel * 240} y={270 - panel * 84.5} width={480 * panel} height={169 * panel} fill="#f7b64b" />
    <path transform={`translate(177 271) scale(${size}) translate(-177 -271)`} d="M224 125L260 103 280 144 258 163ZM145 115L236 190 228 204 128 154ZM140 210L216 235 212 251 127 240ZM81 330L201 298 222 318 106 389ZM178 414L222 361 260 377 214 439Z" fill="#ffda12" stroke="#39211c" strokeWidth="11" strokeLinejoin="round" />
  </>
}

export function officialArt(preset: TitleDesign, front: boolean, id: string, time: number): ReactNode {
  const n = preset.number
  const f = time * 30
  const glints = (points: number[][], color = '#ffda75') => points.map(([x, y, r], i) => <path key={i}
    transform={`translate(${x} ${y}) scale(${r * (.9 + .14 * Math.sin(time * 6 + i * 2))})`} fill={color}
    d="M0-1Q.14-.22 .82 0Q.14.22 0 1Q-.14.22-.82 0Q-.14-.22 0-1Z" />)
  switch (n) {
    case 201:
      return front ? <path d="M181 234L250 286 177 241ZM717 286L790 230 795 236Z" fill="#f7d186" /> :
        <rect x="260" y="284" width="440" height="77" rx="39" fill="#ffbf54" />
    case 202: {
      if (!front) return null
      const beat = Math.pow(Math.max(0, Math.sin(f * Math.PI / 9)), 3)
      return <>
        <defs><radialGradient id={`${id}-flare`}><stop stopColor="#fffddb" /><stop offset=".27" stopColor="#fff09d" stopOpacity=".38" /><stop offset="1" stopColor="#f0c56b" stopOpacity="0" /></radialGradient></defs>
        <g transform={`translate(793 271) scale(${1 + beat * .068})`}>
          <path d="M0 28-31-1-31-16-24-24-12-25 0-18 13-26 25-25 33-16 33-1Z" fill="#c50916" stroke="#770c1b" strokeWidth="3" />
          <path d="M-29-16-20-22-18-9 3 10 0 17-24-4Z" fill="#ff5142" /><path d="M-24-17-20-19-20-10-10-2" stroke="#ff9a80" strokeWidth="2" fill="none" />
        </g>
        {[[78, 302, 16, 3], [91, 239, 11, 10], [870, 303, 38, 0]].map(([x, y, r, offset]) => {
          const size = r * Math.abs(Math.sin((f + offset) * Math.PI / 18))
          return <g key={x} transform={`translate(${x} ${y}) rotate(45) scale(${size})`}><circle r="1" fill={`url(#${id}-flare)`} /><path d="M0-1Q.04-.05 1 0Q.04.05 0 1Q-.04.05-1 0Q-.04-.05 0-1Z" fill="#fff7c5" /></g>
        })}
      </>
    }
    case 203: {
      if (front) return null
      const s = track(f, 0, 0, 3, .63, 6, 1, 8, 1.066, 11, 1)
      return <>
        <defs><linearGradient id={`${id}-tag`} x2=".85" y2=".75"><stop stopColor="#bdff09" /><stop offset=".49" stopColor="#56ff3b" /><stop offset="1" stopColor="#14ffd0" /></linearGradient></defs>
        <path d="M99 161 155 69 289 90 306 168 275 248 323 285 145 244Z" fill={`url(#${id}-tag)`} transform={`translate(204 158) scale(${s}) translate(-204 -158)`} />
        <g stroke="#e65b22" strokeWidth="5" fill="none" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={1 - clamp((f - 1) / 7)}>
          <path pathLength="1" d="M225 483Q413 526 603 421" /><path pathLength="1" d="M749 295C840 109 619 225 735 257C792 272 837 220 884 271" />
        </g>
      </>
    }
    case 204:
      return front ? null : <rect x="477" y="365" width="390" height="122" rx="58" fill="#fb983e" stroke="#ffc36d" strokeWidth="3" />
    case 205:
      return front ? glints([[197, 198, 15], [439, 338, 11], [753, 231, 21], [762, 341, 25]], '#ffefd4') : null
    case 206:
      return front ? <g fill="none" stroke="#fff0b3" strokeWidth="3">
        <path d="M811 254 902 178M823 259 923 220" /><circle cx="902" cy="178" r="3" /><circle cx="923" cy="220" r="3" />
        <path d="M198 345H69V292M55 292l14-14 14 14-14 14Z" stroke="#999a75" /><path d="M62 292l7-7 7 7-7 7Z" fill="#749487" />
      </g> : <>
        <defs><linearGradient id={`${id}-forest`}><stop stopColor="#4a5143" /><stop offset="1" stopColor="#20332b" stopOpacity="0" /></linearGradient></defs>
        <path d="M93 221H790V323H93Z" fill={`url(#${id}-forest)`} />
      </>
    case 207:
      return front ? <>
        {[97, 154].map(x => <path key={x} transform={`translate(${x} 195)`} d="M16 60C-11 57-1 2 19 2Q35 1 37 26Q23 19 17 39Q12 50 20 59Z" fill="#fff" />)}
        {[[817, 190, 40], [861, 222, 25]].map(([x, y, r], i) => <path key={x} fill="#ffd96c"
          transform={`translate(${x} ${y}) scale(${r * (.82 + (i ? -.25 : .25) * Math.cos(f * Math.PI * 2 / 15))})`}
          d="M0-1Q.09-.24 .85 0Q.09.24 0 1Q-.09.24-.85 0Q-.09-.24 0-1Z" />)}
      </> : <path d="M132 247H813V338H132Z" fill="#f9b649" />
    case 208:
      return front ? <>{[[176, 392, -22], [832, 24, 22]].map(([x, y, angle]) => <g key={x} transform={`translate(${x} ${y}) rotate(${angle})`}>
        <ellipse rx="88" ry="91" fill="#967225" /><ellipse cy="-10" rx="81" ry="80" fill="#ebc35c" stroke="#fff4a5" strokeWidth="6" />
        <path d="M0-84Q3-17 74-10Q3-7 0 66Q-2-7-75-10Q-3-14 0-84Z" fill="#79501c" stroke="#fff7a4" strokeWidth="6" />
      </g>)}</> : <>
        <defs><linearGradient id={`${id}-ivory`} x2="1" y2=".4"><stop stopColor="#b7b499" /><stop offset=".17" stopColor="#ffffe1" /><stop offset="1" stopColor="#fffebd" /></linearGradient></defs>
        <path d="M96 92Q92 24 176 22H824Q868 23 870 75L880 330Q879 399 826 400L565 405Q391 585 361 454L358 409 139 413Z" fill={`url(#${id}-ivory)`} stroke="#989375" strokeWidth="8" />
      </>
    case 209:
      return front ? vegetables(time) : null
    case 210: {
      if (front) return null
      const gaze = 5 * Math.cos(f * Math.PI / 7.5)
      return <g transform={`rotate(${3 * Math.sin(f * Math.PI / 6)} 221 278)`}>
        <defs><linearGradient id={`${id}-mark`} x2=".15" y2="1"><stop stopColor="#2144e3" /><stop offset="1" stopColor="#637eff" /></linearGradient></defs>
        <path d="M50 383 168 117Q180 84 201 110L400 317Q423 352 382 369L94 429Q27 443 50 383Z" fill="#fffc6a" stroke="#fff794" strokeWidth="4" />
        <g transform="rotate(-10 210 265)" style={{ filter: 'drop-shadow(-4px 5px 4px #a67c4e88)' }} fill={`url(#${id}-mark)`} stroke="#94a2ff" strokeWidth="3">
          <rect x="174" y="165" width="67" height="168" rx="20" /><rect x="174" y="344" width="67" height="50" rx="17" />
        </g>
        {[[198, 180], [264, 172]].map(([x,y]) => <g key={x} transform={`translate(${x} ${y})`}><ellipse rx="34" ry="36" fill="white" /><circle cx={7 + gaze} cy="-4" r="21" fill="#222" /><circle cx={14 + gaze} cy="-11" r="4" fill="#444" /></g>)}
      </g>
    }
    case 211:
      return front ? <g transform={`translate(640 375) rotate(${24 + 2.3 * Math.sin(f * Math.PI * 2 / 21)}) scale(${track(f, 0, 0, 2, .31, 4, .57, 6, .79, 8, .96, 12, 1.1, 18, 1)})`} strokeLinejoin="round">
        <path d="M-36-73H36V2H84L0 82-83 2H-36Z" fill="#ffb548" stroke="#a94e20" strokeWidth="9" />
        <path d="M-29-62V12H-62L-2 68" fill="none" stroke="#ffdd86" strokeWidth="5" />
      </g> : null
    case 212: {
      const spread = track(f, 18, 0, 20, .22, 22, .63, 24, .91, 27, 1.08, 31, 1.01, 34, 1)
      return front || !spread ? null : <>{[-1, 1].map(dir => (
        <path key={dir} transform={`translate(${dir < 0 ? 207 : 753} 281) scale(${-dir * spread} ${spread})`}
          d="M12-45-135-37-75 10-120 89 13 37Z" fill="#fff" stroke="#244572" strokeWidth="8" strokeLinejoin="round" />
      ))}</>
    }
    case 213:
      return front ? <path d="M894 151C810 151 806 226 857 197S749 153 685 217M710 177L679 221 730 219M208 328Q472 310 749 333C660 387 835 372 899 374" fill="none" stroke="white" strokeWidth="5" strokeLinecap="round" /> : <>
        <path d="M37 182L211 138 245 309 80 353Z" fill="#e6e0db" opacity=".78" />
        <path d="M228 215L451 169 484 178 567 173 542 376 421 351 161 355Z" fill="#efe9de" />
        <path d="M49 286L74 234 203 192 330 194 425 181 640 204 756 210 908 214 933 267 904 354 78 349Z" fill="#c8ab86" opacity=".95" />
        <path d="M85 250L323 225 480 256 851 229M112 312L548 291 904 307" stroke="#ffe7ba" strokeWidth="19" opacity=".17" fill="none" />
      </>
    case 214:
      return front ? <path opacity={clamp(f / 9)} d="M129 412C160 352 424 268 473 303C501 325 416 356 496 353C586 350 731 316 778 299C744 328 553 367 493 361C397 354 525 303 438 306C319 308 160 386 129 412Z" fill="white" /> : null
    case 215: {
      const scale = f < 24 ? track(f, 10, 0, 12, .23, 16, .87, 18, 1.26, 22, 1.08, 24, .94) : [.94, 1, 1.08][Math.floor((f - 24) / 6) % 3]
      return front ? <>
        <path transform={`translate(83 316) scale(${scale}) translate(-83 -316)`} d="M120 356 43 332 51 298ZM127 338 82 267 103 260ZM118 375 79 396 78 369Z" fill="#ff5533" stroke="#ffdfaa" strokeWidth="3" />
        {[[866, 166], [905, 214]].map(([x, y], i) => <path key={x} transform={`translate(${x} ${y}) scale(${24 * clamp((f - 14 - i * 4) / 4) * (.8 + .27 * Math.cos((f - 18 - i * 9) * Math.PI / 9))})`}
          fill="#ffd9ae" stroke="#d65c34" strokeWidth=".11" d="M0-1Q.1-.17 .8 0Q.1.17 0 1Q-.1.17-.8 0Q-.1-.17 0-1Z" />)}
      </> : null
    }
    case 216:
      return front ? <>
        <defs><radialGradient id={`${id}-pearl`} cx="48%" cy="26%" r="75%"><stop stopColor="#fff" /><stop offset=".68" stopColor="#f7f6ff" /><stop offset="1" stopColor="#cdbbff" /></radialGradient></defs>
        {[-1, 1].map(dir => <g key={dir}>{[[408, 1, 0], [420, .65, 9], [377, .45, 16]].map(([dx, size, delay]) => {
          const t = Math.max(0, f - 8 - delay + (dir > 0 ? 2 : 0)) % 44
          const s = size * track(t, 0, 0, 5, .7, 13, 1, 36, 1, 41, .8, 44, 0)
          return <path key={dx} transform={`translate(${480 + dir * (dx + 7 * Math.sin(t / 6))} ${342 - 3.12 * t}) rotate(${dir * 19}) scale(${s})`}
            d="M0 25C-51 1-17-36 0-15C20-37 48 0 0 25Z" fill={`url(#${id}-pearl)`} stroke="#dab4ee" strokeWidth="3" />
        })}</g>)}
      </> : null
    case 217: {
      const press = track(f % 21, 0, 0, 8, 0, 10, 1, 18, 1, 20, 0)
      const size = track(f, 0, 0, 2, .4, 4, .72, 6, 1, 8, 1.03, 10, 1)
      return front ? <>
        <path fill="#fff58c" opacity={clamp((f - 1) / 7)} transform={`translate(150 191) scale(${39 + press * 3})`}
          d="M0-1Q.12-.23 .93 0Q.12.23 0 1Q-.12.23-.93 0Q-.12-.23 0-1Z" />
        <path transform={`translate(${745 - press * 7} ${402 - press * 6}) scale(${size}) translate(-745 -402)`}
          d="M705 356 799 398 765 414 789 446 766 462 740 429 717 454Z" fill="#ffe568" stroke="#fff6a5" strokeWidth="4" />
      </> : <rect x="112" y="159" width="735" height="214" rx="51" fill="#ff693e" />
    }
    case 218:
      return front ? <g strokeLinejoin="round">
        <path d="M49 222 188 232 163 296 72 287Z" fill="#ea5627" stroke="#b23421" strokeWidth="6" />
        <path d="M24 201H52L71 299 172 306M81 233 90 279M112 239 115 282M151 241 143 286" fill="none" stroke="#e8bdab" strokeWidth="8" strokeLinecap="round" />
        {[90, 150].map(x => <circle key={x} cx={x} cy="312" r="10" fill="#957872" stroke="white" strokeWidth="3" />)}
        {glints([[97, 211, 15], [122, 185, 14], [157, 215, 14]])}
      </g> : null
    case 219: {
      if (front) return null
      const s = track(f, 0, 0, 2, .58, 5, .92, 8, 1.035, 12, 1)
      const burst = 'M-399-125Q-178-87-223-269Q-54-156 15-304Q74-237 128-241Q118-214 244-260Q204-152 282-146Q244-119 395-108Q289-56 318-16Q285 28 387 86Q243 73 266 132Q171 105 192 206Q38 151-8 294Q-83 166-220 231Q-194 104-243 120Q-245 67-389 83Q-272 36-319-31Q-272-41-399-125Z'
      return <g transform={`translate(480 273) scale(${s})`} strokeLinejoin="round">
        <path d="M-416-64-288-43-422-47ZM273-196 371-228 285-176ZM307-12 419-15 319 1ZM116 218 155 274 100 228ZM-155 244-125 189-111 194Z" fill="#332d2c" />
        <path d={burst} fill="#f92728" stroke="#ec302b" strokeWidth="17" />
        <path transform="scale(.92 .914)" d={burst} fill="#fff039" stroke="#47262c" strokeWidth="6" />
        <path d="M-309-96Q-260-65-260-23Q-264-58-309-96M-104-182Q-54-189-29-211M12 204Q42 133 155 160Q143 146 159 117M145 125Q136 141 141 151" fill="none" stroke="#332636" strokeWidth="3" />
      </g>
    }
    case 220: {
      const s = track(f, 0, 0, 2, .39, 5, .78, 8, 1.02, 11, 1)
      return front ? <g opacity={clamp((f - 4) / 3)}>{glints([[594, 145, 22]], '#fffcad')}</g> : <g transform={`translate(478 275) scale(${s}) rotate(-9)`}>
        <defs><linearGradient id={`${id}-coral`} x2="1" y2=".4"><stop stopColor="#ff8a7b" /><stop offset=".39" stopColor="#ffb4a9" /><stop offset="1" stopColor="#f66e67" /></linearGradient></defs>
        <ellipse rx="350" ry="136" fill={`url(#${id}-coral)`} stroke="#ff9180" strokeWidth="4" />
        <path d="M-334 27C-294 138 136 189 319 52" fill="none" stroke="#ffd1bd" strokeWidth="3" />
      </g>
    }
    case 221: {
      if (!front) return null
      const t = f * Math.PI / 15
      return <g transform={`translate(480 273) scale(1 ${track(f, 0, .05, 4, .4, 9, .93, 11, 1.02, 14, 1)}) translate(-480 -273)`} fill="none">
        <path d="M42 294V343M152 386H252M579 161H625M855 161H871M917 239V289" stroke="#fff5ff" strokeWidth="4" />
        <g style={{ filter: 'drop-shadow(0 0 9px #ff00ab) drop-shadow(0 0 23px #fd00ad)' }} stroke="#ff009c" strokeWidth="4">
          <path d="M388 156H502" transform={`translate(${13 * Math.sin(t)} 0)`} /><path d="M608 392H829" transform={`translate(${-22 * Math.sin(t)} 0)`} />
        </g>
      </g>
    }
    case 222: {
      const shift = track(f, 0, 454, 5, 318, 8, 222, 12, 33, 15, 0)
      return front ? <g>
        <path d={`M766 ${-310 + shift}V540`} stroke="#eee" strokeWidth="4" strokeDasharray="13 10" fill="none" />
        <g fill="#ff32fd" style={{ filter: 'drop-shadow(0 0 5px #ff00e5) drop-shadow(0 0 10px #ed12fb)' }}>
          <path d="M764 75L776 87V145L764 157Z" transform={`translate(0 ${shift})`} /><path d="M382 262H527L512 279H403Z" />
        </g>
      </g> : <g transform={`translate(${track(f, 0, -110, 5, -49, 9, 0)} 0)`}>
        <defs><linearGradient id={`${id}-glass`} x2="0" y2="1"><stop stopColor="#343337" /><stop offset=".135" stopColor="#303035" /><stop offset=".14" stopColor="#1c1c1e" /><stop offset=".35" stopColor="#1a1a1b" /><stop offset=".36" stopColor="#343337" /><stop offset=".49" stopColor="#323234" /><stop offset=".5" stopColor="#171719" /><stop offset=".77" stopColor="#202020" /><stop offset=".78" stopColor="#323234" /><stop offset=".84" stopColor="#303030" /><stop offset=".85" stopColor="#141414" /></linearGradient></defs>
        <path d="M183-9V260H709L752 218V-9" fill={`url(#${id}-glass)`} stroke="white" strokeWidth="9" />
        <path d="M179 157 200 173V233L217 248H296L313 258H179ZM739 0V43L754 56V0Z" fill="white" />
      </g>
    }
    case 223:
      // Each moving tile carries its own polygon, including the yellow masthead.
      return null
    case 224:
      return front ? <path d="M101 432L157 468 101 504Z" fill="#4ed2a0" opacity=".55" /> : <>{preset.layout.map((slot, i) => <rect key={i} x="204" y={(slot.y ?? .5) * 540 - 58} width={(slot.width ?? .57) * 960} height="116" fill="#42ca99" />)}</>
    case 225:
      return front ? <path transform={`rotate(${Math.floor(f / 7.5) % 2 ? -3 : 0} 691 163)`} d="M644 119 622 18 656 31ZM701 150 777-24 810 44ZM701 210 800 155 830 174Z" fill="#f4d524" /> : null
    case 226: {
      const s = track(f, 0, 0, 2, .26, 5, .64, 9, 1.035, 12, 1)
      const bend = 5 * Math.sin(f * Math.PI / 5)
      return front ? <g transform={`translate(135 318) scale(${s} ${s * (1 + bend / 125)})`} strokeLinejoin="round">
        <path d={`M-48 41Q-66 19-49-6L-43-22-34-9Q-6-55 ${-24 + bend}-74Q18-64 28-23L29-36Q57-4 46 18L56 13Q48 60 0 62Q-44 58-57 27Z`} fill="#ff7617" stroke="#b9360a" strokeWidth="5" />
        <path d="M-32 35Q-51 9-24-12L-22 5Q3-22-3-51Q25-27 24 3L33-4Q44 21 29 48Q-2 71-32 35Z" fill="#ffb111" stroke="#f0470f" strokeWidth="4" />
        <path d="M-18 52Q-33 31-10 9L0-18Q16-1 12 26L19 20Q35 66-18 52Z" fill="#ffea1d" stroke="#d4500c" strokeWidth="3" />
      </g> : null
    }
    case 227: {
      if (!front || f < 8) return null
      const size = track(f, 8, 0, 10, .91, 11, 1.2, 14, .94, 16, 1)
      return <g strokeLinecap="round" strokeLinejoin="round">
        <g transform={`translate(259 148) scale(${size}) rotate(-14)`}>
          {[-40, 40].map(x => <g key={x} transform={`translate(${x} 0)`}>
            <path d="M-23-37V-55M0-40V-58M23-37V-55" stroke="white" strokeWidth="14" /><path d="M-23-37V-55M0-40V-58M23-37V-55" stroke="#111" strokeWidth="7" />
            <circle r="51" stroke="white" fill="#090909" strokeWidth="4" /><circle r="41" fill="white" />
            <circle cx={10 + 7 * Math.cos(f * Math.PI / 10)} cy="3" r="21" fill="#060606" />
          </g>)}
        </g>
        <g transform={`translate(758 140) scale(${size}) rotate(${8 * Math.sin(f * Math.PI / 7.5)})`} fill="#ffd01b" stroke="#ffd01b" strokeWidth="8">
          <path d="M-37-31-6-16 28-40 25-6 43 0 17 12 15 45-8 13-53 20-22-4Z" />
          <path d="M-8-47-15-74M54-24 78-33M43 38 56 51M-29 43-41 61M-56-13-76-14" fill="none" strokeWidth="10" />
        </g>
        <path transform={`translate(244 441) scale(${size})`} d="M-61-36Q-9-46-51 9Q12-36 19 30Q34 6 64 19" stroke="#ffce0b" strokeWidth="10" fill="none" />
      </g>
    }
    case 228:
      return front ? null : <path d="M588-22Q657 32 720-12Q761 29 850-4Q836 51 908 72Q892 123 932 187Q871 154 877 89Q803 68 811 26Q753 38 721 10Q666 51 588-22ZM14 346Q84 378 71 435Q126 447 130 539H98Q90 473 43 454Q67 392 14 346Z" fill="#ffec22" />
    case 229:
      return front ? <>{preset.layout.map((slot, i) => <g key={i} transform={`translate(${(slot.x ?? .5) * 960} ${[166, 143, 150][i]}) rotate(${[-31, -9, 25][i] + 4 * Math.sin(f * Math.PI / 7.5)}) scale(${track(f, 0, 0, 3, 1, 5, 1.12, 8, 1)})`}>
        <path d="M-32 0-48-28-36-32-24-1ZM-10-6-18-48H7L0-6ZM15-3 26-33 41-23 22 0Z" fill="none" stroke="#fff9c7" strokeWidth="3" />
      </g>)}</> : null
    case 230:
      return front ? <path d="M707 161 709 48 771 54 747 166ZM767 178 853 75 899 131 795 208ZM810 229 911 197 920 255 817 265Z" fill="#ff8713" stroke="white" strokeWidth="8" /> : null
    case 231: {
      if (!front) return null
      const size = track(f, 0, 0, 2, .4, 4, 1.08, 7, 1)
      return <>
        {[[80, 212, 52], [52, 283, 19], [895, 320, 39]].map(([x, y, r], i) => <path key={x} transform={`translate(${x} ${y}) scale(${r * size * (1 + .07 * Math.cos(f * Math.PI / 8 + i))})`} fill="#f8fb7d" d="M0-1Q.2-.28 .88 0Q.2.28 0 1Q-.2.28-.88 0Q-.2-.28 0-1Z" />)}
        <g stroke="#fff" strokeWidth="5" fill="none" transform={`translate(894 222) scale(${size}) translate(-894 -222)`}><circle cx="852" cy="161" r="5" /><circle cx="898" cy="181" r="2" /><circle cx="911" cy="240" r="10" /></g>
      </>
    }
    case 301:
      return front ? null : <>
        <path d="M110 382C219 187 377 120 502 240S798 407 885 301" fill="none" stroke="#90b449" strokeWidth="2.4" />
        <path d="M817 344Q803 315 855 302Q836 326 845 357Z" fill="#75a43a" opacity=".35" />
      </>
    case 302:
    case 307:
      if (n === 307 && front) return <g transform={`translate(-1 ${f < 19 ? 0 : 3 * (1 - Math.cos((f - 19) * Math.PI / 12))})`}>{recommendation(id, f)}</g>
      return front ? recommendation(id, f) : null
    case 303:
    case 304:
    case 311:
      return front ? eyes(n, id, f) : null
    case 305: {
      const zoom = track(f, 0, 0, 1, .33, 2, .81, 3, 1.19, 5, 1.07, 8, .98, 13, 1)
      if (front) return null
      return <g fill="#ffea0b">
        {[[193, 162, 1], [745, 457, -1]].map(([x, y, dir]) => <path key={x} transform={`translate(${x} ${y}) scale(${dir * zoom})`}
          d="M-152-72Q-19-16-77-152Q9-60 27-184Q32-47 118-102Q100-29 186-31Q112 25 170 74Q70 35 61 156Q7 77-88 147Q-52 74-141 57Q-66 15-152-72Z" />)}
      </g>
    }
    case 308: {
      if (!front) return null
      const pulse = .55 - .45 * Math.cos((f - 1) * Math.PI / 9)
      return <g strokeLinejoin="miter">
        <path d="M97 278V160H394L410 188H867V277M869 311V400H155L97 356V309M538 380H845" fill="none" stroke="#ff4341" strokeWidth="8" opacity={.8 + .2 * pulse} />
        <path d="M413 125H550L569 160H432ZM569 125H839L855 160H585Z" fill="#ef312d" opacity={pulse} />
        {f > 5 && <g opacity={.45 + pulse * .4} transform={`translate(${4 * Math.sign(Math.sin(f * 1.4))} 0)`}>
          <path d="M491 285H617M501 300H609M487 308H614M499 322H606" stroke="#ac1917" strokeWidth="3" /><path d="M483 286H509M601 302H620M480 313H513" stroke="#fff" strokeWidth="4" />
        </g>}
      </g>
    }
    case 310:
      return hashtag(front, f)
    case 312:
      return front ? <path transform={`translate(141 270) scale(${1 - .5 * (1 - clamp(f / 10)) ** 2})`}
        opacity={f < 1 ? 1 : track(f, 1, .18, 4, .63, 7, .9, 10, 1)} d="M-37-49 37 0-37 49Z" fill="#ffe9cd" /> : null
    case 313:
      return front ? impactRays(id, f) : null
    case 314:
      return <>{daisyCard(front)}{front && glints([[206, 181, 22], [177, 205, 9], [574, 189, 21], [609, 164, 8], [761, 293, 24], [231, 326, 10]], '#ffef7d')}</>
    case 316:
      return actionCard(front, f)
    case 317:
      return front ? null : <path transform={`translate(101 427) scale(${track(f, 0, 0, 1, .71, 2, 1.06, 4, 1)})`} d="M0 0 797-41 4 47Z" fill="#ef6400" />
    case 318: {
      // Paws stay in canvas space; the four little diamonds follow the lettering.
      const angle = 16 * Math.asin(Math.sin((f - 18) * Math.PI * 2 / 21)) * 2 / Math.PI * clamp((f - 16) / 5)
      const size = track(f, 0, 0, 2, .15, 4, .64, 6, .98, 8, 1.1, 11, 1)
      return front ? <g fill="#ffed68">
        {[[221, 463, -15], [738, 119, 22]].map(([x, y, a]) => <g key={x} transform={`translate(${x} ${y}) rotate(${a + 8 * Math.sin(f * Math.PI / 7.5)}) scale(${size})`}>
          {[-3, -1, 1, 3].map(i => <ellipse key={i} cx={i * 6.7} cy={Math.abs(i) * 4 - 23} rx="5" ry="9" transform={`rotate(${i * 12} ${i * 6.7} -14)`} />)}
          <path d="M-17 6C-5-14 7-14 19 8Q27 23 12 21Q0 15-10 21Q-26 24-17 6Z" />
        </g>)}
        <g transform={`rotate(${angle} 475 275)`}>{glints([[143, 131, 19], [549, 134, 19], [431, 436, 11], [837, 431, 10]], '#fffa8a')}</g>
      </g> : null
    }
    case 319:
      return front ? <g style={{ filter: 'drop-shadow(0 0 5px #fff5ef) drop-shadow(0 0 8px #ff9cba)' }}>
        {[[178, 190, 3, 25], [247, 154, 6, 38], [245, 368, 4, 34], [264, 285, 2, 29], [659, 408, 8, 44], [674, 314, 3, 19], [726, 347, 4, 32], [619, 366, 2, 27]].map(([x, y, r, start]) => {
          const t = (f + 60 - start) % 60
          const light = track(t, 0, 0, 5, 1, 12, .84, 21, 0)
          return <circle key={x} cx={x} cy={y - .18 * t} r={r * light} fill="#fff9ea" opacity={light} />
        })}
      </g> : null
    case 320:
      return front ? null : cityBurst(f)
    default:
      // Plain lettering and recipes which already provide their entire plate.
      return null
  }
}
