export type TitleMotion = 'static' | 'pop' | 'slide' | 'stamp' | 'type' | 'sweep' | 'pulse' | 'blink' | 'draw' | 'wave'
export type TitleArt = 'none' | 'stars' | 'ribbon' | 'tape' | 'burst' | 'comic' | 'orbit' | 'tech' | 'doodle' | 'hearts' | 'lantern' | 'laurel' | 'wings' | 'lines' | 'rays' | 'paper' | 'pill' | 'speech' | 'coin' | 'frame' | 'check' | 'arrow' | 'cloud' | 'fire' | 'flowers' | 'stitched' | 'chevrons' | 'dot'
/** Letter-by-letter entrances; slot and background motion are separate clocks. */
export type GlyphEntry = 'flip' | 'punch' | 'drop' | 'spring' | 'tumble' | 'streak' | 'focus' | 'roll' | 'cascade' | 'float' | 'type'
export type PlateShape = {
  /** Dimensions and center offset in 960 × 540 design pixels, independent of the replacement copy. */
  width: number
  height: number
  dx?: number
  dy?: number
  radius?: string
  skew?: number
  polygon?: string
  border?: string
  shadow?: string
}
export type TitleSlot = {
  text: string
  /** Slot center in the normalized, 16:9 design, and size relative to its height. */
  x?: number
  y?: number
  size?: number
  width?: number
  fill?: string
  weight?: number
  font?: import('./fonts').TemplateFace
  stroke?: string
  outline?: number
  edge?: string
  shadow?: string
  italic?: boolean
  rotate?: number
  tracking?: number
  orient?: 'vertical'
  wrap?: boolean
  plate?: string
  shape?: PlateShape
  delay?: number
  /** Local overrides for composite titles. All durations/delays are seconds. */
  duration?: number
  motion?: TitleMotion
  entry?: GlyphEntry
  /** Extra face weight, curved baseline rise and extrusion offset in em. */
  ink?: number
  arch?: number
  depth?: readonly [number, number]
  /** Ratio of glyph advance to height. Tall price numerals, condensed display or wide lettering. */
  aspect?: number
  tilt?: readonly number[]
  /** Alternative face paints for colored runs, indexed by grapheme. */
  paints?: readonly string[]
  glow?: string
}
export type TitleDesign = {
  number: number
  name: string
  english: string
  tags: string[]
  layout: readonly TitleSlot[]
  art?: TitleArt
  accent?: string
  secondary?: string
  motion?: TitleMotion
  /** Entrance animation duration in seconds; static is the default. */
  duration?: number
  variant?: number
  official_id?: string
  orientation?: 'portrait' | 'landscape'
}
export type TitleTemplatePreset = TitleDesign & {
  id: string
  slots: string[]
  source: 'video' | 'vectcut'
  reference_start_ms?: number
}
export type TitleTemplateProps = { texts: string[]; x: number; y: number; size: number }
