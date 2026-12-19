// Live caption animation shared by the caption-template composition and vectcut-project caption layers.
// It draws the words directly in the host composition; nothing is ever rendered to a separate video first.
import { loadFont } from '@remotion/fonts'
import { fitText } from '@remotion/layout-utils'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AbsoluteFill, cancelRender, continueRender, delayRender, interpolate, spring, useCurrentFrame } from 'remotion'

import { getCaptionTemplate } from '../catalog'
import type { TemplateId } from '../catalog'
import type { CaptionPage, CaptionStyle, RenderProps, TimedWord } from '../model'
import { alignCaptionBaselines } from './baseline'
import { ProviderPage } from './providers'

const FALLBACK_FAMILY = 'VectCutCaptionCJK'
const FONT_WEIGHT = '400'
const primaryFamily = (id: string) => `VectCutCaption-${id}`

export type CaptionLayerProps = {
  templateId: TemplateId
  pages: CaptionPage[]
  style: CaptionStyle
  font: { id: string; src: string | null }
  /** URL of the bundled CJK font; the host composition decides how it is served. */
  fallbackFontSrc: string
  width: number
  height: number
  fps: number
  /** Frames of the host layer; provider captions derive their own duration from it. */
  durationInFrames: number
}

const fontLoads = new Map<string, Promise<void>>()
function loadOnce(key: string, family: string, url: string): Promise<void> {
  let ready = fontLoads.get(key)
  if (!ready) {
    ready = loadFont({ family, url, weight: FONT_WEIGHT })
    fontLoads.set(key, ready)
  }
  return ready
}

/** Loads the fallback plus the selected font and returns the family stack to render with. */
function ensureCaptionFont(font: CaptionLayerProps['font'], fallbackSrc: string): Promise<string> {
  const fallback = loadOnce(`fallback:${fallbackSrc}`, FALLBACK_FAMILY, fallbackSrc)
  if (!font.src || font.src === fallbackSrc) return fallback.then(() => FALLBACK_FAMILY)
  return Promise.all([fallback, loadOnce(`${font.id}:${font.src}`, primaryFamily(font.id), font.src)])
    .then(() => `${primaryFamily(font.id)}, ${FALLBACK_FAMILY}`)
}

type CaptionLoad = { done: boolean; promise: Promise<void>; resolve?: () => void }

/** Preview screenshots must wait for caption fonts, otherwise they capture unmeasured fallback text. */
function registerCaptionLoad(): CaptionLoad {
  const registry = ((window as unknown as Record<string, any>).__vectcutCaptionLoads ??= []) as CaptionLoad[]
  const entry: CaptionLoad = { done: false, promise: Promise.resolve() }
  entry.promise = new Promise<void>((resolve) => { entry.resolve = resolve })
  registry.push(entry)
  return entry
}

const isActive = (time: number, word: TimedWord) => time >= word.start_ms && time < word.end_ms

