import { loadFont } from '@remotion/fonts'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as Remotion from 'remotion'
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, cancelRender, continueRender, delayRender, useCurrentFrame } from 'remotion'

import { CaptionLayer } from '../../caption-templates/remotion/layer'
import { TextAnimationLayer } from '../../text-animations/remotion/layer'
import { type Project, type ProjectRenderProps, type CaptionLayerInput, type CodeMaterial, type RegistryFontFace, type Segment, type TextAnimationLayerInput, type TextMaterial, codeGlobalName, fontSizeToPixels, normalizeLayerAssetPath } from '../model'

// 代码图层登记的素材：工作区相对路径 → 本地服务 URL，由 ProjectVideo 按当前 props 刷新。
const layerAssets: Record<string, string> = {}
// 离线包里的 Google 字体面：importName → 该族的全部 FontFace 描述，由 ProjectVideo 按当前 props 刷新。
const registryFonts: Record<string, RegistryFontFace[]> = {}
// @fontsource/<包名> 的 CSS 导入：包名 → 该包的字体面，注册时用组件 CSS 里写的族名。
const registryFontPackages: Record<string, RegistryFontFace[]> = {}

const FALLBACK_FAMILY = 'VectCutProjectCJK'

const googleFontLoads = new Map<string, Promise<void>>()

/** 组件在模块顶层 loadFont()：按族名注册离线包里的字体面，没随包的族直接退回兜底字体，绝不联网。 */
function loadGoogleFont(family: string, faces: RegistryFontFace[]): Promise<void> {
  const existing = googleFontLoads.get(family)
  if (existing) return existing
  if (!faces.length || typeof FontFace === 'undefined') return Promise.resolve()
  const handle = delayRender(`Loading bundled Google font ${family}`)
  // 预览页的 settleAt 要等字体到位才截图，和代码图层一样登记到加载表里。
  const registry = ((window as unknown as Record<string, any>).__vectcutCodeLoads ??= []) as { done: boolean; promise: Promise<void>; resolve?: () => void }[]
  const entry: { done: boolean; promise: Promise<void>; resolve?: () => void } = { done: false, promise: Promise.resolve() }
  entry.promise = new Promise<void>((resolve) => { entry.resolve = resolve })
  registry.push(entry)
  const pending = Promise.all(faces.map(async (face) => {
    const descriptors: FontFaceDescriptors = { weight: face.weight, style: face.style }
    if (face.stretch) descriptors.stretch = face.stretch
    if (face.unicodeRange) descriptors.unicodeRange = face.unicodeRange
    document.fonts.add(await new FontFace(family, `url(${face.src}) format('woff2')`, descriptors).load())
  }))
    .then(() => undefined)
    .catch((error) => { console.warn('[VectCutProject] bundled Google font failed', family, error) })
    .finally(() => {
      entry.done = true
      entry.resolve?.()
      continueRender(handle)
    })
  googleFontLoads.set(family, pending)
  return pending
}

// 代码图层编译产物通过 window 桥接拿 React/remotion，保证与合成共用同一实例（hooks 才有效）。
// remotion 整个命名空间都挂出去：remocn 组件和它依赖的 @remotion/* 包会用到 interpolateColors、
// Interactive、useDelayRender、useRemotionEnvironment 这些桥接最初没带的 API。
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__vectcutProjectBridge = {
    react: React,
    remotion: {
      ...Remotion,
      // 组件里的 staticFile 只能指向已登记素材或离线包里的模板图，否则会落到 bundle 的 public 目录变成 404。
      staticFile: (value: string) => {
        const url = layerAssets[normalizeLayerAssetPath(value)]
        if (!url) throw new Error(`代码图层素材未登记：${value}（先在 add_code_layer 的 assets 里登记）`)
        return url
      }
    },
    asset: (value: string) => {
      const url = layerAssets[normalizeLayerAssetPath(value)]
      if (!url) throw new Error(`代码图层素材未登记：${value}（先在 add_code_layer 的 assets 里登记）`)
      return url
    },
    googleFont: (name: string) => {
      const family = `VectCutGoogleFont-${name}`
      const pending = loadGoogleFont(family, registryFonts[name] ?? [])
      // 与 @remotion/google-fonts 的返回形状一致：waitUntilDone 是函数，组件会直接调用它。
      return {
        fontFamily: `'${family}', '${FALLBACK_FAMILY}'`,
        fonts: {},
        unicodeRanges: {},
        waitUntilDone: () => pending
      }
    },
    // @fontsource/<包名>/*.css 在图层里只剩副作用：按包名把离线包里的字体面注册成组件 CSS 写的那一族。
    fontsource: (pkg: string) => {
      const faces = registryFontPackages[pkg] ?? []
      const family = faces[0]?.family
      if (family) void loadGoogleFont(family, faces)
    }
  }
}

