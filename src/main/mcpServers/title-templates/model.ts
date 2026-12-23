import { z } from 'zod'
import { ATTACHED_A } from './attached-a'
import { ATTACHED_B } from './attached-b'
import { ATTACHED_C } from './attached-c'
import { OFFICIAL_API } from './official-api'
import { OFFICIAL_GUIDE } from './official-guide'
import type { TitleTemplatePreset, TitleTemplateProps } from './types'

export { TITLE_TEMPLATE_FONT_PATHS } from './fonts'

export const TITLE_TEMPLATE_PRESETS: TitleTemplatePreset[] = [...ATTACHED_A, ...ATTACHED_B, ...ATTACHED_C, ...OFFICIAL_GUIDE, ...OFFICIAL_API].map(design => ({
  ...design,
  id: design.official_id ? `vectcut-title-${design.official_id}` : `title-v1-${String(design.number).padStart(3, '0')}`,
  slots: design.layout.map(slot => slot.text),
  source: design.official_id ? 'vectcut' : 'video',
  ...(design.official_id ? {} : { reference_start_ms: (design.number - 1) * 3_000 })
}))
const presets = new Map(TITLE_TEMPLATE_PRESETS.map(preset => [preset.id, preset]))
export function getTitleTemplatePreset(id: string) { return presets.get(id) }

// Four tiles cover the brief reveal; five still sample the hold, loops and exit.
// Use the same accelerated clock as the template layer on cuts shorter than 1.6s.
export function titlePreviewFrames(count: number, fps: number) {
  const end = count - 1
  const rate = Math.min(fps, count / 1.6)
  const attack = [0, 4, 8, 14].map(f => Math.min(end, Math.round(f * rate / 30)))
  const settled = Math.min(end, Math.round(rate * .76))
  const frames = [...attack, ...[0, .18, .41, .68, 1].map(t => Math.round(settled + (end - settled) * t))]
  return count >= 9 && new Set(frames).size < 9 ? frames.map((_, i) => Math.round(end * i / 8)) : frames
}

const props = z.strictObject({
  texts: z.array(z.string().trim().min(1).max(160).refine(text => text.split(/\r?\n/).length <= 4, 'Use at most four lines per slot')).min(1).max(12),
  x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), size: z.number().min(.2).max(2).optional()
})
export function normalizeTitleTemplateProps(presetId: string, input: unknown): TitleTemplateProps {
  const preset = getTitleTemplatePreset(presetId)
  if (!preset) throw new Error(`Unknown text template preset ${presetId}`)
  const { texts, x = .5, y = .5, size = 1 } = props.parse(input)
  if (texts.length !== preset.slots.length) throw new Error(`${preset.id} requires ${preset.slots.length} editable text slots`)
  return { texts: texts.map(text => text.replace(/\r\n/g, '\n')), x, y, size }
}
