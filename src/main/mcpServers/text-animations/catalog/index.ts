import { ADVANCED_TEXT_ANIMATIONS, getAdvancedMotion } from './advanced'
import { BASIC_TEXT_ANIMATIONS, getBasicMotion } from './basic'
import { COMBINED_TEXT_ANIMATIONS, getCombinedMotion } from './combined'
import unavailable from './unavailable.json'

export const TEXT_ANIMATION_VERSION = '2.0.0'
export type Phase = 'in' | 'loop' | 'out'
type Preset = {
  id: string
  category: Phase
  name_zh: string
  name_en: string
  effect_id: string
  unit: 'block' | 'char'
  duration_ms: number
  has_decorations?: boolean
}

export const TEXT_ANIMATIONS = [
  { id: 'in-ref14', category: 'in', name_zh: '复古打字机', name_en: 'Retro typewriter', effect_id: '17639720', unit: 'char', duration_ms: 500 },
  { id: 'in-ref3', category: 'in', name_zh: '右上弹入', name_en: 'Upper-right bounce in', effect_id: '1621978', unit: 'block', duration_ms: 700 },
  { id: 'decor-heartbeat-moment', category: 'in', name_zh: '心动瞬间', name_en: 'Heartbeat moment', effect_id: '44271866', unit: 'block', duration_ms: 500, has_decorations: true },
  { id: 'out-ref177', category: 'out', name_zh: '复古打字机', name_en: 'Retro typewriter', effect_id: '17250228', unit: 'char', duration_ms: 500 },
  { id: 'out-ref122', category: 'out', name_zh: '右上弹出', name_en: 'Upper-right bounce out', effect_id: '1631524', unit: 'block', duration_ms: 700 },
  { id: 'loop-wave', category: 'loop', name_zh: '波浪', name_en: 'Wave', effect_id: '1644517', unit: 'char', duration_ms: 600 },
  ...BASIC_TEXT_ANIMATIONS.map(({ motion: _motion, ...preset }) => preset),
  ...COMBINED_TEXT_ANIMATIONS.map(({ motion: _motion, ...preset }) => preset),
  ...ADVANCED_TEXT_ANIMATIONS.map(({ motion: _motion, ...preset }) => preset)
] as const satisfies readonly Preset[]

export type AnimationId = (typeof TEXT_ANIMATIONS)[number]['id']
const byId = new Map<string, Preset>(TEXT_ANIMATIONS.map((entry) => [entry.id, entry]))

export function getMotionPreset(id: string | undefined) {
  return getBasicMotion(id) ?? getCombinedMotion(id) ?? getAdvancedMotion(id)
}

export function getTextAnimation(id: string): Preset {
  const preset = byId.get(id)
  if (preset) return preset
  if (Object.prototype.hasOwnProperty.call(unavailable, id)) {
    throw new Error(`文字动画「${unavailable[id as keyof typeof unavailable]}」(${id}) 尚未实现。请通过 list_text_animations 查看可用效果。`)
  }
  throw new Error(`Unknown text animation: ${id}. See list_text_animations.`)
}

export type Selection = Partial<Record<Phase, AnimationId>>
export type RequestedSelection = Partial<Record<Phase, string | null>>

export function resolveSelection(base: Selection, overrides?: RequestedSelection): Selection {
  const result = { ...base }
  for (const phase of ['in', 'loop', 'out'] as const) {
    const id = overrides?.[phase]
    if (id === undefined) continue
    if (id === null) delete result[phase]
    else {
      if (getTextAnimation(id).category !== phase) throw new Error(`${id} is not a ${phase} animation`)
      result[phase] = id as AnimationId
    }
  }
  return result
}
