import { Mutex } from 'async-mutex'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ReadImageProcessor } from './native-tools'
import type { ImageContent, TextContent, ThinkingContent, ToolCall } from '@earendil-works/pi-ai'

// maxBytes is the encoded Base64 size, not the decoded file size.
export const MODEL_IMAGE_RESIZE_OPTIONS = {
  maxWidth: 1568,
  maxHeight: 1568,
  maxBytes: 512 * 1024,
  jpegQuality: 75
} as const

// 工具结果进历史时的档位：比请求时的档位更紧，落库和每轮重发的体积一起降。
export const HISTORY_IMAGE_RESIZE_OPTIONS = {
  maxWidth: 1280,
  maxHeight: 1280,
  maxBytes: 200 * 1024,
  jpegQuality: 70
} as const

export type ImageResizeOptions = { maxWidth?: number; maxHeight?: number; maxBytes?: number; jpegQuality?: number }

const resizeMutex = new Mutex()
const processedImages = new WeakSet<object>()
let officialModule: Promise<typeof import('@earendil-works/pi-coding-agent')> | undefined

export class PiImageProcessingError extends Error {
  constructor() {
    super('PI image processing: could not produce a safe model image; original image was not sent')
    this.name = 'PiImageProcessingError'
  }
}

async function resizeForModel(bytes: Uint8Array, mimeType: string, signal?: AbortSignal, options: ImageResizeOptions = MODEL_IMAGE_RESIZE_OPTIONS) {
  signal?.throwIfAborted()
  // Serialize across sessions too: each upstream call creates a Photon worker.
  return resizeMutex.runExclusive(async () => {
    signal?.throwIfAborted()
    officialModule ??= import('@earendil-works/pi-coding-agent')
    let result: import('@earendil-works/pi-coding-agent').ResizedImage | null
    let formatDimensionNote: typeof import('@earendil-works/pi-coding-agent').formatDimensionNote
    try {
      const module = await officialModule
      formatDimensionNote = module.formatDimensionNote
      result = await module.resizeImage(bytes, mimeType, options)
    } catch {
      throw new PiImageProcessingError()
    }
    signal?.throwIfAborted()
    if (!result || Buffer.byteLength(result.data, 'utf8') >= (options.maxBytes ?? MODEL_IMAGE_RESIZE_OPTIONS.maxBytes)) {
      throw new PiImageProcessingError()
    }
    const image: ImageContent = { type: 'image', data: result.data, mimeType: result.mimeType }
    processedImages.add(image)
    const note = formatDimensionNote(result)
    return { image, hints: note ? [note] : [] }
  })
}

export const modelReadImageProcessor: ReadImageProcessor = async (bytes, mimeType) => {
  try {
    const { image, hints } = await resizeForModel(bytes, mimeType)
    return { ok: true, data: image.data, mimeType: image.mimeType, hints }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

type ImageBlock = ImageContent | TextContent

export async function normalizeModelImageContent<T extends { type: string }>(
  content: T[],
  signal?: AbortSignal
): Promise<Array<T | ImageBlock>> {
  if (!content.some(part => part.type === 'image' && !processedImages.has(part))) return content
  const output: Array<T | ImageBlock> = []
  for (const part of content) {
    signal?.throwIfAborted()
    if (part.type !== 'image' || processedImages.has(part)) {
      output.push(part)
      continue
    }
    const original = part as unknown as ImageContent
    const { image, hints } = await resizeForModel(Buffer.from(original.data, 'base64'), original.mimeType, signal)
    output.push(image, ...hints.map(text => ({ type: 'text' as const, text })))
  }
  return output
}

/**
 * 入口归一化：工具结果进历史前把图片压进预算，和 pi 的 normalizeToolResultImages 同一语义——
 * 处理失败时保留原图，不吞掉工具已经产出的输出。
 */
export async function normalizeToolResultImagesForHistory<T extends { type: string }>(
  content: T[],
  options?: { resizeOptions?: ImageResizeOptions },
  signal?: AbortSignal
): Promise<T[]> {
  if (!content.some(part => part.type === 'image' && !processedImages.has(part))) return content
  const output: T[] = []
  let changed = false
  for (const part of content) {
    signal?.throwIfAborted()
    if (part.type !== 'image' || processedImages.has(part)) {
      output.push(part)
      continue
    }
    const original = part as unknown as ImageContent
    try {
      const { image, hints } = await resizeForModel(
        Buffer.from(original.data, 'base64'),
        original.mimeType,
        signal,
        options?.resizeOptions ?? HISTORY_IMAGE_RESIZE_OPTIONS
      )
      output.push(image as unknown as T, ...hints.map(text => ({ type: 'text', text }) as unknown as T))
      changed = true
    } catch (error) {
      if (!(error instanceof PiImageProcessingError)) throw error
      output.push(part)
    }
  }
  return changed ? output : content
}

// Project model-only copies; never rewrite original attachments or session history.
export function createModelImageContextProjector(signal?: AbortSignal) {
  const cache = new WeakMap<object, Promise<AgentMessage>>()
  return async (messages: AgentMessage[]): Promise<AgentMessage[]> => {
    const output: AgentMessage[] = []
    for (const message of messages) {
      signal?.throwIfAborted()
      if (message.role === 'system' || !('content' in message) || !Array.isArray(message.content)
        || !message.content.some(part => part.type === 'image')) {
        output.push(message)
        continue
      }
      let pending = cache.get(message)
      if (!pending) {
        pending = normalizeModelImageContent<TextContent | ImageContent | ThinkingContent | ToolCall>(message.content, signal)
          .then(content => ({ ...message, content }) as AgentMessage)
        cache.set(message, pending)
      }
      output.push(await pending)
    }
    return output
  }
}
