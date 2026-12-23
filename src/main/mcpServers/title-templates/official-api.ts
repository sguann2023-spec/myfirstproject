import type { TitleDesign } from './types'

const recommended = {
  text: '推荐购买',
  fill: 'linear-gradient(180deg, #fff3bd 8%, #fff0b3 48%, #f8d278 100%)',
  stroke: '#a84b08', outline: .065, edge: '#ff8a1c', shadow: '#b43a0e', weight: 900, entry: 'flip' as const, ink: .052, depth: [0, .041] as const
}

const observing = {
  text: '暗中观察',
  fill: 'linear-gradient(180deg, #ffffff 15%, #f2fcff 43%, #7bdaff 75%, #33b7eb 100%)',
  stroke: '#080b13', outline: .095, edge: '#41217c', shadow: '#29105b', weight: 900, tracking: .014, entry: 'tumble' as const, ink: .018, depth: [.004, .036] as const
}

const whitePop = 'linear-gradient(180deg, #fff 30%, #fff8ef)'
const yellowPop = 'linear-gradient(180deg, #f7e341, #ffdc32 72%, #ffca23)'

// Editable approximations of the API example MP4s, in document order.
// The manifest supplies orientation and slot count; the previews supply the styling and motion.
export const OFFICIAL_API: TitleDesign[] = [
  {
    number: 301, official_id: '8012240580843515483', orientation: 'portrait',
    name: '漫游春野', english: 'Approaching to spring', tags: ['spring', 'outdoors', 'bilingual', 'vine'],
    motion: 'type', duration: .86,
    layout: [
      {
        text: '漫游春野', x: .474, y: .52, size: .288, width: .669, fill: '#fbfcf8', weight: 900, italic: true, tracking: .035, ink: .05, entry: 'float', duration: 1.2
      },
      { text: 'APPROACHING TO SPRING', x: .31, y: .73, size: .042, width: .318, fill: '#819e58', weight: 650, tracking: .055, delay: .52, entry: 'focus', duration: .53 }
    ]
  },
  {
    number: 302, official_id: '8013099186198496364', orientation: 'portrait',
    name: '推荐购买', english: 'Recommended purchase', tags: ['commerce', 'checkmark', 'orange', 'portrait'],
    art: 'check', accent: '#ffe5a2', secondary: '#f17a17', motion: 'draw', duration: .16,
    layout: [{ ...recommended, x: .606, y: .451, size: .269, width: .576 }]
  },
  {
    number: 303, official_id: '8013533293336776135', orientation: 'portrait',
    name: '偷感很重', english: 'Acting very sneaky', tags: ['reaction', 'sticker', 'googly-eyes', 'sweat', 'purple'],
    motion: 'pulse', duration: .63,
    layout: [{
      text: '偷感很重', x: .507, y: .566, size: .34, width: .845, font: 'cute', weight: 400, aspect: 1.09, tracking: .033, ink: .004, italic: true,
      fill: 'linear-gradient(180deg, #dfccf6 0%, #fbf8ff 38%, #fff 52%, #fffbff 100%)',
      stroke: '#12091b', outline: .061, edge: '#a151d4', shadow: '#301455', depth: [-.002, .074],
      glow: 'drop-shadow(2px 3px 0 #fff) drop-shadow(-2px 2px 0 #fff)'
    }]
  },
  {
    number: 304, official_id: '8037385209823765417', orientation: 'landscape',
    name: '暗中观察', english: 'Watching in secret', tags: ['reaction', 'googly-eyes', 'blue', 'landscape'],
    motion: 'wave', duration: .36,
    layout: [{ ...observing, x: .432, y: .527, size: .321, width: .706 }]
  },
  {
    number: 305, official_id: '8046849328560244849', orientation: 'portrait',
    name: '天呐', english: 'Oh my gosh', tags: ['reaction', 'surprise', 'comic-burst', 'yellow'],
    art: 'burst', accent: '#fff015', secondary: '#ffd426', motion: 'pop', duration: .22,
    layout: [{
      text: '天呐', x: .496, y: .55, size: .633, width: .68, font: 'narrow', weight: 400, aspect: 1.104, tracking: .096, ink: .005,
      fill: 'linear-gradient(163deg, #fff088 0%, #ffdb74 36%, #ffc35e 67%, #ffac4e 100%)',
      stroke: '#ab3309', outline: .055, edge: '#fff', shadow: '#fff', depth: [.012, .027],
      glow: 'drop-shadow(0 0 5px #fff) drop-shadow(0 0 1px #fff)'
    }]
  },
  {
    number: 306, official_id: '8048067808499257046', orientation: 'landscape',
    name: '早春厚底帆布鞋', english: 'Early-spring platform sneakers', tags: ['fashion', 'footwear', 'spring', 'compact', 'extruded'],
    motion: 'type', duration: .43,
    layout: [{
      text: '早春厚底帆布鞋', x: .474, y: .492, size: .107, width: .441, fill: '#fffeff',
      weight: 900, italic: true, stroke: '#3e4182', outline: .035, shadow: '#414986', tracking: .012, entry: 'spring', ink: .055, depth: [-.022, .073]
    }]
  },
  {
    number: 307, official_id: '8054734270736411150', orientation: 'landscape',
    name: '推荐购买', english: 'Recommended purchase', tags: ['commerce', 'checkmark', 'orange', 'landscape'],
    art: 'check', accent: '#ffe5a2', secondary: '#f17a17', motion: 'draw', duration: .16,
    layout: [{
      ...recommended, x: .608, y: .447, size: .244, width: .576, font: 'narrow', weight: 400, aspect: 1.285, tracking: .045, ink: .029,
      fill: 'linear-gradient(180deg, #fff6c5 10%, #fff2bd 53%, #ffdc88)', stroke: '#a95312', outline: .046, edge: '#ff9b23', shadow: '#d6440b', depth: [0, .032]
    }]
  },
  {
    number: 308, official_id: '8071825473212255105', orientation: 'portrait',
    name: '高温警告', english: 'High temperature warning', tags: ['warning', 'red', 'glitch', 'hud'],
    motion: 'blink', duration: .3,
    layout: [{
      text: '高温警告', x: .498, y: .532, size: .233, width: .617, font: 'narrow', weight: 400, aspect: 1.42, tracking: .091, ink: .028,
      fill: 'linear-gradient(180deg, #fff 0% 44%, #ffece9 45% 48%, #fff 50% 100%)', stroke: '#ab1414', outline: .044, shadow: '#720909', depth: [0, .014],
      glow: 'drop-shadow(0 0 4px #fb211acc) drop-shadow(0 0 5px #e00e123d)'
    }]
  },
  {
    number: 309, official_id: '8076297871648114581', orientation: 'landscape',
    name: '今日穿搭', english: 'Outfit of the day', tags: ['fashion', 'cream', 'extruded', 'kinetic-type'],
    motion: 'type', duration: .84,
    layout: [{
      text: '今日穿搭', x: .502, y: .495, size: .159, width: .545, aspect: 1.46, ink: .058, entry: 'float', delay: .242, duration: .642, fill: '#fbf9b9',
      stroke: '#46453c', outline: .051, shadow: '#3e3d37', weight: 900, tracking: .098, depth: [0, .178]
    }]
  },
  {
    number: 310, official_id: '8077486870883211183', orientation: 'landscape',
    name: '#不易撞款', english: 'Unlikely to match', tags: ['fashion', 'hashtag', 'green-checkmark', 'underline'],
    art: 'check', accent: '#8af75e', secondary: '#52ca47', motion: 'draw', duration: .1,
    layout: [{
      text: '#不易撞款', x: .497, y: .477, size: .09, width: .29, aspect: 1.28, ink: .047, delay: .3, duration: .21, fill: '#21141d',
      stroke: '#fffaff', outline: .148, weight: 900, italic: true, rotate: -8, tracking: -.025
    }]
  },
  {
    number: 311, official_id: '8085071519844480164', orientation: 'portrait',
    name: '暗中观察', english: 'Watching in secret', tags: ['reaction', 'googly-eyes', 'blue', 'portrait'],
    motion: 'wave', duration: .36,
    layout: [{
      ...observing, x: .431, y: .522, size: .275, width: .707, font: 'cute', weight: 400, tracking: .057, aspect: 1.163, ink: .005,
      fill: 'linear-gradient(180deg, #fff 0% 35%, #ebfbff 52%, #82dbff 73%, #3cbcf6)',
      stroke: '#05050b', outline: .073, edge: '#26115a', shadow: '#0b0619', depth: [0, .018]
    }]
  },
  {
    number: 312, official_id: '8094094768073979386', orientation: 'portrait',
    name: '原生微光肌', english: 'Naturally luminous skin', tags: ['beauty', 'makeup', 'serif', 'play-marker', 'champagne'],
    // The playhead is already visible on frame zero; only the glyphs flip in.
    art: 'arrow', accent: '#ffe4bb', secondary: '#f8dab8', motion: 'static', duration: .86,
    layout: [{
      text: '原生微光肌', x: .56, y: .5, size: .239, width: .676, font: 'serif', weight: 700,
      fill: 'linear-gradient(180deg, #fff3dd, #ffd9b6)', stroke: '#55483c', outline: .026, delay: .25, entry: 'flip', ink: .018
    }]
  },
  {
    number: 313, official_id: '8103394626276476288', orientation: 'landscape',
    name: '爆款', english: 'Bestseller', tags: ['commerce', 'flare', 'speed-lines', 'red-glow'],
    art: 'rays', accent: '#ffb181', secondary: '#ef481f', motion: 'pulse', duration: .18,
    layout: [{
      text: '爆款', x: .511, y: .443, size: .39, width: .479, font: 'speed', weight: 400, aspect: 1.355, tracking: .04, ink: .045,
      fill: 'linear-gradient(180deg, #fffbe5 45%, #fff5df 79%, #ffebce)',
      stroke: '#e14522', outline: .036, shadow: '#d7421d', depth: [-.008, .053], glow: 'drop-shadow(0 0 5px #ff4321b5) drop-shadow(0 0 11px #ef311375)'
    }]
  },
  {
    number: 314, official_id: '8116416413970172736', orientation: 'portrait',
    name: '少女心卧室分享', english: 'Girly bedroom tour', tags: ['home', 'decor', 'storage', 'daisies', 'pink', 'two-line'],
    art: 'flowers', accent: '#fff07b', secondary: '#fff8f8', motion: 'pop', duration: .19,
    layout: [
      {
        text: '少女心卧室分享', x: .5, y: .469, size: .126, width: .504, font: 'rounded', weight: 800, ink: .047, tilt: [5, -3, -4, 4, -2, -3, 1],
        fill: '#fffafb', shadow: '#b55a88', plate: 'linear-gradient(150deg, #d86c7d, #bf586c)', shape: { width: 591, height: 99, radius: '56px' }
      },
      {
        text: '小空间收纳好物｜精致女孩', x: .497, y: .589, size: .053, width: .427, font: 'rounded', weight: 700, ink: .026,
        fill: '#fff2a2', shadow: '#ae6983', plate: 'linear-gradient(165deg, #ecc0df, #c19bc6)', shape: { width: 446, height: 50, radius: '25px' }, delay: .055
      }
    ]
  },
  {
    number: 315, official_id: '8121585422945710559', orientation: 'portrait',
    name: '芝士芒芒', english: 'Mango cheese', tags: ['food', 'drink', 'round-labels', 'yellow', 'static'],
    motion: 'static',
    layout: [{
      text: '芝士芒芒', y: .5, size: .113, width: .374, fill: '#fffef2', font: 'rounded',
      weight: 700, tracking: .53, ink: .029, shadow: '#b38f4e'
    }]
  },
  {
    number: 316, official_id: '8123846838034782249', orientation: 'landscape',
    name: '热销爆品', english: 'Hot-selling hit', tags: ['commerce', 'comic', 'yellow-card', 'impact-rays'],
    art: 'comic', accent: '#ffd022', secondary: '#fffdf6', motion: 'sweep', duration: .33,
    layout: [{
      text: '热销爆品', x: .569, y: .5, size: .24, width: .45, font: 'heavy', weight: 400, aspect: .801, tracking: .015, ink: .022,
      fill: '#fffdfd', stroke: '#140d0f', outline: .089, shadow: '#0c0808', depth: [.032, .045]
    }]
  },
  {
    number: 317, official_id: '8131383915775869966', orientation: 'landscape',
    name: '整点儿夜宵', english: 'Time for a late-night snack', tags: ['food', 'night-snack', 'wedge-underline', 'yellow-orange'],
    art: 'lines', accent: '#ff6a09', secondary: '#ffc322', motion: 'type', duration: .1,
    layout: [{
      text: '整点儿夜宵', x: .496, y: .486, size: .356, width: .805, font: 'narrow', weight: 400, aspect: .968, ink: .002,
      paints: [whitePop, whitePop, whitePop, yellowPop, yellowPop],
      stroke: '#0b0808', outline: .028, shadow: '#fa6300', rotate: -3.1, tracking: .061, depth: [.034, .053]
    }]
  },
  {
    number: 318, official_id: '8144771429174491959', orientation: 'landscape',
    name: '太可爱啦', english: 'So cute', tags: ['reaction', 'pastel', 'paw-print', 'sparkle', 'wobble'],
    art: 'stars', accent: '#fff4a1', secondary: '#f9dc55', motion: 'wave', duration: .41,
    layout: [{
      text: '太可爱啦', x: .495, y: .51, size: .417, width: .844, ink: .034, entry: 'flip', depth: [.039, .057], font: 'rounded', weight: 850,
      fill: '#fffbef', stroke: '#ff5e88', outline: .12, edge: '#ffe580', shadow: '#c35268', rotate: 0, tracking: .019
    }]
  },
  {
    number: 319, official_id: '8152633700477568973', orientation: 'landscape',
    name: '爱了', english: 'Love it', tags: ['reaction', 'pink-neon', 'gold-glow', 'sparkle'],
    art: 'stars', accent: '#ffe7a7', secondary: '#e466a1', motion: 'pop', duration: .23,
    layout: [{
      text: '爱了', x: .498, y: .501, size: .353, width: .417, font: 'cute', weight: 400, aspect: 1.024, tracking: .061, ink: .021,
      fill: 'linear-gradient(180deg, #ffaac3 0%, #ff74a2 36%, #fd4383 88%)',
      stroke: '#b53563', outline: .017, edge: '#ffe997', shadow: '#ffedb1', depth: [-.011, -.012],
      glow: 'drop-shadow(0 0 6px #fff2ba) drop-shadow(0 0 9px #ffe495) drop-shadow(0 0 11px #ff6dbd)'
    }]
  },
  {
    number: 320, official_id: '8156779134910934019', orientation: 'portrait',
    name: 'City啊', english: 'City, huh?', tags: ['meme', 'sticker', 'gold', 'spark-burst'],
    art: 'stars', accent: '#fff4cf', secondary: '#f9c37b', motion: 'pop', duration: .38,
    layout: [{
      text: 'City啊', x: .515, y: .504, size: .454, width: .726, aspect: 1.02, ink: .016, font: 'rounded', weight: 900, italic: true, tracking: .029,
      fill: 'linear-gradient(180deg, #fffef2 25%, #fff7c9 69%, #ffe68a 100%)',
      stroke: '#39230e', outline: .058, edge: '#ffd535', shadow: '#e58317', depth: [.012, .075]
    }]
  }
]
