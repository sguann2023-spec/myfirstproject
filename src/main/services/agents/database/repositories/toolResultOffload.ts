import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import path from 'node:path'

import { getUtf8ByteLength, limitInlineToolText } from '@shared/sessionPayloadLimits'

/** Raw tool-result copies above this size live in the workspace, not the database. */
export const TOOL_RESULT_OFFLOAD_BYTES = 16 * 1024
/** Inline text kept next to the artifact pointer, so a restored history still shows the result body. */
export const TOOL_RESULT_PREVIEW_BYTES = 8 * 1024
export const TOOL_RESULT_DIRECTORY = '.tool-results'
/** Only the untruncated copies; inline previews stay in the database. */
const OFFLOADED_KEYS = new Set(['responseRaw', 'rawOutput', 'rawError'])
const MEDIA_MARKER = /data:(?:image|audio|video)\/|"type"\s*:\s*"(?:image|audio|video)"|"(?:image|audio|video)_base64"/i

export type ToolResultArtifact = { file_path: string; relative_path: string; bytes: number }
export type OffloadedToolResult = {
  offloaded: true
  reason: string
  artifact: ToolResultArtifact
  billing?: { total_consumed_points: number }
}

const REASON = 'Full tool result saved outside the database. Read the file (jq/grep) when the complete payload is needed.'

export function isOffloadedToolResult(value: unknown): value is OffloadedToolResult {
  return Boolean(value) && typeof value === 'object' && (value as OffloadedToolResult).offloaded === true
    && typeof (value as OffloadedToolResult).artifact?.file_path === 'string'
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

/** Only JSON-shaped containers are rewritten; dates, buffers and class instances pass through. */
const asPlainRecord = (value: unknown): Record<string, unknown> | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return value as Record<string, unknown>
  return (prototype as { constructor?: { name?: string } }).constructor?.name === 'Object'
    ? value as Record<string, unknown>
    : null
}

const asPoints = (value: unknown): number | null => {
  const numeric = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : null
}

/** Mirrors the renderer billing lookup so offloaded results keep their cost. */
function extractBillingPoints(payload: unknown, visited = new WeakSet<object>(), depth = 0): number | null {
  if (depth >= 64) return null
  if (typeof payload === 'string') {
    if (!payload.trim()) return null
    try {
      return extractBillingPoints(JSON.parse(payload), visited, depth + 1)
    } catch {
      return null
    }
  }
  const record = asRecord(payload)
  if (!record || visited.has(record)) return null
  visited.add(record)

  const billing = asRecord(record.billing)
  if (billing) {
    const points = asPoints(billing.total_consumed_points ?? billing.points_consumed ?? billing.deduct_points ?? billing.consume)
    if (points !== null) return points
  }
  for (const key of ['total_consumed_points', 'points_consumed', 'deduct_points', 'consume']) {
    if (key in record) {
      const points = asPoints(record[key])
      if (points !== null) return points
    }
  }
  for (const key of ['responseRaw', 'response', 'output', 'result']) {
    if (key in record) {
      const points = extractBillingPoints(record[key], visited, depth + 1)
      if (points !== null) return points
    }
  }
  const content = Array.isArray(record.content) ? record.content : []
  for (const item of content) {
    const entry = asRecord(item)
    if (entry?.type !== 'text' || typeof entry.text !== 'string') continue
    const points = extractBillingPoints(entry.text, visited, depth + 1)
    if (points !== null) return points
  }
  return null
}

function serialize(value: unknown): { text: string; extension: 'json' | 'txt' } {
  if (typeof value === 'string') {
    try {
      JSON.parse(value)
      return { text: value, extension: 'json' }
    } catch {
      return { text: value, extension: 'txt' }
    }
  }
  return { text: JSON.stringify(value, null, 2), extension: 'json' }
}

async function writeArtifact(workspacePath: string, text: string, extension: string): Promise<ToolResultArtifact> {
  const directory = path.join(workspacePath, TOOL_RESULT_DIRECTORY)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe tool result directory')

  const bytes = Buffer.byteLength(text, 'utf8')
  const filename = `${createHash('sha256').update(text).digest('hex')}.${extension}`
  const target = path.join(directory, filename)
  const staging = path.join(directory, `.pending-${randomUUID()}`)
  try {
    const handle = await open(staging, 'wx', 0o600)
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(staging, target)
  } finally {
    await rm(staging, { force: true })
  }

  return { file_path: target, relative_path: path.join(TOOL_RESULT_DIRECTORY, filename), bytes }
}

