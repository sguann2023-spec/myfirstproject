import type { ReactNode } from 'react'
import { clamp, pastryFlip, slotPose, track } from './animation'
import { bakeryCycle, bakeryPose, bakeryTime } from './late-motion'
import { Spark } from './particles'
import type { TitleDesign } from './types'

// Tracks use the 30 fps source clock, including the repeated frames in the drawings.
const wave = (f: number, period: number) => Math.sin(f * 2 * Math.PI / period)
const around = (x: number, y: number, scale: number, angle = 0) =>
  `translate(${x} ${y}) rotate(${angle}) scale(${scale}) translate(${-x} ${-y})`

function bakeryRain(preset: TitleDesign, f: number, front: boolean, id: string, original: () => ReactNode) {
  if (f < 2) return null
  const local = bakeryTime(f)
  const p = bakeryPose(local)
  const place = (x: number, y: number, scale: number, angle: number) => `translate(${x} ${y}) rotate(${angle}) scale(${scale})`
  const bread = <>
    <use href={`#${id}-loaf`} transform="translate(-102 -145) rotate(8) scale(1.22)" />
    <use href={`#${id}-bun`} transform="translate(102 -145) rotate(9) scale(1.16)" />
  </>
  if (front) return <>
    <defs>{original()}</defs>
    <g transform={place(p.x, p.y, p.scale, p.angle)} opacity={p.alpha}>{bread}</g>
  </>
  const slot = preset.layout[0]
  const lines = slot.text.split('\n')
  const em = Math.min(194 / lines.length, 390 / Math.max(1, ...lines.map(line => Array.from(line).length)))
  const copy = (key: string, x: number, y: number, scale: number, angle: number, alpha = 1) =>
    <use key={key} href={`#${id}-tile`} transform={place(x, y, scale, angle)} opacity={alpha} />
  return <>
    <defs>
      {original()}
      <linearGradient id={`${id}-cream`} x2="0" y2="1">
        <stop stopColor="#fff" /><stop offset=".8" stopColor="#fffc96" />
      </linearGradient>
      <text id={`${id}-label`} textAnchor="middle" fontFamily={`VectCutTemplate-${slot.font}, VectCutProjectCJK, sans-serif`} fontSize={em} fontWeight={slot.weight} letterSpacing={em * .026} strokeLinejoin="round">
        {lines.map((line, i) => <tspan key={i} x="0" y={(i + .87 - lines.length / 2) * em}>{line}</tspan>)}
      </text>
      <g id={`${id}-tile`}>
        {bread}
        {['#fffeca', '#dd4325', '#ff6900', '#8f3400', `url(#${id}-cream)`].map((color, i) =>
          <use key={color} href={`#${id}-label`} fill={color} stroke={color} strokeWidth={em * [.306, .28, .261, .194, slot.ink ?? 0][i]} y={i < 2 ? em * .043 : 0} />)}
      </g>
    </defs>
    {[-bakeryCycle, bakeryCycle].map(offset => {
      if (f < local + offset) return null
      const other = bakeryPose(local + offset)
      return other.alpha > 0 && copy(`mid${offset}`, other.x, other.y, other.scale, other.angle, other.alpha)
    })}
    {[0, 1, 2, 3].map(i => {
      const t = f - i * bakeryCycle
      if (t < 2 || t > 51) return null
      const jitter = wave(t * 1.5, 7)
      const left = track(t, 2, 438, 8, 301, 14, 157, 20, 22, 26, -106)
      const right = track(t, 6, 461, 12, 581, 18, 680, 24, 787, 32, 929, 42, 1041, 50, 1120)
      const small = track(t, 13, 423, 20, 331, 28, 194, 34, 86, 40, 1, 49, -103)
      const fade = clamp((47 - t) / 8)
      return <g key={i}>
        {t < 28 && copy('left', left + jitter * 10, 605 - t * 7.2, .304 + t * .018, -23 + jitter * 8)}
        {t > 5 && copy('right', right + jitter * 18, 662 - t * 10.5, .206 + t * .023, 19 + jitter * 7, fade)}
        {t > 12 && copy('small', small + jitter * 12, 735 - t * 11.2, .143 + .017 * t, -9 + jitter * 10, fade)}
        {t > 20 && copy('side', 535 + (t - 20) * 28, 616 - (t - 20) * 6.5, .4 + .014 * (t - 20), 26 + jitter * 5)}
      </g>
    })}
  </>
}

