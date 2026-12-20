import type { MotionPreset } from './basic'
import type { CombinedMotion } from './combined'

type Scatter = {
  kind: 'scatter'
  path: 'gather' | 'jump' | 'fly' | 'rise' | 'fall' | 'flicker'
  horizontal: number
  vertical: number
  turn: number
  seed: number
  direction?: -1 | 1
  blur?: number
}

type Orbit = {
  kind: 'orbit'
  path: 'ring' | 'slide' | 'spiral' | 'somersault' | 'flip'
  horizontal: number
  vertical: number
  turns: number
  direction?: -1 | 1
}

type Trail = {
  kind: 'trail'
  x: number
  y: number
  scale?: number
  count: number
  blur: number
  colors?: readonly string[]
  mode?: 'shadow' | 'outline' | 'slice' | 'streak'
}

type Light = {
  kind: 'light'
  mode: 'bloom' | 'scan' | 'flash' | 'rays' | 'engrave' | 'edge'
  color: string
  spread: number
  power: number
}

type Layout = {
  kind: 'layout'
  motion: 'plate' | 'horizontal' | 'vertical' | 'rows' | 'emphasis'
  rows: number
  outline?: boolean
  glow?: boolean
  direction?: -1 | 1
}

type Outline = {
  kind: 'outline'
  mode: 'fill' | 'bounce' | 'double'
  weight: number
  color?: string
}

type Code = {
  kind: 'code'
  mode: 'noise' | 'typing' | 'countdown' | 'font'
  seed: number
}

type Texture = {
  kind: 'texture'
  surface: 'ink' | 'dust' | 'drip' | 'distort' | 'ripple' | 'lens' | 'vortex'
         | 'spray' | 'graffiti' | 'chalk' | 'paper' | 'scribble' | 'circles'
  depth: number
  detail: number
  color?: string
  seed: number
}

type Glitch = {
  kind: 'glitch'
  mode: 'flash' | 'rgb' | 'shake' | 'signal' | 'vhs'
  depth: number
  seed: number
}

type Fold = {
  kind: 'fold'
  shape: 'accordion' | 'cylinder' | 'page' | 'space'
  axis: 'x' | 'y'
  sections: number
  depth: number
  direction?: -1 | 1
}

type Particles = {
  kind: 'particles'
  behavior: 'sweep' | 'fall' | 'burst' | 'float' | 'fountain'
  shape: 'spark' | 'snow' | 'dust' | 'shard' | 'bubble' | 'confetti'
  color: string
  count: number
  speed: number
  seed: number
  glow?: number
}

type Prop = {
  kind: 'prop'
  asset: 'star' | 'heart' | 'note' | 'sticky' | 'hat' | 'firework' | 'cursor' | 'megaphone'
       | 'rabbit' | 'snow' | 'car' | 'candy' | 'tree' | 'ghost' | 'bag' | 'alarm' | 'loading'
  size: number
  height: number
  speed: number
  color?: string
}

type Energy = {
  kind: 'energy'
  mode: 'arc' | 'bolt' | 'flame'
  colors: readonly [string, string, ...string[]]
  size: number
  seed: number
}

export type GraphicMotion = Scatter | Orbit | Trail | Light | Layout | Outline | Code | Texture | Glitch | Fold | Particles | Prop | Energy
type AdvancedMotion = CombinedMotion | GraphicMotion