const PREMOUNT_SECONDS = 1
const fontLoads = new Map<string, Promise<void>>()

// 字体门：字体没到位时合成只画黑底，截图/录屏必须等它，否则抓到纯黑帧。
const fontGate: { done: boolean; promise: Promise<void>; resolve?: () => void } = { done: false, promise: Promise.resolve() }
fontGate.promise = new Promise<void>((resolve) => { fontGate.resolve = resolve })
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__vectcutProjectFontGate = fontGate
}

function loadOnce(key: string, family: string, url: string): Promise<void> {
  let ready = fontLoads.get(key)
  if (!ready) {
    ready = loadFont({ family, url, weight: '400' })
    fontLoads.set(key, ready)
  }
  return ready
}

function ensureFont(id: string, src: string | undefined, fallbackUrl: string) {
  const fallback = loadOnce(`fallback:${fallbackUrl}`, FALLBACK_FAMILY, fallbackUrl)
  if (!src) return fallback
  return Promise.all([fallback, loadOnce(`${id}:${src}`, `VectCutProject-${id}`, src)]).then(() => undefined)
}

const number = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/**
 * 片段的帧窗口只从绝对边界取整：终点用 start+duration 推，而不是把 duration 单独取整。
 * 相接两段（start_B = start_A + duration_A）因此必然首尾相接，不会留出一帧黑底或重叠一帧。
 */
export function segmentFrameWindow(segment: Segment, fps: number) {
  const { start, duration } = segment.target_timerange
  const from = Math.round(start / 1_000_000 * fps)
  const to = Math.max(from + 1, Math.round((start + duration) / 1_000_000 * fps))
  return { from, durationInFrames: to - from }
}

/** 关键帧只支持单值线性插值，与画布预览的约定一致。 */
function sampleKeyframes(segment: Segment, localUs: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const group of segment.common_keyframes ?? []) {
    const list = group.keyframe_list ?? []
    if (!list.length) continue
    if (localUs <= list[0].time_offset) { out[group.property_type] = list[0].values[0]; continue }
    const last = list[list.length - 1]
    if (localUs >= last.time_offset) { out[group.property_type] = last.values[0]; continue }
    for (let i = 1; i < list.length; i++) {
      if (localUs <= list[i].time_offset) {
        const previous = list[i - 1]
        const span = list[i].time_offset - previous.time_offset
        const ratio = span > 0 ? (localUs - previous.time_offset) / span : 0
        out[group.property_type] = previous.values[0] + (list[i].values[0] - previous.values[0]) * ratio
        break
      }
    }
  }
  return out
}

const rgbToCss = (color: unknown, fallback: string): string => {
  if (!Array.isArray(color) || color.length < 3) return fallback
  return `rgb(${color.slice(0, 3).map((channel) => Math.round(Math.min(1, Math.max(0, Number(channel))) * 255)).join(',')})`
}

