import { flameInk, tornPaper } from './styles-a'
import type { FlowerStyle } from './types'

export const stylesB: FlowerStyle[] = [
  {
    number: 26,
    name: '暗橄榄细划线',
    english: 'Near-Black Olive Underline',
    tags: ['暗色', '橄榄绿', '细划线'],
    fill: '#17170e', background: 'stripe'
  },
  {
    number: 27,
    name: '灯笼烟花喜字',
    english: 'Lantern and Firework Red',
    tags: ['新年', '灯笼', '烟花', '描边'],
    fill: '#e30a14',
    strokes: [['#e88704', .273], ['#ffd718', .238], ['#ad2906', .153], ['#fffdf9', .093]],
    contours: [['#a33504', .265, 0, .019]],
    ornament: 'confetti', motion: 'shimmer', period: .7
  },
  {
    number: 28,
    name: '金黄黑边浮雕',
    english: 'Black-Rimmed Gold Emboss',
    tags: ['金色', '黑边', '浮雕'],
    fill: { stops: [[0, '#ffc64d'], [28, '#fff879'], [68, '#fffb86'], [100, '#ffbe38']] },
    strokes: [[{ stops: [[0, '#ee4513'], [100, '#ffce1a']] }, .201], ['#080305', .179], ['#a33a03', .055], ['#f5850c', .029]],
    join: 'round'
  },
  {
    number: 29,
    name: '描金红花团',
    english: 'Gilded Red Cloud Medallions',
    tags: ['新年', '红云', '纸纹', '金边'],
    fill: { stops: [[0, '#fbecc6'], [36, '#fff8ce'], [50, '#efddb1'], [86, '#ecd393'], [100, '#ffedb0']] },
    contours: [['#920304', .037, .015, .036], ['#d50a04', .018, .009, .028]],
    background: 'cloud'
  },
  {
    number: 30,
    name: '哑光砂金',
    english: 'Matte Sand Gold',
    tags: ['金色', '砂金', '简约'],
    fill: { stops: [[0, '#f6d779'], [41, '#efbb56'], [69, '#f7d66f'], [100, '#e3ad48']] }
  },
  {
    number: 31,
    name: '黑边熔金火焰',
    english: 'Black-Outlined Molten Gold Flames',
    tags: ['火焰', '金色', '黑边', '炽热'],
    fill: { stops: [[0, '#ffc116'], [51, '#ffad00'], [84, '#ffb800'], [100, '#ffdc62']] },
    strokes: [['#471700', .103], ['#120100', .051]],
    contours: [['#8b2208', .113, 0, .039], ['#4c1600', .096, 0, .026]],
    ornament: 'flame', join: 'miter'
  },
  {
    number: 32,
    name: '跳色撕纸拼贴',
    english: 'Color-Shifting Torn Paper Collage',
    tags: ['拼贴', '纸片', '彩色', '变色'],
    ...tornPaper
  },
  {
    number: 33,
    name: '酸橙黑白贴纸',
    english: 'Acid Lime Monochrome Sticker',
    tags: ['荧光绿', '黑白', '贴纸', '粗描边'],
    fill: '#fff',
    strokes: [['#d2f607', .345], ['#020303', .174]]
  },
  {
    number: 34,
    name: '白字蓝马克笔',
    english: 'White Type on Sky Blue Marker',
    tags: ['天蓝', '白字', '反白', '色带'],
    fill: '#fff', shadows: [['#326478', -.006, .004, .018]],
    background: 'stripe'
  },
  {
    number: 35,
    name: '红焰黄边白金字',
    english: 'Yellow-Rimmed Scarlet Flame Sticker',
    tags: ['烈焰', '红黄', '贴纸', '白金'],
    fill: flameInk,
    strokes: [['#fff331', .239], ['#d90102', .177], ['#ed0000', .154]],
    contours: [['#fff12c', .218, 0, .055], ['#a70001', .178, 0, .049]],
    ornament: 'flame'
  },
  {
    number: 36,
    name: '钴蓝叠边立体字',
    english: 'Cobalt Layered Outline',
    tags: ['钴蓝', '冰白', '多重描边', '立体'],
    fill: { stops: [[0, '#fff'], [53, '#fff'], [85, '#fffee7']] },
    strokes: [['#174bc5', .188], ['#99d8ff', .149], ['#337cde', .079], ['#c2edff', .023]],
    contours: [['#063ea8', .211, .019, .069], ['#2068da', .172, .016, .049], ['#fffca8', .151, .006, .03]]
  },
  {
    number: 37,
    name: '焦糖奶油贴纸',
    english: 'Caramel and Cream Sticker',
    tags: ['焦糖', '奶油', '暖色', '贴纸', '动态'],
    fill: '#ffba4c',
    strokes: [['#fffbea', .224], ['#6b3700', .093]],
    contours: [['#c79069', .228, .035, .045]],
    motion: 'sweep', period: 2
  },
  {
    number: 38,
    name: '青白冷光霓虹',
    english: 'Cyan-White Cold Neon',
    tags: ['青色', '冷光', '霓虹', '简约'],
    fill: '#fff',
    shadows: [['#05eaff', 0, .012, .023], ['#00bbdc', 0, .022, .045], ['#00566b', 0, .018, .071]]
  },
  {
    number: 39,
    name: '黄纸活页夹',
    english: 'Yellow Spiral Notepad',
    tags: ['纸张', '黄色', '活页', '便利贴'],
    fill: '#fffaf6', strokes: [['#1c1113', .064], ['#fbf5bd', .014]],
    background: 'notepad', join: 'miter'
  },
  {
    number: 40,
    name: '冰蓝切面闪光',
    english: 'Ice-Blue Facet Shimmer',
    tags: ['冰蓝', '水晶', '立体', '柔闪'],
    fill: { stops: [[0, '#f9faff'], [39, '#fff'], [55, '#d7f2ff'], [70, '#c6e9ff'], [100, '#bbe1fe']] },
    strokes: [[{ stops: [[0, '#8dd4ff'], [34, '#5eb8f9'], [64, '#178adc'], [100, '#1577c6']] }, .115]],
    contours: [['#145ca4', .117, 0, .036], ['#176eba', .114, 0, .024]],
    motion: 'shimmer', period: .4
  },
  {
    number: 41,
    name: '黑白多层残影',
    english: 'Black and White Echo Stack',
    tags: ['黑白', '多层', '投影', '立体'],
    fill: '#fff', strokes: [['#040405', .064]],
    contours: [
      ['#141414', .069, .18, -.19], ['#585858', .013, .18, -.19],
      ['#181818', .067, .127, -.127], ['#949494', .007, .127, -.127],
      ['#141414', .062, .064, -.065], ['#c5c5c5', .006, .064, -.065]
    ]
  },
  {
    number: 42,
    name: '热橙宽边红字',
    english: 'Hot Orange Wide-Outline Sticker',
    tags: ['红字', '橙色', '黄边', '厚贴纸'],
    fill: '#e00917',
    strokes: [['#ff5800', .441], ['#ffef19', .268], ['#fff', .163]],
    contours: [['#e12200', .437, .041, .069]]
  },
  {
    number: 43,
    name: '朦胧烟金',
    english: 'Smoky Muted Gold Glow',
    tags: ['暗金', '朦胧', '柔光'],
    fill: '#b8a970',
    glow: [['#92814ca6', .068], ['#9b8b52b8', .046]]
  },
  {
    number: 44,
    name: '红金熔岩光边',
    english: 'Scarlet Lava and Gold Halo',
    tags: ['熔岩', '红金', '暖光', '描边'],
    fill: { direction: 'diagonal', stops: [[0, '#c40300'], [48, '#f12d01'], [75, '#d91000'], [100, '#a20d03']] },
    strokes: [['#fc3008', .237], ['#ffe6da', .189], ['#ffeab9', .113], ['#ff9c11', .064]],
    contours: [['#f73604', .242, .018, .052], ['#bb8075', .218, .018, .044]],
    glow: [['#fff9a655', .055]]
  },
  {
    number: 45,
    name: '奶白砖红错版',
    english: 'Ivory with Brick-Red Offset',
    tags: ['奶白', '砖红', '错版', '硬投影'],
    fill: { stops: [[0, '#fffdf2'], [65, '#fffde1'], [100, '#fff5d4']] },
    shadows: [['#e0845b', .023, .023, 0], ['#a53824', .045, .047, 0]]
  },
  {
    number: 46,
    name: '绛红方格白字',
    english: 'Crimson Grid with White Type',
    tags: ['方格', '绛红', '白边', '白字'],
    fill: { stops: [[0, '#fff'], [42, '#fff'], [43, '#dfdfdf'], [63, '#ddd'], [89, '#fff']] },
    background: 'square'
  },
  {
    number: 47,
    name: '浮雕黄铜金字',
    english: 'Beveled Brass Gold',
    tags: ['金属', '黄铜', '浮雕', '斜投影'],
    fill: { stops: [[0, '#ffe363'], [31, '#f3c53d'], [51, '#daa122'], [77, '#ffdf57'], [100, '#ffe45b']] },
    strokes: [['#83450a', .043], ['#c0811e', .021]],
    contours: [['#543915', .054, .065, .07], ['#885221', .052, .05, .055], ['#ffe7a2', .041, .029, .032], ['#c18034', .039, .021, .022]],
    shadows: [['#4d4740', .1, .102, .048]], join: 'miter'
  },
  {
    number: 48,
    name: '跳焰红边金字',
    english: 'Dancing Flames on Red-Rimmed Gold',
    tags: ['火苗', '金黄', '红边', '动态'],
    fill: { stops: [[0, '#fffec8'], [36, '#ffff8b'], [64, '#fff310'], [100, '#ffdf13']] },
    strokes: [['#af0506', .086]],
    contours: [['#ff5701', .089, 0, .052], ['#ed3800', .087, 0, .029]],
    ornament: 'flame', motion: 'glow', period: 1.05, join: 'bevel'
  },
  {
    number: 49,
    name: '玫红黑白细边',
    english: 'Rose Red with Black and White Keylines',
    tags: ['玫红', '黑边', '白色外线'],
    fill: { stops: [[0, '#ff1b33'], [58, '#ff1638'], [74, '#e30f37'], [100, '#960d31']] },
    strokes: [['#fff', .107], ['#050407', .073]]
  },
  {
    number: 50,
    name: '橙红光芒花团',
    english: 'Orange Sunburst Medallions',
    tags: ['金黄', '橙红', '放射光', '动态'],
    fill: '#ffed22',
    strokes: [['#bc1704', .098], ['#e3300d', .072]],
    glow: [['#ff37019c', .022]],
    background: 'rosette', motion: 'glow', period: .96
  }
]
