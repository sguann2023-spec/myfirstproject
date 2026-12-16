import { describeError, pushWarning } from './store'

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

const isDirectUrl = (src: string) => /^(https?:|data:|blob:)/i.test(src)

const basename = (value: string) => value.split(/[?#]/)[0].split(/[\\/]/).pop() || value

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
  for (const file of files) {
    try {
      const url = await resolveMediaUrl(file)
      staticFileUrls.set(file, url)
      staticFileUrls.set(basename(file), url)
    } catch (error) {
      pushWarning(`static_files: failed to load ${file}: ${describeError(error)}`)
    }
  }
}

export const resolveStaticFile = (name: string): string => {
  const url = staticFileUrls.get(name) ?? staticFileUrls.get(basename(name))
  if (!url) {
    pushWarning(`staticFile('${name}') is not declared; add its path to the scene's static_files.`)
    return name
  }
  return url
}
