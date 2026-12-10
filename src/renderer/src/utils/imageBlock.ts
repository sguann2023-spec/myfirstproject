import FileManager from '@renderer/services/FileManager'
import type { FileMetadata } from '@renderer/types'
import type { ImageMessageBlock } from '@renderer/types/newMessage'

const isDataUrl = (value: unknown): value is string => typeof value === 'string' && value.startsWith('data:')

/**
 * Inline base64 is hydrated into Redux and IndexedDB for every message of a topic, so
 * image-heavy histories exhaust renderer memory. Keep the bytes on disk instead.
 */
export async function persistImageBlockBase64<T extends Partial<ImageMessageBlock>>(block: T): Promise<T> {
  const response = block.metadata?.generateImageResponse
  if (!response?.images?.some(isDataUrl)) return block

  const saved: FileMetadata[] = []
  const images: string[] = []
  for (const image of response.images) {
    if (!isDataUrl(image)) {
      images.push(image)
      continue
    }
    const file = await FileManager.addFile(await window.api.file.saveBase64Image(image))
    saved.push(file)
    images.push(FileManager.getFileUrl(file))
  }

  const result = {
    ...block,
    metadata: { ...block.metadata, generateImageResponse: { ...response, images } }
  }
  const first = saved[0]
  if (first) {
    result.file = block.file ?? first
    if (!block.url || isDataUrl(block.url)) result.url = FileManager.getFileUrl(first)
  }
  return result
}