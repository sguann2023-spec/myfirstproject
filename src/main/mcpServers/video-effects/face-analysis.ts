import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { constants, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { z } from 'zod'

import { getResourcePath } from '@main/utils'
import { resolveFfmpegPath, resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'
import { validatePath } from '../filesystem/types'
import { MediaResolver } from '../vectcut-project/media'
import { seconds, type Project, type Segment } from '../vectcut-project/model'
import { effectAnchors, MAX_EFFECT_ANCHORS, type VideoEffect, type VideoEffectRequest } from './model'

const localInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska']
type Stream = { codec_type: string; width: number; height: number; duration?: string; sample_aspect_ratio?: string; disposition?: { attached_pic?: number }; side_data_list?: { rotation?: number }[] }

export async function probeFaceVideo(file: string, signal: AbortSignal) {
  const binary = resolveFfprobePath()
  if (!path.isAbsolute(binary)) throw new Error('Bundled ffprobe is required for auto_face')
  const { stdout } = await promisify(execFile)(binary, [
    '-v', 'error', ...localInput, '-show_entries',
    'stream=codec_type,width,height,duration,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation:format=duration', '-of', 'json', file
  ], { signal, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, windowsHide: true })
  const info = JSON.parse(stdout) as { streams?: Stream[]; format?: { duration?: string } }
  const videos = info.streams?.filter(s => s.codec_type === 'video' && !s.disposition?.attached_pic) ?? []
  if (videos.length !== 1) throw new Error('auto_face requires exactly one video stream')
  const video = videos[0]
  const rotation = video.side_data_list?.find(s => s.rotation !== undefined)?.rotation ?? 0
  if (rotation % 90 || !['1:1', '0:1', 'N/A'].includes(video.sample_aspect_ratio ?? '1:1')) throw new Error('auto_face requires square pixels and quarter-turn rotation')
  const sideways = Math.abs(rotation % 180) === 90
  return { width: sideways ? video.height : video.width, height: sideways ? video.width : video.height, duration: Number(video.duration ?? info.format?.duration) }
}

type Timing = Pick<Segment, 'source_timerange' | 'target_timerange' | 'speed' | 'media_animations'>
type Canvas = Pick<Project, 'canvas_config' | 'fps'>
const detection = z.tuple([z.number(), z.number(), z.number().positive(), z.number()])
type Detection = z.infer<typeof detection>

export async function resolveSource(sourcePath: string, workspaceRoot: string, readRoots: string[]) {
  if (typeof sourcePath !== 'string' || !sourcePath.trim() || /^[\\/]{2}/.test(sourcePath) ||
      (/^[a-z][a-z\d+.-]*:/i.test(sourcePath) && !/^[a-z]:[\\/]/i.test(sourcePath))) {
    throw new Error('Expected a local media path, not a URL or UNC share')
  }
  const requested = path.resolve(workspaceRoot, sourcePath)
  for (const root of [workspaceRoot, ...readRoots]) {
    try { return await validatePath(requested, root) } catch { /* try the next authorized root */ }
  }
  throw new Error('Source is outside the workspace and authorized read paths')
}

export async function validateVideoHeader(file: string) {
  const fd = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  const bytes = Buffer.alloc(12)
  try {
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0)
    if (bytesRead === 12 && (['ftyp', 'moov', 'mdat', 'free', 'wide'].includes(bytes.toString('ascii', 4, 8)) || bytes.readUInt32BE(0) === 0x1a45dfa3)) return
    throw new Error('Expected a valid local MP4, MOV, or WebM container')
  } finally { await fd.close() }
}

/** Match segmentFrameWindow, segmentSourceFrame and the layer's half-open clip clock. */
export function faceSamplePlan(effect: VideoEffect, timing: Timing, fps: number) {
  const { source_timerange: source, target_timerange: target, speed } = timing
  if (![fps, speed, source.duration, target.duration].every(v => Number.isFinite(v) && v > 0) ||
      ![source.start, target.start].every(v => Number.isSafeInteger(v) && v >= 0) || fps > 120 || speed > 100) {
    throw new Error('Invalid video timing for auto_face')
  }
  const frames = Math.max(1, Math.round(seconds(target.start + target.duration) * fps) - Math.round(seconds(target.start) * fps))
  const first = Math.ceil(effect.start * fps - 1e-9)
  const last = Math.min(frames, Math.ceil((effect.end ?? seconds(target.duration)) * fps - 1e-9)) - 1
  if (last < first) throw new Error('auto_face needs at least one visible effect frame')
  const count = Math.min(MAX_EFFECT_ANCHORS, last - first + 1)
  const span = (last - first) / fps
  const start = (Math.round(seconds(source.start) * fps) + first * speed) / fps
  if (start + span * speed >= seconds(source.start + source.duration) + .5 / fps || span * speed > 120 || span > 120) {
    throw new Error('auto_face requires an interval within the source trim and up to 120 seconds; use shorter intervals or manual anchors')
  }
  const step = count === 1 ? 1 / fps : span / (count - 1)
  return { start, count, rate: 1 / (step * speed), times: Array.from({ length: count }, (_, i) => Math.max(0, first / fps - effect.start + i * step)) }
}

/** The clip wrapper transforms both media and effects. Only map object-fit:contain here. */
export function projectFaceAnchors(rows: Detection[], times: number[], width: number, height: number, canvas: Canvas['canvas_config'], scale: number) {
  const fit = Math.min(canvas.width / width, canvas.height / height)
  const unit = Math.min(canvas.width, canvas.height) / 720
  return effectAnchors.parse(rows.map(([x, y, size, rotation], i) => ({
    time: times[i], x: +(.5 + (x - width / 2) * fit / canvas.width).toFixed(7), y: +(.5 + (y - height / 2) * fit / canvas.height).toFixed(7),
    scale: +Math.min(3, Math.max(.2, size * fit / unit * scale)).toFixed(5), rotation: +rotation.toFixed(4)
  })))
}

async function detect(snapshot: string, width: number, height: number, plan: ReturnType<typeof faceSamplePlan>, signal: AbortSignal) {
  const { findBundledPython } = await import('@main/utils/process')
  const python = findBundledPython(), binary = resolveFfmpegPath()
  const worker = path.join(getResourcePath(), 'opencv', 'beauty', 'face_anchors.py')
  if (!python || ![python, binary, worker].every(file => path.isAbsolute(file))) throw new Error('Bundled Python/OpenCV and FFmpeg are required for auto_face')
  const children: ChildProcess[] = []
  const pending: Promise<unknown>[] = []
  const stop = () => { for (const child of children) child.kill('SIGKILL') }
  function watch(child: ChildProcess) {
    children.push(child)
    let error = ''
    child.stderr!.setEncoding('utf8').on('data', chunk => { error = (error + chunk).slice(-1200) })
    pending.push(new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', code => code === 0 ? resolve() : reject(new Error(error.trim() || `exit ${code}`)))
    }))
    return () => error.trim()
  }
  const options = { shell: false, windowsHide: true, cwd: path.dirname(worker) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    // Keep the preceding source frame for trims between PTS values. Round up the
    // input timestamps so a sample takes the last frame at or before its time.
    const seek = Math.max(0, plan.start - 1)
    const filter = `setpts=PTS-${plan.start - seek}/TB,fps=${plan.rate}:start_time=0:round=up,scale=${width}:${height}:flags=area,format=bgr24`
    const decode = spawn(binary, [
      '-v', 'error', '-nostdin', '-xerror', '-filter_threads', '2', ...localInput,
      '-ss', String(seek), '-threads', '2', '-i', snapshot, '-map', '0:V:0', '-vf', filter,
      '-frames:v', String(plan.count), '-an', '-sn', '-dn', '-f', 'rawvideo', 'pipe:1'
    ], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    const decodeError = watch(decode)
    const analyze = spawn(python, ['-I', '-B', worker, String(width), String(height), String(plan.count)], {
      ...options, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, OMP_NUM_THREADS: '2' }
    })
    const analysisError = watch(analyze)
    let output = ''
    analyze.stdout.setEncoding('utf8').on('data', chunk => {
      if (output.length < 128 * 1024) output += chunk
      if (output.length > 128 * 1024) stop()
    })
    pending.push(pipeline(decode.stdout, analyze.stdin))
    try { await Promise.all(pending) } catch (error) {
      stop()
      await Promise.allSettled(pending)
      signal.throwIfAborted()
      throw new Error(`auto_face: ${analysisError() || decodeError() || (error as Error).message}`)
    }
    signal.throwIfAborted()
    return z.array(detection).length(plan.count).parse(JSON.parse(output))
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    await Promise.allSettled(pending)
  }
}

