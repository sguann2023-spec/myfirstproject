import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeCancelSignal, openBrowser, renderMedia, selectComposition } from '@remotion/renderer'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import {
  PREVIEW_SCENE_COMPOSITION_ID,
  collectLocalPaths,
  collectLocalPathsFromValue,
  isDirectMediaUrl,
  mediaBasename,
  toFrames,
  type PreviewNode,
  type PreviewScene
} from '@shared/previewScene'

import { compositeAlphaOverlay, probeMediaDuration } from '../caption-templates/alpha-overlay'
import {
  acquireRenderSlot,
  binariesDirectory,
  browserExecutable,
  resolveReadableFile,
  serveCaptionAssets
} from '../caption-templates/runtime'

const logger = loggerService.withContext('MCP:Preview')

const RENDER_TIMEOUT_MS = 60_000

export type PreviewRenderContext = { workspaceRoot: string; readRoots: string[]; signal: AbortSignal }

export type PreviewRenderRequest = {
  scene: PreviewScene
  bundle: string | null
  /** 闭区间帧号，与场景帧率对齐。 */
  startFrame: number
  endFrame: number
  scale: number
  outputPath: string
  codec: 'h264' | 'wav'
  context: PreviewRenderContext
}

type VideoNode = Extract<PreviewNode, { kind: 'video' }>

type RenderOverrides = {
  codec: 'h264' | 'prores' | 'wav'
  outputLocation: string
  audioCodec?: 'aac'
  crf?: number
  pixelFormat?: 'yuv420p' | 'yuva444p10le'
  proResProfile?: '4444'
  imageFormat?: 'png'
  muted?: boolean
}

const collectMediaCandidates = (scene: PreviewScene, bundle: string | null): string[] => {
  const candidates = new Set<string>()
  for (const node of scene.nodes) {
    if (node.kind !== 'text') candidates.add(node.src)
  }
  for (const file of scene.static_files) candidates.add(file)
  for (const value of collectLocalPaths(bundle ?? '')) candidates.add(value)
  for (const value of collectLocalPathsFromValue(scene.props)) candidates.add(value)
  return [...candidates]
}

const hasDefaultTransform = (node: VideoNode) => {
  const transform = node.transform
  if (!transform) return true
  return transform.x === 0 && transform.y === 0 && transform.scale === 1 && transform.rotation === 0 && transform.opacity === 1
}

/**
 * 只有「一条底片从 0 秒铺满整个场景、位于最底层、没有 AI 代码」时才把底片交给 ffmpeg：
 * 底片位置必须能从节点本身算出来（内置渲染器就是等比居中），代码组件里的 <OffthreadVideo> 无法定位。
 */
const pickBaseVideoNode = (scene: PreviewScene, bundle: string | null): VideoNode | null => {
  if (bundle) return null
  const videoNodes = scene.nodes.filter((node): node is VideoNode => node.kind === 'video')
  if (videoNodes.length !== 1) return null
  const node = videoNodes[0]
  if (scene.nodes[0] !== node) return null
  if (node.start_sec !== 0 || node.trim_start_sec) return null
  if (node.duration_sec < scene.duration_sec - 1 / scene.fps) return null
  if (!hasDefaultTransform(node)) return null
  return node
}

/**
 * 用 Remotion 渲染器无头渲染预览场景：片段 / 成片 / 音轨都走这里，
 * 画面按合成真实分辨率渲染、音频由 Remotion 音频管线混音，不依赖预览面板的抓帧。
 * 满足单底片条件的成片导出改为「Remotion 只渲染带 alpha 的叠加层 + ffmpeg 压底片」，
 * 底片不再被 Remotion 按时间戳采样。
 */
