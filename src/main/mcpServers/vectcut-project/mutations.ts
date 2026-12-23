import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { getResourcePath } from '@main/utils'

import { getCaptionTemplate } from '../caption-templates/catalog'
import { resolveCaptionFont } from '../caption-templates/fonts'
import { cueSchema, prepareCaptionPages, resolveCaptionStyle, styleSchema, TEMPLATE_IDS } from '../caption-templates/model'
import type { Cue, TemplateId } from '../caption-templates/model'
import { validatePath } from '../filesystem/types'
import { getFlowerTextPreset, normalizeFlowerTextProps } from '../flower-text/model'
import { published } from '../reviewed-presets'
import { getTextAnimation, resolveSelection } from '../text-animations/catalog'
import type { AnimationId, Selection } from '../text-animations/catalog'
import { cueSchema as textCueSchema, phases, resolveTextStyle, textStyleSchema } from '../text-animations/model'
import type { TextSegment } from '../text-animations/types'
import { getTitleTemplatePreset, normalizeTitleTemplateProps } from '../title-templates/model'

import {
  type Clip,
  type CaptionMaterial,
  type Project,
  type CodeMaterial,
  type MediaMaterial,
  type Segment,
  type TextAnimationMaterial,
  type TextMaterial,
  type Track,
  type TrackType,
  TRACK_BASE_RENDER_INDEX,
  dropEmptyTracks,
  findSegment,
  fontSizeToPixels,
  identityClip,
  newId,
  normalizeLayerAssetPath,
  pixelsToCanvasSize,
  projectDuration,
  pruneMaterials,
  resolveTrack,
  seconds,
  us
} from './store'
import { compileCodeLayer } from './codeLayer'
import { resolveRemocnComponent } from './remocnRegistry'
import type { MediaResolver } from './media'

export type MutationContext = { resolver: MediaResolver; signal?: AbortSignal; workspaceRoot: string }
export type MutationResult = { material_id?: string; material_ids?: string[]; track_name?: string; warnings?: string[]; removed?: number }

export type FlowerTextPresetInput = {
  preset_id: string
  text: string
  start: number
  end?: number
  duration?: number
  x?: number
  y?: number
  size?: number
  name?: string
  track_name?: string
}

export type TitleTemplatePresetInput = {
  preset_id: string
  texts: string[]
  start: number
  end?: number
  duration?: number
  x?: number
  y?: number
  size?: number
  track_name?: string
}

const num = (body: Record<string, unknown>, key: string): number | undefined => {
  const value = body[key]
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`${key} 必须是数字`)
  return parsed
}
const requiredNum = (body: Record<string, unknown>, key: string): number => {
  const value = num(body, key)
  if (value === undefined) throw new Error(`'${key}' is required`)
  return value
}
const str = (body: Record<string, unknown>, key: string): string | undefined => {
  const value = body[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} 必须是字符串`)
  return value.trim() || undefined
}
const bool = (body: Record<string, unknown>, key: string): boolean | undefined => {
  const value = body[key]
  if (value === undefined || value === null) return undefined
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  throw new Error(`${key} 必须是布尔值`)
}
const arr = (body: Record<string, unknown>, key: string): unknown[] | undefined => {
  const value = body[key]
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error(`${key} 必须是数组`)
  return value
}

export const parseColor = (value: string | undefined, fallback: [number, number, number]): [number, number, number] => {
  if (!value) return fallback
  const hex = value.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`颜色必须是 #RRGGBB：${value}`)
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255) as [number, number, number]
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** transform 比例为半画布单位（+Y 向上）；像素输入沿用上游公式 px/画布边长。 */
function applyClip(clip: Clip, body: Record<string, unknown>, width: number, height: number): void {
  const x = num(body, 'transform_x')
  const y = num(body, 'transform_y')
  const xPx = num(body, 'transform_x_px')
  const yPx = num(body, 'transform_y_px')
  if (xPx !== undefined) clip.transform.x = xPx / (width / 2)
  else if (x !== undefined) clip.transform.x = x
  if (yPx !== undefined) clip.transform.y = yPx / (height / 2)
  else if (y !== undefined) clip.transform.y = y
  const scaleX = num(body, 'scale_x')
  const scaleY = num(body, 'scale_y')
  if (scaleX !== undefined) clip.scale.x = scaleX
  if (scaleY !== undefined) clip.scale.y = scaleY
  const rotation = num(body, 'rotation')
  if (rotation !== undefined) clip.rotation = rotation
  const alpha = num(body, 'alpha')
  if (alpha !== undefined) clip.alpha = clamp01(alpha)
  const flip = bool(body, 'flip_horizontal')
  if (flip !== undefined) clip.flip.horizontal = flip
}

function makeSegment(materialId: string, source: { start: number; duration: number }, target: { start: number; duration: number }): Segment {
  return {
    id: `seg-${randomUUID()}`,
    material_id: materialId,
    source_timerange: { start: us(source.start), duration: us(source.duration) },
    target_timerange: { start: us(target.start), duration: us(target.duration) },
    clip: identityClip(),
    volume: 1,
    speed: 1,
    render_index: 0,
    track_render_index: 0,
    common_keyframes: [],
    extra_material_refs: []
  }
}

/** 草稿语义：一条轨道上的片段在时间上不能重叠（pyJianYingDraft 的 SegmentOverlap）。 */
function overlapsTrack(track: Track, segment: Segment, excludeId?: string): boolean {
  const start = segment.target_timerange.start
  const end = start + segment.target_timerange.duration
  return track.segments.some((item) => {
    if (item.id === excludeId) return false
    const itemStart = item.target_timerange.start
    return itemStart < end && start < itemStart + item.target_timerange.duration
  })
}

function pushSegment(project: Project, type: TrackType, body: Record<string, unknown>, segment: Segment, defaultTrack: string): string {
  const explicit = str(body, 'track_name')
  let name = explicit ?? defaultTrack
  let track = resolveTrack(project, type, name, num(body, 'relative_index') ?? 0)
  if (overlapsTrack(track, segment)) {
    if (explicit) throw new Error(`轨道 ${name} 在该时间段已有片段，同轨片段不能重叠：换 track_name 或改时间`)
    // 没指定轨道时自动让位：先找同类型空闲轨道，都没有就新建一条压在上面。
    const lanes = project.tracks.filter((item) => item.type === type)
    const free = lanes.find((item) => !overlapsTrack(item, segment))
    if (free) {
      track = free
      name = free.name
    } else {
      const above = lanes.reduce((max, item) => Math.max(max, item.render_index - TRACK_BASE_RENDER_INDEX[type]), 0) + 1
      name = `${defaultTrack}_${above + 1}`
      track = resolveTrack(project, type, name, above)
    }
  }
  segment.render_index = track.render_index
  segment.track_render_index = 0
  track.segments.push(segment)
  track.segments.sort((a, b) => a.target_timerange.start - b.target_timerange.start)
  return name
}

function addMediaMaterial(project: Project, bucket: 'videos' | 'audios', material: MediaMaterial): void {
  project.materials[bucket].push(material)
}

async function mediaTiming(body: Record<string, unknown>, file: string, context: MutationContext) {
  const info = await context.resolver.probe(file, context.signal)
  if (!info.duration) throw new Error(`无法读取媒体时长：${file}`)
  const speed = num(body, 'speed') ?? 1
  if (speed <= 0 || speed > 100) throw new Error('speed 必须在 (0, 100] 内')
  const start = num(body, 'start') ?? 0
  if (start < 0) throw new Error('start 不能为负')
  const end = num(body, 'end')
  const duration = num(body, 'duration')
  let sourceDuration: number
  if (end !== undefined) {
    if (end <= start) throw new Error('end 必须大于 start')
    sourceDuration = end - start
  } else if (duration !== undefined) {
    if (duration <= 0) throw new Error('duration 必须大于 0')
    sourceDuration = duration * speed
  } else {
    sourceDuration = info.duration - start
  }
  if (sourceDuration <= 0) throw new Error('源区间为空：start 已超出媒体时长')
  if (start + sourceDuration > info.duration + 0.05) {
    throw new Error(`源区间超出媒体时长 ${info.duration.toFixed(3)}s`)
  }
  return { info, speed, sourceStart: start, sourceDuration, targetStart: num(body, 'target_start') ?? 0, targetDuration: sourceDuration / speed }
}

