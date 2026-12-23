import { useId, type CSSProperties, type ReactNode } from 'react'

export const SPECIAL_ENTRANCE_NAMES = ['Kira游动', '旋转开幕', '折叠开幕', '漩涡旋转', '跳转开幕', '斜切'] as const
export type SpecialEntranceName = typeof SPECIAL_ENTRANCE_NAMES[number]

type SpecialEntranceProps = {
  effect: SpecialEntranceName
  /** Elapsed frames / entrance frames (0–1). Use 1 outside the entrance. */
  progress: number
  media: ReactNode
  /** Optional width/height ratios for centered, contain-fitted media. */
  canvasAspect?: number
  mediaAspect?: number
}

const FILL: CSSProperties = { position: 'absolute', inset: 0 }
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const lerp = (from: number, to: number, t: number) => from + (to - from) * t
const ramp = (from: number, to: number, t: number) => clamp((t - from) / (to - from))
const smooth = (from: number, to: number, t: number) => {
  const p = ramp(from, to, t)
  return p * p * (3 - 2 * p)
}
type Curve = readonly (readonly [frame: number, value: number])[]
function at(curve: Curve, frame: number): number {
  for (let i = 1; i < curve.length; i++) {
    const [next, value] = curve[i]
    const [previous, initial] = curve[i - 1]
    if (frame <= next) return lerp(initial, value, ramp(previous, next, frame))
  }
  return curve[curve.length - 1][1]
}

const validAspect = (value: number | undefined, fallback: number) =>
  value != null && Number.isFinite(value) && value > 0 ? value : fallback

function fittedBox(canvasAspect: number, mediaAspect: number) {
  const ratio = mediaAspect / canvasAspect
  const width = Math.min(1, ratio)
  const height = Math.min(1, 1 / ratio)
  return { width, height, x: (1 - width) / 2, y: (1 - height) / 2 }
}
type Box = ReturnType<typeof fittedBox>
type Point = readonly [x: number, y: number]
const polygon = (points: readonly Point[], box: Box) => `polygon(${points.map(([x, y]) =>
  `${((box.x + x * box.width) * 100).toFixed(4)}% ${((box.y + y * box.height) * 100).toFixed(4)}%`).join(', ')})`
const hidden: CSSProperties = { filter: 'opacity(0)' }

// 30 fps landmarks from the native photo and video reels. Distances below are in the fitted media box.
const FOLD_WIDTH: Curve = [[0, 0], [1, .011], [2, .044], [3, .164], [5, .31], [8, .366], [13, .386], [16, .45], [18, .70], [20, .875], [22, .943], [24, .974], [27, .996], [29, 1]]
const ROTATING_GATE_WIDTH: Curve = [[1, 0], [3, .04], [5, .13], [8, .30], [10, .43], [12, .58], [15, .77], [18, .93], [20, .981], [22, 1]]
const ROTATING_GATE_SWEEP: Curve = [[1, .86], [3, .89], [5, .90], [8, .60], [10, .43], [12, .264], [15, .125], [18, .03], [22, 0]]
const ROTATING_GATE_BLUR: Curve = [[1, .020], [8, .015], [12, .012], [16, .007], [20, .004], [26, 0]]
const ROTATING_GATE_ZOOM: Curve = [[1, 2.8], [5, 2.4], [8, 2.1], [12, 1.79], [16, 1.39], [18, 1.24], [20, 1.15], [23, 1.073], [26, 1.024], [29, 1]]
const SLIT_HEIGHT: Curve = [[0, .10], [1, .31], [2, .45], [3, .55], [5, .69], [8, .81], [10, .87], [13, .92], [16, .956], [20, .984], [24, .997], [28, 1]]
const SLASH_RIGHT: Curve = [[1, 0], [2, .013], [3, .027], [5, .103], [7, .24], [8, .368], [9, .56], [10, .899], [11, 1]]
const SLASH_BOTTOM_EDGE: Curve = [[11, 1], [16, .92], [18, .80], [20, .67], [22, .50], [23, .35], [24, .132], [25, .027], [27, 0]]
const SLASH_TOP_EDGE: Curve = [[11, .50], [13, .484], [16, .437], [18, .395], [20, .338], [22, .25], [23, .175], [24, .066], [25, .014], [27, 0]]

