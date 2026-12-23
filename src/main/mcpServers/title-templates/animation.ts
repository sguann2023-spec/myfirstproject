import { earlyGlyph, earlySlot } from './early-motion'
import { middleGlyph, middleSlot } from './middle-motion'
import { lateGlyph, lateSlot } from './late-motion'
import { officialGlyph, officialSlot } from './official-motion'
import type { TitleDesign, TitleSlot } from './types'

import { clamp, track } from './timing'
export { clamp, track } from './timing'

const out = (p: number) => 1 - (1 - p) ** 3
const cycle = (frame: number, period: number) => Math.sin(frame * Math.PI * 2 / period)
const triangle = (frame: number, period: number) => Math.asin(cycle(frame, period)) * 2 / Math.PI

// From the streak in the time vs. column luminance profile. Phase is the first
// crossing of the design center; travel is frames per full 960 px, not per word.
// Thus neighboring editable runs (19, 204, 218, 222) share one light source.
type Pass = [center: number, travel: number, period: number, intensity: number, radius?: number]
const passes: Partial<Record<number, Pass>> = {
  1: [27, 14, 24, .45], 5: [34, 25, 36, .6], 6: [26, 20, 25, .36], 7: [22, 10, 15, .5],
  9: [36, 24, 35, .59], 11: [32, 18, 36, .58], 14: [31, 16, 25, .53], 15: [22, 10, 15, .56],
  19: [30, 14, 24, .78, 112], 20: [22, 11, 15, .53], 25: [30, 14, 24, .62], 26: [37, 21, 37, .58],
  28: [30, 14, 25, .6], 30: [27, 14, 24, .64], 31: [26, 23, 25, .35], 38: [22, 10, 15, .57],
  40: [30, 14, 24, .56], 44: [31, 15, 25, .53], 45: [28, 18, 24, .54], 49: [50, 33, 60, .65, 120],
  52: [30, 13, 24, .52], 53: [28, 16, 25, .45], 54: [33, 24, 36, .6], 55: [37, 23, 36, .55],
  56: [30, 12, 24, .57], 59: [36, 18, 36, .61], 64: [30, 13, 25, .51], 70: [23, 10, 15, .47],
  74: [21, 11, 15, .62], 75: [37, 25, 36, .68], 81: [27, 12, 24, .62], 82: [29, 16, 24, .38],
  83: [30, 14, 24, .59], 84: [29, 18, 24, .39], 88: [30, 14, 24, .68], 89: [27, 14, 24, .64],
  93: [22, 11, 15, .53], 204: [37, 22, 45, .58], 205: [19, 19, 38, .59], 207: [13, 24, 26, .44],
  217: [35, 18, 21, .58], 218: [26, 19, 24, .55], 219: [31, 25, 32, .47], 220: [27, 13, 18, .57],
  221: [36, 18, 30, .37, 136], 222: [28, 16, 24, .41], 320: [24, 17, 30, .6]
}

export function lightPass(n: number, f: number, slot: TitleSlot) {
  const pass = passes[n]
  if (!pass) return
  const [center, travel, period, intensity, radius = 95] = pass
  const elapsed = f - center
  if (elapsed < -travel / 2) return
  const phase = elapsed - Math.round(elapsed / period) * period
  const x = (.5 + phase / travel - (slot.x ?? .5)) * 960
  if (Math.abs(x) > (slot.width ?? .91) * 480 + radius + 80) return
  return { x, radius, intensity }
}

export function pastryFlip(f: number) {
  return track(f, 0, 0, 1, .2, 2, .5, 3, .79, 4, 1, 5, 1, 7, .7, 9, 1, 11, .92, 12, 1, 14, .95, 15, 1)
}

function pose() {
  return { x: 0, y: 0, sx: 1, sy: 1, angle: 0, alpha: 1, blur: 0, flash: 0, reveal: 1 }
}

