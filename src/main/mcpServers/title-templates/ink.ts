import type { TitleSlot } from './types'

const limits = new Map<string, number>()
let measure: CanvasRenderingContext2D | null | undefined

// Measure whitespace bounded by ink in both directions. A low quantile skips
// isolated antialiased corners but catches repeated narrow gaps (真, 喜, etc.).
function inkLimit(font: string, glyph: string) {
  const key = `${font}:${glyph}`
  const cached = limits.get(key)
  if (cached !== undefined) return cached
  if (measure === undefined) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    measure = canvas.getContext('2d', { willReadFrequently: true })
  }
  if (!measure) return Infinity
  measure.clearRect(0, 0, 128, 128)
  measure.font = font
  measure.textAlign = 'center'
  measure.fillText(glyph, 64, 102)
  const { data } = measure.getImageData(0, 0, 128, 128)
  const gaps: number[] = []
  for (const stride of [1, 128]) {
    for (let line = 0; line < 128; line += 2) {
      const start = stride === 1 ? line * 128 : line
      let previous = -1
      for (let i = 0; i < 128; i++) {
        if (data[4 * (start + i * stride) + 3] < 128) continue
        if (previous >= 0 && i - previous > 2) gaps.push(i - previous - 1)
        previous = i
      }
    }
  }
  gaps.sort((a, b) => a - b)
  // Each stroke eats half its width from each side. Leave at least 2/100 em
  // of negative space and a little more for the wider interior strokes.
  const gap = gaps[Math.floor(gaps.length * .2)]
  const limit = gaps.length < 24 ? Infinity : Math.max(0, Math.min(gap - 2, gap * .65)) / 100
  if (limits.size >= 1024) limits.clear()
  limits.set(key, limit)
  return limit
}

/** Preserve the reviewed sample weight. For new copy, keep a uniform face
 * weight across the word without closing the densest replacement glyph. */
export function editedSlot(slot: TitleSlot, text: string, fontFamily: string): TitleSlot {
  if (text === slot.text) return slot
  const edited = { ...slot, text }
  if (!slot.ink || typeof document === 'undefined') return edited
  const family = slot.font ? `VectCutTemplate-${slot.font}, ${fontFamily}` : fontFamily
  const font = `${slot.weight ?? 850} 100px ${family}`
  let ink = slot.ink
  for (const glyph of new Set(text)) {
    if (/\p{Script=Han}/u.test(glyph)) ink = Math.min(ink, inkLimit(font, glyph))
  }
  edited.ink = ink
  return edited
}