const TextLayer: React.FC<{ material: TextMaterial; width: number; height: number; fontFamily: string }> = ({ material, width, height, fontFamily }) => {
  const parsed = useMemo(() => {
    try { return JSON.parse(material.content) as { text?: string; styles?: Record<string, any>[] } } catch { return { text: '', styles: [] } }
  }, [material.content])
  const text = parsed.text ?? ''
  const styles = Array.isArray(parsed.styles) ? parsed.styles : []
  const base = styles[0] ?? {}
  const basePx = fontSizeToPixels(material.font_size, width, height)
  const letterSpacing = number(material.letter_spacing, 0) / 0.05 * (75 / 55)
  const lineSpacing = (number(material.line_spacing, 0.02) - 0.02) / 0.05 * 1.9
  const vertical = material.typesetting === 1
  const align = material.alignment === 0 ? 'left' : material.alignment === 2 ? 'right' : 'center'

  const runs = useMemo(() => {
    const boundaries = new Set<number>([0, text.length])
    for (const style of styles.slice(1)) {
      const range = style.range
      if (Array.isArray(range)) { boundaries.add(Number(range[0])); boundaries.add(Number(range[1])) }
    }
    const points = [...boundaries].filter((point) => Number.isInteger(point) && point >= 0 && point <= text.length).sort((a, b) => a - b)
    return points.slice(0, -1).map((start, index) => {
      const end = points[index + 1]
      const override = styles.slice(1).find((style) => Array.isArray(style.range) && Number(style.range[0]) <= start && Number(style.range[1]) >= end)
      const style = override ?? base
      const solid = style.fill?.content?.solid ?? {}
      const stroke = Array.isArray(style.strokes) ? style.strokes[0] : undefined
      const px = override ? number(override.size, basePx) * (120 / 95) : basePx
      const borderWidth = stroke ? number(stroke.width, 0) * 500 : 0
      return {
        key: `${start}-${end}`,
        text: text.slice(start, end),
        px,
        color: rgbToCss(solid.color, '#FFFFFF'),
        alpha: number(solid.alpha, 1),
        bold: style.bold === true,
        italic: style.italic === true,
        underline: style.underline === true,
        stroke: borderWidth > 0 ? `${(borderWidth * px) / 500}px ${rgbToCss(stroke?.content?.solid?.color, '#000000')}` : undefined
      }
    })
  }, [text, styles, base, basePx])

  const shadow = material.has_shadow
    ? (() => {
      const angle = (number(material.shadow_angle, -45) * Math.PI) / 180
      const distance = number(material.shadow_distance, 5)
      const blur = (number(material.shadow_smoothing, 0.45) / 100) * basePx
      return `${Math.cos(angle) * distance}px ${-Math.sin(angle) * distance}px ${blur}px ${material.shadow_color}`
    })()
    : undefined

  const background = material.background_alpha > 0
    ? { backgroundColor: material.background_color, opacity: material.background_alpha, borderRadius: material.background_round_radius * basePx, padding: `${basePx * material.background_height}px ${basePx * material.background_width}px` }
    : undefined

  return <div style={{
    fontFamily,
    textAlign: align as React.CSSProperties['textAlign'],
    writingMode: vertical ? 'vertical-rl' : undefined,
    letterSpacing,
    lineHeight: `${basePx * 1.2 + lineSpacing}px`,
    whiteSpace: 'pre-wrap',
    textShadow: shadow,
    ...background
  }}>
    {runs.map((run) => <span key={run.key} style={{
      fontSize: run.px,
      color: run.color,
      opacity: run.alpha,
      fontWeight: run.bold ? 700 : 400,
      fontStyle: run.italic ? 'italic' : undefined,
      textDecoration: run.underline ? 'underline' : undefined,
      WebkitTextStroke: run.stroke,
      paintOrder: 'stroke fill'
    }}>{run.text}</span>)}
  </div>
}

const SegmentLayer: React.FC<{ segment: Segment; project: Project; props: ProjectRenderProps; timeUs: number; fontFamily: (id: string) => string }> = ({ segment, project, props, timeUs, fontFamily }) => {
  const { width, height, fps } = props
  const localUs = timeUs - segment.target_timerange.start
  const keyframes = sampleKeyframes(segment, localUs)
  const clip = segment.clip
  const dx = number(keyframes.position_x, clip.transform.x) * width / 2
  const dy = -number(keyframes.position_y, clip.transform.y) * height / 2
  const scaleX = number(keyframes.scale_x, clip.scale.x) * (clip.flip.horizontal ? -1 : 1)
  const scaleY = number(keyframes.scale_y, clip.scale.y) * (clip.flip.vertical ? -1 : 1)
  const rotation = number(keyframes.rotation, clip.rotation)
  const alpha = number(keyframes.alpha, clip.alpha)
  const material = [...project.materials.videos, ...project.materials.audios, ...project.materials.texts].find((item) => item.id === segment.material_id)
  if (!material) return null
  const src = props.assets[segment.material_id]

  const wrapper: React.CSSProperties = {
    transform: `translate(${dx}px, ${dy}px) rotate(${rotation}deg) scale(${scaleX}, ${scaleY})`,
    transformOrigin: 'center center',
    opacity: alpha
  }

  if (material.type === 'text') {
    return <AbsoluteFill style={{ ...wrapper, alignItems: 'center', justifyContent: 'center', display: 'flex' }}>
      <TextLayer material={material as TextMaterial} width={width} height={height} fontFamily={fontFamily((material as TextMaterial).font_id)} />
    </AbsoluteFill>
  }
  if (!src) return null
  const sourceStartFrame = Math.round(segment.source_timerange.start / 1_000_000 * fps)
  if (material.type === 'photo') {
    return <AbsoluteFill style={wrapper}>
      <Img src={src} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
    </AbsoluteFill>
  }
  return <AbsoluteFill style={wrapper}>
    {/* useWebAudioApi 是预览录屏的前提：只有走 WebAudio，声音才会汇到总增益节点供录屏分流。 */}
    <OffthreadVideo
      src={src}
      startFrom={sourceStartFrame}
      playbackRate={segment.speed}
      volume={segment.volume * (props.monitorVolume ?? 1)}
      useWebAudioApi
      style={{ width: '100%', height: '100%', objectFit: 'contain' }}
    />
  </AbsoluteFill>
}

