import type { FlowerInk, FlowerStyle } from './types'

export const festiveGold: FlowerInk = {
  stops: [[0, '#fffde4'], [40, '#fffad0'], [55, '#fff2ae'], [72, '#ffe689'], [100, '#e8bd5c']]
}
export const flameInk: FlowerInk = {
  stops: [[0, '#fff'], [48, '#fff'], [61, '#fff47b'], [75, '#fffa35'], [100, '#ffe920']]
}
export const tornPaper = {
  fill: '#2a2829', background: 'label', motion: 'chroma', period: .9
} as const
export const powderSnow = {
  fill: { stops: [[0, '#93dffb'], [49, '#91dffb'], [57, '#c3ecff'], [67, '#fff']] },
  strokes: [['#1463b8', .205], ['#46b4f8', .147], ['#055db9', .075], ['#c2eeff', .008]],
  ornament: 'snow', motion: 'sparkle', period: 55 / 30
} as const satisfies Partial<FlowerStyle>

export const stylesA: FlowerStyle[] = [
  {
    number: 1,
    name: '香槟金柔光',
    english: 'Champagne Gold Halo',
    tags: ['金色', '柔光', '香槟', 'gold', 'glow'],
    fill: { stops: [[0, '#e8d3b0'], [35, '#fff4cf'], [65, '#ebd6b5'], [96, '#ffe8c9']] },
    strokes: [['#987956', .031], ['#fff1dc', .012]],
    glow: [['#ddba88a3', .109], ['#ffddad8a', .069]],
    shadows: [['#b88c5594', 0, .026, .072]]
  },
  {
    number: 2,
    name: '橙红放射花盘',
    english: 'Vermilion Sunburst Rosettes',
    tags: ['橙红', '花盘', '放射', '喜庆', 'rosette', 'sunburst'],
    fill: '#fff5ac',
    strokes: [['#db2002', .066]],
    background: 'rosette'
  },
  {
    number: 3,
    name: '金粉与樱粉',
    english: 'Gold and Rose Foil',
    tags: ['金粉', '樱粉', '闪粉', 'pastel', 'foil', '双色'],
    fill: '#fff'
  },
  {
    number: 4,
    name: '黑芯金边漫画',
    english: 'Gold Pop-Art Outline',
    tags: ['漫画', '金边', '黑字', '条纹投影', 'comic', 'outline'],
    fill: '#020101',
    strokes: [['#000', .258], ['#ffbb24', .209]],
    contours: [['#000', .261, .086, .103], ['#fff', .215, .086, .103]]
  },
  {
    number: 5,
    name: '白边黑铬',
    english: 'White-Rimmed Black Chrome',
    tags: ['描边', '黑铬', '黑白', 'chrome', 'outline', 'monochrome'],
    fill: { stops: [[0, '#010101'], [55, '#070707'], [74, '#2a2933'], [100, '#87868b']] },
    strokes: [['#fff', .057]]
  },
  {
    number: 6,
    name: '斑驳白墨',
    english: 'Distressed White Ink',
    tags: ['白字', '斑驳', '旧化', '墨迹', 'distressed', 'white ink'],
    fill: '#fff'
  },
  {
    number: 7,
    name: '薄荷水线',
    english: 'Mint Waterline',
    tags: ['薄荷', '水线', '青色', '双色', '动态', 'mint', 'aqua', 'wave'],
    fill: '#b3fcfa',
    strokes: [['#074244', .062]],
    shadows: [['#160709', .034, .044, .012]],
    motion: 'sweep', period: 1
  },
  {
    number: 8,
    name: '烈焰红金',
    english: 'Crimson and Gold Flames',
    tags: ['火焰', '烈焰', '红金', '动态', 'fire', 'flame'],
    fill: flameInk,
    strokes: [['#fff53b', .206], ['#aa0003', .172], ['#db0000', .151]],
    contours: [['#fff12c', .198, 0, .043], ['#770002', .158, 0, .039]],
    ornament: 'flame', motion: 'flicker', period: 1
  },
  {
    number: 9,
    name: '琥珀金属浮雕',
    english: 'Embossed Amber Gold',
    tags: ['金属', '金色', '浮雕', '琥珀', 'embossed', 'gold'],
    fill: { stops: [[0, '#ffed74'], [26, '#ffcf42'], [36, '#fff6d9'], [43, '#ffe941'], [69, '#ff9e0b'], [85, '#ffdc40'], [100, '#ffed87']] },
    strokes: [['#fff6b4', .179], ['#4b1605', .108], ['#c77618', .02]],
    contours: [['#2b1107', .142, .028, .056]]
  },
  {
    number: 10,
    name: '青墨旧纸条',
    english: 'Teal Ink on Parchment',
    tags: ['青墨', '旧纸', '纸条', '复古', 'teal', 'parchment'],
    fill: '#237e7c',
    background: 'block'
  },
  {
    number: 11,
    name: '拼贴纸片换色',
    english: 'Color-Changing Paper Collage',
    tags: ['剪报', '拼贴', '牛皮纸', '动态', 'collage', 'paper'],
    ...tornPaper
  },
  {
    number: 12,
    name: '雪白雾蓝线贴纸',
    english: 'Pale Blue-Line White Sticker',
    tags: ['白色', '雾蓝', '细描边', '贴纸', 'sticker', 'white'],
    fill: '#fff',
    strokes: [['#fff', .202], ['#93a6cd', .044]]
  },
  {
    number: 13,
    name: '红绸白晕',
    english: 'Scarlet Ribbon Glow',
    tags: ['红绸', '白描边', '柔光', '丝带', 'scarlet', 'glow'],
    fill: '#df2424',
    strokes: [['#fff', .098]],
    glow: [['#ffffff88', .076]]
  },
  {
    number: 14,
    name: '莓紫粉芯厚贴纸',
    english: 'Berry-Purple Bubble Sticker',
    tags: ['紫色', '粉色', '多重描边', '贴纸', 'purple', 'sticker'],
    fill: { stops: [[0, '#ffeef9'], [25, '#ffcdf1'], [44, '#fff6fa'], [67, '#ffc0e9'], [93, '#fff7fd']] },
    strokes: [['#fff', .407], ['#391725', .24], [{ stops: [[0, '#8381da'], [45, '#9077e0'], [100, '#ab3bc4']] }, .195], ['#351711', .077]],
    contours: [['#393536', .407, .044, .056]]
  },
  {
    number: 15,
    name: '描金团花红灯笼',
    english: 'Gilded Scarlet Lanterns',
    tags: ['灯笼', '红金', '喜庆', '春节', 'lantern', 'festive'],
    fill: festiveGold,
    background: 'lantern'
  },
  {
    number: 16,
    name: '裂纹米白',
    english: 'Cracked Ivory',
    tags: ['裂纹', '米白', '做旧', '静态', 'ivory', 'crackle'],
    fill: { stops: [[0, '#f4eaea'], [50, '#eee2da'], [100, '#dfcfc7']] }
  },
  {
    number: 17,
    name: '黑咖双色断面',
    english: 'Espresso Colorblock',
    tags: ['双色', '黑咖', '断面', '静态', 'colorblock', 'espresso'],
    fill: { direction: 'across', stops: [[0, '#f0e6da'], [56, '#f0e6da'], [56, '#493934'], [100, '#493934']] }
  },
  {
    number: 18,
    name: '荧光青柠黑芯',
    english: 'Lime-to-White Neon Outline',
    tags: ['青柠', '荧光绿', '描边', '黑芯', 'lime', 'neon'],
    fill: '#000',
    strokes: [[{ direction: 'line', stops: [[0, '#68f51c'], [18, '#aff780'], [42, '#fff'], [65, '#dbffc3'], [100, '#69f612']] }, .239]]
  },
  {
    number: 19,
    name: '冰锥雪绒',
    english: 'Snowflake Icicles',
    tags: ['冰锥', '雪花', '冬季', '冰蓝', 'icicles', 'snow'],
    fill: { stops: [[0, '#2ad1fc'], [24, '#52d7ff'], [53, '#fff']] },
    strokes: [['#1183dd', .132], ['#3e92cf', .095], ['#dcf6ff', .009]],
    ornament: 'icicle', motion: 'sparkle', period: .9
  },
  {
    number: 20,
    name: '金边红旋盘',
    english: 'Spinning Crimson Medallions',
    tags: ['旋盘', '放射', '金边', '动态', 'medallion', 'spin'],
    fill: festiveGold,
    background: 'coin', motion: 'rotate', period: 1
  },
  {
    number: 21,
    name: '暗玫瑰细霓虹',
    english: 'Dusty Rose Neon Wire',
    tags: ['细描边', '霓虹', '暗粉', '玫瑰', 'neon', 'wire'],
    fill: '#1c1015',
    strokes: [['#fff9f9', .034]],
    glow: [['#da739c47', .09], ['#ce8a9a55', .031]]
  },
  {
    number: 22,
    name: '白字静态切片',
    english: 'Static White Slice Glitch',
    tags: ['切片', '故障', '白字', '静态', 'glitch', 'sliced'],
    fill: '#fff'
  },
  {
    number: 23,
    name: '朱砂印墨',
    english: 'Vermilion Stamp Ink',
    tags: ['朱砂', '红字', '印墨', '静态', 'vermilion', 'ink'],
    fill: { direction: 'diagonal', stops: [[0, '#e34926'], [40, '#d83c18'], [82, '#e64220'], [100, '#cf3516']] }
  },
  {
    number: 24,
    name: '冰蓝飘雪贴纸',
    english: 'Powder Snow Sticker',
    tags: ['冰蓝', '飘雪', '贴纸', '冬季', 'snow', 'sticker'],
    ...powderSnow
  },
  {
    number: 25,
    name: '秋日金橙枫叶',
    english: 'Golden Autumn Maple',
    tags: ['秋天', '枫叶', '金橙', '动态', 'autumn', 'maple'],
    fill: '#fff',
    strokes: [['#c25313', .107], ['#ff853c', .083], ['#ffb570', .012]],
    ornament: 'maple', motion: 'sway', period: 1.4
  }
]
