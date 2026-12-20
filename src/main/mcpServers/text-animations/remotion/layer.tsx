// Live text animation for host compositions (vectcut-project). It draws the words directly in the
// host composition; nothing is ever rendered to a separate video first.
import { loadFont } from '@remotion/fonts'
import React, { useEffect, useRef, useState } from 'react'
import { AbsoluteFill, cancelRender, continueRender, delayRender, useCurrentFrame } from 'remotion'

import { SegmentText } from './AnimatedText'
import { fontWeight } from './fonts'
import type { TextSegment, TextStyle } from '../types'

const FALLBACK_FAMILY = 'VectCutTextAnimationCJK'
const primaryFamily = (id: string) => `VectCutTextAnimation-${id}`

export type TextAnimationLayerProps = {
  segments: TextSegment[]
  style: TextStyle
  font: { id: string; src: string | null }
  /** URL of the bundled CJK font; the host composition decides how it is served. */
  fallbackFontSrc: string
  width: number
  height: number
  fps: number
}

const fontLoads = new Map<string, Promise<void>>()
function loadOnce(key: string, family: string, url: string): Promise<void> {
  let ready = fontLoads.get(key)
  if (!ready) {
    ready = loadFont({ family, url, weight: fontWeight })
    fontLoads.set(key, ready)
  }
  return ready
}

/** Loads the fallback plus the selected font and returns the family stack to render with. */
function ensureLayerFont(font: TextAnimationLayerProps['font'], fallbackSrc: string): Promise<string> {
  const fallback = loadOnce(`fallback:${fallbackSrc}`, FALLBACK_FAMILY, fallbackSrc)
  if (!font.src || font.src === fallbackSrc) return fallback.then(() => FALLBACK_FAMILY)
  return Promise.all([fallback, loadOnce(`${font.id}:${font.src}`, primaryFamily(font.id), font.src)])
    .then(() => `${primaryFamily(font.id)}, ${FALLBACK_FAMILY}`)
}

type LayerLoad = { done: boolean; promise: Promise<void>; resolve?: () => void }

/** Preview screenshots must wait for the fonts, otherwise they capture unmeasured fallback text. */
function registerLayerLoad(): LayerLoad {
  const registry = ((window as unknown as Record<string, any>).__vectcutCaptionLoads ??= []) as LayerLoad[]
  const entry: LayerLoad = { done: false, promise: Promise.resolve() }
  entry.promise = new Promise<void>((resolve) => { entry.resolve = resolve })
  registry.push(entry)
  return entry
}

/**
 * Text animation for the current frame of the host layer. Cue times are relative to the layer start,
 * so inside a <Sequence> the words stay in sync with the segment without any extra offset.
 */
export const TextAnimationLayer: React.FC<TextAnimationLayerProps> = ({ segments, style, font, fallbackFontSrc, width, height, fps }) => {
  const [initialHandle] = useState(() => delayRender('Loading bundled text animation fonts'))
  const firstLoad = useRef(true)
  const [families, setFamilies] = useState<string | null>(null)
  const fontKey = `${font.id}:${font.src}:${fallbackFontSrc}`

  useEffect(() => {
    const handle = firstLoad.current ? initialHandle : delayRender('Loading selected text animation font')
    firstLoad.current = false
    let mounted = true
    let finished = false
    const finish = () => {
      if (!finished) continueRender(handle)
      finished = true
    }
    const load = typeof window === 'undefined' ? null : registerLayerLoad()
    const settle = () => {
      if (!load || load.done) return
      load.done = true
      load.resolve?.()
    }
    ensureLayerFont(font, fallbackFontSrc).then((stack) => {
      if (!document.fonts.check(`${fontWeight} 16px ${stack}`)) throw new Error('Text animation fonts have not finished loading')
      if (mounted) setFamilies(stack)
      finish()
      settle()
    }).catch((error) => {
      settle()
      cancelRender(error)
    })
    return () => {
      mounted = false
      finish()
      settle()
    }
  }, [initialHandle, fontKey])

  const frame = useCurrentFrame()
  const timeMs = frame / fps * 1000
  const segment = segments.find((item) => timeMs >= item.start_ms && timeMs < item.end_ms)
  const durationInFrames = Math.max(1, Math.ceil(Math.max(...segments.map((item) => item.end_ms)) * fps / 1000))

  return <AbsoluteFill style={{ perspective: 1400 }}>
    {families && segment ? <SegmentText
      segments={segments}
      style={style}
      font={{ id: font.id, family: families, src: font.src }}
      videoSrc={null}
      width={width}
      height={height}
      fps={fps}
      durationInFrames={durationInFrames}
      segment={segment}
      frame={frame}
      families={families}
    /> : null}
  </AbsoluteFill>
}
