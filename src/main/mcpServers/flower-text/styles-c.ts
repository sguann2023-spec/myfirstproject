import { festiveGold, powderSnow } from './styles-a'
import type { FlowerInk, FlowerStyle } from './types'

const snowGlass = {
  fill: { stops: [[0, '#80adfa'], [21, '#84aeff'], [45, '#b7ceff'], [74, '#fff']] },
  strokes: [['#adcaff', .109], ['#3780fb', .078], ['#96c4ff', .009]],
  glow: [['#dfdddf58', .035]], ornament: 'snow', motion: 'sparkle', period: 47 / 30
} as const satisfies Partial<FlowerStyle>
const ice: FlowerInk = { stops: [[0, '#baf0ff'], [45, '#88dbff'], [48, '#fff'], [100, '#fff']] }

export const stylesC: FlowerStyle[] = [
  {
    number: 51,
    name: '粉蓝极光',
    english: 'Pastel Aurora',
    tags: ['粉蓝', '渐变', '柔和', 'pastel', 'aurora'],
    fill: { direction: 'line', stops: [[0, '#f6c8ff'], [54, '#d6cfff'], [100, '#abd4ff']] }
  },
  {
    number: 52,
    name: '柠黄冰蓝贴纸',
    english: 'Lemon Ice Sticker',
    tags: ['蓝白', '黄边', '贴纸', 'ice', 'sticker'],
    fill: ice,
    strokes: [['#ff8600', .191], ['#ffdf00', .151], ['#0754a6', .082], ['#87d0ff', .011]],
    contours: [['#f18100', .19, .012, .024]]
  },
  {
    number: 53,
    name: '霓彩描边',
    english: 'Candy Neon Outline',
    tags: ['黄白', '青粉', '多重描边', 'neon', 'sticker'],
    fill: { stops: [[0, '#fff'], [43, '#fff'], [57, '#fffec5'], [86, '#ffff83']] },
    strokes: [['#09ecfa', .189], ['#fff', .12], ['#1455cf', .068]],
    contours: [['#ef31b3', .189, -.023, .075], ['#b968dc', .18, .046, .049], ['#839afa', .179, .033, .042]]
  },
  {
    number: 54,
    name: '冰晶飘雪',
    english: 'Snowfall Ice',
    tags: ['冰蓝', '蓝描边', '雪花', 'ice', 'snow'],
    ...powderSnow
  },
  {
    number: 55,
    name: '飞雪琉璃',
    english: 'Snow Glass',
    tags: ['飞雪', '蓝白', '冰晶', 'frost', 'snow'],
    ...snowGlass
  },
  {
    number: 56,
    name: '飞雪琉璃（二）',
    english: 'Snow Glass II',
    tags: ['飞雪', '蓝白', '冰晶', 'frost', 'snow'],
    ...snowGlass
  },
  {
    number: 57,
    name: '蓝紫霓虹',
    english: 'Ultraviolet Neon',
    tags: ['青色', '紫色', '黑描边', 'neon', 'ultraviolet'],
    fill: { stops: [[0, '#fafafd'], [42, '#f5f6fc'], [66, '#82dafe'], [92, '#3a9efe']] },
    strokes: [[{ stops: [[0, '#b4b7d8'], [100, '#503492']] }, .129], ['#090519', .067]],
    glow: [['#88009691', .082]]
  },
  {
    number: 58,
    name: '碎银星尘',
    english: 'Silver Stardust',
    tags: ['银灰', '碎钻', '星尘', 'silver', 'glitter'],
    fill: '#a5afbf', ornament: 'sparkle', motion: 'shimmer', period: 2
  },
  {
    number: 59,
    name: '奶油彩虹叠影',
    english: 'Cream Rainbow Stack',
    tags: ['奶油', '彩虹', '立体叠影', 'cream', 'extruded'],
    fill: { stops: [[0, '#fff5e1'], [51, '#fff8dc'], [95, '#ffe7ba']] },
    strokes: [['#d97630', .028], ['#ffdb9f', .015]],
    contours: [
      ['#ff927c', .074, .11, .129], ['#ba1624', .069, .096, .102],
      ['#f24523', .065, .082, .087], ['#38b9f7', .061, .064, .07],
      ['#fa4e32', .057, .049, .054], ['#ffdcab', .041, .026, .029]
    ]
  },
  {
    number: 60,
    name: '月白柔光',
    english: 'Moonlit Lavender',
    tags: ['月白', '淡紫', '柔光', 'lavender', 'halo'],
    fill: { direction: 'diagonal', stops: [[0, '#d6d1ff'], [25, '#fff'], [55, '#e8e3ff'], [75, '#fff'], [100, '#dfdaff']] },
    glow: [['#9b93ea70', .07]]
  },
  {
    number: 61,
    name: '蜜桃星芒',
    english: 'Peach Star Marquee',
    tags: ['蜜桃色', '棕边', '星芒', 'peach', 'twinkle'],
    fill: '#f4937c', strokes: [['#443127', .129]],
    ornament: 'sparkle', motion: 'sparkle', period: 1
  },
  {
    number: 62,
    name: '清透冰蓝',
    english: 'Icy Cyan Fade',
    tags: ['蓝白', '清透', '渐变', 'cyan', 'frost'],
    fill: { stops: [[0, '#fff'], [32, '#fff'], [51, '#dbf6ff'], [95, '#78e4ff']] },
    shadows: [['#1997d05e', 0, .029, .048]]
  },
  {
    number: 63,
    name: '朱红金边福签',
    english: 'Red and Gold Fortune Tiles',
    tags: ['中国风', '新年', '红金', '菱形', 'lantern festival'],
    fill: festiveGold, background: 'diamond'
  },
  {
    number: 64,
    name: '撞色拼贴',
    english: 'Color Block Collage',
    tags: ['撞色', '拼贴', '糖果色', 'collage', 'color block'],
    fill: '#f0f9bb', palette: ['#f957ab', '#c5f3fb', '#fffac3', '#424bd5'],
    strokes: [['#223990', .024]], background: 'block'
  },
  {
    number: 65,
    name: '金边冰蓝贴纸',
    english: 'Gold-Rimmed Ice Sticker',
    tags: ['冰蓝', '橙金', '粗描边', 'gold', 'sticker'],
    fill: ice,
    strokes: [['#ff9300', .209], ['#ffdc11', .153], ['#0752aa', .087], ['#7dccff', .012]],
    contours: [['#ed7e00', .205, .017, .026]]
  },
  {
    number: 66,
    name: '暗红热焰',
    english: 'Dark Ember Outline',
    tags: ['暗红', '白边', '黑叠影', 'ember', 'glow'],
    fill: { stops: [[0, '#960300'], [40, '#640300'], [67, '#9d0500'], [100, '#750100']] },
    strokes: [['#fff', .069]], contours: [['#030101', .088, 0, .078]],
    glow: [['#a20505a3', .107], ['#710000d0', .071]]
  },
  {
    number: 67,
    name: '焦糖暖边',
    english: 'Caramel Halo',
    tags: ['奶白', '焦糖', '暖光', 'caramel', 'glow'],
    fill: { stops: [[0, '#fff'], [47, '#ebd4c6'], [85, '#fff']] },
    strokes: [['#be612d', .118], ['#341708', .066]], glow: [['#fc8037b5', .029]]
  },
  {
    number: 68,
    name: '柠檬渐亮',
    english: 'Lemon Fade',
    tags: ['白黄', '柠檬', '简洁', 'lemon', 'gradient'],
    fill: { stops: [[0, '#fff'], [29, '#fff'], [51, '#ffffa1'], [88, '#fffd14']] }
  },
  {
    number: 69,
    name: '粉紫色差',
    english: 'Pastel Chromatic Offset',
    tags: ['白字', '粉紫', '错位叠影', 'chroma', 'offset'],
    fill: '#fff', contours: [[{ stops: [[0, '#a19aff'], [45, '#a69df1'], [90, '#e6a6d4']] }, 0, .041, .049]]
  },
  {
    number: 70,
    name: '招财金币',
    english: 'Lucky Gold Coins',
    tags: ['金币', '红白', '新年', 'coin', 'lucky'],
    fill: '#fffdf7', strokes: [['#bd0f07', .177], ['#d5140e', .158], ['#ffe44f', .018]], background: 'coin'
  },
  {
    number: 71,
    name: '玫瑰红晕',
    english: 'Rose Blush Outline',
    tags: ['粉白', '玫红', '柔光', 'rose', 'blush'],
    fill: { stops: [[0, '#ffc3bd'], [54, '#ffe6ea'], [84, '#fff']] },
    strokes: [['#a4233d', .067], ['#d68d8e', .021]], glow: [['#cf084abb', .031]]
  },
  {
    number: 72,
    name: '幻紫残影',
    english: 'Violet Afterimage',
    tags: ['蓝白', '深紫', '残影', 'violet', 'echo'],
    fill: { stops: [[0, '#fff'], [42, '#fff'], [57, '#d9e6ff'], [82, '#849ed9'], [100, '#ac77bb']] },
    strokes: [[{ stops: [[0, '#80718d'], [100, '#a579aa']] }, .127], ['#1d0636', .068]],
    shadows: [['#998baa80', -.126, -.107, .022], ['#76628799', -.23, -.145, .034], ['#5b038788', 0, .128, .117]]
  },
  {
    number: 73,
    name: '珠光淡粉',
    english: 'Pearly Pink Fade',
    tags: ['粉白', '珠光', '渐变', 'pearl', 'pink'],
    fill: { stops: [[0, '#fff'], [50, '#fff'], [62, '#f8e8ed'], [90, '#eec2d0']] },
    glow: [['#c577905b', .035]]
  },
  {
    number: 74,
    name: '珊瑚红霓虹',
    english: 'Coral Neon Outline',
    tags: ['珊瑚红', '白边', '霓虹', 'coral', 'neon'],
    fill: '#ff5451', strokes: [['#fb4244', .079], ['#fff', .044]],
    contours: [['#af2728', .082, .027, .038]],
    glow: [['#ff604399', .049], ['#ff9c7c88', .027]], join: 'miter'
  },
  {
    number: 75,
    name: '炽橙紫焰',
    english: 'Orange Flame Halo',
    tags: ['橙红', '暖白', '紫红光晕', 'flame', 'halo'],
    fill: { direction: 'across', stops: [[0, '#ed4720'], [29, '#f3572b'], [51, '#ffb48d'], [74, '#f78357'], [100, '#f94924']] },
    contours: [['#400a26', .026, .006, .013]], strokes: [['#fff6da', .009]],
    glow: [['#ba2587', .086], ['#ff8a68', .068], ['#fff1c3', .059], ['#fff4de', .032]]
  }
]
