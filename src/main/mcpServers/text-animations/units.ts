/// <reference lib="es2022.intl" />
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })

export function splitGlyphs(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment)
}