function rotatingCurtain(frame: number, box: Box): CSSProperties {
  if (frame <= 1) return hidden
  if (frame >= 22) return {}
  const halfWidth = at(ROTATING_GATE_WIDTH, frame) / 2
  const skew = at(ROTATING_GATE_SWEEP, frame) / 2
  const left = .5 - halfWidth
  const right = .5 + halfWidth
  return { clipPath: polygon([[left + skew, 0], [right + skew, 0], [right - skew, 1], [left - skew, 1]], box) }
}

function diagonalSlash(frame: number, box: Box): CSSProperties {
  if (frame <= 1) return hidden
  if (frame >= 27) return {}
  // First uncover a half-height diagonal band from left to right, then release
  // the remaining corners: top from right to left, bottom from right to left.
  const right = at(SLASH_RIGHT, frame)
  const leftBreak = at(SLASH_BOTTOM_EDGE, frame)
  const top = Math.min(right * .5, at(SLASH_TOP_EDGE, frame))
  return { clipPath: polygon([
    [0, 0], [top * 2, top], [right, top], [right, Math.min(right * .5 + .5, 1)],
    ...(right >= 1 ? [[leftBreak, 1], [leftBreak, leftBreak * .5 + .5]] as const : []),
    [0, .5]
  ], box) }
}

function jumpCurtain(frame: number, box: Box, aspect: number) {
  const height = at(SLIT_HEIGHT, frame)
  const monochrome = frame < 10
  // The portrait reference presents a sideways shot before the frame-10 cut;
  // the wide reference stays upright. Blend the correction for intermediate ratios.
  const turn = monochrome ? 1 - smooth(.75, 1.2, aspect) : 0
  const ratio = aspect ** turn
  const zoomX = at([[0, 1.13], [10, 1.085], [18, 1.044], [23, 1.018], [28, 1]], frame)
  const zoomY = at([[0, .985], [18, .997], [28, 1]], frame)
  const bow = at([[0, .09], [5, .065], [10, .05], [16, .023], [24, .004], [28, 0]], frame)
  const edge = (side: number) => Array.from({ length: 13 }, (_, i) => {
    const x = i / 12 * side + (side < 0 ? 1 : 0)
    return [x, .5 - side * height * (.5 - bow * (2 * x - 1) ** 2)] as const
  })
  const blur = at([[0, .023], [2, .014], [9, .007], [10, .006], [16, .002], [24, 0]], frame)
  return {
    gate: { clipPath: polygon([...edge(1), ...edge(-1)], box) },
    style: {
      transform: `scale(${zoomX}, ${height * zoomY}) rotate(${-90 * turn}deg) scale(${1 / ratio}, ${ratio})`,
      filter: monochrome || blur > 0 ? `${monochrome ? 'grayscale(1) ' : ''}blur(${blur * box.width * 100}cqw)` : undefined
    }
  }
}

const SWIRL_TURN: Curve = [[0, 70], [1, 50], [2, 46], [3, 43], [5, 33], [8, 24], [12, 15], [18, 7], [22, 3], [26, 1], [29, 0]]
const SWIRL_TWIST: Curve = [[0, 4.4], [1, 3.2], [2, 2.25], [3, 1.48], [5, .76], [8, .23], [12, .045], [18, 0]]
const MAP_SIZE = 72
const mirror = (v: number) => 1 - Math.abs(((v % 2 + 2) % 2) - 1)

