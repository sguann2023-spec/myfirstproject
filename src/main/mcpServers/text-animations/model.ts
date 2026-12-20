import { z } from 'zod'
import { getTextAnimation, resolveSelection } from './catalog'
import type { TextStyle } from './types'

export { TEXT_ANIMATIONS, TEXT_ANIMATION_VERSION, getTextAnimation } from './catalog'
export type { TextStyle, TextSegment, TextAnimationProps } from './types'

export const DEFAULT_TEXT_FONT_ID = 'noto-sans-cjk-sc'

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)
const milliseconds = z.number().finite().min(0).max(600_000)
const text = z.string().min(1).max(2000).refine((value) => value.trim().length > 0, 'Text must not be blank')

export const textStyleSchema = z.object({
  position_x: z.number().min(0).max(1).optional(),
  position_y: z.number().min(0).max(1).optional(),
  font_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/).optional(),
  font_size: z.number().finite().min(12).max(400).optional(),
  color: hexColor.optional(),
  highlight_color: hexColor.optional(),
  background_color: hexColor.optional(),
  stroke_width: z.number().finite().min(0).max(20).optional(),
  stroke_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  shadow_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  shadow_blur: z.number().finite().min(0).max(50).optional()
}).strict()

const defaultTextStyle: TextStyle = {
  position_x: 0.5, position_y: 0.5,
  font_id: DEFAULT_TEXT_FONT_ID,
  font_size: 120,
  color: '#ffffff',
  highlight_color: '#ffa4db',
  background_color: '#00000000',
  stroke_width: 0,
  stroke_color: '#000000',
  shadow_color: '#000000',
  shadow_blur: 0
}

export function resolveTextStyle(overrides?: z.infer<typeof textStyleSchema>): TextStyle {
  return { ...defaultTextStyle, ...Object.fromEntries(Object.entries(overrides ?? {}).filter(([, v]) => v !== undefined)) }
}

const id = z.string().min(1).max(100)
const slot = id.nullable().optional()
export const phases = z.object({ in: slot, loop: slot, out: slot }).strict()
const choice = { animation_id: id.optional(), animations: phases.optional() }

export function defaultSelection(input: { animation_id?: string; animations?: z.infer<typeof phases> }) {
  if (input.animation_id && input.animations) throw new Error('Choose animation_id or animations')
  if (input.animation_id) return resolveSelection({}, { [getTextAnimation(input.animation_id).category]: input.animation_id })
  return resolveSelection({}, input.animations)
}

export const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.enum(['in', 'out', 'decor', 'loop']).optional(),
  unit: z.enum(['block', 'line', 'word', 'char']).optional()
}).strict()

export const previewSchema = z.object({
  fps: z.number().int().min(1).max(60).default(30),
  ...choice,
  animation_ids: z.array(id).min(1).max(10).optional(),
  live_render: z.boolean().default(false),
  text: text.default('\u6587\u5b57\u52a8\u753b'),
  width: z.number().int().min(240).max(1920).default(720),
  height: z.number().int().min(240).max(1920).default(1280),
  duration_ms: z.number().int().min(300).max(15_000).default(2000),
  style: textStyleSchema.optional()
}).strict()

export const cueSchema = z.object({ text, start_ms: milliseconds, end_ms: milliseconds, animations: phases.optional() }).strict()

export const renderSchema = z.object({
  ...choice,
  text: text.optional(),
  cues: z.array(cueSchema).min(1).max(500).optional(),
  video_path: z.string().min(1).max(4096).optional(),
  output_path: z.string().min(1).max(4096).optional(),
  width: z.number().int().min(240).max(3840).optional(),
  height: z.number().int().min(240).max(3840).optional(),
  fps: z.number().int().min(1).max(60).default(30),
  duration_ms: z.number().int().min(300).max(600_000).optional(),
  style: textStyleSchema.optional()
}).strict()

export type PreviewInput = z.infer<typeof previewSchema>
export type RenderInput = z.infer<typeof renderSchema>
