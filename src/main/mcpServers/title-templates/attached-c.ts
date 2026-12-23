import type { TitleDesign } from './types'

const summerBlue = 'linear-gradient(180deg, #fff 7%, #abd6fb 48%, #43a3f6 96%)'
const summerLime = 'linear-gradient(180deg, #fff 4%, #ecfcc0 47%, #c8f94c 98%)'
const candy = 'linear-gradient(180deg, #fb90c5 0%, #fcd1e6 51%, #fff 90%)'
const goldSequin = 'linear-gradient(150deg, #ffbb8e, #f9bdce 36%, #ffdda5 47%, #f8ccbd 55%, #fff6e1 91%)'

const bakeryCream = 'linear-gradient(180deg, #fff 8%, #fffdc4 43%, #fffc96 79%)'
const bakeryRim = 'drop-shadow(2px 2px 0 #fffeca) drop-shadow(-2px -2px 0 #fffeca)'

// Editable designs reconstructed from the visible title segments, not from reference artwork.
export const ATTACHED_C: readonly TitleDesign[] = [
  {
    number: 69, name: '伪素颜淡妆', english: 'No-makeup makeup', tags: ['makeup', 'sticker', 'lavender'],
    art: 'frame', accent: '#fff5bc', secondary: '#bb86f3', motion: 'pop', duration: .28,
    layout: [{ text: '伪素颜淡妆', x: .495, y: .496, size: .254, width: .763, font: 'display', weight: 400, aspect: 1.334, tracking: .017, fill: 'linear-gradient(180deg, #fff7fb, #ffbfe7 51%, #ffdcf0)', stroke: '#291519', outline: .085, edge: '#817adf', shadow: '#301928', depth: [0, .012], entry: 'punch', ink: .012, glow: 'drop-shadow(8px 0 0 #fff) drop-shadow(-8px 0 0 #fff) drop-shadow(0 8px 0 #fff) drop-shadow(0 -8px 0 #fff)' }]
  },
  {
    number: 70, name: '快乐碎片', english: 'Moments of joy', tags: ['vlog', 'brackets', 'sticker'],
    art: 'frame', accent: '#f5ee5b', secondary: '#fff495', motion: 'type', duration: .29,
    layout: [{ text: '快乐碎片', size: .38, width: .782, fill: 'linear-gradient(180deg, #fa290f, #c40900)', stroke: '#fff9c8', outline: .105, edge: '#f9ffff', shadow: '#137dcb', entry: 'flip', ink: .054, font: 'rounded', tilt: [5, -5, 2, -2], depth: [.006, .066] }]
  },
  {
    number: 71, name: '好吃', english: 'Delicious', tags: ['food', 'bakery', 'repeating-sticker'],
    art: 'orbit', accent: '#e58931', secondary: '#ffd17b', motion: 'slide', duration: .75,
    layout: [{ text: '好吃', y: .5, size: .36, width: .434, font: 'rounded', weight: 400, aspect: 1.01, tracking: .026, fill: bakeryCream, stroke: '#8f3400', outline: .115, edge: '#ff6900', shadow: '#dd4325', ink: .079, depth: [0, .043], glow: bakeryRim }]
  },
  {
    number: 72, name: '夏日必喝', english: 'Summer sips', tags: ['drinks', 'summer', 'split-color'],
    art: 'rays', accent: '#fff2ab', secondary: '#fffbe5',
    layout: [{ text: '夏日必喝', x: .489, y: .508, size: .204, width: .582, font: 'speed', weight: 400, stroke: '#0b0a0a', outline: .112, edge: '#fff', shadow: '#ffd25a', tracking: .019, ink: .037, aspect: 1.514, depth: [0, .046], paints: [summerBlue, summerBlue, summerLime, summerLime] }]
  },
  {
    number: 73, name: '恋夏风穿搭', english: 'Daily summer outfit', tags: ['fashion', 'eyebrow', 'sparkle'],
    art: 'stars', accent: '#fcffff', secondary: '#afdcff', motion: 'pop', duration: .34,
    layout: [
      { text: 'DAILY OUTFIT', y: .335, size: .091, width: .39, fill: '#d7efff', weight: 600, tracking: .089, ink: .007 },
      { text: '恋夏风穿搭', y: .572, size: .312, width: .712, fill: 'linear-gradient(180deg, #fff9a0 12%, #fffed7 70%)', stroke: '#263148', outline: .085, edge: '#d4eeff', shadow: '#669acd', ink: .045, depth: [0, .043] }
    ]
  },
  {
    number: 74, name: '吊带背心', english: 'Camisole', tags: ['fashion', 'star-wand', 'capsule'],
    art: 'pill', accent: '#e46fb3', secondary: '#739adf', motion: 'slide', duration: .43,
    layout: [{ text: '吊带背心', x: .6, size: .254, width: .542, font: 'rounded', fill: '#fffbfd', stroke: '#342633', outline: .067, edge: '#9a456a', plate: 'linear-gradient(115deg, #e572b8, #ff99c7 37%, #ff9ac8 65%, #ed75b2)', ink: .04, shape: { width: 665, height: 182, radius: '80px', shadow: 'inset 0 0 8px #ffebffad' } }]
  },
  {
    number: 75, name: '万圣节妆容', english: 'Halloween makeup', tags: ['makeup', 'halloween', 'wings', 'neon'],
    art: 'wings', accent: '#e4ddff', secondary: '#8170ce', motion: 'type', duration: .54,
    layout: [{ text: '万圣节妆容', x: .512, y: .566, size: .27, width: .771, weight: 400, fill: 'linear-gradient(180deg, #f1a21c, #f8cd38 45%, #ffe96b)', stroke: '#b400c8', outline: .084, edge: '#a500fb', shadow: '#5004cb', entry: 'focus', ink: .022, depth: [0, .024], glow: 'drop-shadow(0 0 6px #5a13ff) drop-shadow(0 0 11px #2800a9)' }]
  },
  {
    number: 76, name: '必点菜', english: 'Must-order dish', tags: ['food', 'speech-bubble', 'glint'],
    art: 'speech', accent: '#fff4b8', secondary: '#d7381a', motion: 'pop', duration: .36,
    layout: [{ text: '必点菜', x: .498, y: .433, size: .178, width: .339, fill: '#c9260d', stroke: '#f0a340', outline: .022, italic: true, tracking: -.017, ink: .058, aspect: 1.23, depth: [.008, .026] }]
  },
  {
    number: 77, name: '今日食也野', english: 'Wild eats today', tags: ['food', 'vertical', 'price', 'impact'],
    art: 'burst', accent: '#fc5733', secondary: '#ffab45', motion: 'pop', duration: .34,
    layout: [
      { text: '今日食也野', y: .406, size: .137, width: .2, fill: 'linear-gradient(180deg, #fff4cb, #f5ebbb)', stroke: '#638c75', outline: .068, edge: '#ffd281', orient: 'vertical', ink: .047, aspect: 1.09, italic: true },
      { text: '¥22', y: .857, size: .135, width: .22, fill: '#ffe265', stroke: '#2f1c0f', outline: .11, edge: '#ffc751', rotate: -8, delay: .24, ink: .041, aspect: 1.24 }
    ]
  },
  {
    number: 78, name: '满足价', english: 'Satisfying price', tags: ['commerce', 'price', 'numerals'],
    motion: 'type', duration: .65,
    layout: [
      { text: '满足价', x: .312, y: .393, size: .136, width: .253, fill: '#e93421', stroke: '#fff9d2', outline: .092, shadow: '#781610', italic: true, entry: 'flip', ink: .047, duration: .223 },
      { text: '¥', x: .409, y: .644, size: .151, width: .076, fill: '#fff17b', stroke: '#a32815', outline: .11, edge: '#ffeeb3', ink: .037, motion: 'pop', duration: .183 },
      { text: '129', x: .652, y: .502, size: .565, width: .333, fill: 'linear-gradient(180deg, #fffbe0 20%, #fff36c 92%)', stroke: '#bc210f', outline: .035, shadow: '#83150d', italic: true, tracking: .022, delay: .037, entry: 'roll', ink: .069, aspect: .647, depth: [0, .026], glow: 'drop-shadow(0 0 13px #fb61199c)' }
    ]
  },
  {
    number: 79, name: '全力以赴', english: 'Give it your all', tags: ['sports', 'sprint', 'slashing-lines'],
    art: 'lines', accent: '#ff721c', secondary: '#ffcc29', motion: 'slide', duration: .35,
    layout: [{ text: '全力以赴', x: .496, y: .489, size: .312, width: .824, font: 'narrow', weight: 900, aspect: 1.502, tracking: .02, fill: 'linear-gradient(180deg, #fff72b 6%, #ffe41e 54%, #ffd214 95%)', stroke: '#301006', outline: .025, shadow: '#72170e', italic: true, rotate: -3, entry: 'streak', ink: .009, depth: [.016, .055] }]
  },
  {
    number: 80, name: '小众宝藏款', english: 'Hidden gem', tags: ['commerce', 'chevrons', 'lime'],
    art: 'chevrons', accent: '#edff3c', secondary: '#cedb22', motion: 'pop', duration: .22,
    layout: [{ text: '小众宝藏款', x: .499, y: .493, size: .207, width: .723, font: 'narrow', weight: 900, aspect: 1.55, tracking: .04, fill: 'linear-gradient(180deg, #fff, #e8e8ed 77%, #fafafa)', stroke: '#030303', outline: .096, shadow: '#fff000', italic: true, ink: .007, depth: [-.018, .076] }]
  },
  {
    number: 81, name: '为梦想而战', english: 'Fight for your dreams', tags: ['sports', 'speed', 'underline'],
    art: 'chevrons', accent: '#267ed1', secondary: '#f55a14', motion: 'slide', duration: .38,
    layout: [{ text: '为梦想而战', size: .355, width: .847, fill: 'linear-gradient(180deg, #ffffff 36%, #c6e8ff 66%, #79afd9)', stroke: '#163653', outline: .055, edge: '#f89354', shadow: '#126fbc', italic: true, rotate: -2, entry: 'streak', ink: .056, depth: [.033, .065] }]
  },
  {
    number: 82, name: '热销爆款', english: 'Hot bestseller', tags: ['commerce', 'flare', 'confetti'],
    art: 'stars', accent: '#ffe287', secondary: '#ff8e33', motion: 'sweep', duration: .48,
    layout: [{ text: '热销爆款', size: .316, width: .724, fill: 'linear-gradient(180deg, #ffffff 26%, #fff7c7 68%, #ffd269)', stroke: '#9a260d', outline: .037, shadow: '#f14f13', italic: true, tracking: -.018, ink: .055, depth: [0, .067], glow: 'drop-shadow(0 0 9px #ff662388)' }]
  },
  {
    number: 83, name: '好物推荐', english: 'Product picks', tags: ['commerce', 'recommendation', 'gold-sticker'],
    art: 'doodle', accent: '#febf27', secondary: '#ffdc65', motion: 'type', duration: .37,
    layout: [{ text: '好物推荐', x: .486, y: .51, size: .369, width: .77, font: 'speed', weight: 400, aspect: 1.11, tracking: .014, fill: '#ffb216', stroke: '#fff5f9', outline: .085, edge: '#fff7f2', shadow: '#8d0301', entry: 'flip', ink: .039, depth: [-.011, .048], glow: 'drop-shadow(-2px 5px 0 #8d0301)' }]
  },
  {
    number: 84, name: '超级补贴日', english: 'Super savings day', tags: ['commerce', 'laurel', 'glow'],
    art: 'laurel', accent: '#ffdf83', secondary: '#a97125', motion: 'sweep', duration: .38,
    layout: [{ text: '超级补贴日', y: .485, size: .243, width: .706, font: 'narrow', weight: 900, aspect: 1.294, tracking: .045, fill: 'linear-gradient(180deg, #fff 49%, #ffff82 99%)', stroke: '#ae2204', outline: .027, shadow: '#ff3300', ink: .011, depth: [0, .049], glow: 'drop-shadow(0 0 8px #ff4402bf)' }]
  },
  {
    number: 85, name: '必吃榜', english: 'Must-eat list', tags: ['food', 'ranking', 'lightning'],
    art: 'rays', accent: '#fcf729', secondary: '#eafa28',
    layout: [{ text: '必吃榜', y: .52, size: .39, width: .576, fill: 'linear-gradient(170deg, #f63b20 10%, #ffac1c 58%, #ff5812 90%)', stroke: '#451708', outline: .09, edge: '#fff8e4', shadow: '#d81614', tracking: -.02, ink: .059, tilt: [-9, 0, 8], depth: [.003, .041] }]
  },
  {
    number: 86, name: '面包脑袋', english: 'Bread head', tags: ['food', 'toast', 'bear', 'sparkle'],
    art: 'paper', accent: '#ffe0a2', secondary: '#b6531d', motion: 'type', duration: .28,
    layout: [{ text: '面包脑袋', y: .48, size: .301, width: .67, font: 'brush', fill: '#fff0a9', stroke: '#6d290f', outline: .122, edge: '#fcbf47', shadow: '#a63212', rotate: -4, entry: 'punch', ink: .024, tilt: [-3, -1, 4, -6] }]
  },
  {
    number: 87, name: '宅家美食vlog', english: 'At-home food vlog', tags: ['food', 'vlog', 'lime-sticker'],
    art: 'doodle', accent: '#8ddd25', secondary: '#ff9f27', motion: 'type', duration: .57,
    layout: [{ text: '宅家美食vlog', x: .494, y: .49, size: .204, width: .788, font: 'rounded', weight: 400, fill: 'linear-gradient(180deg, #fff 80%, #f3e9dc)', stroke: '#80b711', outline: .135, edge: '#d5f447', shadow: '#fff044', tracking: .093, entry: 'spring', ink: .079, depth: [0, .038], glow: 'drop-shadow(0 5px 0 #ff8b00)' }]
  },
  {
    number: 88, name: '质感拉满', english: 'Premium look', tags: ['commerce', 'gold', 'sunburst'],
    art: 'rays', accent: '#d6a73c', secondary: '#ffec9b', motion: 'stamp', duration: .32,
    layout: [{ text: '质感拉满', y: .498, size: .339, width: .786, font: 'display', weight: 400, aspect: 1.302, tracking: .004, fill: 'linear-gradient(180deg, #ffad32, #ffce67 21%, #ffedb9 47%, #ffe5a5 61%, #ff9f20 98%)', stroke: '#910400', outline: .076, edge: '#fffaf0', shadow: '#8d0301', entry: 'punch', ink: .023, depth: [0, .054], glow: 'drop-shadow(5px 0 0 #fffaf0) drop-shadow(-5px 0 0 #fffaf0)' }]
  },
  {
    number: 89, name: '超级推荐', english: 'Highly recommended', tags: ['commerce', 'thumbs-up', 'blue-sticker', 'underline'],
    art: 'lines', accent: '#ffbe22', secondary: '#ffdb57', motion: 'slide', duration: .38,
    layout: [{ text: '超级推荐', x: .5, y: .542, size: .376, width: .823, font: 'heavy', weight: 400, aspect: .961, tracking: .012, fill: 'linear-gradient(180deg, #cef6ff, #81dbfb 33%, #c1fcff 48%, #fff 55%)', stroke: '#055ab4', outline: .108, edge: '#ffd50b', shadow: '#ff9200', rotate: -5, entry: 'streak', ink: .009, depth: [0, .024] }]
  },
  {
    number: 90, name: '碳水星人', english: 'Carb lover', tags: ['food', 'bakery', 'pastry-stars'],
    art: 'stars', accent: '#ffc459', secondary: '#ca6c24', motion: 'pop', duration: .46,
    layout: [{ text: '碳水星人', x: .508, y: .5, size: .265, width: .724, font: 'rounded', weight: 400, aspect: 1.011, tracking: .166, fill: bakeryCream, stroke: '#8f3400', outline: .121, edge: '#ff6900', shadow: '#dd4325', entry: 'tumble', ink: .073, depth: [0, .043], glow: bakeryRim }]
  },
  {
    number: 91, name: '铜锣烧', english: 'Dorayaki', tags: ['food', 'bakery', 'curl-arrow', 'chevrons'],
    art: 'arrow', accent: '#fabc66', secondary: '#cf631f', motion: 'pop', duration: .34,
    layout: [{ text: '铜锣烧', y: .342, size: .44, width: .69, font: 'rounded', fill: 'linear-gradient(180deg, #fffdea 28%, #fff0a2)', stroke: '#8e3613', outline: .107, edge: '#ffb764', shadow: '#b13f12', weight: 800, ink: .018, tilt: [-2, -4, 3], depth: [0, .04] }]
  },
  {
    number: 92, name: '美哭', english: 'So beautiful', tags: ['beauty', 'flourish', 'sparkle'],
    art: 'doodle', accent: '#d889a4', secondary: '#fff4fb',
    layout: [{ text: '美哭', x: .506, y: .495, size: .285, width: .302, fill: 'linear-gradient(180deg, #ffffff 42%, #ffe9f1)', stroke: '#974654', outline: .018, shadow: '#803645', italic: true, tracking: .012, ink: .016, depth: [.012, .037] }]
  },
  {
    number: 93, name: '甜酷暴击', english: 'Sweet and fierce', tags: ['beauty', 'hearts', 'pink-sticker'],
    art: 'hearts', accent: '#f14a9e', secondary: '#ffabd2', motion: 'stamp', duration: .47,
    layout: [{ text: '甜酷暴击', x: .503, y: .5, size: .299, width: .696, font: 'display', weight: 400, stroke: '#311c18', outline: .063, edge: '#f657a7', shadow: '#cf235e', depth: [0, .016], entry: 'flip', ink: .028, aspect: 1.316, tracking: .003, paints: [candy, goldSequin, candy, candy] }]
  },
  {
    number: 94, name: '用户名 · 基本资料职务介绍', english: 'Profile and role', tags: ['lower-third', 'nameplate', 'introduction', 'gradient'],
    motion: 'type', duration: .57,
    layout: [
      { text: '用户名', x: .31, y: .373, size: .205, width: .35, fill: '#fffdf6', plate: 'linear-gradient(105deg, #fc8a1a 6%, #f7be5d 42%, #ffebae 57%, #ffecaf00 94%)', shadow: '#966338', italic: true, motion: 'static', ink: .049, depth: [.014, .026], shape: { width: 589, height: 163, dx: 69, dy: -2 } },
      { text: '基本资料职务介绍', x: .49, y: .665, size: .162, width: .7, fill: '#f5fdff', plate: 'linear-gradient(90deg, #fff4b9 0% 1.8%, transparent 1.8% 86%, #0000), linear-gradient(90deg, #085bac 0%, #003783 54%, #032463 78%, #01123900)', shadow: '#062452', motion: 'static', ink: .037, depth: [.026, .042], shape: { width: 831, height: 153, dx: 14 } }
    ]
  },
  {
    number: 95, name: '必点！！推荐料理', english: 'Must-order recommendation', tags: ['food', 'comic', 'halftone', 'two-line'],
    art: 'comic', accent: '#f24e38', secondary: '#fff0cb', motion: 'pop', duration: .4,
    layout: [
      { text: '必点！！', x: .491, y: .447, size: .101, width: .262, fill: '#ffe262', stroke: '#c14a24', outline: .018, shadow: '#124da0', italic: true, delay: 7 / 30, aspect: 1.14, ink: .026, depth: [-.068, .056] },
      { text: '推荐料理', x: .483, y: .568, size: .106, width: .254, fill: '#ffe262', stroke: '#c14a24', outline: .018, shadow: '#124da0', italic: true, delay: 7 / 30, aspect: 1.06, ink: .026, depth: [-.068, .056] }
    ]
  },
  {
    number: 96, name: 'WOW', english: 'Wow cloud', tags: ['reaction', 'comic', 'cloud'],
    art: 'cloud', accent: '#ffe744', secondary: '#f15b68', motion: 'pop', duration: .43,
    layout: [{ text: 'WOW', x: .511, y: .493, size: .37, width: .325, fill: '#fffcff', stroke: '#c7a7f5', outline: .016, shadow: '#ab7ada', rotate: -8, tracking: .017, delay: 6 / 30, ink: .048, aspect: .692, italic: true, depth: [.024, .033] }]
  },
  {
    number: 97, name: '去班味叠穿', english: 'Off-duty layers', tags: ['fashion', 'tape', 'peach', 'layered'],
    art: 'tape', accent: '#d88262', secondary: '#ffde9e', motion: 'pop', duration: .28,
    layout: [{ text: '去班味叠穿', size: .246, width: .641, font: 'serif', fill: 'linear-gradient(180deg, #fff2b4, #fff8dd)', stroke: '#9f564b', outline: .046, shadow: '#bb7757', weight: 700, ink: .02, depth: [0, .043] }]
  },
  {
    number: 98, name: '今日速递', english: 'Today’s dispatch', tags: ['news', 'time', 'slanted-plates', 'red-and-white'],
    motion: 'sweep', duration: .61,
    layout: [
      { text: 'AM7:00', x: .344, y: .308, size: .096, width: .222, fill: '#343031', weight: 800, italic: true, ink: .024, aspect: 1.06 },
      { text: '今日', x: .331, y: .543, size: .222, width: .257, fill: 'linear-gradient(180deg, #ffffff 15%, #f9f6f6 53%, #d6b8b9 87%, #fff)', plate: 'linear-gradient(180deg, #c51024, #9a0216)', italic: true, ink: .048, aspect: 1.115, shape: { width: 650, height: 178, dx: 165, skew: -8, radius: '17px 0 17px 0' } },
      { text: '速递', x: .657, y: .543, size: .22, width: .257, fill: '#970d11', plate: 'linear-gradient(155deg, #ffffff 30%, #efebeb 72%, #fff9f9)', italic: true, ink: .052, aspect: 1.125, shape: { width: 310, height: 178, dx: -2, skew: -8, radius: '0 0 19px 0' } }
    ]
  },
  {
    number: 99, name: '@用户名 · 出品', english: 'Produced by', tags: ['credit', 'handle', 'slanted-plates', 'red-and-white'],
    motion: 'sweep', duration: .72,
    layout: [
      { text: '@用户名', x: .47, y: .411, size: .139, width: .337, fill: '#860d12', plate: 'linear-gradient(160deg, #ffffff 26%, #efeded 72%, #fffafa)', italic: true, ink: .05, aspect: 1.31, shape: { width: 421, height: 160, skew: -7, radius: '34px 0 34px 0' } },
      { text: '出品', x: .639, y: .584, size: .129, width: .16, fill: '#fffafa', plate: 'linear-gradient(180deg, #c7081b, #a00814)', italic: true, ink: .047, aspect: 1.21, shape: { width: 239, height: 121, skew: -7, radius: '28px 0 28px 0' } }
    ]
  },
  // #100 (297–300 s) contains only black frames. Preserve the subsequent reference numbers.
  {
    number: 101, name: '芒芒脆啵啵', english: 'Crunchy mango boba', tags: ['drinks', 'price', 'mango', 'speech-bubble'],
    art: 'speech', accent: '#ffb930', secondary: '#efa11f', motion: 'pop', duration: .54,
    layout: [
      { text: '芒芒脆啵啵', y: .404, size: .177, width: .504, fill: '#fff1c5', stroke: '#659c51', outline: .075, edge: '#ffe099', shadow: '#8d822e', italic: true, delay: .34, entry: 'drop', ink: .035, duration: .249 },
      { text: '19元', x: .455, y: .559, size: .123, width: .184, fill: '#f2432b', stroke: '#fff5bc', outline: .092, italic: true, tracking: -.027, delay: .33, ink: .047, duration: .174, aspect: 1.19 }
    ]
  },
  {
    number: 102, name: '毛绒背景', english: 'Plush patch', tags: ['cozy', 'felt', 'stitched', 'pink'],
    art: 'stitched', accent: '#c5bdbe', secondary: '#e3a6b6', motion: 'type', duration: .53,
    layout: [{ text: '毛绒背景', size: .342, width: .765, font: 'rounded', fill: 'linear-gradient(180deg, #ffdee9 14%, #edb6c5 76%, #f9cdd8)', stroke: '#aa7d87', outline: .057, shadow: '#83656f', weight: 500, delay: .055, entry: 'type', ink: .02, tilt: [-4, 2, -3, 4], depth: [.006, .043] }]
  }
]
