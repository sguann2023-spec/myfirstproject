import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { openBrowser } from '@remotion/renderer'
import { alignCaptionBaselines, textBaseline } from '../caption-templates/remotion/baseline'

describe.runIf(process.env.CAPTION_TEMPLATE_BASELINE === '1')('Caption baselines in real Chrome', () => {
  it('keeps different glyphs and scaled words on the same baseline with loaded fonts', async () => {
    const browser = await openBrowser('chrome', {
      browserExecutable: process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', logLevel: 'error'
    })
    try {
      const page = await browser.newPage({ context: null as never, logLevel: 'error', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => undefined })
      for (const file of ['google/playfairdisplay/PlayfairDisplay[wght].ttf', 'noto-sans-sc/NotoSansCJKsc-Regular.otf']) {
        const font = (await readFile(path.join(process.cwd(), 'resources/fonts', file))).toString('base64')
        const results = await page.evaluate(async (fontData: string, measure: string, align: string) => {
          document.body.innerHTML = ''
          const face = new FontFace('BaselineTest', `url(data:font/ttf;base64,${fontData})`)
          document.fonts.add(await face.load())
          const apply = new Function(`${measure}; ${align}; return alignCaptionBaselines;`)() as (root: HTMLElement) => void
          const output: number[] = []
          for (const layout of ['block', 'flex']) {
            for (const size of [32, 62]) {
              const root = document.createElement('div')
              Object.assign(root.style, { display: layout, alignItems: 'center', fontFamily: 'BaselineTest', fontSize: `${size}px`, lineHeight: '1.5' })
              for (const word of ['Caption', 'Style', 'Test', 'gyp', '中文']) {
                const token = document.createElement('span')
                token.textContent = word
                Object.assign(token.style, { display: 'inline-block', marginRight: '12px' })
                root.append(token)
              }
              document.body.append(root)
              apply(root)
              const tokens = Array.from(root.children) as HTMLElement[]
              const markers = tokens.map((token) => {
                const marker = document.createElement('span')
                Object.assign(marker.style, { display: 'inline-block', width: '0', height: '0', verticalAlign: 'baseline' })
                token.append(marker)
                return marker
              })
              const before = markers.map((marker) => marker.getBoundingClientRect().top)
              for (const scale of [0.7, 1.03, 1.3]) {
                tokens[1].style.transform = `scale(${scale})`
                const after = markers.map((marker) => marker.getBoundingClientRect().top)
                output.push(Math.abs(after[1] - before[1]))
                // Font fallback is allowed, but every Latin word must share the line baseline.
                output.push(Math.max(...after.slice(0, 4)) - Math.min(...after.slice(0, 4)))
              }
              root.remove()
            }
          }
          return output
        }, font, textBaseline.toString(), alignCaptionBaselines.toString())
        for (const error of results) expect(error, file).toBeLessThan(0.15)
      }
    } finally {
      await browser.close({ silent: true })
    }
  })
})
