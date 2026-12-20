import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { makeCancelSignal, openBrowser, renderMedia, selectComposition } from '@remotion/renderer'
import { getResourcePath, toAsarUnpackedPath } from '@main/utils'
import { resolveFfmpegPath, resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'
import { validatePath } from '../../filesystem/types'
import { createRenderPool } from './pool'
import { isEncoderBinaryFailure } from './errors'

export { isEncoderBinaryFailure } from './errors'

const execFileAsync = promisify(execFile)

export type RenderContext = { workspaceRoot: string; readRoots: string[]; signal: AbortSignal }
export type AssetFiles = { font?: string; video?: string }
export type AssetUrls = { font?: string; video?: string }

/** One browser/render slot pool per process, shared by every Remotion-backed server. */
export const acquireRenderSlot = createRenderPool(2)

const MAX_PROBE_SECONDS = 30_000

export async function resolveReadableFile(requestedPath: string, context: RenderContext): Promise<string> {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(requestedPath)) throw new Error('Only local file paths are supported; download the media to the workspace first')
  const absolute = path.resolve(context.workspaceRoot, requestedPath)
  for (const root of [context.workspaceRoot, ...context.readRoots]) {
    try {
      const resolved = await validatePath(absolute, root)
      if (!(await fsp.stat(resolved)).isFile()) throw new Error('Not a regular file')
      return resolved
    } catch { /* Try the next explicitly allowed read root. */ }
  }
  throw new Error('Input file is missing or outside the allowed workspace/read roots')
}

export function browserExecutable(): string {
  const configured = process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE || process.env.REMOTION_BROWSER_EXECUTABLE
  if (configured) {
    if (!fs.existsSync(configured)) throw new Error('Configured browser executable does not exist')
    return configured
  }
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root!, 'Google/Chrome/Application/chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error('Local Chrome/Chromium is required. Set CAPTION_TEMPLATE_BROWSER_EXECUTABLE to an installed browser or Chrome Headless Shell; this service does not download a browser')
  return found
}

function binariesDirectory(): string | null {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null
  const packageName = process.platform === 'darwin'
    ? `@remotion/compositor-darwin-${process.arch}`
    : '@remotion/compositor-win32-x64-msvc'
  // Native compositor executables must run outside Electron's ASAR virtual filesystem.
  const rendererRequire = require('node:module').createRequire(require.resolve('@remotion/renderer'))
  return toAsarUnpackedPath(rendererRequire(packageName).dir)
}

let encoderProbe: Promise<string | null> | undefined

/**
 * Run the bundled ffmpeg once per process to learn whether the native encoder can start at all.
 * Returns an actionable hint when it cannot, otherwise null.
 *
 * The hint is advisory, not a gate: some render paths encode inside the Rust compositor and never
 * spawn this binary, so a failing probe must not block a render that would otherwise succeed.
 */
export function probeEncoderRuntime(): Promise<string | null> {
  encoderProbe ??= (async () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return null
    const directory = binariesDirectory()
    if (!directory) return null
    const binary = path.join(directory, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    if (!fs.existsSync(binary)) return null
    try {
      await execFileAsync(binary, ['-version'], {
        cwd: directory,
        timeout: 15_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, DYLD_LIBRARY_PATH: directory }
      })
      return null
    } catch {
      const host = `${process.platform} ${process.arch}, kernel ${os.release()}`
      const translated = process.platform === 'darwin' && process.arch === 'x64' ? ' (x64 build, possibly running under Rosetta on Apple Silicon)' : ''
      return `The bundled native encoder could not start on this device: ${host}${translated}. This is usually an architecture or translation issue rather than a project bug; prefer a native Apple Silicon build and update macOS only if the problem persists. Rendering may still succeed when the composition is encoded inside the compositor, so the export was attempted before failing.`
    }
  })()
  return encoderProbe
}

/** Replace cryptic dyld/native-loader crashes with an actionable message when we know the cause. */
function rethrowRenderError(error: unknown, hint: string | null): never {
  const message = error instanceof Error ? error.message : String(error)
  if (hint && isEncoderBinaryFailure(message)) throw new Error(`${hint}\nOriginal error: ${message}`)
  throw error instanceof Error ? error : new Error(message)
}

