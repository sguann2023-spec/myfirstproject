import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ execute: vi.fn(), log: vi.fn(), realExecute: undefined as any, handlers: new Map<string, any>(), resources: '', output: { width: 64, height: 48, duration: 1, audio: false } }))
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  state.realExecute = promisify(actual.execFile)
  return { ...actual, execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: state.execute }) }
})
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn(), info: state.log }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => state.resources }))
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: class {
    server = { setRequestHandler: (schema: any, handler: any) => state.handlers.set(schema.shape.method.value, handler) }
  }
}))

import LocalVideoProjectServer, { LOCAL_VIDEO_LIMITS, parseLocalVideoProject } from '../local-video-project'

const resources = fileURLToPath(new URL('../../../../resources', import.meta.url))
const ffmpeg = path.join(resources, 'ffmpeg', process.platform, process.arch, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
let root: string
let outside: string
const render = 'render_local_video_project'
const compare = 'compare_local_video_reference'
const otio = 'export_local_video_otio'
const project = () => ({ version: 1, width: 64, height: 48, fps: 10, clips: [{ type: 'video', source: 'source.mp4', duration: 1 }] })
const writeProject = (p: unknown = project()) => fs.writeFileSync(path.join(root, 'project.json'), JSON.stringify(p))
const call = (name = render, args: Record<string, unknown> = { projectPath: 'project.json', outputPath: 'out.mp4' }, signal = new AbortController().signal) =>
  state.handlers.get('tools/call')({ params: { name, arguments: args } }, { signal })
const data = (result: any) => JSON.parse(result.content[0].text)
const staging = () => fs.readdirSync(root).filter(f => f.startsWith('.local-video-'))
const layer = () => ({ kind: 'title', source: 'image.png', offset: 0.2, duration: 0.3, x: 8, y: 4, width: 16, height: 12 })
const audioTrack = () => ({ role: 'narration', source: 'audio.wav', start: 0.1, duration: 0.3, offset: 0.2, volume: 0.5 })

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-video-project-')))
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-video-outside-')))
  state.resources = root
  const binDir = path.join(root, 'ffmpeg', process.platform, process.arch)
  fs.mkdirSync(binDir, { recursive: true })
  for (const kind of ['ffmpeg', 'ffprobe']) fs.writeFileSync(path.join(binDir, kind + (process.platform === 'win32' ? '.exe' : '')), 'mock binary')
  fs.writeFileSync(path.join(root, 'source.mp4'), 'mock video')
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#0000ff' } }).png().toFile(path.join(root, 'image.png'))
  fs.writeFileSync(path.join(root, 'audio.wav'), 'mock audio')
  state.output = { width: 64, height: 48, duration: 1, audio: false }
  state.handlers.clear()
  state.log.mockClear()
  state.execute.mockReset().mockImplementation(async (binary, args) => {
    if (String(binary).includes('ffprobe')) {
      const output = ['render.mp4', 'completed.mp4'].includes(path.basename(args.at(-1)))
      const audio = output ? state.output.audio : String(args.at(-1)).endsWith('.wav')
      return { stdout: JSON.stringify({ format: { duration: output ? state.output.duration : 10, format_name: 'mov,mp4,m4a,3gp,3g2,mj2' }, streams: [
        { codec_type: 'video', width: output ? state.output.width : 64, height: output ? state.output.height : 48 },
        ...(audio ? [{ codec_type: 'audio', duration: output ? state.output.duration : 10 }] : [])
      ] }), stderr: '' }
    }
    fs.writeFileSync(args.at(-1), 'mock rendered MP4')
    return { stdout: '', stderr: '' }
  })
  writeProject()
  new LocalVideoProjectServer(root)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
})