function pastries(n: number, f: number, id: string, original: () => ReactNode) {
  if (f < 1) return null
  // Keep the original bakery's SVG symbols and paint servers, not its stationary layout.
  const defs = <defs>{original()}</defs>
  const names = ['loaf', 'bun', 'roll', 'pretzel']
  const pores = `url(#${id}-pores)`
  if (n === 90) {
    const star = 'M-9-35Q0-55 10-35L18-21 35-18Q55-14 39 2L27 14 29 33Q30 48 13 39L0 32-16 40Q-32 48-29 29L-26 13-41 0Q-54-16-34-18L-17-21Z'
    const scale = track(f, 0, 0, 2, .25, 6, .64, 10, .88, 14, 1)
    const phase = (f - .5) % 15 < 7.5 ? 1 : -1
    return <>{defs}
      <defs><radialGradient id={`${id}-toast`} r="55%">
        <stop stopColor="#fffee6" /><stop offset=".53" stopColor="#ffedaa" /><stop offset=".82" stopColor="#ef9327" /><stop offset="1" stopColor="#a83506" />
      </radialGradient></defs>
      {[57, 903].map((x, i) => <g key={x} transform={`translate(${x} 270) rotate(${wave(f, 15) * (i ? -19 : 19)}) scale(${scale})`}>
        <path d={star} fill={`url(#${id}-toast)`} stroke="#b4400c" strokeWidth="3" /><path d={star} fill={pores} />
      </g>)}
      {[[236, 156, 14, 1], [411, 154, 8, 1.04], [565, 156, 12, 1], [752, 158, 11, .86]].map(([x, y, land, size], i) => {
        const t = f - land
        if (t < -6) return null
        const dx = track(t, -6, -45, -4, 99, -3, 97, -2, 43, -1, 12, 0, 0)
        const dy = track(t, -6, 289, -5, 367, -4, 261, -3, 102, -2, 29, -1, 6, 0, 0)
        const tilt = (i % 2 ? -1 : 1) * phase
        return <use key={i} href={`#${id}-${names[i]}`} transform={`translate(${x + dx + tilt * 5} ${y + dy}) rotate(${tilt * 4 + track(t, -6, 145, -4, 91, -2, 20, 0, 0)}) scale(${size})`} />
      })}
    </>
  }

  const flip = pastryFlip(f)
  const slide = track(f, 2, 58, 3, 42, 5, 29, 8, 14, 11, 4, 14, 0)
  const arrow = track(f, 1, .89, 2, 1.35, 3, 1.17, 4, .88, 6, 1.025, 7, 1.035, 9, .985, 11, 1)
  const baked = (d: string, width: number) => <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    {['#a73b0e', '#e5822a', '#ffcf79', '#ffefb7', pores].map((stroke, i) =>
      <path key={stroke} d={d} stroke={stroke} strokeWidth={width * [1, .86, .68, .48, .93][i]} />)}
  </g>
  return <>{defs}
    {[[262, 35, 1.18], [470, 33, 1.29], [678, 35, 1.23]].map(([x, y, size], i) => {
      const delay = [0, 3.75, 7.5][i]
      const beat = (f - 15 - delay) % 15
      const jump = track(beat, 0, 0, 1, 34, 2, 60, 3, 29, 4, 0)
      return <use key={i} href={`#${id}-${names[i]}`} transform={`translate(${x} ${y - jump}) scale(${flip * size} ${size + jump / 420})`} />
    })}
    {f >= 2 && <g opacity={clamp(f - 1.65)}>
      {baked(`M${78 + slide} 141l-34 37 34 37M${882 - slide} 141l34 37-34 37`, 52)}
    </g>}
    <g transform={around(770, 421, arrow, wave(f - 5, 15) * 1.5)}>
      {baked('M684 327C698 414 802 455 800 403C798 362 735 373 754 431Q779 500 864 516M845 470L864 516 811 547', 28)}
    </g>
  </>
}

function flourish(f: number, front: boolean, id: string) {
  if (!front) {
    const left = Math.cos(f * Math.PI / 11.25) * 7.6
    const right = -wave(f + 2, 45) * 7.6
    return <path d={`M676 ${308 + right} Q656 ${227 + right} 564 ${270 + right} C451 ${324 + left} 328 ${260 + left} 316 ${296 + left} C309 ${326 + left} 365 ${307 + left} 387 ${291 + left}`}
      fill="none" stroke="#d3838b" strokeWidth="5" strokeLinecap="round" />
  }
  // Each pin light twinkles in place, independently of the moving ribbon.
  const lights = [[300, 265, 16], [323, 345, 19], [660, 206, 17]]
  const dips = [[6, 18, 29, 35, 45, 52, 61, 75, 85], [2, 24, 32, 36, 40, 55, 62, 83, 87], [4, 15, 40, 43, 57, 72, 75, 81]]
  return <>
    <defs><radialGradient id={`${id}-pin`}><stop stopColor="#fff" /><stop offset="1" stopColor="#fff0f5" stopOpacity="0" /></radialGradient></defs>
    {lights.map(([x, y, r], i) => {
      const shine = clamp(Math.min(...dips[i].map(at => Math.abs((Math.floor(f) % 90) - at - .5))) / 3)
      return <g key={i} transform={`translate(${x} ${y}) scale(${r * (.48 + .52 * shine)})`} opacity={shine}>
        <circle r="1.45" fill={`url(#${id}-pin)`} opacity=".45" />
        <path d="M0-1.3Q.06-.06 1.2 0Q.06.06 0 1.3Q-.06.06-1.2 0Q-.06-.06 0-1.3" fill="white" />
      </g>
    })}
  </>
}

