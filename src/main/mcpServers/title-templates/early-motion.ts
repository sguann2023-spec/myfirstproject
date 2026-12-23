type Pose = {
  x: number; y: number; sx: number; sy: number; alpha: number
  angle: number; blur: number; flash: number; reveal: number
}

// Consecutive samples on the source's 30 Hz clock. Interpolate between samples
// for other project frame rates; the cut-paper holds below are deliberately stepped.
const unit = (x: number) => Math.max(0, Math.min(1, x))
function samples(f: number, ...values: number[]) {
  const t = Math.max(0, Math.min(values.length - 1, f))
  const i = Math.floor(t)
  return values[i] + (t - i) * (values[Math.ceil(t)] - values[i])
}
const wave = (f: number, period: number) => Math.sin(2 * Math.PI * f / period)
const cel = (f: number) => Math.floor((f + .0001) / 7.5) % 2 ? -1 : 1

export function earlySlot(n: number, f: number, index: number, m: Pose): void {
  switch (n) {
    case 3:
      // The existing foil mask is the reveal. Do not bleach out the gold at rest.
      m.alpha = unit((f - 1.5) / 3.5)
      m.flash = samples(f - 3, .05, .16, .3, .42, .37, .22, .1, .035, 0)
      m.blur = m.flash * 1.6
      break
    case 7:
      m.blur = samples(f, 0, 10, 8, 7, 5, 3.5, 2, 1, .5, 0)
      break
    case 10:
      m.sx = m.sy = samples(f, 0, 1.015, 1.055, .986, .992, 1.023, 1.007, .998, 1.005, 1)
      break
    case 16:
      m.alpha = unit((f - 1.8) / 5)
      m.blur = samples(f - 2, 13, 10, 7, 4.8, 2.8, 1.5, .8, .35, 0)
      m.y = [0, 8, 17, 25, 17, 8][Math.floor((f + .0001) / 2.5) % 6]
      break
    case 17:
      m.y = 14.5 * wave(f + 3.7, 15)
      m.angle = -3.7 * wave(f - .65, 15)
      break
    case 20:
      m.alpha = unit(f / 2.8)
      m.y = samples(f, -75, -62, -36, 2, 27, 35, 25, 14, 4, -3, -5, -4, -2, 0)
      m.flash = samples(f - 4, 0, .18, .38, .68, .93, .96, .84, .62, .35, .13, 0)
      m.blur = samples(f - 1, 7, 5, 3.6, 2, 1.5, .9, .5, 0)
      break
    case 25: case 28:
      m.sx = m.sy = samples(f, .152, .352, .56, .756, .914, 1.021, 1.078, 1.082, 1.052, 1.022, 1.006, 1)
      m.flash = samples(f - 3, 0, .07, .23, .48, .65, .61, .35, .17, .07, 0)
      break
    case 34: {
      // The two editable runs have separate landing times and share the tilted baseline.
      const t = f - index * 4
      m.y = samples(t, -68, -43, -119, -109, -66, -29, -5, 5, 2, 0)
      m.alpha = unit(t)
      break
    }
  }
}

export function earlyGlyph(n: number, f: number, index: number, count: number, g: Pose): void {
  const u = count > 1 ? index / (count - 1) : 0
  const sign = index % 2 ? -1 : 1
  switch (n) {
    case 3:
      if (count === 4) {
        g.y = [-.098, .066, -.087, .078][index]
        g.sx = [1.04, 1.08, 1.05, .95][index]
        g.sy = [.9, 1.35, 1.04, 1.03][index]
      }
      break
    case 7: {
      const t = f - 9.8 * u
      const smear = 1 - unit(t / 5.2)
      g.alpha = unit(t / 2.3)
      g.x = -1.24 * smear * smear
      g.sx = 1 + .93 * smear
      g.blur = .126 * smear
      g.flash = .32 * smear
      if (count === 7) {
        g.x += [.012, .014, .088, .076, .006, -.012, -.007][index]
        g.y = [0, -.006, -.01, .056, .016, .166, .066][index]
        g.sy = [.96, .92, .84, 1.17, 1.05, 1.07, .91][index]
      }
      break
    }
    case 8:
      g.angle = sign * cel(f) * -3.1
      g.y = sign * cel(f) * .013
      if (count === 6) {
        g.angle += [-2, 1, 2, -3, 0, 1][index]
        g.x = [.026, -.002, .018, .038, .007, .004][index]
        g.y += [-.02, -.025, -.004, .088, .143, .015][index]
        g.sx = [1.12, 1, .93, .94, .95, .95][index]
        g.sy = [1, .95, 1.01, .95, 1.15, 1][index]
      }
      break
    case 10:
      g.angle = sign * cel(f) * 2.55
      g.y = sign * cel(f) * .014
      break
    case 15: {
      const t = f - 3.35 * u
      g.alpha = unit(t / 1.6)
      g.sx = g.sy = samples(t, .46, 1.02, 1.38, 1.35, 1.19, 1.08, .98, .96, .987, 1)
      g.angle = samples(t, 17, 7, -17, -19, -12, -5, 1, 6, 4, 1, 0) + 2.4 * wave(f - index * 3.7, 15)
      g.y = samples(t, .026, .008, -.2, -.24, -.13, -.04, .021, .018, 0)
      break
    }
    case 16:
      g.angle = sign * cel(f) * 2.5
      g.y = 0
      if (count === 4) {
        g.angle += [-1, -2, -2, -1][index]
        g.y = [0, -.016, .011, .014][index]
        g.sx = [1, 1, 1, .84][index]
        g.sy = [1, 1.04, .98, .8][index]
      }
      break
    case 20:
      // The four spindles turn in unison about their own centers, not in sequence.
      g.alpha = unit(f / 1.5)
      g.sx = samples(f, 0, .022, .079, .225, .489, .802, .99, 1.035, 1.014, 1)
      g.sy = samples(f, 1.31, 1.26, 1.17, 1.09, .99, .94, .965, .989, 1)
      break
    case 28:
      if (count === 4) {
        g.sy = [1, .98, 1, 1.04][index]
        g.y = [-.006, .016, -.014, .005][index]
      }
      break
    case 34:
      // Retain the slot-local drop progress (including its delay) from glyphPose.
      g.y = .34 * g.y + sign * cel(f) * .007
      g.angle = -sign * cel(f) * 3.25
      break
  }
}
