import beautyCatalog from '../../../resources/opencv/beauty/presets.json'

export const PRESET_CATEGORIES = [
  'font', 'caption', 'remocn', 'textAnimation', 'textTemplate', 'flower',
  'mediaAnimation', 'transition', 'effect', 'characterEffect', 'beauty'
] as const

type Category = typeof PRESET_CATEGORIES[number]
type Literal = { from: number; to: number; raw: string }
type PresetMarker = Literal & { category: string; id: string; legacy: boolean }

const categories = new Set<string>(PRESET_CATEGORIES)

// Match the catalog's ID alphabet and length limit, not arbitrary filenames or URIs.
function validId(id: string): boolean {
  return typeof id === 'string' && id.length <= 200 && /^[a-zA-Z0-9\p{Script=Han}][\w:\p{Script=Han}-]*$/u.test(id) &&
    !/^(?:https?|ftp|file|data|blob|javascript|mailto|vbscript):/i.test(id)
}

export function formatPresetMarker(category: string, id: string): string {
  return categories.has(category) && validId(id) ? `[[preset:${category}|${id}]]` : ''
}

// Historical referencePanel.tabs labels. Media used its subtab, text used its parent.
const labels: Record<Category, string[]> = {
  font: ['字体', '字體', 'Font'],
  caption: ['字幕动画', '字幕動畫', '字幕模板', '字幕模版', 'Caption animation'],
  remocn: ['MG动画', 'MG動畫', 'MG Animation', 'remocn 动画', 'remocn 動畫', 'remocn animation'],
  textAnimation: ['文字动画', '文字動畫', 'Text animation'],
  textTemplate: ['文字模版', '文字模板', 'Text template'],
  flower: ['花字', 'Flower text'],
  mediaAnimation: ['入场动画', '出场动画', '循环动画', '组合动画', '入場動畫', '出場動畫', '循環動畫', '組合動畫',
    'Entrance animation', 'Entrance', 'Exit', 'Loop', 'Combo', '动画', '動畫', 'Animation'],
  transition: ['转场动画', '轉場動畫', '转场', '轉場', 'Transition', 'Transitions'],
  effect: ['环境特效', '環境特效', 'Scene effects', '特效', 'Effect'],
  characterEffect: ['人物特效', 'Character effects', 'Character effect'],
  beauty: ['美颜', '美顏', '美颜模版', '美颜模板', '美顏模板', 'Beauty']
}
const labelCategories = new Map(PRESET_CATEGORIES.flatMap(category => labels[category].map(label => [label, category] as const)))

// Old beauty references omitted IDs. Both the name and the serialized values must agree.
const beautyPresets = beautyCatalog.presets

// Old AI summaries used the built-in caption ID followed by its exact display name.
const legacyCaptions = ['word-highlight 逐字高亮', 'popping-word 逐字弹出', 'moving-pill 移动胶囊',
  'karaoke KTV 连续扫色', 'basic 普通字幕', 'sticker-explosion 爆炸花字']

const fields: Record<string, Category> = {
  font_id: 'font', caption_template_id: 'caption', caption_id: 'caption', remocn_id: 'remocn',
  text_animation_id: 'textAnimation', media_animation_id: 'mediaAnimation',
  text_template_id: 'textTemplate', title_template_preset_id: 'textTemplate',
  flower_text_id: 'flower', flower_text_preset_id: 'flower', transition_id: 'transition',
  scene_effect_id: 'effect', character_effect_id: 'characterEffect', beauty_id: 'beauty'
}

function fieldCategory(field: string, id: string): Category | undefined {
  // The editing tools share animation_id and effect_id across two catalogs each.
  if (field === 'animation_id') {
    if (/^(?:in|out|combo|loop):/.test(id)) return 'mediaAnimation'
    if (/^(?:in|out|loop|decor)-/.test(id)) return 'textAnimation'
    return undefined
  }
  if (field === 'effect_id' || field === 'video_effect_id') {
    if (id.startsWith('character-')) return 'characterEffect'
    if (id.startsWith('scene-')) return 'effect'
    return undefined
  }
  return fields[field]
}