function comicBurst(f: number, id: string) {
  const t = f < 15 ? 2 * Math.floor(f / 2) : 2 * Math.floor((f - 1) / 2) + 1
  const scale = track(t, 0, .19, 2, .73, 4, 1, 6, 1.08, 8, 1.1, 10, 1.065, 12, 1, 15, .94, 19, .994, 23, 1.035, 29, .981, 31, .979, 37, 1.01, 45, .994, 51, 1)
  const burst = 'M235 342C275 330 310 281 245 272C306 270 304 215 258 197C298 209 372 198 340 146C376 166 446 166 448 101C456 166 534 139 557 106C525 192 625 160 654 132C582 185 645 231 726 194C662 204 613 266 704 282C618 266 617 329 668 354C628 320 550 342 586 411C558 376 480 368 480 436C465 376 389 397 371 440C380 373 324 369 294 406C342 367 305 314 235 342Z'
  return <g transform={`${around(462, 300, scale)} translate(${wave(t, 16) * 2} ${wave(t - 1, 22) * 2})`}>
    <defs><pattern id={`${id}-screen`} width="9" height="9" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.35" fill="#bf341c" /><circle cx="6.5" cy="6.5" r="1.35" fill="#bf341c" />
    </pattern></defs>
    <path d={burst} fill="#fb5b30" stroke="#fff8d9" strokeWidth="10" strokeLinejoin="round" />
    <path d={burst} fill={`url(#${id}-screen)`} opacity=".27" />
  </g>
}

function wow(f: number, front: boolean) {
  if (front) {
    if (f < 8) return null
    const pop = track(f, 8, .2, 10, .55, 12, 1, 14, 1.13, 16, 1.15, 18, 1.08, 22, .94, 24, .93, 28, 1, 32, 1.025, 38, .986, 44, 1)
    return <g transform={around(482, 251, pop)} fill="#e94d50">
      <path d="M319 164Q314 156 341 144Q347 141 354 153L371 201L358 212ZM373 131Q369 122 399 115Q407 113 409 125L418 177L402 185Z" />
      <ellipse cx="368" cy="218" rx="9" ry="7" transform="rotate(-37 368 218)" />
      <ellipse cx="412" cy="193" rx="9" ry="7" transform="rotate(-17 412 193)" />
    </g>
  }
  if (f < 2) return null
  const t = f < 15 ? 2 * Math.floor(f / 2) : 2 * Math.floor((f - 1) / 2) + 1
  const pop = track(t, 2, .5, 4, 1, 6, 1.37, 8, 1.31, 10, 1.05, 12, .86, 14, .85, 15, .95, 17, 1.05, 19, 1.07, 21, 1.03, 25, .97, 31, 1.012, 39, .995, 45, 1)
  return <g fill="#ffdf3a" transform={around(480, 270, pop)}>
    <path d="M342 280C296 249 315 184 375 186C383 125 452 105 497 152C547 99 607 139 613 196C666 207 679 268 642 299C658 352 612 378 564 354C550 428 448 438 418 370C347 395 306 337 342 280Z" />
    <path d="M300 238Q303 266 325 289M362 384Q377 391 397 388M595 130Q615 143 620 166" fill="none" stroke="#ffdf3a" strokeWidth="6" strokeLinecap="round" />
  </g>
}

