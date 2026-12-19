import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const INLINE_LIMIT_BYTES = 16 * 1024

type ImageBlock = { type: 'image'; data: string; mimeType?: string }

function isImageBlock(value: unknown): value is ImageBlock {
  return !!value && typeof value === 'object'
    && (value as { type?: unknown }).type === 'image'
    && typeof (value as { data?: unknown }).data === 'string'
}

function imageBlocksOf(content: unknown): ImageBlock[] {
  return Array.isArray(content) ? content.filter(isImageBlock) : []
}

// 图片留给模型直接看；落盘只留占位，免得模型再从 artifact 里翻 base64。
function stripImagesForArtifact(content: unknown): unknown {
  if (!Array.isArray(content)) return content
  return content.map((part) => isImageBlock(part)
    ? { ...part, data: `[image base64 omitted from artifact, ${part.data.length} chars; the image stays inline in the conversation]` }
    : part)
}

function sizeWithoutImages(result: { content?: unknown; structuredContent?: unknown }): number {
  const content = Array.isArray(result.content) ? result.content.filter((part) => !isImageBlock(part)) : result.content
  return Buffer.byteLength(JSON.stringify({ ...result, content }), 'utf8')
}

export function projectMcpArtifactForContext(
  result: { details?: unknown; content?: unknown },
  workspacePath: string
): { content: Array<{ type: 'text'; text: string } | ImageBlock>; details: Record<string, unknown> } | undefined {
  const details = result.details as Record<string, unknown> | undefined
  const artifact = details?.artifact as { file_path?: unknown; bytes?: unknown } | undefined
  // Only project artifacts saved by the local preservation path, not remote references.
  if (!artifact || typeof artifact.file_path !== 'string'
    || path.resolve(path.dirname(artifact.file_path)) !== path.resolve(workspacePath, '.tool-results')
    || !/^[a-f0-9-]{36}\.json$/.test(path.basename(artifact.file_path))
    || typeof artifact.bytes !== 'number' || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) {
    return undefined
  }
  const savedArtifact = { file_path: artifact.file_path, bytes: artifact.bytes }
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        offloaded: true,
        reason: 'Full MCP result saved outside context. Bash output is capped at 16 KB too, so dumping or slicing the whole file only truncates it again: search the file with the Grep tool (or grep -n -o -C) and pull just the fields you need, jq for JSON. Images stay in this message as image blocks, so the artifact holds no Base64. Do not repeat the API call.',
        artifact: savedArtifact
      })
    }, ...imageBlocksOf(result.content)],
    // Do not retain structuredContent copies of images in Pi history either.
    details: { artifact: savedArtifact, ...(details?.billing !== undefined ? { billing: details.billing } : {}) }
  }
}

export async function preserveMcpResult(
  result: { content?: unknown; structuredContent?: unknown },
  workspacePath: string,
  options: { offload?: boolean } = {}
): Promise<{ content: unknown; details: unknown }> {
  const details = result.structuredContent && typeof result.structuredContent === 'object'
    ? { ...result.structuredContent as Record<string, unknown> }
    : {}
  if (!details.billing && Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item?.type !== 'text') continue
      try {
        const parsed = JSON.parse(item.text)
        if (parsed?.billing) details.billing = parsed.billing
      } catch {
        // Non-JSON tool content has no embedded billing metadata.
      }
    }
  }
  // Image blocks are the model's eyes: they never trigger an offload and never reach the artifact.
  if (options.offload !== false && sizeWithoutImages(result) > INLINE_LIMIT_BYTES) {
    const directory = path.join(workspacePath, '.tool-results')
    await fsp.mkdir(directory, { recursive: true })
    const filePath = path.join(directory, `${randomUUID()}.json`)
    // Save standalone text directly for jq, but retain structured data when present.
    const content = stripImagesForArtifact(result.content)
    const raw = result.structuredContent === undefined
      && Array.isArray(content) && content.length === 1 && (content[0] as { type?: unknown })?.type === 'text'
      ? (content[0] as { text: string }).text : JSON.stringify({ ...result, content })
    await fsp.writeFile(filePath, raw, { encoding: 'utf8', mode: 0o600 })
    details.artifact = { file_path: filePath, bytes: Buffer.byteLength(raw, 'utf8') }
  }
  return { content: result.content, details: Object.keys(details).length ? details : undefined }
}
