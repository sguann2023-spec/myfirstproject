import { execFile, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import type { Stats } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'

import { expandHome, validatePath } from './filesystem/types'

const execute = promisify(execFile)
const logger = loggerService.withContext('MCPServer:LocalVideoProject')
export const LOCAL_VIDEO_LIMITS = Object.freeze({
  layers: 32, audioTracks: 8,
  jsonBytes: 256 * 1024, clips: 32, duration: 600, inputBytes: 512 * 1024 * 1024,
  totalInputBytes: 2 * 1024 * 1024 * 1024, outputBytes: 512 * 1024 * 1024,
  inputPixels: 25_000_000, stagingBytes: 512 * 1024 * 1024, timeoutMs: 300_000, processBuffer: 1024 * 1024
})
let active = false

type Crop = { x: number; y: number; width: number; height: number }
type Clip = { type: 'video' | 'image'; source: string; start: number; duration: number; fit: 'contain' | 'cover'; zoom: number; crop?: Crop }
type Audio = { source: string; start: number; volume: number }
type AudioTrack = Audio & { role: 'narration' | 'bgm'; duration: number; offset: number }
type Layer = { kind: 'title' | 'subtitle'; source: string; offset: number; duration: number; x: number; y: number; width: number; height: number }
type Project = { version: 1; name: string; width: number; height: number; fps: number; clips: Clip[]; layers: Layer[]; audioTracks: AudioTrack[]; audio?: Audio; reference?: { source: string; start: number } }
type RenderPhase = { phase: 'picture' | 'titles' | 'final'; status: 'started' | 'completed' | 'failed'; elapsedMs: number }
type Probe = { width?: number; height?: number; duration?: number; hasAudio: boolean; audioDuration?: number; formatName?: string }

const contract = 'Reads a strict local JSON file: {version:1,name?,width?,height?,fps?,clips:[{type:"video"|"image",source,duration,start?,fit?:"contain"|"cover",zoom?:1..4,crop?:{x,y,width,height}}],audio?:{source,start?,volume?:0..2},reference?:{source,start?}}. Defaults: 1280x720,24fps,start=0,fit=contain,zoom=1,volume=1. Durations/starts are seconds and must align to project frames; crop is source pixels, centered zoom follows crop. Clips are sequential; source audio is discarded, optional audio starts at timeline zero and is padded/trimmed. Relative paths use workspace, not JSON directory. Only local regular media files in workspace/authorized roots; no shell, URLs, raw filters or arbitrary arguments. 1-32 clips, <=600s, even dimensions <=1920, <=2073600 canvas pixels, <=60fps, <=512MB per input/output, <=2GB total inputs, <=25M decoded pixels. One active call, 5 minute total deadline; cancellation kills subprocesses and removes staging files. Parent of new output must exist; existing outputs are never overwritten.'
export const LOCAL_VIDEO_PROJECT_TOOLS: Tool[] = [
  ['render_local_video_project', 'Render H.264 MP4 with optional AAC audio. '],
  ['compare_local_video_reference', 'Render project on left, JSON reference video on right, each at canvas size. Optional renderedPath reuses a completed MP4 instead of rendering clips/layers or remixing audio; only MP4 and reference sources are read. MP4 must match project duration, canvas and audio presence, with a full-length audio stream when expected. Its audio stream is copied unchanged; this validates structure, not provenance or content equivalence to JSON. Reference must cover full timeline. '],
  ['export_local_video_otio', 'Export an OTIO Timeline JSON without Python, OTIO libraries or FFmpeg. Requires declared clip durations; includes external file references, source ranges, audio gain and transform metadata (editor-specific transforms are not portable OTIO effects). Reference comparison is not an editing track. ']
].map(([name, description]) => ({
  name, description: description + contract + ' Extensions: layers?:[{kind:"title"|"subtitle",source:"reusable.png",offset,duration,x,y,width,height}] (max 32): static single-page PNG only, required frame-aligned offset/duration and integer pixel rectangle within canvas; exact-size scaling, array order is bottom to top. audioTracks?:[{role:"narration"|"bgm",source,start,duration,offset,volume?:0..2}] (max 8): required frame-aligned source start/duration and timeline offset, ranges must fit timeline and source. Mutually exclusive with legacy audio, including empty arrays. Tracks mix additively without normalization, with peak limiting; silence fills gaps, no auto ducking or looping. OTIO keeps separate layer/audio tracks and gaps; positioning, raster style, gain and limiting are not portable effects. local-video-project logs picture (clips), titles (reusable static PNG preparation), final (overlay/mix/encode) stages and returns stages in the summary; MP4 reuse runs final only. No animation, transitions, text scripts or arbitrary filters are supported.',
  inputSchema: {
    type: 'object', properties: { projectPath: { type: 'string', minLength: 1 }, outputPath: { type: 'string', minLength: 1 },
      ...(name === 'compare_local_video_reference' ? { renderedPath: { type: 'string', minLength: 1, description: 'Completed local MP4; relative paths use workspace. Never modified.' } } : {}) },
    required: ['projectPath', 'outputPath'], additionalProperties: false
  }
}))

function object(value: unknown, allowed: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`)
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`Unknown ${label} field: ${key}`)
  return value as Record<string, unknown>
}
function number(value: unknown, fallback: number | undefined, min: number, max: number, label: string, integer = false) {
  const result = value === undefined ? fallback : value
  if (typeof result !== 'number' || !Number.isFinite(result) || result < min || result > max || (integer && !Number.isInteger(result))) {
    throw new Error(`${label} must be ${integer ? 'an integer' : 'a number'} in ${min}..${max}`)
  }
  return result
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || value.includes('\0')) throw new Error(`${label} must be a non-empty string without NUL`)
  return value
}
function frames(seconds: number, fps: number) { return Math.round(seconds * fps) }
function frameTime(value: unknown, fallback: number | undefined, fps: number, min: number, label: string) {
  const n = number(value, fallback, min, LOCAL_VIDEO_LIMITS.duration, label)
  if (Math.abs(n * fps - frames(n, fps)) > 0.000001) throw new Error(`${label} must align to project frames`)
  return n
}
export function parseLocalVideoProject(value: unknown): Project {
  const p = object(value, ['version', 'name', 'width', 'height', 'fps', 'clips', 'audio', 'audioTracks', 'layers', 'reference'], 'project')
  if (p.version !== 1) throw new Error('project.version must be 1')
  const width = number(p.width, 1280, 2, 1920, 'width', true)
  const height = number(p.height, 720, 2, 1920, 'height', true)
  if (width % 2 || height % 2 || width * height > 2073600) throw new Error('Canvas requires even dimensions and <=2073600 pixels')
  const fps = number(p.fps, 24, 1, 60, 'fps', true)
  if (!Array.isArray(p.clips) || !p.clips.length || p.clips.length > LOCAL_VIDEO_LIMITS.clips) throw new Error('clips must contain 1-32 entries')
  const clips: Clip[] = p.clips.map((value, i) => {
    const c = object(value, ['type', 'source', 'start', 'duration', 'fit', 'zoom', 'crop'], `clip ${i}`)
    if (c.type !== 'video' && c.type !== 'image') throw new Error('clip.type must be video or image')
    const start = frameTime(c.start, 0, fps, 0, 'start')
    if (c.type === 'image' && start !== 0) throw new Error('Image start must be zero')
    const duration = frameTime(c.duration, undefined, fps, 1 / fps, 'duration')
    const fit = c.fit ?? 'contain'
    if (fit !== 'contain' && fit !== 'cover') throw new Error('fit must be contain or cover')
    let crop: Crop | undefined
    if (c.crop !== undefined) {
      const v = object(c.crop, ['x', 'y', 'width', 'height'], 'crop')
      crop = { x: number(v.x, undefined, 0, 25000, 'crop.x', true), y: number(v.y, undefined, 0, 25000, 'crop.y', true),
        width: number(v.width, undefined, 2, 25000, 'crop.width', true), height: number(v.height, undefined, 2, 25000, 'crop.height', true) }
    }
    const zoom = number(c.zoom, 1, 1, 4, 'zoom')
    if (Math.ceil(width * zoom / 2) * 2 * Math.ceil(height * zoom / 2) * 2 > LOCAL_VIDEO_LIMITS.inputPixels) throw new Error('Zoom exceeds 25M intermediate pixel boundary')
    return { type: c.type, source: text(c.source, 'source'), start, duration, fit, zoom, crop }
  })
  if (clips.reduce((sum, c) => sum + frames(c.duration, fps), 0) > LOCAL_VIDEO_LIMITS.duration * fps) throw new Error('Timeline exceeds 600 seconds')
  const totalFrames = clips.reduce((sum, c) => sum + frames(c.duration, fps), 0)
  const timing = (entry: Record<string, unknown>, label: string) => {
    const offset = frameTime(entry.offset, undefined, fps, 0, `${label}.offset`)
    const duration = frameTime(entry.duration, undefined, fps, 1 / fps, `${label}.duration`)
    if (frames(offset, fps) + frames(duration, fps) > totalFrames) throw new Error(`${label} range exceeds timeline`)
    return { offset, duration }
  }
  if (p.audio !== undefined && p.audioTracks !== undefined) throw new Error('audio and audioTracks are mutually exclusive')
  const array = (value: unknown, max: number, label: string): unknown[] => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > max) throw new Error(`${label} must be an array of at most ${max} entries`)
    return value
  }
  const layers: Layer[] = array(p.layers, LOCAL_VIDEO_LIMITS.layers, 'layers').map(value => {
    const l = object(value, ['kind', 'source', 'offset', 'duration', 'x', 'y', 'width', 'height'], 'layer')
    if (l.kind !== 'title' && l.kind !== 'subtitle') throw new Error('layer.kind must be title or subtitle')
    const x = number(l.x, undefined, 0, width - 1, 'layer.x', true)
    const y = number(l.y, undefined, 0, height - 1, 'layer.y', true)
    const w = number(l.width, undefined, 1, width, 'layer.width', true)
    const h = number(l.height, undefined, 1, height, 'layer.height', true)
    if (x + w > width || y + h > height) throw new Error('Layer rectangle exceeds canvas')
    return { kind: l.kind, source: text(l.source, 'layer.source'), ...timing(l, 'layer'), x, y, width: w, height: h }
  })
  const audioTracks: AudioTrack[] = array(p.audioTracks, LOCAL_VIDEO_LIMITS.audioTracks, 'audioTracks').map(value => {
    const a = object(value, ['role', 'source', 'start', 'duration', 'offset', 'volume'], 'audioTrack')
    if (a.role !== 'narration' && a.role !== 'bgm') throw new Error('audioTrack.role must be narration or bgm')
    return { role: a.role, source: text(a.source, 'audioTrack.source'), start: frameTime(a.start, undefined, fps, 0, 'audioTrack.start'),
      ...timing(a, 'audioTrack'), volume: number(a.volume, 1, 0, 2, 'audioTrack.volume') }
  })
  if (layers.reduce((sum, l) => sum + l.width * l.height, 0) > LOCAL_VIDEO_LIMITS.inputPixels) throw new Error('Layers exceed 25M total prepared pixels')
  let audio: Audio | undefined
  if (p.audio !== undefined) {
    const a = object(p.audio, ['source', 'start', 'volume'], 'audio')
    audio = { source: text(a.source, 'audio.source'), start: frameTime(a.start, 0, fps, 0, 'audio.start'), volume: number(a.volume, 1, 0, 2, 'audio.volume') }
  }
  let reference: Project['reference']
  if (p.reference !== undefined) {
    const r = object(p.reference, ['source', 'start'], 'reference')
    reference = { source: text(r.source, 'reference.source'), start: frameTime(r.start, 0, fps, 0, 'reference.start') }
  }
  return { version: 1, name: p.name === undefined ? 'Local video project' : text(p.name, 'name').slice(0, 200), width, height, fps, clips, layers, audioTracks, audio, reference }
}

function visualFilter(c: Clip, p: Project) {
  const filters = c.crop ? [`crop=${c.crop.width}:${c.crop.height}:${c.crop.x}:${c.crop.y}`] : []
  const w = Math.ceil(p.width * c.zoom / 2) * 2
  const h = Math.ceil(p.height * c.zoom / 2) * 2
  if (c.fit === 'cover') {
    // Crop before scaling so extremely narrow inputs cannot create enormous intermediate frames.
    filters.push(`crop=w='max(2,trunc(min(iw,ih*${w}/${h})/2)*2)':h='max(2,trunc(min(ih,iw*${h}/${w})/2)*2)'`, `scale=${w}:${h}`)
  } else {
    filters.push(`scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2`, `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`)
  }
  filters.push(`crop=${p.width}:${p.height}`, 'setsar=1', `fps=${p.fps}`, 'format=yuv420p', 'setpts=PTS-STARTPTS')
  return filters.join(',')
}

// OTIO's standard schema represents timing and file references; transforms remain explicit metadata.
export function buildLocalVideoOtio(p: Project) {
  const time = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', value: frames(seconds, p.fps), rate: p.fps })
  const range = (start: number, duration: number) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: time(start), duration: time(duration) })
  const clip = (source: string, start: number, duration: number, metadata: Record<string, unknown>) => ({
    OTIO_SCHEMA: 'Clip.2', name: path.basename(source), metadata, source_range: range(start, duration), effects: [], markers: [], enabled: true,
    media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: 'ExternalReference.1', name: path.basename(source), metadata: {}, target_url: pathToFileURL(source).href, available_range: null, available_image_bounds: null } },
    active_media_reference_key: 'DEFAULT_MEDIA'
  })
  const track = (kind: string, children: unknown[], name = kind) => ({ OTIO_SCHEMA: 'Track.1', name, metadata: {}, source_range: null, effects: [], markers: [], enabled: true, kind, children })
  const duration = p.clips.reduce((s, c) => s + frames(c.duration, p.fps), 0) / p.fps
  const children = [track('Video', p.clips.map(c => clip(c.source, c.start, c.duration, { local_video_project: { type: c.type, fit: c.fit, zoom: c.zoom, crop: c.crop ?? null } })))]
  if (p.audio) children.push(track('Audio', [clip(p.audio.source, p.audio.start, duration, { local_video_project: { volume: p.audio.volume, pad_to_timeline: true } })]))
  const gap = (count: number) => ({ OTIO_SCHEMA: 'Gap.1', name: 'Gap', metadata: {}, source_range: range(0, count / p.fps), effects: [], markers: [], enabled: true })
  const positioned = (offset: number, length: number, item: unknown) => {
    const before = frames(offset, p.fps)
    const after = frames(duration, p.fps) - before - frames(length, p.fps)
    return [...(before ? [gap(before)] : []), item, ...(after ? [gap(after)] : [])]
  }
  for (const [i, l] of p.layers.entries()) children.push(track('Video', positioned(l.offset, l.duration,
    clip(l.source, 0, l.duration, { local_video_project: { ...l, source: undefined, raster_style: 'baked PNG', placement: 'metadata only' } })), `${l.kind}-${i + 1}`))
  for (const [i, a] of p.audioTracks.entries()) children.push(track('Audio', positioned(a.offset, a.duration,
    clip(a.source, a.start, a.duration, { local_video_project: { role: a.role, volume: a.volume, offset: a.offset, mix: 'additive, peak limited' } })), `${a.role}-${i + 1}`))
  return { OTIO_SCHEMA: 'Timeline.1', name: p.name, metadata: { local_video_project: { width: p.width, height: p.height, fps: p.fps, source_audio: 'discarded', transforms: 'metadata only' } }, global_start_time: time(0),
    tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', metadata: {}, source_range: null, effects: [], markers: [], enabled: true, children } }
}

class LocalVideoProjectServer {
  public mcpServer: McpServer

  constructor(private workspacePath: string = process.env.WORKSPACE_ROOT || process.cwd(), private accessiblePaths: string[] = []) {
    this.mcpServer = new McpServer({ name: 'local-video-project', version: '1.0.0' }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: LOCAL_VIDEO_PROJECT_TOOLS }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      let acquired = false
      const deadline = new AbortController()
      const timer = setTimeout(() => deadline.abort(new Error('Local video project timed out after 5 minutes')), LOCAL_VIDEO_LIMITS.timeoutMs)
      const signal = extra.signal ? AbortSignal.any([extra.signal, deadline.signal]) : deadline.signal
      try {
        signal.throwIfAborted()
        if (!LOCAL_VIDEO_PROJECT_TOOLS.some(t => t.name === request.params.name)) throw new Error(`Unknown tool: ${request.params.name}`)
        const args = object(request.params.arguments ?? {}, ['projectPath', 'outputPath', ...(request.params.name === 'compare_local_video_reference' ? ['renderedPath'] : [])], 'argument')
        if (active) throw new Error('Local video project renderer is busy; retry after current call')
        active = acquired = true
        return await this.run(request.params.name, args, signal)
      } catch (error) {
        const message = String(signal.aborted ? signal.reason : error instanceof Error ? error.message : error).slice(0, 2048)
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: message }) }] }
      } finally {
        clearTimeout(timer)
        if (acquired) active = false
      }
    })
  }

  private async local(value: unknown) {
    let raw = text(value, 'path')
    if (raw.startsWith('file://')) raw = fileURLToPath(raw)
    if (/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) throw new Error('Only local paths are allowed')
    const absolute = path.resolve(expandHome(this.workspacePath), expandHome(raw))
    for (const root of [this.workspacePath, ...this.accessiblePaths]) {
      try { return { absolute, resolved: await validatePath(absolute, root) } } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('Access denied:')) throw error
      }
    }
    throw new Error('Path is outside workspace and accessible paths')
  }

  private async regular(file: string, limit: number) {
    const s = await fs.stat(file)
    if (!s.isFile() || !s.size || s.size > limit) throw new Error(`Input must be a non-empty regular file <=${limit} bytes`)
    return s.size
  }

  private sameFile(a: Stats, b: Stats) {
    return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
  }

  private async snapshot(source: string, expected: Stats, destination: string, signal: AbortSignal) {
    signal.throwIfAborted()
    // O_NOFOLLOW protects the leaf; realpath plus fd/path identity checks protect replaced ancestors.
    const input = await fs.open(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    try {
      const before = await input.stat()
      if (!before.isFile() || !this.sameFile(before, expected) || (await this.local(source)).resolved !== source ||
        !this.sameFile(await fs.lstat(source), before)) throw new Error('Source changed after validation')
      const output = await fs.open(destination, 'wx', 0o600)
      try {
        const buffer = Buffer.alloc(1024 * 1024)
        let position = 0
        while (position < expected.size) {
          signal.throwIfAborted()
          const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, expected.size - position), position)
          if (!bytesRead) throw new Error('Source truncated during snapshot')
          let written = 0
          while (written < bytesRead) {
            signal.throwIfAborted()
            const { bytesWritten } = await output.write(buffer, written, bytesRead - written, position + written)
            if (!bytesWritten) throw new Error('Snapshot write made no progress')
            written += bytesWritten
          }
          position += bytesRead
        }
        signal.throwIfAborted()
        const { bytesRead } = await input.read(buffer, 0, 1, position)
        if (bytesRead || !this.sameFile(await input.stat(), before) || (await this.local(source)).resolved !== source ||
          !this.sameFile(await fs.lstat(source), before)) throw new Error('Source changed during snapshot')
      } finally { await output.close() }
    } finally { await input.close() }
    signal.throwIfAborted()
  }

  private async absent(file: string) {
    try { await fs.lstat(file) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e }
    throw new Error('Refusing to overwrite existing output')
  }

  private async staticPng(file: string, signal: AbortSignal) {
    const handle = await fs.open(file, 'r')
    try {
      const size = (await handle.stat()).size
      const header = Buffer.alloc(8)
      await handle.read(header, 0, 8, 0)
      if (!header.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Layer file content must be PNG')
      let offset = 8
      // Read chunk headers only: APNG detection must not depend on a decoder ignoring animation.
      for (let i = 0; i < 10000; i++) {
        signal.throwIfAborted()
        const { bytesRead } = await handle.read(header, 0, 8, offset)
        if (bytesRead !== 8) throw new Error('Invalid PNG chunk header')
        const length = header.readUInt32BE(0)
        const kind = header.toString('ascii', 4, 8)
        if (offset + length + 12 > size || (i === 0 && (kind !== 'IHDR' || length !== 13))) throw new Error('Invalid PNG chunk bounds')
        if (kind === 'acTL') throw new Error('Layers require static PNG, not animated APNG')
        if (kind === 'IEND') return
        offset += length + 12
      }
      throw new Error('PNG exceeds 10000 chunk boundary')
    } finally { await handle.close() }
  }

  private async binary(kind: 'ffmpeg' | 'ffprobe') {
    const name = kind + (process.platform === 'win32' ? '.exe' : '')
    const candidates = [path.join(getResourcePath(), 'ffmpeg', process.platform, process.arch, name)]
    if (kind === 'ffprobe') {
      if (process.resourcesPath) candidates.unshift(process.platform === 'darwin'
        ? path.join(process.resourcesPath, '..', 'Frameworks', 'ffprobe', process.platform, process.arch, name)
        : path.join(process.resourcesPath, 'ffprobe', process.platform, process.arch, name))
      const staticPath = (require('ffprobe-static') as { path?: string }).path
      if (staticPath) candidates.push(staticPath.replace(/app\.asar([\\/])/g, 'app.asar.unpacked$1'), staticPath)
    }
    for (const file of candidates) {
      try { if ((await fs.stat(file)).isFile()) return file } catch { /* Try the next packaged location. */ }
    }
    throw new Error(`Bundled ${kind} is unavailable; no PATH fallback or installation is performed`)
  }

  private async process(binary: string, args: string[], signal: AbortSignal, timeout = LOCAL_VIDEO_LIMITS.timeoutMs) {
    signal.throwIfAborted()
    const task = execute(binary, args, { shell: false, windowsHide: true, signal, timeout, killSignal: 'SIGKILL', maxBuffer: LOCAL_VIDEO_LIMITS.processBuffer }) as ReturnType<typeof execute> & { child?: ChildProcess }
    // Abort rejection can precede process exit. Do not remove snapshots until child stdio closes.
    const closed = task.child ? new Promise<void>(resolve => task.child!.once('close', () => resolve())) : Promise.resolve()
    let result: Awaited<ReturnType<typeof execute>>
    try { result = await task } finally { await closed }
    signal.throwIfAborted()
    return result
  }

  private async probe(source: string, kind: 'video' | 'image' | 'audio', signal: AbortSignal): Promise<Probe> {
    if (kind === 'image') {
      // The portable FFprobe build may omit still-image decoders. Load existing Sharp only for renders.
      const { default: sharp } = await import('sharp')
      const metadata = await sharp(source, { limitInputPixels: LOCAL_VIDEO_LIMITS.inputPixels }).metadata()
      signal.throwIfAborted()
      if (path.extname(source).toLowerCase() === '.png' && metadata.format !== 'png') throw new Error('PNG file content must be PNG')
      if (!metadata.width || !metadata.height || metadata.width < 2 || metadata.height < 2 || metadata.width * metadata.height > LOCAL_VIDEO_LIMITS.inputPixels || (metadata.pages ?? 1) > 1) throw new Error('Image must be single-page and within decoded pixel boundary')
      return { width: metadata.width, height: metadata.height, hasAudio: false }
    }
    const result = await this.process(await this.binary('ffprobe'), ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'format=duration,format_name:stream=codec_type,width,height,duration', '-of', 'json', source], signal, 15000)
    const data = JSON.parse(String(result.stdout))
    if (!data || !Array.isArray(data.streams)) throw new Error('Invalid media probe')
    const video = data.streams.find((s: any) => s?.codec_type === 'video')
    const audio = data.streams.find((s: any) => s?.codec_type === 'audio')
    if (kind === 'audio' ? !audio : !video) throw new Error(`Source has no ${kind === 'audio' ? 'audio' : 'video/image'} stream`)
    if (video && (!Number.isInteger(video.width) || !Number.isInteger(video.height) || video.width < 2 || video.height < 2 || video.width * video.height > LOCAL_VIDEO_LIMITS.inputPixels)) throw new Error(`Source exceeds decoded pixel boundary or has invalid dimensions: ${source} (${video.width}x${video.height})`)
    const duration = Number((kind === 'audio' ? audio : video)?.duration ?? data.format?.duration)
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Source must have a known positive duration')
    return { width: video?.width, height: video?.height, duration, hasAudio: !!audio,
      audioDuration: audio?.duration === undefined ? undefined : Number(audio.duration), formatName: data.format?.format_name }
  }

  private async run(tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    const projectPath = (await this.local(args.projectPath)).resolved
    if (path.extname(projectPath).toLowerCase() !== '.json') throw new Error('projectPath must be .json')
    await this.regular(projectPath, LOCAL_VIDEO_LIMITS.jsonBytes)
    const projectStat = await fs.lstat(projectPath)
    const handle = await fs.open(projectPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    let value: unknown
    try {
      signal.throwIfAborted()
      const opened = await handle.stat()
      if (!opened.isFile() || !this.sameFile(projectStat, opened) || (await this.local(projectPath)).resolved !== projectPath) throw new Error('Project changed after validation')
      // A bounded read also protects against a file growing after stat.
      const buffer = Buffer.alloc(LOCAL_VIDEO_LIMITS.jsonBytes + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      if (bytesRead > LOCAL_VIDEO_LIMITS.jsonBytes) throw new Error('Project JSON exceeds size limit')
      if (!this.sameFile(opened, await handle.stat()) || !this.sameFile(opened, await fs.lstat(projectPath))) throw new Error('Project changed during read')
      signal.throwIfAborted()
      value = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
    } finally { await handle.close() }
    const p = parseLocalVideoProject(value)
    const otio = tool === 'export_local_video_otio'
    const compare = tool === 'compare_local_video_reference'
    const reuse = compare && args.renderedPath !== undefined
    if (compare && !p.reference) throw new Error('Comparison requires project.reference')
    const output = await this.local(args.outputPath)
    if (! (otio ? ['.otio', '.json'] : ['.mp4']).includes(path.extname(output.resolved).toLowerCase())) throw new Error('Output extension must be .mp4 for render/compare or .otio/.json for export')
    await this.absent(output.absolute)
    await this.absent(output.resolved)
    if (!(await fs.stat(path.dirname(output.resolved))).isDirectory()) throw new Error('Output parent must exist')
    let inputBytes = 0
    const sourceStats = new Map<string, Stats>()
    const resolveSource = async (source: string, kind: 'video' | 'image' | 'audio') => {
      signal.throwIfAborted()
      const file = (await this.local(source)).resolved
      const extensions = kind === 'image' ? ['.png', '.jpg', '.jpeg', '.webp', '.bmp'] : kind === 'video' ? ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'] : ['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.mp4', '.mov', '.webm', '.mkv']
      if (!extensions.includes(path.extname(file).toLowerCase())) throw new Error(`Unsupported ${kind} file extension`)
      if (!sourceStats.has(file)) {
        const stat = await fs.lstat(file)
        if (!stat.isFile() || !stat.size || stat.size > LOCAL_VIDEO_LIMITS.inputBytes) throw new Error('Source must be a non-empty regular file within input byte boundary')
        sourceStats.set(file, stat)
        inputBytes += stat.size
        if (inputBytes > LOCAL_VIDEO_LIMITS.totalInputBytes) throw new Error('Inputs exceed 2GB total')
      }
      return file
    }
    let renderedPath: string | undefined
    if (reuse) {
      renderedPath = await resolveSource(text(args.renderedPath, 'renderedPath'), 'video')
      if (path.extname(renderedPath).toLowerCase() !== '.mp4') throw new Error('renderedPath must be a completed .mp4')
    } else {
      for (const c of p.clips) c.source = await resolveSource(c.source, c.type)
      if (p.audio) p.audio.source = await resolveSource(p.audio.source, 'audio')
      for (const a of p.audioTracks) a.source = await resolveSource(a.source, 'audio')
      for (const l of p.layers) {
        l.source = await resolveSource(l.source, 'image')
        if (path.extname(l.source).toLowerCase() !== '.png') throw new Error('Layers require static PNG files')
        if (otio) await this.staticPng(l.source, signal)
      }
    }
    if (compare && p.reference) p.reference.source = await resolveSource(p.reference.source, 'video')
    signal.throwIfAborted()
    const totalFrames = p.clips.reduce((s, c) => s + frames(c.duration, p.fps), 0)
    const duration = totalFrames / p.fps
    const staging = await fs.mkdtemp(path.join(path.dirname(output.resolved), '.local-video-'))
    const stagedOutput = path.join(staging, otio ? 'project.otio' : 'render.mp4')
    const phases: RenderPhase[] = []
    const originalRenderedPath = renderedPath
    try {
      if (!otio) {
        await fs.chmod(staging, 0o700)
        const snapshots = new Map<string, string>()
        for (const [source, stat] of sourceStats) {
          const dir = path.join(staging, 'inputs', String(snapshots.size))
          await fs.mkdir(dir, { recursive: true, mode: 0o700 })
          const copy = path.join(dir, path.basename(source))
          await this.snapshot(source, stat, copy, signal)
          snapshots.set(source, copy)
        }
        if (renderedPath) renderedPath = snapshots.get(renderedPath)!
        else {
          for (const c of p.clips) c.source = snapshots.get(c.source)!
          if (p.audio) p.audio.source = snapshots.get(p.audio.source)!
          for (const a of p.audioTracks) a.source = snapshots.get(a.source)!
          for (const l of p.layers) { l.source = snapshots.get(l.source)!; await this.staticPng(l.source, signal) }
        }
        if (compare && p.reference) p.reference.source = snapshots.get(p.reference.source)!
      }
      if (otio) await fs.writeFile(stagedOutput, JSON.stringify(buildLocalVideoOtio(p), null, 2), { flag: 'wx' })
      else if (renderedPath) await this.compareRendered(p, renderedPath, duration, stagedOutput, signal, phases)
      else await this.render(p, compare, duration, staging, stagedOutput, signal, phases)
      signal.throwIfAborted()
      const size = await this.regular(stagedOutput, LOCAL_VIDEO_LIMITS.outputBytes)
      if ((await this.local(output.absolute)).resolved !== output.resolved) throw new Error('Output path changed during render')
      signal.throwIfAborted()
      // Same-filesystem hard link publishes a complete file atomically and refuses collisions.
      await fs.link(stagedOutput, output.resolved)
      return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, projectPath, outputPath: output.resolved,
        relativePath: path.relative(path.resolve(expandHome(this.workspacePath)), output.resolved), format: otio ? 'otio' : 'mp4',
        clipCount: p.clips.length, layerCount: p.layers.length, audioTrackCount: p.audioTracks.length + (p.audio ? 1 : 0), durationSeconds: duration,
        width: p.width * (compare ? 2 : 1), height: p.height, fps: p.fps, hasAudio: !!p.audio || !!p.audioTracks.length, sizeBytes: size,
        ...(otio ? { warnings: ['Crop, fit, zoom, PNG positioning/raster style, audio gain and peak limiting are non-portable metadata; editor support varies. Legacy audio padding may require adjustment on import.'] } : { stages: phases, ...(originalRenderedPath ? { renderedPath: originalRenderedPath, reusedRender: true } : {}) }) }) }] }
    } finally { await fs.rm(staging, { recursive: true, force: true }) }
  }

  private async compareRendered(p: Project, renderedPath: string, duration: number, output: string, signal: AbortSignal, stages: RenderPhase[]) {
    const started = Date.now()
    const log = (status: RenderPhase['status']) => {
      const entry: RenderPhase = { phase: 'final', status, elapsedMs: Date.now() - started }
      stages.push(entry)
      logger.info('local-video-project', entry)
    }
    log('started')
    try {
      const hasAudio = !!p.audio || !!p.audioTracks.length
      const rendered = await this.probe(renderedPath, 'video', signal)
      const tolerance = 1 / p.fps + 0.01
      if (!rendered.formatName?.split(',').includes('mp4') || rendered.width !== p.width || rendered.height !== p.height ||
        Math.abs(rendered.duration! - duration) > tolerance || rendered.hasAudio !== hasAudio ||
        (hasAudio && (!Number.isFinite(rendered.audioDuration) || Math.abs(rendered.audioDuration! - duration) > tolerance))) {
        throw new Error('renderedPath must be MP4 matching project duration, dimensions and full-length audio presence')
      }
      const reference = p.reference!
      const probe = await this.probe(reference.source, 'video', signal)
      if (reference.start + duration > probe.duration! + 0.000001) throw new Error('Reference range exceeds source duration')
      const graph = `[0:v:0]setsar=1,fps=${p.fps},setpts=PTS-STARTPTS[left];[1:v:0]${visualFilter({ type: 'video', source: reference.source, start: 0, duration, fit: 'contain', zoom: 1 }, p)}[reference];[left][reference]hstack=inputs=2:shortest=1[comparison]`
      await this.process(await this.binary('ffmpeg'), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-filter_complex_threads', '1',
        '-protocol_whitelist', 'file', '-threads', '2', '-i', renderedPath,
        '-ss', String(reference.start), '-t', String(duration), '-protocol_whitelist', 'file', '-threads', '2', '-i', reference.source,
        '-filter_complex', graph, '-map', '[comparison]', ...(hasAudio ? ['-map', '0:a:0', '-c:a', 'copy'] : ['-an']),
        '-t', String(duration), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-bf', '0', '-r', String(p.fps), '-threads', '2',
        '-movflags', '+faststart', '-fs', String(LOCAL_VIDEO_LIMITS.outputBytes), output], signal)
      const result = await this.probe(output, 'video', signal)
      if (result.width !== p.width * 2 || result.height !== p.height || Math.abs(result.duration! - duration) > tolerance || result.hasAudio !== hasAudio ||
        (hasAudio && (!Number.isFinite(result.audioDuration) || Math.abs(result.audioDuration! - duration) > tolerance))) throw new Error('Reused comparison output does not match timeline')
      log('completed')
    } catch (error) { log('failed'); throw error }
  }

  private async render(p: Project, compare: boolean, duration: number, staging: string, output: string, signal: AbortSignal, phases: RenderPhase[]) {
    let current: RenderPhase['phase'] = 'picture'
    let phaseStart = Date.now()
    const log = (status: RenderPhase['status']) => {
      const entry = { phase: current, status, elapsedMs: Date.now() - phaseStart }
      phases.push(entry)
      logger.info('local-video-project', entry)
    }
    const next = (phase: RenderPhase['phase']) => { log('completed'); current = phase; phaseStart = Date.now(); log('started') }
    log('started')
    try {
      const binary = await this.binary('ffmpeg')
      const base = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-filter_threads', '1', '-filter_complex_threads', '1']
      // No B-frame reorder: very short MP4 segments must retain their final frame duration.
      const codec = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-bf', '0', '-r', String(p.fps), '-threads', '2']
      const inputs: string[] = []
      let stagedBytes = 0
      for (const [index, c] of p.clips.entries()) {
        const probe = await this.probe(c.source, c.type, signal)
        if (c.type === 'video' && c.start + c.duration > probe.duration! + 0.000001) throw new Error('Clip range exceeds source duration')
        if (c.crop && (c.crop.x + c.crop.width > probe.width! || c.crop.y + c.crop.height > probe.height!)) throw new Error('Crop exceeds source dimensions')
        const part = path.join(staging, `clip-${index}.mp4`)
        await this.process(binary, [...base, ...(c.type === 'image' ? ['-loop', '1', '-framerate', String(p.fps)] : ['-ss', String(c.start)]),
          '-protocol_whitelist', 'file', '-threads', '2', '-i', c.source, '-map', '0:v:0', '-an', '-vf', visualFilter(c, p),
          '-frames:v', String(frames(c.duration, p.fps)), ...codec, '-fs', String(LOCAL_VIDEO_LIMITS.stagingBytes - stagedBytes), part], signal)
        stagedBytes += await this.regular(part, LOCAL_VIDEO_LIMITS.outputBytes)
        if (stagedBytes >= LOCAL_VIDEO_LIMITS.stagingBytes) throw new Error('Intermediate clips exceed 512MB staging boundary')
        inputs.push(part)
      }
      next('titles')
      const prepared: string[] = []
      const cache = new Map<string, string>()
      for (const l of p.layers) {
        signal.throwIfAborted()
        const key = JSON.stringify([l.source, l.width, l.height])
        let file = cache.get(key)
        if (!file) {
          await this.probe(l.source, 'image', signal)
          const { default: sharp } = await import('sharp')
          file = path.join(staging, `layer-${cache.size}.png`)
          await sharp(l.source, { limitInputPixels: LOCAL_VIDEO_LIMITS.inputPixels }).resize(l.width, l.height, { fit: 'fill' }).png().toFile(file)
          signal.throwIfAborted()
          stagedBytes += await this.regular(file, LOCAL_VIDEO_LIMITS.stagingBytes)
          if (stagedBytes >= LOCAL_VIDEO_LIMITS.stagingBytes) throw new Error('Prepared layers exceed staging boundary')
          cache.set(key, file)
        }
        prepared.push(file)
      }
      next('final')
      const args = [...base]
      for (const input of inputs) args.push('-protocol_whitelist', 'file', '-threads', '2', '-i', input)
      const filters = [`${inputs.map((_, i) => `[${i}:v:0]`).join('')}concat=n=${inputs.length}:v=1:a=0[joined]`, `[joined]settb=AVTB,setpts=round(N*1000000/${p.fps})[project]`]
      let video = '[project]'
      let nextIndex = inputs.length
      for (const [i, l] of p.layers.entries()) {
        args.push('-loop', '1', '-framerate', String(p.fps), '-t', String(duration), '-protocol_whitelist', 'file', '-threads', '2', '-i', prepared[i])
        const label = `[layered${i}]`
        // Compare frame numbers, not floating seconds, to keep both half-open boundaries exact.
        filters.push(`${video}[${nextIndex++}:v:0]overlay=x=${l.x}:y=${l.y}:enable='gte(round(t*${p.fps}),${frames(l.offset, p.fps)})*lt(round(t*${p.fps}),${frames(l.offset, p.fps) + frames(l.duration, p.fps)})':shortest=1:eof_action=repeat:format=auto${label}`)
        video = label
      }
      if (compare && p.reference) {
        const probe = await this.probe(p.reference.source, 'video', signal)
        if (p.reference.start + duration > probe.duration! + 0.000001) throw new Error('Reference range exceeds source duration')
        args.push('-ss', String(p.reference.start), '-protocol_whitelist', 'file', '-threads', '2', '-i', p.reference.source)
        filters.push(`[${nextIndex++}:v:0]${visualFilter({ type: 'video', source: p.reference.source, start: 0, duration, fit: 'contain', zoom: 1 }, p)}[reference]`, `${video}[reference]hstack=inputs=2:shortest=1[comparison]`)
        video = '[comparison]'
      }
      if (p.audio) {
        const probe = await this.probe(p.audio.source, 'audio', signal)
        if (p.audio.start >= probe.duration!) throw new Error('Audio start exceeds source duration')
        args.push('-ss', String(p.audio.start), '-protocol_whitelist', 'file', '-threads', '2', '-i', p.audio.source)
        filters.push(`[${nextIndex}:a:0]asetpts=PTS-STARTPTS,volume=${p.audio.volume},apad,atrim=duration=${duration}[audio]`)
      }
      for (const [i, a] of p.audioTracks.entries()) {
        const probe = await this.probe(a.source, 'audio', signal)
        if (a.start + a.duration > probe.duration! + 0.000001) throw new Error('Audio track source range exceeds source duration')
        args.push('-ss', String(a.start), '-t', String(a.duration), '-protocol_whitelist', 'file', '-threads', '2', '-i', a.source)
        filters.push(`[${nextIndex++}:a:0]atrim=duration=${a.duration},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${a.volume},adelay=${Math.round(a.offset * 48000)}S:all=1,apad,atrim=duration=${duration}[mix${i}]`)
      }
      if (p.audioTracks.length) filters.push(`${p.audioTracks.map((_, i) => `[mix${i}]`).join('')}amix=inputs=${p.audioTracks.length}:normalize=0:duration=longest:dropout_transition=0,alimiter=limit=0.95:level=0:latency=1[audio]`)
      args.push('-filter_complex', filters.join(';'), '-map', video)
      if (p.audio || p.audioTracks.length) args.push('-map', '[audio]', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2')
      else args.push('-an')
      args.push('-t', String(duration), ...codec, '-movflags', '+faststart', '-fs', String(LOCAL_VIDEO_LIMITS.outputBytes), output)
      await this.process(binary, args, signal)
      const result = await this.probe(output, 'video', signal)
      const hasAudio = !!p.audio || !!p.audioTracks.length
      const tolerance = 1 / p.fps + 0.01
      if (result.width !== p.width * (compare ? 2 : 1) || result.height !== p.height || Math.abs(result.duration! - duration) > tolerance || result.hasAudio !== hasAudio ||
        (hasAudio && (!Number.isFinite(result.audioDuration) || Math.abs(result.audioDuration! - duration) > tolerance))) throw new Error(`Rendered output does not match timeline; possible resource limit or truncated input: ${JSON.stringify(result)}`)
      log('completed')
    } catch (error) { log('failed'); throw error }
  }
}

export default LocalVideoProjectServer
