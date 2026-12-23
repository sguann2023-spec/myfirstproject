import { clamp, track } from './animation'
import { GoldOrbit, Spark } from './particles'

const turn = (frame: number, period: number) => frame * Math.PI * 2 / period
const pulse = (frame: number, period: number) => .5 + .5 * Math.cos(turn(frame, period))

function TechDial({ f }: { f: number }) {
  const cross = track(f % 24, 0, 0, 2, .2, 4, 1, 11, 1, 17, 0, 24, 0)
  return <>
    <g transform="translate(480 270)" fill="none" stroke="#31caff">
      {[[39, 1.6, 99, 20, .7], [64, 2, 37, 6, .8], [73, 6, 93, 17, .8], [85, 1.4, 4, 4, .77], [109, 4, 175, 30, .78],
        [119, 1.7, 5, 1, .4], [135, 1.2, 16, 7, .52], [151, 2, 139, 45, .56], [192, 2.6, 91, 77, .49], [201, 1, 33, 39, .66]].map(([radius, weight, dash, gap, alpha], i) =>
        <circle key={radius} r={radius} strokeWidth={weight} strokeDasharray={`${dash} ${gap}`} transform={`rotate(${i * 93 + f * (i % 2 ? -1.7 : 1.15)})`} opacity={alpha} />)}
      <g transform={`rotate(${-2 * f})`}>
        {Array.from({ length: 72 }, (_, i) => <path key={i} d={`M0 136v${i % 6 === 0 ? 13 : 4}`} transform={`rotate(${i * 5})`} opacity={i % 6 ? .52 : .94} strokeWidth="1.4" />)}
      </g>
    </g>
    {[88, 872].map(cx => <g key={cx} transform={`translate(${cx} 270)`} opacity={cross} stroke="#c93b63" strokeLinecap="round">
      <path d="M-23-22 23 22M-23 22 23-22" strokeWidth={7} style={{ filter: 'blur(6px)' }} />
      <path d="M-23-22 23 22M-23 22 23-22" strokeWidth={3} />
    </g>)}
  </>
}

function TechPlate({ f, id }: { f: number; id: string }) {
  const p = track(f, 0, 0, 3, .45, 6, .87, 10, .98, 14, 1)
  const phase = f % 19
  return <g opacity={clamp(f / 6)}>
    <defs>
      <linearGradient id={`${id}-glass`} x2="0" y2="1">
        <stop stopColor="#2ec4e8" stopOpacity=".44" /><stop offset=".52" stopColor="#143a4e" stopOpacity=".96" /><stop offset="1" stopColor="#30cfd9" stopOpacity=".42" />
      </linearGradient>
    </defs>
    <g transform={`translate(480 270) scale(${p} 1)`}>
      <path d="M-294-76H294L337 0 294 76H-294L-337 0Z" fill={`url(#${id}-glass)`} stroke="#387790" strokeWidth={2} />
    </g>
    {[-1, 1].map(dir => <g key={dir} transform={`translate(${480 + dir * 340 * p} 270) scale(${dir} 1)`} fill="none" stroke="#83ffff" strokeLinejoin="round">
      <path d="M-53-89H-13L37 0-13 89H-53L-3 0Z" fill="#218b9a" fillOpacity=".24" strokeWidth={3} />
      <path d="M-10-64 26 0-10 64" strokeWidth={21} opacity={.49 + .49 * pulse(phase - 10, 19)} style={{ filter: 'blur(7px)' }} />
      <path d="M-10-64 26 0-10 64" strokeWidth={19} opacity={.31 + .66 * pulse(phase - 10, 19)} />
      <g transform={`translate(${37 + 2.38 * phase} 0)`} opacity={Math.sin(phase * Math.PI / 19)}>
        <path d="M-7-66 32 0-7 66" strokeWidth={12} style={{ filter: 'blur(6px)' }} />
        <path d="M-7-66 32 0-7 66" strokeWidth={6} />
      </g>
    </g>)}
  </g>
}

