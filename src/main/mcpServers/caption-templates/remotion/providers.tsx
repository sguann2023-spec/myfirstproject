import React, { useLayoutEffect, useMemo, useRef } from 'react'
import { fitText } from '@remotion/layout-utils'
import { Captions, type PresetName } from 'remotion-captions-kit'
import { CaptionTheme } from 'remotion-captions-themes'
import { AnimatedCaptions } from 'remotion-captioneer/components'
import { applyPreset } from 'remotion-captioneer/presets'
import { getCaptionTemplate } from '../catalog'
import type { CaptionPage, RenderProps } from '../model'
import { alignCaptionBaselines } from './baseline'
import { TutorialTypewriter } from './typewriter'

export const ProviderPage: React.FC<{ page: CaptionPage; props: RenderProps; fontFamily: string }> = ({ page, props, fontFamily }) => {
  const template = getCaptionTemplate(props.templateId)
  const family = template.provider
  const containerRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (containerRef.current && template.animation_family !== 'kinetic') alignCaptionBaselines(containerRef.current)
  })
  const availableWidth = props.width * 0.86
  const fontSize = useMemo(() => {
    const longest = page.words.reduce((a, b) => a.text.length > b.text.length ? a : b).text
    const maximum = fitText({ text: longest, fontFamily, fontWeight: '900', withinWidth: availableWidth * 0.75, validateFontIsLoaded: false }).fontSize
    return Math.min(props.style.font_size, maximum / (template.animation_family === 'kinetic' ? 1.5 : 1.2))
  }, [page.words, fontFamily, availableWidth, props.style.font_size, template.animation_family])
  const position = props.style.position
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(page.words.map((word) => word.text).join(''))
  const height = Math.min(props.height * 0.6, Math.max(120, fontSize * 4.5))
  const captions = useMemo(() => ({
    language: cjk ? 'zh' : 'en', durationMs: props.durationInFrames / props.fps * 1000,
    segments: [{
      text: page.words.map((word) => word.text).join(''), startMs: page.start_ms, endMs: page.end_ms,
      words: page.words.map((word) => ({ word: word.text, startMs: word.start_ms, endMs: word.end_ms, confidence: 1 }))
    }]
  }), [page, props.durationInFrames, props.fps, cjk])
  const themeData = useMemo(() => {
    const words = page.words.map((word) => ({ text: word.text, start: word.start_ms / 1000, end: word.end_ms / 1000 }))
    const middle = Math.ceil(words.length / 2)
    return { lines: template.preset === 'podcast' && words.length > 1
      ? [{ words: words.slice(0, middle) }, { words: words.slice(middle) }]
      : [{ words }] }
  }, [page.words, template.preset])
  return <div ref={containerRef} data-caption-provider={family} data-caption-cjk={cjk ? 'true' : 'false'} style={{
    position: 'absolute', left: props.width * 0.07, width: availableWidth, height, fontFamily,
    top: position === 'top' ? props.height * 0.08 : position === 'center' ? '50%' : undefined,
    bottom: position === 'bottom' ? props.height * 0.12 : undefined,
    transform: position === 'center' ? 'translateY(-50%)' : undefined
  }}>
    <style>{`
      [data-caption-provider] * { transition: none !important; animation: none !important; }
      [data-caption-provider="themes"] * { font-family: var(--caption-font-family) !important; }
      [data-caption-cjk="true"][data-caption-provider="captioneer"] div { column-gap: 0 !important; }
      [data-caption-cjk="true"][data-caption-provider="captioneer"] span { white-space: pre-wrap; }
      ${props.style.stroke_width > 0 ? `
      [data-caption-provider] span, [data-caption-provider] div {
        -webkit-text-stroke: ${props.style.stroke_width}px ${props.style.stroke_color} !important;
        paint-order: stroke fill !important;
      }` : ''}
      ${props.style.shadow_blur > 0 ? `
      [data-caption-provider] span, [data-caption-provider] div {
        text-shadow: 0 0 ${props.style.shadow_blur}px ${props.style.shadow_color} !important;
      }` : ''}
    `}</style>
    {family === 'kit' ? <Captions
      words={page.words.map((word) => ({ word: word.text, start: word.start_ms, end: word.end_ms }))}
      timeUnit="milliseconds" preset={template.preset as PresetName}
      pagination={{ maxWordsPerPage: props.style.max_tokens_per_page, minDurationMs: 0, minWordsPerPage: 1 }}
      theme={{
        fontFamily,
        fontSize,
        textColor: props.style.color,
        activeColor: props.style.highlight_color,
        position: 'center',
        edgeOffset: 0,
        // Convert pixel padding to relative value for the kit
        paddingX: props.style.padding / fontSize
      }}
    /> : null}
    {family === 'themes' ? <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <CaptionTheme data={themeData} theme={template.preset} primaryColor={props.style.color} secondaryColor={props.style.highlight_color}
        fontSize={['pop', 'karaoke'].includes(template.preset) ? fontSize : fontSize * 1080 / props.width} />
    </div> : null}
    {props.templateId === 'captioneer-tutorial-typewriter' ? <TutorialTypewriter
      page={page} style={props.style} fontFamily={fontFamily} fontSize={fontSize}
      maxWidth={availableWidth - props.style.padding * 2}
    /> : family === 'captioneer' ? <AnimatedCaptions
      {...applyPreset(template.preset)} captions={captions} fontFamily={fontFamily} fontSize={fontSize}
      fontColor={props.style.color} highlightColor={props.style.highlight_color} position="center"
      maxWidth={availableWidth - props.style.padding * 2}
    /> : null}
  </div>
}
