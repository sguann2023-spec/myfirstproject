// The native reel is sampled at 30 fps. Slot offsets are design pixels; glyph
// offsets are ems, so the same tracks work after the editor refits a new run.
type Pose = {
  x: number; y: number; sx: number; sy: number; angle: number
  alpha: number; blur: number; flash: number; reveal: number
}

const unit = (x: number) => Math.max(0, Math.min(1, x))
const wave = (f: number, period: number) => Math.sin(f * Math.PI * 2 / period)
const cel = (f: number) => Math.floor((f + .001) / 7.5) % 2 ? -1 : 1

// Keep this leaf independent of animation.ts, which calls both overrides.
function key(f: number, ...points: number[]) {
  for (let i = 2; i < points.length; i += 2) {
    if (f <= points[i]) {
      const p = unit((f - points[i - 2]) / (points[i] - points[i - 2]))
      return points[i - 1] * (1 - p) + points[i + 1] * p
    }
  }
  return points[points.length - 1]
}

function scale(p: Pose, value: number) { p.sx = p.sy = value }

export function officialSlot(n: number, f: number, index: number, m: Pose): void {
  switch (n) {
    case 203:
      if (index === 0) {
        scale(m, key(f, 0, 0, 3, .63, 6, 1, 8, 1.066, 11, 1))
      } else {
        const t = f - (index === 2 ? 2.6 : 0)
        m.sx = 1
        m.sy = key(t, 0, 0, 2, .49, 4, .91, 6, 1.07, 9, 1)
        m.y = 64 * (1 - m.sy)
        m.reveal = index === 2 ? unit(t / 5.2) : 1
      }
      break
    case 210:
      m.angle = key(f, 0, 0, 15, 0, 20, 10.7, 23, 0, 26, -10.9, 29, 0)
      if (f >= 29) m.angle = 10.7 * wave(f - 29, 12)
      break
    case 214:
      m.alpha = unit(f / 19)
      m.reveal = 1
      scale(m, 1)
      break
    case 216:
      m.alpha = unit(f / 12)
      m.reveal = 1
      m.blur = key(f, 0, 5, 6, 3.6, 16, 0)
      break
    case 219:
      if (index === 0) {
        scale(m, 1)
        m.alpha = unit(f / 6)
      } else {
        scale(m, key(f, 0, 0, 2, .36, 4, .69, 6, .95, 8, 1.075, 9, 1.08, 12, 1))
      }
      break
    case 220:
      m.alpha = index ? 1 : unit(f / 3)
      break
    case 221:
      m.sy = key(f, 0, .05, 4, .4, 9, .93, 11, 1.02, 14, 1)
      m.alpha = unit(f / 2)
      break
    case 222:
      m.x = 0
      m.alpha = unit((f - 1) / 6)
      m.blur = key(f, 0, 5, 4, 2.3, 9, 0)
      break
    case 223: {
      const t = f - Math.max(0, index - 1) * 1.58
      m.alpha = unit(t / 1.3)
      if (!index) {
        m.sx = key(f, 0, 0, 1, .34, 4, .95, 7, 1.1, 11, 1)
        m.sy = key(f, 0, 0, 3, .47, 7, 1.1, 11, 1)
        m.angle = m.y = 0
      } else {
        m.x = key(t, 0, 55, 3, 15, 6, -3, 10, 0)
        m.y = key(t, 0, 173, 1, 139, 2, 95, 3, 28, 5, -16, 8, 2, 11, 0)
        m.angle = key(t, 0, -4, 2, -24, 3, -57, 4, -69, 5, -82, 6, -88, 8, -90) + 90 * unit((t - 2.7) / 1.3)
        m.sx = key(t, 0, 1.34, 2, 1.19, 4, 1.03, 8, 1)
        m.sy = key(t, 0, .36, 2, .55, 4, 1.04, 6, 1.08, 10, 1)
      }
      break
    }
    case 225:
      m.alpha = key(f, 0, 0, 3, 0, 4, .67, 5, 1, 5.8, 0, 6.2, 0, 7, .88, 8, 1)
      m.y = key(f, 3, -635, 4, -497, 5, 85, 6, 455, 7, 271, 8, -37, 9, -99, 10, -37, 11, 71, 12, 63, 13, -27, 15, 0)
      m.x = key(f, 4, 108, 5, 0, 8, 6, 11, 0)
      m.angle = key(f, 4, 30, 5, -7, 7, -12, 9, 8, 11, -8, 13, -2, 15, 0)
      scale(m, 1)
      m.blur = key(f, 3, 22, 5, 9, 8, 5, 10, 0)
      break
    case 226:
      m.alpha = unit(f / 2.5)
      m.y = key(f, 0, 192, 4, -41, 7, -111, 10, -84, 14, -29, 18, -3, 21, 0)
      m.angle = key(f, 0, 32, 4, 38, 7, 14, 9, -2, 12, -12, 16, -6, 21, 0)
      m.blur = key(f, 1, 14, 6, 10, 10, 6, 15, 0)
      scale(m, key(f, 0, .69, 5, 1.02, 8, 1.12, 12, 1.055, 18, 1))
      break
    case 227:
      scale(m, key(f, 0, 0, 2, .38, 5, .81, 8, 1.025, 10, 1.02, 13, 1))
      break
    case 229: {
      const t = f - index * 1.5
      m.x = key(t, 0, -224, 1, -179, 3, -90, 5, -15, 6, 8, 9, 0)
      m.y = key(t, 0, 213, 2, 125, 4, 13, 6, -17, 9, 0)
      m.angle = key(t, 0, -34, 2, 19, 4, 16, 6, -4, 9, 0) + (index % 2 ? -5 : 4) * cel(f)
      m.alpha = unit(t)
      scale(m, key(t, 0, .15, 2, .72, 4, 1.05, 7, 1))
      break
    }
    case 303:
      m.angle = 0
      break
    case 305:
      scale(m, 1)
      break
    case 308: {
      const t = f % 18
      scale(m, key(f, 0, 0, 1, .21, 2, .49, 4, .78, 6, .94, 8, 1))
      m.alpha = f < 13 ? 1 : key(t, 0, .45, 1, .82, 3, 1, 10, 1, 12, .9, 14, .65, 16, .31, 17, .21, 18, .45)
      break
    }
    case 313:
      m.x = 4.7 * wave(f, 3.3)
      m.y = 5.2 * wave(f + .8, 4.7)
      m.angle = .32 * wave(f, 4.1)
      break
    case 316: {
      const t = Math.min(f, 5 + Math.abs(f % 90 - 89))
      m.alpha = unit((t - 1) / 7)
      m.x = key(t, 0, 154, 5, 58, 8, 6, 10, 0)
      m.sx = key(t, 0, 1.68, 6, 1.17, 9, 1)
      m.sy = key(t, 0, .09, 4, .55, 9, 1)
      m.blur = key(t, 0, 21, 6, 12, 8, 3.5, 10, 0)
      break
    }
    case 319:
      scale(m, key(f, 0, 0, 1, .49, 2, 1.06, 3, 1.36, 4, 1.33, 5, 1.14, 7, .89, 9, .97, 11, 1.04, 14, .994, 17, 1))
      break
  }
}