export const ADVANCED_TEXT_ANIMATIONS = [
  // 字群聚散与随机轨迹
  {
    id: 'in-ref11', category: 'in', name_zh: '向右集合', name_en: 'Gather right in',
    effect_id: '1661186', unit: 'char', duration_ms: 615,
    motion: { kind: 'scatter', path: 'gather', horizontal: 3.3, vertical: .25, turn: 3, seed: 11, direction: -1 }
  },
  {
    id: 'in-ref48', category: 'in', name_zh: '随机弹跳', name_en: 'Random bounce in',
    effect_id: '1644321', unit: 'char', duration_ms: 640,
    motion: { kind: 'scatter', path: 'jump', horizontal: .42, vertical: 1.28, turn: 10, seed: 48 }
  },
  {
    id: 'in-ref83', category: 'in', name_zh: '汇聚', name_en: 'Converge',
    effect_id: '5529369', unit: 'char', duration_ms: 585,
    motion: { kind: 'scatter', path: 'gather', horizontal: 1.85, vertical: 1.06, turn: 38, seed: 83, blur: .16 }
  },
  {
    id: 'in-ref109', category: 'in', name_zh: '闪烁集合', name_en: 'Flicker gather in',
    effect_id: '20805754', unit: 'char', duration_ms: 645,
    motion: { kind: 'scatter', path: 'flicker', horizontal: 1.52, vertical: .52, turn: 6, seed: 109 }
  },
  {
    id: 'in-ref111', category: 'in', name_zh: '随机上升', name_en: 'Random rise',
    effect_id: '13720553', unit: 'char', duration_ms: 640,
    motion: { kind: 'scatter', path: 'rise', horizontal: .22, vertical: .94, turn: 2, seed: 111 }
  },
  {
    id: 'in-ref115', category: 'in', name_zh: '随机落下', name_en: 'Random fall',
    effect_id: '13416707', unit: 'char', duration_ms: 630,
    motion: { kind: 'scatter', path: 'fall', horizontal: .23, vertical: .96, turn: 2, seed: 115 }
  },
  {
    id: 'in-ref116', category: 'in', name_zh: '随机集合', name_en: 'Random gather',
    effect_id: '12416139', unit: 'char', duration_ms: 630,
    motion: { kind: 'scatter', path: 'gather', horizontal: 1.48, vertical: 1.54, turn: 71, seed: 116 }
  },
  {
    id: 'out-ref134', category: 'out', name_zh: '向左解散', name_en: 'Scatter left out',
    effect_id: '1674332', unit: 'char', duration_ms: 580,
    motion: { kind: 'scatter', path: 'gather', horizontal: 3.2, vertical: .25, turn: 3, seed: 34, direction: -1 }
  },
  {
    id: 'out-ref200', category: 'out', name_zh: '随机弹跳', name_en: 'Random bounce out',
    effect_id: '1644665', unit: 'char', duration_ms: 650,
    motion: { kind: 'scatter', path: 'jump', horizontal: .50, vertical: 1.48, turn: 49, seed: 68 }
  },
  {
    id: 'out-ref165', category: 'out', name_zh: '随机飞出', name_en: 'Random fly out',
    effect_id: '1644644', unit: 'char', duration_ms: 620,
    motion: { kind: 'scatter', path: 'fly', horizontal: 2.2, vertical: 1.56, turn: 65, seed: 165 }
  },
  {
    id: 'out-ref199', category: 'out', name_zh: '闪烁散开', name_en: 'Flicker scatter out',
    effect_id: '20860262', unit: 'char', duration_ms: 600,
    motion: { kind: 'scatter', path: 'flicker', horizontal: 1.28, vertical: .54, turn: 7, seed: 199 }
  },
  {
    id: 'loop-ref265', category: 'loop', name_zh: '随机弹跳', name_en: 'Random bouncing letters',
    effect_id: '1644538', unit: 'char', duration_ms: 680,
    motion: { kind: 'scatter', path: 'jump', horizontal: .13, vertical: .66, turn: 6, seed: 265 }
  },
  {
    id: 'in-random-fly', category: 'in', name_zh: '随机飞入', name_en: 'Random fly in',
    effect_id: '1644309', unit: 'char', duration_ms: 640,
    motion: { kind: 'scatter', path: 'fly', horizontal: 2.35, vertical: 1.85, turn: 90, seed: 49, blur: .12 }
  },
  {
    id: 'in-random-bounce-ii', category: 'in', name_zh: '随机弹跳 II', name_en: 'Random bounce II in',
    effect_id: '3241034', unit: 'char', duration_ms: 660,
    motion: { kind: 'scatter', path: 'jump', horizontal: 1.12, vertical: 1.58, turn: 78, seed: 134, blur: .085 }
  },
  {
    id: 'out-random-bounce-ii', category: 'out', name_zh: '随机弹跳 II', name_en: 'Random bounce II out',
    effect_id: '3241116', unit: 'char', duration_ms: 665,
    motion: { kind: 'scatter', path: 'jump', horizontal: 1.42, vertical: 1.76, turn: 85, seed: 201, blur: .13 }
  },

  // 轨道与透视运动
  {
    id: 'in-ref44', category: 'in', name_zh: '翻动', name_en: 'Turn letters in',
    effect_id: '32283659', unit: 'char', duration_ms: 555,
    motion: { kind: 'orbit', path: 'flip', horizontal: .19, vertical: .025, turns: .27, direction: -1 }
  },
  {
    id: 'in-ref90', category: 'in', name_zh: '环绕滑入', name_en: 'Orbit slide in',
    effect_id: '19562189', unit: 'char', duration_ms: 655,
    motion: { kind: 'orbit', path: 'slide', horizontal: 2.26, vertical: .88, turns: .55, direction: 1 }
  },
  {
    id: 'in-ref93', category: 'in', name_zh: '空翻', name_en: 'Somersault in',
    effect_id: '1644306', unit: 'char', duration_ms: 690,
    motion: { kind: 'orbit', path: 'somersault', horizontal: .24, vertical: -2.38, turns: .92, direction: 1 }
  },
  {
    id: 'in-ref99', category: 'in', name_zh: '螺旋上升', name_en: 'Spiral up in',
    effect_id: '1644278', unit: 'char', duration_ms: 675,
    motion: { kind: 'orbit', path: 'spiral', horizontal: 1.10, vertical: 1.65, turns: .87, direction: 1 }
  },
  {
    id: 'out-ref160', category: 'out', name_zh: '翻动', name_en: 'Turn letters out',
    effect_id: '32283993', unit: 'char', duration_ms: 540,
    motion: { kind: 'orbit', path: 'flip', horizontal: .17, vertical: .027, turns: .27, direction: 1 }
  },
  {
    id: 'out-ref193', category: 'out', name_zh: '环绕滑出', name_en: 'Orbit slide out',
    effect_id: '19562193', unit: 'char', duration_ms: 650,
    motion: { kind: 'orbit', path: 'slide', horizontal: 2.45, vertical: .85, turns: .57, direction: -1 }
  },
  {
    id: 'out-ref194', category: 'out', name_zh: '空翻', name_en: 'Somersault out',
    effect_id: '1644641', unit: 'char', duration_ms: 690,
    motion: { kind: 'orbit', path: 'somersault', horizontal: .24, vertical: -2.46, turns: .92, direction: -1 }
  },
  {
    id: 'out-ref195', category: 'out', name_zh: '螺旋下降', name_en: 'Spiral down out',
    effect_id: '1644640', unit: 'char', duration_ms: 665,
    motion: { kind: 'orbit', path: 'spiral', horizontal: 1.15, vertical: 1.85, turns: .88, direction: 1 }
  },
  {
    id: 'loop-orbit', category: 'loop', name_zh: '环绕', name_en: 'Orbit',
    effect_id: '1644542', unit: 'char', duration_ms: 720,
    motion: { kind: 'orbit', path: 'slide', horizontal: .56, vertical: .58, turns: 1, direction: 1 }
  },
  {
    id: 'loop-circular-roll', category: 'loop', name_zh: '环形滚动', name_en: 'Circular roll',
    effect_id: '7564487', unit: 'char', duration_ms: 1340,
    motion: { kind: 'orbit', path: 'ring', horizontal: 1.3, vertical: 1.33, turns: 1, direction: 1 }
  },
  {
    id: 'loop-orbit-ii', category: 'loop', name_zh: '环绕 II', name_en: 'Orbit II',
    effect_id: '3240866', unit: 'char', duration_ms: 825,
    motion: { kind: 'orbit', path: 'slide', horizontal: 1.27, vertical: 1.05, turns: 1, direction: -1 }
  },

  // 重影与通道拖尾
  {
    id: 'in-ref25', category: 'in', name_zh: '拖尾', name_en: 'Trail in',
    effect_id: '15259479', unit: 'block', duration_ms: 620,
    motion: { kind: 'trail', x: -.17, y: .09, scale: -.44, count: 5, blur: .015, mode: 'outline' }
  },
  {
    id: 'in-ref56', category: 'in', name_zh: '叠影并入', name_en: 'Merge shadows in',
    effect_id: '19101418', unit: 'block', duration_ms: 630,
    motion: { kind: 'trail', x: -2.05, y: .07, scale: -.16, count: 5, blur: .22, mode: 'shadow' }
  },
  {
    id: 'out-ref145', category: 'out', name_zh: '拖尾', name_en: 'Trail out',
    effect_id: '15260277', unit: 'block', duration_ms: 600,
    motion: { kind: 'trail', x: .13, y: -.04, scale: .31, count: 6, blur: .022, mode: 'outline' }
  },
  {
    id: 'out-ref168', category: 'out', name_zh: '叠影并出', name_en: 'Merge shadows out',
    effect_id: '19101496', unit: 'block', duration_ms: 625,
    motion: { kind: 'trail', x: 2.18, y: -.07, scale: -.18, count: 5, blur: .25, mode: 'shadow' }
  },
  {
    id: 'loop-ref227', category: 'loop', name_zh: '蓝黄滑动', name_en: 'Blue yellow slide',
    effect_id: '77383265', unit: 'block', duration_ms: 760,
    motion: { kind: 'trail', x: .99, y: .025, scale: .035, count: 3, blur: .009, mode: 'outline', colors: ['#f6c736', '#456ceb', '#ffdf39'] }
  },
  {
    id: 'loop-ref256', category: 'loop', name_zh: '渐变拖尾', name_en: 'Gradient trails',
    effect_id: '32282151', unit: 'block', duration_ms: 795,
    motion: { kind: 'trail', x: -.62, y: .054, scale: .14, count: 5, blur: .11, colors: ['#ff5b34', '#ff9762', '#de5cbd', '#8b27ec', '#712eff'], mode: 'shadow' }
  },
  {
    id: 'loop-ref264', category: 'loop', name_zh: '错位', name_en: 'Offset letters',
    effect_id: '15140783', unit: 'block', duration_ms: 555,
    motion: { kind: 'trail', x: .19, y: .085, count: 3, blur: .022, mode: 'slice' }
  },
  {
    id: 'in-overlap-up', category: 'in', name_zh: '向上重叠', name_en: 'Overlap upwards',
    effect_id: '1639676', unit: 'block', duration_ms: 630,
    motion: { kind: 'trail', x: .017, y: .73, count: 6, blur: .055, mode: 'shadow' }
  },
  {
    id: 'in-chromatic-trail', category: 'in', name_zh: '色散拖影', name_en: 'Chromatic trail',
    effect_id: '48159236', unit: 'block', duration_ms: 670,
    motion: { kind: 'trail', x: -.68, y: .24, scale: .18, count: 6, blur: .12, mode: 'shadow', colors: ['#ef66eb', '#49fff6', '#74fb47', '#ffdc87', '#5d5aff'] }
  },
  {
    id: 'out-ghost-letters', category: 'out', name_zh: '逐字虚影', name_en: 'Ghost letters out',
    effect_id: '1644657', unit: 'char', duration_ms: 665,
    motion: { kind: 'glyphs', stagger: .17, order: 'reverse', tracks: {scale: [1, 1.22, 1.34, 1.57, 1.75], x: [0, -.014, -.056, -.145, -.22], blur: [0, .010, .072, .12, .22], opacity: [1, .83, .49, .13, 0]} }
  },
  {
    id: 'loop-shadow-jitter-ii', category: 'loop', name_zh: '投影颤抖 II', name_en: 'Shadow tremble II',
    effect_id: '1599696', unit: 'block', duration_ms: 520,
    motion: { kind: 'trail', x: .42, y: .23, scale: .07, count: 6, blur: .021, mode: 'slice' }
  },
  {
    id: 'loop-image-overlay', category: 'loop', name_zh: '影像叠加', name_en: 'Image overlap',
    effect_id: '8882439', unit: 'block', duration_ms: 690,
    motion: { kind: 'trail', x: .37, y: .29, scale: .31, count: 3, blur: .055, mode: 'shadow' }
  },
  {
    id: 'loop-shadow-jitter', category: 'loop', name_zh: '投影颤抖', name_en: 'Shadow tremble',
    effect_id: '1599698', unit: 'block', duration_ms: 540,
    motion: { kind: 'trail', x: .14, y: .28, count: 4, blur: .036, mode: 'outline' }
  },

  // 霓光与扫描高光
  {
    id: 'in-ref55', category: 'in', name_zh: '发光闪入', name_en: 'Flash glow in',
    effect_id: '32278776', unit: 'block', duration_ms: 620,
    motion: { kind: 'light', mode: 'flash', color: '#e1ecff', spread: 1.15, power: 1.0 }
  },
  {
    id: 'in-ref80', category: 'in', name_zh: '模糊发光', name_en: 'Blurred glow in',
    effect_id: '29690460', unit: 'block', duration_ms: 650,
    motion: { kind: 'light', mode: 'bloom', color: '#f0f3ff', spread: 1.93, power: 1.40 }
  },
  {
    id: 'in-ref103', category: 'in', name_zh: '辉光扫描', name_en: 'Glow scan in',
    effect_id: '36927710', unit: 'block', duration_ms: 695,
    motion: { kind: 'light', mode: 'scan', color: '#ffdf8c', spread: 2.43, power: 1.33 }
  },
  {
    id: 'out-ref167', category: 'out', name_zh: '发光闪出', name_en: 'Flash glow out',
    effect_id: '32281161', unit: 'block', duration_ms: 620,
    motion: { kind: 'light', mode: 'flash', color: '#e6efff', spread: 1.29, power: 1.12 }
  },
  {
    id: 'out-ref188', category: 'out', name_zh: '模糊发光', name_en: 'Blurred glow out',
    effect_id: '29690520', unit: 'block', duration_ms: 655,
    motion: { kind: 'light', mode: 'bloom', color: '#f8f8ff', spread: 2.20, power: 1.33 }
  },
  {
    id: 'loop-ref216', category: 'loop', name_zh: '扫光', name_en: 'Sweep highlight',
    effect_id: '1520868', unit: 'block', duration_ms: 910,
    motion: { kind: 'light', mode: 'scan', color: '#f5f4ff', spread: .79, power: .63 }
  },
  {
    id: 'loop-ref252', category: 'loop', name_zh: '文字泛光', name_en: 'Text light rays',
    effect_id: '3740251', unit: 'block', duration_ms: 810,
    motion: { kind: 'light', mode: 'rays', color: '#eef3ff', spread: 2.41, power: 1.16 }
  },
  {
    id: 'loop-ref254', category: 'loop', name_zh: '流光', name_en: 'Traveling glow',
    effect_id: '7776353', unit: 'block', duration_ms: 850,
    motion: { kind: 'light', mode: 'scan', color: '#fff995', spread: 1.49, power: 1.31 }
  },
  {
    id: 'in-glow-spread', category: 'in', name_zh: '流光扩散', name_en: 'Light spreads',
    effect_id: '35505526', unit: 'block', duration_ms: 740,
    motion: { kind: 'light', mode: 'engrave', color: '#fff5c0', spread: 2.50, power: 1.36 }
  },
  {
    id: 'in-amber-glow', category: 'in', name_zh: '辉光', name_en: 'Amber glow',
    effect_id: '18786330', unit: 'block', duration_ms: 650,
    motion: { kind: 'light', mode: 'rays', color: '#ff9c4d', spread: 1.53, power: 1.04 }
  },
  {
    id: 'loop-edge-strobe', category: 'loop', name_zh: '频闪边框', name_en: 'Edge strobe',
    effect_id: '32284883', unit: 'block', duration_ms: 435,
    motion: { kind: 'light', mode: 'edge', color: '#edf1ff', spread: .59, power: .97 }
  },

  // 排版与滚动
  {
    id: 'in-ref97', category: 'in', name_zh: '背景滑入', name_en: 'Slide in background plate',
    effect_id: '31601883', unit: 'block', duration_ms: 625,
    motion: { kind: 'layout', motion: 'plate', rows: 1 }
  },
  {
    id: 'loop-ref211', category: 'loop', name_zh: '弹幕滚动', name_en: 'Horizontal comments crawl',
    effect_id: '1644518', unit: 'block', duration_ms: 1700,
    motion: { kind: 'layout', motion: 'horizontal', rows: 1, direction: -1 }
  },
  {
    id: 'loop-ref238', category: 'loop', name_zh: '字幕滚动', name_en: 'Vertical subtitle crawl',
    effect_id: '1644519', unit: 'block', duration_ms: 1580,
    motion: { kind: 'layout', motion: 'vertical', rows: 1, direction: -1 }
  },
  {
    id: 'loop-screen-fill', category: 'loop', name_zh: '刷屏', name_en: 'Screen fill',
    effect_id: '32284703', unit: 'block', duration_ms: 790,
    motion: { kind: 'layout', motion: 'rows', rows: 5, outline: true }
  },
  {
    id: 'loop-glow-multiline', category: 'loop', name_zh: '发光模糊多行', name_en: 'Glowing multiline',
    effect_id: '77132594', unit: 'block', duration_ms: 925,
    motion: { kind: 'layout', motion: 'rows', rows: 3, glow: true }
  },
  {
    id: 'loop-barrage', category: 'loop', name_zh: '弹幕', name_en: 'Barrage',
    effect_id: '2795622', unit: 'block', duration_ms: 1150,
    motion: { kind: 'layout', motion: 'horizontal', rows: 5, direction: -1 }
  },
  {
    id: 'loop-barrage-ii', category: 'loop', name_zh: '弹幕 II', name_en: 'Barrage II',
    effect_id: '1826548', unit: 'block', duration_ms: 1320,
    motion: { kind: 'layout', motion: 'vertical', rows: 7, direction: 1, outline: true }
  },
  {
    id: 'loop-emphasis-three', category: 'loop', name_zh: '强调三遍', name_en: 'Emphasize three times',
    effect_id: '3966601', unit: 'block', duration_ms: 960,
    motion: { kind: 'layout', motion: 'emphasis', rows: 3, outline: true }
  },

  // 分字弹性变形
  {
    id: 'in-ref61', category: 'in', name_zh: '吸入', name_en: 'Suction in',
    effect_id: '3576973', unit: 'char', duration_ms: 610,
    motion: { kind: 'glyphs', stagger: .08, tracks: {scaleX: [.14, .33, .72, 1.10, 1], scaleY: [.24, .57, 1.10, .96, 1], x: [.46, .25, .09, -.06, 0], rotation: [17, 9, -4, 3, 0], opacity: [0, .60, .96, 1, 1]}, alternate: {x: [-.46, -.25, -.09, .06, 0], rotation: [-17, -9, 4, -3, 0]} }
  },
  {
    id: 'out-ref175', category: 'out', name_zh: '吸出', name_en: 'Suction out',
    effect_id: '3647465', unit: 'char', duration_ms: 575,
    motion: { kind: 'glyphs', stagger: .09, order: 'edges', tracks: {scaleX: [1, .97, 1.12, .34, .06], scaleY: [1, 1.04, .72, .54, .06], x: [0, .035, -.10, .27, .57], rotation: [0, -8, 5, 19, 28], opacity: [1, 1, .91, .64, 0]}, alternate: {x: [0, -.035, .10, -.27, -.57], rotation: [0, 8, -5, -19, -28]} }
  },
  {
    id: 'loop-ref239', category: 'loop', name_zh: '尾巴摇摆', name_en: 'Wag the tail',
    effect_id: '10967121', unit: 'char', duration_ms: 710,
    motion: { kind: 'glyphs', stagger: .13, tracks: {y: [0, -.11, 0, .10, 0], rotation: [-5, -1, 12, 3, -5], scaleY: [1, 1.10, .98, .91, 1]} }
  },
  {
    id: 'loop-ref248', category: 'loop', name_zh: '拉住', name_en: 'Tug back',
    effect_id: '12135594', unit: 'char', duration_ms: 680,
    motion: { kind: 'glyphs', stagger: .41, tracks: {y: [0, -.18, -.033, .07, 0], x: [0, -.08, .12, .06, 0], rotation: [0, -21, -11, 6, 0]} }
  },
  {
    id: 'loop-shout', category: 'loop', name_zh: '呐喊', name_en: 'Shout',
    effect_id: '4002167', unit: 'block', duration_ms: 580,
    motion: { kind: 'tracks', tracks: { scaleY: [1, 1.21, .87, 1.16, 1], skew: [0, -12, 9, -7, 0], rotation: [0, 8, -7, 5, 0] } }
  },
  {
    id: 'loop-sound-vibration', category: 'loop', name_zh: '声波震动', name_en: 'Sound vibration',
    effect_id: '14518651', unit: 'block', duration_ms: 580,
    motion: { kind: 'trail', x: .12, y: .28, scale: .13, count: 6, blur: .10, mode: 'slice', colors: ['#d8ffff', '#ffde9a', '#ffffff'] }
  },
  {
    id: 'loop-twist', category: 'loop', name_zh: '扭动', name_en: 'Twist',
    effect_id: '3733565', unit: 'char', duration_ms: 660,
    motion: { kind: 'bend', amplitude: .11, frequency: .92, skew: 2.43 }
  },
  {
    id: 'loop-pull-apart', category: 'loop', name_zh: '拉开', name_en: 'Pull apart',
    effect_id: '12390761', unit: 'block', duration_ms: 740,
    motion: { kind: 'tracks', tracks: { spacing: [.02, .25, .48, .31, .08, .02], opacity: [1, .94, .98, 1, 1, 1], scaleX: [1, .98, .93, .97, 1, 1] } }
  },

  // 字形描边与图层填充
  {
    id: 'in-ref73', category: 'in', name_zh: '描边填充', name_en: 'Outline fill in',
    effect_id: '32278219', unit: 'block', duration_ms: 690,
    motion: { kind: 'outline', mode: 'fill', weight: .025 }
  },
  {
    id: 'in-ref108', category: 'in', name_zh: '镂空跳入', name_en: 'Hollow bounce in',
    effect_id: '33984693', unit: 'block', duration_ms: 635,
    motion: { kind: 'outline', mode: 'bounce', weight: .030 }
  },
  {
    id: 'out-ref183', category: 'out', name_zh: '描边填充', name_en: 'Outline fill out',
    effect_id: '32279531', unit: 'block', duration_ms: 695,
    motion: { kind: 'outline', mode: 'fill', weight: .029 }
  },
  {
    id: 'out-ref198', category: 'out', name_zh: '镂空跳出', name_en: 'Hollow bounce out',
    effect_id: '34383204', unit: 'block', duration_ms: 640,
    motion: { kind: 'outline', mode: 'bounce', weight: .028 }
  },

  // 字符替换与计数
  {
    id: 'in-ref49', category: 'in', name_zh: '乱码故障', name_en: 'Garbled symbols in',
    effect_id: '40877554', unit: 'char', duration_ms: 670,
    motion: { kind: 'code', mode: 'noise', seed: 49 }
  },
  {
    id: 'in-glitch-typing', category: 'in', name_zh: '故障打字机', name_en: 'Glitch typing in',
    effect_id: '1644308', unit: 'char', duration_ms: 690,
    motion: { kind: 'code', mode: 'typing', seed: 31 }
  },
  {
    id: 'in-countdown', category: 'in', name_zh: '倒数', name_en: 'Countdown',
    effect_id: '35401566', unit: 'char', duration_ms: 1080,
    motion: { kind: 'code', mode: 'countdown', seed: 8 }
  },
  {
    id: 'out-glitch-typing', category: 'out', name_zh: '故障打字机', name_en: 'Glitch typing out',
    effect_id: '1644643', unit: 'char', duration_ms: 645,
    motion: { kind: 'code', mode: 'typing', seed: 48 }
  },
  {
    id: 'loop-font-morph', category: 'loop', name_zh: '字体变换', name_en: 'Font morph',
    effect_id: '78763194', unit: 'char', duration_ms: 980,
    motion: { kind: 'code', mode: 'font', seed: 93 }
  },

  // 噪声溶解与局部位移
  {
    id: 'in-ref32', category: 'in', name_zh: '水墨晕开', name_en: 'Ink spread in',
    effect_id: '22734325', unit: 'block', duration_ms: 635,
    motion: { kind: 'texture', surface: 'ink', depth: 1.29, detail: 1.3, seed: 32 }
  },
  {
    id: 'in-ref37', category: 'in', name_zh: '溶解', name_en: 'Dissolve in',
    effect_id: '1644310', unit: 'block', duration_ms: 600,
    motion: { kind: 'texture', surface: 'dust', depth: .9, detail: 1.92, seed: 37 }
  },
  {
    id: 'in-ref58', category: 'in', name_zh: '向下溶解', name_en: 'Dissolve down in',
    effect_id: '1644318', unit: 'block', duration_ms: 670,
    motion: { kind: 'texture', surface: 'drip', depth: 1.17, detail: 1.18, seed: 58 }
  },
  {
    id: 'out-ref125', category: 'out', name_zh: '向上溶解', name_en: 'Dissolve up out',
    effect_id: '1644655', unit: 'block', duration_ms: 655,
    motion: { kind: 'texture', surface: 'drip', depth: 1.20, detail: 1.10, seed: 125 }
  },
  {
    id: 'out-ref144', category: 'out', name_zh: '扭曲模糊', name_en: 'Distortion blur out',
    effect_id: '1729226', unit: 'block', duration_ms: 655,
    motion: { kind: 'texture', surface: 'distort', depth: 1.26, detail: .92, seed: 144 }
  },
  {
    id: 'out-ref151', category: 'out', name_zh: '水墨晕开', name_en: 'Ink spread out',
    effect_id: '22734371', unit: 'block', duration_ms: 645,
    motion: { kind: 'texture', surface: 'ink', depth: 1.32, detail: 1.18, seed: 151 }
  },
  {
    id: 'out-dissolve', category: 'out', name_zh: '溶解', name_en: 'Dissolve out',
    effect_id: '1644645', unit: 'block', duration_ms: 650,
    motion: { kind: 'texture', surface: 'dust', depth: 1.02, detail: 1.78, seed: 155 }
  },
  {
    id: 'out-ref190', category: 'out', name_zh: '消散', name_en: 'Disperse upward',
    effect_id: '5323563', unit: 'char', duration_ms: 635,
    motion: { kind: 'scatter', path: 'rise', horizontal: .59, vertical: -2.2, turn: 17, seed: 190, blur: .29 }
  },
  {
    id: 'loop-ref223', category: 'loop', name_zh: '波纹', name_en: 'Ripple',
    effect_id: '22223033', unit: 'block', duration_ms: 720,
    motion: { kind: 'texture', surface: 'ripple', depth: .51, detail: .43, seed: 223 }
  },
  {
    id: 'loop-ref251', category: 'loop', name_zh: '放大镜', name_en: 'Magnifier',
    effect_id: '21635790', unit: 'block', duration_ms: 970,
    motion: { kind: 'texture', surface: 'lens', depth: 1, detail: 1, seed: 251 }
  },
  {
    id: 'in-distortion-blur', category: 'in', name_zh: '扭曲模糊', name_en: 'Distortion blur in',
    effect_id: '1722114', unit: 'block', duration_ms: 650,
    motion: { kind: 'texture', surface: 'distort', depth: 1.38, detail: .88, seed: 26 }
  },
  {
    id: 'loop-vortex', category: 'loop', name_zh: '漩涡', name_en: 'Spiral vortex',
    effect_id: '1936778', unit: 'block', duration_ms: 1510,
    motion: { kind: 'texture', surface: 'vortex', depth: .91, detail: 1.2, seed: 258 }
  },

  // 故障分层与扫描线
  {
    id: 'loop-ref220', category: 'loop', name_zh: '故障闪动', name_en: 'Glitch flash loop',
    effect_id: '1644524', unit: 'block', duration_ms: 695,
    motion: { kind: 'glitch', mode: 'flash', depth: .46, seed: 220 }
  },
  {
    id: 'loop-ref226', category: 'loop', name_zh: '色差故障', name_en: 'RGB split glitch',
    effect_id: '1644522', unit: 'block', duration_ms: 690,
    motion: { kind: 'glitch', mode: 'rgb', depth: .56, seed: 226 }
  },
  {
    id: 'loop-ref247', category: 'loop', name_zh: '抖动故障', name_en: 'Shake glitch',
    effect_id: '23998441', unit: 'block', duration_ms: 590,
    motion: { kind: 'glitch', mode: 'shake', depth: .79, seed: 247 }
  },
  {
    id: 'in-glitch-flash', category: 'in', name_zh: '故障闪动', name_en: 'Glitch flash in',
    effect_id: '15261571', unit: 'block', duration_ms: 660,
    motion: { kind: 'glitch', mode: 'rgb', depth: 1.46, seed: 75 }
  },
  {
    id: 'out-glitch', category: 'out', name_zh: '故障', name_en: 'Signal glitch out',
    effect_id: '1789138', unit: 'block', duration_ms: 605,
    motion: { kind: 'glitch', mode: 'signal', depth: .85, seed: 186 }
  },
  {
    id: 'out-glitch-flash', category: 'out', name_zh: '故障闪动', name_en: 'Glitch flash out',
    effect_id: '15261509', unit: 'block', duration_ms: 680,
    motion: { kind: 'glitch', mode: 'rgb', depth: 1.49, seed: 187 }
  },
  {
    id: 'loop-vhs', category: 'loop', name_zh: 'VHS', name_en: 'VHS',
    effect_id: '77851352', unit: 'block', duration_ms: 815,
    motion: { kind: 'glitch', mode: 'vhs', depth: .46, seed: 205 }
  },

  // 折叠曲面与遮挡
  {
    id: 'in-ref64', category: 'in', name_zh: '圆柱体滚动', name_en: 'Cylinder roll in',
    effect_id: '7548913', unit: 'block', duration_ms: 695,
    motion: { kind: 'fold', shape: 'cylinder', axis: 'y', sections: 8, depth: 1.52 }
  },
  {
    id: 'in-ref72', category: 'in', name_zh: '折叠', name_en: 'Accordion fold in',
    effect_id: '3779439', unit: 'block', duration_ms: 580,
    motion: { kind: 'fold', shape: 'accordion', axis: 'x', sections: 6, depth: .90 }
  },
  {
    id: 'in-ref96', category: 'in', name_zh: '翻页II', name_en: 'Page turn II in',
    effect_id: '6599721', unit: 'block', duration_ms: 645,
    motion: { kind: 'fold', shape: 'page', axis: 'y', sections: 2, depth: 1.04 }
  },
  {
    id: 'out-ref182', category: 'out', name_zh: '折叠', name_en: 'Accordion fold out',
    effect_id: '3769517', unit: 'block', duration_ms: 575,
    motion: { kind: 'fold', shape: 'accordion', axis: 'x', sections: 6, depth: .93, direction: -1 }
  },
  {
    id: 'loop-ref217', category: 'loop', name_zh: '折叠', name_en: 'Accordion fold loop',
    effect_id: '1567212', unit: 'block', duration_ms: 760,
    motion: { kind: 'fold', shape: 'accordion', axis: 'x', sections: 8, depth: .80 }
  },
  {
    id: 'loop-ref261', category: 'loop', name_zh: '翻页I', name_en: 'Page turn I',
    effect_id: '6443365', unit: 'block', duration_ms: 860,
    motion: { kind: 'fold', shape: 'page', axis: 'x', sections: 2, depth: .86 }
  },
  {
    id: 'loop-space-flip-i', category: 'loop', name_zh: '空间翻转 I', name_en: 'Space flip I',
    effect_id: '5965291', unit: 'block', duration_ms: 710,
    motion: { kind: 'fold', shape: 'space', axis: 'y', sections: 1, depth: .21 }
  },
  {
    id: 'loop-space-flip-ii', category: 'loop', name_zh: '空间翻转 II', name_en: 'Space flip II',
    effect_id: '5966503', unit: 'block', duration_ms: 775,
    motion: { kind: 'fold', shape: 'space', axis: 'x', sections: 1, depth: .49 }
  },
  {
    id: 'loop-space-flip-iii', category: 'loop', name_zh: '空间翻转 III', name_en: 'Space flip III',
    effect_id: '5964737', unit: 'block', duration_ms: 890,
    motion: { kind: 'fold', shape: 'space', axis: 'x', sections: 1, depth: 1.25, direction: -1 }
  },

  // 笔触与动态纹理
  {
    id: 'in-ref63', category: 'in', name_zh: '喷绘', name_en: 'Spray paint in',
    effect_id: '3563651', unit: 'block', duration_ms: 670,
    motion: { kind: 'texture', surface: 'spray', depth: .7, detail: 1.28, seed: 63 }
  },
  {
    id: 'in-ref87', category: 'in', name_zh: '激光雕刻', name_en: 'Laser etching in',
    effect_id: '15261101', unit: 'block', duration_ms: 690,
    motion: { kind: 'light', mode: 'engrave', color: '#e5f0ff', spread: 2.23, power: 1.70 }
  },
  {
    id: 'out-ref176', category: 'out', name_zh: '喷绘', name_en: 'Spray paint out',
    effect_id: '3563649', unit: 'block', duration_ms: 680,
    motion: { kind: 'texture', surface: 'spray', depth: .8, detail: 1.09, seed: 176 }
  },
  {
    id: 'out-ref192', category: 'out', name_zh: '激光雕刻', name_en: 'Laser etching out',
    effect_id: '15261103', unit: 'block', duration_ms: 675,
    motion: { kind: 'light', mode: 'engrave', color: '#daeaff', spread: 2.24, power: 1.58 }
  },
  {
    id: 'loop-ref209', category: 'loop', name_zh: '复古涂鸦', name_en: 'Retro graffiti',
    effect_id: '77997810', unit: 'block', duration_ms: 830,
    motion: { kind: 'texture', surface: 'graffiti', depth: 1.11, detail: 1.30, seed: 209 }
  },
  {
    id: 'loop-ref218', category: 'loop', name_zh: '描边粉笔', name_en: 'Chalk outline',
    effect_id: '77851433', unit: 'block', duration_ms: 700,
    motion: { kind: 'texture', surface: 'chalk', depth: .71, detail: 1.97, seed: 218 }
  },
  {
    id: 'loop-ref255', category: 'loop', name_zh: '涂鸦手绘', name_en: 'Hand drawn graffiti',
    effect_id: '22361305', unit: 'block', duration_ms: 820,
    motion: { kind: 'texture', surface: 'scribble', depth: 1.15, detail: 1.29, seed: 255 }
  },
  {
    id: 'loop-paper-collage', category: 'loop', name_zh: '拼贴纹理', name_en: 'Paper collage',
    effect_id: '77918388', unit: 'block', duration_ms: 990,
    motion: { kind: 'texture', surface: 'paper', depth: .83, detail: 1.13, seed: 218 }
  },
  {
    id: 'loop-spray-paint', category: 'loop', name_zh: '喷绘', name_en: 'Spray paint loop',
    effect_id: '2999942', unit: 'block', duration_ms: 785,
    motion: { kind: 'texture', surface: 'spray', depth: .96, detail: 1.37, seed: 237 }
  },
  {
    id: 'loop-circle-graffiti', category: 'loop', name_zh: '圆形涂鸦', name_en: 'Circular graffiti',
    effect_id: '22362181', unit: 'block', duration_ms: 875,
    motion: { kind: 'texture', surface: 'circles', depth: .39, detail: 1.52, seed: 239 }
  },
  {
    id: 'loop-hand-drawn-ii', category: 'loop', name_zh: '涂鸦手绘 II', name_en: 'Hand drawn graffiti II',
    effect_id: '22361304', unit: 'block', duration_ms: 890,
    motion: { kind: 'texture', surface: 'scribble', depth: .76, detail: 1.57, seed: 256 }
  },

  // 粒子发射与碎裂
  {
    id: 'in-ref54', category: 'in', name_zh: '冰雪飘动', name_en: 'Drifting ice crystals',
    effect_id: '35395178', unit: 'block', duration_ms: 840,
    motion: { kind: 'particles', behavior: 'sweep', shape: 'snow', color: '#def7ff', count: 38, speed: 1.24, seed: 54, glow: 1.2 }
  },
  {
    id: 'in-ref78', category: 'in', name_zh: '星光闪闪', name_en: 'Starlight sparkle',
    effect_id: '32665781', unit: 'block', duration_ms: 790,
    motion: { kind: 'particles', behavior: 'sweep', shape: 'spark', color: '#ffcf68', count: 31, speed: 1.09, seed: 78, glow: 1.4 }
  },
  {
    id: 'in-ref106', category: 'in', name_zh: '金粉飘落', name_en: 'Gold dust falls',
    effect_id: '43242964', unit: 'block', duration_ms: 840,
    motion: { kind: 'particles', behavior: 'fall', shape: 'dust', color: '#ffcf58', count: 55, speed: 1.19, seed: 106, glow: 1.2 }
  },
  {
    id: 'in-ref117', category: 'in', name_zh: '雪光模糊', name_en: 'Snow glow blur',
    effect_id: '35545508', unit: 'block', duration_ms: 825,
    motion: { kind: 'particles', behavior: 'fall', shape: 'snow', color: '#ebf7ff', count: 28, speed: .76, seed: 117, glow: 2.15 }
  },
  {
    id: 'loop-ref237', category: 'loop', name_zh: '喷涌', name_en: 'Text fountain',
    effect_id: '4175399', unit: 'block', duration_ms: 895,
    motion: { kind: 'particles', behavior: 'fountain', shape: 'spark', color: '#fcf6e9', count: 23, speed: 1.28, seed: 237 }
  },
  {
    id: 'in-starlight-ii', category: 'in', name_zh: '星光闪闪 II', name_en: 'Starlight sparkle II',
    effect_id: '38428077', unit: 'block', duration_ms: 790,
    motion: { kind: 'particles', behavior: 'fall', shape: 'spark', color: '#ffdf80', count: 25, speed: .82, seed: 79, glow: 2.05 }
  },
  {
    id: 'out-shatter', category: 'out', name_zh: '炸开', name_en: 'Shatter out',
    effect_id: '4577477', unit: 'block', duration_ms: 670,
    motion: { kind: 'particles', behavior: 'burst', shape: 'shard', color: '#edf0ff', count: 18, speed: .91, seed: 33 }
  },
  {
    id: 'out-shatter-ii', category: 'out', name_zh: '炸开 II', name_en: 'Shatter II out',
    effect_id: '4834739', unit: 'block', duration_ms: 725,
    motion: { kind: 'particles', behavior: 'burst', shape: 'shard', color: '#ffffff', count: 24, speed: 1.60, seed: 71 }
  },
  {
    id: 'out-shatter-iii', category: 'out', name_zh: '炸开 Ⅲ', name_en: 'Shatter III out',
    effect_id: '32280237', unit: 'block', duration_ms: 760,
    motion: { kind: 'particles', behavior: 'burst', shape: 'shard', color: '#f8f9ff', count: 34, speed: 2.12, seed: 93, glow: .26 }
  },
  {
    id: 'loop-bubbles', category: 'loop', name_zh: '吹泡泡', name_en: 'Blowing bubbles',
    effect_id: '1644539', unit: 'block', duration_ms: 1250,
    motion: { kind: 'particles', behavior: 'float', shape: 'bubble', color: '#aefaff', count: 12, speed: .89, seed: 9 }
  },
  {
    id: 'loop-bubbles-ii', category: 'loop', name_zh: '吹泡泡 II', name_en: 'Blowing bubbles II',
    effect_id: '1644528', unit: 'block', duration_ms: 1120,
    motion: { kind: 'particles', behavior: 'float', shape: 'bubble', color: '#f0bfff', count: 18, speed: 1.23, seed: 82, glow: .34 }
  },

  // 图文分层与道具跟随
  {
    id: 'in-star-bounce', category: 'in', name_zh: '星星弹跳', name_en: 'Star bounce',
    effect_id: '31799385', unit: 'char', duration_ms: 820,
    motion: { kind: 'prop', asset: 'star', size: .82, height: 1.05, speed: 1 }
  },
  {
    id: 'in-heart-bounce', category: 'in', name_zh: '爱心弹跳', name_en: 'Heart bounce',
    effect_id: '1644337', unit: 'char', duration_ms: 820,
    motion: { kind: 'prop', asset: 'heart', size: .96, height: 1.14, speed: 1 }
  },
  {
    id: 'decor-note-bounce', category: 'in', name_zh: '音符弹跳', name_en: 'Musical note bounce',
    effect_id: '1644336', unit: 'char', duration_ms: 825,
    motion: { kind: 'prop', asset: 'note', size: .86, height: 1.22, speed: 1 }
  },
  {
    id: 'in-sticky-note', category: 'in', name_zh: '便利贴', name_en: 'Sticky note',
    effect_id: '31819229', unit: 'char', duration_ms: 715,
    motion: { kind: 'prop', asset: 'sticky', size: .77, height: .74, speed: 1.15 }
  },
  {
    id: 'in-santa-hat-bounce', category: 'in', name_zh: '圣诞帽弹跳', name_en: 'Santa hat bounce',
    effect_id: '6492065', unit: 'char', duration_ms: 825,
    motion: { kind: 'prop', asset: 'hat', size: .98, height: 1.08, speed: 1 }
  },
  {
    id: 'in-new-year-typing', category: 'in', name_zh: '新年打字机', name_en: 'New Year typewriter',
    effect_id: '21711818', unit: 'char', duration_ms: 800,
    motion: { kind: 'prop', asset: 'firework', size: .47, height: .79, speed: 1 }
  },
  {
    id: 'in-mouse-click', category: 'in', name_zh: '鼠标点击', name_en: 'Mouse click',
    effect_id: '53149407', unit: 'char', duration_ms: 885,
    motion: { kind: 'prop', asset: 'cursor', size: .53, height: .55, speed: 1 }
  },
  {
    id: 'loop-megaphone', category: 'loop', name_zh: '扩音器', name_en: 'Megaphone',
    effect_id: '22619881', unit: 'char', duration_ms: 940,
    motion: { kind: 'prop', asset: 'megaphone', size: .72, height: .71, speed: 1 }
  },

  // 复合节奏与字形布局
  {
    id: 'in-ref62', category: 'in', name_zh: '呐喊声波', name_en: 'Shouted sound wave',
    effect_id: '9432429', unit: 'block', duration_ms: 680,
    motion: { kind: 'trail', x: .32, y: .23, scale: -.51, count: 6, blur: .086, mode: 'shadow' }
  },
  {
    id: 'in-ref94', category: 'in', name_zh: '缤纷冲屏', name_en: 'Rainbow rush in',
    effect_id: '3894473', unit: 'block', duration_ms: 685,
    motion: { kind: 'trail', x: 1.06, y: .68, scale: 1.10, count: 7, blur: .12, mode: 'outline', colors: ['#ffee72', '#fdf389', '#7cf6d2', '#71d8b0', '#ffd18b', '#f283bd', '#978cff'] }
  },
  {
    id: 'loop-ref245', category: 'loop', name_zh: '情绪加载', name_en: 'Emotion loading',
    effect_id: '3983735', unit: 'char', duration_ms: 960,
    motion: { kind: 'prop', asset: 'loading', size: .36, height: .48, speed: 1 }
  },
  {
    id: 'loop-ref262', category: 'loop', name_zh: '调皮', name_en: 'Playful',
    effect_id: '1644527', unit: 'char', duration_ms: 635,
    motion: { kind: 'glyphs', stagger: .28, tracks: {y: [0, .08, -.25, .01, 0], rotation: [0, 7, -11, 6, 0], scale: [1, .98, 1.15, .99, 1]} }
  },
  {
    id: 'loop-in-a-rush', category: 'loop', name_zh: '急了', name_en: 'In a rush',
    effect_id: '4200435', unit: 'char', duration_ms: 620,
    motion: { kind: 'bend', amplitude: .19, frequency: 4.8, skew: .58 }
  },

  // 电弧与火焰
  {
    id: 'in-electric-ii', category: 'in', name_zh: '电光 II', name_en: 'Electric arc II',
    effect_id: '28928614', unit: 'block', duration_ms: 780,
    motion: { kind: 'energy', mode: 'bolt', colors: ['#f5ffff', '#66b7ff', '#87dcff'], size: 1.24, seed: 91 }
  },
  {
    id: 'loop-ref242', category: 'loop', name_zh: '彩色火焰', name_en: 'Colored flames',
    effect_id: '32283417', unit: 'block', duration_ms: 2000,
    motion: { kind: 'energy', mode: 'flame', size: 1, seed: 242,
      colors: ['#f63e42', '#e6a65d', '#4dd8a3', '#22d8ba', '#1ccdcb', '#28bfe0', '#2b97ef', '#3f69ed', '#482de8', '#7f3ae6', '#b63cea', '#e53bba'] }
  },
  {
    id: 'in-electric', category: 'in', name_zh: '电光', name_en: 'Electric arc',
    effect_id: '27769111', unit: 'block', duration_ms: 755,
    motion: { kind: 'energy', mode: 'arc', colors: ['#f1ffff', '#60afff', '#8ceeff'], size: .98, seed: 93 }
  },

  // 角色与道具编舞
  {
    id: 'in-rabbit-bounce', category: 'in', name_zh: '兔子弹跳', name_en: 'Rabbit bounce',
    effect_id: '8398145', unit: 'char', duration_ms: 875,
    motion: { kind: 'prop', asset: 'rabbit', size: .98, height: 1.16, speed: 1 }
  },
  {
    id: 'decor-snow', category: 'in', name_zh: '玩雪', name_en: 'Playing with snow',
    effect_id: '30904546', unit: 'char', duration_ms: 895,
    motion: { kind: 'prop', asset: 'snow', size: 1.65, height: .65, speed: 1.08 }
  },
  {
    id: 'decor-car-crash', category: 'in', name_zh: '碰碰车', name_en: 'Bumper cars',
    effect_id: '47157536', unit: 'char', duration_ms: 840,
    motion: { kind: 'prop', asset: 'car', size: .78, height: .69, speed: 1.08 }
  },
  {
    id: 'in-ref102', category: 'in', name_zh: '跳跳糖', name_en: 'Popping candy',
    effect_id: '42866461', unit: 'char', duration_ms: 820,
    motion: { kind: 'prop', asset: 'candy', size: .63, height: .80, speed: 1.08 }
  },
  {
    id: 'in-tree-bounce-ii', category: 'in', name_zh: '圣诞树弹跳II', name_en: 'Christmas tree bounce II',
    effect_id: '7080877', unit: 'char', duration_ms: 865,
    motion: { kind: 'prop', asset: 'tree', size: 1.02, height: 1.16, speed: 1.06 }
  },
  {
    id: 'in-ghost-bounce', category: 'in', name_zh: '跳跳捣蛋鬼', name_en: 'Prankster bounce',
    effect_id: '9503089', unit: 'char', duration_ms: 860,
    motion: { kind: 'prop', asset: 'ghost', size: .88, height: 1.28, speed: 1 }
  },
  {
    id: 'loop-donut', category: 'loop', name_zh: '甜甜圈', name_en: 'Text torus',
    effect_id: '1600378', unit: 'char', duration_ms: 1370,
    motion: { kind: 'orbit', path: 'ring', horizontal: 1.79, vertical: 1.03, turns: -1, direction: -1 }
  },
  {
    id: 'decor-giftbag-explode', category: 'loop', name_zh: '福袋炸开', name_en: 'Fortune bag burst',
    effect_id: '1531460', unit: 'char', duration_ms: 1260,
    motion: { kind: 'prop', asset: 'bag', size: 1.27, height: 1.39, speed: 1 }
  },
] as const satisfies readonly MotionPreset<AdvancedMotion>[]

const advancedById = new Map<string, MotionPreset<AdvancedMotion>>(
  ADVANCED_TEXT_ANIMATIONS.map(preset => [preset.id, preset])
)

export function getAdvancedMotion(id: string | undefined) {
  return id === undefined ? undefined : advancedById.get(id)
}

export function isGraphicMotion(motion: AdvancedMotion): motion is GraphicMotion {
  switch (motion.kind) {
    case 'scatter':
    case 'orbit':
    case 'trail':
    case 'light':
    case 'layout':
    case 'outline':
    case 'code':
    case 'texture':
    case 'glitch':
    case 'fold':
    case 'particles':
    case 'prop':
    case 'energy':
      return true
    default:
      return false
  }
}
