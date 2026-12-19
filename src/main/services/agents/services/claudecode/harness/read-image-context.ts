import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent } from '@earendil-works/pi-ai'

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

function normalizeHistoricalImageResult(message: AgentMessage): AgentMessage {
  if (message.role !== 'toolResult' || !isReadImageTool(message.toolName) || message.isError) return message
  if (message.content.some(part => part.type === 'image')) return message
  let changed = false
  const content = message.content.flatMap(part => {
    if (part.type !== 'text') return [part]
    const unpacked = unpackImageContent(part.text)
    if (!unpacked) return [part]
    changed = true
    return unpacked
  })
  return changed ? { ...message, content } : message
}

function sameImageResult(left: AgentMessage, right: AgentMessage): boolean {
  if (left.role !== 'toolResult' || right.role !== 'toolResult'
    || left.toolCallId !== right.toolCallId || left.toolName !== right.toolName
    || left.timestamp !== right.timestamp || left.isError !== right.isError
    || left.content.length !== right.content.length) return false
  return left.content.every((part, index) => {
    const other = right.content[index]
    if (part.type !== other.type) return false
    if (part.type === 'text' && other.type === 'text') return part.text === other.text
    return part.type === 'image' && other.type === 'image'
      && part.data === other.data && part.mimeType === other.mimeType
  })
}

function imageResultKey(message: Extract<AgentMessage, { role: 'toolResult' }>): string {
  return `${message.toolName}\0${message.toolCallId}\0${message.timestamp}`
}

