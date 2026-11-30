// Published upstream preset identities; animation implementations remain in the MIT packages.
export const BUILTIN_IDS = ['word-highlight', 'popping-word', 'moving-pill', 'karaoke', 'basic', 'sticker-explosion', 'sticker-ribbon', 'sticker-glow-pop'] as const
export const KIT_PRESETS = ['PopHighlight', 'HighlightBox', 'Bounce', 'OneWord', 'PopIn', 'KaraokeFill', 'KineticSlam', 'PillKaraoke', 'WeightShift', 'NeonGlow', 'EditorialEmphasis'] as const
export const THEME_PRESETS = ['pop', 'karaoke', 'kinetic-01', 'kinetic-02', 'hustle', 'grape', 'beast', 'poppin', 'aarit', 'soft-ai', 'gaming-stream', 'simple-one-word'] as const
export const CAPTIONEER_PRESETS = ['tiktok', 'instagram-reels', 'youtube-shorts', 'twitter-clips', 'podcast-clean', 'podcast-bold', 'cinematic-gold', 'cinematic-white', 'cinematic-neon', 'music-karaoke', 'music-wave', 'tutorial-typewriter', 'tutorial-erase', 'minimal-white', 'minimal-subtle', 'gaming-neon', 'gaming-bold', 'news-ticker', 'documentary', 'education-highlighter', 'education-scale', 'fun-rainbow', 'retro-flicker'] as const
export type TemplateId = typeof BUILTIN_IDS[number] | `kit-${typeof KIT_PRESETS[number]}` | `themes-${typeof THEME_PRESETS[number]}` | `captioneer-${typeof CAPTIONEER_PRESETS[number]}`
export const TEMPLATE_IDS: [TemplateId, ...TemplateId[]] = [
  ...BUILTIN_IDS,
  ...KIT_PRESETS.map((id) => `kit-${id}` as const),
  ...THEME_PRESETS.map((id) => `themes-${id}` as const),
  ...CAPTIONEER_PRESETS.map((id) => `captioneer-${id}` as const)
]
export const TEMPLATE_VERSION = '2.0.0'
type Defaults = { font_size?: number; color?: string; highlight_color?: string; position?: 'top' | 'center' | 'bottom' }
export type TemplateDefinition = {
  id: TemplateId; name: string; name_zh: string; description: string
  provider: 'builtin' | 'kit' | 'themes' | 'captioneer'; preset: string
  source: string | null; upstream_version: string | null; license: string
  animation_family: string; default_style: Defaults; version: string
}
const official = 'https://www.remotion.dev/elements/captions/'
const original = [
  ['Word Highlight', '逐字高亮', 'Highlight the active word or Chinese character.', 'word-highlight-captions/', 'highlight'],
  ['Popping Word', '逐字弹出', 'Highlight and gently scale the active word.', 'popping-word-captions/', 'pop'],
  ['Moving Pill', '移动胶囊', 'Move a rounded background between spoken words.', 'moving-pill-captions/', 'pill'],
  ['KTV Sweep', 'KTV 连续扫色', 'Continuously fill each word from left to right; a local extension.', '', 'karaoke'],
  ['Basic Captions', '普通字幕', 'Static captions using the same layout and timing.', '', 'static'],
  ['Explosion Sticker', '爆炸花字', 'Giant emphasis sticker with an explosion background and thick outlines.', '', 'sticker'],
  ['Ribbon Sticker', '横幅花字', 'Emphasis sticker with a ribbon/banner background.', '', 'sticker'],
  ['Glow Pop Sticker', '发光弹出花字', 'High-impact glowing sticker that pops into view.', '', 'sticker']
] as const
const kit = [
  ['粗描边逐字高亮', 'Heavy outlined text with the spoken word highlighted.', 'highlight'],
  ['跳动高亮色块', 'A colored block jumps behind the spoken word.', 'box'],
  ['倾斜弹跳', 'Outlined text bounces in at a tilt.', 'bounce'],
  ['单词大字弹出', 'One large word at a time.', 'one-word'],
  ['逐字淡入上升', 'Words fade and rise as they are spoken.', 'reveal'],
  ['KTV 逐字填色', 'Color sweeps continuously through the spoken word.', 'karaoke'],
  ['撞击入场', 'Words slam in with overshoot.', 'slam'],
  ['胶囊卡拉 OK', 'A rounded line background with progressive word emphasis.', 'pill'],
  ['字重强调', 'The spoken word carries more visual weight.', 'weight'],
  ['霓虹余辉', 'Active words glow; spoken words retain an afterglow.', 'glow'],
  ['跟随下划线', 'The line rises in and an underline follows the spoken word.', 'underline']
] as const
const themes = [
  ['弹出花字', 'Spring emphasis on the active word.', 'pop'],
  ['花字扫色', 'Progressive karaoke fill with bold typography.', 'karaoke'],
  ['动态主次排版一', 'Kinetic main/supporting word layout; positional emphasis, not semantic emphasis.', 'kinetic'],
  ['动态主次排版二', 'Alternate kinetic layout with word-timed reveals.', 'kinetic'],
  ['Hustle 粗体', 'High-energy heavy type and active-word emphasis.', 'highlight'],
  ['Grape 背景块', 'Rounded background and colored word emphasis.', 'box'],
  ['Beast 倾斜描边', 'Heavy outlined italic text with a tilted pop.', 'bounce'],
  ['Poppin 弹出', 'Bold spring-emphasized text.', 'pop'],
  ['Aarit 花字', 'Stylized word-following emphasis.', 'highlight'],
  ['柔和毛玻璃', 'Soft glass-like caption treatment.', 'glass'],
  ['游戏霓虹', 'Glowing gaming-style text.', 'glow'],
  ['简洁单字', 'One spoken word at a time.', 'one-word']
] as const
// Snapshot of remotion-captioneer 1.1.0 presets. Do not replace all colors with global defaults.
const captioneer = [
  ['TikTok', 'TikTok 高亮', 'word-highlight', '#FE2C55', 'rgba(255,255,255,0.6)', 64, 'bottom'],
  ['Instagram Reels', 'Instagram 扫色', 'karaoke', '#E1306C', 'rgba(255,255,255,0.5)', 56, 'bottom'],
  ['YouTube Shorts', 'YouTube 弹跳', 'bounce', '#FF0000', 'rgba(255,255,255,0.5)', 58, 'bottom'],
  ['Twitter/X Clips', 'Twitter 胶囊', 'pill', '#1DA1F2', 'rgba(255,255,255,0.5)', 48, 'bottom'],
  ['Podcast Clean', '播客简洁高亮', 'word-highlight', '#FFFFFF', 'rgba(255,255,255,0.4)', 52, 'bottom'],
  ['Podcast Bold', '播客金色发光', 'glow', '#FFD700', 'rgba(255,255,255,0.3)', 60, 'bottom'],
  ['Cinematic Gold', '电影金色', 'glow', '#D4AF37', 'rgba(255,255,255,0.3)', 56, 'bottom'],
  ['Cinematic White', '电影白色打字机', 'typewriter', '#00FF88', '#FFFFFF', 44, 'center'],
  ['Cinematic Neon', '电影霓虹', 'glow', '#00FFFF', 'rgba(255,255,255,0.25)', 56, 'bottom'],
  ['Music Karaoke', '音乐 KTV', 'karaoke', '#FF6B6B', 'rgba(255,255,255,0.3)', 60, 'bottom'],
  ['Music Wave', '音乐波浪', 'wave', '#00D4FF', 'rgba(255,255,255,0.35)', 56, 'bottom'],
  ['Tutorial Typewriter', '教程打字机', 'typewriter', '#00FF88', '#FFFFFF', 42, 'center'],
  ['Tutorial Erase', '打字后擦除', 'typewriter-erase', '#00FF88', '#FFFFFF', 42, 'center'],
  ['Minimal White', '极简白色', 'word-highlight', 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0.35)', 48, 'bottom'],
  ['Minimal Subtle', '极简柔和', 'word-highlight', 'rgba(255,255,255,0.8)', 'rgba(255,255,255,0.2)', 44, 'bottom'],
  ['Gaming Neon', '游戏绿色霓虹', 'glow', '#00FF88', 'rgba(255,255,255,0.3)', 54, 'bottom'],
  ['Gaming Bold', '游戏粗体弹跳', 'bounce', '#FF0055', 'rgba(255,255,255,0.4)', 64, 'bottom'],
  ['News Ticker', '新闻打字机', 'typewriter', '#00BCD4', '#FFFFFF', 44, 'center'],
  ['Documentary', '纪录片聚光灯', 'spotlight', '#D4AF37', 'rgba(255,255,255,0.3)', 52, 'bottom'],
  ['Education Highlighter', '荧光笔高亮', 'highlighter', '#FFEB3B', 'rgba(255,255,255,0.4)', 52, 'bottom'],
  ['Education Scale', '教学缩放', 'scale', '#34D399', 'rgba(255,255,255,0.3)', 52, 'bottom'],
  ['Fun Rainbow', '彩虹文字', 'rainbow', '#FF00FF', 'rgba(255,255,255,0.3)', 60, 'bottom'],
  ['Retro Flicker', '复古闪烁', 'flicker', '#FF9500', 'rgba(255,255,255,0.2)', 56, 'bottom']
] as const
export const TEMPLATES: TemplateDefinition[] = [
  ...BUILTIN_IDS.map((id, i) => ({
    id, name: original[i][0], name_zh: original[i][1], description: original[i][2],
    provider: 'builtin' as const, preset: id, source: original[i][3] ? official + original[i][3] : null,
    upstream_version: null, license: original[i][3] ? 'Remotion license' : 'local',
    animation_family: original[i][4], default_style: {}, version: TEMPLATE_VERSION
  })),
  ...KIT_PRESETS.map((preset, i) => ({
    id: `kit-${preset}` as const, name: preset, name_zh: kit[i][0], description: kit[i][1],
    provider: 'kit' as const, preset, source: 'https://github.com/Fats403/remotion-captions-kit',
    upstream_version: '1.0.0', license: 'MIT', animation_family: kit[i][2], default_style: {}, version: TEMPLATE_VERSION
  })),
  ...THEME_PRESETS.map((preset, i) => ({
    id: `themes-${preset}` as const, name: preset, name_zh: themes[i][0], description: themes[i][1],
    provider: 'themes' as const, preset, source: 'https://github.com/vshukla7/remotion-captions-themes',
    upstream_version: '1.0.8', license: 'MIT', animation_family: themes[i][2],
    default_style: { highlight_color: preset === 'beast' ? '#ffff00' : '#e8bd62' }, version: TEMPLATE_VERSION
  })),
  ...CAPTIONEER_PRESETS.map((preset, i) => ({
    id: `captioneer-${preset}` as const, name: captioneer[i][0], name_zh: captioneer[i][1],
    description: preset === 'tutorial-erase' ? 'Word-timed typing; erase only during silence after the final word, if present.' : `${captioneer[i][0]} upstream preset (${captioneer[i][2]}).`,
    provider: 'captioneer' as const, preset, source: 'https://github.com/neutral-Stage/remotion-captioneer',
    upstream_version: '1.1.0', license: 'MIT', animation_family: captioneer[i][2],
    default_style: { font_size: captioneer[i][5], color: captioneer[i][4], highlight_color: captioneer[i][3], position: captioneer[i][6] }, version: TEMPLATE_VERSION
  }))
]
const byId = new Map(TEMPLATES.map((template) => [template.id, template]))
export function getCaptionTemplate(id: TemplateId): TemplateDefinition {
  const template = byId.get(id)
  if (!template) throw new Error(`Unknown caption template: ${id}`)
  return template
}
