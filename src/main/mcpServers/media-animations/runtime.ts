import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { getResourcePath } from '@main/utils'

import { expandHome, validatePath } from '../filesystem/types'
import { MediaResolver } from '../vectcut-project/media'
import { emptyProject, identityClip, us } from '../vectcut-project/model'
import { exportProjectVideo, PROJECT_PREVIEW_LIMITS } from '../vectcut-project/render'
import { encodedContactSheet, mediaAnimationPreviewFrames } from './contact-sheet'
import { getMediaAnimation, MEDIA_ANIMATION_VERSION, MEDIA_CATEGORIES, type MediaKind, resolveMediaAnimations } from './model'

export const MEDIA_ANIMATION_PREVIEW_MAX_SECONDS = 15
const DEFAULT_FPS = 30
const DEMO_OR_IMAGE_SECONDS = 3
const PREVIEW_LONG_EDGE = 960
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.heic'])

type RenderContext = { workspaceRoot: string; readRoots: readonly string[]; signal: AbortSignal }
export type MediaAnimationRenderInput = {
  animation_id?: string
  animations?: unknown
  source_path?: string
  duration_ms?: number
  fps?: number
  output_path?: string
}

function localPath(value: string, workspaceRoot: string, name: string): string {
  if (!value.trim() || value.includes('\0')) throw new Error(`${name} must be a non-empty local path`)
  const raw = value.trim()
  const local = /^file:\/\//i.test(raw) ? fileURLToPath(raw) : raw
  if (local.includes('\0') || (/^[a-z][a-z\d+.-]*:/i.test(local) && !/^[a-z]:[\\/]/i.test(local))) {
    throw new Error(`${name} only supports local paths`)
  }
  // Do not accept UNC/device paths or Windows alternate data streams.
  if (process.platform === 'win32' && (/^[\\/]{2}/.test(local) || local.replace(/^[a-z]:/i, '').includes(':'))) {
    throw new Error(`${name} only supports local filesystem paths`)
  }
  return path.resolve(workspaceRoot, expandHome(local))
}

async function readableSource(value: string, workspaceRoot: string, readRoots: readonly string[], resolver: MediaResolver) {
  const requested = localPath(value, workspaceRoot, 'source_path')
  const kind: MediaKind = IMAGE_EXTENSIONS.has(path.extname(requested).toLowerCase()) ? 'image' : 'video'
  for (const root of [workspaceRoot, ...readRoots.filter(root => root.trim()).map(root => path.resolve(workspaceRoot, expandHome(root)))]) {
    let validated: string
    try {
      validated = await validatePath(requested, root)
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Access denied:')) throw error
      continue
    }
    const resolved = await resolver.resolve(requested, kind)
    if (resolved !== validated) throw new Error('source_path changed while being resolved; try again')
    return { file: resolved, kind }
  }
  throw new Error('source_path is outside the workspace and explicitly accessible paths')
}

/** Avoid probing remote manifests and concat scripts disguised under a video extension. */
async function assertVideoContainer(file: string) {
  const header = Buffer.alloc(12)
  const handle = await fs.open(file, 'r')
  try { await handle.read(header, 0, header.length, 0) } finally { await handle.close() }
  const container = header.toString('ascii', 4, 8)
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(container) ||
    header.readUInt32BE(0) === 0x1a45dfa3 || // Matroska/WebM
    (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'AVI ') ||
    header[0] === 0x47 || header[4] === 0x47) return // MPEG transport streams
  throw new Error('source_path must contain a supported local video (not a playlist or manifest)')
}

