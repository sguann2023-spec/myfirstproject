import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { WebContents } from 'electron'
import sharp from 'sharp'

import { loggerService } from '@logger'
import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'
import { motionPreviewService } from '@main/services/MotionPreviewService'
import {
  previewSceneSchema,
  toFrames,
  type PreviewAudioInput,
  type PreviewClipInput,
  type PreviewContactSheetInput,
  type PreviewNode,
  type PreviewScene,
  type PreviewScreenshotInput,
  type PreviewSetInput
} from '@shared/previewScene'

import { compilePreviewCode } from './compiler'

const logger = loggerService.withContext('MCP:Preview')

const EVALUATE_TIMEOUT_MS = 30_000
const READY_TIMEOUT_MS = 20_000
const CAPTURE_TIMEOUT_MS = 30_000
const PAGE_LOAD_TIMEOUT_MS = 30_000
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024
const MAX_CLIP_FRAMES = 600
const CLIP_FRAME_READY_TIMEOUT_MS = 10_000
const MAX_AUDIO_SECONDS = 30
const AUDIO_RENDER_TIMEOUT_MS = 120_000
const PREVIEW_TIMEOUT = 'preview-evaluate-timeout'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** H.264 的 yuv420p 要求宽高为偶数。 */
const evenSize = (value: number) => Math.max(2, Math.round(value / 2) * 2)

type GuestState = {
  ready: boolean
  width: number
  height: number
  fps: number
  durationInFrames: number
  frame: number
  errors: string[]
  warnings: string[]
}

type StageRect = {
  x: number
  y: number
  width: number
  height: number
  scale: number
  devicePixelRatio: number
}

/** 整张图只有一种颜色（黑、白或任意纯色）时视为没画出内容。 */
const isFlatImage = async (buffer: Buffer): Promise<boolean> => {
  try {
    const { channels } = await sharp(buffer).removeAlpha().greyscale().stats()
    return channels.every((channel) => channel.max - channel.min <= 4)
  } catch (error) {
    logger.warn('Preview capture inspection failed', { error })
    return false
  }
}

/** 不同抓帧路径给出的像素尺寸不一致，统一重采样到目标像素尺寸。 */
const normalizeCapture = async (
  buffer: Buffer,
  width: number,
  height: number,
  format: 'png' | 'jpeg'
): Promise<Buffer> => {
  const pipeline = sharp(buffer).resize(width, height, { fit: 'fill' })
  return format === 'jpeg' ? await pipeline.jpeg({ quality: 90 }).toBuffer() : await pipeline.png().toBuffer()
}

/** 联系表里每格左下角压一条帧号 / 时间标注。 */
const labelTile = async (tile: Buffer, width: number, height: number, text: string): Promise<Buffer> => {
  const barHeight = Math.max(14, Math.round(height * 0.08))
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${barHeight}">`,
    '<rect width="100%" height="100%" fill="rgba(0,0,0,0.65)"/>',
    `<text x="6" y="${Math.round(barHeight * 0.72)}" font-family="monospace" font-size="${Math.round(barHeight * 0.68)}" fill="#ffffff">${text}</text>`,
    '</svg>'
  ].join('')
  return sharp(tile)
    .composite([{ input: Buffer.from(svg), left: 0, top: height - barHeight }])
    .png()
    .toBuffer()
}