function wings(f: number, front: boolean, id: string) {
  if (front) {
    // The first twinkles precede the wings. The travelling dust is gone by the hold.
    const sweep = track(f, 0, 138, 4, 242, 8, 489, 14, 800, 17, 847)
    return <>
      <defs><radialGradient id={`${id}-magic`}><stop stopColor="white" /><stop offset=".36" stopColor="#fff6fe" stopOpacity=".93" /><stop offset=".68" stopColor="#e49bff" stopOpacity=".52" /><stop offset="1" stopColor="#a347ff" stopOpacity="0" /></radialGradient></defs>
      {f < 19 && <ellipse cx={sweep} cy="304" rx="142" ry="156" fill={`url(#${id}-magic)`} opacity={clamp(f / 3) * clamp((19 - f) / 5)} />}
      {[[275, 201], [204, 313], [618, 397], [634, 325], [313, 161]].map(([x, y], i) =>
        <Spark key={i} x={x} y={y} r={12 * (.55 + .45 * wave(f - i * 7, 28))} color="#f9f4ff" />)}
      {f < 21 && <g opacity={clamp((21 - f) / 6)}>
        {Array.from({ length: 76 }, (_, i) => {
          const age = (i * 7.31 + f) % 12
          const x = sweep - age * 17 + 89 * Math.sin(i * 31)
          const y = 282 + (103 + 1.8 * age) * Math.cos(i * 14.9) - 3 * age
          return <Spark key={i} x={x} y={y} r={(2 + i % 5) * Math.sin(age * Math.PI / 12)} color="#fff1ff" thin />
        })}
      </g>}
    </>
  }
  if (f < 1) return null
  const lift = track(f, 1, 24, 6, 10, 15, 0) + 2 * wave(f + 3, 23)
  const feathers = [
    'M-6-1C66-51 103-152 54-214Q76-207 98-183L92-198C121-179 128-144 117-113L128-123Q112-65 63-29Z',
    'M-6-1C74-39 159-95 154-158L166-141L165-152Q187-132 182-101L190-113C195-63 147-22 73-9Z',
    'M-4 0Q114-21 175-75L168-53L178-62Q158-3 65 0L79 4Q39 13-4 0Z'
  ]
  return <>
    <defs><linearGradient id={`${id}-plume`} x2=".28" y2="1"><stop stopColor="#faf7ff" /><stop offset=".56" stopColor="#ddd6fc" /><stop offset="1" stopColor="#9689c8" /></linearGradient></defs>
    {[-1, 1].map(dir => <g key={dir} transform={`translate(${482 + dir * 269} ${375 + lift - dir * 6}) scale(${dir} 1) rotate(${lift * .24 - dir * 2})`} fill={`url(#${id}-plume)`} stroke="#b0a4e8" strokeWidth="2" style={{ filter: 'drop-shadow(0 0 4px #7459df)' }}>
      {feathers.map((d, i) => <g key={i} transform={`rotate(${(1 + .35 * i) * wave(f + i * 3, 36) * 2.2})`}>
        <path d={d} />
        {[.95, .88, .79].map(s => <path key={s} d={d} transform={`scale(${s})`} fill="none" stroke="#fffaff" strokeWidth="1.6" opacity=".4" />)}
      </g>)}
    </g>)}
  </>
}

function dishBubble(f: number, front: boolean) {
  if (front) {
    const pop = track(f, 0, 0, 3, .77, 6, 1.1, 10, .94, 15, 1)
    return <>{[[270, 175, 28], [240, 270, 41], [685, 163, 54], [735, 213, 31]].map(([x, y, size], i) => {
      const r = size * pop * (.88 + .12 * wave(f - i * 5, 31))
      return <g key={i} transform={`translate(${x} ${y}) scale(.71 1)`}>
        <Spark x={0} y={0} r={r * 1.16} color="#fca938" /><Spark x={0} y={0} r={r * .9} color="#fff7af" />
      </g>
    })}</>
  }
  const scale = track(f, 0, .57, 4, .89, 6, 1.09, 10, 1, 14, .98, 18, 1)
  const d = 'M332 144H627Q693 144 693 206V266Q693 326 629 326H420L344 404L363 326H330Q269 326 269 267V207Q269 144 332 144Z'
  return <g transform={around(480, 234, scale)} opacity={track(f, 0, 0, 4, .16, 8, .51, 14, 1)} strokeLinejoin="round">
    <path d={d} fill="#d53917" stroke="#b23110" strokeWidth="14" transform="translate(0 6)" />
    <path d={d} fill="#fff4b7" stroke="#fffce0" strokeWidth="6" />
    <path d={d} fill="none" stroke="#f8a729" strokeWidth="3" strokeDasharray="6 6" />
  </g>
}

function bestseller(f: number, front: boolean, id: string) {
  if (!front) {
    if (f > 14) return null
    const strength = track(f, 0, .92, 4, .12, 8, .94, 14, 0)
    return <g opacity={strength}>
      <defs><radialGradient id={`${id}-flare`}><stop stopColor="#fffbe6" /><stop offset=".22" stopColor="#ffc27b" stopOpacity=".77" /><stop offset="1" stopColor="#ec8131" stopOpacity="0" /></radialGradient></defs>
      <ellipse cx="480" cy="270" rx={track(f, 0, 346, 6, 567, 8, 644, 14, 416)} ry="136" fill={`url(#${id}-flare)`} />
      <ellipse cx="480" cy="270" rx={track(f, 0, 97, 6, 362, 8, 499)} ry="17" fill={`url(#${id}-flare)`} />
    </g>
  }
  const size = track(f, 0, 0, 4, .74, 8, 1.12, 13, 1)
  return <>
    {[[78, 201, 24], [84, 286, 17], [890, 208, 21], [869, 289, 17]].map(([x, y, r], i) =>
      <path key={i} transform={`translate(${x} ${y}) rotate(${wave(f + i * 3, 24) * 13}) scale(${r * size})`} fill="#ffe287" stroke="#ffb743" strokeWidth=".05" d="M0-1 .31-.33 .98-.26 .5.2 .62.95 0 .57-.62.95-.5.2-.98-.26-.31-.33Z" />)}
    {[[129, 380, -38], [386, 375, 21], [574, 393, -15], [828, 369, -48]].map(([x, y, angle], i) =>
      <path key={i} d="M-14-4Q-7-10 13-5L15 6Q1 1-12 6Z" fill={i % 2 ? '#ffad49' : '#ffe284'} transform={`translate(${x} ${y + 4 * wave(f + i, 24)}) rotate(${angle + 17 * wave(f, 24)}) scale(${size})`} />)}
  </>
}