/** Source is an authorized path (or bundled demo). Pin a regular file before probing/decoding. */
export async function analyzeFaceEffects(requests: VideoEffectRequest[], source: string, timing: Timing, project: Canvas, requestSignal?: AbortSignal): Promise<VideoEffect[]> {
  const timeout = AbortSignal.timeout(90_000)
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout
  signal.throwIfAborted()
  if (!path.isAbsolute(source) || /^[\\/]{2}/.test(source)) throw new Error('auto_face requires a local video')
  if (timing.media_animations) throw new Error('Use manual anchors for animated media')
  const resolver = new MediaResolver(path.dirname(source))
  if (await resolver.resolve(source, 'video') !== source) throw new Error('Video source changed while resolving')
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-face-'))
  try {
    const snapshot = path.join(directory, `source${path.extname(source)}`)
    const handle = await fs.open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 ** 3) throw new Error('Expected a nonempty video up to 4 GiB')
      await pipeline(handle.createReadStream({ end: stat.size - 1 }), createWriteStream(snapshot, { flags: 'wx' }), { signal })
    } finally { await handle.close() }
    await validateVideoHeader(snapshot)
    const info = await probeFaceVideo(snapshot, signal)
    if (!(info.duration > 0 && Math.min(info.width, info.height) >= 32 && Math.max(info.width, info.height) <= 8192)) throw new Error('Invalid video dimensions or duration')
    const factor = Math.min(1, 1280 / Math.max(info.width, info.height))
    const width = Math.round(info.width * factor), height = Math.round(info.height * factor)
    const cache = new Map<string, Detection[]>()
    const result: VideoEffect[] = []
    for (const { auto_face, ...effect } of requests) {
      if (auto_face && !effect.anchors) {
        const plan = faceSamplePlan(effect, timing, project.fps)
        if (plan.start + (plan.count - 1) / plan.rate >= info.duration) throw new Error('auto_face interval exceeds the source video')
        const key = `${plan.start}:${plan.rate}:${plan.count}`
        const rows = cache.get(key) ?? await detect(snapshot, width, height, plan, signal)
        cache.set(key, rows)
        effect.anchors = projectFaceAnchors(rows, plan.times, width, height, project.canvas_config, effect.scale)
      }
      result.push(effect)
    }
    signal.throwIfAborted()
    return result
  } finally {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}
