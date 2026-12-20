import type { Selection } from './catalog'

export type TextStyle = {
  font_id: string
  font_size: number
  color: string
  highlight_color: string
  background_color: string
  stroke_width: number
  stroke_color: string
  shadow_color: string
  shadow_blur: number
  position_x: number
  position_y: number
}

export type TextSegment = {
  text: string
  start_ms: number
  end_ms: number
  animations: Selection
}

export type TextAnimationProps = {
  segments: TextSegment[]
  style: TextStyle
  font: { id: string; family: string; src: string | null }
  videoSrc: string | null
  width: number
  height: number
  fps: number
  durationInFrames: number
}
