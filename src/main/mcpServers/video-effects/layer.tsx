import { useId, type ReactNode } from 'react'
import { useCurrentFrame, useVideoConfig } from 'remotion'

import { CharacterOverlay } from './character'
import { getVideoEffect, sampleEffectAnchor, type VideoEffect } from './model'
import { SceneOverlay, sceneMediaFilter } from './scene'
import { clamp01, FILL } from './visual'

export type VideoEffectsLayerProps = {
  effects: readonly VideoEffect[]
  durationInFrames: number
  fps: number
  media: ReactNode
}

/** Paint sample-relative filters on the original node; no second audio or independent clip clock. */
export function VideoEffectsLayer({ effects, durationInFrames, fps, media }: VideoEffectsLayerProps) {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  const scope = `video-fx-${useId().replace(/[^\w-]/g, '_')}`
  const filters: string[] = [], transforms: string[] = []
  const definitions: ReactNode[] = [], layers: ReactNode[] = []
  if (fps > 0 && frame >= 0 && frame < durationInFrames) effects.forEach((effect, index) => {
    const time = frame / fps - effect.start
    const span = Math.min(effect.end ?? Infinity, durationInFrames / fps) - effect.start
    if (!Number.isFinite(time) || time < 0 || time >= span) return
    const preset = getVideoEffect(effect.id)
    const strength = clamp01(effect.intensity)
    if (!preset || !strength) return
    const uid = `${scope}-${index}`
    const sample = { uid, time, width, height, strength, progress: clamp01(time / span) }
    let filter: { css: string; transform?: string; definition?: ReactNode } | null | undefined
    let overlay: ReactNode
    if (preset.motion === 'reference') {
      if (preset.category === 'character') {
        const anchor = sampleEffectAnchor(effect, time)
        const params = { ...sample, ...anchor }
        filter = preset.recipe.filter?.(params)
        overlay = preset.recipe.overlay?.(params)
        if (overlay && anchor.rotation && preset.anchor !== 'screen') {
          overlay = <div style={{ ...FILL, transformOrigin: `${anchor.x * 100}% ${anchor.y * 100}%`, transform: `rotate(${anchor.rotation}deg)` }}>{overlay}</div>
        }
      } else {
        filter = preset.recipe.filter?.(sample)
        overlay = preset.recipe.overlay?.(sample)
      }
    } else if (preset.category === 'scene') {
      const legacy = { ...sample, kind: preset.motion }
      filter = sceneMediaFilter(legacy)
      overlay = <SceneOverlay {...legacy} />
    } else {
      overlay = <CharacterOverlay {...sample} kind={preset.motion} {...sampleEffectAnchor(effect, time)} />
    }
    if (filter?.css && filter.css !== 'none') filters.push(filter.css)
    if (filter?.transform) transforms.push(filter.transform)
    if (filter?.definition) definitions.push(<g key={uid}>{filter.definition}</g>)
    if (overlay) layers.push(<div key={uid} style={FILL}>{overlay}</div>)
  })
  return <div style={layers.length || filters.length || transforms.length ? { ...FILL, isolation: 'isolate', overflow: 'hidden' } : FILL}>
    <div style={{ ...FILL, filter: filters.join(' ') || undefined, transform: transforms.join(' ') || undefined }}>{media}</div>
    {definitions.length > 0 && <svg width="0" height="0" style={{ position: 'absolute' }}><defs>{definitions}</defs></svg>}
    {layers.length > 0 && <div aria-hidden style={{ ...FILL, overflow: 'hidden', pointerEvents: 'none' }}>{layers}</div>}
  </div>
}
