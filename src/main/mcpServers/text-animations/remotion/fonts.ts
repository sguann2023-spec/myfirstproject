import { loadFont } from '@remotion/fonts'
import { staticFile } from 'remotion'
import { DEFAULT_FONT_ID } from '../../caption-templates/model'

export const fallbackFontFamily = 'VectCutCaptionCJK'
export const fontWeight = '400'
// 懒加载：宿主合成（vectcut-project）也会 import 这条链路，模块级加载会向它自己的 public 目录要字体。
let fallbackReady: Promise<void> | null = null
function fallbackFont(): Promise<void> {
  fallbackReady ??= loadFont({ family: fallbackFontFamily, url: staticFile('NotoSansCJKsc-Regular.otf'), weight: fontWeight })
  return fallbackReady
}
const fontLoads = new Map<string, Promise<void>>()

export const primaryFontFamily = (id: string) => id === DEFAULT_FONT_ID ? fallbackFontFamily : `VectCutCaption-${id}`
export const captionFontFamilies = (id: string) => `${primaryFontFamily(id)}, ${fallbackFontFamily}`

export function ensureCaptionFont(font: { id: string; src: string | null }) {
  if (font.id === DEFAULT_FONT_ID) return fallbackFont()
  if (!font.src) return Promise.reject(new Error('Selected caption font has no local source URL'))
  const key = `${font.id}:${font.src}`
  let ready = fontLoads.get(key)
  if (!ready) {
    ready = Promise.all([fallbackFont(), loadFont({ family: primaryFontFamily(font.id), url: font.src, weight: fontWeight })]).then(() => undefined)
    fontLoads.set(key, ready)
  }
  return ready
}