/** 逐帧 PNG 经管道喂给 ffmpeg 编成 H.264 MP4（无音轨）。 */
const startEncoder = (outputPath: string, fps: number) => {
  const child = spawn(
    resolveFfmpegPath(),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-c:v',
      'png',
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      outputPath
    ],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
  )

  let stderr = ''
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk)
  })
  child.stdin.on('error', () => {
    // ffmpeg 提前退出时由 write 回调和 close 统一报错
  })

  const exited = new Promise<{ code: number | null; error?: Error }>((resolve) => {
    child.once('error', (error) => resolve({ code: null, error }))
    child.once('close', (code) => resolve({ code }))
  })

  return {
    write: (chunk: Buffer) =>
      new Promise<void>((resolve, reject) => {
        child.stdin.write(chunk, (error) => (error ? reject(error) : resolve()))
      }),
    finish: async () => {
      child.stdin.end()
      const { code, error } = await exited
      if (error) throw new Error(`ffmpeg could not start: ${error.message}`)
      if (code !== 0) throw new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`)
    },
    abort: async () => {
      child.stdin.destroy()
      child.kill()
      await exited
    }
  }
}

/** 跑一次性的 ffmpeg 命令（混音、封装等），非零退出时带上 stderr 报错。 */
const runFfmpeg = async (args: string[]): Promise<void> => {
  const child = spawn(resolveFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe']
  })

  let stderr = ''
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk)
  })

  const { code, error } = await new Promise<{ code: number | null; error?: Error }>((resolve) => {
    child.once('error', (spawnError) => resolve({ code: null, error: spawnError }))
    child.once('close', (exitCode) => resolve({ code: exitCode }))
  })

  if (error) throw new Error(`ffmpeg could not start: ${error.message}`)
  if (code !== 0) throw new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`)
}

type GuestSetSceneResult = {
  errors: string[]
  warnings: string[]
  fps: number
  duration_in_frames: number
  width: number
  height: number
}

type GuestAudioResult = {
  sampleRate: number
  channels: number
  durationSec: number
  wavBase64: string
  warnings: string[]
}

type CaptureOptions = {
  rect: StageRect
  outputWidth: number
  outputHeight: number
  format: 'png' | 'jpeg'
}

export type PreviewSetResult = {
  ok: boolean
  compile_errors?: string[]
  runtime_errors: string[]
  warnings: string[]
  ready: boolean
  fps: number
  duration_in_frames: number
  width: number
  height: number
}

export type PreviewScreenshotResult = {
  path: string
  mimeType: string
  base64?: string
  width: number
  height: number
  frame: number
  fps: number
  duration_in_frames: number
  errors: string[]
  warnings: string[]
}

export type PreviewContactSheetResult = {
  path: string
  mimeType: string
  base64?: string
  width: number
  height: number
  frames: number[]
  cols: number
  rows: number
  errors: string[]
  warnings: string[]
}

export type PreviewClipResult = {
  path: string
  mimeType: string
  width: number
  height: number
  fps: number
  frames: number
  start_sec: number
  end_sec: number
  errors: string[]
  warnings: string[]
}

export type PreviewAudioResult = {
  path: string
  mimeType: string
  sampleRate: number
  channels: number
  duration_sec: number
  start_sec: number
  end_sec: number
  errors: string[]
  warnings: string[]
}

export type PreviewExportResult = {
  path: string
  mimeType: string
  width: number
  height: number
  fps: number
  frames: number
  start_sec: number
  end_sec: number
  has_audio: boolean
  errors: string[]
  warnings: string[]
}

export class PreviewController {
  private scene: PreviewScene | null = null
  private bundle: string | null = null
  private appliedGuestId: number | null = null

  constructor(private readonly options: { workspaceRoot: string; readRoots: string[] }) {}

  public async setScene(input: PreviewSetInput): Promise<PreviewSetResult> {
    motionPreviewService.configure(this.options)

    const scene = this.mergeScene(input)
    const durationInFrames = Math.max(1, toFrames(scene.duration_sec, scene.fps))

    let bundle: string | null = null
    if (scene.code) {
      const compiled = await compilePreviewCode(scene.code, this.options.workspaceRoot)
      if (compiled.ok === false) {
        return {
          ok: false,
          compile_errors: compiled.errors,
          runtime_errors: [],
          warnings: [],
          ready: false,
          fps: scene.fps,
          duration_in_frames: durationInFrames,
          width: scene.width,
          height: scene.height
        }
      }
      bundle = compiled.code
    }

    const guest = await motionPreviewService.ensureGuest()
    await this.waitForApi(guest)
    const applied = await this.evaluate<GuestSetSceneResult>(
      guest,
      `window.__preview.setScene(${JSON.stringify(bundle)}, ${JSON.stringify(scene)})`,
      EVALUATE_TIMEOUT_MS
    )

    this.scene = scene
    this.bundle = bundle
    this.appliedGuestId = guest.id

    return {
      ok: applied.errors.length === 0,
      runtime_errors: applied.errors,
      warnings: applied.warnings,
      ready: true,
      fps: applied.fps,
      duration_in_frames: applied.duration_in_frames,
      width: applied.width,
      height: applied.height
    }
  }