// The comic rushes have three stepped drawings, not a continuously spinning sun.
const bursts = [
  [19, 31, 47, 76, 109, 141, 164, 180, 188, 210, 239, 271, 302, 333, 356, 358],
  [5, 16, 28, 50, 82, 114, 142, 151, 168, 180, 190, 216, 240, 274, 304, 329, 356],
  [2, 25, 33, 43, 83, 117, 141, 156, 166, 187, 210, 242, 274, 301, 341, 353, 357]
]
function Rush({ f, gold }: { f: number; gold: boolean }) {
  const cel = Math.floor((f + .0001) % 18 / 6)
  return <g transform="translate(480 270)" fill={gold ? '#ffecab' : '#0bbdff'}>
    {bursts[cel].map((base, i) => {
      const angle = base + (gold ? 2.9 : 0)
      const a = angle * Math.PI / 180
      const length = Math.min((gold ? 239 : 224) / Math.abs(Math.sin(a)), 473 / Math.abs(Math.cos(a)))
      const weight = length * (i % 5 === 0 || i % 5 === 2 ? .016 : .005)
      const tip = length * (.39 + i % 4 * .077)
      return <path key={base} transform={`rotate(${angle})`} d={`M${tip} 0L${length} ${-weight}v${weight * 2}Z`} />
    })}
  </g>
}

function LowCalorie({ f, id }: { f: number; id: string }) {
  const cx = 480 + Math.sin(turn(f, 47)) * 127
  return <>
    <defs>
      <radialGradient id={`${id}-light`}>
        <stop stopColor="#f8ffbc" /><stop offset=".32" stopColor="#d6ff70" stopOpacity=".46" /><stop offset="1" stopColor="#aff755" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x={cx - 610} y={-163} width={1220} height={866} fill={`url(#${id}-light)`} opacity=".67" />
    <g opacity=".47" style={{ filter: 'blur(8px)' }}>
      {Array.from({ length: 15 }, (_, i) => {
        const x = 208 + i * 39
        const lean = (x - cx) * 1.55
        return <path key={i} d={`M${x} 265l${lean - 41} -324h${63 + i % 4 * 18}ZM${x} 265l${lean - 47} 341h${89 + i % 5 * 14}Z`}
          fill={`url(#${id}-light)`} opacity={.45 + .5 * pulse(f + i, 47)} />
      })}
    </g>
  </>
}

export function energyArt(n: number, front: boolean, id: string, f: number) {
  switch (n) {
    case 6: return front ? null : <TechDial f={f} />
    case 31: return front ? null : <TechPlate f={f} id={id} />
    case 29: case 32: case 61: return front ? null : <Rush f={f} gold={n === 32} />
    case 17: return front ? <>{[[218, 391], [260, 419], [690, 127], [736, 151]].map(([x, y], i) =>
      <Spark key={x} x={x} y={y} r={10 + pulse(f - 3 * i, 15) * 17} color={i % 2 ? '#e6ff44' : '#ffda18'} />)}</> : <LowCalorie f={f} id={id} />
    case 25: {
      if (front) return <>{[55, 901].map((x, i) => <Spark key={x} x={x} y={273} r={15 + pulse(f + i * 4, 14) * 38} color="#baf2ff" thin />)}</>
      const phase = f % 29
      const scale = track(phase, 0, .18, 4, .51, 9, .77, 14, .93, 19, 1.09, 28, 1.3)
      return <g transform={`translate(478 265) scale(${scale}) rotate(${phase * 9})`} fill="#0bbef9" opacity={track(phase, 0, 1, 15, 1, 22, .66, 28, 0)}>
        <path d="M-174 30A177 177 0 0 0 154 92Q-11 193-174 30M174-30A177 177 0 0 0-154-92Q11-193 174-30" />
        <circle r="193" fill="none" stroke="#1ebefa" strokeWidth={5} strokeDasharray="38 32 14 49" />
        <Spark x={0} y={-164} r={72} color="#39daff" /><Spark x={0} y={164} r={72} color="#39daff" />
      </g>
    }
    case 26: return front ? <>{[[49, 224], [38, 254], [65, 260], [906, 235], [922, 254], [900, 260]].map(([x, y], i) =>
      <Spark key={x} x={x} y={y} r={4 + pulse(f + i * 4, 21) * 14} thin />)}</> : <>
        <GoldOrbit f={f} id={id} />
        {f > 2 && f < 15 && <g transform="translate(480 270)" opacity={track(f, 2, 0, 6, .78, 9, .55, 15, 0)}>
          {Array.from({ length: 52 }, (_, i) => <path key={i} d={`M72 0L${504 + i % 3 * 58} -9v18Z`}
            transform={`scale(1 .4) rotate(${i * 360 / 52})`} fill={i % 4 ? '#be1618' : '#ffedbe'} opacity={.12 + (i % 3) * .09} />)}
        </g>}
      </>
  }
}
