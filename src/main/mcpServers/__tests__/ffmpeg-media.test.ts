import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  execute: vi.fn(),
  realExecute: undefined as any,
  handlers: new Map<string, any>(),
  log: vi.fn()
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  state.realExecute = promisify(actual.execFile)
  return { ...actual, execFile: Object.assign(vi.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: state.execute
  }) }
})
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ error: state.log }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => '/not-bundled-for-tests' }))
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: class {
    server = { setRequestHandler: (schema: any, handler: any) => {
      const method = schema.shape.method.value
      state.handlers.set(method, handler)
    } }
  }
}))

import FfmpegMediaServer from '../ffmpeg-media'

let root: string
let source: string
const probe = {
  format: { duration: '10', format_name: 'mov,mp4', bit_rate: '1000' },
  streams: [
    { index: 0, codec_type: 'video', codec_name: 'h264', width: 3840, height: 2160, avg_frame_rate: '30/1' },
    { index: 1, codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 }
  ]
}
const call = (name: string, args: Record<string, unknown>, signal = new AbortController().signal) =>
  state.handlers.get('tools/call')({ params: { name, arguments: args } }, { signal })
const payload = (result: any) => JSON.parse(result.content[0].text)

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-media-test-')))
  source = path.join(root, 'input.mp4')
  fs.writeFileSync(source, 'mock media')
  state.handlers.clear()
  state.log.mockReset()
  state.execute.mockReset().mockImplementation(async (command, args) => {
    if (String(command).includes('ffprobe')) return { stdout: JSON.stringify(probe), stderr: 'diagnostic warning' }
    if (args.at(-1) !== '-') fs.writeFileSync(args.at(-1), 'frame or media')
    return { stdout: '', stderr: '' }
  })
  new FfmpegMediaServer(root)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('tool contracts and validation', () => {
  it('preserves all existing tools and advertises new limits', async () => {
    const { tools } = await state.handlers.get('tools/list')()
    expect(tools.map((tool: any) => tool.name)).toEqual([
      'extract_audio_from_video', 'capture_frame_at_timestamp', 'get_media_duration', 'trim_media_segment',
      'probe_media', 'detect_silence', 'capture_frames_at_timestamps', 'create_video_proxy'
    ])
    expect(tools[6].inputSchema.properties.timestamps.maxItems).toBe(20)
  })

  it.each([undefined, null, 123, {}, '', 'bad\0path'])('rejects invalid sources: %s', async (value) => {
    expect((await call('probe_media', { source: value })).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })

  it('rejects missing files, directories, unknown arguments and invalid output paths', async () => {
    for (const args of [{ source: `${source}.missing` }, { source: root }, { source, unexpected: true }, { source, toString: 'bad' }]) {
      expect((await call('probe_media', args)).isError).toBe(true)
    }
    expect((await call('capture_frames_at_timestamps', { source, timestamps: [0], outputDir: 42 })).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
  })

  it.each([[], Array(21).fill(0), [NaN], [Infinity], [-1], ['00:60:00'], ['-ss 1'], [{}]].map((timestamps) => [timestamps]))(
    'rejects invalid timestamp batches: %s', async (timestamps) => {
      expect((await call('capture_frames_at_timestamps', { source, timestamps })).isError).toBe(true)
      expect(state.execute).not.toHaveBeenCalled()
    }
  )

  it.each([{ maxWidth: 1921 }, { maxHeight: 0 }, { maxWidth: 1.5 }, { format: 'gif' }])(
    'rejects invalid image bounds and formats: %s', async (args) => {
      expect((await call('capture_frames_at_timestamps', { source, timestamps: [0], ...args })).isError).toBe(true)
      expect(state.execute).not.toHaveBeenCalled()
    }
  )

  it.each([{ noiseDb: '-30' }, { noiseDb: -101 }, { noiseDb: Infinity }, { minDuration: 0 }, { minDuration: 3601 }])(
    'rejects unsafe silence parameters: %s', async (args) => {
      expect((await call('detect_silence', { source, ...args })).isError).toBe(true)
      expect(state.execute).not.toHaveBeenCalled()
    }
  )
})

describe('probe and silence', () => {
  it('returns stream metadata and supports file URLs', async () => {
    const result = payload(await call('probe_media', { source: `file://${source}` }))
    expect(result).toMatchObject({ source, durationSeconds: 10, hasVideo: true, hasAudio: true, streams: probe.streams })
    expect(state.execute.mock.calls[0][2]).toMatchObject({ timeout: 15000, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' })
  })

  it.each(['not JSON', '{oops', 'null', '{"streams":{}}', '{"streams":[null]}', '{"format":[]}'])(
    'handles malformed probe output: %s', async (stdout) => {
      state.execute.mockResolvedValue({ stdout, stderr: '' })
      expect((await call('probe_media', { source })).isError).toBe(true)
    }
  )

  it('keeps unknown duration null instead of coercing null to zero', async () => {
    state.execute.mockResolvedValue({ stdout: JSON.stringify({ format: { duration: null }, streams: [] }), stderr: '' })
    expect(payload(await call('probe_media', { source })).durationSeconds).toBeNull()
  })

  it('parses initial, middle and trailing silence into structured intervals without shell', async () => {
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockResolvedValueOnce({ stdout: '', stderr: [
        '[silencedetect] silence_start: -0.02',
        '[silencedetect] silence_end: 1.5 | silence_duration: 1.52',
        '[silencedetect] silence_start: 3',
        '[silencedetect] silence_end: 4 | silence_duration: 1',
        '[silencedetect] silence_start: 8'
      ].join('\n') })
    const result = payload(await call('detect_silence', { source }))
    expect(result.intervals).toEqual([
      { start: 0, end: 1.5, duration: 1.5 }, { start: 3, end: 4, duration: 1 }, { start: 8, end: 10, duration: 2 }
    ])
    expect(result.totalSilenceSeconds).toBe(4.5)
    const [, args, options] = state.execute.mock.calls[1]
    expect(args).toContain('silencedetect=noise=-30dB:d=0.5')
    expect(args).toContain('0:a:0')
    expect(options.shell).toBeUndefined()
    expect(args.join(' ')).not.toContain('grep')
  })

  it('returns no intervals for non-silent input', async () => {
    expect(payload(await call('detect_silence', { source })).intervals).toEqual([])
  })

  it('fails rather than silently truncating excess intervals', async () => {
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockResolvedValueOnce({ stdout: '', stderr: 'silence_start: 0\nsilence_end: 1\n'.repeat(1001) })
    expect((await call('detect_silence', { source })).content[0].text).toContain('limit exceeded')
  })

  it('requires an audio stream and known duration for silence detection', async () => {
    for (const metadata of [{ streams: [probe.streams[0]] }, { streams: [probe.streams[1]] }]) {
      state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(metadata), stderr: '' })
      expect((await call('detect_silence', { source })).isError).toBe(true)
    }
    expect(state.execute).toHaveBeenCalledTimes(2)
  })
})

describe('batch capture and existing tools', () => {
  it('accepts 20 frames, runs sequentially, preserves order and bounds dimensions', async () => {
    let active = 0
    let peak = 0
    state.execute.mockImplementation(async (command, args) => {
      if (String(command).includes('ffprobe')) return { stdout: JSON.stringify(probe), stderr: '' }
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 1))
      fs.writeFileSync(args.at(-1), 'frame')
      active--
      return { stdout: '', stderr: '' }
    })
    const timestamps = ['00:00:02.5', 0, ...Array(18).fill(1)]
    const result = payload(await call('capture_frames_at_timestamps', { source, timestamps, outputDir: root }))
    expect(result.frames).toHaveLength(20)
    expect(result.frames.map((frame: any) => frame.timestamp)).toEqual([2.5, 0, ...Array(18).fill(1)])
    expect(new Set(result.frames.map((frame: any) => frame.outputPath)).size).toBe(20)
    expect(peak).toBe(1)
    expect(state.execute.mock.calls[1][1]).toContain("scale=w='min(iw,1280)':h='min(ih,720)':force_original_aspect_ratio=decrease")
  })

  it('rejects timestamps at EOF before writing frames', async () => {
    expect((await call('capture_frames_at_timestamps', { source, timestamps: [10], outputDir: root })).isError).toBe(true)
    expect(state.execute).toHaveBeenCalledTimes(1)
  })

  it('rejects audio-only capture', async () => {
    state.execute.mockResolvedValue({ stdout: JSON.stringify({ streams: [probe.streams[1]] }), stderr: '' })
    expect((await call('capture_frames_at_timestamps', { source, timestamps: [0] })).isError).toBe(true)
  })

  it('stops on missing frame output instead of returning success', async () => {
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockResolvedValue({ stdout: '', stderr: '' })
    expect((await call('capture_frames_at_timestamps', { source, timestamps: [0, 1], outputDir: root })).isError).toBe(true)
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['extract_audio_from_video', { format: 'wav', outputPath: 'audio.wav' }],
    ['capture_frame_at_timestamp', { timestamp: '00:00:01', outputPath: 'single.png' }],
    ['get_media_duration', {}],
    ['trim_media_segment', { start: 1, duration: 2, outputPath: 'trim.mp4' }]
  ])('keeps %s callable and passes its signal', async (name, args) => {
    const signal = new AbortController().signal
    const parameters = { ...args, source } as any
    if (parameters.outputPath) parameters.outputPath = path.join(root, parameters.outputPath)
    expect(payload(await call(name, parameters, signal)).ok).toBe(true)
    expect(state.execute.mock.calls.every((entry) => entry[2].signal === signal)).toBe(true)
  })

  it('validates legacy timestamp syntax and trim ranges', async () => {
    expect((await call('capture_frame_at_timestamp', { source, timestamp: 'junk' })).isError).toBe(true)
    expect((await call('trim_media_segment', { source, start: 2, end: 1 })).isError).toBe(true)
    expect((await call('trim_media_segment', { source, start: 2, duration: 0 })).isError).toBe(true)
  })
})