async function addVideoLike(project: Project, body: Record<string, unknown>, context: MutationContext, kind: 'video' | 'image'): Promise<MutationResult> {
  const urlKey = kind === 'video' ? 'video_url' : 'image_url'
  const file = await context.resolver.resolve(str(body, urlKey), kind)
  const { width, height } = project.canvas_config
  const materialId = `mat-${randomUUID()}`
  let segment: Segment
  if (kind === 'image') {
    // 图片没有源时间轴：start/end 直接是时间线区间（与上游 add_image 一致）。
    const start = num(body, 'start') ?? 0
    const end = requiredNum(body, 'end')
    if (end <= start) throw new Error('end 必须大于 start')
    const info = await context.resolver.probeImage(file)
    addMediaMaterial(project, 'videos', { id: materialId, type: 'photo', path: file, duration: us(end - start), width: info.width, height: info.height })
    segment = makeSegment(materialId, { start: 0, duration: end - start }, { start, duration: end - start })
  } else {
    const timing = await mediaTiming(body, file, context)
    addMediaMaterial(project, 'videos', { id: materialId, type: 'video', path: file, duration: us(timing.info.duration), width: timing.info.width, height: timing.info.height })
    segment = makeSegment(materialId, { start: timing.sourceStart, duration: timing.sourceDuration }, { start: timing.targetStart, duration: timing.targetDuration })
    segment.speed = timing.speed
    segment.volume = num(body, 'volume') ?? 1
  }
  applyClip(segment.clip, body, width, height)
  const trackName = pushSegment(project, 'video', body, segment, kind === 'video' ? 'video_main' : 'image_main')
  return { material_id: materialId, track_name: trackName }
}

async function addAudio(project: Project, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const file = await context.resolver.resolve(str(body, 'audio_url'), 'audio')
  const timing = await mediaTiming(body, file, context)
  const materialId = `mat-${randomUUID()}`
  addMediaMaterial(project, 'audios', { id: materialId, type: 'music', path: file, duration: us(timing.info.duration) })
  const segment = makeSegment(materialId, { start: timing.sourceStart, duration: timing.sourceDuration }, { start: timing.targetStart, duration: timing.targetDuration })
  segment.speed = timing.speed
  segment.volume = num(body, 'volume') ?? 1
  const trackName = pushSegment(project, 'audio', body, segment, 'audio_main')
  return { material_id: materialId, track_name: trackName }
}

type StyleRange = { start: number; end: number; size?: number; color?: string; bold?: boolean; italic?: boolean; underline?: boolean; border_width?: number; border_color?: string }

function readStyleRanges(body: Record<string, unknown>, text: string): StyleRange[] {
  const raw = arr(body, 'text_styles')
  if (!raw) return []
  return raw.map((entry) => {
    // modify_text 的 text_styles 是 JSON 字符串数组，add_text 是对象数组：两种都接受。
    const value = typeof entry === 'string' ? JSON.parse(entry) : entry
    if (!value || typeof value !== 'object') throw new Error('text_styles 每项必须是对象或其 JSON 字符串')
    const item = value as Record<string, unknown>
    const start = Number(item.start ?? 0)
    const end = Number(item.end ?? text.length)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || start >= end) {
      throw new Error(`text_styles 区间非法：[${start}, ${end})，文本长度 ${text.length}`)
    }
    return {
      start,
      end,
      size: item.size === undefined ? undefined : Number(item.size),
      color: typeof item.color === 'string' ? item.color : undefined,
      bold: item.bold === true,
      italic: item.italic === true,
      underline: item.underline === true,
      border_width: item.border_width === undefined ? undefined : Number(item.border_width),
      border_color: typeof item.border_color === 'string' ? item.border_color : undefined
    }
  })
}

function buildTextMaterial(project: Project, body: Record<string, unknown>, text: string, defaults: { fontSize: number; color: string; transformY?: number }): TextMaterial {
  const { width, height } = project.canvas_config
  const fontSize = num(body, 'font_size') ?? defaults.fontSize
  if (fontSize <= 0 || fontSize > 200) throw new Error('font_size 必须在 (0, 200] 内（VectCut 单位，非像素）')
  const color = parseColor(str(body, 'font_color'), parseColor(defaults.color, [1, 1, 1]))
  const alpha = clamp01(num(body, 'font_alpha') ?? 1)
  const borderWidth = num(body, 'border_width') ?? 0
  const borderColor = parseColor(str(body, 'border_color'), [0, 0, 0])
  const borderAlpha = clamp01(num(body, 'border_alpha') ?? 1)
  const shadowEnabled = bool(body, 'shadow_enabled') ?? false
  const ranges = readStyleRanges(body, text)
  const canvasSize = (size: number) => pixelsToCanvasSize(fontSizeToPixels(size, width, height))

  const baseStyle = {
    range: [0, text.length],
    size: canvasSize(fontSize),
    bold: bool(body, 'bold') ?? false,
    italic: bool(body, 'italic') ?? false,
    underline: bool(body, 'underline') ?? false,
    fill: { alpha, content: { render_type: 'solid', solid: { alpha, color } } },
    strokes: borderWidth > 0 ? [{ width: borderWidth / 500, content: { solid: { alpha: borderAlpha, color: borderColor } } }] : [],
    shadows: shadowEnabled ? [{ alpha: clamp01(num(body, 'shadow_alpha') ?? 0.9), color: parseColor(str(body, 'shadow_color'), [0, 0, 0]), angle: num(body, 'shadow_angle') ?? -45, distance: num(body, 'shadow_distance') ?? 5, smoothing: num(body, 'shadow_smoothing') ?? 0.45 }] : []
  }
  const styles: unknown[] = [baseStyle]
  for (const range of ranges) {
    styles.push({
      ...baseStyle,
      range: [range.start, range.end],
      size: range.size === undefined ? baseStyle.size : canvasSize(range.size),
      bold: range.bold ?? baseStyle.bold,
      italic: range.italic ?? baseStyle.italic,
      underline: range.underline ?? baseStyle.underline,
      fill: range.color ? { alpha, content: { render_type: 'solid', solid: { alpha, color: parseColor(range.color, color) } } } : baseStyle.fill,
      strokes: range.border_width !== undefined
        ? (range.border_width > 0 ? [{ width: range.border_width / 500, content: { solid: { alpha: borderAlpha, color: parseColor(range.border_color, borderColor) } } }] : [])
        : baseStyle.strokes
    })
  }

  const vertical = bool(body, 'vertical') ?? false
  const align = num(body, 'align')
  return {
    id: `mat-${randomUUID()}`,
    type: 'text',
    content: JSON.stringify({ text, styles }),
    font_size: fontSize,
    font_id: str(body, 'font') ?? 'noto-sans-cjk-sc',
    letter_spacing: (num(body, 'letter_spacing') ?? 0) * 0.05,
    line_spacing: 0.02 + (num(body, 'line_spacing') ?? 0) * 0.05,
    alignment: align ?? 1,
    typesetting: vertical ? 1 : 0,
    background_style: num(body, 'background_style') ?? 1,
    background_color: str(body, 'background_color') ?? '#000000',
    background_alpha: clamp01(num(body, 'background_alpha') ?? 0),
    background_round_radius: num(body, 'background_round_radius') ?? 0,
    background_height: num(body, 'background_height') ?? 0.14,
    background_width: num(body, 'background_width') ?? 0.14,
    background_horizontal_offset: num(body, 'background_horizontal_offset') ?? 0.5,
    background_vertical_offset: num(body, 'background_vertical_offset') ?? 0.5,
    has_shadow: shadowEnabled,
    shadow_color: str(body, 'shadow_color') ?? '#000000',
    shadow_alpha: clamp01(num(body, 'shadow_alpha') ?? 0.9),
    shadow_angle: num(body, 'shadow_angle') ?? -45,
    shadow_distance: num(body, 'shadow_distance') ?? 5,
    shadow_smoothing: num(body, 'shadow_smoothing') ?? 0.45,
    global_alpha: alpha
  }
}

