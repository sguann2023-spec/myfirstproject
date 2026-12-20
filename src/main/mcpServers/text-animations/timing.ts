import { getMotionPreset, getTextAnimation } from './catalog'
import type { TextSegment } from './types'

export function cueFrames(segment: TextSegment, fps: number) {
  const first = Math.ceil(segment.start_ms * fps / 1000)
  const frames = Math.ceil(segment.end_ms * fps / 1000) - first
  const phaseFrames = (id: string | undefined) => id ? Math.max(1, Math.round(getTextAnimation(id).duration_ms * fps / 1000)) : 0
  const enter = phaseFrames(segment.animations.in)
  const exit = phaseFrames(segment.animations.out)
  // Reserve at least one readable frame even for a cue shorter than its requested motions.
  const budget = Math.max(0, frames - 1)
  const ratio = Math.min(1, budget / (enter + exit || 1))
  const inFrames = Math.round(enter * ratio)
  const outFrames = Math.min(budget - inFrames, Math.round(exit * ratio))
  return { first, frames, inFrames, outFrames }
}

export function phaseAt(segment: TextSegment, fps: number, frame: number) {
  const { first, frames, inFrames, outFrames } = cueFrames(segment, fps)
  const local = frame - first
  const { animations } = segment
  if (local < inFrames) return { id: animations.in, progress: local / inFrames }
  if (outFrames && local >= frames - outFrames) {
    const elapsed = local - (frames - outFrames)
    if (getMotionPreset(animations.out)?.motion.kind === 'typing') {
      return { id: animations.out, progress: outFrames === 1 ? 1 : elapsed / (outFrames - 1) }
    }
    // A flying exit still occupies the edge on its last frame. Backspace removes its last glyph.
    const offset = animations.out === 'out-ref177' ? 1 : 0
    return { id: animations.out, progress: (elapsed + offset) / outFrames }
  }
  const loop = animations.loop
  const period = loop ? Math.max(1, Math.round(getTextAnimation(loop).duration_ms * fps / 1000)) : 1
  const loopFrame = local - inFrames
  const lastLoopFrame = frames - inFrames - outFrames - 1
  const settleStart = Math.max(0, lastLoopFrame - period)
  const loopMotion = getMotionPreset(loop)?.motion
  const yaw = loopMotion?.kind === 'tracks' ? loopMotion.tracks.yaw : undefined
  const fullTurn = loopMotion?.kind === 'rotate' || (yaw && Math.abs(yaw[yaw.length - 1] - yaw[0]) === 360)
  if (outFrames && loopFrame > settleStart && fullTurn) {
    // Fit the last turn to the available frames so the exit starts from upright text.
    const startTurns = settleStart / period
    const endTurns = Math.round(lastLoopFrame / period)
    const turns = startTurns + (endTurns - startTurns) * (loopFrame - settleStart) / (lastLoopFrame - settleStart)
    return { id: loop, amount: 1, progress: turns % 1 }
  }
  const ramp = Math.max(1, Math.round(fps * .1))
  const amount = Math.min(1, inFrames ? (local - inFrames) / ramp : 1, outFrames ? (frames - outFrames - 1 - local) / ramp : 1)
  return { id: loop, amount, progress: (loopFrame % period) / period }
}

/** Select motion frames across each active phase, including an undistorted hold frame. */
export function previewFrames(segment: TextSegment, fps: number): number[] {
  const { frames, inFrames, outFrames } = cueFrames(segment, fps)
  const points = new Set<number>()
  function sample(start: number, count: number, samples: number) {
    for (let i = 0; i < samples && count > 0; i++) points.add(start + Math.round((count - 1) * i / (samples - 1)))
  }
  sample(0, inFrames, 8)
  points.add(inFrames)
  if (segment.animations.loop) {
    const period = Math.round(getTextAnimation(segment.animations.loop).duration_ms * fps / 1000)
    sample(inFrames, Math.min(period, frames - inFrames - outFrames), 8)
  }
  sample(frames - outFrames, outFrames, 8)
  return Array.from(points).sort((a, b) => a - b)
}
