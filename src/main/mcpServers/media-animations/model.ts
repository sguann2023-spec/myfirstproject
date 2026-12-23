import { z } from 'zod'

import officialCatalog from './official-catalog.json'
import { motionRecipes } from './recipes'
import type { SpecialEntranceName } from './special-entrance'

export const MEDIA_ANIMATION_VERSION = '1.0.0'
export const MEDIA_CATEGORIES = ['in', 'out', 'combo'] as const
export type MediaCategory = typeof MEDIA_CATEGORIES[number]
export type MediaKind = 'image' | 'video'

/**
 * Crop in the untransformed layer box. Inset edges interpolate from/to zero when omitted.
 * Polygon intervals require the same number of corresponding vertices, in the same order;
 * otherwise the crop switches at the next point. Use a full-box polygon to interpolate open.
 */
export type ReferenceClip =
  | { kind: 'inset'; top?: number; right?: number; bottom?: number; left?: number }
  | { kind: 'polygon'; points: readonly (readonly [x: number, y: number])[] }

export type ReferenceKeyframe = {
  /** Frame index / reference frame count; 1 is the boundary after the last active frame. */
  progress: number
  /** Fractions of the full canvas width/height, positive right/down. */
  x?: number
  y?: number
  /** Defaults to 1; negative values flip the corresponding axis. */
  scaleX?: number
  scaleY?: number
  /** Clockwise degrees. Unwrap angles in the track to preserve the measured direction. */
  rotation?: number
  /** CSS matrix(a,b,c,d,0,0), applied after scale/rotation but before translation. */
  matrix?: readonly [a: number, b: number, c: number, d: number]
  /** Defaults to 1; use the 0–1 range. */
  opacity?: number
  /** CSS blur radius in pixels, defaults to 0. */
  blur?: number
  clip?: ReferenceClip
  /** Keep this pose until the next point rather than interpolating to it. */
  hold?: boolean
}

export type ReferenceMotion = {
  kind: 'reference'
  /**
   * Sorted by strictly increasing progress in [0, 1], holding at either end.
   * Omitted channels are neutral, not inherited. Use { progress: 1 } to settle an
   * entrance to the base pose when the animation window ends.
   */
  keyframes: readonly ReferenceKeyframe[]
  /** Each provided track replaces the shared track for that media kind. */
  keyframesByMedia?: Partial<Record<MediaKind, readonly ReferenceKeyframe[]>>
}

export type Motion = ReferenceMotion | { kind: 'special-entrance'; effect: SpecialEntranceName } | {
  kind: 'fade' | 'scale' | 'slide' | 'spin' | 'flip' | 'wipe' | 'bounce' | 'shake' | 'pulse' | 'pan' | 'split' | 'echo' | 'blur' | 'swing'
  x?: number
  y?: number
  from?: number
  to?: number
  angle?: number
  axis?: 'x' | 'y'
  fade?: boolean
  fadeFraction?: number
  easing?: 'linear' | 'smooth'
  cycles?: number
  parts?: number
}

const slot = z.strictObject({ id: z.string().trim().min(1).max(100), duration_ms: z.number().int().min(1).max(60_000).optional() })
export const mediaAnimationsSchema = z.strictObject({
  in: slot.nullable().optional(),
  combo: slot.nullable().optional(),
  out: slot.nullable().optional()
})
export type MediaAnimations = Partial<Record<MediaCategory, z.infer<typeof slot>>>

export type OfficialMediaAnimation = { id: string; name: string; category: MediaCategory; cloud_render_supported: boolean }
export type MediaAnimation = OfficialMediaAnimation & {
  name_en: string
  duration_ms: number
  behavior: 'once' | 'repeat'
  motion: Motion
  fidelity: 'approximation'
  reference_calibration?: {
    source: 'vectcut_cloud'
    media: readonly MediaKind[]
    duration_ms: number
    fps: number
    /** Sample-specific RGB mean absolute error on the 0–255 scale over the entrance window. */
    rgb_mae_255?: Record<MediaKind, { before: number; after: number }>
    sample_match?: 'close' | 'partial'
  }
  media: readonly MediaKind[]
}

// Keep local IDs tied to names, not positions in the vendor's mutable response.
const recipeIndex = new Map(motionRecipes.map((recipe) => [`${recipe.category}:${recipe.name}`, recipe]))
export const OFFICIAL_MEDIA_ANIMATIONS: OfficialMediaAnimation[] = MEDIA_CATEGORIES.flatMap((category) =>
  officialCatalog[category].map((effect) => ({ ...effect, category, id: `${category}:${effect.name}` }))
)
export const MEDIA_ANIMATIONS: MediaAnimation[] = OFFICIAL_MEDIA_ANIMATIONS.flatMap((effect) => {
  const recipe = recipeIndex.get(effect.id)
  return recipe ? [{ ...effect, ...recipe, fidelity: 'approximation', media: ['image', 'video'] }] : []
})

const implemented = new Map(MEDIA_ANIMATIONS.map((preset) => [preset.id, preset]))
export function getMediaAnimation(id: string): MediaAnimation | undefined {
  return implemented.get(id)
}

/** An omitted slot retains its value; null clears one slot (or all slots at the top level). */
export function resolveMediaAnimations(input: unknown, kind: MediaKind, previous?: MediaAnimations): MediaAnimations {
  const settings = mediaAnimationsSchema.nullable().parse(input)
  if (!settings) return {}
  const result = { ...previous }
  for (const category of MEDIA_CATEGORIES) {
    const value = settings[category]
    if (value === undefined) continue
    if (value === null) {
      delete result[category]
      continue
    }
    const preset = getMediaAnimation(value.id) ?? getMediaAnimation(`${category}:${value.id}`)
    if (!preset || preset.category !== category || !preset.media.includes(kind)) {
      throw new Error(`动画 ${value.id} 不能用于 ${kind} 的 ${category} 槽位。请用 list_media_animations 查询已实现的动画。`)
    }
    result[category] = { ...value, id: preset.id }
  }
  return result
}