async function saveImageReference(image: ImageContent, workspacePath: string): Promise<string> {
  const hash = createHash('sha256').update(image.data).digest('hex')
  const directory = path.resolve(workspacePath, '.tool-results')
  const filePath = path.join(directory, `image-${hash}.${IMAGE_EXTENSIONS[image.mimeType] ?? 'img'}`)
  await fsp.mkdir(directory, { recursive: true })
  try {
    // Keep the original bytes; this is offloading, not image compression.
    await fsp.writeFile(filePath, Buffer.from(image.data, 'base64'), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return filePath
}

export function buildImageInputGuidance(supportsImageInput: boolean): string {
  return supportsImageInput
    ? ''
    : 'This model does not support image input. When the user provides an image path or URL or asks about image contents, first discover image-understand / inspect_image via codemode and call it with image set to that path or URL and question set to the visual question. Use its text analysis to answer. A file:// link is an image reference, not image contents; decode it to a local file path for the tool. Do not use Read, ReadImageAsContent, shell commands, or base64 output to visually inspect images, and do not infer image contents from filenames. If the image-understanding tool is unavailable or fails, explain the limitation instead of claiming to have seen the image.'
}

// 单次请求的图片预算：provider 拒的是整个请求体，所以按字节和条数双重设限。
export const IMAGE_BUDGET_DEFAULTS = Object.freeze({ maxBytes: 6 * 1024 * 1024, keepRecentResults: 3 })

/**
 * 任何带图片的工具结果都受预算约束：最新的若干条保留，更早或超预算的退役成文件引用。
 * 只做请求投影，不改写会话历史。
 */
export function createImageBudgetProjector(
  workspacePath: string,
  options: { maxBytes?: number; keepRecentResults?: number; supportsImageInput?: boolean } = {}
) {
  const maxBytes = options.maxBytes ?? IMAGE_BUDGET_DEFAULTS.maxBytes
  const keepRecentResults = options.keepRecentResults ?? IMAGE_BUDGET_DEFAULTS.keepRecentResults
  const cached = new WeakMap<object, Promise<AgentMessage>>()
  const retire = (message: Extract<AgentMessage, { role: 'toolResult' }>): Promise<AgentMessage> => {
    const pending = (async (): Promise<AgentMessage> => {
      const content = []
      for (const part of message.content) {
        if (part.type !== 'image') {
          content.push(part)
          continue
        }
        const filePath = await saveImageReference(part, workspacePath)
        content.push({
          type: 'text' as const,
          text: `Previously loaded image: ${JSON.stringify(filePath)}. Raw image omitted to keep this request within the image budget. ${options.supportsImageInput === false
            ? 'Discover image-understand / inspect_image via codemode and call it with image set to this file path and question set to the visual question if visual inspection is needed again. This model cannot view images directly.'
            : 'Use ReadImageAsContent with this file_path if visual inspection is needed again.'}`
        })
      }
      return { ...message, content } as AgentMessage
    })()
    cached.set(message, pending)
    return pending
  }
  return async (messages: AgentMessage[]): Promise<AgentMessage[]> => {
    const imageResults: number[] = []
    for (let index = 0; index < messages.length; index++) {
      const message = messages[index]
      if (message.role !== 'toolResult' || !Array.isArray(message.content)
        || !message.content.some(part => part.type === 'image')) continue
      imageResults.push(index)
    }
    if (!imageResults.length) return messages
    const projected = [...messages]
    let remaining = maxBytes
    let kept = 0
    for (const index of [...imageResults].reverse()) {
      const message = messages[index] as Extract<AgentMessage, { role: 'toolResult' }>
      const bytes = message.content.reduce((sum, part) => sum + (part.type === 'image' ? Buffer.byteLength(part.data, 'utf8') : 0), 0)
      if (kept < keepRecentResults && bytes <= remaining) {
        remaining -= bytes
        kept += 1
        continue
      }
      projected[index] = await (cached.get(message) ?? retire(message))
    }
    return projected
  }
}

export function createReadImageContextProjector(
  workspacePath: string,
  onSummary?: (summary: Record<string, number>) => void,
  options: { supportsImageInput?: boolean; preserveWithinInvocation?: boolean } = {}
) {
  const cached = new WeakMap<object, Promise<AgentMessage>>()
  const normalized = new WeakMap<object, AgentMessage>()
  const historicalImageCalls = new Set<string>()
  const pinnedResults = new Map<string, { original: AgentMessage; projected: AgentMessage }>()
  const pinnedReferences = new Map<string, string>()
  const project = async (messages: AgentMessage[], commit = true): Promise<AgentMessage[]> => {
    const validPins = new Set<string>()
    const restored = messages.map(message => {
      if (options.preserveWithinInvocation && message.role === 'toolResult') {
        const pinned = pinnedResults.get(message.toolCallId)
        if (pinned && (sameImageResult(message, pinned.original) || sameImageResult(message, pinned.projected))) {
          validPins.add(message.toolCallId)
          return pinned.projected
        }
        validPins.delete(message.toolCallId)
        if (pinned && commit) {
          pinnedResults.delete(message.toolCallId)
          pinnedReferences.delete(message.toolCallId)
        }
      }
      let result = normalized.get(message)
      if (!result) {
        result = normalizeHistoricalImageResult(message)
        normalized.set(message, result)
      }
      return result
    })
    const projected = [...restored]
    // Mark all ReadImage results before the last user message as historical.
    // Recomputed every call so prepareNextTurn context rebuilds (which create
    // fresh objects and invalidate WeakMap caches) cannot lose the marking.
    let lastUserIndex = -1
    for (let i = restored.length - 1; i >= 0; i--) {
      if (restored[i].role === 'user') { lastUserIndex = i; break }
    }
    if (lastUserIndex >= 0) {
      for (let i = 0; i < lastUserIndex; i++) {
        const message = restored[i]
        if (message.role === 'toolResult' && isReadImageTool(message.toolName)) {
          if (commit) historicalImageCalls.add(imageResultKey(message))
        }
      }
    }
    const retiredCalls = new Map<string, string>([...pinnedReferences].filter(([id]) => validPins.has(id)))
    let seenSuccessfulResponse = false
    for (let index = restored.length - 1; index >= 0; index--) {
      const message = restored[index]
      if (message.role === 'assistant' && ['stop', 'toolUse', 'length'].includes(message.stopReason)) {
        seenSuccessfulResponse = true
      }
      if (message.role !== 'toolResult'
        || (options.preserveWithinInvocation && validPins.has(message.toolCallId))
        || (!seenSuccessfulResponse && !historicalImageCalls.has(imageResultKey(message))
          && !(index < lastUserIndex))
        || !isReadImageTool(message.toolName) || message.isError
        || !message.content.some(part => part.type === 'image')) continue
      let pending = cached.get(message)
      if (!pending) {
        pending = (async (): Promise<AgentMessage> => {
          const references: string[] = []
          const content = []
          for (const part of message.content) {
            if (part.type !== 'image') {
              content.push(part)
              continue
            }
            const filePath = await saveImageReference(part, workspacePath)
            references.push(filePath)
            content.push({
              type: 'text' as const,
              text: `Previously loaded image: ${JSON.stringify(filePath)}. Raw image omitted from this later response or conversation turn. ${options.supportsImageInput === false
                ? 'Discover image-understand / inspect_image via codemode and call it with image set to this file path and question set to the visual question if visual inspection is needed again. This model cannot view images directly.'
                : 'Use ReadImageAsContent with this file_path if visual inspection is needed again.'}`
            })
          }
          const details = message.details as { mimeType?: unknown; byteLength?: unknown } | undefined
          return { ...message, content, details: {
            source: references[0], imageReferences: references,
            ...(typeof details?.mimeType === 'string' ? { mimeType: details.mimeType } : {}),
            ...(typeof details?.byteLength === 'number' && Number.isFinite(details.byteLength) ? { byteLength: details.byteLength } : {})
          } }
        })()
        cached.set(message, pending)
      }
      try {
        const result = await pending
        projected[index] = result
        retiredCalls.set(message.toolCallId, ((result as typeof message).details as { source: string }).source)
      } catch (error) {
        cached.delete(message)
        throw error
      }
    }
    // A data URL may also be present in the assistant's original tool arguments.
    const output = projected.map(message => {
      if (message.role !== 'assistant') return message
      let changed = false
      const content = message.content.map(part => {
        if (part.type !== 'toolCall' || !isReadImageTool(part.name)) return part
        const reference = retiredCalls.get(part.id)
        if (!reference) return part
        const args = { ...part.arguments }
        let argsChanged = false
        for (const key of ['file_path', 'path', 'url', 'data_url']) {
          if (typeof args[key] === 'string' && /^data:/i.test(args[key])) {
            args[key] = reference
            argsChanged = true
          }
        }
        if (!argsChanged) return part
        changed = true
        return { ...part, arguments: args }
      })
      return changed ? { ...message, content } : message
    })
    if (options.preserveWithinInvocation && commit) {
      for (const [index, message] of output.entries()) {
        if (message.role !== 'toolResult' || !isReadImageTool(message.toolName)) continue
        if (message.content.some(part => part.type === 'image') || retiredCalls.has(message.toolCallId)) {
          if (!validPins.has(message.toolCallId)) pinnedResults.set(message.toolCallId, { original: messages[index], projected: message })
          const reference = retiredCalls.get(message.toolCallId)
          if (reference) pinnedReferences.set(message.toolCallId, reference)
        }
      }
    }
    if (onSummary) {
      let remainingReadImageBase64Bytes = 0
      let remainingOtherImageBase64Bytes = 0
      let remainingImageLikeTextBytes = 0
      for (const message of output) {
        if (!('content' in message)) continue
        const parts = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content
        if (!Array.isArray(parts)) continue
        for (const part of parts) {
          if (part.type === 'image') {
            const bytes = Buffer.byteLength(part.data, 'utf8')
            if (message.role === 'toolResult' && isReadImageTool(message.toolName)) remainingReadImageBase64Bytes += bytes
            else remainingOtherImageBase64Bytes += bytes
          } else if (part.type === 'text' && part.text.length > 16 * 1024
            && /base64|"(?:image_base64|data_url|image_url)"|"type"\s*:\s*"image"/i.test(part.text)) {
            remainingImageLikeTextBytes += Buffer.byteLength(part.text, 'utf8')
          }
        }
      }
      onSummary({
        restoredImageResults: restored.filter((message, index) => message !== messages[index]).length,
        retiredImageResults: retiredCalls.size,
        remainingReadImageBase64Bytes,
        remainingOtherImageBase64Bytes,
        remainingImageLikeTextBytes
      })
    }
    return output
  }
  return Object.assign(project, {
    preview: (messages: AgentMessage[]) => project(messages, false),
    reset: () => { pinnedResults.clear(); pinnedReferences.clear(); historicalImageCalls.clear() }
  })
}