/** 字幕动画图层：与 caption-templates 共用同一套绘制，预览和成片都现场画字，不烧中间视频。 */
const CaptionSegmentLayer: React.FC<{ segment: Segment; layer: CaptionLayerInput; fontSrc: string | undefined; fallbackFont: string; props: ProjectRenderProps; timeUs: number }> = ({ segment, layer, fontSrc, fallbackFont, props, timeUs }) => {
  const { width, height, fps } = props
  const localUs = timeUs - segment.target_timerange.start
  const keyframes = sampleKeyframes(segment, localUs)
  const clip = segment.clip
  const dx = number(keyframes.position_x, clip.transform.x) * width / 2
  const dy = -number(keyframes.position_y, clip.transform.y) * height / 2
  const scaleX = number(keyframes.scale_x, clip.scale.x) * (clip.flip.horizontal ? -1 : 1)
  const scaleY = number(keyframes.scale_y, clip.scale.y) * (clip.flip.vertical ? -1 : 1)
  const { durationInFrames } = segmentFrameWindow(segment, fps)
  if (!fontSrc || !fallbackFont) return null
  return <AbsoluteFill style={{
    transform: `translate(${dx}px, ${dy}px) rotate(${number(keyframes.rotation, clip.rotation)}deg) scale(${scaleX}, ${scaleY})`,
    transformOrigin: 'center center',
    opacity: number(keyframes.alpha, clip.alpha)
  }}>
    <CaptionLayer
      templateId={layer.templateId}
      pages={layer.pages}
      style={layer.style}
      font={{ id: layer.fontId, src: fontSrc }}
      fallbackFontSrc={fallbackFont}
      width={width}
      height={height}
      fps={fps}
      durationInFrames={durationInFrames}
    />
  </AbsoluteFill>
}

/** 文字动画图层：与 text-animation 合成共用同一套绘制，预览和成片都现场画字，不烧中间视频。 */
const TextAnimationSegmentLayer: React.FC<{ segment: Segment; layer: TextAnimationLayerInput; fontSrc: string | undefined; fallbackFont: string; props: ProjectRenderProps; timeUs: number }> = ({ segment, layer, fontSrc, fallbackFont, props, timeUs }) => {
  const { width, height, fps } = props
  const localUs = timeUs - segment.target_timerange.start
  const keyframes = sampleKeyframes(segment, localUs)
  const clip = segment.clip
  const dx = number(keyframes.position_x, clip.transform.x) * width / 2
  const dy = -number(keyframes.position_y, clip.transform.y) * height / 2
  const scaleX = number(keyframes.scale_x, clip.scale.x) * (clip.flip.horizontal ? -1 : 1)
  const scaleY = number(keyframes.scale_y, clip.scale.y) * (clip.flip.vertical ? -1 : 1)
  if (!fontSrc || !fallbackFont) return null
  return <AbsoluteFill style={{
    transform: `translate(${dx}px, ${dy}px) rotate(${number(keyframes.rotation, clip.rotation)}deg) scale(${scaleX}, ${scaleY})`,
    transformOrigin: 'center center',
    opacity: number(keyframes.alpha, clip.alpha)
  }}>
    <TextAnimationLayer
      segments={layer.segments}
      style={layer.style}
      font={{ id: layer.fontId, src: fontSrc }}
      fallbackFontSrc={fallbackFont}
      width={width}
      height={height}
      fps={fps}
    />
  </AbsoluteFill>
}

