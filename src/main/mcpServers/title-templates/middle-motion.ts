import { clamp, track } from './timing'

type Pose = {
  x: number; y: number; sx: number; sy: number; angle: number
  alpha: number; blur: number; flash: number; reveal: number
}

const wave = (f: number, period: number) => Math.sin(f * Math.PI * 2 / period)
const alternate = (f: number) => Math.floor((f + .001) / 7.5) % 2

// The slice and editable character are separate layers. Both turn around the
// same pivot, including the held drawings after the last slice has landed.
export function toastFlight(f: number, index: number) {
  const t = f - [4, 7, 1, 9][index]
  const last = index === 3
  const y = index === 2 ? track(t, 0, 354, 1, 220, 2, 128, 3, 72, 4, 36, 5, 12, 6, 4, 7, 0)
    : last ? track(t, 0, 360, 1, 222, 2, 99, 3, 38, 4, 8, 5, 0)
    : track(t, 0, 337, 1, 190, 2, 106, 3, 51, 4, 18, 5, 4, 6, 0)
  // Keep the spin unwrapped so subframes follow the long turn through 180°.
  const roll = index === 2 ? track(t, 0, 483, 1, 310, 2, 190, 3, 100, 4, 45, 5, 15, 6, 0)
    : last ? track(t, 0, 500, 1, 295, 2, 170, 3, 55, 4, 10, 5, 0)
    : track(t, 0, 460, 1, 280, 2, 150, 3, 70, 4, 25, 5, 5, 6, 0)
  const angle = roll + (f >= 22.5 && alternate(f) ? (index % 2 ? -5 : 5) : 0)
  return { y, angle, alpha: clamp(t) }
}

// Position of the wave travels much faster at either end of the clip.
const waveTravel = (f: number) => track(f, 0, -910, 1, -792, 2, -691, 3, -582, 4, -484, 5, -414, 7, -328, 9, -275, 12, -223, 16, -175, 22, -124, 30, -70, 38, -28, 45, 0, 53, 36, 60, 66, 69, 114, 76, 173, 80, 222, 84, 309, 86, 392, 88, 547, 89, 675, 90, 925)

export function middleSlot(n: number, f: number, index: number, m: Pose): void {
  switch (n) {
    case 41:
      Object.assign(m, toastFlight(f, index))
      m.sx = m.sy = 1
      break
    case 42:
      // Each glyph pops in place, not as a zoom from the centre of the line.
      m.sx = m.sy = 1
      m.y = track(f, 0, 112, 1, 72, 2, 33, 3, 10, 4, -6, 6, -25, 8, -35, 9, -35, 10, -26, 12, 5, 14, 17, 15, 0)
      break
    case 47:
      m.sx = m.sy = track(f, 0, 0, 1, .16, 2, .39, 3, .65, 4, .89, 5, 1.09, 6, 1.25, 7, 1.34, 8, 1.37, 10, 1.29, 12, 1.12, 14, .99, 17, .94, 21, 1, 26, 1.06, 33, .98, 40, 1.02, 45, 1)
      m.x = (1 - m.sx) * 14
      m.y = (1 - m.sy) * 14
      break
    case 52:
      m.alpha = track(f, 7, 0, 8, .18, 10, .4, 12, .71, 14, 1)
      m.flash = track(f, 7, 0, 10, .61, 14, .34, 15, 0)
      m.blur = track(f, 8, 3, 12, 1, 15, 0)
      break
    case 58:
      // Overscan is intentional: the small column begins above the frame,
      // while the last character in the large column runs below it.
      m.sx = m.sy = index ? 1.12 : 1.54
      m.y = index ? -56 : 0
      m.reveal = index ? clamp((f - 1.4) / 12.6) : 1
      m.alpha = index ? clamp(f - 3) : clamp(f - 1)
      break
    case 61:
      m.x = 3.3 * wave(f, 3.3)
      m.y = 3.4 * wave(f + .8, 4.7)
      m.angle = .6 * wave(f, 4.1)
      break
    case 65:
      m.alpha = clamp(f - 2 - 2 * index)
      m.sx = m.sy = 1
      m.angle = Math.floor((f + .001) / 6) % 2 ? [3, -2, 3, 2, -3, -2][index] : 0
      break
    case 67:
      m.alpha = clamp(f - 1)
      m.angle = 0
      m.sx = 1
      m.sy = track(f, 1, 1.6, 2, 1.9, 3, 1, 4, 1, 5, 1.12, 6, 1)
      m.y = track(f, 1, 371, 2, 187, 3, -96, 4, -96, 5, -22, 6, 34, 7, 35, 8, 1, 9, -14, 10, -6, 11, 5, 12, 9, 14, 1, 15, 0)
      m.blur = track(f, 1, 8, 2, 7, 3, 2.5, 4, 0, 5, 3.8, 6, 2, 8, 0)
      break
    case 68:
      m.x = waveTravel(f)
      break
  }
}