describe('cancellation and bounded failures', () => {
  it('propagates pre-cancellation without launching a process', async () => {
    const controller = new AbortController()
    const reason = new Error('cancel before start')
    controller.abort(reason)
    await expect(call('probe_media', { source }, controller.signal)).rejects.toBe(reason)
    expect(state.execute).not.toHaveBeenCalled()
  })

  it('does not launch another frame when cancelled after the first frame is written', async () => {
    const controller = new AbortController()
    const reason = new Error('cancel between frames')
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockImplementationOnce(async (_command, args) => {
        fs.writeFileSync(args.at(-1), 'first frame')
        controller.abort(reason)
        return { stdout: '', stderr: '' }
      })
    await expect(call('capture_frames_at_timestamps', { source, timestamps: [0, 1], outputDir: root }, controller.signal)).rejects.toBe(reason)
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it('terminates an actual subprocess using the request cancellation signal', async () => {
    const controller = new AbortController()
    const reason = new Error('cancel actual subprocess')
    let child: any
    state.execute.mockImplementationOnce((_command, _args, options) => {
      const running = state.realExecute(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options)
      child = running.child
      child.once('spawn', () => controller.abort(reason))
      return running
    })
    await expect(call('probe_media', { source }, controller.signal)).rejects.toBe(reason)
    expect(child.killed).toBe(true)
  })

  it.each(['probe_media', 'detect_silence', 'capture_frames_at_timestamps', 'extract_audio_from_video'])(
    'propagates cancellation during %s processing', async (name) => {
      const controller = new AbortController()
      const reason = new Error('cancel during process')
      let started!: () => void
      const ready = new Promise<void>((resolve) => { started = resolve })
      if (name !== 'probe_media') state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      state.execute.mockImplementationOnce((_command, _args, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        started()
      }))
      const result = call(name, { source, ...(name === 'capture_frames_at_timestamps' ? { timestamps: [0, 1], outputDir: root } : {}) }, controller.signal)
      const assertion = expect(result).rejects.toBe(reason)
      await ready
      controller.abort(reason)
      await assertion
      expect(state.execute).toHaveBeenCalledTimes(name === 'probe_media' ? 1 : 2)
      expect(state.log).not.toHaveBeenCalled()
    }
  )

  it('enforces a total batch deadline across processes', async () => {
    vi.useFakeTimers()
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockImplementationOnce((milliseconds) => {
      setTimeout(() => deadline.abort(new DOMException('Batch timeout', 'TimeoutError')), milliseconds)
      return deadline.signal
    })
    let started!: () => void
    const ready = new Promise<void>((resolve) => { started = resolve })
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockImplementationOnce((_command, _args, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        started()
      }))
    const result = call('capture_frames_at_timestamps', { source, timestamps: [0, 1], outputDir: root })
    await ready
    await vi.advanceTimersByTimeAsync(300000)
    expect((await result).isError).toBe(true)
    expect(state.execute).toHaveBeenCalledTimes(2)
  })

  it('bounds subprocess errors and logging, without logging request arguments', async () => {
    state.execute.mockRejectedValue(new Error('x'.repeat(100000)))
    const result = await call('probe_media', { source })
    expect(result.isError).toBe(true)
    expect(result.content[0].text.length).toBeLessThanOrEqual(2055)
    expect(state.log.mock.calls[0][1].error.length).toBeLessThanOrEqual(2048)
    expect(state.log.mock.calls[0][1]).not.toHaveProperty('args')
  })
})

