import { z } from 'zod'

import { stylesA } from './styles-a'
import { stylesB } from './styles-b'
import { stylesC } from './styles-c'
import type { FlowerPreset, FlowerTextProps } from './types'

export const FLOWER_TEXT_SAMPLE = '默认文本'
export const FLOWER_TEXT_PRESETS: FlowerPreset[] = [...stylesA, ...stylesB, ...stylesC].map(style => ({
  ...style,
  id: `flower-v1-${String(style.number).padStart(2, '0')}`,
  reference_start_ms: (style.number - 1) * 3_000,
  reference_end_ms: style.number * 3_000
}))

const byId = new Map(FLOWER_TEXT_PRESETS.map(preset => [preset.id, preset]))
export const getFlowerTextPreset = (id: string): FlowerPreset | undefined => byId.get(id)

const flowerTextProps = z.strictObject({
  text: z.string().trim().min(1).max(100).refine(text => text.split(/\r?\n/).length <= 5, 'Use at most five lines'),
  x: z.number().finite().min(0).max(1).optional(),
  y: z.number().finite().min(0).max(1).optional(),
  size: z.number().finite().min(0.015).max(0.35).optional()
})

export function normalizeFlowerTextProps(input: unknown): FlowerTextProps {
  const { text, x = 0.5, y = 0.5, size = 0.16 } = flowerTextProps.parse(input)
  return { text: text.replace(/\r\n/g, '\n'), x, y, size }
}