function addText(project: Project, body: Record<string, unknown>, defaults: { fontSize: number; color: string; transformY?: number }, trackDefault = 'text_main'): MutationResult {
  const text = str(body, 'text')
  if (!text) throw new Error("'text' is required")
  const start = requiredNum(body, 'start')
  const end = requiredNum(body, 'end')
  if (end <= start) throw new Error('end 必须大于 start')
  const material = buildTextMaterial(project, body, text, defaults)
  project.materials.texts.push(material)
  const segment = makeSegment(material.id, { start: 0, duration: end - start }, { start, duration: end - start })
  applyClip(segment.clip, body, project.canvas_config.width, project.canvas_config.height)
  if (defaults.transformY !== undefined && num(body, 'transform_y') === undefined && num(body, 'transform_y_px') === undefined) {
    segment.clip.transform.y = defaults.transformY
  }
  const trackName = pushSegment(project, 'text', body, segment, trackDefault)
  return { material_id: material.id, track_name: trackName }
}

export function parseSrt(input: string): { start: number; end: number; text: string }[] {
  const blocks = input.replace(/\r\n/g, '\n').replace(/^﻿/, '').split(/\n{2,}/)
  const time = (value: string): number => {
    const match = /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(value.trim())
    if (!match) throw new Error(`SRT 时间戳非法：${value}`)
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, '0')) / 1000
  }
  const cues: { start: number; end: number; text: string }[] = []
  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line.trim())
    if (!lines.length) continue
    const timingIndex = lines.findIndex((line) => line.includes('-->'))
    if (timingIndex < 0) continue
    const [rawStart, rawEnd] = lines[timingIndex].split('-->')
    const text = lines.slice(timingIndex + 1).join('\n').trim()
    if (!text) continue
    const start = time(rawStart)
    const end = time(rawEnd)
    if (end <= start) throw new Error('SRT 结束时间必须大于开始时间')
    cues.push({ start, end, text })
  }
  if (!cues.length) throw new Error('SRT 中没有可用字幕条')
  return cues
}

function modifySegment(project: Project, body: Record<string, unknown>, kind: TrackType): MutationResult {
  const materialId = str(body, 'material_id')
  if (!materialId) throw new Error("'material_id' is required")
  const found = findSegment(project, materialId)
  if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
  const { segment, track } = found
  const { width, height } = project.canvas_config
  applyClip(segment.clip, body, width, height)

  const targetStart = num(body, 'target_start')
  if (targetStart !== undefined) segment.target_timerange.start = us(targetStart)
  const speed = num(body, 'speed')
  if (speed !== undefined) {
    if (speed <= 0 || speed > 100) throw new Error('speed 必须在 (0, 100] 内')
    segment.speed = speed
    segment.target_timerange.duration = Math.round(segment.source_timerange.duration / speed)
  }
  const volume = num(body, 'volume')
  if (volume !== undefined) segment.volume = Math.max(0, volume)

  const start = num(body, 'start')
  const end = num(body, 'end')
  const duration = num(body, 'duration')
  if (kind === 'text') {
    if (start !== undefined) segment.target_timerange.start = us(start)
    if (end !== undefined) {
      const secondsStart = segment.target_timerange.start / 1_000_000
      if (end <= secondsStart) throw new Error('end 必须大于 start')
      segment.target_timerange.duration = us(end - secondsStart)
    }
  } else if (start !== undefined || end !== undefined || duration !== undefined) {
    const sourceStart = start ?? segment.source_timerange.start / 1_000_000
    const sourceDuration = end !== undefined ? end - sourceStart : duration !== undefined ? duration * segment.speed : segment.source_timerange.duration / 1_000_000
    if (sourceDuration <= 0) throw new Error('源区间必须为正')
    segment.source_timerange = { start: us(sourceStart), duration: us(sourceDuration) }
    segment.target_timerange.duration = Math.round(us(sourceDuration) / segment.speed)
  }

  const trackName = str(body, 'track_name')
  let name = track.name
  const timingChanged = [targetStart, start, end, duration, speed].some((value) => value !== undefined)
  if (trackName && trackName !== track.name) {
    track.segments.splice(found.index, 1)
    name = pushSegment(project, kind, { ...body, track_name: trackName }, segment, trackName)
    dropEmptyTracks(project)
  } else if (timingChanged && overlapsTrack(track, segment, segment.id)) {
    // 改时间改出重叠时同样让位到空闲轨道，保持同轨不重叠。
    track.segments.splice(found.index, 1)
    name = pushSegment(project, kind, {}, segment, track.name)
    dropEmptyTracks(project)
  }
  return { material_id: materialId, track_name: name }
}

function removeSegment(project: Project, body: Record<string, unknown>): MutationResult {
  const materialId = str(body, 'material_id')
  if (!materialId) throw new Error("'material_id' is required")
  const found = findSegment(project, materialId)
  if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
  found.track.segments.splice(found.index, 1)
  dropEmptyTracks(project)
  pruneMaterials(project)
  return { material_id: materialId }
}

const KEYFRAME_PROPERTIES = new Set(['position_x', 'position_y', 'position_x_px', 'position_y_px', 'rotation', 'scale_x', 'scale_y', 'uniform_scale', 'alpha'])

function addKeyframes(project: Project, body: Record<string, unknown>): MutationResult {
  const materialId = str(body, 'material_id')
  const trackName = str(body, 'track_name')
  let target: Segment | undefined
  if (materialId) target = findSegment(project, materialId)?.segment
  else if (trackName) target = project.tracks.find((track) => track.name === trackName)?.segments[0]
  if (!target) throw new Error('需要 material_id（或 track_name）来定位片段')

  const types = (arr(body, 'property_types') ?? (str(body, 'property_type') ? [str(body, 'property_type')] : [])) as string[]
  const times = (arr(body, 'times') ?? (num(body, 'time') !== undefined ? [num(body, 'time')] : [])) as number[]
  const values = (arr(body, 'values') ?? (num(body, 'value') !== undefined ? [num(body, 'value')] : [])) as number[]
  if (!types.length || types.length !== times.length || types.length !== values.length) {
    throw new Error('property_types、times、values 必须是非空且等长的数组')
  }
  const { width, height } = project.canvas_config
  types.forEach((property, index) => {
    if (!KEYFRAME_PROPERTIES.has(property)) throw new Error(`不支持的关键帧属性：${property}`)
    const time = times[index]
    const value = values[index]
    if (!Number.isFinite(time) || time < 0) throw new Error('关键帧 time 必须是非负秒数')
    if (!Number.isFinite(value)) throw new Error('关键帧 value 必须是数字')
    let normalized = value
    if (property === 'position_x') normalized = value
    else if (property === 'position_y') normalized = value
    else if (property === 'position_x_px') normalized = value / (width / 2)
    else if (property === 'position_y_px') normalized = value / (height / 2)
    else if (property === 'alpha') normalized = clamp01(value)
    const canonical = property.replace(/_px$/, '')
    // uniform_scale 不是渲染器认识的属性，展开成两轴，否则关键帧会被静默忽略。
    const targets = canonical === 'uniform_scale' ? ['scale_x', 'scale_y'] : [canonical]
    for (const type of targets) {
      let group = target!.common_keyframes.find((item) => item.property_type === type)
      if (!group) {
        group = { id: `kf-${randomUUID()}`, property_type: type, keyframe_list: [] }
        target!.common_keyframes.push(group)
      }
      group.keyframe_list.push({ id: `kf-${randomUUID()}`, time_offset: us(time), values: [normalized], curveType: 'Line' })
      group.keyframe_list.sort((a, b) => a.time_offset - b.time_offset)
    }
  })
  return { material_id: target.material_id }
}