describe('workspace paths and local video proxies', () => {
  it('resolves relative probe, frame and clip paths against the workspace', async () => {
    expect(payload(await call('probe_media', { source: 'input.mp4' })).source).toBe(source)
    const frames = payload(await call('capture_frames_at_timestamps', {
      source: 'input.mp4', timestamps: [0], outputDir: 'frames'
    }))
    expect(frames.frames[0].outputPath).toBe(path.join(root, 'frames', 'frame_01.png'))
    const clip = payload(await call('trim_media_segment', { source: 'input.mp4', start: 0, duration: 0.9, outputPath: 'clip.mp4' }))
    expect(clip.outputPath).toBe(path.join(root, 'clip.mp4'))
    expect(state.execute.mock.calls.at(-1)![1]).toContain('0.9')
  })

  it('creates a bounded proxy without shell, dependency installation or source overwrite', async () => {
    const result = payload(await call('create_video_proxy', {
      source: 'input.mp4', outputPath: 'proxy.mp4', start: 0.1, duration: 0.9, maxWidth: 320, maxHeight: 180
    }))
    expect(result).toMatchObject({ source, outputPath: path.join(root, 'proxy.mp4'), start: 0.1, duration: 0.9, fps: 24, hasAudio: true })
    expect(fs.readFileSync(source, 'utf8')).toBe('mock media')
    const [, args, options] = state.execute.mock.calls.at(-1)!
    expect(args).toEqual(expect.arrayContaining(['0.9', 'libx264', 'veryfast', '0:a:0?', 'aac', '-n']))
    expect(options).toMatchObject({ windowsHide: true, timeout: 300000, killSignal: 'SIGKILL' })
    expect(options).not.toHaveProperty('shell')
    expect(fs.readdirSync(root).some((name) => name.startsWith('.vectcut-proxy-'))).toBe(false)
  })

  it('supports video-only proxies', async () => {
    expect(payload(await call('create_video_proxy', { source, includeAudio: false })).hasAudio).toBe(false)
    expect(state.execute.mock.calls.at(-1)![1]).toContain('-an')
  })

  it.each([{ maxWidth: 0 }, { maxHeight: 1921 }, { fps: 61 }, { crf: 17 }, { includeAudio: 'yes' },
    { duration: 0 }, { duration: 3601 }, { start: -1 }, { start: 10 }, { start: 9, duration: 2 },
    { outputPath: 'output.mov' }, { outputPath: 'input.mp4' }, { source: 'https://example.com/video.mp4' }])(
    'rejects unsupported proxy input: %s', async (args) => {
      expect((await call('create_video_proxy', { source, ...args })).isError).toBe(true)
      expect(fs.readdirSync(root)).toEqual(['input.mp4'])
    }
  )

  it('refuses existing and dangling output links without changing them', async () => {
    const output = path.join(root, 'existing.mp4')
    fs.writeFileSync(output, 'existing')
    expect((await call('create_video_proxy', { source, outputPath: output })).isError).toBe(true)
    expect(fs.readFileSync(output, 'utf8')).toBe('existing')
    const dangling = path.join(root, 'dangling.mp4')
    fs.symlinkSync(path.join(root, 'missing.mp4'), dangling)
    expect((await call('create_video_proxy', { source, outputPath: dangling })).isError).toBe(true)
    expect(fs.lstatSync(dangling).isSymbolicLink()).toBe(true)
  })

  it('rejects paths outside the workspace and supports explicitly accessible roots', async () => {
    const workspace = path.join(root, 'workspace')
    fs.mkdirSync(workspace)
    new FfmpegMediaServer(workspace)
    expect((await call('create_video_proxy', { source })).isError).toBe(true)
    expect(state.execute).not.toHaveBeenCalled()
    new FfmpegMediaServer(workspace, [root])
    expect((await call('create_video_proxy', { source })).isError).not.toBe(true)
  })

  it('does not overwrite an output created concurrently during encoding', async () => {
    const output = path.join(root, 'proxy.mp4')
    state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
      .mockImplementationOnce(async (_command, args) => {
        fs.writeFileSync(args.at(-1), 'encoded')
        fs.writeFileSync(output, 'another writer')
        return { stdout: '', stderr: '' }
      })
    expect((await call('create_video_proxy', { source, outputPath: output })).isError).toBe(true)
    expect(fs.readFileSync(output, 'utf8')).toBe('another writer')
    expect(fs.readdirSync(root).some((name) => name.startsWith('.vectcut-proxy-'))).toBe(false)
  })

  it('cleans partial encoding files on failure or cancellation', async () => {
    for (const cancel of [false, true]) {
      const controller = new AbortController()
      state.execute.mockResolvedValueOnce({ stdout: JSON.stringify(probe), stderr: '' })
        .mockImplementationOnce(async (_command, args) => {
          fs.writeFileSync(args.at(-1), 'partial')
          if (cancel) controller.abort()
          throw new Error('encoding failed')
        })
      const work = call('create_video_proxy', { source }, controller.signal)
      if (cancel) await expect(work).rejects.toMatchObject({ name: 'AbortError' })
      else expect((await work).isError).toBe(true)
      expect(fs.readdirSync(root)).toEqual(['input.mp4'])
    }
  })
})

