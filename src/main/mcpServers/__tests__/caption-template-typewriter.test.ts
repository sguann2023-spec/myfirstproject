import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { openBrowser } from '@remotion/renderer'
import { describe, expect, it, vi } from 'vitest'
import { resolveCaptionStyle, styleSchema } from '../caption-templates/model'
import type { CaptionPage } from '../caption-templates/model'
const clock = vi.hoisted(() => ({ frame: 30, fps: 30 }))
vi.mock('remotion', () => ({ useCurrentFrame: () => clock.frame, useVideoConfig: () => ({ fps: clock.fps }) }))
import { TutorialTypewriter, revealTypewriterText } from '../caption-templates/remotion/typewriter'

const page: CaptionPage = { start_ms: 0, end_ms: 3000, words: [
  { text: 'Caption', start_ms: 0, end_ms: 400 },
  { text: ' Style', start_ms: 400, end_ms: 800 }
] }
function render(frame: number, background?: string) {
  clock.frame = frame
  return renderToStaticMarkup(React.createElement(TutorialTypewriter, {
    page, style: resolveCaptionStyle('captioneer-tutorial-typewriter', { color: '#FFD54A', highlight_color: '#FF0000', background_color: background }),
    fontFamily: 'sans-serif', fontSize: 62, maxWidth: 600
  }))
}
describe('tutorial typewriter regression', () => {
  it.runIf(process.env.CAPTION_TEMPLATE_TYPEWRITER === '1')('keeps real browser box and text positions fixed while the cursor blinks', async () => {
    const browser = await openBrowser('chrome', { browserExecutable: process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', logLevel: 'error' })
    try {
      const tab = await browser.newPage({ context: null as never, logLevel: 'error', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => undefined })
      const states = []
      for (const frame of [30, 45, 30]) {
        const markup = render(frame)
        states.push(await tab.evaluate((html: string) => {
          document.body.innerHTML = `<div style="width:600px;height:300px">${html}</div>`
          const box = document.querySelector('[data-typewriter-box]') as HTMLElement
          const cursor = document.querySelector('[data-typewriter-cursor]') as HTMLElement
          const bounds = box.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(box.firstChild!)
          const textBounds = range.getBoundingClientRect()
          return { x: bounds.x, width: bounds.width, height: bounds.height, textX: textBounds.x,
            color: getComputedStyle(box).color, cursorColor: getComputedStyle(cursor).color,
            background: getComputedStyle(box).backgroundColor, border: getComputedStyle(box).borderTopWidth }
        }, markup))
      }
      expect(states[0]).toEqual(states[1])
      expect(states[0]).toEqual(states[2])
      expect(states[0].cursorColor).toBe(states[0].color)
      expect(states[0].background).toBe('rgba(0, 0, 0, 0)')
      expect(states[0].border).toBe('0px')
    } finally { await browser.close({ silent: true }) }
  })
  it('reserves the same cursor geometry across blink frames', () => {
    const visible = render(30)
    const hidden = render(45)
    expect(visible).toContain('visibility:visible')
    expect(hidden).toContain('visibility:hidden')
    expect(hidden).toContain('>|</span>')
    expect(visible.replace('visibility:visible', 'visibility:hidden')).toBe(hidden)
    expect(hidden).toContain('width:0.4em')
  })
  it('defaults to transparent without a box border or highlight-colored cursor', () => {
    const html = render(30)
    expect(html).toContain('background-color:#00000000')
    expect(html).not.toContain('border:')
    expect(html).not.toContain('#FF0000')
    expect(html).toContain('color:inherit')
    expect(html).toContain('color:#FFD54A')
  })
  it('exposes independently validated background color', () => {
    expect(render(30, '#12345680')).toContain('background-color:#12345680')
    expect(styleSchema.safeParse({ background_color: '#123456' }).success).toBe(true)
    expect(styleSchema.safeParse({ background_color: 'url(https://example.com)' }).success).toBe(false)
  })
  it('preserves word timing, spaces and grapheme boundaries', () => {
    expect(revealTypewriterText(page, 400)).toBe('Caption')
    expect(revealTypewriterText(page, 800)).toBe('Caption Style')
    const emoji = { start_ms: 0, end_ms: 1000, words: [{ text: '👨‍👩‍👧‍👦好', start_ms: 0, end_ms: 1000 }] }
    expect(revealTypewriterText(emoji, 250)).toBe('👨‍👩‍👧‍👦')
    expect(render(90)).toBe('')
  })
})
