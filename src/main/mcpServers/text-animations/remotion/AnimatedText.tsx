import React, { useEffect, useId, useMemo, useState } from 'react'
import { AbsoluteFill, OffthreadVideo, continueRender, delayRender, useCurrentFrame } from 'remotion'
import { fitText } from '@remotion/layout-utils'
import { splitGlyphs } from '../units'
import { phaseAt } from '../timing'
import { getMotionPreset } from '../catalog'
import { isGraphicMotion } from '../catalog/advanced'
import type { TextAnimationProps, TextSegment } from '../types'
import { glyphProgress, trackedStyle } from './basic-motion'
import { combinedMotionStyle, focusParameters, FocusFilter, PaletteText, TypingText } from './combined-motion'
import { AdvancedText } from './AdvancedText'
import { ease } from './advanced-layout'
import { captionFontFamilies, ensureCaptionFont, fontWeight } from './fonts'
import { GlyphMotion, HeartbeatMoment, upperRightBounce } from './effects'

export function SegmentText({ segment, width, height, fps, frame, style, families }: TextAnimationProps & {
  segment: TextSegment; frame: number; families: string
}) {
  const lines = useMemo(() => segment.text.split(/\r\n|[\r\n]/).map(splitGlyphs), [segment.text])
  const { id, progress, amount } = phaseAt(segment, fps, frame)
  const preset = getMotionPreset(id)
  const motion = preset?.motion
  const loopId = segment.animations.loop
  const loopMotion = getMotionPreset(loopId)?.motion
  const fitScale = loopMotion?.kind === 'glyphs' ? loopMotion.fitScale ?? 1 : 1
  const size = useMemo(() => {
    const fitted = lines.filter(line => line.length).map(line => fitText({
      text: line.join(''), fontFamily: families, fontWeight, withinWidth: width * .86, validateFontIsLoaded: false
    }).fontSize)
    return Math.min(style.font_size, height * .84 / (lines.length * 1.15 * fitScale), ...fitted.map(value => value / fitScale))
  }, [lines, width, height, style.font_size, families, fitScale])
  const bounce = id === 'in-ref3' || id === 'out-ref122'
  const typing = id === 'in-ref14' || id === 'out-ref177'
  const plate = !style.background_color.endsWith('00') || style.background_color.length !== 9
  const entrance = getMotionPreset(segment.animations.in)?.motion
  const slidingPlate = entrance?.kind === 'layout' && entrance.motion === 'plate'
  const defaultPlate = slidingPlate && !plate
  const textColor = defaultPlate ? '#121317' : style.color
  const isPlateEntrance = motion?.kind === 'layout' && motion.motion === 'plate'
  let content: React.ReactNode = segment.text
  if (id === 'decor-heartbeat-moment') {
    content = <HeartbeatMoment text={segment.text} glyphs={lines.flat()} accent={style.highlight_color} progress={progress} />
  } else if (id === 'loop-wave' || typing) {
    content = <GlyphMotion lines={lines} amount={amount} progress={progress} mode={id === 'loop-wave' ? 'wave' : id === 'in-ref14' ? 'type-in' : 'type-out'} />
  }
  if (preset && motion && isGraphicMotion(motion)) {
    content = <AdvancedText motion={motion} text={segment.text} lines={lines} phase={preset.category}
      progress={progress} amount={amount ?? 1} width={width} height={height} size={size}
      color={textColor} accent={style.highlight_color} />
  } else if (preset && motion?.kind === 'typing') {
    content = <TypingText lines={lines} progress={progress} phase={preset.category} motion={motion} />
  } else if (motion?.kind === 'palette') {
    content = <PaletteText lines={lines} progress={progress} amount={amount ?? 1} motion={motion} accent={style.highlight_color} />
  } else if (motion?.kind === 'bend') {
    content = <GlyphMotion lines={lines} progress={progress} amount={amount} mode="wave" bend={motion} />
  } else if (preset && motion?.kind === 'glyphs') {
    const glyphCount = lines.reduce((count, line) => count + line.length, 0)
    let index = 0
    content = lines.map((line, row) => <div key={row} style={{ minHeight: '1.15em' }}>
      {line.map((glyph, column) => {
        const offset = glyphProgress(progress, preset.category, motion, index, glyphCount)
        const tracks = motion.alternate && index % 2 ? { ...motion.tracks, ...motion.alternate } : motion.tracks
        index += 1
        return <span key={column} style={{
          display: 'inline-block', ...trackedStyle(tracks, offset, size, size, amount)
        }}>{glyph}</span>
      })}
    </div>)
  } else if (motion?.kind === 'layers') {
    content = <>
      {motion.copies.map((copy, index) => <span key={index} aria-hidden style={{
        position: 'absolute', inset: 0, padding: 'inherit',
        color: copy.color,
        ...trackedStyle(copy.tracks, progress, width, height, amount)
      }}>{segment.text}</span>)}
      <span style={{ position: 'relative' }}>{segment.text}</span>
    </>
  }
  const horizon = motion?.kind === 'shape' && motion.shape === 'horizon'
  const maskWindow = horizon ? 'inset(-125% -100% 0)'
    : motion?.kind === 'wipe-in'
    ? motion.direction === 'up' || motion.direction === 'down' ? 'inset(0 -100%)' : 'inset(-100% 0)'
    : undefined
  const filterId = `text-motion-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const focus = motion?.kind === 'focus' ? focusParameters(motion, progress, size) : null
  const filter = focus && (focus.x > .05 || focus.y > .05 || focus.warp > .05) ? focus : null
  return <div style={{
    position: 'absolute', left: width * style.position_x, top: height * style.position_y,
    transform: 'translate(-50%, -50%)',
    clipPath: maskWindow
  }}>
    {filter && <FocusFilter id={filterId} {...filter} />}
    <div style={{
      width: 'max-content', fontSize: size, fontFamily: families, fontWeight, lineHeight: 1.15, whiteSpace: 'pre', textAlign: 'center',
      color: textColor, WebkitTextStroke: style.stroke_width ? `${style.stroke_width}px ${style.stroke_color}` : undefined,
      paintOrder: 'stroke fill', textShadow: style.shadow_blur ? `0 ${style.shadow_blur / 2}px ${style.shadow_blur}px ${style.shadow_color}` : undefined,
      backgroundColor: defaultPlate ? '#ffffff' : style.background_color,
      padding: plate || slidingPlate ? '.18em .32em' : undefined, borderRadius: slidingPlate ? 0 : '.2em',
      ...(bounce ? upperRightBounce(id === 'in-ref3' ? progress : 1 - progress, width, height) : {}),
      ...(preset && !isGraphicMotion(preset.motion) ? combinedMotionStyle(preset.motion, preset.category, progress, width, height, amount) : {}),
      ...(isPlateEntrance ? { clipPath: `inset(0 ${100 * (1 - ease(progress))}% 0 0)` } : {}),
      ...(filter ? { filter: `url("#${filterId}")` } : {})
    }}>{content}</div>
  </div>
}

export const TextAnimationVideo: React.FC<TextAnimationProps> = (props) => {
  const [handle] = useState(() => delayRender('Loading bundled fonts for text animation'))
  const [readyKey, setReadyKey] = useState('')
  const families = captionFontFamilies(props.font.id)
  const fontKey = `${props.font.id}:${props.font.src ?? ''}`

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => { if (!cancelled) setReadyKey(fontKey) }, 10_000)
    ensureCaptionFont(props.font)
      .then(async () => {
        await document.fonts.ready
        await document.fonts.load(`${fontWeight} 16px ${families}`)
        if (cancelled) return
        clearTimeout(timer)
        setReadyKey(fontKey)
      })
      .catch(() => {
        if (cancelled) return
        clearTimeout(timer)
        setReadyKey(fontKey)
      })
    return () => { cancelled = true; clearTimeout(timer) }
  }, [fontKey, families])

  // Hand the frame back to Remotion only after React has committed the tree with the loaded
  // font. Continuing from the promise/timer callback captured a DOM that still lacked the text
  // layer, which showed up as random black frames mid-render.
  useEffect(() => {
    if (!readyKey) return
    const timer = setTimeout(() => continueRender(handle), 0)
    return () => clearTimeout(timer)
  }, [readyKey, handle])

  const frame = useCurrentFrame()
  const timeMs = frame * 1000 / props.fps
  const segment = props.segments.find((item) => timeMs >= item.start_ms && timeMs < item.end_ms)

  return (
    <AbsoluteFill style={{ backgroundColor: props.videoSrc ? undefined : '#000000', perspective: 1400 }}>
      {props.videoSrc ? (
        <OffthreadVideo src={props.videoSrc} muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : null}
      {segment && readyKey === fontKey ? <SegmentText {...props} segment={segment} frame={frame} families={families} /> : null}
    </AbsoluteFill>
  )
}
