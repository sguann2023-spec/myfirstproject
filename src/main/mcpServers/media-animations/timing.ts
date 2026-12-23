import { type MediaAnimations, type MediaCategory, getMediaAnimation } from './model'

type FrameWindow = { start: number; count: number }

function presetFor(animations: MediaAnimations | undefined, category: MediaCategory) {
  const slot = animations?.[category]
  const preset = slot && getMediaAnimation(slot.id)
  return preset?.category === category ? preset : undefined
}

const durationFrames = (animations: MediaAnimations | undefined, preset: NonNullable<ReturnType<typeof presetFor>>, fps: number) =>
  Math.max(1, Math.round((animations?.[preset.category]?.duration_ms ?? preset.duration_ms) / 1000 * fps))

const repeatPeriod = (animations: MediaAnimations | undefined, frames: number, fps: number, preset: NonNullable<ReturnType<typeof presetFor>>) =>
  Math.min(frames, durationFrames(animations, preset, fps))

function windowsFor(animations: MediaAnimations | undefined, frames: number, fps: number): Partial<Record<MediaCategory, FrameWindow>> {
  if (!Number.isInteger(frames) || frames < 1 || !Number.isFinite(fps) || fps <= 0) return {}
  const incoming = presetFor(animations, 'in')
  const outgoing = presetFor(animations, 'out')
  const combo = presetFor(animations, 'combo')
  let inCount = incoming ? durationFrames(animations, incoming, fps) : 0
  let outCount = outgoing ? durationFrames(animations, outgoing, fps) : 0

  if (inCount + outCount > frames) {
    // Short clips split the available frames proportionally, keeping each edge when possible.
    if (inCount && outCount && frames > 1) {
      inCount = Math.min(frames - 1, Math.max(1, Math.round(frames * inCount / (inCount + outCount))))
      outCount = frames - inCount
    } else {
      inCount = Math.min(inCount, frames)
      outCount = Math.min(outCount, frames - inCount)
    }
  }

  const middle = frames - inCount - outCount
  const comboCount = !combo ? 0 : combo.behavior === 'repeat' ? middle : Math.min(middle, durationFrames(animations, combo, fps))
  return {
    in: inCount ? { start: 0, count: inCount } : undefined,
    out: outCount ? { start: frames - outCount, count: outCount } : undefined,
    combo: comboCount ? { start: inCount, count: comboCount } : undefined
  }
}

/** Clip-local active frames [start, start + count), excluding any competing phase. */
export function animationWindow(animations: MediaAnimations | undefined, frames: number, fps: number, category: MediaCategory): FrameWindow | undefined {
  return windowsFor(animations, frames, fps)[category]
}

/** Inspect one representative period for a repeating combo rather than its entire hold. */
export function animationPreviewWindow(animations: MediaAnimations | undefined, frames: number, fps: number, category: MediaCategory): FrameWindow | undefined {
  const window = animationWindow(animations, frames, fps, category)
  const preset = presetFor(animations, category)
  return window && category === 'combo' && preset?.behavior === 'repeat'
    ? { start: window.start, count: repeatPeriod(animations, window.count, fps, preset) } : window
}

/** Deterministic sampling for random frame access. A one-frame edge remains at the base pose. */
export function sampleMediaAnimation(animations: MediaAnimations | undefined, frames: number, fps: number, frame: number) {
  const windows = windowsFor(animations, frames, fps)
  for (const category of ['in', 'out', 'combo'] as const) {
    const window = windows[category]
    if (!window || frame < window.start || frame >= window.start + window.count) continue
    const preset = presetFor(animations, category)
    if (!preset) continue
    const elapsed = frame - window.start
    const repeating = category === 'combo' && preset.behavior === 'repeat'
    const period = repeating ? repeatPeriod(animations, window.count, fps, preset) : window.count
    const progress = repeating ? (elapsed % period) / period
      : window.count === 1 ? (category === 'in' ? 1 : 0) : elapsed / (window.count - 1)
    // Retiming only the final turn avoids snapping to the base pose or cramming a full turn into a few frames.
    const finalFrame = window.count - 1
    const lastTurnStart = Math.max(0, Math.round(finalFrame / period) - 1) * period
    const rotationProgress = repeating && elapsed >= lastTurnStart && finalFrame > lastTurnStart
      ? (elapsed - lastTurnStart) / (finalFrame - lastTurnStart) : progress
    // Fade periodic amplitude into adjoining phases, without resetting phase while scrubbing.
    const envelope = repeating ? Math.min(1, elapsed / Math.max(1, period * 0.15), (window.count - 1 - elapsed) / Math.max(1, period * 0.15)) : 1
    // Reference-based linear entrances reach the base pose on the first frame after the window.
    const boundaryProgress = window.count === 1 ? 1 : elapsed / window.count
    return { category, motion: preset.motion, progress, boundaryProgress, envelope, rotationProgress }
  }
  return undefined
}