export async function probeVideo(videoPath: string, signal: AbortSignal) {
  const { stdout } = await execFileAsync(resolveFfprobePath(), [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', videoPath
  ], { signal, timeout: MAX_PROBE_SECONDS, windowsHide: true, maxBuffer: 1024 * 1024 })
  const probe = JSON.parse(stdout)
  const stream = probe.streams?.find((item: { codec_type: string; disposition?: { attached_pic?: number } }) => item.codec_type === 'video' && !item.disposition?.attached_pic)
  const duration = Number(probe.format?.duration || stream?.duration)
  if (!stream || !Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error('Input must be a video of known duration, no longer than 10 minutes')
  const rotation = Number(stream.side_data_list?.find((item: { rotation?: number }) => item.rotation !== undefined)?.rotation || stream.tags?.rotate || 0)
  const rotated = Math.abs(rotation) % 180 === 90
  const width = Number(rotated ? stream.height : stream.width)
  const height = Number(rotated ? stream.width : stream.height)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > 3840 || height > 3840 || width * height > 3840 * 2160) {
    throw new Error('Video dimensions are invalid or exceed the 4K pixel limit')
  }
  if (width % 2 || height % 2) throw new Error('H.264 export requires even video dimensions; resize the input first')
  return { width, height, duration, hasAudio: probe.streams.some((s: { codec_type: string }) => s.codec_type === 'audio') }
}

