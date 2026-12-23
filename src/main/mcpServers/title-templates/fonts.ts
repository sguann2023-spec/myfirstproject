// Bundled faces only. Project export and the offline contact sheets resolve the
// same keys; never use a font path supplied in a title's editable props.
export const TITLE_TEMPLATE_FONT_PATHS = {
  brush: 'ma-shan-zheng/MaShanZheng-Regular.ttf',
  serif: 'zhuque-fangsong/ZhuqueFangsong-Regular.ttf',
  rounded: 'wenyuan-rounded/WenYuanRoundedSC-Regular.ttf',
  heavy: 'jingnan-bobohei/荆南波波黑-Bold.ttf',
  narrow: 'hunter-narrow/HunterNarrowCN-Heavy.ttf',
  speed: 'smiley-sans/SmileySans-Oblique.otf',
  pop: 'zcool-kuaile/ZCOOLKuaiLe-Regular.ttf',
  display: 'zcool-qingke-huangyou/ZCOOLQingKeHuangYou-Regular.ttf',
  inkBrush: 'zhi-mang-xing/ZhiMangXing-Regular.ttf',
  hand: 'lxgw-marker-gothic/LXGWMarkerGothic-Regular.ttf',
  script: 'long-cang/LongCang-Regular.ttf',
  cute: 'nano-tik-baz-hei/NanoTikBazHei-Bold.ttf',
  kai: 'chill-zhuokai/ChillZhuoKai.ttf',
  play: 'maoken-assorted-sans/MaokenAssortedSans.otf',
  doodle: 'dymon-handwriting/Dymon-ShouXieTi.otf'
} as const

export type TemplateFace = keyof typeof TITLE_TEMPLATE_FONT_PATHS
