import type { FlowerRun } from './types'

const tau = 2 * Math.PI
const fraction = (value: number) => value - Math.floor(value)
const keyframe = (frame: number, cuts: number[]) => cuts.filter(at => frame >= at).length

function sample(index: number, channel: number) {
  let bits = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0xc2b2ae35)
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d)
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b)
  return ((bits ^ (bits >>> 16)) >>> 0) / 0x100000000
}

// The hooked red flames are one synchronized row. Their yellow cores remain
// behind the outlines; only #08 changes shape, while #31 and #35 are held.
function RibbonFire({ run }: { run: FlowerRun }) {
  const { frame, id, preset } = run
  const molten = preset.number === 31, sticker = preset.number === 35
  const t = Math.floor(frame * 5 / 6) % 25
  const beat = sticker || molten ? 0 : (1 - Math.cos(2 * tau * t / 25)) / 2
  const tip = sticker ? -28 : -13 + beat * 8
  const shoulder = sticker ? -22 : -3 - beat * 17
  const tipY = sticker ? -33 : -36.5
  const end = sticker ? 127 : 124
  const body = molten
    ? `M-51 76Q-56 51-47 32Q-41 57-39 42Q-44 26-45 15Q-26 32-25 18Q-8 2-15-21
       Q5-11 5 18Q25 24 19-11Q31-2 28 23Q37 36 34 12Q48 37 47 52Q58 42 56 32
       C59 66 58 112 1 115C-33 115-51 96-51 76Z`
    : `M-58 92C-68 73-80 68-55 44C-57 53-46 52-45 46Q-50 29-39 18Q-42 32-31 32
       Q-40 15-22 5Q-28 17-18 10C${shoulder} -3 ${shoulder + 12} -10 ${tip} ${tipY}
       C${tip + 11} -32 ${36 - beat * 13} -17 ${34 - beat * 8} 4Q35 26 45 23Q51 17 49 14
       C61 32 43 39 56 50Q64 54 62 45C71 62 53 66 65 81Q69 83 69 72Q75 90 53 104
       C31 ${end + 9} -27 ${end + 8} -58 92Z`
  return <>
    <defs>
      <radialGradient id={`${id}-fire`} cx=".5" cy=".81" r=".59">
        <stop stopColor={molten ? '#ffde76' : '#fff661'} /><stop offset=".47" stopColor={molten ? '#ff8f3f' : '#ffb009'} />
        <stop offset=".85" stopColor={molten ? '#fc260d' : '#ee0900'} /><stop offset="1" stopColor={molten ? '#f61908' : '#e30000'} />
      </radialGradient>
    </defs>
    <path d={body} fill={`url(#${id}-fire)`} stroke={molten ? '#560905' : '#bd0800'} strokeWidth={molten ? 1.3 : 1.65} />
    {molten ? <>
      <path fill="#ffb34b" d="M-46 80Q-25 107-20 56Q3 77-4 19Q17 36 15 59Q19 74 35 44Q32 73 52 70C39 119-42 123-46 80Z" />
      <path d="M-36 100Q-10 113 5 108T45 91Q20 131-36 100Z" fill="#f44813" />
    </> : <>
      <path d={`M-51 88Q-60 64-42 48Q-40 63-26 34Q-12 45 ${5 - beat * 7} -8Q23 21 24 42Q40 56 45 29C41 58 74 72 47 97Q4 ${end + 29}-51 88Z`} fill="#ff9d0a" />
      <path d={`M-51 86C-37 113-26 88-22 68Q-16 84-8 77Q-5 65 4 49Q6 76 23 81Q33 85 41 63Q41 86 48 92C42 ${end + 3} 3 ${end + 4} -19 ${end - 3}Q-48 113-51 86Z`} fill="#ffef38" />
      {!sticker && <path d={`M${tip + 3} -32C${shoulder + 13} -14 ${shoulder + 3} -5 -20 10M-38 95Q-2 137 42 98`} stroke="#ff7951" strokeWidth="1.1" fill="none" />}
    </>}
  </>
}