/** 删关键帧：property_types 限定属性，times 限定时间；都不传就清空这个片段的全部关键帧。没匹配上就报错并列出现有的，不做静默空删。 */
function removeKeyframes(project: Project, body: Record<string, unknown>): MutationResult {
  const materialId = str(body, 'material_id')
  const trackName = str(body, 'track_name')
  let target: Segment | undefined
  if (materialId) target = findSegment(project, materialId)?.segment
  else if (trackName) target = project.tracks.find((track) => track.name === trackName)?.segments[0]
  if (!target) throw new Error('需要 material_id（或 track_name）来定位片段')

  const requested = (arr(body, 'property_types') ?? (str(body, 'property_type') ? [str(body, 'property_type')] : [])) as string[]
  const types = new Set<string>()
  for (const property of requested) {
    if (!KEYFRAME_PROPERTIES.has(property)) throw new Error(`不支持的关键帧属性：${property}`)
    const canonical = property.replace(/_px$/, '')
    for (const type of canonical === 'uniform_scale' ? ['scale_x', 'scale_y'] : [canonical]) types.add(type)
  }
  const times = (arr(body, 'times') ?? (num(body, 'time') !== undefined ? [num(body, 'time')] : [])) as number[]
  const offsets = new Set<number>()
  for (const time of times) {
    if (!Number.isFinite(time) || time < 0) throw new Error('关键帧 time 必须是非负秒数')
    offsets.add(us(time))
  }

  const existing = target.common_keyframes.map((group) =>
    `${group.property_type}@${group.keyframe_list.map((frame) => seconds(frame.time_offset)).join(',')}`).join(' | ')
  let removed = 0
  for (const group of target.common_keyframes) {
    if (types.size && !types.has(group.property_type)) continue
    const kept = offsets.size ? group.keyframe_list.filter((frame) => !offsets.has(frame.time_offset)) : []
    removed += group.keyframe_list.length - kept.length
    group.keyframe_list = kept
  }
  if (!removed) throw new Error(`没有匹配的关键帧可删；该片段现有关键帧：${existing || '无'}`)
  target.common_keyframes = target.common_keyframes.filter((group) => group.keyframe_list.length)
  return { material_id: target.material_id, removed }
}

function batchArray(body: Record<string, unknown>, key: string, length: number): unknown[] {
  const value = arr(body, key)
  if (!value) throw new Error(`'${key}' is required`)
  if (value.length !== length) throw new Error(`${key} 长度必须与主数组一致（${length}）`)
  return value
}

const rgbToHex = (color: unknown, fallback: string): string => {
  if (!Array.isArray(color) || color.length < 3) return fallback
  return `#${color.slice(0, 3).map((channel) => Math.round(clamp01(Number(channel)) * 255).toString(16).padStart(2, '0')).join('')}`
}

type LooseStyle = Record<string, any>

/** modify_text 只改传入字段：把现有素材反解回 API 形状作为默认值，避免丢样式。 */
function textBodyFromMaterial(project: Project, material: TextMaterial): Record<string, unknown> {
  const parsed = JSON.parse(material.content) as { text: string; styles?: LooseStyle[] }
  const styles = Array.isArray(parsed.styles) ? parsed.styles : []
  const base: LooseStyle = styles[0] ?? {}
  const solid: LooseStyle = base.fill?.content?.solid ?? {}
  const stroke: LooseStyle | undefined = Array.isArray(base.strokes) ? base.strokes[0] : undefined
  const { width, height } = project.canvas_config
  const toUnits = (canvasSize: number) => (canvasSize * (120 / 95) * 120) / Math.min(width, height)
  return {
    text: parsed.text,
    font_size: material.font_size,
    font: material.font_id,
    font_color: rgbToHex(solid.color, '#FFFFFF'),
    font_alpha: material.global_alpha,
    bold: base.bold === true,
    italic: base.italic === true,
    underline: base.underline === true,
    border_width: stroke ? Number(stroke.width) * 500 : 0,
    border_color: rgbToHex(stroke?.content?.solid?.color, '#000000'),
    border_alpha: stroke?.content?.solid?.alpha ?? 1,
    shadow_enabled: material.has_shadow,
    shadow_color: material.shadow_color,
    shadow_alpha: material.shadow_alpha,
    shadow_angle: material.shadow_angle,
    shadow_distance: material.shadow_distance,
    shadow_smoothing: material.shadow_smoothing,
    letter_spacing: material.letter_spacing / 0.05,
    line_spacing: (material.line_spacing - 0.02) / 0.05,
    align: material.alignment,
    vertical: material.typesetting === 1,
    background_style: material.background_style,
    background_color: material.background_color,
    background_alpha: material.background_alpha,
    background_round_radius: material.background_round_radius,
    background_height: material.background_height,
    background_width: material.background_width,
    background_horizontal_offset: material.background_horizontal_offset,
    background_vertical_offset: material.background_vertical_offset,
    text_styles: styles.slice(1).map((style) => ({
      start: style.range?.[0] ?? 0,
      end: style.range?.[1] ?? parsed.text.length,
      size: toUnits(Number(style.size ?? base.size ?? 0)),
      color: rgbToHex(style.fill?.content?.solid?.color, rgbToHex(solid.color, '#FFFFFF')),
      bold: style.bold === true,
      italic: style.italic === true,
      underline: style.underline === true
    }))
  }
}

export async function applyMutation(project: Project, toolName: string, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const { width, height } = project.canvas_config
  const portrait = height > width
  const textDefaults = { fontSize: portrait ? 12 : 5, color: '#FFFFFF' }

  switch (toolName) {
    case 'add_video':
    case 'add_image':
      return addVideoLike(project, body, context, toolName === 'add_video' ? 'video' : 'image')
    case 'add_audio':
      return addAudio(project, body, context)
    case 'add_text':
      return addText(project, body, textDefaults)
    case 'add_subtitle': {
      const srt = str(body, 'srt')
      if (!srt) throw new Error("'srt' is required")
      const content = srt.includes('-->') ? srt : await readSrtFile(srt, context)
      const offset = num(body, 'time_offset') ?? 0
      const cues = parseSrt(content)
      const ids: string[] = []
      for (const cue of cues) {
        const result = addText(project, {
          ...body,
          text: cue.text,
          start: cue.start + offset,
          end: cue.end + offset,
          font_size: num(body, 'font_size') ?? 5,
          font_color: str(body, 'font_color') ?? '#FFFFFF',
          transform_y: num(body, 'transform_y') ?? -0.8
        }, { fontSize: 5, color: '#FFFFFF', transformY: -0.8 }, 'subtitle')
        ids.push(result.material_id!)
      }
      return { material_ids: ids, track_name: 'subtitle' }
    }
    case 'add_batch_video':
    case 'add_batch_image':
    case 'add_batch_audio': {
      const isVideo = toolName === 'add_batch_video'
      const isImage = toolName === 'add_batch_image'
      const urlKey = isVideo ? 'video_urls' : isImage ? 'image_urls' : 'audio_urls'
      const urls = arr(body, urlKey)
      if (!urls?.length) throw new Error(`'${urlKey}' is required`)
      const starts = batchArray(body, 'starts', urls.length)
      const ends = batchArray(body, 'ends', urls.length)
      const targetStarts = isImage ? starts : batchArray(body, 'target_starts', urls.length)
      const targetEnds = isImage ? ends : batchArray(body, 'target_ends', urls.length)
      const durations = isImage ? [] : batchArray(body, 'durations', urls.length)
      const ids: string[] = []
      for (let index = 0; index < urls.length; index++) {
        const entry: Record<string, unknown> = {
          ...body,
          [isVideo ? 'video_url' : isImage ? 'image_url' : 'audio_url']: urls[index],
          start: starts[index],
          end: ends[index],
          target_start: targetStarts[index]
        }
        if (!isImage) {
          const targetDuration = Number(targetEnds[index]) - Number(targetStarts[index])
          if (!(targetDuration > 0)) throw new Error(`第 ${index} 项 target_ends 必须大于 target_starts`)
          entry.duration = durations[index] ?? targetDuration
          delete entry.end
        }
        const single = isVideo ? 'add_video' : isImage ? 'add_image' : 'add_audio'
        const result = await applyMutation(project, single, entry, context)
        ids.push(result.material_id!)
      }
      return { material_ids: ids }
    }
    case 'add_batch_text': {
      const texts = arr(body, 'texts')
      if (!texts?.length) throw new Error("'texts' is required")
      const starts = batchArray(body, 'starts', texts.length)
      const ends = batchArray(body, 'ends', texts.length)
      const ids: string[] = []
      for (let index = 0; index < texts.length; index++) {
        const result = addText(project, { ...body, text: texts[index], start: starts[index], end: ends[index] }, textDefaults)
        ids.push(result.material_id!)
      }
      return { material_ids: ids }
    }
    case 'modify_video':
      return modifySegment(project, body, 'video')
    case 'modify_image':
      return modifySegment(project, body, 'video')
    case 'modify_audio':
      return modifySegment(project, body, 'audio')
    case 'modify_text': {
      const materialId = str(body, 'material_id')
      if (!materialId) throw new Error("'material_id' is required")
      const found = findSegment(project, materialId)
      if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
      const material = project.materials.texts.find((item) => item.id === materialId)
      if (!material) throw new Error(`找不到文字素材：${materialId}`)
      const current = JSON.parse(material.content) as { text: string }
      const text = str(body, 'text') ?? current.text
      const merged = { ...textBodyFromMaterial(project, material), ...body, text }
      const rebuilt = buildTextMaterial(project, merged, text, { fontSize: material.font_size, color: '#FFFFFF' })
      Object.assign(material, { ...rebuilt, id: material.id })
      return modifySegment(project, body, 'text')
    }
    case 'remove_video':
    case 'remove_image':
    case 'remove_audio':
    case 'remove_text':
      return removeSegment(project, body)
    case 'add_video_keyframe':
      return addKeyframes(project, body)
    case 'remove_video_keyframe':
      return removeKeyframes(project, body)
    case 'add_code_layer':
      return addCodeLayer(project, body, context)
    case 'modify_code_layer':
      return modifyCodeLayer(project, body, context)
    case 'remove_code_layer':
      return removeSegment(project, body)
    case 'add_caption_layer':
      return addCaptionLayer(project, body, context)
    case 'modify_caption_layer':
      return modifyCaptionLayer(project, body, context)
    case 'remove_caption_layer':
      return removeSegment(project, body)
    case 'add_text_animation_layer':
      return addTextAnimationLayer(project, body)
    case 'modify_text_animation_layer':
      return modifyTextAnimationLayer(project, body)
    case 'remove_text_animation_layer':
      return removeSegment(project, body)
    default:
      throw new Error(`未知工具：${toolName}`)
  }
}