  public async screenshot(input: PreviewScreenshotInput): Promise<PreviewScreenshotResult> {
    if (input.frame !== undefined && input.time_sec !== undefined) {
      throw new Error('Provide either frame or time_sec, not both')
    }
    if (!this.scene) {
      throw new Error('No preview scene has been set; call preview_set first')
    }

    const guest = await this.prepareGuest()
    const state = await this.getState(guest)
    const frame = input.frame ?? (input.time_sec !== undefined ? toFrames(input.time_sec, state.fps) : state.frame)

    await this.seekAndWait(guest, frame)

    const captureOptions = {
      outputWidth: Math.round(state.width * input.scale),
      outputHeight: Math.round(state.height * input.scale),
      format: input.format
    }
    let buffer = await this.capture(guest, { ...captureOptions, rect: await this.getStageRect(guest) })
    const captureWarnings: string[] = []

    if (await isFlatImage(buffer)) {
      await sleep(300)
      await this.seekAndWait(guest, frame)
      buffer = await this.capture(guest, { ...captureOptions, rect: await this.getStageRect(guest) })
    }

    if (await isFlatImage(buffer)) {
      const fallback = await this.captureWithElectron(guest, await this.getStageRect(guest), captureOptions)
      if (fallback && !(await isFlatImage(fallback))) {
        buffer = fallback
        captureWarnings.push(
          'The DevTools screenshot came back blank, so this frame was captured with webContents.capturePage and may be softer than the composition size.'
        )
      } else {
        captureWarnings.push(
          'The captured frame is a single flat colour. If the scene should show content at this frame, the preview page did not paint — check runtime_errors and retry.'
        )
      }
    }

    const outputPath = await this.writeCapture(buffer, input.format)
    const finalState = await this.getState(guest)
    const metadata = await sharp(buffer).metadata()

    return {
      path: outputPath,
      mimeType: input.format === 'jpeg' ? 'image/jpeg' : 'image/png',
      base64: buffer.length <= MAX_INLINE_IMAGE_BYTES ? buffer.toString('base64') : undefined,
      width: metadata.width ?? captureOptions.outputWidth,
      height: metadata.height ?? captureOptions.outputHeight,
      frame,
      fps: state.fps,
      duration_in_frames: state.durationInFrames,
      errors: finalState.errors,
      warnings: [...finalState.warnings, ...captureWarnings]
    }
  }

