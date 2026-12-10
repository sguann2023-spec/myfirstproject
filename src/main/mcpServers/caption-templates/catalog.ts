// Published upstream preset identities; animation implementations remain in the MIT packages.
export const BUILTIN_IDS = ['word-highlight', 'popping-word', 'moving-pill', 'karaoke', 'basic', 'sticker-explosion'] as const
export const KIT_PRESETS = ['HighlightBox', 'Bounce', 'OneWord', 'PopIn', 'KineticSlam', 'WeightShift', 'NeonGlow', 'EditorialEmphasis'] as const
export const THEME_PRESETS = ['kinetic-01', 'soft-ai'] as const
export const CAPTIONEER_PRESETS = ['music-wave', 'tutorial-typewriter', 'tutorial-erase', 'documentary', 'education-highlighter', 'education-scale', 'fun-rainbow', 'retro-flicker'] as const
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
  ['Explosion Sticker', '爆炸花字', 'Giant emphasis sticker with an explosion background and thick outlines.', '', 'sticker']
] as const
const kit = [
  ['跳动高亮色块', 'A colored block jumps behind the spoken word.', 'box'],
  ['倾斜弹跳', 'Outlined text bounces in at a tilt.', 'bounce'],
  ['单词大字弹出', 'One large word at a time.', 'one-word'],
  ['逐字淡入上升', 'Words fade and rise as they are spoken.', 'reveal'],
  ['撞击入场', 'Words slam in with overshoot.', 'slam'],
  ['字重强调', 'The spoken word carries more visual weight.', 'weight'],
  ['霓虹余辉', 'Active words glow; spoken words retain an afterglow.', 'glow'],
  ['跟随下划线', 'The line rises in and an underline follows the spoken word.', 'underline']
] as const
const themes = [
  ['动态主次排版一', 'Kinetic main/supporting word layout; positional emphasis, not semantic emphasis.', 'kinetic'],
  ['柔和毛玻璃', 'Soft glass-like caption treatment.', 'glass']
] as const
// Deduped subset of remotion-captioneer 1.1.0 presets: one per motion family. Do not replace all colors with global defaults.
const captioneer = [
  ['Music Wave', '音乐波浪', 'wave', '#00D4FF', 'rgba(255,255,255,0.35)', 56, 'bottom'],
  ['Tutorial Typewriter', '教程打字机', 'typewriter', '#00FF88', '#FFFFFF', 42, 'center'],
  ['Tutorial Erase', '打字后擦除', 'typewriter-erase', '#00FF88', '#FFFFFF', 42, 'center'],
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
    default_style: { highlight_color: '#e8bd62' }, version: TEMPLATE_VERSION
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
