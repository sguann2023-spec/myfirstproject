import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { getResourcePath } from '@main/utils'
import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'
import { makeCancelSignal, openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { loggerService } from '@logger'

import {
  acquireRenderSlot,
  binariesDirectory,
  browserExecutable,
  serveCaptionAssets
} from '../caption-templates/runtime'
import { resolveCaptionFont } from '../caption-templates/fonts'
import { prepareCaptionPages } from '../caption-templates/model'
import { validatePath } from '../filesystem/types'
import { getFlowerTextPreset } from '../flower-text/model'
import { getTitleTemplatePreset } from '../title-templates/model'
import { captureWindow } from './capture-window.cjs'
import { compileCodeLayer } from './codeLayer'
import { normalizeHdrSources } from './hdrProxy'
import { TITLE_TEMPLATE_FONT_PATHS } from '../title-templates/fonts'
import type { CaptionLayerInput, Project, ProjectRenderProps, RegistryFontFace, TextAnimationLayerInput } from './model'
import { findSegment, normalizeLayerAssetPath, seconds } from './model'
import { registryAssets, registryFontFaces } from './remocnRegistry'

const execute = promisify(execFile)
const logger = loggerService.withContext('VectCutProject:Render')
const FLOWER_SERIF_FONT_KEY = 'font-flower-text-serif'

export const PROJECT_PREVIEW_LIMITS = Object.freeze({
  frames: 12,
  durationSeconds: 600,
  clipSeconds: 10,
  defaultClipSeconds: 3,
  pixels: 3840 * 2160,
  inlineBytes: 4 * 1024 * 1024,
  timeoutMs: 5 * 60 * 1000
})

export type CapturedFrame = { time: number; frame: number; png: Buffer; width: number; height: number }

function bundleDirectory(): string {
  const directory = path.join(getResourcePath(), 'vectcut-project/bundle')
  if (!existsSync(path.join(directory, 'index.html'))) {
    throw new Error('剪辑工程渲染 bundle 缺失。开发环境请运行 pnpm run build:vectcut-project；打包版本请重新安装完整构建')
  }
  return directory
}

export async function buildProps(project: Project, options: { allowEmpty?: boolean; workspaceRoot: string }): Promise<{ props: ProjectRenderProps; files: Record<string, string> }> {
  const { width, height } = project.canvas_config
  if (width < 2 || height < 2 || width % 2 || height % 2 || width * height > PROJECT_PREVIEW_LIMITS.pixels) {
    throw new Error('画布必须是偶数边长且不超过 4K 像素')
  }
  const fps = project.fps
  const durationSeconds = project.duration / 1_000_000
  if (durationSeconds <= 0 && !options.allowEmpty) throw new Error('剪辑工程时间线为空，先添加片段再预览')
  if (durationSeconds > PROJECT_PREVIEW_LIMITS.durationSeconds) throw new Error('剪辑工程时长超过 600 秒上限')

  const files: Record<string, string> = {}
  const assets: Record<string, string> = {}
  const videoPaths = await normalizeHdrSources(project.materials.videos.map((material) => material.path))
  project.materials.videos.forEach((material, index) => {
    assets[material.id] = videoPaths[index]
    files[`asset-${material.id}`] = videoPaths[index]
  })
  for (const material of project.materials.audios) {
    assets[material.id] = material.path
    files[`asset-${material.id}`] = material.path
  }
  const fonts: Record<string, string> = {}
  const fontsDirectory = path.join(getResourcePath(), 'fonts')
  for (const id of new Set(project.materials.texts.map((item) => item.font_id))) {
    const font = await resolveCaptionFont(id, fontsDirectory)
    fonts[id] = `font-${id}`
    files[`font-${id}`] = font.filePath
  }
  // 兜底 CJK 字体随包已有一份，按 URL 提供给渲染器，不再往 bundle 里复制 16MB。
  files['font-fallback'] = path.join(fontsDirectory, 'noto-sans-sc', 'NotoSansCJKsc-Regular.otf')
  const codes: Record<string, string> = {}
  // 代码图层登记的素材也要经本地服务提供：代码里 asset() 拿到的就是这里的 URL。
  const layerAssets: Record<string, string> = {}
  const registryFonts: RegistryFontFace[] = []
  const codeMaterials = project.materials.codes ?? []
  const needsFlowerSerif = codeMaterials.some(({ flower_text_preset_id }) =>
    flower_text_preset_id !== undefined && getFlowerTextPreset(flower_text_preset_id)?.font === 'serif')
  if (needsFlowerSerif) {
    // Noto Serif SC 在资源里是截断的文件；朱雀仿宋经字体清单与加载检查验证。
    files[FLOWER_SERIF_FONT_KEY] = path.join(fontsDirectory, 'zhuque-fangsong', 'ZhuqueFangsong-Regular.ttf')
  }
  const titleTemplateFonts: NonNullable<ProjectRenderProps['titleTemplateFonts']> = {}
  for (const { title_template_preset_id: presetId } of codeMaterials) {
    if (presetId === undefined) continue
    for (const { font } of getTitleTemplatePreset(presetId)?.layout ?? []) {
      if (!font || titleTemplateFonts[font]) continue
      const key = `font-title-template-${font}`
      files[key] = path.join(fontsDirectory, TITLE_TEMPLATE_FONT_PATHS[font])
      titleTemplateFonts[font] = key
    }
  }
  const scriptedMaterials = codeMaterials.filter((material) =>
    material.flower_text_preset_id === undefined && material.title_template_preset_id === undefined)
  if (scriptedMaterials.length) {
    // 静态预设不需要 remocn 资源；只有脚本图层才加载离线模板图与 Google 字体。
    let index = 0
    for (const [relative, file] of registryAssets()) {
      const key = `remocn-asset-${index++}`
      files[key] = file
      layerAssets[normalizeLayerAssetPath(relative)] = key
    }
    registryFontFaces().forEach((face, position) => {
      const key = `remocn-font-${position}`
      files[key] = face.file
      registryFonts.push({ importName: face.importName, family: face.family, fontsource: face.fontsource, src: key, style: face.style, weight: face.weight, stretch: face.stretch, unicodeRange: face.unicodeRange })
    })
  }
  for (const material of scriptedMaterials) {
    codes[material.id] = `code-${material.id}`
    files[`code-${material.id}`] = await compileCodeLayer(material.code, material.id, options.workspaceRoot, { assets: material.assets })
    for (const [index, declared] of (material.assets ?? []).entries()) {
      const file = await validatePath(declared, options.workspaceRoot)
      if (!existsSync(file)) throw new Error(`代码图层素材不存在：${declared}`)
      const key = `layer-asset-${material.id}-${index}`
      files[key] = file
      layerAssets[normalizeLayerAssetPath(declared)] = key
    }
  }
  // 字幕动画按当前样式现场分页，渲染端直接画，不落任何中间视频。
  const captions: Record<string, CaptionLayerInput> = {}
  const captionFonts: Record<string, string> = {}
  for (const material of project.materials.captions ?? []) {
    const found = findSegment(project, material.id)
    if (!found) continue
    const durationMs = seconds(found.segment.target_timerange.duration) * 1000
    const { pages } = prepareCaptionPages(material.cues, durationMs, material.style.max_tokens_per_page)
    const fontId = material.style.font_id
    if (!captionFonts[fontId]) {
      const font = await resolveCaptionFont(fontId, fontsDirectory)
      files[`caption-font-${fontId}`] = font.filePath
      captionFonts[fontId] = `caption-font-${fontId}`
    }
    captions[material.id] = { templateId: material.template_id, pages, style: material.style, fontId }
  }
  // 文字动画按工程里的动画 id 与逐句时间现场绘制，同样不落任何中间视频。
  const textAnimations: Record<string, TextAnimationLayerInput> = {}
  const textAnimationFonts: Record<string, string> = {}
  for (const material of project.materials.textAnimations ?? []) {
    const found = findSegment(project, material.id)
    if (!found) continue
    const fontId = material.style.font_id
    if (!textAnimationFonts[fontId]) {
      const font = await resolveCaptionFont(fontId, fontsDirectory)
      files[`text-animation-font-${fontId}`] = font.filePath
      textAnimationFonts[fontId] = `text-animation-font-${fontId}`
    }
    textAnimations[material.id] = { segments: material.cues, style: material.style, fontId }
  }
  const props: ProjectRenderProps = {
    project,
    assets,
    fonts,
    codes,
    layerAssets,
    registryFonts,
    captions,
    captionFonts,
    textAnimations,
    textAnimationFonts,
    ...(needsFlowerSerif ? { flowerTextSerifFont: FLOWER_SERIF_FONT_KEY } : {}),
    ...(Object.keys(titleTemplateFonts).length ? { titleTemplateFonts } : {}),
    fallbackFont: 'font-fallback',
    width,
    height,
    fps,
    durationInFrames: Math.max(1, Math.round(durationSeconds * fps))
  }
  return { props, files }
}

/** 把 buildProps 里的文件键换成本地服务的真实 URL；预览、截图、导出共用。 */
export function resolveServedProps(props: ProjectRenderProps, urls: Record<string, string>, assetFallback: (file: string) => string = (file) => file): ProjectRenderProps {
  return {
    ...props,
    assets: Object.fromEntries(Object.entries(props.assets).map(([id, file]) => [id, urls[`asset-${id}`] ?? assetFallback(file)])),
    fonts: Object.fromEntries(Object.entries(props.fonts).map(([id, key]) => [id, urls[key]])),
    codes: Object.fromEntries(Object.entries(props.codes).map(([id, key]) => [id, urls[key]])),
    layerAssets: Object.fromEntries(Object.entries(props.layerAssets).map(([asset, key]) => [asset, urls[key]])),
    registryFonts: (props.registryFonts ?? []).map((face) => ({ ...face, src: urls[face.src] ?? face.src })),
    captionFonts: Object.fromEntries(Object.entries(props.captionFonts).map(([id, key]) => [id, urls[key]])),
    textAnimationFonts: Object.fromEntries(Object.entries(props.textAnimationFonts ?? {}).map(([id, key]) => [id, urls[key]])),
    ...(props.flowerTextSerifFont ? { flowerTextSerifFont: urls[props.flowerTextSerifFont] } : {}),
    ...(props.titleTemplateFonts ? {
      titleTemplateFonts: Object.fromEntries(Object.entries(props.titleTemplateFonts).map(([font, key]) => [font, urls[key]]))
    } : {}),
    fallbackFont: urls[props.fallbackFont]
  }
}

/** 一次浏览器会话内采样多个时间点，返回 PNG 缓冲；预览与成片共用同一 composition。 */
export async function captureProjectFrames(project: Project, times: number[], workspaceRoot: string, signal: AbortSignal, options: { preview?: boolean } = {}): Promise<CapturedFrame[]> {
  if (!times.length || times.length > PROJECT_PREVIEW_LIMITS.frames) {
    throw new Error(`一次最多采样 ${PROJECT_PREVIEW_LIMITS.frames} 帧`)
  }
  const serveUrl = bundleDirectory()
  const { props, files } = await buildProps(project, { workspaceRoot })
  const durationSeconds = project.duration / 1_000_000
  for (const time of times) {
    if (!Number.isFinite(time) || time < 0 || time >= durationSeconds) {
      throw new Error(`采样时间必须在 [0, ${durationSeconds.toFixed(3)}) 秒内：${time}`)
    }
  }

  const release = await acquireRenderSlot(signal)
  let staging: string | undefined
  let server: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    signal.throwIfAborted()
    staging = await fs.mkdtemp(path.join(workspaceRoot, '.vectcut-project-'))
    await validatePath(staging, workspaceRoot)
    server = await serveCaptionAssets(files)
    const resolved = resolveServedProps(props, server.urls)
    signal.throwIfAborted()
    browser = await openBrowser('chrome', {
      browserExecutable: browserExecutable(), chromiumOptions: captureWindow(props.width, props.height), logLevel: 'error'
    })
    const common = {
      serveUrl,
      inputProps: resolved,
      puppeteerInstance: browser,
      binariesDirectory: binariesDirectory(),
      logLevel: 'error' as const,
      timeoutInMilliseconds: 60_000
    }
    const composition = await selectComposition({ ...common, id: 'VectCutProject' })
    const frames: CapturedFrame[] = []
    const scale = options.preview ? previewScale(composition.width, composition.height) : 1
    for (const time of times) {
      signal.throwIfAborted()
      const frame = Math.min(composition.durationInFrames - 1, (options.preview ? Math.round : Math.floor)(time * composition.fps))
      const output = path.join(staging, `frame-${frame}.png`)
      await renderStill({ ...common, composition, output, imageFormat: 'png', frame, scale, cancelSignal })
      frames.push({ time, frame, png: await fs.readFile(output), width: Math.round(composition.width * scale), height: Math.round(composition.height * scale) })
    }
    return frames
  } finally {
    signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await server?.close().catch(() => undefined)
    if (staging) await fs.rm(staging, { recursive: true, force: true }).catch((error) => logger.warn('清理剪辑工程预览暂存目录失败', { error: String(error) }))
    release()
  }
}
export type ProjectExport = { file: string; bytes: number; width: number; height: number; fps: number; duration: number }