/** Encode the analytic inverse-sampling vectors as a small RG displacement image, not source pixels. */
function swirlMap(frame: number, box: Box, canvasAspect: number) {
  const turn = at(SWIRL_TURN, frame) * Math.PI / 180
  const twist = at(SWIRL_TWIST, frame)
  const core = Math.min(box.width, box.height / canvasAspect)
  const radius = core * (1.14 - .34 * smooth(0, 4, frame))
  const fullBleed = box.width > .995 && box.height > .995
  const dxs = new Float32Array(MAP_SIZE * MAP_SIZE)
  const dys = new Float32Array(dxs.length)
  let extent = 0
  for (let j = 0, i = 0; j < MAP_SIZE; j++) {
    const y = (j + .5) / MAP_SIZE
    for (let k = 0; k < MAP_SIZE; k++, i++) {
      const x = (k + .5) / MAP_SIZE
      const px = x - .5
      const py = (y - .5) / canvasAspect
      const r = Math.hypot(px, py) / radius
      const a = turn + twist * (1 - smooth(0, 1, r))
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      const sx = .5 + px * cos - py * sin
      const sy = .5 + (px * sin + py * cos) * canvasAspect
      // The native full-frame reference reflects its boundaries as it rotates.
      // Contained media instead keeps its transparent margins as the picture turns.
      dxs[i] = (fullBleed ? mirror(sx) : sx) - x
      dys[i] = (fullBleed ? mirror(sy) : sy) - y
      extent = Math.max(extent, Math.abs(dxs[i]), Math.abs(dys[i]))
    }
  }
  const scale = 2 * Math.max(extent, .001)
  // A top-down 24-bit BMP has no compression or asynchronous canvas step.
  const stride = Math.ceil(MAP_SIZE * 3 / 4) * 4
  const bytes = new Uint8Array(54 + stride * MAP_SIZE)
  const header = new DataView(bytes.buffer)
  header.setUint16(0, 0x4d42, true)
  header.setUint32(2, bytes.length, true)
  header.setUint32(10, 54, true)
  header.setUint32(14, 40, true)
  header.setInt32(18, MAP_SIZE, true)
  header.setInt32(22, -MAP_SIZE, true)
  header.setUint16(26, 1, true)
  header.setUint16(28, 24, true)
  for (let j = 0, i = 0; j < MAP_SIZE; j++) {
    for (let k = 0; k < MAP_SIZE; k++, i++) {
      const offset = 54 + j * stride + k * 3
      bytes[offset + 1] = Math.round(clamp(.5 + dys[i] / scale) * 255)
      bytes[offset + 2] = Math.round(clamp(.5 + dxs[i] / scale) * 255)
    }
  }
  return { href: `data:image/bmp;base64,${btoa(String.fromCharCode(...bytes))}`, scale }
}

function SwirlFilter({ id, frame, box, canvasAspect }: { id: string; frame: number; box: Box; canvasAspect: number }) {
  const { href, scale } = swirlMap(frame, box, canvasAspect)
  return <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
    <defs>
      <filter id={id} x="0" y="0" width="1" height="1" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
        <feImage href={href} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="vectors" />
        <feDisplacementMap in="SourceGraphic" in2="vectors" scale={scale} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  </svg>
}

const KIRA_ALPHA: Curve = [[0, 0], [7, 0], [8, .02], [9, .095], [10, .24], [12, .58], [14, .77], [17, .94], [20, 1]]
const KIRA_GLINT: Curve = [[0, 0], [2, .15], [4, .63], [7, .83], [9, 1], [12, .92], [18, .57], [22, .27], [26, .025], [28, 0]]
const KIRA_HEAD_X: Curve = [[0, -.09], [3, .10], [5, .25], [8, .41], [10, .49], [13, .76], [17, 1.09], [24, 1.37]]
const KIRA_HEAD_Y: Curve = [[0, .48], [4, .40], [6, .37], [9, .43], [12, .53], [15, .54], [24, .47]]

const glints = (() => {
  let state = 24917
  const random = () => (state = state * 48271 % 2147483647) / 2147483647
  const spread = () => (random() + random() + random() - 1.5) / 1.5
  return Array.from({ length: 390 }, (_, i) => ({
    born: 1.75 + 16.25 * random() ** 1.55,
    life: 4 + 13 * random(), dx: spread(), dy: spread(), drift: spread(),
    radius: .12 + .63 * random() ** 3, phase: random() * 2 * Math.PI,
    halo: i % 5 === 0, star: i % 31 === 0,
    color: ['#fff6d3', '#f9e69e', '#d2dc82', '#fffce9', '#efc489'][i % 5]
  }))
})()