// Seven hand-shaped silhouettes; the separate eight-step yellow/white face
// reflection is deliberately not phase-locked to the top flame.
const plumes = [
  'M0 23Q-33 17-27-6Q-19 3-21-26Q-12-13-10-28Q-7-38-2-36Q-1-27 13-20Q20-18 17-26Q31-15 27 2Q24 21 0 23Z',
  'M0 23Q-21 19-29 6Q-25 10-24 4Q-19 2-22-9Q-17 1-14-8Q-16-22 0-34Q-1-27 7-23Q17-20 17-7Q20 0 25-13Q33 17 0 23Z',
  'M0 23Q-30 21-26-1Q-16 6-17-8Q-10-9-7-17Q2-14-3-28Q18-17 17-6Q24-3 26-8Q28 15 0 23Z',
  'M0 23Q-28 18-24 2Q-21-5-15-12Q-13-6-7-12Q-3-15-6-33Q13-21 15-7Q16 4 23-1Q29 13 0 23Z',
  'M0 23Q-29 17-24-4Q-18-2-15-12Q-13-18-3-16Q6-14 11-32Q27-13 17-4Q13 2 25-2Q25 14 0 23Z',
  'M0 23Q-28 19-26 0Q-16 12-18-8Q-25-20-6-27Q-4-20 3-28Q2-19 10-14Q14-8 18-14Q29-9 18 1Q30 0 22 12Q14 23 0 23Z',
  'M0 23Q-30 16-22-6Q-17 0-14-15Q-8-11-9-30Q-10-40 4-28Q19-20 16-6Q18 4 25-4Q28 12 0 23Z'
]

function CrownFire({ frame }: { frame: number }) {
  const pose = keyframe(frame % 90, [5, 9, 14, 19, 23, 27, 32, 37, 41, 45, 50, 54, 59, 64, 68, 72, 77, 82, 86]) % 7
  const lean = [-5, -1, 4, -3, 7, -5, -3][pose]
  return <g transform="translate(-2 -2)">
    <path fill="#ec0403" d={plumes[pose]} />
    <path fill="#ff6706" d={`M-1 21Q-20 15-15 0Q-11 9-9-1Q-9-8 ${lean} -21Q18-6 13 0Q12 6 17 3Q17 25-1 21Z`} />
    <path fill="#fff642" d={`M-1 21Q-13 19-10 7Q-8 0 ${lean + 4} ${pose === 3 ? -19 : -9}Q11-2 7 6Q6 12 12 8Q12 22-1 21Z`} />
    {(pose === 2 || pose === 3 || pose === 5) && <path d="M-12-26Q-17-17-12-18Q-9-18-12-26ZM23-21Q19-11 24-13Q26-15 23-21Z" fill="#e00000" />}
  </g>
}

const maple = `M-46 101Q-34 95-24 78Q-42 80-49 72Q-55 64-68 67Q-65 61-74 55Q-58 48-69 33Q-61 36-52 34Q-49 27-51 21Q-31 35-30 8
 Q-24 18-29-1Q-23 6-22-18Q-13-3-2-11Q-4-4 4 0Q10 10 14-9Q19-1 29-11Q37-5 51-20Q43-7 53-5Q48 2 60-1Q49 10 61 14Q44 24 61 30
 Q70 26 76 16Q77 25 84 22Q82 29 99 22Q94 33 104 34Q98 39 108 45Q89 47 101 57Q82 52 78 62Q85 65 92 69Q79 70 98 83Q90 81 89 89
 Q79 84 76 98Q65 88 61 106Q53 99 50 115Q45 98 33 111Q34 99 21 100Q24 89 10 94Q10 85-20 78Q-26 94-44 104Z`