const fieldNames = [...Object.keys(fields), 'animation_id', 'effect_id', 'video_effect_id']
const fieldPattern = `(?<keyQuote>["']?)(?<field>${fieldNames.join('|')})\\k<keyQuote>` +
  /[ \t]*[=:：][ \t]*(?<quote>["'`]?)(?<id>[\w:\p{Script=Han}-]{1,200})\k<quote>/u.source
const panelField = new RegExp(`^${fieldPattern}$`, 'u')

// One left-to-right scan keeps new markers (including malformed ones) opaque to
// legacy and color matching. Never normalize text: JS match indices are UTF-16.
const tokens = new RegExp([
  /\[\[[^\r\n]*?(?:\]\]|(?=[\r\n]|$))/.source,
  `(?<label>${[...labelCategories.keys()].join('|')}) ` +
    /(?<name>[\p{L}\p{N}#!¥～·！@_-][\p{L}\p{N} #!¥～·！@_-]{0,63}(?:（简体）|（簡體）)?)（(?<detail>[^（）\[\]\r\n]{1,225})）/u.source,
  fieldPattern,
  `(?<caption>${legacyCaptions.join('|')})`,
  /#[\da-fA-F]{6}(?:[\da-fA-F]{2})?/.source
].join('|'), 'gu')

function inPath(text: string, from: number, to: number): boolean {
  return /[\\/]/.test(text.charAt(to)) || /[\\/][^\s，。；、！？（）\[\]]*$/.test(text.slice(Math.max(0, from - 256), from))
}

function standalone(text: string, from: number, to: number): boolean {
  return !/[\w.#%?&-]/.test(text.charAt(from - 1)) && !/[\w#%?&|=-]/.test(text.charAt(to)) &&
    !(text[to] === '.' && /\w/.test(text.charAt(to + 1))) && !inPath(text, from, to)
}

function panelId(category: Category, name: string, detail: string): string | undefined {
  if (category === 'beauty') {
    return beautyPresets.find(({ name_zh, name_en, smooth, brighten }) =>
      (name === name_zh || name === name_en) && detail === `smooth ${smooth}，brighten ${brighten}`
    )?.id
  }
  const field = panelField.exec(detail)?.groups
  if (field) return fieldCategory(field.field, field.id) === category ? field.id : undefined
  return detail
}

export function findPresetMarkers(text: string): PresetMarker[] {
  const markers: PresetMarker[] = []
  for (const match of text.matchAll(tokens)) {
    const { 0: raw, index: from, groups } = match
    const to = from + raw.length
    if (raw.startsWith('#')) continue
    if (raw.startsWith('[[')) {
      const parts = /^\[\[preset:([a-zA-Z]+)\|([^|\[\]]+)\]\]$/.exec(raw)
      if (parts && text[from - 1] !== '[' && text[to] !== ']' && !inPath(text, from, to) && formatPresetMarker(parts[1], parts[2])) {
        markers.push({ from, to, raw, category: parts[1], id: parts[2], legacy: false })
      }
      continue
    }
    if (!standalone(text, from, to)) continue
    let category: Category | undefined
    let id: string | undefined
    if (groups?.label) {
      category = labelCategories.get(groups.label)
      if (category) id = panelId(category, groups.name, groups.detail)
    } else if (groups?.field) {
      id = groups.id
      category = fieldCategory(groups.field, id)
    } else if (groups?.caption) {
      category = 'caption'
      id = groups.caption.split(' ')[0]
    }
    if (category && id && validId(id)) markers.push({ from, to, raw, category, id, legacy: true })
  }
  return markers
}

export function findColorLiterals(text: string): Literal[] {
  const colors: Literal[] = []
  for (const { 0: raw, index: from } of text.matchAll(tokens)) {
    const to = from + raw.length
    if (raw.startsWith('#') && standalone(text, from, to)) colors.push({ from, to, raw })
  }
  return colors
}
