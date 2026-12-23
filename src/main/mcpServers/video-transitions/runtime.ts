import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { getResourcePath } from '@main/utils'
import { validatePath } from '../filesystem/types'
import { MediaResolver } from '../vectcut-project/media'
import { emptyProject, identityClip, us, type Segment } from '../vectcut-project/model'
import { captureProjectFrames } from '../vectcut-project/render'
import { VIDEO_TRANSITIONS, normalizeVideoTransition } from './model'

const IMAGE = /\.(?:png|jpe?g|webp|bmp|gif|heic)$/i
type PreviewInput = { transition_id: string; first_path?: string; second_path?: string; duration?: number }

async function resolveMedia(requested: string, { workspace, readRoots, signal, bundled }: { workspace: string; readRoots: string[]; signal: AbortSignal; bundled: boolean }) {
  if (/^[a-z][a-z\d+.-]*:/i.test(requested) && !/^[a-z]:[\\/]/i.test(requested)) throw new Error('Use local picture/video paths, not URLs')
  const source = path.resolve(workspace, requested)
  let trusted: string | undefined = bundled ? source : undefined
  if (!bundled) for (const root of [workspace, ...readRoots]) {
    try { trusted = await validatePath(source, root); break } catch { /* path is outside this allowed root */ }
  }
  if (!trusted) throw new Error('Preview source is outside the workspace and authorized read paths')
  const kind = IMAGE.test(source) ? 'image' : 'video'
  const resolver = new MediaResolver(workspace)
  const file = await resolver.resolve(source, kind)
  if (file !== trusted) throw new Error('Preview source changed while resolving')
  if (kind === 'image') return { file, kind, ...await resolver.probeImage(file), duration: 6 }
  const fd = await fs.open(file, 'r')
  const header = Buffer.alloc(12)
  try { await fd.read(header, 0, header.length, 0) } finally { await fd.close() }
  if (!['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(header.toString('ascii', 4, 8)) && header.readUInt32BE(0) !== 0x1a45dfa3) {
    throw new Error('Transition preview expects a valid local MP4, MOV or WebM container')
  }
  return { file, kind, ...await resolver.probe(file, signal) }
}

export async function renderVideoTransitionPreview(input: PreviewInput, { workspaceRoot, readRoots, signal }: { workspaceRoot: string; readRoots: string[]; signal: AbortSignal }) {
  const preset = VIDEO_TRANSITIONS.find(item => item.id === input.transition_id)
  if (!preset) throw new Error('Unknown or not implemented video transition')
  if (Boolean(input.first_path) !== Boolean(input.second_path)) throw new Error('Provide both adjacent pictures/video paths or neither')
  signal.throwIfAborted()
  const workspace = await fs.realpath(workspaceRoot)
  const demo = path.join(getResourcePath(), 'video-transition')
  const [first, second] = await Promise.all([
    resolveMedia(input.first_path ?? path.join(demo, 'first.png'), { workspace, readRoots, signal, bundled: !input.first_path }),
    resolveMedia(input.second_path ?? path.join(demo, 'second.png'), { workspace, readRoots, signal, bundled: !input.second_path })
  ])
  if ([first, second].some(asset => !(asset.width >= 2 && asset.height >= 2 && asset.duration >= .1))) throw new Error('Invalid or too-short transition source')
  const fps = 30
  const scale = Math.min(1, 960 / Math.max(first.width, first.height))
  const width = Math.ceil(first.width * scale / 2) * 2
  const height = Math.ceil(first.height * scale / 2) * 2
  const frameCounts = [first, second].map(asset => Math.floor(Math.min(asset.duration, 3) * fps + 1e-6))
  const project = emptyProject('transition-preview', width, height, fps, 'Video transition preview')
  const transition = normalizeVideoTransition({ id: preset.id, duration: input.duration }, 'first', Math.min(...frameCounts) / fps)
  if (!transition) throw new Error('Missing transition selection')
  const cut = frameCounts[0]
  let start = 0
  const segments: Segment[] = [first, second].map((asset, i) => {
    const id = i === 0 ? 'first' : 'second'
    const duration = us(frameCounts[i] / fps)
    project.materials.videos.push({ id, type: asset.kind === 'video' ? 'video' : 'photo', path: asset.file, width: asset.width, height: asset.height, duration: us(asset.duration) })
    const segment: Segment = { id, material_id: id, source_timerange: { start: 0, duration }, target_timerange: { start, duration }, clip: identityClip(), speed: 1, volume: 0,
      render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [], ...(i === 1 ? { transition_in: transition } : {}) }
    start += duration
    return segment
  })
  project.tracks.push({ id: 'pictures', type: 'video', name: 'Pictures', attribute: 0, flag: 0, render_index: 0, segments })
  project.duration = start
  const total = frameCounts[0] + frameCounts[1]
  const half = transition.duration * fps / 2
  const from = Math.max(0, Math.floor(cut - half) - 1)
  const to = Math.min(total - 1, Math.ceil(cut + half) + 1)
  const frames = await captureProjectFrames(project, Array.from({ length: 9 }, (_, i) => (from + Math.round((to - from) * i / 8) + 1e-6) / fps), workspace, signal)
  const times_ms = frames.map(frame => Math.round((frame.frame - cut) / fps * 1000))
  const overlays = await Promise.all(frames.map(async ({ png }, i) => {
    const left = i % 3 * 288, top = Math.floor(i / 3) * 184
    const cell = await sharp(png).resize(288, 164, { fit: 'contain', background: '#000' }).png().toBuffer()
    const t = times_ms[i] / 1000
    const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="20"><text x="12" y="14" fill="#dedfe5" font-size="12" font-family="sans-serif">${t > 0 ? '+' : ''}${t.toFixed(2)} s from cut</text></svg>`)
    return [{ input: cell, top, left }, { input: label, top: top + 164, left }]
  }))
  const jpeg = await sharp({ create: { width: 864, height: 552, channels: 3, background: '#171921' } }).composite(overlays.flat()).jpeg({ quality: 86 }).toBuffer()
  signal.throwIfAborted()
  const stem = path.join('previews', 'video-transition')
  await fs.mkdir(await validatePath(stem, workspace), { recursive: true })
  const file = await validatePath(path.join(stem, `${randomUUID()}.jpg`), workspace)
  await fs.writeFile(file, jpeg, { flag: 'wx', signal })
  return { file, jpeg, times_ms }
}