function Maple({ run }: { run: FlowerRun }) {
  const { id, frame } = run
  const cel = Math.floor((frame % 42) / 2.1)
  const swing = 6.25 * (1 - Math.cos(tau * cel / 20)) - 8.2
  return <g transform={`rotate(${swing} -19 84) translate(-9 2) scale(.85 1.08)`}>
    <defs>
      <linearGradient id={`${id}-autumn`} x1=".2" y1="0" x2=".66" y2="1">
        <stop stopColor="#ffd71d" /><stop offset=".3" stopColor="#ffb30d" /><stop offset=".68" stopColor="#ff8700" /><stop offset="1" stopColor="#f95200" />
      </linearGradient>
    </defs>
    <path d={maple} fill={`url(#${id}-autumn)`} stroke="#db5c06" strokeWidth=".55" />
    <path fill="#fed314" opacity=".74" d="M-50 25Q-23 39-21-13L0 46 18 7 6 39 43-8-21 78Z" />
    <path d="M-45 102Q-15 83 47-16M-23 79Q-2 53-21-14M-23 78Q18 43 93 27M-23 78Q29 66 88 83M-23 78Q6 79 50 111M-23 78Q-26 58-65 36M-16 66-48 65M-11 54-26 24M-1 50 10 14M17 27 46 12M34 49 55 34M44 71 72 62M41 71 52 87" fill="none" stroke="#ce5c00" strokeWidth=".73" opacity=".7" />
  </g>
}

function Festival({ run, index }: { run: FlowerRun; index: number }) {
  const { id, frame } = run
  const k = (frame % 90) / 21.6 * tau
  const pose = Math.floor(k * 6 / tau) * tau / 6
  const bounce = 1.6 * Math.sin(pose)
  if (index % 4 === 0) return <g transform={`translate(0 ${-22 + bounce}) rotate(${14 + 4 * Math.sin(pose)})`}>
    <defs>
      <radialGradient id={`${id}-tangerine${index}`} cx=".5" cy=".89" r=".71">
        <stop stopColor="#ee8c14" /><stop offset="1" stopColor="#ffd05b" />
      </radialGradient>
    </defs>
    <path d="M-8 28Q-22 21-25 16Q-26 13-14 15L14 12Q21 10 30 8Q28 17 23 19L24 27Z" fill="#ffcc4e" />
    <path d="M-20-7Q-28-17-15-14Q-13-18-8-17Q-9-25-1-23Q4-23 5-17Q14-19 17-15Q25-20 21-8Q28 7 12 13Q-8 21-19 10Q-26 4-20-7Z" fill={`url(#${id}-tangerine${index})`} />
    {[-11, 10].map(x => <g key={x}><ellipse cx={x} cy={-12} rx="5" ry="4" fill="#fff1ca" /><circle cx={x + .8} cy={-12} r="2.6" fill="#26150d" /><circle cx={x + 1.7} cy={-13} r=".85" fill="#fff" /></g>)}
    <ellipse rx="6.5" ry="2.5" cy={-5} fill="#ffa623" />
    <path d="M-10-1Q-12-4-4-2Q2 0 9-2Q14-2 10 4Q1 13-8 5Z" fill="#33120d" />
    <path d="M-6 5Q0 1 6 6Q1 10-6 5Z" fill="#f17770" />
    <path d="M-8-1L-7 1H-2V0" fill="#fff" />
  </g>
  if (index % 4 === 2) return <g transform={`translate(-2 -19) rotate(${8 * Math.sin(pose)}) scale(${.84 + .16 * Math.cos(pose)})`}>
    <g fill="#ffd133">
      <path d="M-1-3Q-10-18-6-20Q-1-21-1-3ZM3-5Q10-21 19-16Q21-12 13-12Q7-11 3-5ZM3 2Q20-4 22 5Q23 8 17 5Q11 1 3 2ZM3 5Q18 6 15 18Q13 21 11 14Q10 8 3 5ZM-3 3Q-16 5-18 13Q-15 18-12 12Q-10 6-3 3Z" />
      <circle cx={-15} cy={-14} r={2} /><circle cx={20} cy={-5} r={1.4} /><circle cx={1} cy={14} r={1.65} />
    </g>
    <path d="M-4-3Q-17-14-20-6Q-20-3-14-4Q-9-5-4-3ZM1-3Q4-17 9-21Q10-15 1-3ZM1 4Q10 6 9 14Q6 8 1 4Z" fill="#fa1d0d" />
  </g>
  return <g transform={`translate(0 ${-9 + bounce}) rotate(${6 * Math.sin(pose)})`}>
    <path d="M-2-8Q-2-16 2-17L2-10Z" fill="#997b21" />
    <path d="M-16 1Q-16-10-2-11Q16-12 16 2Q16 13 0 12Q-17 13-16 1Z" fill="#ffaf42" stroke="#f8992c" />
    <path d="M-12 0Q-13-6-6-7" fill="none" stroke="#ffcf6e" strokeWidth="1.3" />
  </g>
}

