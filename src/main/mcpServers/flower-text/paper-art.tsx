import type { FlowerRun } from './types'

type Point = readonly [number, number]

// Rough edges and printing flecks are geometry, fixed to their sheet of paper.
function noise(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function tornEdge(corners: readonly Point[], seed: number, rough = 2, spacing = 1.7) {
  const random = noise(seed)
  return `M${corners.flatMap(([x, y], i) => {
    const [endX, endY] = corners[(i + 1) % corners.length]
    const dx = endX - x, dy = endY - y
    const length = Math.hypot(dx, dy)
    const cuts = Math.ceil(length / spacing)
    return Array.from({ length: cuts }, (_, j) => {
      const rip = j ? (random() - .5) * rough : 0
      return `${(x + dx * j / cuts - dy / length * rip).toFixed(2)} ${(y + dy * j / cuts + dx / length * rip).toFixed(2)}`
    })
  }).join('L')}Z`
}

function flecks(seed: number, count: number) {
  const random = noise(seed)
  return Array.from({ length: count }, () => {
    const size = (.22 + random() ** 2 * 1.35).toFixed(2)
    return `M${(random() * 50).toFixed(1)} ${(random() * 50).toFixed(1)}l${size} .3-.3 ${size}-.7-.3Z`
  }).join('')
}
const light = flecks(634, 132), dark = flecks(568, 225), specks = flecks(98, 24)

function PaperPigment({ id }: { id: string }) {
  return <defs>
    <pattern id={`${id}-grain`} width={50} height={50} patternUnits="userSpaceOnUse">
      <path d={dark} fill="#572509" opacity=".36" /><path d={light} fill="#fffce6" opacity=".72" />
    </pattern>
    <pattern id={`${id}-dust`} width={50} height={50} patternUnits="userSpaceOnUse">
      <path d={specks} fill="#fff9b9" opacity=".72" />
    </pattern>
  </defs>
}

const stocks = [
  { ink: '#2a2829', fill: '#b8a07f', edge: tornEdge([[0, 6], [19, 7], [48, 2], [91, 0], [101, 104], [62, 106], [45, 104], [12, 114], [8, 111]], 8) },
  { ink: '#56261a', fill: '#f2e9dc', edge: tornEdge([[5, 0], [34, 2], [72, 10], [100, 11], [95, 111], [44, 107], [0, 103]], 34) },
  { ink: '#1b343f', fill: '#c4dce9', edge: tornEdge([[0, 12], [3, 5], [43, 2], [69, 5], [96, 0], [100, 18], [105, 107], [59, 111], [31, 109], [8, 113]], 90) },
  { ink: '#5b1b1c', fill: '#e7c18f', edge: tornEdge([[2, 3], [6, 0], [93, 4], [95, 7], [90, 107], [0, 104]], 9) },
  { ink: '#21343d', fill: '#b88143', edge: tornEdge([[1, 1], [30, 0], [83, 7], [101, 5], [97, 111], [71, 110], [38, 106], [0, 109]], 61) }
]
// Both cuts cycle the same *three arrangements*, not a hue rotation or a
// carousel of five swatches. The loose offcut at the right is the unused stock.
const arrangements = [
  [[0, 0, -3], [1, 0, -1], [2, 0, -3], [3, 5, 2], [4, 0, 0]],
  [[2, 0, 4], [4, -5, 1], [3, -2, 3], [0, 0, -3], [1, 0, 0]],
  [[3, 1, 7], [4, -2, 1], [0, 5, -1], [1, 4, 0], [2, 0, 0]]
] as const
const paperCues = { 11: [9, 18, 28, 37, 45, 54, 63, 73, 81], 32: [10, 19, 27, 36, 45, 55, 64, 72, 81] }
function arrangement({ preset, frame }: FlowerRun) {
  const cuts = preset.number === 11 ? paperCues[11] : paperCues[32]
  return arrangements[cuts.filter(k => frame % 90 >= k).length % 3]
}
export function collageInk(run: FlowerRun, index: number) {
  return stocks[arrangement(run)[index % 4][0]].ink
}

function Collage({ run }: { run: FlowerRun }) {
  const { id, cells, width } = run
  const slots = arrangement(run)
  return <>
    <defs>
      <pattern id={`${id}-grid`} width={11.6} height={11.6} patternUnits="userSpaceOnUse" patternTransform="rotate(4)">
        <path d="M0 11.6V0H11.6" fill="none" stroke="#8c5441" strokeWidth=".86" opacity=".69" />
      </pattern>
      {stocks.map(({ edge }, i) => <clipPath key={i} id={`${id}-cut${i}`}><path d={edge} /></clipPath>)}
    </defs>
    {cells.map(({ index, x }) => {
      const [i, dx, dy] = slots[index % 4]
      const stock = stocks[i]
      return <g key={index} transform={`translate(${x - 50 + dx} ${dy})`} clipPath={`url(#${id}-cut${i})`}>
        <path d={stock.edge} fill={stock.fill} />
        {i === 1 && <path d={stock.edge} fill={`url(#${id}-grid)`} />}
        {i === 0 && <>
          <path d="M0 0H99V12L66 9 33 10 0 8Z" fill="#57402a" />
          <path d="M-1 41L97 14V20L-1 51Z" fill="#e3cdb0" opacity=".48" />
          <path d="M5 96 97 74M2 100 87 79M15 103 66 91" stroke="#ead3b3" strokeWidth="1.2" opacity=".75" />
        </>}
        {i === 4 && <>
          <path d="M0 0H102V6L72 12 43 11 18 15 0 22Z" fill="#804419" />
          <path d="M1 27 102 9M12 29 91 14M21 31 78 20M0 59Q33 63 89 48" stroke="#f8cc86" fill="none" strokeWidth="1.5" opacity=".65" />
        </>}
        <path d={stock.edge} fill={`url(#${id}-grain)`} opacity={i === 1 ? .31 : .79} />
      </g>
    })}
    <path transform={`translate(${width + 25} 9)`} d="M0 0Q9 13 6 40L3 51Q15 75 4 94L2 80 1 52 2 30Z" fill={stocks[slots[4][0]].fill} />
  </>
}

const scrapShapes = [
  [[-54, 5], [-27, 0], [36, -5], [40, -3], [52, 41], [55, 90], [46, 102], [27, 105], [-42, 114]],
  [[-41, 17], [-31, 13], [37, 8], [41, 21], [48, 94], [39, 103], [-33, 111]],
  [[-46, 8], [-4, 5], [27, 6], [46, 12], [45, 78], [39, 102], [-45, 103], [-50, 72], [-49, 29]],
  [[-44, -4], [-6, -2], [42, 4], [45, 8], [42, 72], [32, 123], [-24, 118], [-59, 105], [-53, 48]]
] as const
const scraps = scrapShapes.map((shape, i) => tornEdge(shape, i + 1, 1.4, 1.1))
const scrapFills = ['#f6f778', '#ff8dba', '#53b9fa', '#1cb28b']
const note = 'M-70 12-49 1 48-4 59 7 71 107Q11 116-51 121Z'

function Notebook({ id }: { id: string }) {
  return <>
    <path d={note} fill="#f5b508" stroke="#170f18" strokeWidth="2.9" />
    <path d="M-69 13Q-28 6 49 5L59 7 71 107Q5 114-51 121Z" fill="#edc720" stroke="#1a1019" strokeWidth="2.7" />
    <path d="M-65 14-49 117M33 7 56 9 68 100" fill="none" stroke="#fffcdd" strokeWidth="3" />
    <path d={note} fill={`url(#${id}-dust)`} opacity=".44" />
    {[-43, 28].map(x => <g key={x} transform={`translate(${x} 0)`}>
      <path d="M-5 8-8-1Q-7-15-1-13 6-12 6 5Q5 15 0 13L-4 10" fill="#fff" stroke="#1b1219" strokeWidth="2.5" />
      <path d="M-9 2-1 0M-6 8-1 7" stroke="#181019" strokeWidth="2.5" />
    </g>)}
  </>
}

// Lobes of the star flower are asymmetric; the New Year paper plaques instead
// have four equal round sides. Both are centered on the glyph, not its ink bounds.
const flower = 'M-31-43C-18-70 18-70 30-43C59-47 77-12 54 9C67 40 29 68 0 45C-28 68-66 41-54 9C-77-11-60-48-31-43Z'
const trefoil = 'M-39-39C-27-72 27-72 39-39C72-27 72 27 39 39C27 72-27 72-39 39C-72 27-72-27-39-39Z'
const diamond = 'M0-69 69 0 0 69-69 0Z'
const coin = 'M-44-51C-22-84 22-84 45-50L65-30Q86 0 65 31L45 51C22 84-22 84-45 51L-65 31Q-86 0-65-30Z'
const rays = (count: number, radius: number) => Array.from({ length: count }, (_, i) => {
  const a = Math.PI * i * 2 / count, b = a + Math.PI / count
  return `M0 0L${(radius * Math.cos(a)).toFixed(1)} ${(radius * Math.sin(a)).toFixed(1)} ${ (radius * Math.cos(b)).toFixed(1)} ${(radius * Math.sin(b)).toFixed(1)}Z`
}).join('')
const flowerRays = rays(24, 80), crimsonRays = rays(48, 66)

function Medallion({ run }: { run: FlowerRun }) {
  const { preset, cells, id, frame } = run
  const n = preset.number
  const turn = [3, 6, 10, 13, 15, 18, 21, 25, 28].filter(k => frame % 30 >= k).length * 36
  // #50 has eight held plate sizes at 25/3 Hz, independent of the gold ink.
  const size = n === 50 ? [1.04, .98, .93, .88, .83, .88, .93, .98][Math.floor(frame / 3.6) % 8] : 1
  const plaque = n === 63 ? diamond : n === 29
    ? 'M-36-36C-27-71 27-71 36-36C71-27 71 27 36 36C27 71-27 71-36 36C-71 27-71-27-36-36Z'
    : trefoil
  return <>
    <defs>
      <clipPath id={`${id}-flower`}><path d={flower} /></clipPath>
      <clipPath id={`${id}-plaque`}><path d={plaque} /></clipPath>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2=".18" y2="1">
        <stop stopColor="#fff9b9" /><stop offset=".25" stopColor="#ecac35" /><stop offset=".54" stopColor="#fff6b1" />
        <stop offset=".8" stopColor="#f4ce76" /><stop offset="1" stopColor="#df7912" />
      </linearGradient>
      <linearGradient id={`${id}-red`}>
        <stop stopColor={n === 15 ? '#ac130d' : '#c50708'} /><stop offset=".54" stopColor={n === 15 ? '#c6271d' : n === 29 ? '#c9070d' : '#eb0300'} />
        <stop offset="1" stopColor={n === 15 ? '#df372a' : '#bd0004'} />
      </linearGradient>
      <linearGradient id={`${id}-fan`} x1="0" y1="1" x2="1" y2="0">
        <stop stopColor="#f63c34" /><stop offset=".47" stopColor="#8d0004" /><stop offset="1" stopColor="#ed1b22" />
      </linearGradient>
      <radialGradient id={`${id}-orange`}>
        <stop stopColor="#ff9b2c" /><stop offset=".83" stopColor="#fa6b1b" /><stop offset="1" stopColor="#f44e10" />
      </radialGradient>
      <g id={`${id}-medal`}>
        {n === 2 || n === 50 ? <g transform={`translate(0 ${n === 2 ? 1.5 : -1}) scale(${size})`}>
          <path d={flower} fill={`url(#${id}-orange)`} />
          <path d={flowerRays} fill="#e74309" opacity=".79" clipPath={`url(#${id}-flower)`} />
          <path d={flower} fill="none" stroke="#ad1408" strokeWidth="3.9" />
        </g> : n === 20 ? <g transform={`rotate(${turn})`}>
          <circle r="66" fill={`url(#${id}-fan)`} stroke={`url(#${id}-gold)`} strokeWidth="2.6" />
          <path d={crimsonRays} fill="#7c0004" opacity=".46" />
          <circle r="65" stroke="#ffeea1" strokeWidth=".66" fill="none" />
        </g> : n === 70 ? <>
          <path d={coin} fill={`url(#${id}-gold)`} stroke="#ce790d" strokeWidth="2" />
          <path d={coin} transform="scale(.988)" fill="none" stroke="#ffface" strokeWidth="1.4" />
          <path d={coin} transform="scale(.902)" fill="#ffe599" stroke="#de9c36" strokeWidth="4.6" />
          <path d={coin} transform="scale(.865)" fill="none" stroke="#ffeda9" strokeWidth="2.6" />
          <path d={coin} transform="scale(.83)" fill="#fff0b3" stroke="#f7d572" strokeWidth=".85" />
        </> : <>
          <path d={plaque} fill={`url(#${id}-red)`} stroke={n === 15 ? '#d6a853' : '#ffe49a'} strokeWidth={n === 63 ? 3.6 : 2.9} />
          <path d={plaque} fill="none" stroke="#fffbd3" strokeWidth="1.19" transform="scale(1.012)" />
          {n === 15 && <ellipse cy="63" rx="31" ry="12" fill="#ebcf80" clipPath={`url(#${id}-plaque)`} />}
          <path d={plaque} fill={`url(#${id}-${n === 29 ? 'grain' : 'dust'})`} opacity={n === 29 ? .59 : .51} />
        </>}
      </g>
    </defs>
    {cells.map(({ index, x }) => <use key={index} x={x} y={55} href={`#${id}-medal`} />)}
  </>
}

function Strip({ run }: { run: FlowerRun }) {
  const { cells, id, preset, width } = run
  if (preset.number === 34) return <rect x={-2} y={57} width={width + 4} height={42} fill="#65b2df" />
  if (preset.number === 26) return cells.map(({ index, x, advance }) => <path key={index} d={`M${x - .44 * advance} 111l${advance * .86}-4-1 1.6-55 2Z`} fill="#1b190b" />)
  if (preset.number === 46) return <>
    <defs>
      <linearGradient id={`${id}-satin`} x1=".23" y1=".2" x2=".8" y2=".94">
        <stop stopColor="#920000" /><stop offset=".29" stopColor="#850000" /><stop offset=".4" stopColor="#580100" />
        <stop offset=".57" stopColor="#720000" /><stop offset=".89" stopColor="#8e0000" /><stop offset="1" stopColor="#600000" />
      </linearGradient>
    </defs>
    {cells.map(({ x, advance, index }) => <rect key={index} x={x - advance / 2 - (index === 0 ? 7 : 0)} y={-4}
      width={advance + (index === 0 ? 7 : 0) + (index === cells.length - 1 ? 7 : 0)} height={118} stroke="#fff" strokeWidth={2.1} fill={`url(#${id}-satin)`} />)}
  </>
  const edge = tornEdge([[-9, 0], [width + 9, 0], [width + 9, 110], [-9, 110]], 412, 2.6, 3.3)
  return <>
    <defs>
      <linearGradient id={`${id}-parchment`} x1=".25" y1="0" x2=".1" y2="1">
        <stop stopColor="#f5e8c7" /><stop offset=".52" stopColor="#f4e4bd" /><stop offset="1" stopColor="#ecdaa4" />
      </linearGradient>
    </defs>
    <path d={edge} fill={`url(#${id}-parchment)`} />
    <path d={edge} fill={`url(#${id}-grain)`} opacity=".12" />
    {cells.slice(1).map(({ index, x }) => <path key={index} d={`M${x - 56} 20l3 80 4-46Z`} fill="#a17b34" opacity=".08" />)}
  </>
}

export function FlowerPlateArt({ run }: { run: FlowerRun }) {
  const { preset, cells, id } = run
  const n = preset.number
  return <>
    <PaperPigment id={id} />
    {n === 11 || n === 32 ? <Collage run={run} />
      : n === 39 ? cells.map(({ index, x }) => <g key={index} transform={`translate(${x} 0)`}><Notebook id={id} /></g>)
      : n === 64 ? cells.map(({ index, x }) => <g key={index} transform={`translate(${x} 0)`}>
          <path d={scraps[index % 4]} fill={scrapFills[index % 4]} />
          <path d={scraps[index % 4]} fill={`url(#${id}-grain)`} opacity=".24" />
        </g>)
      : [10, 26, 34, 46].includes(n) ? <Strip run={run} /> : <Medallion run={run} />}
  </>
}