  public async contactSheet(input: PreviewContactSheetInput): Promise<PreviewContactSheetResult> {
    if (!this.scene) {
      throw new Error('No preview scene has been set; call preview_set first')
    }

    const guest = await this.prepareGuest()
    const state = await this.getState(guest)
    const lastFrame = Math.max(0, state.durationInFrames - 1)
    const { frames: framesInput } = input
    const requested =
      typeof framesInput === 'number'
        ? Array.from({ length: framesInput }, (_, index) =>
            Math.round((index * lastFrame) / Math.max(1, framesInput - 1))
          )
        : framesInput
    const frames = Array.from(new Set(requested.map((frame) => Math.min(Math.max(0, frame), lastFrame))))

    const cols = input.cols ?? Math.ceil(Math.sqrt(frames.length))
    const rows = Math.ceil(frames.length / cols)
    const tileWidth = Math.max(2, Math.round(state.width * input.scale))
    const tileHeight = Math.max(2, Math.round(state.height * input.scale))
    const rect = await this.getStageRect(guest)

    const tiles: Buffer[] = []
    for (const frame of frames) {
      await this.seekAndWait(guest, frame)
      const shot = await this.capture(guest, { rect, outputWidth: tileWidth, outputHeight: tileHeight, format: 'png' })
      tiles.push(await labelTile(shot, tileWidth, tileHeight, `f${frame} ${(frame / state.fps).toFixed(2)}s`))
    }

    const sheet = await sharp({
      create: { width: cols * tileWidth, height: rows * tileHeight, channels: 3, background: '#000' }
    })
      .composite(
        tiles.map((tile, index) => ({
          input: tile,
          left: (index % cols) * tileWidth,
          top: Math.floor(index / cols) * tileHeight
        }))
      )
      .png()
      .toBuffer()

    const outputPath = await this.writeCapture(sheet, 'png')
    const finalState = await this.getState(guest)

    return {
      path: outputPath,
      mimeType: 'image/png',
      base64: sheet.length <= MAX_INLINE_IMAGE_BYTES ? sheet.toString('base64') : undefined,
      width: cols * tileWidth,
      height: rows * tileHeight,
      frames,
      cols,
      rows,
      errors: finalState.errors,
      warnings: finalState.warnings
    }
  }

  public async captureClip(input: PreviewClipInput): Promise<PreviewClipResult> {
    if (!this.scene) {
      throw new Error('No preview scene has been set; call preview_set first')
    }

    const guest = await this.prepareGuest()
    const state = await this.getState(guest)
    const { startSec, endSec } = this.resolveRange(state, input)
    const fps = input.fps ?? state.fps
    const totalFrames = Math.max(1, Math.round((endSec - startSec) * fps))
    if (totalFrames > MAX_CLIP_FRAMES) {
      throw new Error(
        `A clip may contain at most ${MAX_CLIP_FRAMES} frames (${totalFrames} requested); shorten the range or lower fps`
      )
    }

    const outputWidth = evenSize(state.width * input.scale)
    const outputHeight = evenSize(state.height * input.scale)
    const outputPath = path.join(await this.ensureCaptureDir(), `preview-clip-${Date.now()}.mp4`)

    const warnings: string[] = []
    if (this.hasAudibleNodes()) {
      warnings.push(
        'The clip has no audio track; audio and unmuted video nodes are not mixed in — use preview_capture_audio for the sound, or preview_export_video for a finished MP4 with sound.'
      )
    }

    warnings.push(
      ...(await this.encodeSilentVideo(guest, state, {
        startSec,
        fps,
        totalFrames,
        outputWidth,
        outputHeight,
        outputPath
      }))
    )
    await this.assertNonEmpty(outputPath)

    const finalState = await this.getState(guest)
    return {
      path: outputPath,
      mimeType: 'video/mp4',
      width: outputWidth,
      height: outputHeight,
      fps,
      frames: totalFrames,
      start_sec: startSec,
      end_sec: endSec,
      errors: finalState.errors,
      warnings: [...finalState.warnings, ...warnings]
    }
  }

