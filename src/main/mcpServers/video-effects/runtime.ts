import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { getResourcePath } from '@main/utils'

import { validatePath } from '../filesystem/types'
import { MediaResolver } from '../vectcut-project/media'
import { emptyProject, identityClip, us } from '../vectcut-project/model'
import { captureProjectFrames } from '../vectcut-project/render'
import { VIDEO_EFFECTS, normalizeVideoEffects, type VideoEffect } from './model'
import { analyzeFaceEffects, probeFaceVideo, resolveSource, validateVideoHeader } from './face-analysis'

type PreviewInput = { effect_id: string; source_path?: string; intensity?: number; x?: number; y?: number; scale?: number; duration?: number; anchors?: VideoEffect['anchors']; auto_face?: boolean }
const IMAGE = /\.(?:png|jpe?g|webp|bmp|gif|heic)$/i

export async function renderVideoEffectPreview(input: PreviewInput, { workspaceRoot, readRoots, signal }: { workspaceRoot: string; readRoots: string[]; signal: AbortSignal }) {
  const preset = VIDEO_EFFECTS.find(item => item.id === input.effect_id)
  if (!preset) throw new Error('Unknown or not implemented video effect')
  if (input.duration !== undefined && (!Number.isFinite(input.duration) || input.duration <= 0 || input.duration > 15)) throw new Error('Preview duration must be 0–15 seconds')
  signal.throwIfAborted()
  const root = await fs.realpath(workspaceRoot)
  const source = input.source_path ? await resolveSource(input.source_path, root, readRoots) : path.join(getResourcePath(), 'video-effect', 'demo.mp4')
  const kind = IMAGE.test(source) ? 'image' : 'video'
  const resolver = new MediaResolver(root)
  const file = await resolver.resolve(source, kind)
  if (file !== source) throw new Error('Preview source changed while resolving')
  if (kind === 'video') await validateVideoHeader(file)
  const info = kind === 'image' ? { ...await resolver.probeImage(file), duration: 15 }
    : input.auto_face && !input.anchors ? await probeFaceVideo(file, signal) : await resolver.probe(file, signal)
  if (!(info.width >= 2 && info.height >= 2 && info.duration > 0)) throw new Error('Invalid preview source geometry or duration')
  const scale = Math.min(1, 960 / Math.max(info.width, info.height))
  const width = Math.max(2, Math.ceil(info.width * scale / 2) * 2)
  const height = Math.max(2, Math.ceil(info.height * scale / 2) * 2)
  const fps = 30
  const frameCount = Math.max(1, Math.floor(Math.min(input.duration ?? 3, info.duration) * fps + 1e-6))
  const range = { start: 0, duration: us(frameCount / fps) }
  const project = emptyProject('effect-preview', width, height, fps, 'Effect preview')
  project.duration = range.duration
  project.materials.videos.push({ id: 'demo', type: kind === 'video' ? 'video' : 'photo', path: file, duration: us(info.duration), width: info.width, height: info.height })
  const requests = normalizeVideoEffects([{ id: preset.id, intensity: input.intensity, x: input.x, y: input.y, scale: input.scale, anchors: input.anchors, auto_face: input.auto_face }], kind, frameCount / fps)
  const timing = { source_timerange: range, target_timerange: range, speed: 1 }
  const effects = requests[0].auto_face ? await analyzeFaceEffects(requests, file, timing, project, signal) : requests
  const auto_face_anchors = requests[0].auto_face ? effects[0].anchors : undefined
  project.tracks.push({ id: 'video', type: 'video', name: 'Picture', attribute: 0, flag: 0, render_index: 0, segments: [{
    id: 'clip', material_id: 'demo', ...timing, clip: identityClip(), volume: 0,
    render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [], video_effects: effects
  }] })
  const times = Array.from({ length: 9 }, (_, i) => (Math.round((frameCount - 1) * i / 8) + 1e-6) / fps)
  const frames = await captureProjectFrames(project, times, root, signal)
  const times_ms = frames.map(frame => Math.round(frame.frame / fps * 1000))
  const tiles = await Promise.all(frames.map(async ({ png }, i) => {
    const top = Math.floor(i / 3) * 184, left = i % 3 * 288
    const tile = await sharp(png).resize(288, 164, { fit: 'contain', background: '#000' }).png().toBuffer()
    const stamp = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${(times_ms[i] / 1000).toFixed(2)} s</text></svg>`)
    return [{ input: tile, top, left }, { input: stamp, top: top + 164, left }]
  }))
  const jpeg = await sharp({ create: { width: 864, height: 552, channels: 3, background: '#171921' } }).composite(tiles.flat()).jpeg({ quality: 86 }).toBuffer()
  signal.throwIfAborted()
  const stem = path.join('previews', 'video-effect')
  await fs.mkdir(await validatePath(stem, root), { recursive: true })
  const output = await validatePath(path.join(stem, `${randomUUID()}.jpg`), root)
  await fs.writeFile(output, jpeg, { flag: 'wx', signal })
  return { file: output, jpeg, times_ms, auto_face_anchors }
}