type PreviewClipOptions = { from: number; to: number; fps: number; rate: number }

function previewScale(width: number, height: number): number {
  const longest = Math.max(width, height)
  // Remotion may change the base canvas to obtain even output dimensions. Avoid that for preview parity.
  for (let edge = Math.min(longest, 960); edge >= Math.min(longest, 900); edge -= 2) {
    const scale = edge / longest
    const w = Math.round(width * scale)
    const h = Math.round(height * scale)
    if (w >= 2 && h >= 2 && w % 2 === 0 && h % 2 === 0) return scale
  }
  return 1
}

function previewAudioTempo(rate: number): string {
  // Chain atempo for the ends of the capture API's 0.25–4 range.
  if (rate < 0.5) return `atempo=0.5,atempo=${rate * 2}`
  if (rate > 2) return `atempo=2,atempo=${rate / 2}`
  return `atempo=${rate}`
}

/** 成片导出：离屏逐帧渲染整条时间线，画布原分辨率、音画同步，不依赖预览标签页，也不是录屏。 */
export async function exportProjectVideo(project: Project, workspaceRoot: string, outputPath: string, signal: AbortSignal, onProgress?: (progress: number) => void): Promise<ProjectExport> {
  return renderProjectVideo(project, workspaceRoot, outputPath, signal, onProgress)
}