const flakeSpokes = 'M0-9V9M-7.8-4.5 7.8 4.5M-7.8 4.5 7.8-4.5'
const flakeBranches = 'M-2.7-7 0-4.5 2.7-7M-2.7 7 0 4.5 2.7 7 M-7.4-1.2-3.9-2.25-4.8-5.8 M7.4 1.2 3.9 2.25 4.8 5.8 M-7.4 1.2-3.9 2.25-4.8 5.8 M7.4-1.2 3.9-2.25 4.8-5.8'

function Crystal({ x, y, scale, angle, heavy = false }: { x: number; y: number; scale: number; angle: number; heavy?: boolean }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${scale})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
    {heavy && <path d={`${flakeSpokes} ${flakeBranches}`} stroke="#9ed2ff" strokeWidth="3.1" />}
    <path d={`${flakeSpokes} ${flakeBranches}`} stroke={heavy ? '#fcf1f4' : '#fff'} strokeWidth={heavy ? 2.4 : 1.03} />
  </g>
}

const iceEdges = [
  'M-53 103Q-54 116-45 114L-42 128Q-34 143-33 126Q-31 114-25 128Q-20 136-22 117Q-16 111-12 127Q-4 141 3 119Q6 111 13 120Q21 127 28 113Q39 110 44 117Q51 120 51 102',
  'M-51 104Q-45 132-42 132Q-37 132-34 117Q-30 137-20 133Q-15 136-9 117L-4 131 0 119Q9 141 11 117Q23 128 29 114Q40 138 46 126L51 108'
]
function IceApron({ run, index }: { run: FlowerRun; index: number }) {
  const { id, frame } = run
  const cel = keyframe(frame % 90, [5, 10, 14, 18, 23, 28, 32, 36, 41, 45, 50, 55, 59, 63, 68, 73, 77, 81, 86]) % 6
  const k = cel * 60
  const odd = index % 2 !== 0
  return <>
    {index === 0 && <defs>
      <linearGradient id={`${id}-ice`} x1=".4" y1="0" x2=".35" y2="1">
        <stop stopColor="#c0ddfa" /><stop offset=".42" stopColor="#fff" /><stop offset="1" stopColor="#c3d8f1" />
      </linearGradient>
    </defs>}
    <g transform={`translate(0 ${Math.sin(cel * tau / 6) * 1.3})`}>
      <path d={`${iceEdges[index % 2]}Q50 88 21 94Q1 87-24 97Q-42 91-53 103Z`} fill={`url(#${id}-ice)`} />
      <path d="M-44 113-36 127-34 110ZM-22 111-10 123-15 108ZM8 109 14 119 21 107ZM34 109 42 119 43 105Z" fill="#94bde8" opacity=".27" />
    </g>
    {odd ? <>
      <Crystal x={44} y={76} scale={1.28} angle={k / 6 + 24} heavy /><circle cx={52} cy={13} r={2.75} fill="#fffafa" />
    </> : <>
      <Crystal x={-39} y={10} scale={1.75} angle={k / 6 + 13} heavy /><circle cx={-58} cy={40} r={2.5} fill="#f6fbff" />
    </>}
  </>
}