// Slot translation is in design pixels; glyph translation is in ems.
export function middleGlyph(n: number, f: number, index: number, count: number, g: Pose): void {
  const u = count < 2 ? .5 : index / (count - 1)
  const side = index % 2 ? -1 : 1
  switch (n) {
    case 35: {
      const i = Math.round(u * 5)
      const age = f - [2.6, 3.2, .15, 1.3, 2.35, 3.53][i]
      g.alpha = clamp(age)
      g.x = [-.62, -.12, .32, .43, .66, .78][i] * (1 - clamp(age / 8)) ** 2
      g.y = 0
      g.sx = [1.09, 1.04, 1.11, 1.04, 1.06, 1.12][i]
      g.angle = f >= 15 && alternate(f) ? [4, -3, 4, -4, 4, -5][i] : 0
      g.blur = 0
      break
    }
    case 39: {
      const phase = Math.floor((f + .001) / 2)
      g.angle = 2.1 * wave(phase + index * .26, 6)
      g.x = .012 * wave(phase + index * .26, 6)
      g.y = .009 * wave(phase + index * .27, 5)
      if (count === 6 && index === 5) { g.sy = 1.32; g.y += .08 }
      break
    }
    case 42: {
      const switchPose = f >= 15 && alternate(f)
      g.sx = track(f, 0, 0, 1, .46, 2, .69, 4, .88, 6, .96, 9, 1, 12, 1.05, 14, 1.04, 15, 1)
      g.sy = track(f, 0, 0, 1, .42, 2, .67, 4, .87, 6, .96, 9, 1, 12, .9, 14, .93, 15, 1)
      g.angle = switchPose ? side * 5 : 0
      g.y = 0
      break
    }
    case 45: {
      const age = f - u * 3.6
      g.alpha = clamp((age - .61) * 3)
      g.sx = g.sy = track(age, .61, 0, 1, .22, 2, .83, 3, 1.06, 4, 1.12, 5, 1.08, 7, 1.01, 9, 1)
      g.x = track(age, .6, 1.66, 1, 1.56, 2, 1.2, 3, .63, 4, .32, 5, .14, 6, .055, 8, 0)
      g.y = (1 - g.sy) * .44
      break
    }
    case 47:
      g.alpha = g.sx = g.sy = 1
      g.y = 0
      if (index === count - 1 && count === 3) { g.x = .09; g.y = .025; g.sx = .72 }
      break
    case 58:
      if (count === 3) {
        const t = f - [3.25, 1, 2.4][index]
        g.alpha = clamp(t / 1.6)
        g.sy = track(t, 0, .03, 1, .25, 2, .65, 3, .88, 5, 1)
        g.y = (1 - g.sy) * .43
        g.blur = .046 * (1 - g.sy)
      }
      break
    case 61: {
      const t = f - 3.35 * u
      g.alpha = clamp(t * 2.5)
      g.sx = g.sy = track(t, 0, 0, 1, .95, 2, 1.38, 3, 1.21, 4, .92, 5, .84, 6, 1.05, 7, 1.18, 8, 1.12, 9, .98, 10, .97, 12, 1.1, 14, .96, 17, 1.04, 20, 1)
      g.angle = side * 1.8
      break
    }
    case 65: g.angle = 0; break
    case 67:
      g.angle = f >= 15 && alternate(f) ? [4, -1, -4, 4, -2, -5, 5][index % 7] : 0
      g.y = 0
      break
    case 68: {
      // The layer bends each glyph around the wave after this translation.
      const x = (u - .5) * 750 + waveTravel(f)
      g.alpha = clamp((465 - Math.abs(x)) / 52)
      break
    }
  }
}
