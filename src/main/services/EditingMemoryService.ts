import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { getDataPath } from '@main/utils'
import {
  EDITING_MEMORY_MAX_ESCAPED_BYTES,
  EDITING_MEMORY_MAX_TEXT_LENGTH,
  escapeEditingMemoryText
} from '@shared/editingMemory'
import { z } from 'zod'

import { OrderedTaskQueue } from './agents/database/orderedTaskQueue'
import { hasWechatWorkspaceBinding, overlapsWechatWorkspace } from './agents/services/wechatWorkspaceProtection'
import { resolveWorkspaceCwd } from './agents/services/workspaceCwd'

const MEMORIES_DIRECTORY = 'EditingMemory'

const textSchema = z.string().trim().min(1).max(EDITING_MEMORY_MAX_TEXT_LENGTH)
  .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    { message: 'Use concise editing content without unsupported control characters.' })
  .refine((value) => !/(?:https?:\/\/|file:\/\/)/iu.test(value),
    { message: 'Do not include links in an editing memory.' })
  .refine((value) => Buffer.byteLength(escapeEditingMemoryText(value), 'utf8') <= EDITING_MEMORY_MAX_ESCAPED_BYTES,
    { message: `Keep the editing memory within ${EDITING_MEMORY_MAX_ESCAPED_BYTES} bytes.` })

const fileSchema = z.strictObject({ version: z.literal(2), updatedAt: z.iso.datetime(), text: z.string() })
const retiredFileSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.iso.datetime(),
  entries: z.array(z.object({ text: z.string() }))
})

export const editingMemoryActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('write'), text: textSchema }),
  z.strictObject({ action: z.literal('clear') })
])

export type EditingMemorySnapshot = { updatedAt: string | null; text: string }
export type EditingMemoryWorkspace = Readonly<{ key: string }>

type WorkspaceSession = Parameters<typeof resolveWorkspaceCwd>[0]

const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code || '')

const fitsMemoryLimits = (text: string) => text.length <= EDITING_MEMORY_MAX_TEXT_LENGTH
  && Buffer.byteLength(escapeEditingMemoryText(text), 'utf8') <= EDITING_MEMORY_MAX_ESCAPED_BYTES

/** The retired per-entry format collapses into one memory, dropping what no longer fits. */
function collapseRetiredEntries(texts: string[]): string {
  const lines: string[] = []
  for (const text of texts) {
    const candidate = [...lines, text].join('\n')
    if (!fitsMemoryLimits(candidate)) break
    lines.push(text)
  }
  return lines.join('\n')
}

async function identifyDirectory(directory: string): Promise<{ realPath: string; key: string } | null> {
  if (!path.isAbsolute(directory)) return null
  try {
    const realPath = await realpath(directory)
    const details = await stat(realPath, { bigint: true })
    if (!details.isDirectory()) return null
    // Filesystem identity survives renames; birth time distinguishes recycled inodes.
    if (details.ino === 0n) return null
    const key = [details.dev, details.ino, details.birthtimeNs].map((number) => number.toString(16)).join('_')
    return { realPath, key }
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

export async function resolveEditingMemoryWorkspace(session: WorkspaceSession): Promise<EditingMemoryWorkspace | null> {
  if (!session?.accessible_paths?.length || hasWechatWorkspaceBinding(session)) return null
  const cwd = resolveWorkspaceCwd(session)
  const workspace = await identifyDirectory(cwd)
  if (!workspace || overlapsWechatWorkspace(workspace.realPath, getDataPath())) return null
  // A configured selection must also be among the persisted session's granted roots.
  for (const root of session.accessible_paths) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) continue
    if (path.resolve(root) === cwd || (await identifyDirectory(root))?.key === workspace.key) return { key: workspace.key }
  }
  return null
}

export class EditingMemoryStore {
  private readonly writes = new OrderedTaskQueue()
  private readonly listeners = new Set<(workspaceKey: string) => void>()

  constructor(private readonly root: () => string) {}

  subscribe(listener: (workspaceKey: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private filePath(workspace: EditingMemoryWorkspace): string {
    if (!/^-?[\da-f]+_[\da-f]+_-?[\da-f]+$/.test(workspace.key)) throw new Error('Invalid editing memory workspace')
    return path.join(this.root(), `${workspace.key}.json`)
  }

  private async read(workspace: EditingMemoryWorkspace): Promise<EditingMemorySnapshot> {
    const filePath = this.filePath(workspace)
    let raw: string
    try {
      const file = await lstat(filePath)
      if (!file.isFile() || file.size > 80 * 1024) throw new Error('Invalid editing memory file')
      raw = await readFile(filePath, 'utf8')
    } catch (error) {
      if (isMissing(error)) return { updatedAt: null, text: '' }
      throw error
    }
    const parsed = JSON.parse(raw) as unknown
    const current = fileSchema.safeParse(parsed)
    if (current.success) return { updatedAt: current.data.updatedAt, text: current.data.text }
    const retired = retiredFileSchema.safeParse(parsed)
    if (!retired.success) throw current.error
    return {
      updatedAt: retired.data.updatedAt,
      text: collapseRetiredEntries(retired.data.entries.map((entry) => entry.text))
    }
  }

  private async commit(workspace: EditingMemoryWorkspace, updatedAt: string, text: string): Promise<void> {
    const target = this.filePath(workspace)
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify({ version: 2, updatedAt, text }), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      await rename(temp, target)
    } finally {
      await unlink(temp).catch(() => {})
    }
    for (const listener of this.listeners) {
      // Observers cannot turn a committed write into a failed tool call.
      try { listener(workspace.key) } catch { /* Best-effort invalidation. */ }
    }
  }

  getMemory(workspace: EditingMemoryWorkspace): Promise<EditingMemorySnapshot> {
    return this.read(workspace)
  }

  /** Replaces the whole memory; the caller merges the previous state into the new text. */
  write(workspace: EditingMemoryWorkspace, text: string) {
    return this.writes.run(async () => {
      const value = textSchema.parse(text)
      const current = await this.read(workspace)
      if (current.text === value) return { changed: false }
      await this.commit(workspace, new Date().toISOString(), value)
      return { changed: true }
    })
  }

  clear(workspace: EditingMemoryWorkspace) {
    return this.writes.run(async () => {
      const current = await this.read(workspace)
      if (!current.text) return { changed: false }
      await this.commit(workspace, new Date().toISOString(), '')
      return { changed: true }
    })
  }
}

export const editingMemoryStore = new EditingMemoryStore(() => path.join(getDataPath(), MEMORIES_DIRECTORY))
