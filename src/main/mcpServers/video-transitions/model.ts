import { z } from 'zod'
import catalog from './official-catalog.json'
import selection from '../../../../util/vectcut-reference-selection.json'
import { published } from '../reviewed-presets'
import { PAIRS_A } from './pairs-a'
import { PAIRS_B } from './pairs-b'
import type { PairRecipe } from './recipe'

export type TransitionMotion = 'dissolve' | 'push' | 'wipe' | 'iris' | 'flash' | 'zoom' | 'blur' | 'spin' | 'blinds' | 'split' | 'flip' | 'star' | 'heart'
export type TransitionDirection = 'left' | 'right' | 'up' | 'down'
export type TransitionPreset = { id: string; name: string; english: string; cloud_render_supported: boolean; fidelity: 'approximation'; tags: string[]; motion: TransitionMotion; direction?: TransitionDirection; color?: string; invert?: boolean; duration: number }

function preset(id: string, name: string, english: string, motion: TransitionMotion, options: Partial<Pick<TransitionPreset, 'direction' | 'color' | 'invert' | 'duration'>> = {}): TransitionPreset {
  return { id, name, english, motion, duration: .65, fidelity: 'approximation', cloud_render_supported: catalog.find(entry => entry.name === name)?.cloud_render_supported ?? false,
    tags: ['转场', english, motion], ...options }
}
const legacyTransitions = [
  preset('cross-dissolve', '叠化', 'Cross Dissolve', 'dissolve', { duration: .8 }),
  preset('push-left', '左移', 'Push Left', 'push', { direction: 'left' }),
  preset('push-right', '右移', 'Push Right', 'push', { direction: 'right' }),
  preset('push-up', '上移', 'Push Up', 'push', { direction: 'up' }),
  preset('push-down', '下移', 'Push Down', 'push', { direction: 'down' }),
  preset('wipe-left', '向左擦除', 'Wipe Left', 'wipe', { direction: 'left' }),
  preset('wipe-right', '向右擦除', 'Wipe Right', 'wipe', { direction: 'right' }),
  preset('wipe-up', '向上擦除', 'Wipe Up', 'wipe', { direction: 'up' }),
  preset('wipe-down', '向下擦除', 'Wipe Down', 'wipe', { direction: 'down' }),
  preset('circle-mask', '圆形遮罩', 'Circular Reveal', 'iris', { duration: .85 }),
  preset('flash-white', '闪白', 'White Flash', 'flash', { color: '#fff', duration: .45 }),
  preset('flash-black', '闪黑', 'Dip to Black', 'flash', { color: '#000', duration: .5 }),
  preset('zoom-in', '推近', 'Zoom In', 'zoom'),
  preset('zoom-out', '拉远', 'Zoom Out', 'zoom', { invert: true }),
  preset('focus-blur', '模糊', 'Blur Through', 'blur', { duration: .8 }),
  preset('clockwise', '顺时针旋转', 'Clockwise Spin', 'spin'),
  preset('counterclockwise', '逆时针旋转', 'Counterclockwise Spin', 'spin', { invert: true }),
  preset('blinds', '百叶窗', 'Venetian Blinds', 'blinds', { duration: .8 }),
  preset('horizontal-curtain', '横向拉幕', 'Horizontal Curtain', 'split'),
  preset('vertical-curtain', '竖向拉幕', 'Vertical Curtain', 'split', { direction: 'up' }),
  preset('mirror-flip', '镜像翻转', 'Mirror Flip', 'flip', { duration: .8 }),
  preset('star-reveal', '星星', 'Star Reveal', 'star', { duration: .8 }),
  preset('heart-reveal', '爱心', 'Heart Reveal', 'heart', { duration: .8 })
]
const pairRecipes: Record<string, PairRecipe> = { ...PAIRS_A, ...PAIRS_B }
export const VIDEO_TRANSITION_CANDIDATES = selection.transition.flatMap((name, index) => {
  const recipe = pairRecipes[name]
  if (!recipe) return []
  const classic = legacyTransitions.find(entry => entry.name === name)
  if ('classic' in recipe && !classic) throw new Error(`Missing legacy transition ${name}`)
  return [{ ...(classic ?? preset('', name, recipe.english, 'dissolve')), id: `transition-ref-${String(index + 1).padStart(3, '0')}`,
    name, english: recipe.english, tags: recipe.tags, recipe, reference_index: index + 1, duration: .8 }]
})
export const VIDEO_TRANSITIONS = VIDEO_TRANSITION_CANDIDATES.filter(entry => published.transition.has(entry.id))
const implemented = new Map<string, TransitionPreset & { recipe?: PairRecipe }>([...legacyTransitions, ...VIDEO_TRANSITION_CANDIDATES].map(entry => [entry.id, entry]))
export const getVideoTransition = (id: string) => implemented.get(id)
const byName = new Map(VIDEO_TRANSITIONS.map(entry => [entry.name, entry.id]))
export const OFFICIAL_VIDEO_TRANSITIONS = catalog.map(entry => ({ ...entry, id: byName.get(entry.name) ?? `vendor:${entry.name}` }))
export type VideoTransition = { id: string; duration: number; from_segment_id: string }
const inputSchema = z.strictObject({ id: z.string().trim().min(1).max(120), duration: z.number().min(.1).max(3).optional() }).nullable()
export function normalizeVideoTransition(input: unknown, fromSegmentId: string, maxDuration: number): VideoTransition | undefined {
  const value = inputSchema.parse(input)
  if (!value) return undefined
  const preset = VIDEO_TRANSITIONS.find(item => item.id === value.id)
  if (!preset) throw new Error(`Unknown or unreviewed transition: ${value.id}`)
  const duration = value.duration ?? Math.min(maxDuration, preset.duration)
  if (duration > maxDuration + 1e-6 || duration < .1) throw new Error('Transition duration must be at least 0.1 seconds and no longer than either neighboring clip')
  return { id: preset.id, duration, from_segment_id: fromSegmentId }
}
