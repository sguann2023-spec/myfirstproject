/** SVG colors and stop positions in one glyph cell, or across a whole line. */
export type FlowerInk = string | {
  stops: readonly (readonly [position: number, color: string])[]
  direction?: 'across' | 'line' | 'diagonal'
}

export type FlowerStyle = {
  number: number
  name: string
  english: string
  tags: string[]
  fill: FlowerInk
  weight?: number
  font?: 'sans' | 'serif' | 'heavy' | 'display' | 'rounded'
  strokes?: readonly (readonly [color: FlowerInk, widthEm: number])[]
  shadows?: readonly (readonly [color: string, xEm: number, yEm: number, blurEm: number])[]
  /** Repeated crisp outlines for offset/letterpress looks. */
  contours?: readonly (readonly [color: FlowerInk, widthEm: number, xEm: number, yEm: number])[]
  glow?: readonly (readonly [color: string, blurEm: number])[]
  join?: 'round' | 'bevel' | 'miter'
  palette?: readonly FlowerInk[]
  background?: 'coin' | 'block' | 'label' | 'stripe' | 'cloud' | 'rosette' | 'lantern' | 'diamond' | 'square' | 'notepad'
  ornament?: 'snow' | 'sparkle' | 'flame' | 'confetti' | 'maple' | 'icicle'
  motion?: 'sweep' | 'flicker' | 'glow' | 'shimmer' | 'chroma' | 'sparkle' | 'rotate' | 'sway'
  period?: number
  scale?: number
  italic?: boolean
  tracking?: number
}

export type FlowerTextProps = { text: string; x: number; y: number; size: number }
export type FlowerPreset = FlowerStyle & { id: string; reference_start_ms: number; reference_end_ms: number }

/** All geometry is in hundredths of an em. Frame is the local 30 Hz design clock. */
export type LetterCell = { glyph: string; x: number; advance: number; index: number }
export type FlowerRun = { cells: LetterCell[]; width: number; frame: number; preset: FlowerStyle; id: string }
