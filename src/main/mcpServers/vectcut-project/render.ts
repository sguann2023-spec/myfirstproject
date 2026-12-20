import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { getResourcePath } from '@main/utils'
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
import { compileCodeLayer } from './codeLayer'
import type { CaptionLayerInput, Project, ProjectRenderProps, RegistryFontFace, TextAnimationLayerInput } from './model'
import { findSegment, normalizeLayerAssetPath, seconds } from './model'
import { registryAssets, registryFontFaces } from './remocnRegistry'

const logger = loggerService.withContext('VectCutProject:Render')

export const PROJECT_PREVIEW_LIMITS = Object.freeze({
  frames: 12,
  durationSeconds: 600,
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
  for (const material of [...project.materials.videos, ...project.materials.audios]) {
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
  if ((project.materials.codes ?? []).length) {
    // remocn 组件自带的模板图与 Google 字体随离线包提供，只有工程里真的装了代码图层才挂进服务。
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
  for (const material of project.materials.codes ?? []) {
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
    fallbackFont: urls[props.fallbackFont]
  }
}

/** 一次浏览器会话内采样多个时间点，返回 PNG 缓冲；预览与成片共用同一 composition。 */
export async function captureProjectFrames(project: Project, times: number[], workspaceRoot: string, signal: AbortSignal): Promise<CapturedFrame[]> {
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
  const staging = await fs.mkdtemp(path.join(workspaceRoot, '.vectcut-project-'))
  let server: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await validatePath(staging, workspaceRoot)
    server = await serveCaptionAssets(files)
    const resolved = resolveServedProps(props, server.urls)
    signal.throwIfAborted()
    browser = await openBrowser('chrome', { browserExecutable: browserExecutable(), logLevel: 'error' })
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
    for (const time of times) {
      signal.throwIfAborted()
      const frame = Math.min(composition.durationInFrames - 1, Math.floor(time * composition.fps))
      const output = path.join(staging, `frame-${frame}.png`)
      await renderStill({ ...common, composition, output, imageFormat: 'png', frame, cancelSignal })
      frames.push({ time, frame, png: await fs.readFile(output), width: composition.width, height: composition.height })
    }
    return frames
  } finally {
    signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await server?.close().catch(() => undefined)
    await fs.rm(staging, { recursive: true, force: true }).catch((error) => logger.warn('清理剪辑工程预览暂存目录失败', { error: String(error) }))
    release()
  }
}
export type ProjectExport = { file: string; bytes: number; width: number; height: number; fps: number; duration: number }

/** 成片导出：离屏逐帧渲染整条时间线，画布原分辨率、音画同步，不依赖预览标签页，也不是录屏。 */
export async function exportProjectVideo(project: Project, workspaceRoot: string, outputPath: string, signal: AbortSignal, onProgress?: (progress: number) => void): Promise<ProjectExport> {
  const serveUrl = bundleDirectory()
  const { props, files } = await buildProps(project, { workspaceRoot })
  let output = await validatePath(outputPath, workspaceRoot)
  if (!output.toLowerCase().endsWith('.mp4')) throw new Error('导出输出必须是 .mp4')
  if (existsSync(output)) throw new Error(`输出文件已存在，拒绝覆盖：${output}`)
  await fs.mkdir(path.dirname(output), { recursive: true })
  output = await validatePath(output, workspaceRoot)

  const release = await acquireRenderSlot(signal)
  const staging = await fs.mkdtemp(path.join(workspaceRoot, '.vectcut-export-'))
  let server: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => { cancel(); void browser?.close({ silent: true }).catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    server = await serveCaptionAssets(files)
    const resolved = resolveServedProps(props, server.urls)
    signal.throwIfAborted()
    browser = await openBrowser('chrome', { browserExecutable: browserExecutable(), logLevel: 'error' })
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
    await renderMedia({
      ...common,
      composition,
      codec: 'h264',
      audioCodec: 'aac',
      crf: 18,
      pixelFormat: 'yuv420p',
      concurrency: 4,
      outputLocation: temporary,
      cancelSignal,
      onProgress: ({ progress }) => onProgress?.(Math.max(0, Math.min(1, progress)))
    })
    signal.throwIfAborted()
    // 硬链接发布：整份文件一次到位，且不会覆盖已存在的输出。
    await fs.link(temporary, output)
    const stat = await fs.stat(output)
    return {
      file: output,
      bytes: stat.size,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      duration: composition.durationInFrames / composition.fps
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await server?.close().catch(() => undefined)
    await fs.rm(staging, { recursive: true, force: true }).catch((error) => logger.warn('清理剪辑工程导出暂存目录失败', { error: String(error) }))
    release()
  }
}
