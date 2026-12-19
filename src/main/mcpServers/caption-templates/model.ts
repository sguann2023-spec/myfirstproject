import { z } from 'zod'
import { TEMPLATE_IDS, getCaptionTemplate } from './catalog'
import type { TemplateId } from './catalog'
export { TEMPLATE_IDS, TEMPLATES, TEMPLATE_VERSION } from './catalog'
export type { TemplateId } from './catalog'
export const DEFAULT_FONT_ID = 'noto-sans-cjk-sc'

const milliseconds = z.number().finite().min(0).max(600_000)
const text = z.string().min(1).max(4000).refine((value) => value.trim().length > 0, 'Text must not be blank')
const wordSchema = z.object({ text, start_ms: milliseconds, end_ms: milliseconds }).strict()
export const cueSchema = wordSchema.extend({ words: z.array(wordSchema).min(1).max(1000).optional() }).strict()
export type Cue = z.infer<typeof cueSchema>
export type TimedWord = z.infer<typeof wordSchema>
export type CaptionPage = { start_ms: number; end_ms: number; words: TimedWord[] }

export const styleSchema = z.object({
  font_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/).optional().describe('Bundled font ID from list_caption_templates; defaults to noto-sans-cjk-sc. Same font in preview and render.'),
  font_size: z.number().finite().min(12).max(200).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).optional().describe('Text color (Hex or HexA).'),
  highlight_color: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).optional().describe('Highlight/Active color (Hex or HexA).'),
  background_color: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).optional().describe('Independent text-box background for captioneer-tutorial-typewriter only; defaults to transparent. Hex or HexA, not highlight_color or video background.'),
  position: z.enum(['top', 'center', 'bottom']).optional(),
  padding: z.number().finite().min(0).max(100).optional().describe('Inner padding for the pill or background highlight; defaults to 12.'),
  stroke_width: z.number().finite().min(0).max(20).optional().describe('Text stroke width in pixels.'),
  stroke_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Text stroke color.'),
  shadow_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Text shadow color.'),
  shadow_blur: z.number().finite().min(0).max(50).optional().describe('Text shadow blur radius.'),
  max_tokens_per_page: z.number().int().min(1).max(30).optional()
}).strict()
export type CaptionStyle = Required<z.infer<typeof styleSchema>>
export const defaultStyle: CaptionStyle = {
  font_id: DEFAULT_FONT_ID,
  font_size: 64,
  color: '#ffffff',
  highlight_color: '#e8bd62',
  background_color: '#00000000',
  position: 'bottom',
  padding: 12,
  stroke_width: 0,
  stroke_color: '#000000',
  shadow_color: '#000000',
  shadow_blur: 0,
  max_tokens_per_page: 12
}
export function resolveCaptionStyle(id: TemplateId, overrides?: z.infer<typeof styleSchema>): CaptionStyle {
  return { ...defaultStyle, ...getCaptionTemplate(id).default_style, ...Object.fromEntries(Object.entries(overrides || {}).filter(([, value]) => value !== undefined)) }
}
export const listSchema = z.object({}).strict()
export const previewSchema = z.object({
  template_id: z.enum(TEMPLATE_IDS).optional(),
  template_ids: z.array(z.enum(TEMPLATE_IDS)).min(1).max(10).optional(),
  text: text.default('\u4f60\u597d\uff0c\u8fd9\u662f\u9010\u5b57\u52a8\u753b\u5b57\u5e55\u3002'),
  width: z.number().int().min(240).max(1920).default(720),
  height: z.number().int().min(240).max(1920).default(1280),
  duration_seconds: z.number().finite().min(2).max(10).default(4),
  live_render: z.boolean().default(false),
  style: styleSchema.optional()
}).strict()
// 渲染引擎一次只吃一个模板；九宫格快路径才允许 template_ids 批量。
export const singlePreviewSchema = previewSchema.omit({ template_ids: true }).extend({ template_id: z.enum(TEMPLATE_IDS) })
export const renderSchema = z.object({
  template_id: z.enum(TEMPLATE_IDS),
  video_path: z.string().min(1).max(4096),
  captions: z.array(cueSchema).min(1).max(10_000).optional(),
  srt_path: z.string().min(1).max(4096).optional(),
  text: text.optional(),
  start_ms: milliseconds.optional(),
  end_ms: milliseconds.optional(),
  output_path: z.string().min(1).max(4096).optional(),
  fps: z.number().int().min(1).max(60).default(30),
  style: styleSchema.optional()
}).strict()
export type RenderInput = z.infer<typeof renderSchema>
export type PreviewInput = z.infer<typeof singlePreviewSchema>
export type RenderProps = {
  templateId: TemplateId
  pages: CaptionPage[]
  style: CaptionStyle
  videoSrc: string | null
  font: { id: string; family: string; src: string | null }
  width: number
  height: number
  fps: number
  durationInFrames: number
  /** 只渲染字幕层时置 true：根节点不出底色，渲染出的 ProRes 4444 才带 alpha。 */
  transparentBackground?: boolean
}

