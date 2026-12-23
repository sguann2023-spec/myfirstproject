type Pose = {
  x: number; y: number; sx: number; sy: number; angle: number
  alpha: number; blur: number; flash: number; reveal: number
}

const unit = (t: number) => Math.min(1, Math.max(0, t))
// Values are samples on the original 30 Hz clock. Interpolate between frames
// without advancing a simulation (the preview can seek in either direction).
function samples(t: number, values: readonly number[]) {
  const i = Math.floor(t)
  if (i < 0) return values[0]
  if (i >= values.length - 1) return values[values.length - 1]
  return values[i] + (values[i + 1] - values[i]) * (t - i)
}

const flip = [0, .17, .43, .69, .93, 1.04, .95, .79, .7, .89, 1.02, .98, .91, .98, 1.025, .99, .96, 1]
const punch = [0, 1.04, 1.325, 1, .79, 1, 1.13, 1, .916, 1, 1.065, 1, .958, 1, 1.027, 1, .989, 1]
const beat = (f: number) => Math.floor((f - .5) / 7.5) % 2 ? -1 : 1

// The middle lane overlaps itself. While the real slot travels, the two
// neighbouring passes use the same path and resolved text in late-art.
export const bakeryCycle = 25.4
export const bakeryTime = (f: number) => f < 57 ? f : 57 - bakeryCycle + (f - 57) % bakeryCycle
export function bakeryPose(f: number) {
  const t = (f - 20) / 2
  const scale = samples(t, [.36, .408, .48, .55, .61, .664, .714, .762, .808, .85, .887, .926, .961, 1, 1.032, 1.061, 1.091, 1.115, 1.137, 1.157, 1.174, 1.195, 1.21])
  const x = samples(t, [474, 462, 489, 468, 485, 485, 478, 464, 476, 485, 486, 469, 474, 503, 465, 447, 494, 477, 500, 483, 495, 498, 503])
  const y = samples(t, [678, 622, 584, 535, 509, 466, 440, 424, 394, 365, 337, 309, 285, 247, 234, 213, 181, 171, 146, 123, 101, 70, 44])
  const angle = samples(t, [0, 9, 2, 14, 15, 5, 8, 10, 4, 1, 12, 8, 1, 18, 5, 0, 10, 3, 3, 6, 3, 0, 4])
  return { x, y, angle, scale, alpha: unit((f - 19) / 5) * unit((65 - f) / 8) }
}

export function lateSlot(n: number, f: number, _index: number, m: Pose): void {
  switch (n) {
    case 71: {
      const p = bakeryPose(bakeryTime(f))
      m.x = p.x - 480; m.y = p.y - 270; m.sx = m.sy = p.scale
      m.angle = p.angle; m.alpha = p.alpha
      break
    }
    case 79: {
      // Short irregular camera shake after the last glyph arrives.
      const t = Math.floor(f) % 17
      m.x = samples(t, [0, -2, 0, 3, -1, 0, -3, 1, 0, -2, 1, 0, 3, -1, 0, -2, 1])
      m.y = samples(t, [-1, 0, 1, -2, 1, 0, -2, 1, 2, 0, 1, -1, 1, 0, -1, 1, 0])
      m.angle = m.x * .13
      break
    }
    case 80:
      m.sx = m.sy = 1
      break
    case 84:
      m.alpha = unit((f - 1) / 1.8)
      m.flash = samples(f / 2, [0, .14, .58, .86, .55, .39, .22, .1, 0])
      break
    case 93:
      m.y = samples(f, [-80, -68, -45, 0, 28, 35, 26, 13, 3, 0])
      m.sy = samples(f, [1, 1, 1.04, 1.02, .96, .88, .88, .94, 1, 1.045, 1.07, 1.04, 1.02, 1])
      m.alpha = unit(f / 5)
      m.flash = samples(f, [0, 0, 0, 0, .05, .2, .48, .84, 1, 1, .98, .78, .53, .19, 0])
      m.blur = samples(f, [7, 7, 7, 6, 5, 4, 4, 4, 4, 4, 3, 2, 1, 0])
      break
  }
}

export function lateGlyph(n: number, f: number, index: number, count: number, g: Pose): void {
  const u = count > 1 ? index / (count - 1) : 0
  const sign = index % 2 ? -1 : 1
  switch (n) {
    case 69: case 88: {
      const t = f - (n === 69 ? 2.75 : 3.2) * u
      g.alpha = unit(t * 4)
      g.sx = g.sy = samples(t, punch)
      g.y = 0
      g.angle = sign * beat(f) * (n === 69 ? .95 : 1.65)
      break
    }
    case 72:
      g.angle = sign * (Math.floor(f / 7.5) % 2 ? -1.65 : 1.65)
      g.y = 0
      break
    case 75: {
      const t = f - u * 10
      g.alpha = unit(t / 3.2)
      g.blur = .065 * unit((5 - t) / 5)
      g.flash = samples(t, [0, .2, .72, 1, .95, .63, .22, 0])
      g.sy = 1; g.y = (.5 - u) * .025
      break
    }
    case 79: case 89: {
      const blue = n === 89
      const t = f - (1 - u) * (blue ? 4.9 : 4.65)
      g.x = samples(t, blue ? [-5.1, -4.87, -4.49, -3.71, -3.16, -2.01, -.57, -.14, 0] : [-5.12, -4.97, -4.62, -4.21, -3.54, -2.27, -1.19, -.31, -.065, 0])
      g.alpha = unit((t - 1.4) / (blue ? 3.7 : 1.8))
      g.blur = .037 * unit((6.7 - t) / 3)
      if (blue) g.angle = sign * 1.25
      break
    }
    case 80:
      g.sx = samples(f, flip)
      g.alpha = unit(f)
      break
    case 83: {
      const t = f - 6 * u
      g.sx = samples(t, [0, .18, .53, .88, 1.03, .975, 1])
      g.alpha = unit(t)
      break
    }
    case 87: {
      const t = f - 15 * u
      const step = beat(f - 1.6)
      g.alpha = unit(t * 2.7)
      g.sx = g.sy = samples(t, [0, .99, 1.018, 1])
      g.y = sign * .013 * step
      g.angle = sign * (step * 3.2 + samples(t, [-39, -18, 6, 0]))
      break
    }
    case 90: {
      // The second letter arrives first. The pastry on each character has its
      // own arc, with a common two-drawing idle once it lands.
      const i = index % 4
      const t = f - [14, 8, 12, 11][i]
      g.alpha = unit(t + [10, 7, 4, 5][i])
      g.x = samples(t + 9, [-.01, .09, -.07, -.07, .04, .05, .02, -.01, -.02, 0]) * sign
      g.y = samples(t + 9, [1.56, 1.1, .76, .54, .35, .24, .16, .075, .025, 0])
      if (i !== 0) {
        g.y = samples(t + 6, [1.76, 1.09, .62, .39, .17, .03, 0])
        g.x = samples(t + 6, [-.04, -.08, -.086, -.04, -.02, 0, 0]) * sign
      }
      g.angle = sign * (beat(f) * 2.5 + samples(t + 7, [161, 142, 112, 71, 42, 19, 6, 0]))
      break
    }
    case 93:
      g.sx = samples(f, [0, .018, .07, .205, .53, .99, 1])
      g.alpha = unit(f)
      break
  }
}