/** 代码动效图层：加载主进程编译好的 IIFE，live 渲染默认导出的组件；加载失败画醒目占位，不静默丢图层。 */
const CodeLayer: React.FC<{ segment: Segment; material: CodeMaterial; url: string; fps: number }> = ({ segment, material, url, fps }) => {
  const frame = useCurrentFrame()
  const [component, setComponent] = useState<React.ComponentType<Record<string, unknown>> | null>(null)
  const [error, setError] = useState('')
  const [handle] = useState(() => delayRender('Loading code layer'))
  const settled = useRef(false)
  const finish = (message?: string) => {
    if (settled.current) return
    settled.current = true
    if (message) {
      console.error('[VectCutProject] code layer failed', material.id, message)
      setError(message)
    }
    continueRender(handle)
  }

  useEffect(() => {
    // 登记加载状态：guest 的 settleAt 要等代码图层到位才截图，否则截到加载前的旧帧。
    const registry = ((window as unknown as Record<string, any>).__vectcutCodeLoads ??= []) as { done: boolean; promise: Promise<void>; resolve?: () => void }[]
    const entry: { done: boolean; promise: Promise<void>; resolve?: () => void } = { done: false, promise: Promise.resolve() }
    entry.promise = new Promise<void>((resolve) => { entry.resolve = resolve })
    registry.push(entry)
    const release = () => {
      entry.done = true
      entry.resolve?.()
    }
    const script = document.createElement('script')
    script.src = url
    script.onload = () => {
      const exported = (window as unknown as Record<string, any>)[codeGlobalName(material.id)]
      const Candidate = exported?.default ?? exported
      if (typeof Candidate !== 'function') {
        finish('代码图层没有默认导出组件')
        release()
        return
      }
      setComponent(() => Candidate)
      finish()
      release()
    }
    script.onerror = () => {
      finish('代码图层脚本加载失败')
      release()
    }
    document.head.appendChild(script)
    return () => {
      script.remove()
      finish()
      release()
    }
  }, [url, material.id])

  if (error) {
    return <AbsoluteFill style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FF00FF' }}>
      <div style={{ color: '#FFFFFF', fontSize: 28, fontFamily: 'sans-serif', padding: 24, textAlign: 'center' }}>代码图层加载失败：{error}</div>
    </AbsoluteFill>
  }
  if (!component) return null
  const Component = component
  const localUs = (frame / fps) * 1_000_000
  const keyframes = sampleKeyframes(segment, localUs)
  const clip = segment.clip
  const dx = number(keyframes.position_x, clip.transform.x) * 50
  const dy = -number(keyframes.position_y, clip.transform.y) * 50
  const scaleX = number(keyframes.scale_x, clip.scale.x)
  const scaleY = number(keyframes.scale_y, clip.scale.y)
  return <AbsoluteFill style={{
    transform: `translate(${dx}%, ${dy}%) rotate(${number(keyframes.rotation, clip.rotation)}deg) scale(${scaleX}, ${scaleY})`,
    transformOrigin: 'center center',
    opacity: number(keyframes.alpha, clip.alpha)
  }}>
    <Component {...(material.props ?? {})} />
  </AbsoluteFill>
}

