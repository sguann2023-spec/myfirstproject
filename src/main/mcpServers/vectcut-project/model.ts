import type { TemplateId } from '../caption-templates/catalog'
import type { CaptionPage, CaptionStyle, Cue } from '../caption-templates/model'
import type { MediaAnimations } from '../media-animations/model'
import type { TextSegment, TextStyle } from '../text-animations/types'
import type { TitleSlot } from '../title-templates/types'
import type { VideoEffect } from '../video-effects/model'
import type { VideoTransition } from '../video-transitions/model'

export const MICROSECONDS = 1_000_000
export const DEFAULT_PROJECT_ID = 'default'

export type TimeRange = { start: number; duration: number }
export type Clip = {
  alpha: number
  rotation: number
  scale: { x: number; y: number }
  transform: { x: number; y: number }
  flip: { horizontal: boolean; vertical: boolean }
}
export type KeyframeGroup = {
  id: string
  property_type: string
  keyframe_list: { id: string; time_offset: number; values: [number]; curveType: 'Line' }[]
}
export type Segment = {
  id: string
  material_id: string
  source_timerange: TimeRange
  target_timerange: TimeRange
  clip: Clip
  volume: number
  speed: number
  render_index: number
  track_render_index: number
  common_keyframes: KeyframeGroup[]
  extra_material_refs: string[]
  media_animations?: MediaAnimations
  video_effects?: VideoEffect[]
  transition_in?: VideoTransition
}
export type TrackType = 'video' | 'audio' | 'text' | 'code' | 'caption' | 'text-animation'
export type Track = { id: string; type: TrackType; name: string; attribute: 0; flag: 0; render_index: number; segments: Segment[] }
export type MediaMaterial = {
  id: string
  type: 'video' | 'photo' | 'music' | 'sound'
  path: string
  duration: number
  width?: number
  height?: number
  name?: string
}
export type TextMaterial = {
  id: string
  type: 'text'
  content: string
  font_size: number
  font_id: string
  letter_spacing: number
  line_spacing: number
  alignment: number
  typesetting: number
  background_style: number
  background_color: string
  background_alpha: number
  background_round_radius: number
  background_height: number
  background_width: number
  background_horizontal_offset: number
  background_vertical_offset: number
  has_shadow: boolean
  shadow_color: string
  shadow_alpha: number
  shadow_angle: number
  shadow_distance: number
  shadow_smoothing: number
  global_alpha: number
}
export type CodeMaterial = {
  id: string
  type: 'code'
  code: string
  name: string
  props?: Record<string, unknown>
  /** 代码图层引用的工作区素材（工作区相对路径）：渲染时由本地服务提供，代码里用 asset() 取 URL。 */
  assets?: string[]
  /** 用 add_code_layer 的 component 装进来的 remocn 组件名；改 props 只需要改工程，不用重新编译。 */
  component?: string
  /** 静态花字注册表 ID；此类图层的 code 为空，由合成直接绘制。 */
  flower_text_preset_id?: string
  /** 静态标题模板注册表 ID；此类图层的 code 为空，由合成直接绘制。 */
  title_template_preset_id?: string
}
export type Project = {
  version: 1
  id: string
  name: string
  canvas_config: { width: number; height: number; ratio: 'original' }
  fps: number
  duration: number
  materials: { videos: MediaMaterial[]; audios: MediaMaterial[]; texts: TextMaterial[]; codes: CodeMaterial[]; captions: CaptionMaterial[]; textAnimations: TextAnimationMaterial[] }
  tracks: Track[]
}

/** 字幕动画图层：模板、样式和逐句时间都留在工程里，预览与成片每次按当前样式重新分页并直接绘制。 */
export type CaptionMaterial = {
  id: string
  type: 'caption'
  name: string
  template_id: TemplateId
  style: CaptionStyle
  /** 相对图层起点的毫秒时间；改文案或时间只改这里，不用重建成片。 */
  cues: Cue[]
}

