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

const resizeMutex = new Mutex()
const processedImages = new WeakSet<object>()
let officialModule: Promise<typeof import('@earendil-works/pi-coding-agent')> | undefined

export class PiImageProcessingError extends Error {
  constructor() {
    super('PI image processing: could not produce a safe model image; original image was not sent')
    this.name = 'PiImageProcessingError'
  }
}

async function resizeForModel(bytes: Uint8Array, mimeType: string, signal?: AbortSignal) {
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
      result = await module.resizeImage(bytes, mimeType, MODEL_IMAGE_RESIZE_OPTIONS)
    } catch {
      throw new PiImageProcessingError()
    }
    signal?.throwIfAborted()
    if (!result || Buffer.byteLength(result.data, 'utf8') >= MODEL_IMAGE_RESIZE_OPTIONS.maxBytes) {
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