/** 代码图层：TSX 默认导出一个 Remotion 组件，预览与成片都live渲染它，绝不先合成视频再贴回来。 */
async function addCodeLayer(project: Project, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const codeFile = str(body, 'code_file')
  const component = str(body, 'component')
  let code = str(body, 'code')
  let sourceDir: string | undefined
  if (codeFile) {
    if (code) throw new Error("'code' 和 'code_file' 只能给一个：代码已经在文件里就别再内联一遍")
    const file = await validatePath(codeFile, context.workspaceRoot)
    code = await fs.readFile(file, 'utf-8')
    sourceDir = path.dirname(file)
  }
  if (component) {
    if (code || codeFile) throw new Error("'component' 与 'code'、'code_file' 互斥：remocn 组件由编译器直接从离线注册表解析，不用先把源码写进工作区")
    code = resolveRemocnComponent(component, str(body, 'component_export')).wrapper
  }
  if (!code?.trim()) throw new Error("'code'、'code_file' 或 'component' 必填其一：默认导出一个 Remotion 组件")
  const start = num(body, 'target_start') ?? num(body, 'start') ?? 0
  if (start < 0) throw new Error('start 不能为负')
  const end = num(body, 'end')
  const duration = num(body, 'duration')
  const targetDuration = end !== undefined ? end - start : duration
  if (!(targetDuration! > 0)) throw new Error('代码图层需要 end > start 或正的 duration')
  const props = body.props
  if (props !== undefined && (typeof props !== 'object' || props === null || Array.isArray(props))) throw new Error('props 必须是对象')
  const id = newId('code')
  // 素材必须先登记：渲染时只有登记过的文件才会被本地服务提供，代码里用 asset() 取 URL。
  const assets: string[] = []
  const declared = arr(body, 'assets') ?? []
  const workspaceRoot = declared.length ? await validatePath('.', context.workspaceRoot) : context.workspaceRoot
  for (const entry of declared) {
    if (typeof entry !== 'string' || !entry.trim()) throw new Error('assets 里的每一项都必须是工作区内的文件路径')
    const file = await validatePath(entry, context.workspaceRoot)
    await fs.access(file).catch(() => { throw new Error(`代码图层素材不存在：${entry}`) })
    assets.push(normalizeLayerAssetPath(path.relative(workspaceRoot, file)))
  }
  // 先编译再落盘：语法错误直接报给调用方，不留下坏工程。
  await compileCodeLayer(code, id, context.workspaceRoot, { sourceDir, assets })
  const material: CodeMaterial = {
    id,
    type: 'code',
    code,
    name: str(body, 'name') ?? (component ? `remocn · ${component}` : '代码动效'),
    props: props as Record<string, unknown> | undefined,
    ...(assets.length ? { assets } : {}),
    ...(component ? { component } : {})
  }
  project.materials.codes.push(material)
  const segment = makeSegment(id, { start: 0, duration: targetDuration! }, { start, duration: targetDuration! })
  const trackName = pushSegment(project, 'code', body, segment, 'code_main')
  return { material_id: id, track_name: trackName }
}

/** 将静态花字放进代码轨道；仅修改内存工程，供预览和持久化事务共用。 */
export function insertFlowerTextPreset(project: Project, input: FlowerTextPresetInput): { material_id: string; track_name: string } {
  const presetId = str(input, 'preset_id')
  const preset = presetId ? getFlowerTextPreset(presetId) : undefined
  if (!preset || !published.flower.has(preset.id)) throw new Error(`花字预设未上架：${presetId ?? ''}`)
  const { start, end, duration } = input
  if (!Number.isFinite(start) || start < 0) throw new Error('start 必须是非负数')
  if ((end === undefined) === (duration === undefined)) throw new Error('花字图层需要且只能提供 end 或 duration')
  if (end !== undefined && !Number.isFinite(end)) throw new Error('end 必须是数字')
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) throw new Error('duration 必须是正数')
  // Round absolute boundaries so adjacent layers stay adjacent on the microsecond timeline.
  const endUs = us(end ?? start + duration!)
  const targetDuration = endUs - us(start)
  if (!Number.isSafeInteger(endUs) || targetDuration <= 0) throw new Error('花字图层需要 end > start 或正的 duration')

  const { text, x, y, size } = input
  const props = normalizeFlowerTextProps({ text, x, y, size })
  const id = newId('code')
  const material: CodeMaterial = {
    id,
    type: 'code',
    code: '',
    name: str(input, 'name') ?? `花字 · ${preset.name}`,
    props,
    flower_text_preset_id: preset.id
  }
  const durationSeconds = seconds(targetDuration)
  const segment = makeSegment(id, { start: 0, duration: durationSeconds }, { start, duration: durationSeconds })
  const trackName = pushSegment(project, 'code', { track_name: input.track_name }, segment, 'code_main')
  ;(project.materials.codes ??= []).push(material)
  project.duration = projectDuration(project)
  return { material_id: id, track_name: trackName }
}

