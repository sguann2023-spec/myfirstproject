import { Fragment } from 'react'
import type { PersonRecipe, PersonSample } from './recipe'
import { HEART, drawing, envelope, frame, key, media, unit, type Key } from './people-art'
import { indices, wave } from './visual'

function localFilter(s: PersonSample, kind: 'mosaic' | 'smear' | 'cartoon') {
  const { width, height } = s
  const zoom = unit(s)
  if (!(zoom > 0 && s.strength > 0)) return null
  const group = `transform="translate(${width * s.x} ${height * s.y}) scale(${zoom})"`
  let mapping: string
  let reach: number
  if (kind === 'mosaic') {
    // The two repeating ramps average to the offset from each pixel to the
    // centre of its cell. The flat neutral plate leaves the rest untouched.
    const cell = 20.5
    reach = cell * 2
    const ramp = (id: string, colorA: string, colorB: string) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${id === 'x' ? cell : 0}" y2="${id === 'y' ? cell : 0}" spreadMethod="repeat"><stop stop-color="${colorA}"/><stop offset="1" stop-color="${colorB}"/></linearGradient>`
    const shape = 'd="M-50 -16H49V35L33 67H-29L-50 39Z"'
    mapping = `<defs>${ramp('x', '#ff8000', '#008000')}${ramp('y', '#80ff00', '#800000')}</defs><path ${shape} fill="url(#x)"/><path ${shape} fill="url(#y)" opacity=".5"/>`
  } else if (kind === 'smear') {
    // Only the shallow strip over the eyes ripples, never the full image.
    reach = 195
    mapping = `<g transform="translate(0 10) rotate(4)">${indices(28).map((i) => {
      const u = (i - 13.5) / 14
      const half = 49 * Math.sqrt(1 - u * u * 0.66)
      const dx = 128 + 106 * Math.sin(6 * u + 0.65 * wave(s.time, 0.7))
      const dy = 128 + 17 * Math.cos(5 * u + 0.5 * wave(s.time, 0.83))
      return `<rect x="${-half}" width="${half * 2}" y="${i - 14}" height="1.4" fill="rgb(${Math.round(dx)},${Math.round(dy)},0)"/>`
    }).join('')}</g>`
  } else {
    reach = 28
    // A gentle wider crown, expanded eye sockets and slightly pinched jaw.
    const patches = [[0, 4, 109, 119, 0.075], [-17, 18, 21, 17, 0.65], [17, 18, 21, 17, 0.65], [0, 48, 42, 31, -0.12]]
    const ramps = patches.map(([, , w, h, amount], i) => {
      const red = Math.round(128 + Math.min(127, 255 * w * amount / reach))
      const green = Math.round(128 + Math.min(127, 255 * h * amount / reach))
      return `<linearGradient id="h${i}"><stop stop-color="rgb(${red},128,0)"/><stop offset="1" stop-color="rgb(${256 - red},128,0)"/></linearGradient><linearGradient id="v${i}" x2="0" y2="1"><stop stop-color="rgb(128,${green},0)"/><stop offset="1" stop-color="rgb(128,${256 - green},0)"/></linearGradient>`
    }).join('')
    mapping = `<defs>${ramps}<radialGradient id="edge"><stop offset=".35" stop-color="white"/><stop offset="1" stop-color="black"/></radialGradient><mask id="soft"><circle r="1" fill="url(#edge)"/></mask></defs>${patches.map(([x, y, w, h], i) => `<g transform="translate(${x} ${y}) scale(${w} ${h})"><g mask="url(#soft)"><circle r="1" fill="url(#h${i})"/><circle r="1" opacity=".5" fill="url(#v${i})"/></g></g>`).join('')}`
  }
  const svg = `<rect width="100%" height="100%" fill="#808000"/><g ${group}>${mapping}</g>`
  return media(s, <>
    <feImage x={0} y={0} width={width} height={height} href={drawing(width, height, svg)} preserveAspectRatio="none" result="field" />
    <feDisplacementMap in="SourceGraphic" in2="field" xChannelSelector="R" yChannelSelector="G" scale={reach * zoom * s.strength} />
  </>)
}

type Bubble = { x: number; y: number; radius: number; angle: number; opacity: number }