/** Resolved lazily so small payloads never pay for a workspace lookup. */
export type WorkspaceResolver = string | (() => string | Promise<string>)

const resolveWorkspace = async (workspace: WorkspaceResolver): Promise<string> =>
  typeof workspace === 'function' ? await workspace() : workspace

/**
 * Move one oversized tool-result payload into `<workspace>/.tool-results/`.
 * Returns the original value when it is small, holds media, or cannot be stored.
 */
export async function offloadToolResultValue(value: unknown, workspace: WorkspaceResolver): Promise<unknown> {
  if (value === undefined || value === null || isOffloadedToolResult(value)) return value
  const { text, extension } = serialize(value)
  if (getUtf8ByteLength(text) <= TOOL_RESULT_OFFLOAD_BYTES) return value
  // Media is relocated by the history-image projection; keep those payloads intact.
  if (MEDIA_MARKER.test(text)) return value
  const workspacePath = await resolveWorkspace(workspace)
  if (!workspacePath.trim()) return value

  try {
    const artifact = await writeArtifact(workspacePath, text, extension)
    const points = extractBillingPoints(value)
    return {
      offloaded: true,
      reason: REASON,
      artifact,
      ...(points !== null ? { billing: { total_consumed_points: points } } : {})
    } satisfies OffloadedToolResult
  } catch {
    // Storage is best effort: an unwritable workspace must not fail the turn.
    return value
  }
}

/** Replace every raw tool-result copy inside a persisted payload with a file pointer. */
export async function offloadToolResults<T>(payload: T, workspace: WorkspaceResolver): Promise<T> {
  if (payload === null || typeof payload !== 'object') return payload

  const visit = async (item: unknown): Promise<unknown> => {
    if (Array.isArray(item)) {
      const next = await Promise.all(item.map(visit))
      return next.some((child, index) => child !== item[index]) ? next : item
    }
    const record = asPlainRecord(item)
    if (!record) return item
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(record)) {
      const value = OFFLOADED_KEYS.has(key) ? await offloadToolResultValue(child, workspace) : await visit(child)
      if (value !== child) changed = true
      next[key] = value
    }
    return changed ? next : item
  }

  return await visit(payload) as T
}

/**
 * Keep a bounded inline preview of the tool-result body next to the artifact pointer.
 * Without it a restored history shows only a file path: the model cannot tell what the
 * result contained, and re-reading the artifact just produces another pointer.
 */
function previewContent(content: unknown[], pointer: OffloadedToolResult): unknown[] {
  let remaining = TOOL_RESULT_PREVIEW_BYTES
  const parts = content.map((part) => {
    const entry = asRecord(part)
    if (!entry || entry.type !== 'text' || typeof entry.text !== 'string') return part
    if (remaining <= 0) return { ...entry, text: '[已截断：完整内容见下方文件指针]' }
    const text = limitInlineToolText(entry.text, { label: '工具结果', maxBytes: remaining })
    remaining -= getUtf8ByteLength(text)
    return { ...entry, text }
  })
  return [...parts, { type: 'text', text: JSON.stringify(pointer) }]
}

/**
 * Slim a PI history entry for storage. The in-memory entry keeps its full body;
 * the persisted copy points at the workspace file for oversized tool results.
 */
export async function offloadPiEntry<T>(entry: T, workspace: WorkspaceResolver): Promise<T> {
  const slimmed = await offloadToolResults(entry, workspace)
  const record = asPlainRecord(slimmed)
  const message = asPlainRecord(record?.message)
  if (!message || message.role !== 'toolResult' || !Array.isArray(message.content)) return slimmed
  const pointer = await offloadToolResultValue(message.content, workspace)
  if (!isOffloadedToolResult(pointer)) return slimmed
  return { ...record, message: { ...message, content: previewContent(message.content, pointer) } } as T
}