function sprint(f: number, front: boolean, id: string) {
  if (f <= 2) return null
  if (front) {
    if (f >= 10) return null
    const x = track(f, 2, 145, 4, 480, 6, 534, 9, 870)
    return <>
      <defs><radialGradient id={`${id}-rush`}><stop stopColor="#ffffeb" /><stop offset=".42" stopColor="#ffe89d" stopOpacity=".42" /><stop offset="1" stopColor="#ffab33" stopOpacity="0" /></radialGradient></defs>
      <g opacity={track(f, 2, 0, 4, .8, 6, .43, 10, 0)} transform={`translate(${x} ${270 - (x - 480) * .052}) rotate(-3)`}>
        <ellipse rx="216" ry="64" fill={`url(#${id}-rush)`} />
        <ellipse rx="317" ry="8" fill={`url(#${id}-rush)`} />
      </g>
    </>
  }
  const p = track(f, 2, 0, 4, .59, 6, .9, 9, 1)
  return <>
    <defs><linearGradient id={`${id}-cut`}><stop stopColor="#ff6b10" /><stop offset=".6" stopColor="#ffb10e" /><stop offset="1" stopColor="#ffdf28" /></linearGradient></defs>
    <g fill={`url(#${id}-cut)`}>
      <path d="M70 457L77 432 455 390Z" transform={around(259, 423, p)} />
      <path d="M70 457L77 432 410 398Z" transform={`translate(932 546) rotate(180) ${around(240, 426, p)}`} />
    </g>
  </>
}

function approval(n: number, f: number, front: boolean, id: string) {
  const orange = n === 83
  if (!front) return orange ? null : <path d="M92 466L866 400 134 492Z" fill="#ffbe1e" transform={around(479, 446, track(f, 1, 0, 4, .69, 8, 1))} />
  const size = orange ? track(f, 0, 0, 3, .68, 6, 1.1, 10, 1) : track(f, 0, 0, 4, .64, 7, 1.03, 10, 1)
  const beat = f % 23
  const palm = 'M-55 7Q-34 11-23-11C-11-32-26-48-22-58C-17-73 4-69 11-54Q16-46 13-25Q12-15 27-15L32 52Q8 66-14 57L-36 61Q-56 63-55 39Z'
  return <>
    <defs>
      <radialGradient id={`${id}-palm`} cx="41%" cy="36%" r="72%"><stop stopColor={orange ? '#ffd225' : '#fff4a1'} /><stop offset=".68" stopColor={orange ? '#ffb308' : '#ffda55'} /><stop offset="1" stopColor="#e9730c" /></radialGradient>
      <linearGradient id={`${id}-fingers`} x2="0" y2="1"><stop stopColor="#fff094" /><stop offset=".31" stopColor={orange ? '#ffc800' : '#ffe572'} /><stop offset=".8" stopColor={orange ? '#ffa208' : '#ffc42b'} /><stop offset="1" stopColor="#da7809" /></linearGradient>
    </defs>
    <g transform={orange ? `translate(850 346) rotate(${25 + 7 * wave(f, 15)}) scale(${-size} ${size})` : `translate(259 126) rotate(${-9 + 5 * wave(f, 19)}) scale(${size})`}>
      <path d={palm} fill={`url(#${id}-palm)`} stroke={orange ? '#fff7dc' : '#d78b1c'} strokeWidth={orange ? 6 : 1.7} />
      <path d="M-17-57Q-4-68 3-51M-42 16Q-47 28-43 42" stroke="#fff6bb" strokeWidth="4" fill="none" strokeLinecap="round" opacity=".67" />
      {[0, 1, 2, 3].map(i => <rect key={i} x={8 + i * 3} y={-16 + i * 19} width={56 - i * 5} height={i === 3 ? 17 : 22} rx="11" transform={`rotate(-7 34 ${i * 19})`} fill={`url(#${id}-fingers)`} stroke={orange ? '#f48a00' : '#c27c1a'} strokeWidth="1.7" />)}
    </g>
    {orange ? <g transform={around(143, 198, .96 + .07 * wave(f + 2, 15))} fill="#ffc02a" stroke="#ff9e18" strokeWidth="1.6">
      <path d="M86 231L57 234 55 221 83 221ZM92 196L54 181 61 165 98 184ZM108 177L92 158 100 153 114 173ZM129 162L109 122 125 116 141 160ZM156 159L155 133 166 133 165 159ZM181 163L197 119 213 127 191 166Z" />
    </g> : <>
      <Spark x={359} y={74} r={track(beat, 0, 29, 5, 36, 8, 0, 20, 0, 23, 29)} color="#ffe862" angle={9} />
      {[0, 1, 2, 3].map(i => <path key={i} d="M0-28V-42" stroke="#ffdf58" strokeWidth="4" strokeLinecap="round" transform={`translate(359 74) rotate(${i * 90 - 12}) scale(${track(beat, 7, 0, 9, .86, 15, 1.14, 17, 0)})`} />)}
    </>}
  </>
}