/** 将静态标题模板放进代码轨道，供临时预览与工程事务共用。 */
export function insertTitleTemplatePreset(project: Project, input: TitleTemplatePresetInput): { material_id: string; track_name: string } {
  const presetId = str(input, 'preset_id')
  const preset = presetId ? getTitleTemplatePreset(presetId) : undefined
  if (!preset || !published.title.has(preset.id)) throw new Error(`文字模板预设未上架：${presetId ?? ''}`)
  const { start, end, duration } = input
  if (!Number.isFinite(start) || start < 0) throw new Error('start 必须是非负数')
  if ((end === undefined) === (duration === undefined)) throw new Error('标题模板图层需要且只能提供 end 或 duration')
  if (end !== undefined && !Number.isFinite(end)) throw new Error('end 必须是数字')
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) throw new Error('duration 必须是正数')
  const endUs = us(end ?? start + duration!)
  const targetDuration = endUs - us(start)
  if (!Number.isSafeInteger(endUs) || targetDuration <= 0) throw new Error('标题模板图层需要 end > start 或正的 duration')

  const { texts, x, y, size } = input
  const props = normalizeTitleTemplateProps(preset.id, { texts, x, y, size })
  const id = newId('code')
  const material: CodeMaterial = {
    id,
    type: 'code',
    code: '',
    name: `标题模板 · ${preset.name}`,
    props,
    title_template_preset_id: preset.id
  }
  const durationSeconds = seconds(targetDuration)
  const segment = makeSegment(id, { start: 0, duration: durationSeconds }, { start, duration: durationSeconds })
  const trackName = pushSegment(project, 'code', { track_name: input.track_name }, segment, 'code_main')
  ;(project.materials.codes ??= []).push(material)
  project.duration = projectDuration(project)
  return { material_id: id, track_name: trackName }
}

/** 改代码图层的源码、props、名字或时间：编译产物按代码缓存，改 props 不需要重新编译，预览立刻生效。 */
async function modifyCodeLayer(project: Project, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const materialId = str(body, 'material_id')
  if (!materialId) throw new Error("'material_id' is required")
  const found = findSegment(project, materialId)
  if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
  const material = project.materials.codes.find((item) => item.id === materialId)
  if (!material) throw new Error(`找不到代码图层素材：${materialId}`)
  const isFlowerText = material.flower_text_preset_id !== undefined
  const titlePresetId = material.title_template_preset_id
  if ((isFlowerText || titlePresetId !== undefined)
    && ['code', 'code_file', 'component', 'component_export', 'preset_id', 'flower_text_preset_id', 'title_template_preset_id'].some((key) => body[key] !== undefined)) {
    throw new Error(isFlowerText
      ? '花字预设不支持替换源码或预设 ID；请用 props 修改 text、x、y、size'
      : '标题模板预设不支持替换源码或预设 ID；请用 props 修改 texts、x、y、size')
  }
  const codeFile = str(body, 'code_file')
  const inlineCode = str(body, 'code')
  if (codeFile && inlineCode) throw new Error("'code' 和 'code_file' 只能给一个：代码已经在文件里就别再内联一遍")
  if (codeFile || inlineCode) {
    let code = inlineCode
    let sourceDir: string | undefined
    if (codeFile) {
      const file = await validatePath(codeFile, context.workspaceRoot)
      code = await fs.readFile(file, 'utf-8')
      sourceDir = path.dirname(file)
    }
    if (!code?.trim()) throw new Error("'code' 或 'code_file' 不能为空：默认导出一个 Remotion 组件")
    // 先编译再落盘：语法错误直接报给调用方，工程里留着旧代码。
    await compileCodeLayer(code, materialId, context.workspaceRoot, { sourceDir, assets: material.assets })
    material.code = code
    // 源码换掉后不再是那个 remocn 组件，留着组件名会误导后面的读取方。
    delete material.component
  }
  const props = body.props
  if (props !== undefined) {
    if (typeof props !== 'object' || props === null || Array.isArray(props)) throw new Error('props 必须是对象')
    const merged = { ...(material.props ?? {}), ...props }
    if (isFlowerText) {
      material.props = normalizeFlowerTextProps(merged)
    } else if (titlePresetId !== undefined) {
      material.props = normalizeTitleTemplateProps(titlePresetId, merged)
    } else {
      material.props = merged
    }
  }
  const name = str(body, 'name')
  if (name) material.name = name

  const { segment, track } = found
  const start = num(body, 'start')
  const end = num(body, 'end')
  const duration = num(body, 'duration')
  if (start !== undefined) {
    if (start < 0) throw new Error('start 不能为负')
    segment.target_timerange.start = us(start)
  }
  if (end !== undefined) {
    const currentStart = segment.target_timerange.start / 1_000_000
    if (end <= currentStart) throw new Error('end 必须大于 start')
    segment.target_timerange.duration = us(end - currentStart)
  } else if (duration !== undefined) {
    if (!(duration > 0)) throw new Error('duration 必须大于 0')
    segment.target_timerange.duration = us(duration)
  }
  segment.source_timerange = { start: 0, duration: segment.target_timerange.duration }
  track.segments.sort((a, b) => a.target_timerange.start - b.target_timerange.start)

  let trackName = track.name
  if (overlapsTrack(track, segment, segment.id)) {
    track.segments.splice(track.segments.indexOf(segment), 1)
    trackName = pushSegment(project, 'code', {}, segment, track.name)
    dropEmptyTracks(project)
  }
  return { material_id: materialId, track_name: trackName }
}

async function readSrtFile(requested: string, context: MutationContext): Promise<string> {
  const file = await context.resolver.resolveDocument(requested)
  return fs.readFile(file, 'utf-8')
}

/** 识别结果里的逐词时间：transcript.words[]（毫秒），标点与前置空格由识别侧对齐好。 */
type TranscriptWord = { text: string; start_ms: number; end_ms: number; rendered: string }
const TRANSCRIPT_MAX_WORDS_PER_CUE = 12
const TRANSCRIPT_MAX_WORDS_PER_CUE_HARD = 400

function findTranscript(payload: unknown): Record<string, unknown> | undefined {
  // sre_*.json 工件把 transcript 放在顶层，模型也可能直接传 transcript 本体或包在 result 里。
  const candidates = [payload, (payload as { transcript?: unknown })?.transcript, (payload as { result?: { transcript?: unknown } })?.result?.transcript]
  return candidates.find((candidate): candidate is Record<string, unknown> =>
    !!candidate && typeof candidate === 'object'
    && (Array.isArray((candidate as { words?: unknown }).words) || Array.isArray((candidate as { utterances?: unknown }).utterances) || typeof (candidate as { srt?: unknown }).srt === 'string'))
}

function transcriptWords(raw: unknown[]): TranscriptWord[] {
  const words: TranscriptWord[] = []
  let lastEnd = 0
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const word = entry as { text?: unknown; start?: unknown; end?: unknown; punct_after?: unknown; space_before?: unknown }
    const text = typeof word.text === 'string' ? word.text.trim() : ''
    const start = Number(word.start)
    const end = Number(word.end)
    // 识别结果偶有零时长或回退的词；直接丢掉，保证句子区间有序且不重叠。
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < lastEnd) continue
    lastEnd = end
    words.push({
      text,
      start_ms: Math.round(start),
      end_ms: Math.round(end),
      rendered: `${word.space_before ? ' ' : ''}${text}${typeof word.punct_after === 'string' ? word.punct_after : ''}`
    })
  }
  return words
}

/** 逐词时间 → 逐句 cue：有 utterances 就按句取词，否则按句末标点或每 12 词切。 */
function transcriptCues(payload: unknown): Cue[] {
  const transcript = findTranscript(payload)
  if (!transcript) throw new Error('transcript 里没有 words/utterances/srt：传字幕识别返回的 transcript 对象，或工作区里 sre_*.json 的路径')
  const words = transcriptWords(Array.isArray(transcript.words) ? transcript.words : [])
  if (!words.length) {
    const srt = typeof transcript.srt === 'string' ? transcript.srt : ''
    if (!srt) throw new Error('transcript 里没有可用的逐词时间，也没有 srt 文本')
    return parseSrt(srt).map((cue) => cueSchema.parse({ text: cue.text, start_ms: Math.round(cue.start * 1000), end_ms: Math.round(cue.end * 1000) }))
  }
  const groups: TranscriptWord[][] = []
  const utterances = Array.isArray(transcript.utterances) ? transcript.utterances : []
  // word_from/word_to 是识别侧逐词序列的下标，直接切已排好序的词表。
  for (const utterance of utterances) {
    const range = utterance as { word_from?: unknown; word_to?: unknown }
    if (!Number.isInteger(range.word_from) || !Number.isInteger(range.word_to)) continue
    const group = words.slice(range.word_from as number, (range.word_to as number) + 1)
    if (group.length) groups.push(group)
  }
  if (!groups.length) {
    let current: TranscriptWord[] = []
    for (const word of words) {
      current.push(word)
      if (/[.!?。！？]$/.test(word.rendered) || current.length >= TRANSCRIPT_MAX_WORDS_PER_CUE) {
        groups.push(current)
        current = []
      }
    }
    if (current.length) groups.push(current)
  }
  const cues: Cue[] = []
  for (const group of groups) {
    for (let index = 0; index < group.length; index += TRANSCRIPT_MAX_WORDS_PER_CUE_HARD) {
      const chunk = group.slice(index, index + TRANSCRIPT_MAX_WORDS_PER_CUE_HARD)
      cues.push(cueSchema.parse({
        text: chunk.map((word) => word.rendered).join(''),
        start_ms: chunk[0].start_ms,
        end_ms: chunk[chunk.length - 1].end_ms,
        words: chunk.map((word) => ({ text: word.rendered, start_ms: word.start_ms, end_ms: word.end_ms }))
      }))
    }
  }
  return cues
}