function bubbles(s: PersonSample): Bubble[] {
  const t = frame(s)
  const u = Math.min(s.width, s.height) / 720
  // Positions are screen-relative, while the cropped face follows the anchor.
  const specs: [number, number, number, number, number, Key[], Key[]][] = [
    [-9, -1, 15, 22, 100, [[0, 68], [14, 92]], [[0, 236], [18, 181]]],
    [-8, 0, 18, 25, 64, [[0, 571], [25, 584]], [[0, 52], [25, -68]]],
    [-8, 0, 77, 84, 63, [[0, 622], [13, 613], [31, 639], [53, 687], [71, 654], [85, 628]], [[0, 864], [18, 802], [58, 601], [84, 546]]],
    [16, 23, 96, 102, 108, [[17, 242], [44, 258], [58, 257], [74, 219], [90, 207]], [[17, 1099], [34, 1073], [53, 1001], [90, 822]]],
    [13, 20, 96, 102, 64, [[15, 514], [43, 562], [56, 559], [85, 505]], [[13, 1342], [39, 1270], [55, 1203], [90, 1046]]],
    [36, 43, 96, 102, 91, [[37, 84], [56, 117], [67, 115], [89, 78]], [[37, 667], [47, 655], [59, 618], [89, 430]]],
    [50, 57, 96, 102, 68, [[50, 602], [78, 616], [89, 607]], [[50, 392], [66, 369], [89, 249]]]
  ]
  return specs.map(([on, full, hold, off, radius, xs, ys], i) => {
    const pop = envelope(t, on, full, hold, off)
    return {
      x: key(t, xs) * s.width / 720, y: key(t, ys) * s.height / 1280,
      radius: u * radius * (pop + 0.12 * Math.sin(pop * Math.PI)), angle: 6 * wave(s.time, 0.42, i * 0.21), opacity: pop
    }
  }).filter(({ radius }) => radius > 1)
}

function BubbleFaces(s: PersonSample) {
  const { width, height, strength } = s
  const size = unit(s)
  if (!(size > 0 && strength > 0)) return null
  const active = bubbles(s)
  // Move the source face to each destination first, then magnify it locally
  // with a two-channel affine displacement map. No reference frame pixels.
  return media(s, <>
    <feComponentTransfer in="SourceGraphic" result="graded">
      <feFuncR type="table" tableValues="0 .16 .55 .82 1" />
      <feFuncG type="table" tableValues="0 .15 .5 .74 .98" />
      <feFuncB type="table" tableValues=".055 .32 .6 .84 1" />
    </feComponentTransfer>
    <feComposite in="graded" in2="SourceGraphic" operator="arithmetic" k2={strength} k3={1 - strength} result="base" />
    {active.map(({ x, y, radius, angle, opacity }, i) => {
      const half = Math.ceil(radius * 1.38)
      const len = half * 2
      const sx = Math.max(0, 1 - 44 * size / radius)
      const sy = Math.max(0, 1 - 48 * size / radius)
      const bounds = { x: x - half, y: y - half, width: len, height: len }
      const field = `<defs><linearGradient id="x"><stop stop-color="rgb(${128 + Math.floor(127 * sx)},128,0)"/><stop offset="1" stop-color="rgb(${128 - Math.floor(127 * sx)},128,0)"/></linearGradient><linearGradient id="y" x2="0" y2="1"><stop stop-color="rgb(128,${128 + Math.floor(127 * sy)},0)"/><stop offset="1" stop-color="rgb(128,${128 - Math.floor(127 * sy)},0)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#x)"/><rect width="100%" height="100%" fill="url(#y)" opacity=".5"/>`
      const transform = `translate(${half} ${half}) rotate(${angle}) scale(${radius / 50})`
      const shape = `<path d="${HEART}" transform="${transform}" fill="#fff" opacity="${opacity * strength}"/>`
      const rim = `<g transform="${transform}" opacity="${opacity * strength}"><path d="${HEART}" stroke="white" stroke-width="19" opacity=".58" fill="none"/><path d="${HEART}" stroke="white" stroke-width="10" fill="#ffdbd0" fill-opacity=".2"/></g>`
      return <Fragment key={i}>
        <feOffset in="SourceGraphic" dx={x - s.x * width} dy={y - s.y * height - 26 * size} result={`moved${i}`} />
        <feImage {...bounds} href={drawing(len, len, field)} result={`map${i}`} />
        <feDisplacementMap {...bounds} in={`moved${i}`} in2={`map${i}`} xChannelSelector="R" yChannelSelector="G" scale={len * 2} result={`expanded${i}`} />
        <feImage {...bounds} href={drawing(len, len, shape)} result={`shape${i}`} />
        <feComposite in={`expanded${i}`} in2={`shape${i}`} operator="in" result={`cutout${i}`} />
        <feComposite in={`cutout${i}`} in2={i ? `stack${i - 1}` : 'base'} operator="over" result={`inside${i}`} />
        <feImage {...bounds} href={drawing(len, len, rim)} result={`rim${i}`} />
        <feGaussianBlur {...bounds} in={`rim${i}`} stdDeviation={radius * 0.048} result={`soft${i}`} />
        <feComposite in={`soft${i}`} in2={`inside${i}`} operator="over" result={`stack${i}`} />
      </Fragment>
    })}
  </>)
}

export const sourceEffects: Record<string, PersonRecipe> = {
  爱心泡泡: { english: 'Heart bubbles', tags: ['floating', 'love', 'face cutouts'], anchor: 'face', filter: BubbleFaces },
  卡通脸: { english: 'Cartoon face', tags: ['warp', 'big eyes'], anchor: 'face', filter: (s) => localFilter(s, 'cartoon') },
  局部马赛克: { english: 'Face mosaic', tags: ['pixelate', 'censor'], anchor: 'face', filter: (s) => localFilter(s, 'mosaic') },
  局部扭曲: { english: 'Eye distortion', tags: ['warp', 'smear'], anchor: 'face', filter: (s) => localFilter(s, 'smear') }
}