export async function renderProjectPreviewClip(project: Project, workspaceRoot: string, outputPath: string, signal: AbortSignal, clip: PreviewClipOptions) {
  const { from, to, fps, rate } = clip
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > seconds(project.duration) + 0.001) {
    throw new Error('预览片段区间无效')
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 60 || !Number.isFinite(rate) || rate < 0.25 || rate > 4) {
    throw new Error('预览片段帧率或播放速度无效')
  }
  if (to - from > PROJECT_PREVIEW_LIMITS.clipSeconds + 1e-6) {
    throw new Error(`离屏预览最多 ${PROJECT_PREVIEW_LIMITS.clipSeconds} 秒，请缩小 from/to 区间；完整成片请使用 export_project_video`)
  }
  return renderProjectVideo(project, workspaceRoot, outputPath, signal, undefined, clip)
}

async function renderProjectVideo(
  project: Project, workspaceRoot: string, outputPath: string, signal: AbortSignal,
  onProgress?: (progress: number) => void, clip?: PreviewClipOptions
): Promise<ProjectExport> {
  signal.throwIfAborted()
  let output = await validatePath(outputPath, workspaceRoot)
  if (!output.toLowerCase().endsWith('.mp4')) throw new Error('输出必须是 .mp4')
  if (existsSync(output)) throw new Error(`输出文件已存在，拒绝覆盖：${output}`)
  await fs.mkdir(path.dirname(output), { recursive: true })
  output = await validatePath(output, workspaceRoot)
  const serveUrl = bundleDirectory()
  const { props, files } = await buildProps(project, { workspaceRoot })

  const release = await acquireRenderSlot(signal)
  let staging: string | undefined
  let server: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    signal.throwIfAborted()
    staging = await fs.mkdtemp(path.join(path.dirname(output), '.vectcut-export-'))
    server = await serveCaptionAssets(files)
    const resolved = resolveServedProps(props, server.urls)
    signal.throwIfAborted()
    browser = await openBrowser('chrome', {
      browserExecutable: browserExecutable(), chromiumOptions: captureWindow(props.width, props.height), logLevel: 'error'
    })
    signal.throwIfAborted()
    const common = {
      serveUrl,
      inputProps: resolved,
      puppeteerInstance: browser,
      binariesDirectory: binariesDirectory(),
      logLevel: 'error' as const,
      timeoutInMilliseconds: 60_000
    }
    const composition = await selectComposition({ ...common, id: 'VectCutProject' })
    signal.throwIfAborted()
    const temporary = path.join(staging, 'video.mp4')
    // Remotion's range is inclusive, but from/to are timeline seconds with an exclusive end.
    // Keep the composition at its original FPS so audio and frame-driven effects share one time base.
    const first = clip ? Math.min(composition.durationInFrames - 1, Math.floor(clip.from * composition.fps + 1e-8)) : 0
    const last = clip ? Math.min(composition.durationInFrames - 1, Math.max(first, Math.ceil(clip.to * composition.fps - 1e-8) - 1)) : composition.durationInFrames - 1
    const scale = clip ? previewScale(composition.width, composition.height) : 1
    await renderMedia({
      ...common,
      composition,
      codec: 'h264',
      audioCodec: 'aac',
      crf: clip ? 22 : 18,
      pixelFormat: 'yuv420p',
      concurrency: 4,
      ...(clip ? { frameRange: [first, last] as [number, number], scale, x264Preset: 'veryfast' as const } : {}),
      outputLocation: temporary,
      cancelSignal,
      onProgress: ({ progress }) => onProgress?.(Math.max(0, Math.min(1, progress)))
    })
    signal.throwIfAborted()
    let completed = temporary
    const fps = clip?.fps ?? composition.fps
    const rate = clip?.rate ?? 1
    if (fps !== composition.fps || rate !== 1) {
      completed = path.join(staging, 'playback.mp4')
      await execute(resolveFfmpegPath(), [
        '-v', 'error', '-i', temporary, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `setpts=PTS/${rate},fps=${fps}:start_time=0`, ...(rate !== 1 ? ['-af', previewAudioTempo(rate)] : []),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', completed
      ], { signal, windowsHide: true, timeout: 60_000 })
    }
    const stat = await fs.stat(completed)
    if (!stat.size) throw new Error('视频输出为空')
    signal.throwIfAborted()
    // 硬链接发布：整份文件一次到位，且不会覆盖已存在的输出。
    await fs.link(completed, await validatePath(output, workspaceRoot))
    return {
      file: output,
      bytes: stat.size,
      width: Math.round(composition.width * scale),
      height: Math.round(composition.height * scale),
      fps,
      duration: (last - first + 1) / composition.fps / rate
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await server?.close().catch(() => undefined)
    if (staging) await fs.rm(staging, { recursive: true, force: true }).catch((error) => logger.warn('清理剪辑工程导出暂存目录失败', { error: String(error) }))
    release()
  }
}