function GoldTrail({ id, frame, box, aspect }: { id: string; frame: number; box: Box; aspect: number }) {
  const gain = at(KIRA_GLINT, frame)
  if (gain <= 0) return null
  const h = 100 / aspect
  const w = 100 * box.width
  const x = (position: number) => 100 * box.x + position * w
  const y = (position: number) => h * (box.y + position * box.height) - 2.2
  const headX = x(at(KIRA_HEAD_X, frame))
  const headY = y(at(KIRA_HEAD_Y, frame))
  const broadGlow = smooth(6, 10, frame)
  return <svg aria-hidden="true" viewBox={`0 0 100 ${h}`} preserveAspectRatio="none"
    style={{ ...FILL, width: '100%', height: '100%', pointerEvents: 'none' }}>
    <defs>
      <radialGradient id={id}>
        <stop offset="0" stopColor="#fff8b8" stopOpacity=".72" />
        <stop offset=".34" stopColor="#ead675" stopOpacity=".27" />
        <stop offset="1" stopColor="#c5b44d" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx={headX - w * .1} cy={headY} rx={w * (.27 + .16 * broadGlow)} ry={w * (.145 + .10 * broadGlow)} fill={`url(#${id})`} opacity={gain * .85} />
    <ellipse cx={headX} cy={headY} rx={w * .097} ry={w * .085} fill={`url(#${id})`} opacity={gain * .98} />
    {glints.map(({ born, life, dx, dy, drift, radius, phase, halo, star, color }, i) => {
      const age = (frame - born) / life
      if (age <= 0 || age >= 1) return null
      const cx = x(at(KIRA_HEAD_X, born) + .27 * dx + .085 * age * drift)
      const cy = y(at(KIRA_HEAD_Y, born)) + w * (dy * (.075 + born * .006) + age * drift * .079)
      const pulse = .66 + .34 * Math.sin(frame * 1.2 + phase)
      const opacity = gain * Math.sin(Math.PI * age) ** .61 * pulse
      const r = radius * box.width * (star ? 1.5 : 1)
      return <g key={i} opacity={opacity}>
        {halo || star ? <circle cx={cx} cy={cy} r={r * 6} fill={`url(#${id})`} /> : null}
        <circle cx={cx} cy={cy} r={r} fill={color} />
        {star ? <path d={`M ${cx - r * 2.9} ${cy} h ${r * 5.8} M ${cx} ${cy - r * 2.35} v ${r * 4.7}`} stroke={color} strokeWidth={r * .4} /> : null}
      </g>
    })}
  </svg>
}

/** Cloud-calibrated approximations. A single live media subtree stays mounted across frames. */
export function SpecialEntrance({ effect, progress, media, canvasAspect, mediaAspect }: SpecialEntranceProps) {
  const id = `special-entrance-${useId().replace(/[^\w-]/g, '_')}`
  const frame = clamp(Number.isNaN(progress) ? 1 : progress) * 30
  const canvas = validAspect(canvasAspect, 9 / 16)
  const aspect = validAspect(mediaAspect, canvas)
  const box = fittedBox(canvas, aspect)
  let gate: CSSProperties = {}
  let style: CSSProperties = {}
  let decor: ReactNode

  switch (effect) {
    case 'Kira游动':
      if (frame < 28) {
        const exposure = at([[0, .86], [11, .86], [14, .94], [21, 1.20], [27, 1]], frame)
        const blur = at([[0, .009], [10, .009], [18, .0035], [26, 0]], frame)
        style = { filter: `opacity(${at(KIRA_ALPHA, frame)}) brightness(${exposure}) blur(${blur * 100 * box.width}cqw)` }
        decor = <GoldTrail id={`${id}-glow`} frame={frame} box={box} aspect={canvas} />
      }
      break
    case '旋转开幕':
      gate = rotatingCurtain(frame, box)
      if (frame > 1 && frame < 29) {
        // Keep the gate at the fitted bounds while the shot behind it zooms out.
        gate.overflow = 'hidden'
        if (frame >= 22) gate.clipPath = polygon([[0, 0], [1, 0], [1, 1], [0, 1]], box)
        const blur = at(ROTATING_GATE_BLUR, frame)
        style = {
          transform: `scale(${at(ROTATING_GATE_ZOOM, frame)})`,
          filter: blur ? `blur(${blur * box.width * 100}cqw)` : undefined
        }
      }
      break
    case '折叠开幕': {
      const width = at(FOLD_WIDTH, frame)
      const inset = (1 - width * box.width) * 50
      gate = width <= 0 ? hidden : width < 1 ? { clipPath: `inset(0 ${inset}% 0 ${inset}%)` } : {}
      break
    }
    case '漩涡旋转':
      if (frame < 29) {
        style = { filter: `url(#${id})` }
        decor = <SwirlFilter id={id} frame={frame} box={box} canvasAspect={canvas} />
      }
      break
    case '跳转开幕':
      if (frame < 28) ({ gate, style } = jumpCurtain(frame, box, aspect))
      break
    case '斜切':
      gate = diagonalSlash(frame, box)
      break
  }

  // The wrapper establishes the local width for blur radii, regardless of the preview viewport.
  return <div style={{ ...FILL, containerType: 'inline-size', ...gate }}>
    <div style={{ ...FILL, ...style }}>{media}</div>
    {decor}
  </div>
}