/** 主进程算好的渲染入参：分页依赖当前样式，渲染端只负责画。 */
export type CaptionLayerInput = {
  templateId: TemplateId
  pages: CaptionPage[]
  style: CaptionStyle
  fontId: string
}

/** 文字动画图层：动画 id、样式和逐句时间都留在工程里，预览与成片每次现场绘制，不烧中间视频。 */
export type TextAnimationMaterial = {
  id: string
  type: 'text-animation'
  name: string
  /** 全局相位：in / loop / out 各一个动画 id 或缺省。 */
  animations: TextSegment['animations']
  style: TextStyle
  /** 相对图层起点的毫秒时间；改文案或时间只改这里，不用重建成片。 */
  cues: TextSegment[]
}

export type TextAnimationLayerInput = {
  segments: TextSegment[]
  style: TextStyle
  fontId: string
}

/** remocn 组件用到的 Google 字体面：importName 决定桥接族名，fontsource 非空时还要按 family 注册成组件 CSS 里写的族名；src 在 buildProps 里是文件键，resolveServedProps 之后是 URL。 */
export type RegistryFontFace = {
  importName: string
  family: string
  fontsource: string | null
  src: string
  style: string
  weight: string
  stretch: string | null
  unicodeRange: string | null
}

export type TitleTemplateFont = NonNullable<TitleSlot['font']>

/** 渲染入参：预览截图与最终成片共用同一 composition，像素只有一处定义。 */
export type ProjectRenderProps = {
  project: Project
  assets: Record<string, string>
  fonts: Record<string, string>
  codes: Record<string, string>
  /** 代码图层登记的素材：工作区相对路径 → 可直接加载的 URL（由本地服务提供）。 */
  layerAssets: Record<string, string>
  /** 离线包里的 Google 字体面，代码图层的 loadFont() 按 importName 取用、@fontsource 导入按包名取用。 */
  registryFonts: RegistryFontFace[]
  /** 字幕动画图层：material_id → 分页与样式。 */
  captions: Record<string, CaptionLayerInput>
  /** 字幕字体：font_id → 可直接加载的 URL（由本地服务提供）。 */
  captionFonts: Record<string, string>
  /** 文字动画图层：material_id → 逐句文案与样式。 */
  textAnimations: Record<string, TextAnimationLayerInput>
  /** 文字动画字体：font_id → 可直接加载的 URL（由本地服务提供）。 */
  textAnimationFonts: Record<string, string>
  /** 花字预设使用的离线宋体；没有使用宋体预设时不加载。 */
  flowerTextSerifFont?: string
  /** 标题模板使用的离线字体；buildProps 中为文件键，服务解析后为 URL。 */
  titleTemplateFonts?: Partial<Record<TitleTemplateFont, string>>
  fallbackFont: string
  width: number
  height: number
  fps: number
  durationInFrames: number
  // 预览监听音量倍乘；录屏期间强制 1，录音响度不跟预览音量走。导出缺省即 1。
  monitorVolume?: number
}

export const us = (seconds: number): number => Math.round(seconds * MICROSECONDS)
export const seconds = (micros: number): number => micros / MICROSECONDS

// 自研渲染的字号换算：剪映的 size 单位没有公开定义，这里显式固定，预览与成片共用。
export const fontSizeToPixels = (size: number, width: number, height: number): number =>
  (size * Math.min(width, height)) / 120
// 画布预览用 size × 120/95 得到像素，镜像时反算，保证两边字号一致。
export const pixelsToCanvasSize = (pixels: number): number => pixels / (120 / 95)

export const newId = (prefix: string): string => `${prefix}-${globalThis.crypto.randomUUID()}`

/** 代码图层编译产物的 IIFE 全局名；合成与编译器共用同一公式。 */
export const codeGlobalName = (id: string): string => `__vectcutCode_${id.replace(/[^a-zA-Z0-9_]/g, '_')}`