/** 字幕动画图层的四种时间来源：逐句 captions、识别 transcript、内联或文件 SRT、单句 text。 */
async function readCaptionCues(body: Record<string, unknown>, context: MutationContext): Promise<Cue[]> {
  const raw = arr(body, 'captions')
  if (raw?.length) {
    return raw.map((entry) => cueSchema.parse(typeof entry === 'string' ? JSON.parse(entry) : entry))
  }
  if (body.transcript !== undefined && body.transcript !== null) {
    const payload = typeof body.transcript === 'string'
      ? JSON.parse(await fs.readFile(await validatePath(body.transcript, context.workspaceRoot), 'utf-8'))
      : body.transcript
    return transcriptCues(payload)
  }
  const srt = str(body, 'srt')
  if (srt) {
    const content = srt.includes('-->') ? srt : await readSrtFile(srt, context)
    return parseSrt(content).map((cue) => cueSchema.parse({ text: cue.text, start_ms: Math.round(cue.start * 1000), end_ms: Math.round(cue.end * 1000) }))
  }
  const text = str(body, 'text')
  if (text) {
    const start = num(body, 'start_ms') ?? 0
    const end = num(body, 'end_ms')
    if (end === undefined || end <= start) throw new Error("'text' 需要 end_ms（毫秒）且大于 start_ms")
    return [cueSchema.parse({ text, start_ms: start, end_ms: end })]
  }
  throw new Error("需要 captions、srt 或 text 之一作为字幕来源")
}

/** 把时间线上的字幕时间换算成相对图层起点的毫秒，图层整体移动时字幕跟着走。 */
function shiftCues(cues: Cue[], offsetMs: number, layerStartMs: number): Cue[] {
  const shift = offsetMs - layerStartMs
  return cues.map((cue) => ({
    ...cue,
    start_ms: cue.start_ms + shift,
    end_ms: cue.end_ms + shift,
    ...(cue.words ? { words: cue.words.map((word) => ({ ...word, start_ms: word.start_ms + shift, end_ms: word.end_ms + shift })) } : {})
  }))
}

function readTemplateId(body: Record<string, unknown>): TemplateId {
  const id = str(body, 'template_id')
  if (!id || !TEMPLATE_IDS.includes(id as TemplateId)) throw new Error(`template_id 必须是下列之一：${TEMPLATE_IDS.join(', ')}`)
  return id as TemplateId
}

async function captionLayerCues(body: Record<string, unknown>, context: MutationContext): Promise<{ cues: Cue[]; startSeconds: number }> {
  const startSeconds = num(body, 'start') ?? num(body, 'target_start') ?? 0
  if (startSeconds < 0) throw new Error('start 不能为负')
  const startMs = Math.round(startSeconds * 1000)
  const offsetMs = Math.round((num(body, 'time_offset') ?? 0) * 1000)
  const cues = shiftCues(await readCaptionCues(body, context), offsetMs, startMs)
  if (cues.some((cue) => cue.start_ms < 0)) throw new Error('字幕时间早于图层起点：把图层 start 提前，或用 time_offset 整体后移')
  return { cues, startSeconds }
}

const timingWarnings = (timing: 'estimated' | 'provided'): string[] => timing === 'estimated'
  ? ['Word/character timing was estimated from caption intervals, not aligned to speech. Pass words with absolute millisecond timestamps for accurate synchronization.']
  : []

/** 字幕动画图层：模板 + 样式 + 逐句时间存进工程，预览与成片现场绘制，不烧任何中间视频。 */
async function addCaptionLayer(project: Project, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const templateId = readTemplateId(body)
  const style = resolveCaptionStyle(templateId, styleSchema.parse(body.style ?? {}))
  await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))
  const { cues, startSeconds } = await captionLayerCues(body, context)
  const durationMs = Math.max(...cues.map((cue) => cue.end_ms))
  if (!(durationMs > 0)) throw new Error('字幕区间为空')
  const { timing } = prepareCaptionPages(cues, durationMs, style.max_tokens_per_page)

  const id = newId('caption')
  const material: CaptionMaterial = {
    id,
    type: 'caption',
    name: str(body, 'name') ?? `字幕动画 · ${getCaptionTemplate(templateId).name_zh}`,
    template_id: templateId,
    style,
    cues
  }
  const captions = project.materials.captions ?? []
  captions.push(material)
  project.materials.captions = captions
  const segment = makeSegment(id, { start: 0, duration: durationMs / 1000 }, { start: startSeconds, duration: durationMs / 1000 })
  applyClip(segment.clip, body, project.canvas_config.width, project.canvas_config.height)
  const trackName = pushSegment(project, 'caption', body, segment, 'caption_main')
  return { material_id: id, track_name: trackName, warnings: timingWarnings(timing) }
}

/** 快速改字幕动画：换模板、改样式、改文案或时间都只重写工程里的这一条素材。 */
async function modifyCaptionLayer(project: Project, body: Record<string, unknown>, context: MutationContext): Promise<MutationResult> {
  const materialId = str(body, 'material_id')
  if (!materialId) throw new Error("'material_id' is required")
  const found = findSegment(project, materialId)
  if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
  const material = (project.materials.captions ?? []).find((item) => item.id === materialId)
  if (!material) throw new Error(`找不到字幕动画素材：${materialId}`)

  const templateId = body.template_id === undefined ? material.template_id : readTemplateId(body)
  const overrides = styleSchema.parse(body.style ?? {})
  // 换模板时按新模板的默认样式重算，只保留这次显式传入的覆盖项。
  const base = templateId === material.template_id ? material.style : resolveCaptionStyle(templateId)
  const style = resolveCaptionStyle(templateId, { ...base, ...overrides })
  await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))

  const { segment, track } = found
  const { width, height } = project.canvas_config
  applyClip(segment.clip, body, width, height)
  const hasCues = body.captions !== undefined || body.transcript !== undefined || body.srt !== undefined || body.text !== undefined
  const startSeconds = body.start !== undefined || body.target_start !== undefined
    ? num(body, 'start') ?? num(body, 'target_start') ?? 0
    : seconds(segment.target_timerange.start)
  if (startSeconds < 0) throw new Error('start 不能为负')
  const layerStartMs = Math.round(startSeconds * 1000)
  const offsetMs = Math.round((num(body, 'time_offset') ?? 0) * 1000)
  const cues = hasCues
    ? shiftCues(await readCaptionCues(body, context), offsetMs, layerStartMs)
    : material.cues
  if (cues.some((cue) => cue.start_ms < 0)) throw new Error('字幕时间早于图层起点：把图层 start 提前，或用 time_offset 整体后移')

  const end = num(body, 'end')
  const durationMs = end !== undefined
    ? Math.round((end - startSeconds) * 1000)
    : hasCues ? Math.max(...cues.map((cue) => cue.end_ms)) : Math.round(segment.target_timerange.duration / 1000)
  if (!(durationMs > 0)) throw new Error('end 必须大于 start')
  // 分页按当前样式现场算：时间或样式不合法就在这次调用里报错，不留到渲染时。
  const { timing } = prepareCaptionPages(cues, durationMs, style.max_tokens_per_page)

  segment.target_timerange = { start: us(startSeconds), duration: us(durationMs / 1000) }
  segment.source_timerange = { start: 0, duration: us(durationMs / 1000) }
  material.template_id = templateId
  material.style = style
  material.cues = cues
  if (body.name !== undefined) material.name = str(body, 'name') ?? material.name

  const trackName = str(body, 'track_name')
  let name = track.name
  const timingChanged = body.start !== undefined || body.target_start !== undefined || end !== undefined || hasCues
  if (trackName && trackName !== track.name) {
    track.segments.splice(found.index, 1)
    name = pushSegment(project, 'caption', { ...body, track_name: trackName }, segment, trackName)
    dropEmptyTracks(project)
  } else if (timingChanged && overlapsTrack(track, segment, segment.id)) {
    track.segments.splice(found.index, 1)
    name = pushSegment(project, 'caption', {}, segment, track.name)
    dropEmptyTracks(project)
  }
  return { material_id: materialId, track_name: name, warnings: timingWarnings(timing) }
}