export function officialGlyph(n: number, f: number, index: number, count: number, g: Pose): void {
  const u = index / Math.max(1, count - 1)
  const sign = index % 2 ? -1 : 1
  switch (n) {
    case 203:
      g.sy = key(f - 2 * u, 0, .32, 2, .75, 4, 1, 6, 1.035, 9, 1)
      g.y = .43 * (1 - g.sy)
      break
    case 209:
      scale(g, key(f, 0, 0, 1, .51, 3, .74, 6, .92, 10, 1))
      g.y = .71 * (1 - g.sy) + cel(f) * sign * .013
      g.angle = sign * cel(f) * 3.4
      break
    case 210: {
      const t = f - 2.3 * u
      scale(g, key(t, 0, 0, 1, .16, 2, .69, 3, .97, 4, 1.14, 6, 1.08, 8, 1))
      g.y = .35 * (1 - g.sy)
      break
    }
    case 214: {
      const t = f - 16 * u
      g.alpha = unit((t + 1) / 4)
      scale(g, key(t, -1, 1.5, 2, 1.41, 6, 1.16, 10, 1))
      g.y = -.36 * (g.sy - 1)
      g.blur = .045 * (1 - unit(t / 7))
      break
    }
    case 216: {
      const t = f - 8 * u
      g.alpha = unit(t / 8)
      g.blur = .061 * (1 - unit(t / 10))
      break
    }
    case 220:
      g.sx = key(f - 6.5 * u, 0, 0, 1, .17, 2, .62, 3, .93, 4, 1)
      break
    case 221: {
      const t = f - 6.8 * u
      g.alpha = unit(t)
      g.sx = key(t, 0, 0, 1, .27, 2, .76, 3, 1)
      g.sy = 1 + (1 - g.sx) * .3
      break
    }
    case 222: {
      const t = f - 5.7 * (1 - u)
      g.alpha = unit(t / 2.2)
      g.x = key(t, 0, -2.17, 3, -1.73, 5, -.81, 7, -.14, 9, 0) * u
      g.blur = .045 * (1 - unit(t / 5))
      break
    }
    case 225:
      if (index === count - 2) { g.sx = 1.22; g.sy = 1.315; g.x = .065; g.y = -.052; g.angle = -1.8 }
      if (index === count - 1 && count > 1) { g.x = .32; g.sy = 1.13; g.angle = 11 }
      break
    case 226: {
      const t = f - 4.2 * u
      g.alpha = unit(t / 3)
      g.y = key(t, 0, 1.32, 3, .47, 6, -.23, 10, 0)
      g.x = key(t, 0, -.44, 5, -.15, 10, 0)
      g.angle = key(t, 0, -31, 3, -9, 7, 5, 12, 0)
      break
    }
    case 227:
      g.angle = sign * (5 + 1.45 * cel(f))
      g.y = -.02 * sign * cel(f)
      break
    case 231: {
      const t = f - 6.8 * u
      scale(g, key(t, 0, 0, 1, .31, 3, .94, 4.4, 1.1, 7, 1))
      g.angle = sign * cel(f) * 1.7
      g.y = .22 * (1 - g.sy) + sign * cel(f) * .011
      g.x = (1 - u) * (1 - unit(f / 6)) * 1.31
      if (Math.abs(u - .4) < .08) { g.sy *= 1.15; g.sx *= 1.08; g.y -= .049 }
      break
    }
    case 303:
      g.sy = u < .5 ? 1.1 : .93
      g.y = (u < .5 ? -.027 : .087) + .009 * sign * cel(f)
      g.angle = sign * (1.5 + .52 * cel(f))
      break
    case 305: {
      const t = f - 1.8 * u
      scale(g, key(t, 0, 0, 1, .16, 2, .52, 3, .91, 4, 1.095, 5, 1.074, 8, 1))
      g.y = .47 * (1 - g.sy)
      break
    }
    case 307:
      g.sx = key(f, 0, 0, 1, .072, 2, .22, 4, .69, 6, 1, 7, .94, 10, .67, 12, 1, 15, .9, 17, 1)
      g.y = f < 19 ? 0 : .054 * (1 - Math.cos((f - 19) * Math.PI / 12))
      break
    case 308:
      if (Math.abs(u - .66) < .09) g.x = .03 * Math.sign(wave(f, 5))
      break
    case 311: {
      const t = f - 3.9 * u
      g.alpha = unit(t / 1.5)
      g.y = key(t, 0, 1.19, 2, .74, 4, .18, 6, -.033, 8, 0)
      g.angle = key(t, 0, -178, 1, -154, 2, -109, 3, -59, 4, -23, 6, 7, 8, 0)
      g.sy = key(t, 0, .19, 2, .68, 4, 1, 8, 1)
      break
    }
    case 316:
      g.sx = 1.08 - .39 * u
      g.sy = 1.035 - .6 * u
      g.angle = (5.4 - 1.7 * u) * wave(f + index * 1.2, 13)
      break
    case 317: {
      const t = f - 5.1 * u
      g.alpha = unit(t / 1.65)
      g.y = key(t, 0, -.84, 2, -.57, 4, -.17, 5.5, .035, 7.5, 0)
      break
    }
  }
}