/** Expose only explicitly resolved video/font files, not a directory. */
export async function serveAssets(files: AssetFiles) {
  const token = randomUUID()
  const entries = await Promise.all(Object.entries(files).filter(([, file]) => Boolean(file)).map(async ([key, file]) => ({
    key, file: file as string, route: `/${token}/${key}${path.extname(file as string)}`, size: (await fsp.stat(file as string)).size
  })))
  const routes = new Map(entries.map((entry) => [entry.route, entry]))
  const server = http.createServer((request, response) => {
    const entry = routes.get(request.url || '')
    if (!entry || !entry.size || !['GET', 'HEAD'].includes(request.method || '')) {
      response.writeHead(404).end()
      return
    }
    const { size, file } = entry
    let start = 0
    let end = size - 1
    const range = request.headers.range
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!match || (!match[1] && !match[2])) {
        response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
        return
      }
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
      end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
        response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
        return
      }
    }
    const headers: Record<string, string | number> = { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    response.writeHead(range ? 206 : 200, headers)
    if (request.method === 'HEAD') { response.end(); return }
    const stream = fs.createReadStream(file, { start, end })
    stream.on('error', () => response.destroy())
    response.on('close', () => stream.destroy())
    stream.pipe(response)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address() as { port: number }
  return {
    urls: Object.fromEntries(entries.map((entry) => [entry.key, `http://127.0.0.1:${address.port}${entry.route}`])) as AssetUrls,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

export function textAnimationBundlePath() {
  return path.join(getResourcePath(), 'text-animation/bundle')
}

const bundleMissingMessage = 'Text animation bundle is missing. Development: run pnpm run build:text-animation. Packaged app: reinstall a complete build'

type RenderOptions<Props extends Record<string, unknown>> = {
  compositionId: string
  context: RenderContext
  outputPath: string
  assetFiles: AssetFiles
  buildProps: (urls: AssetUrls) => Props
  posterFrames?: number[]
  /** Pass false when the composition has no audio so no external ffmpeg muxing is needed. */
  audio?: boolean
}

/**
 * Shared Remotion render path: slot pool, loopback asset server, Chrome, no-overwrite publish.
 * Callers only describe their composition and how to turn asset URLs into input props.
 */
export async function renderComposition<Props extends Record<string, unknown>>(options: RenderOptions<Props>): Promise<{ outputPath: string; posterPath?: string }> {
  const { compositionId, context, assetFiles, buildProps, posterFrames, audio = false } = options
  context.signal.throwIfAborted()
  const serveUrl = textAnimationBundlePath()
  if (!fs.existsSync(path.join(serveUrl, 'index.html'))) throw new Error(bundleMissingMessage)
  const executable = browserExecutable()
  const binaries = binariesDirectory()
  const encoderHint = await probeEncoderRuntime()
  const releaseRenderSlot = await acquireRenderSlot(context.signal)
  let temporaryDirectory: string | undefined
  let sourceServer: Awaited<ReturnType<typeof serveAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  context.signal.addEventListener('abort', onAbort, { once: true })
  try {
    let outputPath = options.outputPath
    await fsp.mkdir(path.dirname(outputPath), { recursive: true })
    // Revalidate the newly created directory, including any symlinks, before writing.
    outputPath = await validatePath(outputPath, context.workspaceRoot)
    if (fs.existsSync(outputPath)) throw new Error('Output already exists; choose a new output_path')
    temporaryDirectory = await fsp.mkdtemp(path.join(path.dirname(outputPath), '.caption-render-'))
    sourceServer = await serveAssets(assetFiles)
    const inputProps = buildProps(sourceServer.urls)
    context.signal.throwIfAborted()
    browser = await openBrowser('chrome', { browserExecutable: executable, logLevel: 'error' })
    context.signal.throwIfAborted()
    const common = { serveUrl, inputProps, puppeteerInstance: browser, binariesDirectory: binaries, logLevel: 'error' as const, timeoutInMilliseconds: 60_000 }
    const composition = await selectComposition({ ...common, id: compositionId })
    context.signal.throwIfAborted()
    const temporaryVideo = path.join(temporaryDirectory, 'video.mp4')
    try {
      // Without an audio track, omitting audioCodec lets the compositor encode internally and
      // avoids spawning the standalone ffmpeg binary, which fails to load on some older systems.
      await renderMedia({
        // Concurrency 1 plus CDP capture: parallel Chrome tabs intermittently captured an empty
        // compositor surface here, which produced isolated black frames in exported subtitles.
        ...common, composition, codec: 'h264', crf: 18, pixelFormat: 'yuv420p', concurrency: 1,
        disableSharedMemoryCapture: true,
        muted: true,
        outputLocation: temporaryVideo,
        cancelSignal
      })
    } catch (error) {
      rethrowRenderError(error, encoderHint)
    }
    // Remotion produces the picture track. Mux the original soundtrack exactly once.
    let finalVideo = temporaryVideo
    const runFfmpeg = (args: string[]) => execFileAsync(resolveFfmpegPath(), ['-nostdin', '-v', 'error', ...args], {
      signal: context.signal, windowsHide: true, maxBuffer: 1024 * 1024
    })
    if (audio && assetFiles.video) {
      finalVideo = path.join(temporaryDirectory, 'with-audio.mp4')
      await runFfmpeg(['-i', temporaryVideo, '-i', assetFiles.video, '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', String(composition.durationInFrames / composition.fps), finalVideo])
    }
    let posterPath: string | undefined
    if (posterFrames?.length) {
      const temporaryPoster = path.join(temporaryDirectory, 'keyframes.png')
      const select = posterFrames.map(n => `eq(n,${n})`).join('+')
      const rows = Math.ceil(posterFrames.length / 3)
      // Decode the delivered MP4 so the sheet also catches missing frames in the encoder.
      await runFfmpeg(['-i', finalVideo, '-vf',
        `select='${select}',scale=320:240:force_original_aspect_ratio=decrease,pad=320:240:(ow-iw)/2:(oh-ih)/2,tile=3x${rows}`,
        '-frames:v', '1', temporaryPoster])
      posterPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, path.extname(outputPath))}-${randomUUID()}.png`)
      context.signal.throwIfAborted()
      await fsp.link(temporaryPoster, posterPath)
    }
    try {
      context.signal.throwIfAborted()
      // Same-filesystem hard link publishes the complete file without overwriting existing files.
      await fsp.link(finalVideo, outputPath)
    } catch (error) {
      if (posterPath) await fsp.unlink(posterPath).catch(() => undefined)
      throw error
    }
    return { outputPath, posterPath }
  } finally {
    context.signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await sourceServer?.close().catch(() => undefined)
    try {
      if (temporaryDirectory) await fsp.rm(temporaryDirectory, { recursive: true, force: true })
    } finally {
      releaseRenderSlot()
    }
  }
}