  /** 成片导出：逐帧编码画面，再把离线渲染出的音轨混进去封装成一个带声音的 MP4。 */
  public async exportVideo(input: PreviewClipInput): Promise<PreviewExportResult> {
    if (!this.scene) {
      throw new Error('No preview scene has been set; call preview_set first')
    }

    const guest = await this.prepareGuest()
    const state = await this.getState(guest)
    const { startSec, endSec } = this.resolveRange(state, input)
    const fps = input.fps ?? state.fps
    const totalFrames = Math.max(1, Math.round((endSec - startSec) * fps))
    if (totalFrames > MAX_CLIP_FRAMES) {
      throw new Error(
        `An export may contain at most ${MAX_CLIP_FRAMES} frames (${totalFrames} requested); shorten the range or lower fps`
      )
    }
    if (endSec - startSec > MAX_AUDIO_SECONDS) {
      throw new Error(
        `An export with sound may cover at most ${MAX_AUDIO_SECONDS} seconds (${(endSec - startSec).toFixed(2)} requested)`
      )
    }

    const outputWidth = evenSize(state.width * input.scale)
    const outputHeight = evenSize(state.height * input.scale)
    const directory = await this.ensureCaptureDir()
    const stamp = Date.now()
    const silentPath = path.join(directory, `preview-export-silent-${stamp}.mp4`)
    const audioPath = path.join(directory, `preview-export-audio-${stamp}.wav`)
    const outputPath = path.join(directory, `preview-export-${stamp}.mp4`)

    const warnings: string[] = []
    let hasAudio = false
    try {
      if (this.hasAudibleNodes()) {
        const rendered = await this.evaluate<GuestAudioResult>(
          guest,
          `window.__preview.renderAudio(${startSec}, ${endSec})`,
          AUDIO_RENDER_TIMEOUT_MS
        )
        await fs.writeFile(audioPath, Buffer.from(rendered.wavBase64, 'base64'))
        warnings.push(...rendered.warnings)
        hasAudio = true
      } else {
        warnings.push('The scene has no audible nodes, so the exported video has no audio track.')
      }

      warnings.push(
        ...(await this.encodeSilentVideo(guest, state, {
          startSec,
          fps,
          totalFrames,
          outputWidth,
          outputHeight,
          outputPath: silentPath
        }))
      )

      if (hasAudio) {
        await runFfmpeg([
          '-i',
          silentPath,
          '-i',
          audioPath,
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest',
          '-movflags',
          '+faststart',
          outputPath
        ])
      } else {
        await fs.rename(silentPath, outputPath)
      }
    } finally {
      await fs.rm(silentPath, { force: true })
      await fs.rm(audioPath, { force: true })
    }
    await this.assertNonEmpty(outputPath)

    const finalState = await this.getState(guest)
    return {
      path: outputPath,
      mimeType: 'video/mp4',
      width: outputWidth,
      height: outputHeight,
      fps,
      frames: totalFrames,
      start_sec: startSec,
      end_sec: endSec,
      has_audio: hasAudio,
      errors: finalState.errors,
      warnings: [...finalState.warnings, ...warnings]
    }
  }

  public async captureAudio(input: PreviewAudioInput): Promise<PreviewAudioResult> {
    if (!this.scene) {
      throw new Error('No preview scene has been set; call preview_set first')
    }

    const guest = await this.prepareGuest()
    const state = await this.getState(guest)
    const { startSec, endSec } = this.resolveRange(state, input)
    if (endSec - startSec > MAX_AUDIO_SECONDS) {
      throw new Error(`An audio clip may cover at most ${MAX_AUDIO_SECONDS} seconds`)
    }

    const rendered = await this.evaluate<GuestAudioResult>(
      guest,
      `window.__preview.renderAudio(${startSec}, ${endSec})`,
      AUDIO_RENDER_TIMEOUT_MS
    )
    const outputPath = await this.writeCapture(Buffer.from(rendered.wavBase64, 'base64'), 'wav')
    const finalState = await this.getState(guest)

    return {
      path: outputPath,
      mimeType: 'audio/wav',
      sampleRate: rendered.sampleRate,
      channels: rendered.channels,
      duration_sec: rendered.durationSec,
      start_sec: startSec,
      end_sec: endSec,
      errors: finalState.errors,
      warnings: [...finalState.warnings, ...rendered.warnings]
    }
  }

  public close(): { ok: true } {
    motionPreviewService.requestClose()
    this.appliedGuestId = null
    return { ok: true }
  }

  private resolveRange(state: GuestState, input: { start_sec: number; end_sec?: number }): { startSec: number; endSec: number } {
    const sceneEnd = state.durationInFrames / state.fps
    const startSec = input.start_sec
    const endSec = Math.min(input.end_sec ?? sceneEnd, sceneEnd)
    if (endSec <= startSec) {
      throw new Error(`end_sec (${endSec.toFixed(3)}) must be greater than start_sec (${startSec.toFixed(3)})`)
    }
    return { startSec, endSec }
  }

