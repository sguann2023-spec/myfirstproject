import type { TitleDesign, TitleSlot } from './types'

// Local, editable interpretations of the 7322081m0 guide, in manifest order.
// The IDs identify reference GIFs, not reusable draft assets. The GIFs informed
// the layouts and entrances; no reference pixels are needed at runtime.
// Layout coordinates follow the native three-second comparison cuts.
// Curved headlines remain separate editable runs, with tangent rotations per glyph.
const goldArch: Omit<TitleSlot, 'text'> = {
  size: .156, width: .176, weight: 900, tracking: .034, ink: .044, aspect: 1.14, arch: .101,
  fill: 'linear-gradient(180deg, #fffdf0 32%, #fff1bb 61%, #edb64c)',
  stroke: '#8f5b24', outline: .039, shadow: '#b77c29'
}
const greenSale: Omit<TitleSlot, 'text'> = {
  font: 'narrow', weight: 400, italic: true, ink: .038, aspect: 1.39, tracking: .045,
  fill: 'linear-gradient(180deg, #fff 36%, #ebfff5 74%, #c1f6de)',
  stroke: '#102738', outline: .044, edge: '#76fc1e', shadow: '#08e6ba', depth: [.026, .035]
}
const orangeSale: Omit<TitleSlot, 'text'> = {
  fill: 'linear-gradient(180deg, #fffef8 55%, #ffebca)',
  stroke: '#ed7c23', outline: 0.095, edge: '#ffbc67', shadow: '#8f390e', italic: true, weight: 950, tracking: .006, ink: .053, depth: [-.012, .042]
}
const blueHud: Omit<TitleSlot, 'text'> = {
  font: 'speed', weight: 400, fill: '#fff', stroke: '#88ceff', outline: .018,
  glow: 'drop-shadow(0 0 5px #2fa5ff) drop-shadow(0 0 13px #41aaff)', tracking: .013
}
const fashionTile: Omit<TitleSlot, 'text'> = {
  size: .326, width: .177, font: 'display', weight: 400, ink: .02, aspect: 1.22,
  shape: { width: 198, height: 197, polygon: '6% 8%, 34% 0, 96% 6%, 100% 82%, 78% 100%, 18% 100%, 0 65%' },
  // Cut strips of colour across the live lettering, not across the blue tile.
  fill: 'linear-gradient(153deg, #eef4ff 0% 29%, #5782e6 29% 32%, #ffd54c 32% 51%, #628ffa 51% 54%, #ffce38 54% 67%, #5f8fee 67% 70%, #f0f3ff 70% 100%)',
  plate: 'linear-gradient(110deg, #477ae3, #6996ff 60%, #4b80ef)'
}
const workoutStrip: Omit<TitleSlot, 'text'> = {
  size: .193, weight: 900, fill: '#f5fff5', tracking: .019, ink: .038, depth: [.008, .025], shadow: '#239c6d',
  plate: 'linear-gradient(100deg, #2abd8b, #50dba5 62%, #32c490)'
}
const laughBadge: Omit<TitleSlot, 'text'> = {
  font: 'narrow', weight: 400, size: .367, width: .204, aspect: 1.28, ink: .007,
  shape: { width: 246, height: 216, polygon: '1% 47%, 9% 23%, 22% 8%, 53% 0, 93% 14%, 100% 48%, 97% 87%, 76% 96%, 19% 100%, 9% 88%', shadow: 'inset -4px -5px 0 #347ad3' },
  fill: '#fff', stroke: '#25181c', outline: .022, shadow: '#c3571f', depth: [.029, .023],
  plate: 'linear-gradient(126deg, #ffe981, #ffd336 66%, #ffbc21)'
}