export const renderPreviewScene = async (request: PreviewRenderRequest): Promise<string[]> => {
  const { scene, bundle, context } = request
  const warnings: string[] = []

  if (request.codec === 'h264' && (scene.width % 2 || scene.height % 2)) {
    throw new Error('H.264 output requires even width and height; set the scene width and height to even numbers')
  }

  const serveUrl = path.join(getResourcePath(), 'caption-templates/bundle')
  if (!fs.existsSync(path.join(serveUrl, 'index.html'))) {
    throw new Error(
      'Render bundle is missing. Development: run pnpm run build:caption-templates. Packaged app: reinstall a complete build'
    )
  }

  const executable = browserExecutable()
  const binaries = binariesDirectory()
  const releaseRenderSlot = await acquireRenderSlot(context.signal)

  const files: Record<string, string> = {}
  const keys = new Map<string, string>()
  let index = 0
  for (const candidate of collectMediaCandidates(scene, bundle)) {
    if (isDirectMediaUrl(candidate)) continue
    try {
      const requested = /^file:/i.test(candidate) ? fileURLToPath(candidate) : candidate
      const key = `m${index}`
      files[key] = await resolveReadableFile(requested, context)
      keys.set(candidate, key)
      index += 1
    } catch (error) {
      warnings.push(`failed to load ${candidate}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const durationInFrames = Math.max(1, toFrames(scene.duration_sec, scene.fps))
  const fullRange = request.startFrame === 0 && request.endFrame === durationInFrames - 1
  const baseNode =
    request.codec === 'h264' && request.scale === 1 && fullRange ? pickBaseVideoNode(scene, bundle) : null
  const baseKey = baseNode ? keys.get(baseNode.src) : undefined
  const basePath = baseKey ? files[baseKey] : undefined

  let server: Awaited<ReturnType<typeof serveCaptionAssets>> | undefined
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined
  const { cancel, cancelSignal } = makeCancelSignal()
  const onAbort = () => {
    cancel()
    void browser?.close({ silent: true }).catch(() => undefined)
  }
  context.signal.addEventListener('abort', onAbort, { once: true })

  try {
    server = await serveCaptionAssets(files)
    const mediaUrls: Record<string, string> = {}
    for (const [candidate, key] of keys) {
      const url = server.urls[key]
      mediaUrls[candidate] = url
      const name = mediaBasename(candidate)
      if (!(name in mediaUrls)) mediaUrls[name] = url
    }

    browser = await openBrowser('chrome', { browserExecutable: executable, logLevel: 'error' })
    const common = {
      serveUrl,
      puppeteerInstance: browser,
      binariesDirectory: binaries,
      logLevel: 'error' as const,
      timeoutInMilliseconds: RENDER_TIMEOUT_MS
    }
    const inputPropsFor = (nodes: PreviewNode[], transparentBackground: boolean) => ({
      code: bundle,
      nodes,
      width: scene.width,
      height: scene.height,
      fps: scene.fps,
      durationInFrames,
      mediaUrls,
      props: scene.props ?? {},
      transparentBackground
    })
    let lastLogged = 0
    const render = async (inputProps: ReturnType<typeof inputPropsFor>, options: RenderOverrides) => {
      const composition = await selectComposition({ ...common, inputProps, id: PREVIEW_SCENE_COMPOSITION_ID })
      context.signal.throwIfAborted()
      await renderMedia({
        ...common,
        inputProps,
        composition,
        frameRange: [request.startFrame, request.endFrame],
        scale: request.scale,
        concurrency: 2,
        overwrite: true,
        cancelSignal,
        onProgress: ({ renderedFrames }) => {
          if (renderedFrames - lastLogged >= 60) {
            lastLogged = renderedFrames
            logger.info('Preview render progress', { renderedFrames, output: path.basename(request.outputPath) })
          }
        },
        ...options
      })
    }

    const baseCoversScene =
      baseNode && basePath ? (await probeMediaDuration(basePath, context.signal)) + 1 / scene.fps >= scene.duration_sec : false

    if (baseNode && basePath && baseCoversScene) {
      const temporaryDirectory = await fs.promises.mkdtemp(path.join(path.dirname(request.outputPath), '.preview-render-'))
      try {
        const overlayPath = path.join(temporaryDirectory, 'overlay.mov')
        const audioPath = path.join(temporaryDirectory, 'audio.wav')
        await render(inputPropsFor(scene.nodes.filter((node) => node !== baseNode), true), {
          codec: 'prores',
          proResProfile: '4444',
          pixelFormat: 'yuva444p10le',
          imageFormat: 'png',
          muted: true,
          outputLocation: overlayPath
        })
        await render(inputPropsFor(scene.nodes, false), { codec: 'wav', outputLocation: audioPath })
        context.signal.throwIfAborted()
        await compositeAlphaOverlay({
          baseVideo: basePath,
          overlayVideo: overlayPath,
          audio: { kind: 'file', path: audioPath },
          outputPath: request.outputPath,
          width: scene.width,
          height: scene.height,
          fps: scene.fps,
          signal: context.signal
        })
        return warnings
      } finally {
        await fs.promises.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined)
      }
    }

    if (request.codec === 'h264' && scene.nodes.some((node) => node.kind === 'video')) {
      warnings.push(
        'The base video was composited by Remotion instead of ffmpeg (the scene uses code, several videos, a trimmed or transformed video, a partial range, or a base shorter than the scene); video frames are then sampled by timestamp and may repeat on sources with a fine timebase.'
      )
    }

    await render(inputPropsFor(scene.nodes, false), {
      codec: request.codec,
      ...(request.codec === 'h264' ? { audioCodec: 'aac' as const, crf: 18, pixelFormat: 'yuv420p' as const } : {}),
      outputLocation: request.outputPath
    })

    return warnings
  } catch (error) {
    await fs.promises.rm(request.outputPath, { force: true }).catch(() => undefined)
    throw error
  } finally {
    context.signal.removeEventListener('abort', onAbort)
    await browser?.close({ silent: true }).catch(() => undefined)
    await server?.close().catch(() => undefined)
    releaseRenderSlot()
  }
}
