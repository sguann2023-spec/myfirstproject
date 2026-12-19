import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { parseSrt } from '@remotion/captions'
import { makeCancelSignal, openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { getResourcePath, toAsarUnpackedPath } from '@main/utils'
import { resolveFfprobePath } from '@main/utils/prepare-subtitle-audio'
import { validatePath } from '../filesystem/types'
import { compositeAlphaOverlay } from './alpha-overlay'
import { cueSchema, resolveCaptionStyle, prepareCaptionPages, TEMPLATE_VERSION } from './model'
import type { PreviewInput, RenderInput, RenderProps } from './model'
import { captionFontWarnings, resolveCaptionFont } from './fonts'
import type { CaptionFont } from './fonts'
import { createRenderPool } from './render-pool'

export const CAPTION_RENDER_TIMEOUT_MS = 30 * 60 * 1000
const execFileAsync = promisify(execFile)
export const acquireRenderSlot = createRenderPool(2)
export type RenderContext = { workspaceRoot: string; readRoots: string[]; signal: AbortSignal }
export type RenderResult = {
  template_id: string
  template_version: string
  font_id: string
  font_family: string
  output_path: string
  video_url: string
  width: number
  height: number
  fps: number
  duration_seconds: number
  timing: 'provided' | 'estimated'
  warnings: string[]
  poster_path?: string
}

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
  const configured = process.env.CAPTION_TEMPLATE_BROWSER_EXECUTABLE
  if (configured) {
    if (!fs.existsSync(configured)) throw new Error('CAPTION_TEMPLATE_BROWSER_EXECUTABLE does not exist')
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

export function binariesDirectory(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  if (platform !== 'darwin' && platform !== 'win32') return null
  if ((platform === 'darwin' && !['x64', 'arm64'].includes(arch)) || (platform === 'win32' && arch !== 'x64')) {
    throw new Error(`Unsupported Remotion compositor target: ${platform}/${arch}`)
  }
  const distributed = path.join(getResourcePath(), 'remotion', 'compositor', platform, arch)
  const executable = platform === 'win32' ? 'remotion.exe' : 'remotion'
  const validateDirectory = (directory: string) => {
    const binary = path.join(directory, executable)
    if (!fs.existsSync(binary) || !fs.statSync(binary).isFile()) throw new Error(`Remotion compositor is missing: ${binary}; reinstall a complete build or run pnpm install`)
    return directory
  }
  // Never fall back to node_modules when an explicit distribution is incomplete.
  if (fs.existsSync(distributed)) return validateDirectory(distributed)
  const packageName = platform === 'darwin'
    ? `@remotion/compositor-darwin-${arch}`
    : '@remotion/compositor-win32-x64-msvc'
  // Native compositor executables must run outside Electron's ASAR virtual filesystem.
  try {
    const rendererRequire = require('node:module').createRequire(require.resolve('@remotion/renderer'))
    return validateDirectory(toAsarUnpackedPath(rendererRequire(packageName).dir))
  } catch (error) {
    throw new Error(`Cannot resolve Remotion compositor ${platform}/${arch}; expected ${distributed}. Reinstall a complete build or run pnpm install. ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function probeVideo(videoPath: string, signal: AbortSignal) {
  const { stdout } = await execFileAsync(resolveFfprobePath(), [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', videoPath
  ], { signal, timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024 })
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
  return { width, height, duration }
}

/** Keep the existing single-video helper for callers and tests. */
export async function serveVideoFile(videoPath: string) {
  const server = await serveCaptionAssets({ video: videoPath })
  return { url: server.urls.video, close: server.close }
}

/** Expose only explicitly resolved video/font files, not a directory. */
export async function serveCaptionAssets(files: Record<string, string>) {
  const token = randomUUID()
  const entries = await Promise.all(Object.entries(files).map(async ([key, file]) => ({
    key, file, route: `/${token}/${key}${path.extname(file)}`, size: (await fsp.stat(file)).size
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
    urls: Object.fromEntries(entries.map((entry) => [entry.key, `http://127.0.0.1:${address.port}${entry.route}`])),
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

async function renderLocally(props: RenderProps, outputPath: string, context: RenderContext, font: CaptionFont, videoPath?: string, withPoster = false) {
  context.signal.throwIfAborted()
  const serveUrl = path.join(getResourcePath(), 'caption-templates/bundle')
  if (!fs.existsSync(path.join(serveUrl, 'index.html'))) throw new Error('Caption render bundle is missing. Development: run pnpm run build:caption-templates. Packaged app: reinstall a complete build')
  const executable = browserExecutable()
  const binaries = binariesDirectory()
  const releaseRenderSlot = await acquireRenderSlot(context.signal)
  let temporaryDirectory: string | undefined
  let sourceServer: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  context.signal.addEventListener('abort', onAbort, { once: true })
  try {
    await fsp.mkdir(path.dirname(outputPath), { recursive: true })
    // Revalidate the newly created directory, including any symlinks, before writing.
    outputPath = await validatePath(outputPath, context.workspaceRoot)
    if (fs.existsSync(outputPath)) throw new Error('Output already exists; choose a new output_path')
    temporaryDirectory = await fsp.mkdtemp(path.join(path.dirname(outputPath), '.caption-render-'))
    // 有底片时 Remotion 只渲染带 alpha 的字幕层，底片交给 ffmpeg 叠加，避免按时间戳采样源视频。
    const overlayOnly = Boolean(videoPath)
    sourceServer = await serveCaptionAssets(overlayOnly ? { font: font.filePath } : { font: font.filePath, ...(videoPath ? { video: videoPath } : {}) })
    props = { ...props, font: { ...props.font, src: sourceServer.urls.font }, videoSrc: overlayOnly ? null : sourceServer.urls.video || null, transparentBackground: overlayOnly }
    context.signal.throwIfAborted()
    browser = await openBrowser('chrome', { browserExecutable: executable, logLevel: 'error' })
    context.signal.throwIfAborted()
    const inputProps = { ...props }
    const common = { serveUrl, inputProps, puppeteerInstance: browser, binariesDirectory: binaries, logLevel: 'error' as const, timeoutInMilliseconds: 60_000 }
    const composition = await selectComposition({ ...common, id: 'CaptionTemplate' })
    context.signal.throwIfAborted()
    const temporaryVideo = path.join(temporaryDirectory, 'video.mp4')
    if (overlayOnly && videoPath) {
      const temporaryOverlay = path.join(temporaryDirectory, 'overlay.mov')
      await renderMedia({ ...common, composition, codec: 'prores', proResProfile: '4444', pixelFormat: 'yuva444p10le', imageFormat: 'png', muted: true, concurrency: 2, outputLocation: temporaryOverlay, cancelSignal })
      context.signal.throwIfAborted()
      await compositeAlphaOverlay({ baseVideo: videoPath, overlayVideo: temporaryOverlay, audio: { kind: 'base' }, outputPath: temporaryVideo, width: props.width, height: props.height, fps: props.fps, signal: context.signal })
    } else {
      await renderMedia({ ...common, composition, codec: 'h264', audioCodec: 'aac', crf: 18, pixelFormat: 'yuv420p', concurrency: 2, outputLocation: temporaryVideo, cancelSignal })
    }
    let posterPath: string | undefined
    if (withPoster) {
      const temporaryPoster = path.join(temporaryDirectory, 'poster.jpg')
      await renderStill({ ...common, composition, output: temporaryPoster, imageFormat: 'jpeg', jpegQuality: 80, frame: Math.floor(props.durationInFrames / 2), cancelSignal })
      posterPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, '.mp4')}-${randomUUID()}.jpg`)
      context.signal.throwIfAborted()
      await fsp.link(temporaryPoster, posterPath)
    }
    try {
      context.signal.throwIfAborted()
      // Same-filesystem hard link publishes the complete file without overwriting existing files.
      await fsp.link(temporaryVideo, outputPath)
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

const timingWarnings = (timing: 'estimated' | 'provided') => timing === 'estimated'
  ? ['Word/character timing was estimated from caption intervals, not aligned to speech. Provide words with absolute millisecond timestamps for accurate synchronization.'] : []

export async function renderCaptionPreview(input: PreviewInput, context: RenderContext): Promise<RenderResult> {
  const style = resolveCaptionStyle(input.template_id, input.style)
  const font = await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))
  const durationMs = input.duration_seconds * 1000
  const { pages, timing } = prepareCaptionPages([{ text: input.text, start_ms: 200, end_ms: durationMs - 200 }], durationMs, style.max_tokens_per_page)
  const output = await validatePath(`artifact/caption-templates/previews/${input.template_id}-${randomUUID()}.mp4`, context.workspaceRoot)
  const props: RenderProps = { templateId: input.template_id, pages, style, videoSrc: null, font: { id: font.id, family: font.family, src: null }, width: input.width, height: input.height, fps: 30, durationInFrames: Math.ceil(input.duration_seconds * 30) }
  if (props.width % 2 || props.height % 2) throw new Error('Preview dimensions must be even for H.264')
  const result = await renderLocally(props, output, context, font, undefined, true)
  return { template_id: input.template_id, template_version: TEMPLATE_VERSION, font_id: font.id, font_family: font.family, output_path: result.outputPath, video_url: pathToFileURL(result.outputPath).href, poster_path: result.posterPath, width: props.width, height: props.height, fps: props.fps, duration_seconds: props.durationInFrames / props.fps, timing, warnings: [...timingWarnings(timing), ...captionFontWarnings(font, input.text)] }
}

export async function renderCaptionVideo(input: RenderInput, context: RenderContext): Promise<RenderResult> {
  const videoPath = await resolveReadableFile(input.video_path, context)
  const media = await probeVideo(videoPath, context.signal)
  const style = resolveCaptionStyle(input.template_id, input.style)
  const font = await resolveCaptionFont(style.font_id, path.join(getResourcePath(), 'fonts'))
  let cues = input.captions
  if (input.srt_path) {
    const srtPath = await resolveReadableFile(input.srt_path, context)
    if ((await fsp.stat(srtPath)).size > 2 * 1024 * 1024) throw new Error('SRT file exceeds 2 MB')
    cues = parseSrt({ input: (await fsp.readFile(srtPath, 'utf8')).replace(/^\uFEFF/, ''), strict: true }).captions.map((caption) => cueSchema.parse({ text: caption.text, start_ms: caption.startMs, end_ms: caption.endMs }))
    if (!cues.length || cues.length > 10_000) throw new Error('SRT must contain 1 to 10,000 captions')
  } else if (input.text) {
    cues = [{ text: input.text, start_ms: input.start_ms ?? 0, end_ms: input.end_ms ?? media.duration * 1000 }]
  }
  if (!cues?.length) throw new Error('Provide captions, srt_path, or text')
  const { pages, timing } = prepareCaptionPages(cues, media.duration * 1000, style.max_tokens_per_page)
  const output = await validatePath(input.output_path || `artifact/caption-templates/${input.template_id}-${randomUUID()}.mp4`, context.workspaceRoot)
  if (path.extname(output).toLowerCase() !== '.mp4') throw new Error('output_path must end in .mp4')
  const props: RenderProps = { templateId: input.template_id, pages, style, videoSrc: null, font: { id: font.id, family: font.family, src: null }, width: media.width, height: media.height, fps: input.fps, durationInFrames: Math.ceil(media.duration * input.fps) }
  const result = await renderLocally(props, output, context, font, videoPath)
  return { template_id: input.template_id, template_version: TEMPLATE_VERSION, font_id: font.id, font_family: font.family, output_path: result.outputPath, video_url: pathToFileURL(result.outputPath).href, width: props.width, height: props.height, fps: props.fps, duration_seconds: props.durationInFrames / props.fps, timing, warnings: [...timingWarnings(timing), ...captionFontWarnings(font, cues.map((cue) => cue.text).join(''))] }
}
