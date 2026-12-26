import { createHash, randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent } from '@earendil-works/pi-ai'
import { publishHistoryMediaFile } from '../../../database/repositories/piHistoryImages'

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/svg+xml': 'svg', 'image/avif': 'avif'
}

function isReadImageTool(name: string): boolean {
  return ['ReadImageAsContent', 'builtin_ReadImageAsContent', 'Read', 'builtin_Read'].includes(name)
}

function unpackImageContent(value: unknown, depth = 0): Array<{ type: 'text'; text: string } | ImageContent> | undefined {
  if (depth > 3) return undefined
  if (typeof value === 'string') {
    if (!/^[\s]*[\[{"]/.test(value)) return undefined
    try { return unpackImageContent(JSON.parse(value), depth + 1) } catch { return undefined }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return unpackImageContent((value as { content?: unknown }).content, depth + 1)
  }
  if (!Array.isArray(value)) return undefined
  const content: Array<{ type: 'text'; text: string } | ImageContent> = []
  let hasImage = false
  for (const item of value) {
    if (item?.type === 'text' && typeof item.text === 'string') {
      content.push({ type: 'text', text: item.text })
    } else if (item?.type === 'image' && typeof item.data === 'string'
      && typeof item.mimeType === 'string' && IMAGE_EXTENSIONS[item.mimeType]
      && item.data.length > 0 && item.data.length % 4 === 0
      && /^[A-Za-z0-9+/]*={0,2}$/.test(item.data)) {
      content.push({ type: 'image', data: item.data, mimeType: item.mimeType })
      hasImage = true
    } else {
      // Do not reinterpret arbitrary tool JSON or UI image-omission placeholders.
      return undefined
    }
  }
  return hasImage ? content : undefined
}

const normalizedReadImageResults = new WeakMap<AgentMessage, AgentMessage>()

function normalizeHistoricalImageResult(message: AgentMessage): AgentMessage {
  if (message.role !== 'toolResult' || !isReadImageTool(message.toolName) || message.isError) return message
  if (message.content.some(part => part.type === 'image')) return message
  const cached = normalizedReadImageResults.get(message)
  if (cached) return cached
  let changed = false
  const content = message.content.flatMap(part => {
    if (part.type !== 'text') return [part]
    const unpacked = unpackImageContent(part.text)
    if (!unpacked) return [part]
    changed = true
    return unpacked
  })
  const normalized = changed ? { ...message, content } : message
  normalizedReadImageResults.set(message, normalized)
  return normalized
}

async function saveImageReference(image: ImageContent, workspacePath: string): Promise<string> {
  const bytes = Buffer.from(image.data, 'base64')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const root = path.join(await fsp.realpath(workspacePath), '.tool-results')
  const directory = path.join(root, 'history-images')
  for (const folder of [root, directory]) {
    await fsp.mkdir(folder, { recursive: true, mode: 0o700 })
    const info = await fsp.lstat(folder)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe history image output directory')
  }
  const file = path.join(directory, `image-${hash}.${IMAGE_EXTENSIONS[image.mimeType] ?? 'img'}`)
  const staging = path.join(directory, `.pending-${randomUUID()}`)
  try {
    await fsp.writeFile(staging, bytes, { flag: 'wx', mode: 0o600 })
    await publishHistoryMediaFile(staging, file, hash, bytes.length)
  } finally { await fsp.rm(staging, { force: true }) }
  return file
}

export function buildImageInputGuidance(supportsImageInput: boolean): string {
  return supportsImageInput
    ? ''
    : 'This model does not support image input. When the user provides an image path or URL or asks about image contents, first discover image-understand / inspect_image via codemode and call it with image set to that path or URL and question set to the visual question. Use its text analysis to answer. A file:// link is an image reference, not image contents; decode it to a local file path for the tool. Do not use Read, ReadImageAsContent, shell commands, or base64 output to visually inspect images, and do not infer image contents from filenames. If the image-understanding tool is unavailable or fails, explain the limitation instead of claiming to have seen the image.'
}

export type CompactedImageResults = Record<string, { images: Array<{ index: number; file: string }>; dataUrlFile?: string }>

export function applyCompactedImageResults(messages: AgentMessage[], results: CompactedImageResults): AgentMessage[] {
  const lookup = (id: string) => Object.prototype.hasOwnProperty.call(results, id) ? results[id] : undefined
  return messages.map(message => {
    if (message.role === 'toolResult') {
      const result = lookup(message.toolCallId)
      if (!result) return message
      const normalized = normalizeHistoricalImageResult(message) as typeof message
      const content = normalized.content.map((part, index) => {
        const image = result.images.find(image => image.index === index)
        return image && (part.type === 'image' || part.text.startsWith('Previously loaded image: ')) ? {
          type: 'text' as const,
          text: `Previously loaded image: ${JSON.stringify(image.file)}. Use ReadImageAsContent with this file_path or URL if visual inspection is needed again.`
        } : part
      })
      return { ...message, content }
    }
    if (message.role !== 'assistant') return message
    let changed = false
    const content = message.content.map(part => {
      if (part.type !== 'toolCall' || !isReadImageTool(part.name)) return part
      const reference = lookup(part.id)?.dataUrlFile
      if (!reference) return part
      const args = { ...part.arguments }
      for (const key of ['file_path', 'path', 'url', 'data_url']) {
        if (typeof args[key] === 'string' && /^data:image\//i.test(args[key])) {
          changed = true
          args[key] = reference
        }
      }
      return { ...part, arguments: args }
    })
    return changed ? { ...message, content } : message
  })
}

export async function offloadHistoricalToolImages(messages: AgentMessage[], workspacePath: string, signal?: AbortSignal): Promise<CompactedImageResults> {
  let end = messages.length
  // The model has not yet seen the current tool batch.
  while (end > 0 && messages[end - 1].role === 'toolResult') end -= 1
  const counts = new Map<string, number>()
  for (const message of messages) {
    if (message.role === 'toolResult') counts.set(message.toolCallId, (counts.get(message.toolCallId) ?? 0) + 1)
  }
  const results: CompactedImageResults = Object.create(null)
  for (let cursor = 0; cursor < end; cursor++) {
    const message = messages[cursor]
    if (message.role !== 'toolResult' || counts.get(message.toolCallId) !== 1) continue
    const images = []
    for (const [index, part] of message.content.entries()) {
      if (part.type !== 'image') continue
      signal?.throwIfAborted()
      images.push({ index, file: await saveImageReference(part, workspacePath) })
    }
    if (images.length) results[message.toolCallId] = {
      images, ...(images.length === 1 && isReadImageTool(message.toolName) ? { dataUrlFile: images[0].file } : {})
    }
  }
  return results
}

export function normalizeReadImageContext(messages: AgentMessage[]): AgentMessage[] {
  return messages.map(normalizeHistoricalImageResult)
}
