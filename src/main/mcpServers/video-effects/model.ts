import { z } from 'zod'
import catalog from './official-catalog.json'
import selection from '../../../../util/vectcut-reference-selection.json'
import { published } from '../reviewed-presets'
import { SCENE_A } from './scene-a'
import { SCENE_B } from './scene-b'
import { PEOPLE } from './people'
import type { PersonRecipe, SceneRecipe } from './recipe'

export type EffectCategory = 'scene' | 'character'
export type SceneMotion = 'mono' | 'film' | 'rec' | 'rain' | 'snow' | 'leak' | 'scan' | 'mosaic' | 'glitch' | 'letterbox' | 'light' | 'vignette'
export type CharacterMotion = 'halo' | 'hearts' | 'horns' | 'hat' | 'antlers' | 'wings'
type LocalEffect = { id: string; name: string; english: string; fidelity: 'approximation'; tags: string[] } & (
  { category: 'scene'; motion: SceneMotion } | { category: 'character'; motion: CharacterMotion }
)
const scene = (slug: string, name: string, english: string, motion: SceneMotion, tags: string[]): LocalEffect => ({
  id: `scene-${slug}`, category: 'scene', name, english, motion, tags, fidelity: 'approximation'
})
const character = (slug: string, name: string, english: string, motion: CharacterMotion, tags: string[]): LocalEffect => ({
  id: `character-${slug}`, category: 'character', name, english, motion, tags, fidelity: 'approximation'
})
const legacyEffects = [
  scene('mono', '变黑白', 'Black and White', 'mono', ['grayscale', '黑白']),
  scene('film', '胶片', 'Film', 'film', ['grain', 'vintage', '复古', '颗粒']),
  scene('dv-rec', 'DV录制框', 'DV Recording Frame', 'rec', ['rec', 'camcorder', '录制', '边框']),
  scene('rain', '下雨', 'Rain', 'rain', ['weather', 'particles', '天气', '雨滴']),
  scene('snow', '飘雪', 'Falling Snow', 'snow', ['weather', 'particles', '天气', '雪花']),
  scene('light-leak', '胶片漏光', 'Film Light Leak', 'leak', ['warm', 'flare', '暖光']),
  scene('scanlines', '隔行扫描', 'Interlaced Scanlines', 'scan', ['retro', 'vhs', '扫描']),
  scene('mosaic', '马赛克', 'Mosaic', 'mosaic', ['pixel', '像素']),
  scene('chroma-glitch', '色差故障', 'Chromatic Glitch', 'glitch', ['rgb', '色散', '故障']),
  scene('cinema-bars', '电影感画幅', 'Cinema Letterbox', 'letterbox', ['cinema', 'letterbox', '画幅']),
  scene('beam', '丁达尔光线', 'Tyndall Beams', 'light', ['light', '光线']),
  character('halo', '天使环', 'Angel Halo', 'halo', ['sticker', 'halo', '装饰', '光环']),
  character('hearts', '爱心泡泡', 'Heart Bubbles', 'hearts', ['heart', 'love', '装饰', '爱心']),
  character('horns', '小恶魔', 'Little Devil', 'horns', ['horns', 'halloween', '装饰', '角']),
  character('santa-hat', '圣诞帽', 'Santa Hat', 'hat', ['hat', 'christmas', '装饰', '圣诞']),
  character('antlers', '小鹿角', 'Deer Antlers', 'antlers', ['antlers', '装饰', '鹿角']),
  character('wings', '天使翅膀', 'Angel Wings', 'wings', ['wings', '装饰', '翅膀'])
]
const scenes: Record<string, SceneRecipe> = { ...SCENE_A, ...SCENE_B }
const referenceBase = (name: string, category: EffectCategory, index: number, recipe: SceneRecipe | PersonRecipe) => ({
  name, id: `${category}-ref-${String(index + 1).padStart(3, '0')}`, english: recipe.english,
  tags: recipe.tags, fidelity: 'approximation' as const, reference_index: index + 1, motion: 'reference' as const
})
const sceneCandidates = selection.scene.flatMap((name, index) => {
  const recipe = scenes[name]
  return recipe ? [{ ...referenceBase(name, 'scene', index, recipe), category: 'scene' as const, recipe, anchor: 'screen' as const }] : []
})
const characterCandidates = selection.character.flatMap((name, index) => {
  const recipe = PEOPLE[name]
  return recipe ? [{ ...referenceBase(name, 'character', index, recipe), category: 'character' as const, recipe, anchor: recipe.anchor ?? 'face' }] : []
})
export const VIDEO_EFFECT_CANDIDATES = [...sceneCandidates, ...characterCandidates]
export const VIDEO_EFFECTS = VIDEO_EFFECT_CANDIDATES.filter(entry => published.effect.has(entry.id))
const renderable = new Map<string, LocalEffect | typeof VIDEO_EFFECT_CANDIDATES[number]>([...legacyEffects, ...VIDEO_EFFECT_CANDIDATES].map(item => [item.id, item]))
export const getVideoEffect = (id: string) => renderable.get(id)
export const OFFICIAL_VIDEO_EFFECTS = (['scene', 'character'] as const).flatMap(category => catalog[category].map(name => ({
  id: VIDEO_EFFECTS.find(item => item.category === category && item.name === name)?.id ?? `${category}:${name}`,
  name, category
})))