export const ProjectVideo: React.FC<ProjectRenderProps> = (props) => {
  const { project, width, height, fps } = props
  // 代码图层是异步加载后才渲染的，这里刷新登记表即可，asset() 读到的就是当前工程的素材。
  for (const key of Object.keys(layerAssets)) delete layerAssets[key]
  Object.assign(layerAssets, props.layerAssets ?? {})
  for (const key of Object.keys(registryFonts)) delete registryFonts[key]
  for (const key of Object.keys(registryFontPackages)) delete registryFontPackages[key]
  for (const face of props.registryFonts ?? []) {
    ;(registryFonts[face.importName] ??= []).push(face)
    if (face.fontsource) (registryFontPackages[face.fontsource] ??= []).push(face)
  }
  const frame = useCurrentFrame()
  const timeUs = (frame / fps) * 1_000_000
  const [handle] = useState(() => delayRender('Loading bundled project fonts'))
  const first = useRef(true)
  const [ready, setReady] = useState(false)
  const fontIds = useMemo(() => [...new Set(project.materials.texts.map((item) => item.font_id))], [project.materials.texts])

  useEffect(() => {
    const current = first.current ? handle : delayRender('Loading project font')
    first.current = false
    let mounted = true
    Promise.all(fontIds.map((id) => ensureFont(id, props.fonts[id], props.fallbackFont)))
      .then(() => {
        if (mounted) setReady(true)
        fontGate.done = true
        fontGate.resolve?.()
        continueRender(current)
      })
      .catch(cancelRender)
    return () => { mounted = false; continueRender(current) }
  }, [handle, fontIds, props.fonts, props.fallbackFont])

  const fontFamily = (id: string) => `VectCutProject-${id}, ${FALLBACK_FAMILY}`
  // 切点黑屏的来源：片段到点才挂载，<video> 还在加载和 seek 时底下就是黑底。
  // premountFor 让下一段提前挂载并冻结在首帧（opacity 0），切过去时画面已经就位。
  // 挂载判断必须和 Sequence 用同一套帧窗口，否则会漏挂 Sequence 本来要画的那一帧。
  const premountFrames = Math.round(fps * PREMOUNT_SECONDS)
  const active = (segment: Segment) => {
    const { from, durationInFrames } = segmentFrameWindow(segment, fps)
    return frame >= from - premountFrames && frame < from + durationInFrames
  }
  // render_index 越大越接近前景；同层保持轨道数组顺序，绘制结果才稳定。
  const layers = project.tracks
    .flatMap((track, trackIndex) => track.segments.filter(active).map((segment) => ({ track, trackIndex, segment })))
    .sort((a, b) => a.segment.render_index - b.segment.render_index || a.trackIndex - b.trackIndex)

  return <AbsoluteFill style={{ backgroundColor: '#000000' }}>
    {ready ? layers.map(({ track, segment }) => {
      // startFrom 是相对当前帧的偏移：片段必须包在 Sequence 里，否则素材会按「源起点 + 全局时间」播放，
      // 多片段工程会整体错位（字幕对不上画面、越界后黑屏/静音）。
      const { from, durationInFrames } = segmentFrameWindow(segment, fps)
      if (track.type === 'caption') {
        const layer = props.captions?.[segment.material_id]
        if (!layer) return null
        return <Sequence key={segment.id} from={from} durationInFrames={durationInFrames} layout="none">
          <CaptionSegmentLayer
            segment={segment}
            layer={layer}
            fontSrc={props.captionFonts?.[layer.fontId]}
            fallbackFont={props.fallbackFont}
            props={props}
            timeUs={timeUs}
          />
        </Sequence>
      }
      if (track.type === 'text-animation') {
        const layer = props.textAnimations?.[segment.material_id]
        if (!layer) return null
        return <Sequence key={segment.id} from={from} durationInFrames={durationInFrames} layout="none">
          <TextAnimationSegmentLayer
            segment={segment}
            layer={layer}
            fontSrc={props.textAnimationFonts?.[layer.fontId]}
            fallbackFont={props.fallbackFont}
            props={props}
            timeUs={timeUs}
          />
        </Sequence>
      }
      if (track.type === 'code') {
        const material = project.materials.codes.find((item) => item.id === segment.material_id)
        const url = props.codes[segment.material_id]
        if (!material || !url) return null
        return <Sequence key={segment.id} from={from} durationInFrames={durationInFrames} layout="none">
          <CodeLayer segment={segment} material={material} url={url} fps={fps} />
        </Sequence>
      }
      if (track.type === 'audio') {
        const src = props.assets[segment.material_id]
        if (!src) return null
        return <Sequence key={segment.id} from={from} durationInFrames={durationInFrames} premountFor={premountFrames}>
          <Audio
            src={src}
            startFrom={Math.round(segment.source_timerange.start / 1_000_000 * fps)}
            playbackRate={segment.speed}
            volume={segment.volume * (props.monitorVolume ?? 1)}
            useWebAudioApi
          />
        </Sequence>
      }
      return <Sequence key={segment.id} from={from} durationInFrames={durationInFrames} premountFor={premountFrames}>
        <SegmentLayer segment={segment} project={project} props={props} timeUs={timeUs} fontFamily={fontFamily} />
      </Sequence>
    }) : null}
  </AbsoluteFill>
}