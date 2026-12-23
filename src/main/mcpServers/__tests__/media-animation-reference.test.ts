import { describe, expect, it } from 'vitest'

import type { ReferenceMotion } from '../media-animations/model'
import { referenceMotionStyle } from '../media-animations/reference-motion'

describe('measured media animation playback', () => {
  it('linearly samples transform and filter channels with neutral defaults', () => {
    const motion: ReferenceMotion = {
      kind: 'reference',
      keyframes: [{ progress: 0, x: 0.5, y: -0.25, scaleX: -1, rotation: -360, opacity: 0, blur: 8 }, { progress: 1, scaleY: 2 }]
    }
    expect(referenceMotionStyle(motion, 0.5)).toEqual({
      transform: 'translate(25%, -12.5%) rotate(-180deg) scale(0, 1.5)',
      filter: 'blur(4px) opacity(0.5)'
    })
    expect(referenceMotionStyle(motion, 0)).toEqual({
      transform: 'translate(50%, -25%) rotate(-360deg) scale(-1, 1)',
      filter: 'blur(8px) opacity(0)'
    })
    expect(referenceMotionStyle(motion, 1)).toEqual({ transform: 'scale(1, 2)' })
  })

  it('selects the entire per-media track when specified and falls back to the shared track', () => {
    const motion: ReferenceMotion = {
      kind: 'reference',
      keyframes: [{ progress: 0, opacity: 0.25 }],
      keyframesByMedia: { video: [{ progress: 0, x: -1 }] }
    }
    expect(referenceMotionStyle(motion, 0.5, 'video')).toEqual({ transform: 'translate(-100%, 0%)' })
    expect(referenceMotionStyle(motion, 0.5, 'image')).toEqual({ filter: 'opacity(0.25)' })
    expect(referenceMotionStyle(motion, 0.5)).toEqual({ filter: 'opacity(0.25)' })
  })

  it('interpolates an affine matrix and crop in the local layer box', () => {
    const motion: ReferenceMotion = {
      kind: 'reference',
      keyframes: [{ progress: 0, matrix: [1, 0.5, -1, 1], clip: { kind: 'inset', right: 1, top: 0.5 } }, { progress: 1 }]
    }
    expect(referenceMotionStyle(motion, 0.5)).toEqual({
      transform: 'matrix(1, 0.25, -0.5, 1, 0, 0)',
      clipPath: 'inset(25% 50% 0% 0%)'
    })
    expect(referenceMotionStyle(motion, 1)).toEqual({})
  })

  it('interpolates corresponding polygon vertices and steps between incompatible crop shapes', () => {
    const motion: ReferenceMotion = {
      kind: 'reference',
      keyframes: [
        { progress: 0, clip: { kind: 'polygon', points: [[0, 0], [0.5, 0], [0, 1]] } },
        { progress: 0.5, clip: { kind: 'polygon', points: [[0, 0], [1, 0], [0, 1]] } },
        { progress: 1 }
      ]
    }
    expect(referenceMotionStyle(motion, 0.25).clipPath).toBe('polygon(0% 0%, 75% 0%, 0% 100%)')
    expect(referenceMotionStyle(motion, 0.75).clipPath).toBe('polygon(0% 0%, 100% 0%, 0% 100%)')
    expect(referenceMotionStyle(motion, 1).clipPath).toBeUndefined()
  })

  it('holds outside the measured range and steps at exact hold boundaries regardless of seek order', () => {
    const motion: ReferenceMotion = {
      kind: 'reference',
      keyframes: [{ progress: 0.25, opacity: 0.25, hold: true }, { progress: 0.75, opacity: 0.75 }]
    }
    expect(referenceMotionStyle(motion, 0.75)).toEqual({ filter: 'opacity(0.75)' })
    expect(referenceMotionStyle(motion, 0.625)).toEqual({ filter: 'opacity(0.25)' })
    expect(referenceMotionStyle(motion, 0)).toEqual({ filter: 'opacity(0.25)' })
    expect(referenceMotionStyle(motion, 1)).toEqual({ filter: 'opacity(0.75)' })
  })
})