export const MAX_EFFECT_ANCHORS = 600
export const effectAnchors = z.array(z.strictObject({
  time: z.number().min(0), x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  scale: z.number().min(.2).max(3).optional(), rotation: z.number().min(-360).max(360).optional()
})).min(1).max(MAX_EFFECT_ANCHORS)
const effectSchema = z.strictObject({
  id: z.string().trim().min(1).max(100), start: z.number().min(0).optional(), end: z.number().positive().optional(),
  intensity: z.number().min(0).max(1).optional(), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(),
  scale: z.number().min(.2).max(3).optional(), anchors: effectAnchors.optional(), auto_face: z.boolean().optional()
})
export type VideoEffect = { id: string; start: number; end?: number; intensity: number; x: number; y: number; scale: number; anchors?: z.infer<typeof effectAnchors> }

export function sampleEffectAnchor(effect: VideoEffect, elapsed: number) {
  const points = effect.anchors
  if (!points?.length) return { x: effect.x, y: effect.y, scale: effect.scale, rotation: 0 }
  const right = points.findIndex(point => point.time >= elapsed)
  const last = right < 0 ? points.length - 1 : right
  const a = points[Math.max(0, last - 1)], b = points[last]
  const t = a === b ? 0 : Math.min(1, Math.max(0, (elapsed - a.time) / (b.time - a.time)))
  const mix = (x: number, y: number) => x + (y - x) * t
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), scale: mix(a.scale ?? effect.scale, b.scale ?? effect.scale), rotation: mix(a.rotation ?? 0, b.rotation ?? 0) }
}
// auto_face is a request, never a render-time instruction. Only materialized anchors are persisted.
export type VideoEffectRequest = VideoEffect & { auto_face?: boolean }
export function normalizeVideoEffects(input: unknown, kind: 'image' | 'video', durationSeconds: number): VideoEffectRequest[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('Video effects require a positive clip duration')
  return z.array(effectSchema).max(8).parse(input).map(({ id, start = 0, end, intensity = 1, x = .5, y, scale = 1, anchors, auto_face }) => {
    const preset = VIDEO_EFFECTS.find(effect => effect.id === id)
    if (!preset) throw new Error(`Unknown or unreviewed video effect: ${id}`)
    if (anchors && (preset.category !== 'character' || preset.anchor === 'screen' || anchors.some((point, i) => point.time > (end ?? durationSeconds) - start || (i > 0 && point.time <= anchors[i - 1].time)))) {
      throw new Error('Provide strictly increasing subject anchor times relative to the active effect interval')
    }
    if (preset.category === 'character' && kind !== 'video') throw new Error('Character overlays require a video clip')
    if (auto_face && !anchors && preset.anchor !== 'face') throw new Error('auto_face requires a face-anchored character preset, not screen or body effects')
    if (start >= durationSeconds || (end !== undefined && (end <= start || end > durationSeconds + 1e-6))) {
      throw new Error(`Effect time range must be within the ${durationSeconds.toFixed(3)}-second clip`)
    }
    return { id, start, ...(end === undefined ? {} : { end: Math.min(end, durationSeconds) }), intensity, x, y: y ?? (preset.anchor === 'body' ? .6 : preset.anchor === 'face' ? .48 : .5), scale, ...(anchors ? { anchors } : auto_face ? { auto_face: true } : {}) }
  })
}