function laurels(f: number, front: boolean, id: string) {
  if (f < 2) return null
  if (front) return <g opacity={clamp((f - 5) / 9)}>
    {Array.from({ length: 22 }, (_, i) => {
      const u = (f + 7 * i) % 36 / 36
      const x = i % 2 ? 116 + (i * 37) % 108 : 735 + (i * 23) % 104
      const y = (i % 2 ? 247 : 393) - 91 * u
      return <Spark key={i} x={x} y={y} r={(2.6 + i % 5) * Math.sin(Math.PI * u)} color="#fff6bf" />
    })}
  </g>
  const size = track(f, 2, .73, 6, .93, 11, 1)
  return <>
    <defs>
      <linearGradient id={`${id}-leaf`} x2=".82" y2=".34"><stop stopColor="#ba7923" /><stop offset=".4" stopColor="#ffe18a" /><stop offset=".67" stopColor="#fff6c7" /><stop offset="1" stopColor="#e1a841" /></linearGradient>
      <radialGradient id={`${id}-halo`}><stop stopColor="#ffedb3" stopOpacity=".73" /><stop offset="1" stopColor="#ff6800" stopOpacity="0" /></radialGradient>
    </defs>
    {f < 17 && <ellipse cx="480" cy="262" rx="465" ry="153" fill={`url(#${id}-halo)`} opacity={track(f, 1, 0, 5, .87, 17, 0)} />}
    {[-1, 1].map(side => <g key={side} opacity={clamp((f - 2) / 10)} transform={`translate(${480 + side * 338} 357) scale(${-side * size} ${size})`} fill={`url(#${id}-leaf)`}>
      <path d="M0 0Q-64-35-60-140" stroke="#d89c43" strokeWidth="2" fill="none" />
      <path d="M0 0C-32-4-96-22-82-40Q-69-54 0 0ZM-30-26C-69-43-105-88-90-95Q-75-101-30-26ZM-52-63C-89-105-91-136-78-135Q-66-132-52-63ZM-59-97C-78-157-65-171-56-162Q-52-157-59-97ZM-49-137C-49-168-34-185-28-173Q-25-163-49-137Z" />
    </g>)}
  </>
}

function goldBurst(f: number, front: boolean, id: string) {
  if (front) return <>{[[78, 177], [881, 374]].map(([x, y], i) => <g key={x} transform={`translate(${x} ${y}) scale(.72 1)`}>
    <Spark x={0} y={0} r={32 + 4 * wave(f + 5 * i, 23)} color="#e89c26" /><Spark x={0} y={0} r={25 + 4 * wave(f + 5 * i, 23)} color="#fff39a" />
  </g>)}</>
  return <g transform={`translate(480 270) rotate(${f * .32})`}>
    <defs><linearGradient id={`${id}-sun`}><stop stopColor="#ffeb89" stopOpacity=".14" /><stop offset=".75" stopColor="#ffcc53" /><stop offset="1" stopColor="#df8627" stopOpacity=".25" /></linearGradient></defs>
    {Array.from({ length: 44 }, (_, i) => {
      const end = 182 + i * 47 % 51
      const start = 123 + i * 17 % 34
      return <path key={i} transform={`rotate(${i * 360 / 44})`} fill={`url(#${id}-sun)`} opacity={.68 + .28 * wave(f + i * 3, 24)} d={`M${start} 0L${end} ${i % 3 ? -2 : -4}V1.6Z`} />
    })}
  </g>
}

