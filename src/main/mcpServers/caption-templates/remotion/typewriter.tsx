import React from 'react'
import { useCurrentFrame, useVideoConfig } from 'remotion'
import type { CaptionPage, CaptionStyle } from '../model'

export function revealTypewriterText(page: CaptionPage, timeMs: number): string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return page.words.map((word) => {
    if (timeMs < word.start_ms) return ''
    if (timeMs >= word.end_ms) return word.text
    const characters = Array.from(segmenter.segment(word.text), (entry) => entry.segment)
    const progress = (timeMs - word.start_ms) / Math.max(1, word.end_ms - word.start_ms)
    return characters.slice(0, Math.ceil(progress * characters.length)).join('')
  }).join('')
}

export const TutorialTypewriter: React.FC<{
  page: CaptionPage; style: CaptionStyle; fontFamily: string; fontSize: number; maxWidth: number
}> = ({ page, style, fontFamily, fontSize, maxWidth }) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const timeMs = frame / fps * 1000
  if (timeMs < page.start_ms || timeMs >= page.end_ms) return null
  const visible = Math.floor(frame / Math.max(1, fps / 2)) % 2 === 0
  return <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <div data-typewriter-box style={{ maxWidth, padding: style.padding, backgroundColor: style.background_color,
      borderRadius: 12, fontFamily, fontSize, fontWeight: 500, color: style.color,
      lineHeight: 1.3, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {revealTypewriterText(page, timeMs)}
      {/* Keep the cursor in inline layout even on its hidden blink frames. */}
      <span data-typewriter-cursor style={{ display: 'inline-block', width: '0.4em', marginLeft: 2,
        color: 'inherit', fontWeight: 'inherit', visibility: visible ? 'visible' : 'hidden' }}>|</span>
    </div>
  </div>
}
