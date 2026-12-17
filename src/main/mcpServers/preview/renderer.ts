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
  type PreviewScene
} from '@shared/previewScene'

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

/**
 * 用 Remotion 渲染器无头渲染预览场景：片段 / 成片 / 音轨都走这里，
 * 画面按合成真实分辨率渲染、音频由 Remotion 音频管线混音，不依赖预览面板的抓帧。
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
    const inputProps = {
      code: bundle,
      nodes: scene.nodes,
      width: scene.width,
      height: scene.height,
      fps: scene.fps,
      durationInFrames: Math.max(1, toFrames(scene.duration_sec, scene.fps)),
      mediaUrls,
      props: scene.props ?? {}
    }
    const common = {
      serveUrl,
      inputProps,
      puppeteerInstance: browser,
      binariesDirectory: binaries,
      logLevel: 'error' as const,
      timeoutInMilliseconds: RENDER_TIMEOUT_MS
    }

    const composition = await selectComposition({ ...common, id: PREVIEW_SCENE_COMPOSITION_ID })
    context.signal.throwIfAborted()

    let lastLogged = 0
    await renderMedia({
      ...common,
      composition,
      codec: request.codec,
      ...(request.codec === 'h264' ? { audioCodec: 'aac' as const, crf: 18, pixelFormat: 'yuv420p' as const } : {}),
      frameRange: [request.startFrame, request.endFrame],
      scale: request.scale,
      concurrency: 2,
      overwrite: true,
      outputLocation: request.outputPath,
      cancelSignal,
      onProgress: ({ renderedFrames }) => {
        if (renderedFrames - lastLogged >= 60) {
          lastLogged = renderedFrames
          logger.info('Preview render progress', { renderedFrames, output: path.basename(request.outputPath) })
        }
      }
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