function Snow({ run, front }: { run: FlowerRun; front: boolean }) {
  const { frame, preset, cells } = run
  const dense = preset.number === 55 || preset.number === 56
  const cel = dense ? Math.floor(frame * 5 / 6) % 39 : (Math.floor(frame / 30) * 5 + keyframe(frame % 30, [6, 12, 19, 25])) % 9
  const t = cel / (dense ? 39 : 9)
  return cells.map(({ index, x }) => <g key={index} transform={`translate(${x} 0)`}>
    {dense ? <>
      {!front && Array.from({ length: 10 }, (_, i) => {
        const y = -34 + 101 * fraction(sample(i, 2) + t)
        const drift = 12 * Math.sin(t * tau + i * 2)
        return <Crystal key={i} x={sample(i, 1) * 124 - 62 + drift} y={y} scale={.21 + sample(i, 3) * .21} angle={t * 145} />
      })}
      {front && <>
        <Crystal x={42 - 62 * t + 9 * Math.sin(t * tau)} y={5 + 111 * t} scale={.95} angle={t * 159} />
        <Crystal x={19 - 89 * t + 15 * Math.cos(t * tau)} y={-28 + 138 * t} scale={.48} angle={t * 177} />
        <Crystal x={-55 + 35 * Math.sin(t * 4)} y={63 + 76 * t} scale={.64} angle={88 + t * 270} />
      </>}
    </> : <>
      {!front && Array.from({ length: 8 }, (_, i) => {
        const drift = Math.floor(frame % 55 / 3.4) / 16
        const u = fraction(drift + i / 8 + (index % 2) * .23)
        return <circle key={i} cx={sample(i + index % 2, 0) * 98 - 49 + 6 * Math.sin(u * tau)} cy={-27 + u * 159} r={i % 3 === 1 ? 1.36 : .84} fill="#fff" />
      })}
      {front && (index % 2 === 0 ? cel >= 3 && cel < 7 : cel < 3 || cel >= 6) && <Crystal
        x={index % 2 === 0 ? -12 - 7 * (cel - 4) : -22 - 5 * (cel % 3)}
        y={index % 2 === 0 ? -24 + 9 * (cel - 3) : -21 + 9 * (cel % 3)}
        scale={cel >= 4 && cel <= 7 ? 1.11 : .63} angle={cel * 26} />}
      {front && cel >= 6 && <Crystal x={18 - (cel - 6) * 7} y={111 + (cel - 6) * 10} scale={.55} angle={cel * 26} />}
    </>}
  </g>)
}

function Twinkles({ run }: { run: FlowerRun }) {
  const { frame, cells, preset } = run
  if (preset.number === 58) {
    const step = keyframe(frame % 30, [4, 7, 9, 12, 15, 19, 22, 24, 27]) + Math.floor(frame / 30) * 10
    return cells.map(({ index, x }) => <g key={index} fill="#fff">
      {Array.from({ length: 19 }, (_, i) => {
        const t = fraction(sample(i, 0) + step / 20)
        return <circle key={i} cx={x - 66 + 131 * sample(i, 1)} cy={139 - t * 157} r={.36 + sample(i, 2) * .83}
          opacity={.13 + .86 * Math.sin(t * 3 * Math.PI) ** 4} />
      })}
    </g>)
  }
  const t = frame % 30
  if (t >= 22) return null
  const k = keyframe(t, [5, 8, 9, 11, 14, 16, 17, 20])
  const scale = [1, .72, .46, .36, .22, .15, .37, .59, .88][k]
  return cells.map(({ index, x }) => <g key={index} fill="#fff07a" transform={`translate(${x} 0)`}>
    {[[8, -4, scale], [23, -9, scale * .78], [43, 8, k < 6 ? .54 : .1], [42, 19, k > 0 && k < 6 ? 1 - scale : 0]].map(([cx, cy, size], i) =>
      <path key={i} d="M0-6Q.5-.5 6 0Q.5.5 0 6Q-.5.5-6 0Q-.5-.5 0-6Z" transform={`translate(${cx} ${cy}) rotate(${i * 27}) scale(${size})`} />)}
  </g>)
}

export function FlowerOrnamentArt({ run, layer }: { run: FlowerRun; layer: 'behind' | 'front' }) {
  const { preset, frame, id, cells } = run
  const front = layer === 'front'
  if (preset.ornament === 'sparkle') return front ? <Twinkles run={run} /> : null
  if (preset.ornament === 'snow') return <Snow run={run} front={front} />
  if (front) return null
  if (preset.ornament === 'icicle' || preset.ornament === 'confetti') {
    return cells.map(({ index, x }) => <g key={index} transform={`translate(${x} 0)`}>
      {preset.ornament === 'icicle' ? <IceApron run={run} index={index} /> : <Festival run={run} index={index} />}
    </g>)
  }
  return <>
    <defs><g id={`${id}-ornament`}>
      {preset.ornament === 'maple' ? <Maple run={run} /> : preset.number === 48 ? <CrownFire frame={frame} /> : <RibbonFire run={run} />}
    </g></defs>
    {cells.map(({ x, index }) => <use key={index} x={x} href={`#${id}-ornament`} />)}
  </>
}