/** Transform of the entire tile. Glyph entrances below deliberately do not move its backing. */
export function slotPose(preset: TitleDesign, slot: TitleSlot, index: number, f: number) {
  const n = preset.number
  const t = f - (slot.delay ?? 0) * 30
  const p = clamp(t / (30 * (slot.duration ?? preset.duration ?? .44)))
  const k = out(p)
  const motion = slot.motion ?? preset.motion
  const m = pose()
  if (t < 0 && !slot.entry) m.alpha = 0
  if (!slot.entry) {
    switch (motion) {
      case 'pop': m.sx = m.sy = track(p, 0, 0, .29, .88, .56, 1.09, 1, 1); break
      case 'stamp': m.sx = m.sy = 1 + .47 * (1 - k); m.angle = (1 - k) * (index % 2 ? 9 : -9); m.alpha *= clamp(p * 6); break
      case 'slide': m.x = (1 - k) * (index % 2 ? 210 : -210); m.alpha *= clamp(p * 3); break
      case 'draw': m.reveal = k; break
    }
  }
  switch (n) {
    case 3: case 9: case 49: case 55:
      m.sx = m.sy = 1; m.angle = 0; m.reveal = 1
      m.alpha = clamp(f / 3)
      m.flash = track(f, 2, .3, 5, .82, 8, .65, 11, .04, 13, 0)
      m.blur = m.flash * 1.2
      break
    case 5:
      m.sx = m.sy = track(f, 0, 0, 2, .91, 8, 1.06, 12, 1.05, 17, 1)
      m.y = track(f, 2, 8, 8, -18, 12, -15, 17, 0)
      break
    case 6: case 31:
      m.sx = m.sy = track(f, 0, 0, 3, .63, 6, 1.04, 8, 1); break
    case 11: case 54:
      m.sx = m.sy = track(f, 0, 1.43, 3, 1.26, 8, 1.06, 12, 1)
      m.alpha = track(f, 0, 0, 3, .44, 7, 1); m.flash = track(f, 2, .62, 6, .2, 12, 0)
      m.blur = track(f, 2, 7, 9, 0); break
    case 12: case 25: case 26: case 28: case 32: case 82:
      m.sx = m.sy = track(f, 0, .15, 3, .85, 6, 1.14, 11, 1.01, 14, 1)
      m.flash = track(f, 2, 0, 6, .66, 9, .32, 14, 0)
      break
    case 13: case 50: case 51: case 91: case 97: case 302: case 307:
      m.sx = track(t, 0, 0, 3, .55, 5, 1, 8, .99, 10, 1); m.sy = 1; m.angle = 0
      if (n === 50) m.sx = track(t, 0, 0, 2, .44, 5, 1, 7, .8, 9, 1, 12, .95, 15, 1)
      if (n === 91) m.sx = pastryFlip(t)
      if (n === 302 || n === 307) m.sx = 1
      break
    case 16: m.alpha = clamp(f / 7); m.blur = (1 - clamp(f / 7)) * 10; break
    case 17: m.y = 16 * cycle(f + 3, 15); m.angle = 4 * cycle(f - 6, 15); break
    case 19: case 36: case 42: case 60: case 63: case 73:
      m.sx = m.sy = track(f, 0, 0, 2, .85, 6, 1.04, 10, 1.07, 15, .99, 19, 1)
      m.y = track(f, 0, 95, 3, 46, 6, -14, 9, -21, 14, 6, 18, 0); break
    case 20: case 93:
      m.flash = track(f, 3, 0, 7, .33, 9, .46, 14, 0); m.blur = track(f, 3, 6, 11, 0); break
    case 21: m.sx = m.sy = track(f, 0, .15, 3, .75, 6, 1.1, 10, 1); break
    case 22:
      m.angle = 0; m.alpha = clamp((f - 10) / 2); m.sx = m.sy = track(f, 10, 0, 16, 1.09, 21, .96, 25, 1); break
    case 23:
      m.sx = m.sy = track(t, 0, 0, 3, .76, 6, 1.25, 9, 1.1, 12, .91, 16, 1.04, 20, 1); break
    case 24:
      m.x = track(f, 0, -620, 3, -437, 6, -275, 10, -176, 15, -92, 21, -34, 25, 0)
      if (!index) m.sx = m.sy = track(f, 10, 0, 14, 1.11, 18, 1)
      break
    case 41: case 223:
      m.angle = track(t, 0, 100, 4, -27, 8, 0) * (index % 2 ? 1 : -1)
      m.y = track(t, 0, 215, 4, 58, 6, -12, 9, 0)
      m.sx = m.sy = track(t, 0, .32, 3, 1, 7, 1); m.alpha = clamp(t)
      if (n === 223 && !index) { m.angle = 0; m.y = 0; m.sx = m.sy = out(clamp(t / 7)) }
      break
    case 47: m.sx = m.sy = track(f, 1, 0, 3, .42, 7, 1.07, 12, 1); break
    case 48: m.alpha = .09 + .91 * Math.sin(Math.PI * (f % 15) / 15); break
    case 52: m.alpha = clamp((f - 4) / 10); m.flash = track(f, 5, 1, 14, 0); break
    case 57: m.x = track(f, 7, 555, 9, 445, 11, 128, 13, 0); m.alpha = clamp((f - 7) / 4); m.blur = 7 * (1 - m.alpha); break
    case 58: m.reveal = index ? clamp(t / 15) : clamp((f - 2) / 5); break
    case 65: m.sx = m.sy = track(t, 0, 0, 1, .93, 2, 1.09, 4, 1); break
    case 67: m.angle = 0; m.sx = 1; m.sy = clamp(f / 3); m.y = track(f, 0, -150, 3, -50, 6, 29, 9, -8, 12, 4, 16, 0); break
    case 68: m.x = track(f, 0, -880, 3, -518, 7, -350, 12, -219, 22, -103, 45, 0, 69, 92, 80, 166, 86, 352, 90, 880); break
    case 71:
      m.x = track(f, 5, -115, 28, 100, 45, 0, 63, 30, 90, -46)
      m.y = track(f, 5, 422, 22, 297, 36, 122, 45, 0, 62, -120, 85, -286, 90, -382)
      m.alpha = track(f, 3, 0, 17, 1, 72, 1, 90, .1); m.sx = m.sy = track(f, 5, .32, 23, .56, 45, 1, 65, 1.11, 90, 1.25)
      m.angle = 10 * cycle(f, 24); break
    case 74: m.x = track(f, 0, -870, 3, -180, 6, 12, 9, 28, 12, 8, 15, 0); m.alpha = clamp(f); break
    case 76: m.sx = m.sy = track(f, 1, 0, 3, .82, 6, 1.16, 10, .97, 14, 1); break
    case 77: if (!index) { m.sx = m.sy = clamp(f / 3); m.y = track(f, 0, 96, 3, 0) } break
    case 84: m.alpha = clamp(f / 3); m.flash = track(f, 2, 0, 6, .85, 12, 0); break
    case 86: m.angle = 2.8 * cycle(f - 4, 27); break
    case 95: case 96:
      m.sx = m.sy = track(f, 6, 0, 8, 1, 9, 1.36, 12, .89, 17, 1.05, 22, 1)
      if (n === 95) m.angle = 4 * cycle(f, 20)
      break
    case 203: if (index === 2) { m.sx = 1; m.sy = out(clamp(t / 6)); m.y = 58 * (1 - m.sy) } break
    case 204:
      m.x = track(f, 0, 920, 3, 708, 6, 418, 9, 176, 12, 22, 15, -8, 18, 0)
      m.alpha = 1; if (index === 2) { m.x *= .31; m.alpha = clamp(f / 9) } break
    case 210: m.angle = -11 * cycle(f, 12); break
    case 214: m.alpha = clamp(f / 22); m.sx = m.sy = track(f, 0, 1.16, 13, 1.24, 23, 1); break
    case 215: m.x = track(f, 10, 900, 12, 379, 15, 0); m.alpha = clamp(f - 10); m.blur = (1 - clamp((f - 11) / 4)) * 7; break
    case 216: m.alpha = clamp(f / 23); m.blur = 5 * (1 - m.alpha); break
    case 219: m.sx = m.sy = track(f, 0, 0, 3, .55, 6, .88, 10, 1.03, 13, 1); break
    case 225: m.y = track(f, 6, 398, 9, 187, 12, 44, 15, -11, 19, 0); m.alpha = clamp(f - 6); m.sx = m.sy = 1; m.angle = track(f, 6, -18, 14, -4, 19, 0); break
    case 226: m.y = track(f, 0, 332, 3, 160, 7, -66, 11, -105, 15, -39, 20, 0); m.angle = track(f, 2, 38, 7, 24, 12, -12, 16, -8, 22, 0); m.blur = 12 * (1 - clamp((f - 5) / 10)); break
    case 228: m.sx = m.sy = track(f, 0, 0, 3, 1.03, 6, .97, 9, 1); m.alpha = clamp(f); m.angle = 0; break
    case 229: m.x = track(t, 0, -111, 3, -34, 7, 12, 10, 0); m.angle = track(t, 0, -50, 3, 19, 8, 0) + 4 * Math.sign(cycle(f - .5, 15)) * (index % 2 ? 1 : -1); break
    case 303: m.angle = 1.4 * cycle(f, 10); break
    case 308: m.sx = m.sy = out(clamp(f / 7)); m.alpha = track(f % 18, 0, .6, 4, .96, 6, 1, 9, .97, 12, .6, 15, .12, 18, .6); break
    case 314: m.alpha = clamp(f / 9); m.sx = 1; m.sy = out(clamp(f / 6)); break
    case 316: m.sx = m.sy = out(clamp(f / 9)); break
    case 318: m.angle = 16 * triangle(f - 18, 21) * clamp((f - 16) / 5); break
    case 319: m.sx = m.sy = track(f, 0, 0, 2, 1.7, 3, 1.45, 6, .99, 8, 1); break
    case 320: m.sx = m.sy = track(f, 0, 0, 3, .83, 6, 1.02, 9, 1); m.alpha = clamp(f / 6); break
  }
  // The impact titles keep vibrating after the first hit. The irregular hold
  // is deterministic even when frames are rendered on separate workers.
  if ([29, 32, 33, 36, 61, 63, 79, 313].includes(n)) {
    const shake = n === 33 ? 3 : n === 313 ? 8 : 5
    m.x += shake * cycle(f, 3.3)
    m.y += shake * cycle(f + .8, 4.7)
    m.angle += (n === 32 || n === 63 ? 1.4 : .65) * cycle(f, 4.1)
  }
  if (n <= 34) earlySlot(n, f, index, m)
  else if (n <= 68) middleSlot(n, f, index, m)
  else if (n <= 102) lateSlot(n, f, index, m)
  else officialSlot(n, f, index, m)
  return m
}