  private hasAudibleNodes(): boolean {
    return (this.scene?.nodes ?? []).some(
      (node: PreviewNode) => node.kind === 'audio' || (node.kind === 'video' && !node.muted && node.volume > 0)
    )
  }

  /** 逐帧抓取并编码成无声 MP4，返回抓帧过程中的告警。 */
  private async encodeSilentVideo(
    guest: WebContents,
    state: GuestState,
    plan: {
      startSec: number
      fps: number
      totalFrames: number
      outputWidth: number
      outputHeight: number
      outputPath: string
    }
  ): Promise<string[]> {
    const warnings: string[] = []
    const rect = await this.getStageRect(guest)
    if (plan.outputWidth > rect.width * rect.devicePixelRatio * 1.05) {
      warnings.push(
        'The stage is rendered smaller than the export size on this screen, so frames were upscaled; they may look softer.'
      )
    }

    const encoder = startEncoder(plan.outputPath, plan.fps)
    try {
      for (let index = 0; index < plan.totalFrames; index += 1) {
        const frame = Math.min(state.durationInFrames - 1, toFrames(plan.startSec + index / plan.fps, state.fps))
        await this.seekAndWait(guest, frame, CLIP_FRAME_READY_TIMEOUT_MS)
        let buffer = await this.capture(guest, {
          rect,
          outputWidth: plan.outputWidth,
          outputHeight: plan.outputHeight,
          format: 'png'
        })

        if (index === 0 && (await isFlatImage(buffer))) {
          await sleep(300)
          await this.seekAndWait(guest, frame)
          buffer = await this.capture(guest, {
            rect,
            outputWidth: plan.outputWidth,
            outputHeight: plan.outputHeight,
            format: 'png'
          })
          if (await isFlatImage(buffer)) {
            warnings.push(
              'The first captured frame is a single flat colour. If the scene should show content, the preview page did not paint — check runtime_errors and retry.'
            )
          }
        }

        await encoder.write(buffer)
      }
      await encoder.finish()
    } catch (error) {
      await encoder.abort()
      throw error
    }

    return warnings
  }

  private async ensureCaptureDir(): Promise<string> {
    const directory = path.join(this.options.workspaceRoot, '.preview-captures')
    await fs.mkdir(directory, { recursive: true })
    return directory
  }

  private async assertNonEmpty(filePath: string): Promise<void> {
    if ((await fs.stat(filePath)).size === 0) {
      throw new Error('ffmpeg produced an empty file')
    }
  }