/** animation_id 只填它所属的相位；animations 一次给全 in / loop / out，null 表示清掉某个相位。 */
function readAnimations(body: Record<string, unknown>, base: Selection): { animations: Selection; provided: boolean } {
  const animationId = str(body, 'animation_id')
  const raw = body.animations
  if (animationId && raw !== undefined && raw !== null) throw new Error('animation_id 与 animations 只能给一个')
  if (animationId) {
    return { animations: { ...base, [getTextAnimation(animationId).category]: animationId as AnimationId }, provided: true }
  }
  if (raw === undefined || raw === null) return { animations: base, provided: false }
  return { animations: resolveSelection(base, phases.parse(raw)), provided: true }
}

function textAnimationName(animations: Selection): string {
  const names = (['in', 'loop', 'out'] as const)
    .map((phase) => animations[phase])
    .filter((id): id is AnimationId => !!id)
    .map((id) => getTextAnimation(id).name_zh)
  return names.length ? `文字动画 · ${names.join(' + ')}` : '文字动画'
}

/** 逐句时间相对图层起点（毫秒），与 render_text_animation 的 cues 语义一致；time_offset 整体平移。 */
function readTextAnimationCues(body: Record<string, unknown>, animations: Selection): TextSegment[] {
  const offsetMs = Math.round((num(body, 'time_offset') ?? 0) * 1000)
  const raw = arr(body, 'cues')
  const parsed = raw?.length
    ? raw.map((entry) => textCueSchema.parse(typeof entry === 'string' ? JSON.parse(entry) : entry))
    : (() => {
      const text = str(body, 'text')
      if (!text) throw new Error('需要 cues 或 text 之一作为文字动画来源')
      const start = num(body, 'start_ms') ?? 0
      const end = num(body, 'end_ms')
      if (end === undefined || end <= start) throw new Error("'text' 需要 end_ms（毫秒）且大于 start_ms")
      return [textCueSchema.parse({ text, start_ms: start, end_ms: end })]
    })()
  const cues = parsed.map((cue) => {
    const start = cue.start_ms + offsetMs
    const end = cue.end_ms + offsetMs
    if (start < 0) throw new Error('cue 时间早于图层起点：把 start 提前，或用 time_offset 整体后移')
    if (end <= start) throw new Error('cue 的 end_ms 必须大于 start_ms')
    return { text: cue.text, start_ms: start, end_ms: end, animations: cue.animations ? resolveSelection(animations, cue.animations) : animations }
  })
  const sorted = [...cues].sort((a, b) => a.start_ms - b.start_ms)
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index].start_ms < sorted[index - 1].end_ms) throw new Error('cues 不能重叠：同一时刻只能有一句文字动画')
  }
  return sorted
}

/** 文字动画图层：动画 id + 样式 + 逐句时间存进工程，预览与成片现场绘制，不烧中间视频。 */
async function addTextAnimationLayer(project: Project, body: Record<string, unknown>): Promise<MutationResult> {
  const { animations } = readAnimations(body, {})
  if (!animations.in && !animations.loop && !animations.out) throw new Error('需要 animation_id 或 animations（in / loop / out 至少一个）')
  const style = resolveTextStyle(textStyleSchema.parse(body.style ?? {}))
  await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))
  const startSeconds = num(body, 'start') ?? num(body, 'target_start') ?? 0
  if (startSeconds < 0) throw new Error('start 不能为负')
  const cues = readTextAnimationCues(body, animations)
  const durationMs = Math.max(...cues.map((cue) => cue.end_ms))
  if (!(durationMs > 0)) throw new Error('文字动画区间为空')

  const id = newId('text-animation')
  const material: TextAnimationMaterial = {
    id,
    type: 'text-animation',
    name: str(body, 'name') ?? textAnimationName(animations),
    animations,
    style,
    cues
  }
  const bucket = project.materials.textAnimations ?? []
  bucket.push(material)
  project.materials.textAnimations = bucket
  const segment = makeSegment(id, { start: 0, duration: durationMs / 1000 }, { start: startSeconds, duration: durationMs / 1000 })
  applyClip(segment.clip, body, project.canvas_config.width, project.canvas_config.height)
  const trackName = pushSegment(project, 'text-animation', body, segment, 'text_animation_main')
  return { material_id: id, track_name: trackName }
}

/** 快速改文字动画：换动画、改样式、改文案或时间都只重写工程里的这一条素材。 */
async function modifyTextAnimationLayer(project: Project, body: Record<string, unknown>): Promise<MutationResult> {
  const materialId = str(body, 'material_id')
  if (!materialId) throw new Error("'material_id' is required")
  const found = findSegment(project, materialId)
  if (!found) throw new Error(`找不到 material_id 对应的片段：${materialId}`)
  const material = (project.materials.textAnimations ?? []).find((item) => item.id === materialId)
  if (!material) throw new Error(`找不到文字动画素材：${materialId}`)

  const { animations, provided } = readAnimations(body, material.animations)
  if (!animations.in && !animations.loop && !animations.out) throw new Error('文字动画至少要留一个相位：in / loop / out')
  const style = resolveTextStyle({ ...material.style, ...textStyleSchema.parse(body.style ?? {}) })
  await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))

  const { segment, track } = found
  applyClip(segment.clip, body, project.canvas_config.width, project.canvas_config.height)
  const hasCues = body.cues !== undefined || body.text !== undefined
  // 换了全局动画但没换文案时，整层跟着换；逐句覆盖要连 cues 一起传。
  const cues = hasCues
    ? readTextAnimationCues(body, animations)
    : provided ? material.cues.map((cue) => ({ ...cue, animations })) : material.cues

  const startSeconds = body.start !== undefined || body.target_start !== undefined
    ? num(body, 'start') ?? num(body, 'target_start') ?? 0
    : seconds(segment.target_timerange.start)
  if (startSeconds < 0) throw new Error('start 不能为负')
  const end = num(body, 'end')
  const durationMs = end !== undefined
    ? Math.round((end - startSeconds) * 1000)
    : hasCues ? Math.max(...cues.map((cue) => cue.end_ms)) : Math.round(segment.target_timerange.duration / 1000)
  if (!(durationMs > 0)) throw new Error('end 必须大于 start')

  segment.target_timerange = { start: us(startSeconds), duration: us(durationMs / 1000) }
  segment.source_timerange = { start: 0, duration: us(durationMs / 1000) }
  material.animations = animations
  material.style = style
  material.cues = cues
  if (body.name !== undefined) material.name = str(body, 'name') ?? material.name

  const trackName = str(body, 'track_name')
  let name = track.name
  const timingChanged = body.start !== undefined || body.target_start !== undefined || end !== undefined || hasCues
  if (trackName && trackName !== track.name) {
    track.segments.splice(found.index, 1)
    name = pushSegment(project, 'text-animation', { ...body, track_name: trackName }, segment, trackName)
    dropEmptyTracks(project)
  } else if (timingChanged && overlapsTrack(track, segment, segment.id)) {
    track.segments.splice(found.index, 1)
    name = pushSegment(project, 'text-animation', {}, segment, track.name)
    dropEmptyTracks(project)
  }
  return { material_id: materialId, track_name: name }
}