// Glyph displacements are ems; the slot transform above uses design pixels.
export function glyphPose(n: number, slot: TitleSlot, f: number, index: number, count: number, duration: number) {
  const g = pose()
  const u = count < 2 ? 0 : index / (count - 1)
  const local = f - 30 * (slot.delay ?? 0)
  const entry = slot.entry
  const length = (slot.duration ?? duration) * 30
  const spread = entry === 'type' ? .94 : entry === 'float' ? .6 : entry === 'tumble' ? .55 : .69
  const p = clamp((local / length - spread * (entry === 'streak' ? 1 - u : u)) / (1 - spread))
  const k = out(p)
  if (entry) {
    g.alpha = clamp(p * 4)
    switch (entry) {
      case 'flip': g.sx = k; break
      case 'punch': g.sx = g.sy = track(p, 0, 0, .43, 1.43, .72, 1.08, 1, 1); break
      case 'spring': g.sx = g.sy = track(p, 0, 0, .6, 1.16, 1, 1); g.y = .22 * (1 - k); break
      case 'drop': g.y = track(p, 0, -.94, .34, -.68, .74, .11, 1, 0); break
      case 'tumble': g.y = track(p, 0, 1.67, .65, -.08, 1, 0); g.angle = (index % 2 ? -1 : 1) * 147 * (1 - k); break
      case 'streak': g.x = -5.2 * (1 - k); g.blur = (1 - k) * .13; break
      case 'focus': g.blur = (1 - k) * .13; g.alpha = p; g.flash = 1 - p; break
      case 'cascade': g.y = (1 - p) * .92; g.sx = g.sy = k; break
      case 'float': g.y = -.46 * Math.sin(Math.PI * p); g.alpha = clamp(p * 2); break
      case 'roll': g.alpha = clamp(p * 1.9); break
    }
  }
  if (slot.tilt) g.angle += slot.tilt[index % slot.tilt.length]
  const sign = index % 2 ? -1 : 1
  const step = Math.floor((f - .5) / 7.5) % 2 ? -1 : 1
  switch (n) {
    case 1: case 64: {
      // The two incidental slivers are compressed characters, not a typewriter.
      const unfold = track(f - 4 * u, 0, 0, 2, .23, 4, 1)
      g.alpha = clamp(unfold * 4); g.sx = unfold; g.x = (1 - unfold) * .9 * (1 - 2 * u); break
    }
    case 2: {
      const phase = f % 45
      const hit = clamp(1 - Math.abs(phase - u * 44) / 10)
      g.y -= .088 * hit; g.angle -= 4 * hit * sign; g.sy += hit * .16; break
    }
    case 7: g.x = -1.45 * (1 - k); g.blur = (1 - k) * .19; g.alpha = clamp(p * 3); break
    case 8: case 10: case 12: case 18: case 34: case 35: case 42: case 60: case 62: case 67: case 69: case 72: case 73: case 85: case 90: case 227: case 231:
      g.angle += sign * step * (n === 12 ? 1.5 : 3.7); g.y += sign * step * .018; break
    case 15: g.angle += -21 * (1 - k) + 2.2 * cycle(f - 3 * index, 15); g.y = -.09 * (1 - k); break
    case 16: g.y += .1 * cycle(f + index * 2.4, 15); g.angle += 6 * sign * Math.sign(cycle(f - .5, 5)); break
    case 27: {
      const age = local - 12.5 * u
      g.alpha = clamp((age - .8) / 3)
      g.flash = track(age, 0, 0, 3, 1.4, 6, .65, 10, 0)
      g.blur = track(age, 1, .12, 5, .052, 9, 0)
      g.y = sign * -.078
      break
    }
    case 37: g.alpha = clamp(f); g.sx = track(f, 0, 0, 2, .21, 4, .58, 6, .92, 8, 1, 11, .97, 14, .76, 18, 1); break
    case 75: g.sy *= 1 + sign * .045; g.y = sign * .065; break
    case 29: case 61: case 88: g.angle += sign * 2.7; break
    case 33: case 66: case 86: {
      const hit = clamp((f - .3 - u * 4) / 5)
      g.alpha = clamp(hit * 4); g.sx = g.sy = track(hit, 0, .42, .46, 1.35, 1, 1); break
    }
    case 39: g.y = .03 * cycle(f - 2 * index, 10); break
    case 46: g.y = (1 - p) * 1.1 + .12 * Math.sin((f - 2 * index) * .56) * clamp((32 - f) / 14); break
    case 51: g.angle += 4 * step; break
    case 53: case 79: case 81: case 222: g.x = -6.5 * (1 - k); break
    case 59: case 70: case 83: case 211: case 302: case 307: {
      const phase = n === 211 || n > 300 ? f : local - u * 6
      g.alpha = clamp(phase); g.sx = track(phase, 0, 0, 2, .36, 5, 1, 6, 1, 9, .55, 12, 1)
      if (n === 59 || n === 70 || n === 83) g.sx = clamp(phase / 2.5)
      if (n === 302 || n === 307) g.y = .07 * cycle(f - 3 * index, 21) * clamp((f - 17) / 5)
      break
    }
    case 65: case 102: g.angle += Math.sign(cycle(f - index * 2, 15)) * 2.1; break
    case 78: if (entry === 'roll') g.alpha = clamp((local - 12 * u) / 2); break
    case 87: g.y += .02 * step * sign; g.angle += 3 * sign * step; break
    case 206: {
      const bounce = clamp(1 - Math.abs(((f + 6) % 33) - 9 - 19 * u) / 4)
      g.y = -.17 * bounce; g.sy = k * (1 + .21 * bounce); break
    }
    case 209: g.angle += step * sign * 4.2; break
    case 212: if (/\d/u.test(slot.text[index] ?? '')) g.sy *= 1.17; break
    case 225: if (index === count - 2) { g.sy = 1.28; g.sx = 1.09 }; break
    case 301: if (entry === 'float') { g.y = -.53 * Math.sin(Math.PI * clamp((local - 18 * u) / 18)); g.alpha = clamp((local - 18 * u) / 5) } break
    case 303: g.y = .025 * cycle(f + index * 3, 10); break
    case 316: g.sy = 1.06 - u * .49; g.angle = 5 * sign * cycle(f + index, 13); break
  }
  if (n <= 34) earlyGlyph(n, f, index, count, g)
  else if (n <= 68) middleGlyph(n, f, index, count, g)
  else if (n <= 102) lateGlyph(n, f, index, count, g)
  else officialGlyph(n, f, index, count, g)
  return g
}