  private mergeScene(input: PreviewSetInput): PreviewScene {
    const merged: Record<string, unknown> = { ...(this.scene ?? {}) }
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue
      merged[key] = value === null ? undefined : value
    }
    return previewSceneSchema.parse(merged)
  }

  /** 打开/激活预览面板，并保证当前场景已经应用到 guest。 */
  private async prepareGuest(): Promise<WebContents> {
    motionPreviewService.configure(this.options)

    const guest = await motionPreviewService.ensureGuest()
    await this.waitForApi(guest)
    if (this.appliedGuestId !== guest.id) {
      await this.applyScene(guest)
    }
    return guest
  }

  private async seekAndWait(guest: WebContents, frame: number, readyTimeoutMs = READY_TIMEOUT_MS): Promise<void> {
    await this.evaluate(guest, `window.__preview.seek(${frame})`, EVALUATE_TIMEOUT_MS)
    const ready = await this.evaluate<{ ok: boolean; pending: string[] }>(
      guest,
      `window.__preview.ensureReady(${readyTimeoutMs})`,
      readyTimeoutMs + 5_000
    )
    if (!ready.ok) {
      throw new Error(`Frame ${frame} is not ready to capture: ${ready.pending.join('; ')}`)
    }
  }

  private async attachDebugger(guest: WebContents) {
    const dbg = guest.debugger
    if (!dbg.isAttached()) {
      dbg.attach('1.3')
      await dbg.sendCommand('Page.enable')
    }
    return dbg
  }

  private async applyScene(guest: WebContents): Promise<void> {
    await this.evaluate<GuestSetSceneResult>(
      guest,
      `window.__preview.setScene(${JSON.stringify(this.bundle)}, ${JSON.stringify(this.scene)})`,
      EVALUATE_TIMEOUT_MS
    )
    this.appliedGuestId = guest.id
  }

  private getState(guest: WebContents): Promise<GuestState> {
    return this.evaluate<GuestState>(guest, 'window.__preview.getState()', EVALUATE_TIMEOUT_MS)
  }

  private async waitForApi(guest: WebContents, timeoutMs = PAGE_LOAD_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const ready = await guest.executeJavaScript(
          'typeof window.__preview === "object" && typeof window.__preview_modules === "object"',
          true
        )
        if (ready === true) return
      } catch {
        // 预览页仍在加载
      }
      await sleep(100)
    }
    throw new Error('The preview page did not finish loading')
  }

  private async evaluate<T>(guest: WebContents, expression: string, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return (await Promise.race([
        guest.executeJavaScript(expression, true) as Promise<T>,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(PREVIEW_TIMEOUT)), timeoutMs)
        })
      ])) as T
    } catch (error) {
      if (error instanceof Error && error.message === PREVIEW_TIMEOUT) {
        logger.warn('Preview page stopped responding, closing the preview tab')
        motionPreviewService.requestClose()
        this.appliedGuestId = null
        throw new Error(
          'The preview page stopped responding (a synchronous loop in code is the usual cause); the preview tab was closed. Fix the code and call preview_set again.'
        )
      }
      throw error
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async getStageRect(guest: WebContents): Promise<StageRect> {
    const rect = await this.evaluate<StageRect | null>(guest, 'window.__preview.getStageRect()', EVALUATE_TIMEOUT_MS)
    if (!rect || rect.width <= 0 || rect.height <= 0 || rect.scale <= 0) {
      throw new Error('The preview stage is not on screen yet; call preview_set first')
    }
    return rect
  }

  /**
   * 只截舞台在面板里的实际矩形：舞台已按面板自适应缩放，clip 永远落在视口内，
   * 不再走 captureBeyondViewport（webview guest 在该路径下会截出整张黑图）。
   * clip.scale 固定为 1：非 1 的缩放会让 Chromium 在每次抓帧时临时改设备指标，面板里能看到画面跳动，
   * 目标像素尺寸交给 normalizeCapture 重采样。
   */
  private async capture(guest: WebContents, options: CaptureOptions): Promise<Buffer> {
    const dbg = await this.attachDebugger(guest)

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = (await Promise.race([
        dbg.sendCommand('Page.captureScreenshot', {
          format: options.format,
          ...(options.format === 'jpeg' ? { quality: 90 } : {}),
          captureBeyondViewport: false,
          clip: {
            x: options.rect.x,
            y: options.rect.y,
            width: options.rect.width,
            height: options.rect.height,
            scale: 1
          }
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Page.captureScreenshot timed out')), CAPTURE_TIMEOUT_MS)
        })
      ])) as { data: string }
      return normalizeCapture(Buffer.from(result.data, 'base64'), options.outputWidth, options.outputHeight, options.format)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async captureWithElectron(
    guest: WebContents,
    rect: StageRect,
    options: Omit<CaptureOptions, 'rect'>
  ): Promise<Buffer | null> {
    try {
      const image = await guest.capturePage({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      })
      if (image.isEmpty()) return null
      return normalizeCapture(image.toPNG(), options.outputWidth, options.outputHeight, options.format)
    } catch (error) {
      logger.warn('Preview capturePage fallback failed', { error })
      return null
    }
  }

  private async writeCapture(buffer: Buffer, format: 'png' | 'jpeg' | 'wav'): Promise<string> {
    const extension = format === 'jpeg' ? 'jpg' : format
    const filePath = path.join(await this.ensureCaptureDir(), `preview-${Date.now()}.${extension}`)
    await fs.writeFile(filePath, buffer)
    return filePath
  }
}