/** 登记素材与 asset() 取值共用同一套路径写法，避免 './a/b' 与 'a/b' 对不上。 */
export const normalizeLayerAssetPath = (value: string): string => value.trim().replace(/\\/g, '/').replace(/^\.\//, '')

// 剪映的图层基准：render_index 越大越接近前景，文字永远压在画面之上。
export const TRACK_BASE_RENDER_INDEX: Record<TrackType, number> = { video: 0, audio: 0, text: 15000, caption: 15500, 'text-animation': 15600, code: 16000 }

export const identityClip = (): Clip => ({
  alpha: 1,
  rotation: 0,
  scale: { x: 1, y: 1 },
  transform: { x: 0, y: 0 },
  flip: { horizontal: false, vertical: false }
})

export function emptyProject(id: string, width: number, height: number, fps: number, name: string): Project {
  return {
    version: 1,
    id,
    name,
    canvas_config: { width, height, ratio: 'original' },
    fps,
    duration: 0,
    materials: { videos: [], audios: [], texts: [], codes: [], captions: [], textAnimations: [] },
    tracks: []
  }
}

export function projectDuration(project: Project): number {
  let end = 0
  for (const track of project.tracks) {
    for (const segment of track.segments) {
      end = Math.max(end, segment.target_timerange.start + segment.target_timerange.duration)
    }
  }
  return end
}

/** A cross-clip transition belongs to a real cut, not a gap or an overlap. */
export function isTouchingCut(outgoing: Segment, incoming: Segment): boolean {
  const from = outgoing.target_timerange
  const to = incoming.target_timerange
  return from.duration > 0 && to.duration > 0 && from.start + from.duration === to.start
}

export function findSegment(project: Project, materialId: string): { track: Track; segment: Segment; index: number } | undefined {
  for (const track of project.tracks) {
    const index = track.segments.findIndex((segment) => segment.material_id === materialId)
    if (index >= 0) return { track, segment: track.segments[index], index }
  }
  return undefined
}

export function materialBucket(kind: TrackType): 'videos' | 'audios' | 'texts' | 'codes' | 'captions' | 'textAnimations' {
  return kind === 'video' ? 'videos'
    : kind === 'audio' ? 'audios'
    : kind === 'code' ? 'codes'
    : kind === 'caption' ? 'captions'
    : kind === 'text-animation' ? 'textAnimations'
    : 'texts'
}

export function findMaterial(project: Project, materialId: string): MediaMaterial | TextMaterial | undefined {
  for (const bucket of Object.values(project.materials)) {
    const hit = (bucket as (MediaMaterial | TextMaterial)[]).find((item) => item.id === materialId)
    if (hit) return hit
  }
  return undefined
}

/** 轨道按 name 复用；relative_index 抬高图层，同层时后创建的轨道压在上方。 */
export function resolveTrack(project: Project, type: TrackType, name: string, relativeIndex: number): Track {
  const existing = project.tracks.find((track) => track.type === type && track.name === name)
  if (existing) return existing
  const track: Track = {
    id: newId(type), type, name, attribute: 0, flag: 0,
    render_index: TRACK_BASE_RENDER_INDEX[type] + Math.max(relativeIndex, 0),
    segments: []
  }
  const sameType = project.tracks.filter((item) => item.type === type)
  const last = sameType[sameType.length - 1]
  project.tracks.splice(last ? project.tracks.indexOf(last) + 1 : project.tracks.length, 0, track)
  return track
}

export function dropEmptyTracks(project: Project): void {
  project.tracks = project.tracks.filter((track) => track.segments.length > 0)
}

/** 删除片段后回收不再被引用的素材，避免 project.json 无限增长。 */
export function pruneMaterials(project: Project): void {
  const used = new Set<string>()
  const segments = project.tracks.flatMap((track) => track.segments)
  const segmentIds = new Set(segments.map((segment) => segment.id))
  for (const segment of segments) {
    used.add(segment.material_id)
    // Moves merely invalidate the cut; only removing its source destroys the attachment.
    if (segment.transition_in && !segmentIds.has(segment.transition_in.from_segment_id)) delete segment.transition_in
  }
  for (const key of Object.keys(project.materials) as (keyof Project['materials'])[]) {
    project.materials[key] = (project.materials[key] as { id: string }[]).filter((item) => used.has(item.id)) as never
  }
}