const hasFfmpeg = (() => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false }
})()
describe.skipIf(!hasFfmpeg)('real ffmpeg integration', () => {
  it('probes, detects EOF silence and captures size-bounded PNG/JPEG frames', async () => {
    execFileSync('ffmpeg', [
      '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=2',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '2', '-c:v', 'mpeg4', '-c:a', 'aac', source
    ], { timeout: 15000 })
    state.execute.mockImplementation(state.realExecute)
    const metadata = payload(await call('probe_media', { source }))
    expect(metadata.durationSeconds).toBeCloseTo(2, 1)
    expect(metadata.streams.some((stream: any) => stream.width === 640)).toBe(true)
    const silence = payload(await call('detect_silence', { source }))
    expect(silence.intervals).toHaveLength(1)
    expect(silence.intervals[0].start).toBeCloseTo(0, 1)
    expect(silence.intervals[0].end).toBeCloseTo(2, 1)
    for (const format of ['png', 'jpg']) {
      const result = payload(await call('capture_frames_at_timestamps', {
        source, timestamps: [0, '00:00:01'], outputDir: root, format, maxWidth: 320, maxHeight: 180
      }))
      expect(result.frames).toHaveLength(2)
      for (const frame of result.frames) {
        const image = payload(await call('probe_media', { source: frame.outputPath }))
        expect(image.streams[0]).toMatchObject({ width: 320, height: 180 })
      }
    }
    const proxyResult = payload(await call('create_video_proxy', {
      source: 'input.mp4', outputPath: 'proxy.mp4', start: 0.1, duration: 0.9,
      maxWidth: 321, maxHeight: 181, fps: 12
    }))
    const proxyMetadata = payload(await call('probe_media', { source: proxyResult.outputPath }))
    expect(proxyMetadata.streams.find((stream: any) => stream.codec_type === 'video')).toMatchObject({
      codec_name: 'h264', width: 320, height: 180
    })
    expect(proxyMetadata.hasAudio).toBe(true)
    expect(proxyMetadata.durationSeconds).toBeCloseTo(0.9, 0)
  })
})