function candyHearts(f: number, id: string) {
  const size = track(f, 0, 0, 4, .87, 8, 1.09, 14, 1)
  const d = 'M0 49C-10 34-54 14-52-15C-50-42-18-58 0-30C20-55 55-42 53-12C51 12 15 39 0 49Z'
  return <>
    <defs><pattern id={`${id}-sugar`} width="11" height="9" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="3" r="1.5" fill="#fff6ca" /><circle cx="8" cy="7" r="1.65" fill="#ffdbef" /><circle cx="7" cy="1" r="1.45" fill="#a92256" />
    </pattern></defs>
    {[-1, 1].map(dir => <g key={dir} transform={`translate(${481 + dir * 395} ${270 + dir * 23}) rotate(${dir * (16 + 4 * wave(f, 15))}) scale(${size * (.972 + .033 * wave(f, 15))})`}>
      {['#ee5599', '#b52c67', '#f174ab', '#cb386e'].map((color, i) => <path key={i} d={d} transform={`scale(${[1, .72, .55, .3][i]})`} fill={color} stroke={i === 0 ? '#ffd3de' : '#ffadc8'} strokeWidth={i ? 2.8 : 4.5} strokeLinejoin="round" />)}
      <path d={d} fill={`url(#${id}-sugar)`} opacity={.49 + .22 * wave(f + dir * 3, 15)} />
      <Spark x={-21} y={-26} r={6.5 + 5 * wave(f + dir * 2, 15)} color="#fff9fa" />
    </g>)}
  </>
}

function peachTape(f: number, front: boolean, id: string) {
  if (front) {
    const spin = Math.cos(f * Math.PI / 18)
    return <>{[[98, 168], [861, 371]].map(([x, y]) => <g key={x} transform={`translate(${x} ${y}) scale(${Math.max(.14, Math.abs(spin))} 1)`}>
      <Spark x={0} y={0} r={34} color="#ffbc80" /><Spark x={0} y={0} r={27} color="#fff3ce" />
    </g>)}</>
  }
  if (f < 1) return null
  const scale = track(f, 0, .89, 4, .94, 8, .976, 15, 1)
  const tilt = track(f, 1, 0, 4, 0, 6, -3.6, 9, -5.1, 15, -6.6)
  return <g transform={around(480, 270, scale)}>
    <defs><linearGradient id={`${id}-peach`}><stop stopColor="#e59770" /><stop offset="1" stopColor="#ffdc9b" /></linearGradient></defs>
    <rect x="163" y="181" width="634" height="178" rx="16" transform={`rotate(${tilt} 480 270)`} fill="#dd8054" />
    <rect x="123" y="183" width="714" height="174" rx="16" fill={`url(#${id}-peach)`} stroke="#ffd298" strokeWidth="2" />
  </g>
}

function mango(f: number, front: boolean) {
  if (front) {
    if (f < 7) return null
    const pop = track(f, 6, 0, 8, .66, 12, 1.13, 19, .94, 27, 1.03, 35, 1)
    return <g fill="#ffc336" stroke="#f3981d" strokeWidth="2" strokeLinejoin="round">
      <path d="M317 306L265 285L266 317Z" transform={around(291, 300, pop)} />
      <g transform={around(591, 307, pop)}><path d="M572 292L605 269L614 291ZM564 310L621 316L605 353Z" /></g>
    </g>
  }
  // The bubble grows from the point of its tail, not from the centre of the copy.
  const scale = track(f, 0, .34, 2, .61, 4, .85, 6, .97, 10, 1)
  const d = 'M330 287C330 179 555 179 555 287C555 341 488 384 399 363L369 382L371 350Q330 328 330 287Z'
  return <g transform={around(357, 381, scale)} strokeLinejoin="round">
    <path d={d} fill="#ffbb32" stroke="#f0901c" strokeWidth="6" />
    <ellipse cx="442" cy="285" rx="108" ry="75" stroke="#ffe29b" strokeWidth="3" fill="none" />
  </g>
}

