import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process'
import { constants, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

import { getResourcePath } from '@main/utils'

const exec = promisify(execFile)
const maxDuration = 600
const localInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov', '-enable_drefs', '0']

export type BeautyOptions = { smooth: number; brighten: number }
type VideoStream = {
  codec_type: string; width?: number; height?: number; start_time?: string; duration?: string
  avg_frame_rate?: string; r_frame_rate?: string; pix_fmt?: string; color_transfer?: string
  sample_aspect_ratio?: string; color_space?: string; color_range?: string
  disposition?: { attached_pic?: number }; side_data_list?: { rotation?: number; side_data_type?: string }[]
}

function frameRate(stream: VideoStream) {
  for (const rate of [stream.avg_frame_rate, stream.r_frame_rate]) {
    const parts = rate?.match(/^(\d+)\/(\d+)$/)
    if (parts && Number(parts[1]) > 0 && Number(parts[2]) > 0 && Number(parts[1]) <= 60 * Number(parts[2])) {
      return { value: rate!, fps: Number(parts[1]) / Number(parts[2]) }
    }
  }
  throw new Error('Video must have a supported frame rate (up to 60 fps)')
}

async function bundledMediaPath(name: 'ffmpeg' | 'ffprobe') {
  const { platform, arch, resourcesPath } = process
  if (!(platform === 'darwin' && ['arm64', 'x64'].includes(arch)) && !(platform === 'win32' && arch === 'x64')) {
    throw new Error('Local beauty supports macOS arm64/x64 and Windows x64')
  }
  const executable = platform === 'win32' ? `${name}.exe` : name
  const development = path.join(getResourcePath(), 'ffmpeg', platform, arch, executable)
  const packaged = name === 'ffprobe' && resourcesPath
    ? path.join(resourcesPath, ...(platform === 'darwin' ? ['..', 'Frameworks'] : []), 'ffprobe', platform, arch, executable)
    : development
  for (const candidate of new Set([packaged, development])) {
    if (await fs.stat(candidate).then(stat => stat.isFile(), () => false)) return candidate
  }
  throw new Error(`Bundled ${name} is unavailable for ${platform}/${arch}`)
}

async function probe(binary: string, source: string, signal: AbortSignal) {
  const { stdout } = await exec(binary, [
    '-v', 'error', ...localInput, '-show_entries',
    'format=duration:stream=codec_type,width,height,start_time,duration,avg_frame_rate,r_frame_rate,pix_fmt,color_transfer,sample_aspect_ratio,color_space,color_range:stream_disposition=attached_pic:stream_side_data=rotation,side_data_type',
    '-of', 'json', source
  ], { windowsHide: true, signal, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 })
  const info = JSON.parse(stdout) as { streams?: VideoStream[]; format?: { duration?: string } }
  const videos = info.streams?.filter(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic) ?? []
  if (videos.length !== 1) throw new Error('Expected exactly one video stream (excluding cover art)')
  const stream = videos[0]
  const { width = 0, height = 0 } = stream
  if (Math.min(width, height) < 32 || Math.max(width, height) > 4096 || width * height > 4096 * 2160) {
    throw new Error('Expected video dimensions between 32 pixels and 4096×2160 (landscape or portrait)')
  }
  if (!['yuv420p', 'yuvj420p', 'yuv422p', 'yuvj422p', 'yuv444p', 'yuvj444p', 'nv12', 'nv21', 'bgr24', 'rgb24'].includes(stream.pix_fmt ?? '') ||
    ['arib-std-b67', 'smpte2084'].includes(stream.color_transfer ?? '') || stream.color_space?.startsWith('bt2020') ||
    stream.side_data_list?.some(entry => /DOVI|Dolby Vision/i.test(entry.side_data_type ?? ''))) {
    throw new Error('Local beauty supports 8-bit SDR video only; HDR and 10-bit media are not converted')
  }
  if (stream.sample_aspect_ratio && !['1:1', '0:1', 'N/A'].includes(stream.sample_aspect_ratio)) {
    throw new Error('Local beauty currently requires square pixels')
  }
  const duration = Math.max(...[stream.duration, info.format?.duration].map(Number).filter(Number.isFinite))
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxDuration) {
    throw new Error('Expected a video with a known duration of up to 10 minutes')
  }
  const rotation = stream.side_data_list?.find(entry => entry.rotation !== undefined)?.rotation ?? 0
  if (rotation % 90) throw new Error('Only quarter-turn rotation metadata is supported')
  const sideways = Math.abs(rotation % 180) === 90
  const start = Number(stream.start_time)
  const matrix = stream.color_space === 'bt709' || (!['smpte170m', 'bt470bg'].includes(stream.color_space ?? '') && height >= 720)
    ? 'bt709' : 'bt601'
  return {
    width: sideways ? height : width, height: sideways ? width : height, rate: frameRate(stream),
    start: Number.isFinite(start) ? start : 0, matrix,
    colorSpace: matrix === 'bt709' ? 'bt709' : stream.color_space === 'bt470bg' ? 'bt470bg' : 'smpte170m',
    audio: info.streams?.some(entry => entry.codec_type === 'audio') ?? false
  }
}

type Child = ChildProcessByStdio<Writable | null, Readable | null, Readable>

function watch(child: Child, label: string) {
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-8192) })
  const done = new Promise<string>((resolve, reject) => {
    child.once('error', error => reject(new Error(`${label}: ${error.message}`)))
    child.once('close', code => code === 0 ? resolve(stderr) : reject(new Error(`${label}: ${stderr.trim() || `exit ${code}`}`)))
  })
  return { done, details: () => stderr.trim() }
}

