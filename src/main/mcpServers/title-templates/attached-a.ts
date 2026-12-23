import type { TitleDesign } from './types'

const candy = 'linear-gradient(180deg, #ff90c6 6%, #ffbadd 37%, #ffdfed 61%, #fffdfb 92%)'
const goldSequin = 'linear-gradient(159deg, #ffe4ac 8%, #ecac7f 16%, #fff4bc 21%, #dda575 25%, #ffe3a5 29%, #ffceac 38%, #ffe9b9 45%, #fff4d7 76%, #fff2dc 94%)'
// The white die cut follows the edited outline, including each letter's entrance.
const sticker = 'drop-shadow(0 5px 0 #bd3cbe) drop-shadow(4px 4px 0 #fff) drop-shadow(-4px -4px 0 #fff) drop-shadow(-4px 4px 0 #fff) drop-shadow(4px -4px 0 #fff) drop-shadow(4px 6px 1px #29242b)'

// First 34 three-second cuts of the attached reel. All lettering remains editable;
// entrance timings come from in-cut frame samples rather than the catalog stills.
export const ATTACHED_A: readonly TitleDesign[] = [
  {
    number: 1, name: '品质优选', english: 'Quality Pick', tags: ['电商', '品质', '金红', '斜体', '速度线'],
    art: 'lines', accent: '#f65124', secondary: '#fff0cf', motion: 'type', duration: 0.31,
    layout: [
      { text: '品质优选', y: .49, size: 0.37, width: 0.76, fill: 'linear-gradient(180deg, #fff 52%, #fff2c2 82%, #ffb04e 100%)', stroke: '#681615', outline: .043, shadow: '#ff832e', italic: true, weight: 950, tracking: .036, entry: 'flip', ink: .058, aspect: 1.09, depth: [0, .055], glow: 'drop-shadow(0 0 6px #ff591c96)' },
    ],
  },
  {
    number: 2, name: '骏马招财', english: 'Galloping Fortune', tags: ['春节', '招财', '金元宝', '铜钱', '红金'],
    art: 'coin', accent: '#ffcb56', secondary: '#c2111d',
    layout: [
      { text: '骏马招财', font: 'rounded', y: .571, size: 0.35, width: 0.79, fill: 'linear-gradient(180deg, #fff1a9, #ffde65)', stroke: '#b70d1c', outline: .207, edge: '#630b10', shadow: '#75140d', weight: 850, tracking: .008, ink: .033, tilt: [-4, 3, -3, 4], depth: [0, .035] },
    ],
  },
  {
    number: 3, name: '福马迎春', english: 'Auspicious Spring', tags: ['春节', '书法', '金箔', '金粉', '粒子', '祥云', '山峦'],
    art: 'cloud', accent: '#bf1110', secondary: '#ffe69a', motion: 'draw', duration: .37,
    layout: [
      { text: '福马迎春', font: 'inkBrush', x: .504, y: .521, size: .47, width: .9, fill: 'linear-gradient(158deg, #ffcf73 3%, #ffebad 27%, #ffdd88 53%, #fff1ab 72%, #ffbd65 99%)', shadow: '#770b08', weight: 400, tracking: .009, tilt: [-4, 7, -5, 4], aspect: .94, ink: .019, depth: [.007, .006] },
    ],
  },
  {
    number: 4, name: '夯爆了', english: 'Absolutely Fire', tags: ['火焰', '爆款', '熔金', '粒子', '火星', '粗体'],
    art: 'fire', accent: '#ff6d12', secondary: '#fe2430',
    layout: [
      { text: '夯爆了', y: .50, size: .54, width: .766, fill: 'linear-gradient(180deg, #fff49b 18%, #ffe054 51%, #f88829 83%)', stroke: '#ad6228', outline: .064, edge: '#fffcff', shadow: '#ff6d19', weight: 500, ink: .043, tilt: [-5, 0, 4], aspect: .942, glow: 'drop-shadow(0 0 11px #ff6b3899)' },
    ],
  },
  {
    number: 5, name: '年度销冠', english: 'Best Seller of the Year', tags: ['年度', '销冠', '金色绶带', '奖牌', '电商'],
    art: 'ribbon', accent: '#f7d47c', secondary: '#a36b26', motion: 'pop', duration: 0.32,
    layout: [
      { text: '年度销冠', y: 0.47, size: 0.45, width: .755, fill: 'linear-gradient(180deg, #fff 38%, #fff7cc 68%, #ffd268)', stroke: '#ee160b', outline: .144, edge: '#ffe293', shadow: '#8a090f', weight: 950, tracking: .005, ink: .058, arch: .06, depth: [.005, .052] },
    ],
  },
  {
    number: 6, name: '智能模式', english: 'Smart Mode', tags: ['科技', 'HUD', '赛博', '光环', '双色错位'],
    art: 'tech', accent: '#30dfff', secondary: '#fa3473', motion: 'pop', duration: 0.23,
    layout: [
      { text: '智能模式', y: .493, size: 0.33, width: .643, fill: 'linear-gradient(180deg, #fff 45%, #ecfcff 48%, #caf7ff 53%, #fff 56%)', stroke: '#62ecf6', outline: 0.025, shadow: '#ed3072', weight: 950, tracking: 0.004, ink: .028, aspect: 1.13, depth: [-.022, .027], glow: 'drop-shadow(0 0 7px #47e7ff) drop-shadow(0 2px 9px #c33493)' },
    ],
  },
  {
    number: 7, name: '降温小tips', english: 'Cool-Down Tips', tags: ['生活', '降温', '蓝白', '手绘', '井号', '下划线'],
    art: 'doodle', accent: '#fff72d', secondary: '#1378f1', motion: 'sweep', duration: .47,
    layout: [
      { text: '降温小tips', font: 'pop', x: .512, y: .495, size: .286, width: .818, fill: '#fffefb', stroke: '#1378ef', outline: .161, shadow: '#005fcd', weight: 400, tracking: .018, entry: 'focus', aspect: 1.05, ink: .004, tilt: [-3, 1, -4, -4, 2, -3, 4], depth: [.001, .026] },
    ],
  },
  {
    number: 8, name: '好物Top1', english: 'Top 1 Find', tags: ['榜单', '好物', '蓝色', '手绘箭头', '黄星'],
    art: 'arrow', accent: '#fff72d', secondary: '#1378f1',
    layout: [
      { text: '好物Top1', font: 'pop', x: .503, y: .516, size: .313, width: .782, fill: '#fffefb', stroke: '#1378ef', outline: .165, shadow: '#005fcd', weight: 400, tracking: .053, aspect: 1.05, ink: .011, depth: [0, .023] },
    ],
  },
  {
    number: 9, name: '国货盛典', english: 'Domestic Brands Gala', tags: ['国货', '庆典', '红金', '金星', '金粉', '粒子', '拱形线'],
    art: 'stars', accent: '#ffbc36', secondary: '#fa591c', motion: 'stamp', duration: 0.4,
    layout: [
      { text: '国货盛典', y: .461, size: 0.39, width: .74, fill: '#fff6db', stroke: '#bd1829', outline: .154, edge: '#ffdf74', shadow: '#6b1222', weight: 950, tracking: 0.006, ink: .031, tilt: [-4, 5, -3, 4], depth: [0, .043] },
    ],
  },
  {
    number: 10, name: '万能公式', english: 'Go-To Formula', tags: ['教程', '公式', '蓝白', '圆体', '双弯箭头'],
    art: 'arrow', accent: '#fffa92', secondary: '#47caff', motion: 'pop', duration: .34,
    layout: [
      { text: '万能公式', font: 'rounded', x: .498, y: .493, size: .313, width: .715, fill: 'linear-gradient(180deg, #fff 18%, #fff 71%, #fffba3 88%, #ffe867 96%)', stroke: '#087cd6', outline: .14, edge: '#41c4fe', shadow: '#89f8ff', weight: 500, tracking: -.015, ink: .045, depth: [0, .023], glow: 'drop-shadow(0 -3px 0 #cafff4) drop-shadow(0 0 6px #67f7f4b5)' },
    ],
  },
  {
    number: 11, name: 'OOTD', english: 'Outfit of the Day', tags: ['穿搭', '粉色', '美式', '蓝色轨道', '网点'],
    art: 'orbit', accent: '#36a8fa', secondary: '#ffee7a', motion: 'pop', duration: 0.32,
    layout: [
      { text: 'OOTD', y: 0.51, size: .44, width: .738, fill: 'linear-gradient(180deg, #ff51ad, #f2208d 60%, #ed1379)', stroke: '#fff4aa', outline: .105, edge: '#48d8fa', shadow: '#146fb4', weight: 950, italic: true, tracking: .055, ink: .065, aspect: 1.02, depth: [0, .052] },
    ],
  },
  {
    number: 12, name: '#今日LOOK', english: 'Today’s Look', tags: ['穿搭', '标签', '浅蓝', '黄底', '撞色纸条'],
    art: 'tape', accent: '#a6edff', secondary: '#fbf991', motion: 'pop', duration: 0.35,
    layout: [
      { text: '#今日LOOK', font: 'rounded', y: 0.5, size: .24, width: .706, fill: '#fffbe6', stroke: '#298abd', outline: 0.075, edge: '#5fdaf4', shadow: '#86e1ef', weight: 900, rotate: -1.1, ink: .044, depth: [0, .035] },
    ],
  },
  {
    number: 13, name: '美食推荐', english: 'Food Recommendations', tags: ['美食', '贴纸', '活页', '黄色', '逐字翻入'],
    art: 'stitched', accent: '#f4d02e', secondary: '#fff3a7', motion: 'stamp', duration: 0.15,
    layout: [
      { text: '美', font: 'brush', x: 0.205, y: 0.52, size: 0.285, width: .16, fill: '#fff7d1', stroke: '#463913', outline: 0.072, weight: 780, rotate: -8, plate: 'linear-gradient(132deg, #f9da49, #eac031)', shape: { width: 166, height: 148, radius: '12px' }, ink: .01, aspect: .92 },
      { text: '食', font: 'brush', x: 0.402, y: 0.51, size: 0.29, width: .16, fill: '#fff7d1', stroke: '#463913', outline: 0.072, weight: 780, rotate: -4, plate: 'linear-gradient(120deg, #fee354, #f2cc38)', delay: .0667, shape: { width: 166, height: 148, radius: '12px' }, ink: .01, aspect: .92 },
      { text: '推', font: 'brush', x: 0.598, y: 0.52, size: 0.28, width: .16, fill: '#fff7d1', stroke: '#463913', outline: 0.072, weight: 780, rotate: -6, plate: 'linear-gradient(132deg, #f9da49, #eac031)', delay: .1333, shape: { width: 166, height: 148, radius: '12px' }, ink: .01, aspect: .92 },
      { text: '荐', font: 'brush', x: 0.792, y: 0.52, size: 0.29, width: .16, fill: '#fff7d1', stroke: '#463913', outline: 0.072, weight: 780, rotate: -4, plate: 'linear-gradient(120deg, #fee354, #f2cc38)', delay: .2, shape: { width: 166, height: 148, radius: '12px' }, ink: .01, aspect: .92 },
    ],
  },
  {
    number: 14, name: '颜值飙升', english: 'Looks Leveled Up', tags: ['美妆', '颜值', '粉白', '上升箭头', '斜体'],
    art: 'arrow', accent: '#ffabcf', secondary: '#fff6ff', motion: 'type', duration: 0.25,
    layout: [
      { text: '颜值飙升', x: 0.47, y: 0.5, size: 0.365, width: .677, fill: '#fff2fb', stroke: '#de2187', outline: 0.073, shadow: '#761752', weight: 850, italic: true, tracking: .007, entry: 'spring', ink: .032, depth: [-.02, .04] },
    ],
  },
  {
    number: 15, name: '颜值超高', english: 'Seriously Good-Looking', tags: ['美妆', '粉紫', '椭圆', '贴纸', '金星'],
    art: 'pill', accent: '#924878', secondary: '#fff0ad', motion: 'stamp', duration: .5,
    layout: [
      { text: '颜值超高', font: 'narrow', y: .496, size: .308, width: .739, fill: 'linear-gradient(75deg, #ffc0e4 6%, #ffdaef 49%, #fffaf1 91%)', stroke: '#301810', outline: .074, edge: '#8d79da', shadow: '#30192f', weight: 400, tracking: .025, entry: 'punch', aspect: 1.32, depth: [0, .032], glow: sticker },
    ],
  },
  {
    number: 16, name: '波点自由', english: 'Polka Dot Freedom', tags: ['波点', '黑白', '穿搭', '回形针', '宽字距'],
    art: 'dot', accent: '#f0edf0', secondary: '#a3c1db', motion: 'sweep', duration: .44,
    layout: [
      { text: '波点自由', font: 'hand', x: .501, y: .523, size: .348, width: .803, fill: '#fff', stroke: '#06070b', outline: .043, weight: 400, tracking: .193, aspect: .872, ink: .009 },
    ],
  },
  {
    number: 17, name: '低卡', english: 'Low Calorie', tags: ['低卡', '霓虹绿', '放射光', '健身', '光晕'],
    art: 'rays', accent: '#99d942', secondary: '#eaff74',
    layout: [
      { text: '低卡', font: 'cute', y: .472, size: .404, width: .447, fill: '#fff', stroke: '#97da42', outline: .118, edge: '#ffffac', shadow: '#fcff86', weight: 400, aspect: 1.03, tracking: -.036, ink: .022, depth: [0, .01], glow: 'drop-shadow(0 0 5px #fff) drop-shadow(0 0 10px #eaff75) drop-shadow(0 0 24px #c6fa59)' },
    ],
  },
  {
    number: 18, name: '太好喝了', english: 'So Delicious', tags: ['饮品', '多彩', '奶油外边', '气泡', '圆体'],
    art: 'stars', accent: '#faf588', secondary: '#d4e8ef',
    layout: [
      { text: '太', font: 'rounded', x: 0.21, y: .576, size: 0.365, width: 0.21, fill: 'linear-gradient(180deg, #aeebff, #6bccfb)', stroke: '#2799dc', outline: .075, edge: '#fffdf6', weight: 500, rotate: -6, ink: .009, aspect: .99 },
      { text: '好喝', font: 'rounded', x: 0.498, y: .576, size: 0.37, width: 0.39, fill: 'linear-gradient(180deg, #ffcd75, #ffad3f)', stroke: '#ff8b14', outline: .075, edge: '#fffdf6', weight: 500, tracking: .012, ink: .009, aspect: .99 },
      { text: '了', font: 'rounded', x: .784, y: .576, size: 0.365, width: 0.21, fill: 'linear-gradient(180deg, #e3fc9d, #89d94d)', stroke: '#75bb3e', outline: .075, edge: '#fffdf6', weight: 500, rotate: 5, ink: .009, aspect: .99 },
    ],
  },
  {
    number: 19, name: '时尚单品', english: 'Fashion Essentials', tags: ['穿搭', '蓝粉', '刷痕', '斜体', '黄外边'],
    art: 'doodle', accent: '#fa278d', secondary: '#ffef86', motion: 'pop', duration: 0.27,
    layout: [
      { text: '时尚', x: 0.312, y: 0.48, size: 0.42, width: .375, fill: 'linear-gradient(180deg, #119cfc, #0bc9f9)', stroke: '#e8ffff', outline: 0.095, edge: '#fce258', shadow: '#1465b3', weight: 950, italic: true, tracking: .025, ink: .047, depth: [0, .033] },
      { text: '单品', x: 0.691, y: 0.48, size: 0.42, width: .375, fill: 'linear-gradient(180deg, #ff439f, #f91591)', stroke: '#fff0fa', outline: 0.095, edge: '#fce258', shadow: '#9f165a', weight: 950, italic: true, tracking: .025, ink: .047, depth: [0, .033] },
    ],
  },
  {
    number: 20, name: '甜酷暴击', english: 'Sweet & Fierce', tags: ['甜酷', '桃心', '粉色', '铆钉', '贴纸'],
    art: 'hearts', accent: '#ff4d98', secondary: '#ffb0d3', motion: 'draw', duration: .47,
    layout: [
      { text: '甜酷暴击', font: 'display', y: .501, size: .315, width: .713, stroke: '#1c0e0d', outline: .062, edge: '#ff52a3', shadow: '#e73681', weight: 400, tracking: .007, entry: 'flip', ink: .008, aspect: 1.265, depth: [.001, .027], paints: [candy, goldSequin, candy, candy] },
    ],
  },
  {
    number: 21, name: '热点新闻', english: 'Breaking News', tags: ['新闻', '热点', '红底线', '细框', '黑白'],
    art: 'frame', accent: '#e40c33', secondary: '#b9b7b5', motion: 'pop', duration: 0.38,
    layout: [
      { text: '热点新闻', y: 0.46, size: 0.34, width: .62, fill: '#fff', shadow: '#2e2b2d', weight: 950, italic: true, tracking: .025, ink: .061, aspect: 1.11, depth: [0, .045] },
    ],
  },
  {
    number: 22, name: '震惊!!', english: 'Shocking!!', tags: ['反应', '漫画', '惊叹', '大眼睛', '金色爆炸'],
    art: 'comic', accent: '#ffd66c', secondary: '#f77ca2', motion: 'stamp', duration: 0.26,
    layout: [
      { text: '震惊!!', x: 0.485, y: .458, size: 0.295, width: .365, fill: '#ffb8bc', stroke: '#dd1654', outline: 0.094, shadow: '#991638', weight: 950, italic: true, rotate: -11, delay: .315, entry: 'spring', ink: .034, depth: [.015, .032] },
    ],
  },
  {
    number: 23, name: '特价 ¥68', english: 'Special Price', tags: ['促销', '价格', '双文字', '金币', '星芒'],
    art: 'coin', accent: '#fff184', secondary: '#ff4b20', motion: 'pop', duration: 0.23,
    layout: [
      { text: '特价', y: 0.34, size: 0.185, width: 0.24, fill: '#ffe552', stroke: '#de713f', outline: 0.08, edge: '#fff6aa', weight: 950, italic: true, delay: .17, ink: .048, aspect: 1.07 },
      { text: '¥68', x: 0.485, y: 0.61, size: .305, width: .323, fill: '#fffef0', weight: 950, tracking: -0.045, ink: .065, aspect: .9 },
    ],
  },
  {
    number: 24, name: '特卖! 一元发5斤', english: 'Flash Sale: 5 Jin for ¥1', tags: ['促销', '双文字', '红金', '斜体', '价格'],
    motion: 'sweep', duration: 0.22,
    layout: [
      { text: '特卖!', x: .304, y: 0.345, size: 0.235, width: .246, fill: 'linear-gradient(180deg, #ff8f49 12%, #f94124 52%, #d11317 93%)', stroke: '#fff09a', outline: 0.07, edge: '#823914', shadow: '#541a10', weight: 950, italic: true, rotate: -11, delay: .32, ink: .052, aspect: 1.04 },
      { text: '一元发5斤', x: .419, y: 0.56, size: 0.22, width: .465, fill: 'linear-gradient(180deg, #fff37c 25%, #ffce43 69%, #e49823)', stroke: '#66300d', outline: .074, edge: '#fff38d', shadow: '#c56a18', weight: 950, italic: true, tracking: -0.023, ink: .061, aspect: 1.13, depth: [.025, .025] },
    ],
  },
  {
    number: 25, name: '超越极限', english: 'Beyond the Limit', tags: ['竞技', '极限', '冰蓝', '橙边', '能量环'],
    art: 'orbit', accent: '#00c9fa', secondary: '#ff5900', motion: 'pop', duration: .5,
    layout: [
      { text: '超越极限', font: 'speed', x: .493, y: .476, size: .333, width: .81, fill: 'linear-gradient(180deg, #fff 38%, #eff9ff 47%, #bfdfff 62%, #6ab8ff 98%)', stroke: '#050817', outline: .055, edge: '#ff5d00', shadow: '#076cfe', weight: 400, tracking: .028, ink: .027, aspect: 1.29, depth: [.021, .044], glow: 'drop-shadow(2px 3px 0 #03091a)' },
    ],
  },
  {
    number: 26, name: '提笔定乾坤', english: 'A Stroke to Shape Destiny', tags: ['书法', '红金', '金色光环', '粒子', '国风', '庆贺'],
    art: 'orbit', accent: '#ffcf6d', secondary: '#fdf3ce', motion: 'pop', duration: 0.39,
    layout: [
      { text: '提笔定乾坤', font: 'brush', y: 0.51, size: 0.385, width: 0.86, fill: 'linear-gradient(180deg, #fffac8 12%, #fff096 58%, #fbc05a 97%)', stroke: '#c71926', outline: .103, edge: '#f44423', shadow: '#7e1015', weight: 800, tracking: .008, ink: .02, glow: 'drop-shadow(0 0 5px #ff5637)' },
    ],
  },
  {
    number: 27, name: '冬天的童话', english: 'Winter Fairy Tale', tags: ['冬天', '冰霜', '粒子', '银星', '衬线', '淡蓝'],
    art: 'stars', accent: '#d5e4ef', secondary: '#779bb4', motion: 'type', duration: 0.55,
    layout: [
      { text: '冬天的童话', font: 'serif', y: .519, size: .35, width: .711, fill: 'linear-gradient(180deg, #9fcaff, #ecfbff 58%, #b6dfff)', stroke: '#234e76', outline: .026, shadow: '#112c45', weight: 600, tracking: .02, entry: 'focus', ink: .022, aspect: .83, tilt: [13, 0, -5, 0, -5], glow: 'drop-shadow(0 0 4px #86d7ff66)' },
    ],
  },
  {
    number: 28, name: '成功上岸', english: 'Made It!', tags: ['上岸', '考试', '红金书法', '斜线', '庆祝'],
    art: 'lines', accent: '#df0e00', secondary: '#ffe374', motion: 'pop', duration: .5,
    layout: [
      { text: '成功上岸', font: 'brush', x: .495, y: .455, size: .364, width: .752, fill: 'linear-gradient(180deg, #fffef3 9%, #fffed0 48%, #ffe875 95%)', stroke: '#db1103', outline: .092, shadow: '#a30600', weight: 400, tracking: .012, aspect: .9, ink: .034, tilt: [-3, 2, 1, 2], depth: [.015, .048], glow: 'drop-shadow(0 0 3px #ff2006a8)' },
    ],
  },
  {
    number: 29, name: '太刺激啦', english: 'What a Rush!', tags: ['惊险', '漫画', '速度线', '蓝黄', '综艺'],
    art: 'rays', accent: '#21bfff', secondary: '#0d6ca1', motion: 'type', duration: 0.25,
    layout: [
      { text: '太刺激啦', y: 0.51, size: 0.45, width: 0.8, fill: 'linear-gradient(180deg, #9adbf1 18%, #bceaf8 48%, #f4fff9 51%, #ceeffe 92%)', stroke: '#1572aa', outline: .106, edge: '#ffcf30', shadow: '#084575', weight: 950, tracking: .012, entry: 'punch', ink: .044, aspect: .93, depth: [.016, .04] },
    ],
  },
  {
    number: 30, name: '超级推荐', english: 'Highly Recommended', tags: ['种草', '推荐', '大拇指', '蓝黄', '下划线'],
    art: 'doodle', accent: '#ffbf31', secondary: '#fff18c', motion: 'type', duration: 0.39,
    layout: [
      { text: '超级推荐', y: 0.58, size: 0.43, width: .838, fill: 'linear-gradient(180deg, #8cd2f5 16%, #d9f8ff 50%, #fffceb 76%)', stroke: '#196ba6', outline: .11, edge: '#ffd148', shadow: '#9c6312', weight: 950, rotate: -4, tracking: .026, entry: 'streak', ink: .04, aspect: .96, tilt: [1, -4, 3, 0], depth: [0, .045] },
    ],
  },
  {
    number: 31, name: 'AI精准算法', english: 'Precision AI Algorithm', tags: ['AI', '科技', '霓虹', '双箭头', '青色'],
    art: 'chevrons', accent: '#6fffe9', secondary: '#1c9698', motion: 'pop', duration: 0.29,
    layout: [
      { text: 'AI精准算法', y: .5, size: 0.245, width: .546, fill: '#edfffd', stroke: '#60d9da', outline: 0.036, shadow: '#ed57af', weight: 950, tracking: 0.008, ink: .029, aspect: 1.04, depth: [-.018, .027], glow: 'drop-shadow(0 0 6px #3fd5ff) drop-shadow(0 0 10px #39dff079)' },
    ],
  },
  {
    number: 32, name: '冲业绩', english: 'Smash the Sales Target', tags: ['业绩', '爆发', '金色速度线', '红边', '电商'],
    art: 'rays', accent: '#ffdf7d', secondary: '#fff0b1', motion: 'pop', duration: 0.44,
    layout: [
      { text: '冲业绩', y: 0.51, size: 0.535, width: .744, fill: 'linear-gradient(180deg, #fffdf0 33%, #fff4bd 67%, #f9d36f 94%)', stroke: '#de151d', outline: .116, edge: '#fff08b', shadow: '#a30c16', weight: 950, tracking: .015, ink: .041, depth: [0, .039] },
    ],
  },
  {
    number: 33, name: '特别推荐', english: 'Special Recommendation', tags: ['电商', '推荐', '扩音器', '金光', '红金'],
    art: 'stars', accent: '#ffd685', secondary: '#fd6335', motion: 'type', duration: 0.27,
    layout: [
      { text: '特别推荐', y: .544, size: .356, width: 0.77, fill: 'linear-gradient(180deg, #fffef5 47%, #fff1c8 68%, #ffd57d 88%)', stroke: '#9c2419', outline: 0.044, shadow: '#ed5527', weight: 950, tracking: .02, entry: 'punch', ink: .049, depth: [0, .06], glow: 'drop-shadow(0 0 8px #ff6a17aa)' },
    ],
  },
  {
    number: 34, name: '清清爽爽', english: 'Fresh and Breezy', tags: ['清爽', '贴纸', '紫粉', '手绘环形箭头', '分组落入'],
    art: 'arrow', accent: '#fff49b', secondary: '#603e8d', motion: 'stamp', duration: .33,
    layout: [
      { text: '清清', font: 'narrow', x: .315, y: .327, size: .32, width: .378, fill: 'linear-gradient(64deg, #ffb9e3 3%, #ffdaeb 50%, #fff8e9 95%)', stroke: '#31170d', outline: .069, edge: '#8674d8', shadow: '#391531', weight: 400, rotate: -6, tracking: .02, aspect: 1.33, entry: 'drop', duration: .1, depth: [0, .036], glow: sticker },
      { text: '爽爽', font: 'narrow', x: .682, y: .256, size: .32, width: .378, fill: 'linear-gradient(64deg, #ffb9e3 3%, #ffdaeb 50%, #fff8e9 95%)', stroke: '#31170d', outline: .069, edge: '#8674d8', shadow: '#391531', weight: 400, rotate: -6, tracking: .02, aspect: 1.33, delay: 4 / 30, entry: 'drop', duration: .1, depth: [0, .036], glow: sticker },
    ],
  },
]