/** Preserve spaces while splitting CJK into characters and Latin text into words. */
export function splitCaptionText(value: string): string[] {
  const parts = value.match(/\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu) || []
  const tokens: string[] = []
  let whitespace = ''
  for (const part of parts) {
    if (!part.trim()) whitespace += part
    else {
      tokens.push(whitespace + part)
      whitespace = ''
    }
  }
  if (whitespace && tokens.length) tokens[tokens.length - 1] += whitespace
  return tokens
}

function estimateWords(cue: Cue): TimedWord[] {
  const tokens = splitCaptionText(cue.text)
  const weights = tokens.map((token) => Array.from(token.trim()).length)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let elapsed = 0
  return tokens.map((token, index) => {
    const start = cue.start_ms + (cue.end_ms - cue.start_ms) * elapsed / total
    elapsed += weights[index]
    return { text: token, start_ms: start, end_ms: cue.start_ms + (cue.end_ms - cue.start_ms) * elapsed / total }
  })
}

function exactWords(cue: Cue): TimedWord[] {
  let cursor = 0
  let previousEnd = cue.start_ms
  const words = cue.words!.map((word) => {
    if (word.start_ms < previousEnd || word.end_ms <= word.start_ms || word.end_ms > cue.end_ms) {
      throw new Error('Word intervals must be ordered, non-overlapping and inside their caption interval')
    }
    previousEnd = word.end_ms
    const visible = word.text.trim()
    const index = cue.text.indexOf(visible, cursor)
    if (index < cursor || cue.text.slice(cursor, index).trim()) {
      throw new Error('Caption text and word text do not match; words must preserve the complete caption')
    }
    const tokenText = cue.text.slice(cursor, index + visible.length)
    cursor = index + visible.length
    return { ...word, text: tokenText }
  })
  if (cue.text.slice(cursor).trim()) throw new Error('Caption words omit part of the caption text')
  words[words.length - 1].text += cue.text.slice(cursor)
  return words
}

export function prepareCaptionPages(cues: Cue[], durationMs: number, maxTokens: number) {
  const pages: CaptionPage[] = []
  let previousEnd = 0
  let characters = 0
  let estimated = false
  for (const cue of cues) {
    characters += cue.text.length
    if (characters > 100_000) throw new Error('Caption text exceeds the 100,000 character limit')
    if (cue.start_ms < previousEnd || cue.end_ms <= cue.start_ms || cue.end_ms > durationMs + 1) {
      throw new Error('Caption intervals must be ordered, non-overlapping and within the video duration')
    }
    previousEnd = cue.end_ms
    const words = cue.words ? exactWords(cue) : estimateWords(cue)
    estimated ||= !cue.words
    for (let index = 0; index < words.length; index += maxTokens) {
      const chunk = words.slice(index, index + maxTokens)
      pages.push({
        start_ms: index === 0 ? cue.start_ms : chunk[0].start_ms,
        end_ms: index + maxTokens >= words.length ? cue.end_ms : words[index + maxTokens].start_ms,
        words: chunk
      })
    }
  }
  return { pages, timing: estimated ? 'estimated' as const : 'provided' as const }
}