describe('restricted project and MCP contract', () => {
  it('advertises exactly three strict file-driven tools', async () => {
    const { tools } = await state.handlers.get('tools/list')()
    expect(tools.map((t: any) => t.name)).toEqual([render, compare, otio])
    for (const t of tools) {
      expect(t.inputSchema.additionalProperties).toBe(false)
      expect(t.inputSchema.required).toEqual(['projectPath', 'outputPath'])
      expect(t.description).toContain('5 minute')
    }
  })
  it.each([null, [], { ...project(), version: 2 }, { ...project(), width: 65 }, { ...project(), height: 1920, width: 1920 },
    { ...project(), fps: 61 }, { ...project(), clips: [] }, { ...project(), clips: Array(33).fill(project().clips[0]) },
    { ...project(), filters: '-y' }, { ...project(), audio: { source: 'audio.wav', volume: 3 } },
    { ...project(), clips: [{ ...project().clips[0], duration: 0.15 }] },
    { ...project(), clips: [{ ...project().clips[0], duration: 0 }] },
    { ...project(), clips: [{ ...project().clips[0], duration: 601 }] },
    { ...project(), clips: [{ ...project().clips[0], duration: 400 }, { ...project().clips[0], duration: 400 }] },
    { ...project(), clips: [{ ...project().clips[0], fit: 'invalid' }] },
    { ...project(), clips: [{ ...project().clips[0], zoom: 5 }] },
    { ...project(), clips: [{ ...project().clips[0], crop: { x: -1, y: 0, width: 20, height: 20 } }] },
    { ...project(), clips: [{ type: 'image', source: 'image.png', start: 1, duration: 1 }] }
  ])('rejects invalid project without subprocess: %j', async p => {
    writeProject(p)
    expect((await call()).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects non-finite values and arbitrary nested keys', () => {
    for (const patch of [{ duration: Infinity }, { start: NaN }, { source: 'bad\0.mp4' }, { constructor: 'bad' }, { ffmpegArgs: ['-y'] }]) {
      expect(() => parseLocalVideoProject({ ...project(), clips: [{ ...project().clips[0], ...patch }] })).toThrow()
    }
  })
  it('rejects malformed and oversized JSON', async () => {
    fs.writeFileSync(path.join(root, 'project.json'), '{bad')
    expect((await call()).isError).toBe(true)
    fs.writeFileSync(path.join(root, 'project.json'), ' '.repeat(LOCAL_VIDEO_LIMITS.jsonBytes + 1))
    expect((await call()).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects unknown tools, raw args and invalid path values', async () => {
    expect((await call('unknown')).isError).toBe(true)
    for (const args of [{ projectPath: null, outputPath: 'out.mp4' }, { projectPath: 'project.json', outputPath: 'out.mp4', args: ['-y'] },
      { projectPath: 'project.json', outputPath: 'out.mov' }, { projectPath: 'project.json', outputPath: 'missing/out.mp4' }]) {
      expect((await call(render, args)).isError).toBe(true)
    }
    expect(state.execute).not.toHaveBeenCalled()
  })
})

describe('filesystem and resource boundaries', () => {
  it('anchors relative media paths to workspace rather than JSON directory', async () => {
    fs.mkdirSync(path.join(root, 'spec'))
    fs.copyFileSync(path.join(root, 'project.json'), path.join(root, 'spec/project.json'))
    expect(data(await call(render, { projectPath: 'spec/project.json', outputPath: 'out.mp4' })).ok).toBe(true)
    expect(state.execute.mock.calls[0][1].at(-1)).toMatch(/\.local-video-.*\/inputs\/0\/source\.mp4$/)
  })
  it.each(['https://example.com/source.mp4', 'concat:source.mp4', 'source.m3u8', 'source.txt', 'missing.mp4', '.'])('rejects unsafe source %s', async source => {
    writeProject({ ...project(), clips: [{ ...project().clips[0], source }] })
    expect((await call()).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects external paths and symlink escape; allows explicitly authorized input', async () => {
    const source = path.join(outside, 'external.mp4')
    fs.writeFileSync(source, 'video')
    fs.symlinkSync(outside, path.join(root, 'escape'), 'dir')
    writeProject({ ...project(), clips: [{ ...project().clips[0], source: 'escape/external.mp4' }] })
    expect((await call()).isError).toBe(true)
    expect((await call(render, { projectPath: 'project.json', outputPath: path.join(outside, 'out.mp4') })).isError).toBe(true)
    new LocalVideoProjectServer(root, [outside])
    expect(data(await call()).ok).toBe(true)
  })
  it('rejects existing outputs, source overwrite and dangling symlink outputs', async () => {
    fs.writeFileSync(path.join(root, 'out.mp4'), 'keep me')
    expect((await call()).isError).toBe(true)
    expect(fs.readFileSync(path.join(root, 'out.mp4'), 'utf8')).toBe('keep me')
    expect((await call(render, { projectPath: 'project.json', outputPath: 'source.mp4' })).isError).toBe(true)
    fs.symlinkSync(path.join(root, 'missing.mp4'), path.join(root, 'dangling.mp4'))
    expect((await call(render, { projectPath: 'project.json', outputPath: 'dangling.mp4' })).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects race-time output collision without deleting winner', async () => {
    const original = state.execute.getMockImplementation()!
    state.execute.mockImplementation(async (...args) => {
      const result = await original(...args)
      if (String(args[0]).includes('ffprobe') && String(args[1].at(-1)).endsWith('render.mp4')) fs.writeFileSync(path.join(root, 'out.mp4'), 'winner')
      return result
    })
    expect((await call()).isError).toBe(true)
    expect(fs.readFileSync(path.join(root, 'out.mp4'), 'utf8')).toBe('winner')
    expect(staging()).toEqual([])
  })
  it('rejects empty and oversized media before spawning', async () => {
    fs.writeFileSync(path.join(root, 'source.mp4'), '')
    expect((await call()).isError).toBe(true)
    const fd = fs.openSync(path.join(root, 'source.mp4'), 'w')
    fs.ftruncateSync(fd, LOCAL_VIDEO_LIMITS.inputBytes + 1)
    fs.closeSync(fd)
    expect((await call()).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('fails safely when bundled FFmpeg is missing without a PATH fallback', async () => {
    state.resources = outside
    expect(data(await call()).error).toContain('Bundled ffmpeg')
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
  })
  it('bounds total distinct input bytes before spawning', async () => {
    const clips = Array.from({ length: 5 }, (_, i) => {
      const source = `large-${i}.mp4`
      const fd = fs.openSync(path.join(root, source), 'w')
      fs.ftruncateSync(fd, LOCAL_VIDEO_LIMITS.inputBytes)
      fs.closeSync(fd)
      return { type: 'video', source, duration: 1 }
    })
    writeProject({ ...project(), clips })
    expect(data(await call()).error).toContain('2GB')
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('bounds intermediate and final output bytes, cleans up and never publishes', async () => {
    const original = state.execute.getMockImplementation()!
    for (const target of ['clip-0.mp4', 'render.mp4']) {
      state.execute.mockImplementation(async (...args) => {
        const result = await original(...args)
        if (String(args[0]).includes('ffmpeg') && !String(args[0]).includes('ffprobe') && String(args[1].at(-1)).endsWith(target)) {
          const fd = fs.openSync(args[1].at(-1), 'r+')
          fs.ftruncateSync(fd, LOCAL_VIDEO_LIMITS.outputBytes + 1)
          fs.closeSync(fd)
        }
        return result
      })
      expect((await call()).isError).toBe(true)
      expect(staging()).toEqual([])
      expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
    }
  })
  it('rejects excess decoded pixels, missing streams, invalid duration and out-of-bounds crop', async () => {
    for (const probe of [{ streams: [{ codec_type: 'video', width: 10000, height: 10000 }], format: { duration: 10 } },
      { streams: [] }, { streams: [{ codec_type: 'video', width: 64, height: 48 }] }]) {
      state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      expect((await call()).isError).toBe(true)
    }
    writeProject({ ...project(), clips: [{ ...project().clips[0], crop: { x: 40, y: 0, width: 40, height: 40 } }] })
    expect(data(await call()).error).toContain('Crop exceeds')
    expect(staging()).toEqual([])
  })
})

describe('render, comparison and dependency-free OTIO', () => {
  it('renders sequential video/image crops and optional padded audio using fixed argument arrays', async () => {
    writeProject({ ...project(), clips: [
      { type: 'video', source: 'source.mp4', duration: 0.5, start: 0.2, fit: 'cover', zoom: 1.5, crop: { x: 0, y: 0, width: 40, height: 40 } },
      { type: 'image', source: 'image.png', duration: 0.5 }
    ], audio: { source: 'audio.wav', start: 0.1, volume: 0.5 } })
    state.output.audio = true
    expect(data(await call())).toMatchObject({ ok: true, durationSeconds: 1, clipCount: 2, hasAudio: true, relativePath: 'out.mp4', width: 64, height: 48 })
    const renders = state.execute.mock.calls.filter(([binary]) => !String(binary).includes('ffprobe'))
    expect(renders).toHaveLength(3)
    expect(renders[0][1]).toContain('0.2')
    expect(renders[0][1].join(' ')).toContain('crop=40:40:0:0,crop=')
    expect(renders[0][1].join(' ')).toContain('scale=96:72')
    expect(renders[1][1]).toContain('-loop')
    expect(renders[2][1].join(' ')).toContain('concat=n=2:v=1:a=0')
    expect(renders[2][1].join(' ')).toContain('volume=0.5,apad,atrim=duration=1')
    for (const [, args, options] of state.execute.mock.calls) {
      expect(options).toMatchObject({ shell: false, killSignal: 'SIGKILL', maxBuffer: LOCAL_VIDEO_LIMITS.processBuffer })
      expect(args).toContain('file')
      expect(options.signal).toBeInstanceOf(AbortSignal)
    }
    expect(staging()).toEqual([])
  })
  it('compares left project and right reference at double canvas width', async () => {
    expect(data(await call(compare)).error).toContain('reference')
    writeProject({ ...project(), reference: { source: 'source.mp4', start: 1 } })
    state.output.width = 128
    expect(data(await call(compare))).toMatchObject({ ok: true, width: 128, height: 48 })
    expect(state.execute.mock.calls.some(([, args]) => args.join(' ').includes('[project][reference]hstack=inputs=2'))).toBe(true)
  })
  it('exports valid OTIO structure with file URLs, frame ranges and metadata without any executable', async () => {
    writeProject({ ...project(), audio: { source: 'audio.wav', volume: 0.5 }, clips: [
      { type: 'video', source: pathToFileURL(path.join(root, 'source.mp4')).href, start: 0.2, duration: 0.5, zoom: 2 },
      { type: 'image', source: 'image.png', duration: 0.5 }
    ] })
    state.resources = outside
    const result = data(await call(otio, { projectPath: 'project.json', outputPath: 'out.otio' }))
    expect(result).toMatchObject({ ok: true, format: 'otio', durationSeconds: 1 })
    const timeline = JSON.parse(fs.readFileSync(result.outputPath, 'utf8'))
    expect(timeline.OTIO_SCHEMA).toBe('Timeline.1')
    expect(timeline.tracks.OTIO_SCHEMA).toBe('Stack.1')
    const [video, audio] = timeline.tracks.children
    expect(video.kind).toBe('Video')
    expect(video.children[0].source_range).toMatchObject({ start_time: { value: 2, rate: 10 }, duration: { value: 5, rate: 10 } })
    expect(video.children[0].media_references.DEFAULT_MEDIA.target_url).toBe(pathToFileURL(path.join(root, 'source.mp4')).href)
    expect(video.children[1].metadata.local_video_project.type).toBe('image')
    expect(audio.children[0].source_range.duration.value).toBe(10)
    expect(audio.children[0].metadata.local_video_project.volume).toBe(0.5)
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
  })
  it('rejects overlong clip/reference/audio ranges and truncated output', async () => {
    writeProject({ ...project(), clips: [{ ...project().clips[0], start: 10 }] })
    expect(data(await call()).error).toContain('Clip range')
    writeProject({ ...project(), reference: { source: 'source.mp4', start: 10 } })
    expect(data(await call(compare)).error).toContain('Reference range')
    writeProject({ ...project(), audio: { source: 'audio.wav', start: 10 } })
    expect(data(await call()).error).toContain('Audio start')
    writeProject()
    state.output.duration = 0.1
    expect(data(await call()).error).toContain('does not match')
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
    expect(staging()).toEqual([])
  })
  it('bounds subprocess errors and removes staging on failure', async () => {
    state.execute.mockRejectedValue(new Error('x'.repeat(5000)))
    expect(data(await call()).error.length).toBeLessThanOrEqual(2048)
    expect(staging()).toEqual([])
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
  })
})

describe('stable bounded input snapshots', () => {
  it.each(['symlink', 'inode', 'grow'])('rejects source replacement after validation: %s', async mode => {
    const source = path.join(root, 'source.mp4')
    const external = path.join(outside, 'external.mp4')
    fs.writeFileSync(external, 'outside secret')
    const open = fsPromises.open.bind(fsPromises)
    let replaced = false
    vi.spyOn(fsPromises, 'open').mockImplementation(async (...args: Parameters<typeof fsPromises.open>) => {
      if (args[0] === source && !replaced) {
        replaced = true
        if (mode === 'grow') {
          const fd = fs.openSync(source, 'r+')
          fs.ftruncateSync(fd, LOCAL_VIDEO_LIMITS.inputBytes + 1); fs.closeSync(fd)
        } else {
          fs.renameSync(source, `${source}.original`)
          if (mode === 'symlink') fs.symlinkSync(external, source)
          else fs.writeFileSync(source, 'new media!')
        }
      }
      return open(...args)
    })
    expect((await call()).isError).toBe(true)
    expect(replaced).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
  })
  it.each(['truncate', 'grow', 'cancel'])('rejects a source changing during bounded fd copy: %s', async mode => {
    const source = path.join(root, 'source.mp4')
    const open = fsPromises.open.bind(fsPromises)
    const controller = new AbortController()
    vi.spyOn(fsPromises, 'open').mockImplementation(async (...args: Parameters<typeof fsPromises.open>) => {
      const handle = await open(...args)
      if (args[0] === source) {
        const read = handle.read.bind(handle)
        let changed = false
        vi.spyOn(handle, 'read').mockImplementation(async (...params: any[]) => {
          const result = await (read as any)(...params)
          if (!changed) {
            changed = true
            if (mode === 'cancel') controller.abort(new Error('cancel snapshot'))
            else if (mode === 'truncate') fs.truncateSync(source, 1)
            else fs.appendFileSync(source, 'growth')
          }
          return result
        })
      }
      return handle
    })
    expect((await call(render, undefined, controller.signal)).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
  })
  it('rejects a replaced parent directory even though O_NOFOLLOW only guards the leaf', async () => {
    const dir = path.join(root, 'media')
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'source.mp4'), 'safe media')
    fs.writeFileSync(path.join(outside, 'source.mp4'), 'outside secret')
    writeProject({ ...project(), clips: [{ ...project().clips[0], source: 'media/source.mp4' }] })
    const open = fsPromises.open.bind(fsPromises)
    let replaced = false
    vi.spyOn(fsPromises, 'open').mockImplementation(async (...args: Parameters<typeof fsPromises.open>) => {
      if (args[0] === path.join(dir, 'source.mp4') && !replaced) {
        replaced = true
        fs.renameSync(dir, `${dir}-original`)
        fs.symlinkSync(outside, dir, 'dir')
      }
      return open(...args)
    })
    expect((await call()).isError).toBe(true)
    expect(replaced).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
  })
  it('decodes only immutable snapshots even when originals are replaced after probing starts', async () => {
    const source = path.join(root, 'source.mp4')
    const external = path.join(outside, 'external.mp4')
    fs.writeFileSync(external, 'outside secret')
    const execute = state.execute.getMockImplementation()!
    let replaced = false
    state.execute.mockImplementation(async (...args) => {
      if (!replaced) {
        replaced = true
        fs.renameSync(source, `${source}.original`)
        fs.symlinkSync(external, source)
      }
      for (const arg of args[1]) if (typeof arg === 'string' && arg.endsWith('/source.mp4')) {
        expect(arg).not.toBe(source)
        expect(fs.readFileSync(arg, 'utf8')).toBe('mock video')
      }
      return execute(...args)
    })
    expect(data(await call()).ok).toBe(true)
    expect(staging()).toEqual([])
  })
  it.each([0.2, undefined, 'NaN'])('rejects truncated or unknown final audio duration: %s', async duration => {
    writeProject({ ...project(), audio: { source: 'audio.wav' } })
    state.output.audio = true
    const execute = state.execute.getMockImplementation()!
    state.execute.mockImplementation(async (...args) => {
      const result = await execute(...args)
      if (String(args[0]).includes('ffprobe') && String(args[1].at(-1)).endsWith('/render.mp4')) {
        const probe = JSON.parse(result.stdout)
        probe.streams.find((s: any) => s.codec_type === 'audio').duration = duration
        result.stdout = JSON.stringify(probe)
      }
      return result
    })
    expect(data(await call()).error).toContain('does not match timeline')
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
    expect(staging()).toEqual([])
  })
})

describe('completed MP4 comparison reuse', () => {
  const setup = (withAudio = false) => {
    fs.writeFileSync(path.join(root, 'completed.mp4'), 'completed video')
    writeProject({ ...project(), clips: [{ ...project().clips[0], source: 'missing-source.mp4' }],
      layers: [{ ...layer(), source: 'missing.png' }], ...(withAudio ? { audioTracks: [{ ...audioTrack(), source: 'missing.wav' }] } : {}), reference: { source: 'source.mp4' } })
    state.output = { width: 64, height: 48, duration: 1, audio: withAudio }
  }
  const reuse = (renderedPath: unknown = 'completed.mp4', outputPath = 'compare.mp4') => call(compare, { projectPath: 'project.json', outputPath, renderedPath })
  it('advertises renderedPath only for compare and rejects it on other tools', async () => {
    const { tools } = await state.handlers.get('tools/list')()
    expect(tools[1].inputSchema.properties.renderedPath.type).toBe('string')
    expect(tools[0].inputSchema.properties.renderedPath).toBeUndefined()
    expect(tools[2].inputSchema.properties.renderedPath).toBeUndefined()
    for (const tool of [render, otio]) expect((await call(tool, { projectPath: 'project.json', outputPath: 'out.mp4', renderedPath: 'completed.mp4' })).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it.each([false, true])('only compares completed MP4/reference without original sources (audio=%s)', async audio => {
    setup(audio)
    const original = state.execute.getMockImplementation()!
    state.execute.mockImplementation(async (...args) => {
      if (String(args[0]).includes('ffmpeg') && !String(args[0]).includes('ffprobe')) state.output.width = 128
      return original(...args)
    })
    const result = data(await reuse())
    expect(result).toMatchObject({ ok: true, reusedRender: true, renderedPath: path.join(root, 'completed.mp4'), hasAudio: audio })
    expect(result.stages.map((s: any) => [s.phase, s.status])).toEqual([['final', 'started'], ['final', 'completed']])
    expect(result.render_v2).toBeUndefined()
    expect(state.log.mock.calls.every(([name]) => name === 'local-video-project')).toBe(true)
    const renders = state.execute.mock.calls.filter(([binary]) => !String(binary).includes('ffprobe'))
    expect(renders).toHaveLength(1)
    expect(renders[0][1].join(' ')).not.toMatch(/concat=|overlay=|amix=|clip-\d|missing/)
    if (audio) expect(renders[0][1].join(' ')).toContain('-map 0:a:0 -c:a copy')
    else expect(renders[0][1]).toContain('-an')
    expect(fs.readFileSync(path.join(root, 'completed.mp4'), 'utf8')).toBe('completed video')
    expect(staging()).toEqual([])
  })
  it.each([null, '', 42, 'https://example.com/a.mp4', 'missing.mp4', 'source.mov', '.'])('rejects invalid renderedPath %s', async source => {
    setup()
    expect((await reuse(source)).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects dimension, duration, format and audio mismatch before encoding', async () => {
    setup(true)
    const good = { format: { duration: 1, format_name: 'mp4' }, streams: [{ codec_type: 'video', width: 64, height: 48, duration: 1 }, { codec_type: 'audio', duration: 1 }] }
    for (const probe of [
      { ...good, streams: [{ codec_type: 'video', width: 128, height: 48, duration: 1 }, good.streams[1]] },
      { ...good, streams: [{ ...good.streams[0], duration: 0.5 }, good.streams[1]] },
      { ...good, streams: [{ ...good.streams[0], duration: 2 }, good.streams[1]] },
      { ...good, format: { duration: 1, format_name: 'matroska' } },
      { ...good, streams: [good.streams[0]] },
      { ...good, streams: [good.streams[0], { codec_type: 'audio', duration: 0.4 }] },
      { ...good, streams: [good.streams[0], { codec_type: 'audio' }] },
      { streams: [] }
    ]) {
      state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      expect((await reuse()).isError).toBe(true)
    }
    setup(false)
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(good), stderr: '' })
    expect((await reuse()).isError).toBe(true)
    expect(state.execute.mock.calls.every(([binary]) => String(binary).includes('ffprobe'))).toBe(true)
    expect(staging()).toEqual([])
  })
  it('enforces authorization, symlink escape, file size and existing-output protection', async () => {
    setup()
    const external = path.join(outside, 'completed.mp4')
    fs.writeFileSync(external, 'external video')
    fs.symlinkSync(external, path.join(root, 'escape.mp4'))
    expect((await reuse(external)).isError).toBe(true)
    expect((await reuse('escape.mp4')).isError).toBe(true)
    expect((await reuse('completed.mp4', 'completed.mp4')).isError).toBe(true)
    fs.writeFileSync(path.join(root, 'keep.mp4'), 'keep')
    expect((await reuse('completed.mp4', 'keep.mp4')).isError).toBe(true)
    expect(fs.readFileSync(path.join(root, 'keep.mp4'), 'utf8')).toBe('keep')
    const fd = fs.openSync(path.join(root, 'completed.mp4'), 'r+')
    fs.ftruncateSync(fd, LOCAL_VIDEO_LIMITS.inputBytes + 1); fs.closeSync(fd)
    expect((await reuse()).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
    new LocalVideoProjectServer(root, [outside])
    state.execute.mockRejectedValueOnce(new Error('authorized probe reached'))
    expect(data(await reuse(external)).error).toContain('authorized probe reached')
  })
})

describe('static layers and multitrack audio', () => {
  it('validates explicit rectangles/timing, bounded arrays and legacy mutual exclusion', async () => {
    const bad = [
      { layers: null }, { audioTracks: {} }, { layers: Array(33).fill(layer()) }, { audioTracks: Array(9).fill(audioTrack()) },
      { audio: { source: 'audio.wav' }, audioTracks: [] },
      ...[{ offset: undefined }, { duration: undefined }, { offset: 0.15 }, { offset: 0.9 }, { x: -1 }, { x: 60 }, { width: 0 }, { y: 4.5 }, { height: undefined }, { kind: 'animated' }, { filter: 'drawtext' }, { script: 'code' }].map(patch => ({ layers: [{ ...layer(), ...patch }] })),
      ...[{ start: undefined }, { duration: undefined }, { offset: undefined }, { offset: 0.9 }, { start: -1 }, { volume: 3 }, { role: 'other' }, { filter: 'amix' }].map(patch => ({ audioTracks: [{ ...audioTrack(), ...patch }] }))
    ]
    for (const patch of bad) {
      writeProject({ ...project(), ...patch })
      expect((await call()).isError, JSON.stringify(patch)).toBe(true)
    }
    writeProject({ ...project(), width: 1920, height: 1080, layers: Array(13).fill({ ...layer(), x: 0, y: 0, width: 1920, height: 1080 }) })
    expect(data(await call()).error).toContain('25M total')
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('rejects disguised PNG and APNG for render and dependency-free OTIO', async () => {
    const file = path.join(root, 'image.png')
    const original = fs.readFileSync(file)
    const animatedChunk = Buffer.alloc(20)
    animatedChunk.writeUInt32BE(8, 0)
    animatedChunk.write('acTL', 4, 'ascii')
    animatedChunk.writeUInt32BE(2, 8)
    for (const bytes of [Buffer.from('not a PNG'), Buffer.concat([original.subarray(0, 33), animatedChunk, original.subarray(33)])]) {
      fs.writeFileSync(file, bytes)
      writeProject({ ...project(), layers: [layer()] })
      expect((await call()).isError).toBe(true)
      expect((await call(otio, { projectPath: 'project.json', outputPath: 'invalid.otio' })).isError).toBe(true)
    }
    expect(state.execute).not.toHaveBeenCalled()
    expect(staging()).toEqual([])
  })
  it('prepares a reusable PNG once and overlays repeated uses before reference comparison', async () => {
    writeProject({ ...project(), layers: [layer(), { ...layer(), kind: 'subtitle', offset: 0.6 }], reference: { source: 'source.mp4' } })
    state.output.width = 128
    const result = data(await call(compare))
    expect(result).toMatchObject({ ok: true, layerCount: 2, audioTrackCount: 0 })
    const final = state.execute.mock.calls.filter(([binary]) => !String(binary).includes('ffprobe')).at(-1)![1]
    const pngInputs = final.filter((arg: string) => arg.endsWith('/layer-0.png'))
    expect(pngInputs).toHaveLength(2)
    const graph = final[final.indexOf('-filter_complex') + 1]
    expect(graph).toContain("overlay=x=8:y=4:enable='gte(round(t*10),2)*lt(round(t*10),5)'")
    expect(graph).toContain('[layered1][reference]hstack')
    expect(result.stages.map((e: any) => [e.phase, e.status])).toEqual([
      ['picture', 'started'], ['picture', 'completed'], ['titles', 'started'], ['titles', 'completed'], ['final', 'started'], ['final', 'completed']
    ])
    expect(state.log.mock.calls.every(([name]) => name === 'local-video-project')).toBe(true)
    expect(staging()).toEqual([])
  })
  it('mixes bounded source ranges with sample-accurate offsets and fixed gain/limiting', async () => {
    writeProject({ ...project(), audioTracks: [audioTrack(), { ...audioTrack(), role: 'bgm', offset: 0.5, volume: 0.2 }] })
    state.output.audio = true
    const result = data(await call())
    expect(result).toMatchObject({ ok: true, audioTrackCount: 2, hasAudio: true })
    const final = state.execute.mock.calls.filter(([binary]) => !String(binary).includes('ffprobe')).at(-1)![1]
    expect(final.join(' ')).toContain('volume=0.5,adelay=9600S:all=1')
    expect(final.join(' ')).toContain('volume=0.2,adelay=24000S:all=1')
    expect(final.join(' ')).toContain('amix=inputs=2:normalize=0')
    expect(final.join(' ')).toContain('alimiter=limit=0.95:level=0:latency=1')
  })
  it('rejects PNG disguise, animated PNG and invalid audio source intervals, reporting the failed phase', async () => {
    fs.copyFileSync(path.join(root, 'image.png'), path.join(root, 'layer.jpg'))
    writeProject({ ...project(), layers: [{ ...layer(), source: 'layer.jpg' }] })
    expect(data(await call()).error).toContain('static PNG')
    const metadata = vi.spyOn(sharp.prototype, 'metadata').mockResolvedValueOnce({ format: 'png', width: 64, height: 48, pages: 2 } as any)
    writeProject({ ...project(), layers: [layer()] })
    expect(data(await call()).error).toContain('single-page')
    metadata.mockRestore()
    expect(state.log.mock.calls.at(-1)).toEqual(['local-video-project', expect.objectContaining({ phase: 'titles', status: 'failed' })])
    writeProject({ ...project(), audioTracks: [{ ...audioTrack(), start: 10 }] })
    expect(data(await call()).error).toContain('Audio track source range')
    expect(state.log.mock.calls.at(-1)).toEqual(['local-video-project', expect.objectContaining({ phase: 'final', status: 'failed' })])
    expect(staging()).toEqual([])
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
  })
  it('exports separate layer/audio tracks with frame ranges, leading/trailing gaps and style warnings', async () => {
    writeProject({ ...project(), layers: [layer(), { ...layer(), kind: 'subtitle', offset: 0, duration: 1 }], audioTracks: [audioTrack(), { ...audioTrack(), role: 'bgm', offset: 0, duration: 1 }] })
    const result = data(await call(otio, { projectPath: 'project.json', outputPath: 'tracks.otio' }))
    expect(result.ok).toBe(true)
    expect(result.warnings[0]).toContain('non-portable')
    const tracks = JSON.parse(fs.readFileSync(result.outputPath, 'utf8')).tracks.children
    expect(tracks.map((t: any) => [t.kind, t.name])).toEqual([['Video', 'Video'], ['Video', 'title-1'], ['Video', 'subtitle-2'], ['Audio', 'narration-1'], ['Audio', 'bgm-2']])
    for (const index of [1, 3]) {
      expect(tracks[index].children.map((c: any) => c.OTIO_SCHEMA)).toEqual(['Gap.1', 'Clip.2', 'Gap.1'])
      expect(tracks[index].children.map((c: any) => c.source_range.duration.value)).toEqual([2, 3, 5])
    }
    expect(tracks[3].children[1].source_range.start_time).toEqual({ OTIO_SCHEMA: 'RationalTime.1', value: 1, rate: 10 })
    expect(tracks[1].children[1].metadata.local_video_project).toMatchObject({ x: 8, y: 4, width: 16, height: 12, kind: 'title' })
    expect(tracks[2].children).toHaveLength(1)
    expect(tracks[4].children).toHaveLength(1)
    expect(state.execute).not.toHaveBeenCalled()
  })
})

describe('cancellation, timeout and concurrency', () => {
  const blockProcess = () => {
    let entered!: () => void
    const started = new Promise<void>(resolve => { entered = resolve })
    state.execute.mockImplementation((_binary, _args, options) => new Promise((_resolve, reject) => {
      entered()
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
    }))
    return started
  }
  it('rejects pre-cancelled requests without work', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    expect(data(await call(render, undefined, controller.signal)).error).toContain('cancelled')
    expect(state.execute).not.toHaveBeenCalled()
  })
  it('forwards cancellation into active subprocess and frees lock/staging', async () => {
    const started = blockProcess()
    const controller = new AbortController()
    const work = call(render, undefined, controller.signal)
    await started
    expect(data(await call(otio, { projectPath: 'project.json', outputPath: 'busy.otio' })).error).toContain('busy')
    controller.abort(new Error('user cancelled'))
    expect(data(await work).error).toContain('user cancelled')
    expect(staging()).toEqual([])
    expect(data(await call(otio, { projectPath: 'project.json', outputPath: 'after.otio' })).ok).toBe(true)
  })
  it('enforces a total deadline and aborts subprocess', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const started = blockProcess()
    const work = call()
    await started
    await vi.advanceTimersByTimeAsync(LOCAL_VIDEO_LIMITS.timeoutMs)
    expect(data(await work).error).toContain('timed out')
    expect(state.execute.mock.calls[0][2].signal.aborted).toBe(true)
    expect(staging()).toEqual([])
  })
})

describe.skipIf(!fs.existsSync(ffmpeg))('real bundled FFmpeg short media', () => {
  it('waits for real cancelled FFmpeg PID exit before snapshot cleanup', async () => {
    state.resources = resources
    writeProject({ ...project(), clips: [{ type: 'image', source: 'image.png', duration: 5 }] })
    const controller = new AbortController()
    let pid: number | undefined
    let closed = false
    state.execute.mockImplementation((binary, args, options) => {
      const task = state.realExecute(binary, args, options)
      if (!String(binary).includes('ffprobe')) {
        task.child.once('close', () => { closed = true })
        task.child.once('spawn', () => {
          pid = task.child.pid
          expect(staging()).toHaveLength(1)
          controller.abort(new Error('real PID cancellation'))
        })
      }
      return task
    })
    const timer = setTimeout(() => controller.abort(new Error('test safety deadline')), 10000)
    const result = await call(render, undefined, controller.signal).finally(() => clearTimeout(timer))
    expect(data(result).error).toContain('real PID cancellation')
    expect(pid).toBeGreaterThan(0)
    expect(closed).toBe(true)
    expect(() => process.kill(pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }))
    expect(staging()).toEqual([])
    expect(fs.existsSync(path.join(root, 'out.mp4'))).toBe(false)
  })
  it('verifies timed transparent PNG overlays and two-track gain/offset mixing from decoded pixels and PCM', async () => {
    state.resources = resources
    state.execute.mockImplementation(state.realExecute)
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x48:r=10:d=1.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(root, 'source.mp4')], { timeout: 15000 })
    for (const [name, frequency] of [['voice.wav', 440], ['bgm.wav', 880]] as const) {
      execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=1.2`, path.join(root, name)], { timeout: 15000 })
    }
    const rgba = Buffer.alloc(16 * 12 * 4)
    for (let y = 0; y < 12; y++) for (let x = 0; x < 8; x++) { const i = (y * 16 + x) * 4; rgba[i + 1] = 255; rgba[i + 3] = 255 }
    await sharp(rgba, { raw: { width: 16, height: 12, channels: 4 } }).png().toFile(path.join(root, 'title.png'))
    writeProject({ ...project(), layers: [{ ...layer(), source: 'title.png' }, { ...layer(), source: 'title.png', kind: 'subtitle', offset: 0.6, duration: 0.2 }],
      audioTracks: [{ ...audioTrack(), source: 'voice.wav', volume: 0.4 }, { role: 'bgm', source: 'bgm.wav', start: 0.2, duration: 0.6, offset: 0.1, volume: 0.2 }],
      reference: { source: 'source.mp4' } })
    const result = await call()
    expect(result.isError, result.content[0].text).not.toBe(true)
    expect(data(result)).toMatchObject({ hasAudio: true, audioTrackCount: 2, layerCount: 2, durationSeconds: 1 })
    const pixel = (file: string, timestamp: string, x: number) => [...execFileSync(ffmpeg, ['-v', 'error', '-ss', timestamp, '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:8,format=rgb24`, '-f', 'rawvideo', '-'], { timeout: 15000 }).subarray(0, 3)]
    const out = path.join(root, 'out.mp4')
    expect(pixel(out, '0.1', 12)[0]).toBeGreaterThan(200)
    expect(pixel(out, '0.2', 12)[1]).toBeGreaterThan(200)
    expect(pixel(out, '0.4', 12)[1]).toBeGreaterThan(200)
    expect(pixel(out, '0.5', 12)[0]).toBeGreaterThan(200)
    expect(pixel(out, '0.6', 12)[1]).toBeGreaterThan(200)
    expect(pixel(out, '0.8', 12)[0]).toBeGreaterThan(200)
    expect(pixel(out, '0.3', 20)[0]).toBeGreaterThan(200)
    const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', out, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { timeout: 15000 })
    const amplitude = (at: number, frequency: number) => {
      const start = Math.round(at * 48000)
      const count = 2400
      let real = 0, imaginary = 0
      for (let i = 0; i < count; i++) {
        const v = pcm.readFloatLE((start + i) * 4)
        const phase = 2 * Math.PI * frequency * i / 48000
        real += v * Math.cos(phase); imaginary += v * Math.sin(phase)
      }
      return 2 * Math.hypot(real, imaginary) / count
    }
    expect(amplitude(0.12, 880)).toBeGreaterThan(0.015)
    expect(amplitude(0.12, 440)).toBeLessThan(0.005)
    expect(amplitude(0.3, 440)).toBeGreaterThan(0.035)
    expect(amplitude(0.3, 880)).toBeGreaterThan(0.015)
    expect(amplitude(0.3, 440) / amplitude(0.3, 880)).toBeGreaterThan(1.7)
    expect(amplitude(0.55, 440)).toBeLessThan(0.005)
    expect(amplitude(0.55, 880)).toBeGreaterThan(0.015)
    expect(amplitude(0.9, 880)).toBeLessThan(0.002)
    const completedBytes = fs.readFileSync(out)
    for (const name of ['voice.wav', 'bgm.wav', 'title.png']) fs.unlinkSync(path.join(root, name))
    const spec = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'))
    spec.clips[0].source = 'removed-original.mp4'
    writeProject(spec)
    state.execute.mockClear()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Real comparison test deadline')), 15000)
    const comparison = await call(compare, { projectPath: 'project.json', outputPath: 'layer-comparison.mp4', renderedPath: 'out.mp4' }, controller.signal).finally(() => clearTimeout(timer))
    expect(comparison.isError, comparison.content[0].text).not.toBe(true)
    expect(data(comparison)).toMatchObject({ reusedRender: true, renderedPath: out, hasAudio: true, width: 128, height: 48 })
    expect(data(comparison).stages.map((s: any) => s.phase)).toEqual(['final', 'final'])
    const encodeCalls = state.execute.mock.calls.filter(([binary]) => !String(binary).includes('ffprobe'))
    expect(encodeCalls).toHaveLength(1)
    expect(encodeCalls[0][1].join(' ')).not.toMatch(/concat=|overlay=|amix=|clip-\d|voice.wav|bgm.wav|title.png/)
    expect(encodeCalls[0][1].join(' ')).toContain('-map 0:a:0 -c:a copy')
    expect(fs.readFileSync(out)).toEqual(completedBytes)
    const reusedPcm = execFileSync(ffmpeg, ['-v', 'error', '-i', path.join(root, 'layer-comparison.mp4'), '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { timeout: 15000 })
    expect(reusedPcm).toEqual(pcm)
    expect(pixel(path.join(root, 'layer-comparison.mp4'), '0.3', 12)[1]).toBeGreaterThan(200)
    expect(pixel(path.join(root, 'layer-comparison.mp4'), '0.3', 76)[0]).toBeGreaterThan(200)
    expect(staging()).toEqual([])
  })
  it('renders mixed clips, AAC audio and a side-by-side reference; exports OTIO', async () => {
    state.resources = resources
    state.execute.mockImplementation(state.realExecute)
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=96x64:r=10:d=1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(root, 'source.mp4')], { timeout: 15000 })
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=80x80', '-frames:v', '1', path.join(root, 'image.png')], { timeout: 15000 })
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', path.join(root, 'audio.wav')], { timeout: 15000 })
    writeProject({ ...project(), clips: [
      { type: 'video', source: 'source.mp4', start: 0.1, duration: 0.5, fit: 'cover', crop: { x: 8, y: 0, width: 80, height: 64 } },
      { type: 'image', source: 'image.png', duration: 0.5, fit: 'contain', zoom: 1.25 }
    ], audio: { source: 'audio.wav', volume: 0.5 }, reference: { source: 'source.mp4' } })
    const rendered = await call()
    expect(rendered.isError, rendered.content[0].text).not.toBe(true)
    expect(data(rendered)).toMatchObject({ width: 64, height: 48, hasAudio: true, durationSeconds: 1 })
    const compared = await call(compare, { projectPath: 'project.json', outputPath: 'comparison.mp4' })
    expect(compared.isError, compared.content[0].text).not.toBe(true)
    expect(data(compared)).toMatchObject({ width: 128, height: 48, hasAudio: true, durationSeconds: 1 })
    // Decode frames to verify sequencing and the actual left/right layout, not just container metadata.
    const pixel = (file: string, timestamp: string, x: number) => {
      const buffer = execFileSync(ffmpeg, ['-v', 'error', '-ss', timestamp, '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:24,format=rgb24`, '-f', 'rawvideo', '-'], { timeout: 15000 })
      return [...buffer.subarray(0, 3)]
    }
    expect(pixel(path.join(root, 'out.mp4'), '0.2', 32)[0]).toBeGreaterThan(200)
    expect(pixel(path.join(root, 'out.mp4'), '0.7', 32)[2]).toBeGreaterThan(200)
    expect(pixel(path.join(root, 'comparison.mp4'), '0.7', 32)[2]).toBeGreaterThan(200)
    expect(pixel(path.join(root, 'comparison.mp4'), '0.7', 96)[0]).toBeGreaterThan(200)
    expect(data(await call(otio, { projectPath: 'project.json', outputPath: 'real.otio' })).ok).toBe(true)
    writeProject({ ...project(), clips: [{ type: 'image', source: 'image.png', duration: 0.1 }] })
    const singleFrame = await call(render, { projectPath: 'project.json', outputPath: 'single-frame.mp4' })
    expect(singleFrame.isError, singleFrame.content[0].text).not.toBe(true)
    expect(data(singleFrame)).toMatchObject({ hasAudio: false, durationSeconds: 0.1 })
    expect(staging()).toEqual([])
  })
})