function withinRoot(file: string, root: string): boolean {
  const relative = path.relative(root, file)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

async function ensureMissing(file: string) {
  try { await fs.lstat(file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new Error(`Output already exists; refusing to overwrite: ${file}`)
}

async function prepareOutput(value: string, workspaceRoot: string, configuredRoot: string) {
  const requested = localPath(value, workspaceRoot, 'output_path')
  if (!withinRoot(requested, workspaceRoot) && !withinRoot(requested, configuredRoot)) {
    throw new Error('output_path must be inside the workspace')
  }
  if (path.extname(requested).toLowerCase() !== '.mp4') throw new Error('output_path must end in .mp4')
  const initial = await validatePath(requested, workspaceRoot)
  await ensureMissing(requested)
  await fs.mkdir(path.dirname(initial), { recursive: true })
  const output = await validatePath(requested, workspaceRoot)
  if (output !== initial) throw new Error('output_path changed while being resolved; try again')
  await ensureMissing(output)
  return output
}

/** Publish without following a destination redirected during a long render, or replacing an existing file. */
async function publish(file: string, destination: string, workspaceRoot: string, signal: AbortSignal) {
  if (await validatePath(destination, workspaceRoot) !== destination) {
    throw new Error('Output path changed during rendering; try again')
  }
  signal.throwIfAborted()
  await fs.link(file, destination)
}

async function render(input: MediaAnimationRenderInput, context: RenderContext, preview: boolean) {
  const { signal } = context
  signal.throwIfAborted()
  const configuredRoot = path.resolve(expandHome(context.workspaceRoot))
  await fs.mkdir(configuredRoot, { recursive: true })
  const workspaceRoot = await fs.realpath(configuredRoot)
  const resolver = new MediaResolver(workspaceRoot)
  const source = input.source_path
    ? await readableSource(input.source_path, workspaceRoot, context.readRoots, resolver)
    : { kind: 'image' as const, file: path.join(getResourcePath(), 'media-animation', 'demo.png') }
  if ((input.animation_id === undefined) === (input.animations === undefined)) {
    throw new Error('Provide exactly one of animation_id or animations')
  }
  const preset = input.animation_id === undefined ? undefined : getMediaAnimation(input.animation_id)
  if (input.animation_id !== undefined && !preset) throw new Error('Unknown or unimplemented animation_id; use list_media_animations')
  const animations = resolveMediaAnimations(preset ? { [preset.category]: { id: preset.id } } : input.animations, source.kind)
  const ids = MEDIA_CATEGORIES.flatMap(category => animations[category] ? [animations[category].id] : [])
  if (!ids.length) throw new Error('Select at least one implemented animation')
  const fps = input.fps ?? DEFAULT_FPS
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('fps must be an integer between 1 and 60')
  const requestedSeconds = input.duration_ms === undefined ? undefined : input.duration_ms / 1000
  const maxSeconds = preview ? MEDIA_ANIMATION_PREVIEW_MAX_SECONDS : PROJECT_PREVIEW_LIMITS.durationSeconds
  if (requestedSeconds !== undefined && (!Number.isFinite(requestedSeconds) || requestedSeconds <= 0 || requestedSeconds > maxSeconds)) {
    throw new Error(`duration_ms must be positive and at most ${maxSeconds * 1000}`)
  }

  if (source.kind === 'video') await assertVideoContainer(source.file)
  const media = source.kind === 'video' ? await resolver.probe(source.file, signal) : {
    ...await resolver.probeImage(source.file), duration: 0, hasAudio: false
  }
  signal.throwIfAborted()
  if (!(media.width > 0 && media.height > 0) || (source.kind === 'video' && !(media.duration > 0))) {
    throw new Error('Unable to read source picture dimensions or video duration')
  }
  if (requestedSeconds !== undefined && source.kind === 'video' && requestedSeconds > media.duration) {
    throw new Error('duration_ms cannot exceed source video duration')
  }
  const duration = requestedSeconds ?? (source.kind === 'image' ? DEMO_OR_IMAGE_SECONDS : preview ? Math.min(media.duration, maxSeconds) : media.duration)
  if (duration > maxSeconds) throw new Error(`Set duration_ms to render up to ${maxSeconds} seconds from this source`)
  const frames = Math.max(1, Math.floor(duration * fps + 1e-7))
  const scale = preview ? Math.min(1, PREVIEW_LONG_EDGE / Math.max(media.width, media.height)) : 1
  // H.264 yuv420p requires even dimensions.
  const width = Math.ceil(media.width * scale / 2) * 2
  const height = Math.ceil(media.height * scale / 2) * 2
  if (width * height > PROJECT_PREVIEW_LIMITS.pixels) throw new Error('Source canvas exceeds the 4K pixel limit')
  const timeRange = { start: 0, duration: us(frames / fps) }
  const runId = randomUUID()
  const project = emptyProject(runId, width, height, fps, 'Media animation')
  project.duration = timeRange.duration
  project.materials.videos.push({
    id: 'media', type: source.kind === 'image' ? 'photo' : 'video', path: source.file,
    duration: source.kind === 'video' ? us(media.duration) : timeRange.duration, width: media.width, height: media.height
  })
  project.tracks.push({
    id: 'video', type: 'video', name: 'Media', attribute: 0, flag: 0, render_index: 0,
    segments: [{
      id: 'clip', material_id: 'media', source_timerange: timeRange, target_timerange: timeRange,
      clip: identityClip(), volume: 1, speed: 1, render_index: 0, track_render_index: 0,
      common_keyframes: [], extra_material_refs: [], media_animations: animations
    }]
  })

  const subdir = preview ? 'artifact/media-animations/previews' : 'artifact/media-animations'
  const requestedOutput = preview ? undefined : input.output_path
  const output = await prepareOutput(requestedOutput ?? `${subdir}/${runId}.mp4`, workspaceRoot, configuredRoot)
  const staging = await fs.mkdtemp(path.join(workspaceRoot, '.media-animation-'))
  try {
    await validatePath(staging, workspaceRoot)
    signal.throwIfAborted()
    const video = await exportProjectVideo(project, workspaceRoot, path.join(staging, 'video.mp4'), signal)
    const result = {
      animation_id: ids.length === 1 ? ids[0] : null, animation_ids: ids, animations,
      animation_version: MEDIA_ANIMATION_VERSION, fidelity: 'approximation' as const,
      output_path: output, video_url: pathToFileURL(output).href,
      width: video.width, height: video.height, fps: video.fps, duration_seconds: video.duration, size_bytes: video.bytes,
      media: source.kind, source_has_audio: media.hasAudio, used_demo: input.source_path === undefined
    }
    if (!preview) {
      await publish(video.file, output, workspaceRoot, signal)
      return { result }
    }
    const indices = mediaAnimationPreviewFrames(animations, Math.round(video.duration * video.fps), video.fps)
    const { jpeg, timesMs } = await encodedContactSheet(video.file, staging, indices, video.fps, signal)
    const sheetFile = path.join(staging, 'sheet.jpg')
    const previewImage = `${output.slice(0, -4)}.jpg`
    await fs.writeFile(sheetFile, jpeg, { flag: 'wx' })
    await publish(sheetFile, previewImage, workspaceRoot, signal)
    try {
      await publish(video.file, output, workspaceRoot, signal)
    } catch (error) {
      try {
        if (await validatePath(previewImage, workspaceRoot) === previewImage) {
          const [staged, published] = await Promise.all([fs.stat(sheetFile), fs.lstat(previewImage)])
          if (staged.dev === published.dev && staged.ino === published.ino) await fs.unlink(previewImage)
        }
      } catch { /* Do not mask the publication error. */ }
      throw error
    }
    return {
      result: { ...result, preview_image_path: previewImage, keyframe_frames: indices, keyframe_times_ms: timesMs }, jpeg
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function renderMediaAnimationVideo(input: MediaAnimationRenderInput, context: RenderContext) {
  return render(input, context, false)
}

export function renderMediaAnimationPreview(input: MediaAnimationRenderInput, context: RenderContext) {
  return render(input, context, true)
}