export const OFFICIAL_GUIDE: TitleDesign[] = [
  {
    number: 201, official_id: '7163508464772336909', orientation: 'portrait',
    name: '关注每日更新', english: 'Follow for Daily Updates', tags: ['直播', '关注', '金色', '弧形', '胶囊'],
    art: 'lines', accent: '#edc077', secondary: '#925419', motion: 'type', duration: 0.98,
    layout: [
      { ...goldArch, text: '关注', x: .341, y: .369, rotate: -25 },
      { ...goldArch, text: '每日', x: .507, y: .294, rotate: 0 },
      { ...goldArch, text: '更新', x: .674, y: .366, rotate: 25 },
      { text: '每晚7点准时开播', y: .592, size: .089, width: .403, fill: '#854014', italic: true, weight: 900, plate: 'linear-gradient(180deg, #ffdf89, #ffbf47 65%, #f6ac3c)', delay: 0.12, entry: 'focus', ink: .038, aspect: 1.07, shape: { width: 443, height: 78, radius: '40px', border: '3px solid #ffce60', shadow: 'inset 0 0 7px #eb9834' } }
    ]
  },
  {
    number: 202, official_id: '7163524521452948744', orientation: 'portrait',
    name: '美到我的心巴里', english: 'Straight to My Heart', tags: ['种草', '心动', '爱心', '闪光'],
    art: 'hearts', accent: '#ff2939', secondary: '#ffe8b0', variant: 0, motion: 'static',
    layout: [{ text: '美到我的心巴里', x: .453, y: .498, size: .128, width: .659, font: 'narrow', weight: 400, aspect: 1.59, tracking: .087, italic: true,
      fill: 'linear-gradient(180deg, #fffef8 28%, #fff2ec 78%, #ffd6cd)', ink: .043, stroke: '#af4a3c', outline: .026, shadow: '#d74c60', depth: [-.009, .038] }]
  },
  {
    number: 203, official_id: '7273735740364705084', orientation: 'portrait',
    name: '快来薅羊毛啦', english: 'Come Grab the Deals', tags: ['电商', '促销', '绿色', '抢购', '手绘'],
    art: 'doodle', accent: '#ef6833', secondary: '#37de89', variant: 1, motion: 'pop', duration: .33,
    layout: [
      { ...greenSale, text: '抢', x: .212, y: .293, size: .239, width: .152, rotate: 18, italic: false, aspect: 1.38, ink: .025, outline: .015, edge: undefined, shadow: '#44bb74' },
      { ...greenSale, text: '快来', x: .545, y: .38, size: .248, width: .33, rotate: -5 },
      { ...greenSale, text: '薅羊毛啦！', x: .554, y: .683, size: .246, width: .807, rotate: -5.4, aspect: 1.44, tracking: .053, edge: '#2ef6a2', shadow: '#81fb28' }
    ]
  },
  {
    number: 204, official_id: '7295896343376153868', orientation: 'portrait',
    name: '限时秒杀', english: 'Limited-Time Flash Sale', tags: ['电商', '折扣', '秒杀', '橙白', '按钮'],
    motion: 'slide', duration: 0.51,
    layout: [
      { ...orangeSale, text: '全场低至5折起', x: .59, y: .093, size: .175, width: .697 },
      { ...orangeSale, text: '限时秒杀', x: 0.496, y: 0.448, size: .357, width: .884, delay: 0.035 },
      { text: '立即抢购 >', x: .698, y: .791, size: .118, width: .329, fill: '#fffdf0', weight: 850, italic: true, plate: 'linear-gradient(175deg, #ffb65a, #fb8a2d)', delay: 0.075, ink: .036, shape: { width: 394, height: 126, radius: '59px', shadow: 'inset 0 0 12px #ffe6a4' } }
    ]
  },
  {
    number: 205, official_id: '7296096429938904339', orientation: 'portrait',
    name: '14天保价', english: '14-Day Price Protection', tags: ['电商', '保价', '红金', '金属', '闪光'],
    art: 'stars', accent: '#fff2ce', secondary: '#d5aa70', variant: 3, motion: 'static',
    layout: [{ text: '14天保价', y: 0.512, size: .269, width: .608, fill: 'linear-gradient(180deg, #ff6058, #d51f19 45%, #8d090b 49%, #c9291f 83%, #8a0908)', stroke: '#fff0d1', outline: .069, edge: '#cfb08a', shadow: '#674b35', weight: 950, tracking: -.002, ink: .048, glow: 'drop-shadow(0 0 12px #ffdb99a0)', depth: [0, .042] }]
  },
  {
    number: 206, official_id: '7296371914266692915', orientation: 'portrait',
    name: '今天吃什么', english: 'What Are We Eating Today?', tags: ['美食', '金色', '墨绿', '斜线'],
    art: 'rays', accent: '#ffe0a0', secondary: '#899b80', variant: 1, motion: 'type', duration: 0.28,
    layout: [{ text: '今天吃什么', x: .476, y: .45, size: .244, width: .693, fill: 'linear-gradient(180deg, #fff7d9 18%, #ffde9f 47%, #ffc359 76%, #da8b30)', stroke: '#63351d', outline: .037, shadow: '#251511', weight: 950, tracking: .018, plate: 'linear-gradient(90deg, #536b60, #2e4a41 60%, #12202400)', entry: 'cascade', ink: .057, shape: { width: 675, height: 121, dx: -30, dy: 41 }, depth: [0, .043] }]
  },
  {
    number: 207, official_id: '7299286022167285018', orientation: 'portrait',
    name: '地址引语', english: 'Address Quote', tags: ['地址', '引语', '标签', '金色', '星光'],
    art: 'stars', accent: '#ffd779', secondary: '#fff2bc', variant: 2, motion: 'static',
    layout: [{ text: '深圳市南山区xx街xx号', x: .488, y: .554, size: .105, width: .64, fill: '#fffdf2', stroke: '#291d13', outline: 0.095, shadow: '#5b3214', weight: 950, tracking: .018, plate: 'linear-gradient(90deg, #f9b53d, #ffd284 54%, #ffb648)', ink: .048, aspect: 1.19, shape: { width: 662, height: 87, radius: '3px' }, depth: [0, .043] }]
  },
  {
    number: 208, official_id: '7304675608120790307', orientation: 'portrait',
    name: '新年快乐', english: 'Happy New Year', tags: ['春节', '祝福', '对话框', '金红', '古钱'],
    art: 'speech', accent: '#fff6cf', secondary: '#c59c43', variant: 1, motion: 'pop', duration: 0.39,
    layout: [{ text: '新年快乐', y: .394, size: .283, width: 0.68, font: 'rounded', fill: 'linear-gradient(180deg, #ffce6e, #ff8e36 48%, #f64a1a 74%, #de311a)', stroke: '#ffb358', outline: 0.045, shadow: '#c9581b', weight: 900, tracking: 0.023, delay: .045, entry: 'cascade', ink: .05, depth: [0, .046] }]
  },
  {
    number: 209, official_id: '7311588013618908451', orientation: 'portrait',
    name: '蔬菜蛋卷', english: 'Vegetable Omelet Roll', tags: ['美食', '食谱', '蔬菜', '手绘', '绿白'],
    art: 'doodle', accent: '#fff6d7', secondary: '#55c082', variant: 3, motion: 'type', duration: 0.33,
    layout: [{ text: '蔬菜蛋卷', x: .534, y: .516, size: .255, width: .538, font: 'hand', weight: 400, aspect: .82, tracking: .203, ink: .012,
      fill: 'linear-gradient(175deg, #509866, #37714a)', stroke: '#b7b5b2', outline: .026, edge: '#e1dfdc', shadow: '#666665', depth: [0, .011] }]
  },
  {
    number: 210, official_id: '7339032896235228426', orientation: 'portrait',
    name: '注意', english: 'Pay Attention', tags: ['提醒', '警告', '黄色', '蓝边', '漫画'],
    art: 'comic', accent: '#fffa69', secondary: '#276cec', variant: 2, motion: 'pop', duration: 0.39,
    layout: [{ text: '注意', x: .634, y: .551, size: .391, width: .561, font: 'narrow', weight: 400, aspect: 1.48, tracking: .16, ink: 0,
      fill: 'linear-gradient(180deg, #fff883, #fff978 65%, #fbe254)', stroke: '#1262d0', outline: .123, edge: '#62a9fa', shadow: '#08397a', depth: [0, .044], glow: 'drop-shadow(0 0 2px #203888)' }]
  },
  {
    number: 211, official_id: '7346630714760236325', orientation: 'portrait',
    name: '点击下方链接', english: 'Click the Link Below', tags: ['电商', '链接', '指引', '蓝紫', '下箭头'],
    art: 'arrow', accent: '#ffb349', secondary: '#ef7d27', variant: 1, motion: 'pop', duration: .1,
    layout: [{ text: '点击下方链接', y: .399, size: .233, width: 0.86, fill: '#fffef9', stroke: '#8175ef', outline: .09, edge: '#77caeb', shadow: '#3e4eae', italic: true, weight: 950, tracking: .105, entry: 'flip', ink: .027, depth: [0, .036] }]
  },
  {
    number: 212, official_id: '7351211478738849035', orientation: 'portrait',
    name: '全场6折起', english: 'Up to 40% Off Sitewide', tags: ['电商', '折扣', '黄字', '蓝边', '白绶带'],
    art: 'ribbon', accent: '#fbfcf4', secondary: '#204875', variant: 2, motion: 'type', duration: 0.73,
    layout: [{ text: '全场6折起', y: .472, size: 0.305, width: .651, fill: 'linear-gradient(180deg, #ffffc3 10%, #fff069 60%, #ffdc49)', stroke: '#183d67', outline: .106, edge: '#70a9ca', shadow: '#0b2c52', weight: 950, tracking: .02, entry: 'spring', ink: .053, arch: .285, aspect: .9, depth: [0, .036] }]
  },
  {
    number: 213, official_id: '7359462259493539108', orientation: 'portrait',
    name: '打造氛围感沙发角', english: 'Style a Cozy Sofa Corner', tags: ['家居', '牛皮纸', '胶带', '手写'],
    art: 'paper', accent: '#c9ad89', secondary: '#efe6d5', variant: 1, motion: 'type', duration: 0.42,
    layout: [{ text: '打造氛围感沙发角', y: 0.495, size: .171, width: .708, fill: '#fffcf1', font: 'brush', weight: 760, tracking: 0.035, delay: 0.025, entry: 'type', ink: .004 }]
  },
  {
    number: 214, official_id: '7362412232107511090', orientation: 'portrait',
    name: '剩下的盛夏', english: 'The Rest of Summer', tags: ['夏天', '手写', '书法', '引语', '下划线'],
    art: 'doodle', accent: '#fffef4', secondary: '#e7e4db', variant: 0, motion: 'draw', duration: 0.77,
    layout: [{ text: '“剩下的盛夏”', x: .498, y: .374, size: .261, width: .727, fill: '#fff', font: 'script', weight: 400, tracking: .021, aspect: .878,
      tilt: [-2, -4, 1, -4, 4, -3, 3] }]
  },
  {
    number: 215, official_id: '7371110731258858779', orientation: 'portrait',
    name: '福利来袭', english: 'Deals Incoming', tags: ['电商', '福利', '红橙', '爆闪', '斜入'],
    art: 'rays', accent: '#ff5a30', secondary: '#ffe1ae', variant: 0, motion: 'slide', duration: 0.35,
    layout: [{ text: '福利来袭', y: 0.508, size: .313, width: .718, fill: 'linear-gradient(180deg, #fffdf0 28%, #fff0b8)', stroke: '#e53117', outline: .119, edge: '#ff9b32', shadow: '#ab1e0b', italic: true, weight: 950, tracking: .021, delay: 0.23, ink: .057, depth: [0, .043] }]
  },
  {
    number: 216, official_id: '7371340923453721883', orientation: 'portrait',
    name: '氛围感拉满', english: 'Maximum Vibes', tags: ['氛围感', '紫色', '爱心', '斜体', '贴纸'],
    art: 'hearts', accent: '#fbf2ff', secondary: '#d4b8ff', variant: 1, motion: 'draw', duration: 0.57,
    layout: [{ text: '氛围感拉满', x: .499, y: .508, size: .249, width: .764, font: 'cute', weight: 400, italic: true, aspect: 1.051, tracking: .016, ink: .048,
      fill: 'linear-gradient(180deg, #fff 0%, #f4edff 48%, #fefaff 52%, #e5caff 100%)', stroke: '#8726b8', outline: .066, edge: '#ad58e6', shadow: '#481375', depth: [0, .066] }]
  },
  {
    number: 217, official_id: '7372502722764999990', orientation: 'portrait',
    name: '立即下单', english: 'Order Now', tags: ['电商', '下单', '橙色按钮', '光标'],
    art: 'arrow', accent: '#fff28b', secondary: '#ffd264', variant: 2, motion: 'type', duration: 0.29,
    layout: [{ text: '立即下单', x: 0.496, y: .502, size: .26, width: .601, fill: 'linear-gradient(180deg, #fffdfa 35%, #fff5d4)', weight: 950, tracking: .046, plate: 'linear-gradient(114deg, #ff743c 10%, #fb633d 66%, #ffac77)', entry: 'spring', ink: .056, shape: { width: 732, height: 212, radius: '50px' } }]
  },
  {
    number: 218, official_id: '7372506200237264191', orientation: 'portrait',
    name: '年中国货节', english: 'Midyear Domestic Brands Festival', tags: ['电商', '国货', '满减', '购物节', '金橙'],
    art: 'stars', accent: '#ffdf83', secondary: '#ff8e45', variant: 0, motion: 'pop', duration: 0.43,
    layout: [
      { text: '年中国货节', x: 0.564, y: 0.456, size: .264, width: 0.75, fill: 'linear-gradient(180deg, #fffdf3 43%, #fff0bc)', stroke: '#fb7a31', outline: .094, edge: '#ffbb69', shadow: '#bd4920', weight: 950, tracking: .017, entry: 'drop', ink: .053, depth: [0, .041] },
      { text: '跨店满300-50元', x: 0.552, y: .683, size: .098, width: .409, font: 'serif', fill: '#fff0ba', stroke: '#aa4f29', outline: 0.077, shadow: '#f08e4c', weight: 900, delay: 0.075, entry: 'cascade', ink: .018 }
    ]
  },
  {
    number: 219, official_id: '7373303725881822491', orientation: 'portrait',
    name: '惊爆价', english: 'Knockout Price', tags: ['电商', '价格', '促销', '漫画爆炸', '红黄'],
    art: 'burst', accent: '#fff24d', secondary: '#ef3730', variant: 3, motion: 'pop', duration: 0.45,
    layout: [
      { text: '惊爆价', x: .324, y: .24, size: .154, width: .26, font: 'narrow', weight: 400, aspect: 1.25, tracking: .025, ink: .009, fill: '#fb7725', stroke: '#fffcf7', outline: .093, shadow: '#ffbd61', depth: [.055, .055] },
      { text: '¥18.8', x: .482, y: .557, size: .324, width: .663, font: 'display', weight: 400, italic: true, aspect: 1.76, tracking: .057, ink: .066,
        fill: 'linear-gradient(180deg, #fff8da 21%, #ffefae 70%, #ffe980)', stroke: '#e33d20', outline: .037, shadow: '#e4401a', depth: [-.012, .074], glow: 'drop-shadow(0 0 12px #ef551b)' }
    ]
  },
  {
    number: 220, official_id: '7373557927950437658', orientation: 'portrait',
    name: '国货之光', english: 'Made in China Spotlight', tags: ['电商', '国货', '粉橙', '徽章', '英文眉题'],
    art: 'pill', accent: '#f78577', secondary: '#ffcbb0', variant: 2, motion: 'type', duration: 0.28,
    layout: [
      { text: 'Made in china', x: .386, y: .274, size: .077, width: .407, font: 'cute', weight: 400, aspect: 1.25, tracking: .109, fill: '#fffce5', stroke: '#f77925', outline: .177, edge: '#e04214', italic: true, ink: .015, glow: 'drop-shadow(0 0 2px #fff)' },
      { text: '国货之光', x: .499, y: .5, size: .272, width: .704, font: 'cute', weight: 400, aspect: 1.054, tracking: .083, italic: true, ink: .026,
        fill: 'linear-gradient(180deg, #fffbda, #fff 58%, #fff7ed)', stroke: '#ff7906', outline: .108, edge: '#d8320c', shadow: '#fff9ec', depth: [0, .021], glow: 'drop-shadow(0 0 3px #fff) drop-shadow(0 0 5px #fff2dc)' }
    ]
  },
  {
    number: 221, official_id: '7377235844731620658', orientation: 'portrait',
    name: '超长待机48h', english: '48-Hour Standby', tags: ['数码', '续航', '霓虹', '洋红', '科技边框'],
    art: 'tech', accent: '#fc199c', secondary: '#fff2ff', variant: 0, motion: 'type', duration: 0.31,
    layout: [{ text: '超长待机48h', x: .497, y: .5, size: .206, width: .749, font: 'speed', weight: 400, aspect: 1.375, tracking: .016, ink: .003,
      fill: '#fff', stroke: '#ff80c6', outline: .011, glow: 'drop-shadow(0 0 5px #fb0092) drop-shadow(0 0 13px #ff0da6) drop-shadow(0 0 22px #fa189876)',
      plate: 'linear-gradient(180deg, #4d001c42, #4d001c48 32%, #80023b40 33%, #c5488242 54%, #734e722a 84%, #46022800)', shape: { width: 877, height: 226 } }]
  },
  {
    number: 222, official_id: '7377240673516293386', orientation: 'portrait',
    name: '键鼠套装', english: 'Keyboard and Mouse Bundle', tags: ['数码', '价格', '蓝光', 'HUD', '键鼠'],
    art: 'tech', accent: '#f4f8ff', secondary: '#ed3bdd', variant: 2, motion: 'slide', duration: 0.45,
    layout: [
      { ...blueHud, text: '¥2999', x: .438, y: .116, size: .181, width: .359, ink: .015, aspect: 1.465 },
      { ...blueHud, text: '键鼠套装', x: .466, y: .303, size: .174, width: .422, ink: .026, aspect: 1.305 }
    ]
  },
  {
    number: 223, official_id: '7377760208082324776', orientation: 'portrait',
    name: '穿搭图鉴', english: 'Fashion Lookbook', tags: ['穿搭', '蓝黄', '拼贴', '杂志', '分字'],
    art: 'tape', accent: '#ffd658', secondary: '#4e81ef', variant: 2, motion: 'stamp', duration: 0.26,
    layout: [
      { text: 'Fashion', x: .263, y: .326, size: .125, width: .26, font: 'cute', fill: '#5386ed', stroke: '#fffae9', outline: .052, weight: 400, tracking: .052, rotate: -14, plate: '#ffd352', shape: { width: 355, height: 85, polygon: '0 68%, 2% 23%, 9% 6%, 96% 0, 100% 26%, 94% 100%, 2% 100%' } },
      { ...fashionTile, text: '穿', x: .228, y: .596 },
      { ...fashionTile, text: '搭', x: .414, y: .596, shape: { ...fashionTile.shape!, polygon: '1% 5%, 42% 0, 98% 6%, 100% 78%, 79% 100%, 18% 100%, 0 75%' } },
      { ...fashionTile, text: '图', x: .603, y: .6 },
      { ...fashionTile, text: '鉴', x: .802, y: .597 }
    ]
  },
  {
    number: 224, official_id: '7381413925004250409', orientation: 'portrait',
    name: '减脂塑型', english: 'Beginner Low-Impact Fat Burn', tags: ['健身', '减脂', '绿底', '三行', '清单'],
    art: 'chevrons', accent: '#edfff4', secondary: '#25b982', variant: 1, motion: 'draw', duration: 0.28,
    layout: [
      { ...workoutStrip, text: '减脂塑型', x: .499, y: .155, width: .445, delay: .033, shape: { width: 546, height: 162 } },
      { ...workoutStrip, text: '暴汗无跑跳', x: .552, y: .501, width: .56, delay: 0.1, shape: { width: 647, height: 187 } },
      { ...workoutStrip, text: '新手必练', x: .497, y: .853, width: .448, delay: .235, shape: { width: 546, height: 156 } }
    ]
  },
  {
    number: 225, official_id: '7383613902744980770', orientation: 'portrait',
    name: '嘎嘎香！', english: 'So Delicious!', tags: ['美食', '红白', '放射线', '漫画', '弹入'],
    art: 'rays', accent: '#ffec45', secondary: '#ffca37', variant: 2, motion: 'stamp', duration: .06,
    layout: [{ text: '嘎嘎香！', x: .484, y: .67, size: .457, width: .794, font: 'display', weight: 400, aspect: .978, tracking: .08, rotate: 5, ink: .014,
      fill: 'linear-gradient(180deg, #e52708, #cf1b08 52%, #d8220c)', stroke: '#fffefd', outline: .135, shadow: '#1b1411', depth: [.003, .008] }]
  },
  {
    number: 226, official_id: '7384783886825393462', orientation: 'portrait',
    name: '火爆进行中', english: 'Red Hot Right Now', tags: ['电商', '热门', '火焰', '黄橙', '加粗'],
    art: 'fire', accent: '#ffba20', secondary: '#fb5922', variant: 0, motion: 'stamp', duration: .35,
    layout: [{ text: '火爆进行中', x: .57, y: .51, size: .273, width: .703, font: 'heavy', weight: 400, aspect: .884, tracking: .026, rotate: -5.7, ink: .009,
      fill: 'linear-gradient(180deg, #ffe230, #ffbe1d 53%, #ffda2c)', stroke: '#fb5f0c', outline: .03, shadow: '#8a2313', depth: [.024, .036], glow: 'drop-shadow(0 0 2px #d34c10)' }]
  },
  {
    number: 227, official_id: '7385058351597604122', orientation: 'portrait',
    name: '傻眼', english: 'Dumbfounded', tags: ['反应', '漫画', '黑白', '星星', '瞪眼'],
    art: 'comic', accent: '#ffcf33', secondary: '#fffdf5', variant: 0, motion: 'pop', duration: 0.39,
    layout: [{ text: '傻眼', x: .505, y: .558, size: .362, width: .464, font: 'cute', weight: 400, aspect: 1.1, tracking: .078, ink: .015,
      fill: '#fff', stroke: '#060606', outline: .148, edge: '#fff', shadow: '#090705', depth: [0, .012] }]
  },
  {
    number: 228, official_id: '7390774568211844404', orientation: 'portrait',
    name: '震惊！', english: 'Shocking!', tags: ['反应', '漫画', '蓝白', '黄闪电', '爆字'],
    art: 'comic', accent: '#fff348', secondary: '#e4e94e', variant: 3, motion: 'stamp', duration: 0.49,
    layout: [{ text: '震惊！', x: 0.52, y: 0.495, size: .689, width: .73, fill: 'linear-gradient(180deg, #fff 58%, #f2f3ff)', stroke: '#4a58eb', outline: .094, edge: '#6677ff', shadow: '#282b9e', weight: 950, tracking: .036, rotate: -5, ink: .066, aspect: .723, depth: [.019, .064] }]
  },
  {
    number: 229, official_id: '7392152029893856551', orientation: 'portrait',
    name: '哈哈哈', english: 'Ha Ha Ha', tags: ['笑声', '漫画', '黄色贴纸', '三连', '分字'],
    art: 'rays', accent: '#ffe57c', secondary: '#fef0ab', variant: 3, motion: 'pop', duration: 0.34,
    layout: [
      { ...laughBadge, text: '哈', x: .238, y: .54 },
      { ...laughBadge, text: '哈', x: .49, y: .515, size: .387, width: .216, shape: { ...laughBadge.shape!, width: 251, height: 225 } },
      { ...laughBadge, text: '哈', x: .759, y: .506, size: .424, width: .24, shape: { ...laughBadge.shape!, width: 275, height: 246 } }
    ]
  },
  {
    number: 230, official_id: '7393008717316279604', orientation: 'portrait',
    name: '咔咔掉秤', english: 'Dropping the Pounds', tags: ['健身', '减重', '蓝橙', '白边', '漫画'],
    art: 'rays', accent: '#ff962a', secondary: '#fff6e8', variant: 2, motion: 'pop', duration: 0.37,
    layout: [
      { text: '咔咔', x: .241, y: 0.553, size: .41, width: 0.37, fill: 'linear-gradient(180deg, #22c2f6, #009fde 58%, #0781c5)', stroke: '#fff', outline: .136, edge: '#dcecf4', shadow: '#04629b', weight: 950, tracking: .008, entry: 'cascade', ink: .051, aspect: .795 },
      { text: '掉秤', x: .612, y: 0.548, size: .41, width: 0.37, fill: 'linear-gradient(180deg, #ffa339, #ff7e14 61%, #e85c0e)', stroke: '#fff', outline: .136, edge: '#fff2df', shadow: '#bb4f12', weight: 950, tracking: .008, delay: 0.045, entry: 'drop', ink: .051, aspect: .795 }
    ]
  },
  {
    number: 231, official_id: '7393022390638251303', orientation: 'portrait',
    name: '太好喝了吧！', english: 'That Tastes Amazing!', tags: ['饮品', '蓝白', '黄色星星', '圆边', '贴纸'],
    art: 'stars', accent: '#f7ff81', secondary: '#dff9ff', variant: 1, motion: 'type', duration: 0.35,
    layout: [{ text: '太好喝了吧！', x: .532, y: .508, size: .248, width: .867, font: 'narrow', weight: 400, tracking: .066, aspect: 1.25, ink: .018,
      fill: '#fff', stroke: '#58abe7', outline: .246, edge: '#69b7f0', shadow: '#356a95', depth: [0, .018] }]
  },
  {
    number: 232, official_id: '7215449443447901495', orientation: 'portrait',
    name: '骑行挑战', english: 'Cycle Racing Challenge', tags: ['骑行', '运动', '英文', '荧光绿', '斜体'],
    motion: 'static',
    layout: [
      { text: 'CHALLENGE', x: .71, y: .285, size: .09, width: .286, font: 'heavy', weight: 400, fill: '#fff', tracking: .024, aspect: .815, ink: .028 },
      { text: 'CYCLE RACING', y: .491, size: .246, width: .712, font: 'speed', weight: 400, fill: 'linear-gradient(180deg, #9fff00, #94f700 63%, #8df100)', tracking: .028, aspect: .934, ink: .062 }
    ]
  }
]