// Preserve the official short spring entrance/exit rather than wall-clock CSS animations.
function getTokenScale(timeMs: number, fps: number, word: TimedWord) {
  if (!isActive(timeMs, word)) return 1
  const duration = (word.end_ms - word.start_ms) * fps / 1000
  const frame = (timeMs - word.start_ms) * fps / 1000
  const animationDuration = Math.min(4, duration / 2)
  const enter = spring({ config: { damping: 200 }, durationInFrames: animationDuration, fps, frame })
  const exit = interpolate(frame, [duration - animationDuration, duration], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return 1 + Math.min(enter, exit) * 0.03
}

type TokenLayout = { left: number; top: number; width: number; height: number }

const Page: React.FC<{ page: CaptionPage; timeMs: number; props: RenderProps; fontFamily: string }> = ({ page, timeMs, props, fontFamily }) => {
  const { fps, width } = props
  const availableWidth = width * 0.86
  const padding = props.style.padding
  const fontSize = useMemo(() => Math.min(
    props.style.font_size,
    // CJK fonts can share fallback dimensions; readiness is checked via FontFaceSet below.
    fitText({ fontFamily, fontWeight: FONT_WEIGHT, text: page.words.map((word) => word.text).join('').replace(/\s+/g, ' '), withinWidth: availableWidth - padding * 2, validateFontIsLoaded: false }).fontSize
  ), [availableWidth, page.words, props.style.font_size, fontFamily, padding])
  const containerRef = useRef<HTMLDivElement>(null)
  const tokenRefs = useRef<Array<HTMLSpanElement | null>>([])
  const [layouts, setLayouts] = useState<TokenLayout[]>([])
  useLayoutEffect(() => {
    if (containerRef.current) alignCaptionBaselines(containerRef.current)
  })
  useLayoutEffect(() => {
    if (!containerRef.current || props.templateId !== 'moving-pill') return
    const update = () => setLayouts(page.words.map((_, index) => {
      const token = tokenRefs.current[index]
      return token ? { left: token.offsetLeft, top: token.offsetTop, width: token.offsetWidth, height: token.offsetHeight } : { left: 0, top: 0, width: 0, height: 0 }
    }))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [fontSize, page.words, props.templateId, fontFamily])

  // Official Moving Pill interpolation is a function of the frame, including backwards seeks.
  const localFrame = (timeMs - page.start_ms) * fps / 1000
  const pillIndex = page.words.reduce((index, word, tokenIndex) => tokenIndex === 0 ? index : index + spring({
    config: { damping: 100 }, delay: Math.max(0, (word.start_ms - page.start_ms) * fps / 1000 - 2.5),
    durationInFrames: 5, fps, frame: localFrame
  }), 0)
  const interpolateLayout = (key: keyof TokenLayout) => {
    if (!layouts.length) return 0
    if (layouts.length === 1) return layouts[0][key]
    return interpolate(Math.min(Math.max(0, pillIndex), layouts.length - 1), layouts.map((_, index) => index), layouts.map((layout) => layout[key]))
  }

  const isSticker = props.templateId.startsWith('sticker-')
  const stickerSpring = spring({ config: { damping: 12, stiffness: 200, mass: 0.5 }, fps, frame: localFrame, durationInFrames: 15 })
  const stickerScale = isSticker ? interpolate(stickerSpring, [0, 1], [0.5, 1.1]) : 1
  const stickerOpacity = isSticker ? interpolate(stickerSpring, [0, 0.4], [0, 1]) : 1

  const strokeWidth = props.style.stroke_width || (isSticker ? Math.max(2, fontSize / 12) : (props.templateId === 'moving-pill' ? 0 : Math.max(1, fontSize / 14)))
  const strokeColor = props.style.stroke_color || (isSticker ? '#ffffff' : '#000000')
  const shadowBlur = props.style.shadow_blur
  const shadowColor = props.style.shadow_color

  const wordStyle: React.CSSProperties = {
    display: 'inline-block',
    position: 'relative',
    whiteSpace: 'pre',
    WebkitTextStroke: strokeWidth > 0 ? `${strokeWidth}px ${strokeColor}` : undefined,
    textShadow: isSticker
      ? `0 ${strokeWidth}px 0 ${props.style.highlight_color}, 0 ${strokeWidth * 1.5}px 0 rgba(0,0,0,0.3)`
      : (shadowBlur > 0 ? `0 0 ${shadowBlur}px ${shadowColor}` : undefined),
    paintOrder: 'stroke fill',
    transformOrigin: 'center bottom'
  }

  return <div ref={containerRef} style={{
    width: availableWidth, position: 'relative', textAlign: 'center', fontFamily, fontWeight: FONT_WEIGHT, fontSize, lineHeight: 1.5, color: props.style.color, whiteSpace: 'pre-wrap',
    transform: isSticker ? `scale(${stickerScale})` : undefined,
    opacity: isSticker ? stickerOpacity : 1
  }}>
    {isSticker && props.templateId === 'sticker-explosion' ? (
      <div style={{ position: 'absolute', inset: 0, zIndex: -1, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: 'scale(1.4)' }}>
        <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%', filter: 'drop-shadow(0 5px 15px rgba(0,0,0,0.2))' }}>
          <path
            d="M50 5 L58 35 L88 35 L65 55 L75 85 L50 68 L25 85 L35 55 L12 35 L42 35 Z"
            fill={props.style.highlight_color}
            stroke="#ffffff"
            strokeWidth="2"
          />
        </svg>
      </div>
    ) : null}
    {props.templateId === 'moving-pill' && layouts.length === page.words.length && timeMs >= page.words[0].start_ms ? <div style={{
      position: 'absolute', backgroundColor: props.style.highlight_color, borderRadius: 10,
      left: interpolateLayout('left') - padding,
      top: interpolateLayout('top') + (interpolateLayout('height') - fontSize - padding * 2) / 2,
      width: interpolateLayout('width') + padding * 2, height: fontSize + padding * 2
    }} /> : null}
    {page.words.map((word, index) => {
      const visibleText = word.text.trim()
      const visibleIndex = word.text.indexOf(visibleText)
      const active = isActive(timeMs, word)
      const highlighted = active && ['word-highlight', 'popping-word'].includes(props.templateId)
      const sweep = Math.max(0, Math.min(1, (timeMs - word.start_ms) / (word.end_ms - word.start_ms)))
      return <React.Fragment key={index}>
        {word.text.slice(0, visibleIndex)}
        <span ref={(element) => { tokenRefs.current[index] = element }} style={{
          ...wordStyle, color: highlighted ? props.style.highlight_color : props.style.color,
          transform: props.templateId === 'popping-word' ? `scale(${getTokenScale(timeMs, fps, word)})` : undefined
        }}>
          {visibleText}
          {props.templateId === 'karaoke' ? <span style={{
            ...wordStyle, position: 'absolute', inset: 0, color: props.style.highlight_color,
            clipPath: `inset(0 ${(1 - sweep) * 100}% 0 0)`
          }}>{visibleText}</span> : null}
        </span>
        {word.text.slice(visibleIndex + visibleText.length)}
      </React.Fragment>
    })}
  </div>
}

/**
 * Caption animation for the current frame of the host layer. Cue times are relative to the layer start,
 * so inside a <Sequence> the words stay in sync with the segment without any extra offset.
 */
export const CaptionLayer: React.FC<CaptionLayerProps> = ({ templateId, pages, style, font, fallbackFontSrc, width, height, fps, durationInFrames }) => {
  const [initialHandle] = useState(() => delayRender('Loading bundled caption fonts'))
  const firstLoad = useRef(true)
  const [fontFamily, setFontFamily] = useState<string | null>(null)
  const fontKey = `${font.id}:${font.src}:${fallbackFontSrc}`

  useEffect(() => {
    const handle = firstLoad.current ? initialHandle : delayRender('Loading selected caption font')
    firstLoad.current = false
    let mounted = true
    let finished = false
    const finish = () => {
      if (!finished) continueRender(handle)
      finished = true
    }
    const load = typeof window === 'undefined' ? null : registerCaptionLoad()
    const settle = () => {
      if (!load || load.done) return
      load.done = true
      load.resolve?.()
    }
    ensureCaptionFont(font, fallbackFontSrc).then((families) => {
      if (!document.fonts.check(`${FONT_WEIGHT} 16px ${families}`)) throw new Error('Caption fonts have not finished loading')
      document.documentElement.style.setProperty('--caption-font-family', families)
      if (mounted) setFontFamily(families)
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

  const timeMs = useCurrentFrame() / fps * 1000
  const pageIndex = pages.findIndex((page) => timeMs >= page.start_ms && timeMs < page.end_ms)
  const page = pages[pageIndex]
  const position = style.position
  const builtin = getCaptionTemplate(templateId).provider === 'builtin'
  const props: RenderProps = {
    templateId, pages, style, videoSrc: null,
    font: { id: font.id, family: fontFamily ?? '', src: font.src },
    width, height, fps, durationInFrames
  }

  return <>
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: position === 'top' ? 'flex-start' : position === 'center' ? 'center' : 'flex-end', paddingTop: height * 0.08, paddingBottom: height * 0.12 }}>
      {builtin && fontFamily && page ? <Page key={`${font.id}:${pageIndex}`} page={page} timeMs={timeMs} props={props} fontFamily={fontFamily} /> : null}
    </AbsoluteFill>
    {!builtin && fontFamily && page ? <ProviderPage key={`${font.id}:${pageIndex}`} page={page} props={props} fontFamily={fontFamily} /> : null}
  </>
}
