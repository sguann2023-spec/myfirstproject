import {
  collectLocalPaths,
  collectLocalPathsFromValue,
  isDirectMediaUrl,
  looksLikeLocalMediaPath,
  mediaBasename
} from '@shared/previewScene'

import { describeError, isMessageBatchOpen, pushWarning } from './store'

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  otf: 'font/otf',
  ttf: 'font/ttf',
  woff: 'font/woff',
  woff2: 'font/woff2'
}

type PreviewApi = {
  readMedia: (target: string) => Promise<ArrayBuffer>
}

const blobUrls = new Map<string, string>()
const staticFileUrls = new Map<string, string>()
const failedStaticFiles = new Set<string>()
const failedPaths = new Set<string>()

const isDirectUrl = isDirectMediaUrl
const basename = mediaBasename
const looksLikeLocalPath = looksLikeLocalMediaPath

export { collectLocalPaths, collectLocalPathsFromValue }

const getPreviewApi = (): PreviewApi => {
  const api = (window as unknown as { previewApi?: PreviewApi }).previewApi
  if (!api?.readMedia) {
    throw new Error('previewApi.readMedia is unavailable; the preview preload is not attached')
  }
  return api
}

/** 本地路径经主进程校验后读成 Blob URL；http(s)/data/blob 原样返回。 */
export const resolveMediaUrl = async (src: string): Promise<string> => {
  if (isDirectUrl(src)) return src

  const cached = blobUrls.get(src)
  if (cached) return cached

  const buffer = await getPreviewApi().readMedia(src)
  const extension = basename(src).split('.').pop()?.toLowerCase() || ''
  const url = URL.createObjectURL(new Blob([buffer], { type: MIME_BY_EXTENSION[extension] || '' }))
  blobUrls.set(src, url)
  return url
}

/** 预加载 scene.static_files，让 code 里的 staticFile('name') 能同步命中。 */
export const registerStaticFiles = async (files: string[]): Promise<void> => {
  staticFileUrls.clear()
  failedStaticFiles.clear()
  for (const file of files) {
    try {
      const url = await resolveMediaUrl(file)
      staticFileUrls.set(file, url)
      staticFileUrls.set(basename(file), url)
    } catch (error) {
      failedStaticFiles.add(file)
      failedStaticFiles.add(basename(file))
      pushWarning(`static_files: failed to load ${file}: ${describeError(error)}`)
    }
  }
}

export const resolveStaticFile = (name: string): string => {
  const url = staticFileUrls.get(name) ?? staticFileUrls.get(basename(name))
  if (!url) {
    // 声明过但读不到的文件已经有真实原因在消息区，不再补一句"未声明"。
    if (!failedStaticFiles.has(name) && !failedStaticFiles.has(basename(name))) {
      pushWarning(`staticFile('${name}') is not declared; add its path to the scene's static_files.`)
    }
    return name
  }
  return url
}

/**
 * code / props 里出现的本地路径提前读进来，渲染时才能同步换成 Blob URL；
 * 预览页在 dev 下是 http 源，裸的绝对路径会被解析成 http://host/Users/... 而 404。
 */
export const preloadLocalPaths = async (candidates: Iterable<string>): Promise<void> => {
  failedPaths.clear()
  for (const candidate of candidates) {
    if (isDirectUrl(candidate) || blobUrls.has(candidate) || failedPaths.has(candidate)) continue
    try {
      await resolveMediaUrl(candidate)
    } catch (error) {
      failedPaths.add(candidate)
      pushWarning(`failed to load ${candidate}: ${describeError(error)}`)
    }
  }
}

/** 节点 src 读不到时登记，渲染期就不再补那句"请声明"的误导告警，只留真实原因。 */
export const markFailedPath = (src: string): void => {
  failedPaths.add(src)
}

/** 渲染期同步解析：已加载的本地路径换成 Blob URL，读不到的给出可执行的告警而不是让媒体元素 404。 */
export const resolveKnownMedia = (src: string): string => {
  if (isDirectUrl(src)) return src
  const known = blobUrls.get(src)
  if (known) return known
  if (looksLikeLocalPath(src) && !failedPaths.has(src)) {
    const message = `${src} is a local path the preview page cannot load on its own; declare it in the scene's static_files or as a node src so it is validated and loaded.`
    // 场景切换期间渲染的是即将被替换的旧场景，它的告警不该算进新场景。
    queueMicrotask(() => {
      if (!isMessageBatchOpen()) pushWarning(message)
    })
  }
  return src
}