export function lateArt(preset: TitleDesign, front: boolean, id: string, time: number, original: () => ReactNode): ReactNode {
  const f = time * 30
  const n = preset.number
  switch (n) {
    case 69: {
      if (!front) return null
      const p = track(f, 0, 0, 3, .63, 6, .9, 9, 1.07, 14, 1)
      const sway = 4 * Math.sign(wave(f - .5, 15))
      return <g fill="none" strokeWidth="17" strokeLinejoin="round" style={{ filter: 'drop-shadow(-3px 4px 0 #513765)' }}>
        <defs><linearGradient id={`${id}-corners`} x2="0" y2="1"><stop stopColor="#ffe87a" /><stop offset="1" stopColor="#fff" /></linearGradient></defs>
        <g stroke={`url(#${id}-corners)`}>
          <path d="M63 208L60 164 101 156" transform={`translate(0 ${sway}) ${around(81, 182, p)}`} />
          <path d="M861 384L902 376 899 332" transform={`translate(0 ${-sway}) ${around(882, 358, p)}`} />
        </g>
      </g>
    }
    case 72: {
      if (!front) return null
      const sign = Math.floor(f / 7.5) % 2 ? -1 : 1
      return <g transform={around(480, 270, 1, sign * .8)} strokeWidth="5" strokeLinejoin="round">
        <path d="M166 269L84 260 94 226ZM796 271L878 280 868 314Z" fill="#fffce1" stroke="#fffce1" />
        <path d="M157 282L118 320 108 300ZM805 258L844 220 854 240Z" fill="#ffd259" stroke="#ffd259" />
      </g>
    }
    case 85: {
      const beat = Math.sign(wave(f - .5, 15))
      return front ? <g transform={`translate(480 270) scale(${1 + beat * .019} ${1 - beat * .1}) translate(-480 -270)`}>{original()}</g> : null
    }
    case 70: {
      const scale = track(f, 0, 0, 2, .44, 4, .82, 7, 1.06, 12, 1)
      const dy = 3 * wave(f + 4, 15)
      if (front) return <>{[[72, 352, 24], [90, 380, 14], [883, 167, 24], [900, 195, 14]].map(([x, y, r]) =>
        <Spark key={x} x={x} y={y} r={r * scale} color="#fff495" />)}</>
      return <g fill="none" stroke="#f5ee5b" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M62 287V149H120" transform={`translate(0 ${-dy}) ${around(91, 218, scale)}`} />
        <path d="M910 250V395H851" transform={`translate(0 ${dy}) ${around(881, 323, scale)}`} />
      </g>
    }
    case 71: return bakeryRain(preset, f, front, id, original)
    case 74: {
      const m = slotPose(preset, preset.layout[0], 0, f)
      return <g opacity={m.alpha} transform={`translate(${m.x} ${m.y})`}>{original()}</g>
    }
    case 73: {
      if (!front) return null
      const radius = track(f, 0, 0, 2, 14, 4, 25, 8, 38, 13, 35)
      return <>{[74, 885].map(x => <Spark key={x} x={x} y={304} r={radius} color="#f9ffff" angle={wave(f, 21) * 5} />)}</>
    }
    case 75: return wings(f, front, id)
    case 76: return dishBubble(f, front)
    case 77: {
      if (front) return null
      const scale = track(f, 1, 0, 2, .18, 4, 1.05, 8, .94, 12, 1.03, 17, 1)
      return <g transform={around(480, 463, scale, wave(f, 15) * 3)}>{original()}</g>
    }
    case 79: return sprint(f, front, id)
    case 80: {
      if (front) return null
      const scale = track(f, 0, 0, 2, .4, 4, .74, 8, 1.09, 13, 1)
      return <g fill="#fff000">
        <path d="M96 225V246L60 275 96 303V325L44 280V269Z" transform={around(70, 275, scale)} />
        <path d="M864 225V246L900 275 864 303V325L916 280V269Z" transform={around(890, 275, scale)} />
      </g>
    }
    case 81: {
      if (front) return null
      const scale = track(f, 0, 0, 4, .75, 8, 1.1, 14, 1)
      return <>
        <path d="M51 459L69 418 877 377Z" fill="#f75a12" transform={around(480, 418, scale)} />
        {Array.from({ length: 5 }, (_, i) => <path key={i} d="M-23-23H-4L21 0-4 23H-23L2 0Z" fill="#287dcc"
          opacity={clamp((f - 2) / 8) * (.56 + (i % 2 ? 1 : -1) * .44 * wave(f - 4, 24))}
          transform={`translate(${615 + 45.5 * i} ${137 - i * 2.5}) rotate(-3)`} />)}
      </>
    }
    case 82: return bestseller(f, front, id)
    case 83: case 89: return approval(n, f, front, id)
    case 84: return laurels(f, front, id)
    case 87: {
      if (front) {
        const scale = track(f, 1, 0, 5, .65, 10, 1.12, 16, 1)
        return <path d="M854 218L870 188 884 194ZM865 235L899 209 908 229Z" transform={around(856, 231, scale, wave(f, 15) * 5)} fill="#ff8b00" />
      }
      const scale = track(f, 0, 0, 1, .85, 3, 1.05, 6, 1)
      return <path d="M147 250L114 226 115 255 73 231 92 271 53 275 86 294 54 315 96 311 83 350 119 324 137 363 150 319 190 336 178 300 207 274Z" fill="#95c719" transform={around(134, 291, scale, wave(f, 15) * 4)} />
    }
    case 88: return goldBurst(f, front, id)
    case 90: case 91: return front ? pastries(n, f, id, original) : null
    case 92: return flourish(f, front, id)
    case 93: return front ? candyHearts(f, id) : null
    case 95: return front ? null : comicBurst(f, id)
    case 96: return wow(f, front)
    case 97: return peachTape(f, front, id)
    case 101: return mango(f, front)
    default: return undefined
  }
}