export async function retouchVideoLocal(source: string, output: string, python: string, worker: string, options: BeautyOptions, signal: AbortSignal) {
  const inputStat = await fs.stat(source)
  if (!inputStat.isFile() || !inputStat.size || inputStat.size > 4 * 1024 ** 3) throw new Error('Expected a nonempty video file up to 4 GiB')
  const destination = path.dirname(output)
  if (!(await fs.stat(destination)).isDirectory()) throw new Error('Output parent directory must exist')
  try { await fs.lstat(output); throw new Error('Refusing to overwrite an existing output') }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }

  signal.throwIfAborted()
  if (!options.smooth && !options.brighten) return { applied: false, output_path: source, reason: 'disabled' as const }
  const [binary, probeBinary] = await Promise.all([bundledMediaPath('ffmpeg'), bundledMediaPath('ffprobe')])
  const directory = await fs.mkdtemp(path.join(destination, '.vectcut-beauty-'))
  const children: Child[] = []
  const pending: Promise<unknown>[] = []
  const stop = () => { for (const child of children) child.kill('SIGKILL') }
  const spawnOptions = { shell: false, windowsHide: true, cwd: directory }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    const snapshot = path.join(directory, 'source.media')
    const handle = await fs.open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 ** 3) throw new Error('Expected a nonempty video file up to 4 GiB')
      await pipeline(handle.createReadStream({ end: stat.size - 1 }), createWriteStream(snapshot, { flags: 'wx' }), { signal })
    } finally {
      await handle.close()
    }
    const info = await probe(probeBinary, snapshot, signal)
    signal.throwIfAborted()
    const temporary = path.join(directory, 'beauty.mp4')
    const common = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-filter_threads', '2']
    const decode = spawn(binary, [
      ...common, ...localInput, '-threads', '2', '-i', snapshot, '-map', '0:V:0',
      '-vf', `setpts=PTS-STARTPTS,fps=${info.rate.value},scale=${info.width}:${info.height}:in_color_matrix=${info.matrix},format=bgr24`,
      '-t', String(maxDuration + 1), '-an', '-sn', '-dn', '-f', 'rawvideo', 'pipe:1'
    ], { ...spawnOptions, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(decode)
    const decoded = watch(decode, 'Video decoding failed')
    pending.push(decoded.done)
    const filter = spawn(python, ['-I', worker, String(info.width), String(info.height), String(options.smooth), String(options.brighten)], {
      ...spawnOptions, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', OMP_NUM_THREADS: '2' }
    })
    children.push(filter)
    const filtered = watch(filter, 'Local beauty filter failed')
    pending.push(filtered.done)
    const encode = spawn(binary, [
      ...common, '-protocol_whitelist', 'pipe', '-f', 'rawvideo', '-pixel_format', 'bgr24', '-video_size', `${info.width}x${info.height}`,
      '-framerate', info.rate.value, '-i', 'pipe:0',
      ...(info.audio ? ['-copyts', '-itsoffset', String(-info.start), ...localInput, '-threads', '2', '-i', snapshot] : []),
      '-map', '0:v:0', ...(info.audio ? ['-map', '1:a?', '-c:a', 'aac', '-af', 'aresample=async=1:first_pts=0'] : []),
      '-vf', `pad=ceil(iw/2)*2:ceil(ih/2)*2,scale=out_color_matrix=${info.matrix}:out_range=tv,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-threads', '4', '-colorspace', info.colorSpace,
      '-color_range', 'tv', '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-n', temporary
    ], { ...spawnOptions, stdio: ['pipe', 'ignore', 'pipe'] })
    children.push(encode)
    const encoded = watch(encode, 'Video encoding failed')
    pending.push(encoded.done, pipeline(decode.stdout, filter.stdin), pipeline(filter.stdout, encode.stdin))
    try { await Promise.all(pending) }
    catch (error) {
      stop()
      await Promise.allSettled(pending)
      signal.throwIfAborted()
      const details = [decoded.details(), filtered.details(), encoded.details()].filter(Boolean).join('\n').slice(-1500)
      throw new Error(`${(error as Error).message}${details ? `\n${details}` : ''}`)
    }
    signal.throwIfAborted()
    const stats = JSON.parse(filtered.details().match(/^BEAUTY_RESULT (.+)$/m)?.[1] ?? '{}') as { frames: number; retouched_frames: number }
    if (!(stats.frames > 0) || !(stats.retouched_frames >= 0) || stats.retouched_frames > stats.frames) throw new Error('Local beauty worker returned invalid frame statistics')
    if (stats.frames > Math.ceil(maxDuration * info.rate.fps)) throw new Error('Decoded video exceeds the 10-minute limit')
    if (!stats.retouched_frames) return { applied: false, output_path: source, reason: 'no_visible_change' as const, ...stats }
    if (!(await fs.stat(temporary)).size) throw new Error('Local beauty produced an empty video')
    signal.throwIfAborted()
    // Publish only a complete file without replacing an existing path. FAT/exFAT lacks hard links.
    try { await fs.link(temporary, output) }
    catch (error) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await fs.copyFile(temporary, output, constants.COPYFILE_EXCL)
    }
    return { applied: true, output_path: output, ...stats }
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    await Promise.allSettled(pending)
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}
