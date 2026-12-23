import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { getDataPath } from '@main/utils'
import { z } from 'zod'

import { OrderedTaskQueue } from './agents/database/orderedTaskQueue'
import { hasWechatWorkspaceBinding, overlapsWechatWorkspace } from './agents/services/wechatWorkspaceProtection'
import { resolveWorkspaceCwd } from './agents/services/workspaceCwd'

export const EDITING_MEMORY_CATEGORIES = [
  'hook', 'structure', 'pacing', 'captions', 'visuals', 'audio', 'workflow',
  'style', 'config', 'script', 'copy', 'keywords', 'blocked_words'
] as const
const EXACT_TEXT_CATEGORIES = new Set<string>(['config', 'script', 'copy', 'keywords', 'blocked_words'])
const MAX_ENTRIES = 32
const MAX_TEXT_LENGTH = 450
const MAX_TEXT_BYTES = 1000
const MEMORIES_DIRECTORY = 'EditingMemory'

const categorySchema = z.enum(EDITING_MEMORY_CATEGORIES)
const entryIdSchema = z.uuid()
const textSchema = z.string().trim().min(1).max(MAX_TEXT_LENGTH)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= MAX_TEXT_BYTES && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    { message: 'Use concise editing content without unsupported control characters.' })
  .refine((value) => !/(?:https?:\/\/|file:\/\/|(?:^|[\s`"(])(?:[a-z]:[\\/]|\\\\|~?\/(?!\/))[^\s])/iu.test(value),
    { message: 'Do not include links or file paths in an editing memory.' })
const entrySchema = z.strictObject({
  id: entryIdSchema,
  category: categorySchema,
  text: textSchema,
  updatedAt: z.iso.datetime()
})
const fileSchema = z.strictObject({ version: z.literal(1), updatedAt: z.iso.datetime(), entries: z.array(entrySchema).max(MAX_ENTRIES) })
const saveSchema = z.strictObject({ id: entryIdSchema.optional(), category: categorySchema, text: textSchema })

export const editingMemoryActionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('list'),
    category: categorySchema.optional(),
    limit: z.number().int().min(1).max(8).optional(),
    offset: z.number().int().min(0).max(MAX_ENTRIES - 1).optional()
  }),
  saveSchema.extend({ action: z.literal('save') }),
  z.strictObject({ action: z.literal('forget'), id: entryIdSchema })
])

export type EditingMemoryEntry = z.infer<typeof entrySchema>
export type EditingMemorySnapshot = { updatedAt: string | null; entries: EditingMemoryEntry[] }
export type EditingMemoryWorkspace = Readonly<{ key: string }>

type WorkspaceSession = Parameters<typeof resolveWorkspaceCwd>[0]

const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code || '')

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

export class EditingMemoryError extends Error {}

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

  async getSnapshot(workspace: EditingMemoryWorkspace): Promise<EditingMemorySnapshot> {
    const filePath = this.filePath(workspace)
    let raw: string
    try {
      const file = await lstat(filePath)
      if (!file.isFile() || file.size > 80 * 1024) throw new Error('Invalid editing memory file')
      raw = await readFile(filePath, 'utf8')
    } catch (error) {
      if (isMissing(error)) return { updatedAt: null, entries: [] }
      throw error
    }
    const { updatedAt, entries } = fileSchema.parse(JSON.parse(raw))
    return { updatedAt, entries }
  }

  private async commit(workspace: EditingMemoryWorkspace, updatedAt: string, entries: EditingMemoryEntry[]): Promise<void> {
    const target = this.filePath(workspace)
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify({ version: 1, updatedAt, entries }), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      await rename(temp, target)
    } finally {
      await unlink(temp).catch(() => {})
    }
    for (const listener of this.listeners) {
      // Observers cannot turn a committed write into a failed tool call.
      try { listener(workspace.key) } catch { /* Best-effort invalidation. */ }
    }
  }

  save(workspace: EditingMemoryWorkspace, input: Pick<EditingMemoryEntry, 'category' | 'text'> & { id?: string }) {
    return this.writes.run(async () => {
      const { id, category, text } = saveSchema.parse(input)
      const { entries } = await this.getSnapshot(workspace)
      const normalized = (value: string) => value.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()
      const existing = id ? entries.find((entry) => entry.id === id) : undefined
      if (id && !existing) throw new EditingMemoryError('Editing idea not found in this workspace.')
      const sameText = (value: string) => EXACT_TEXT_CATEGORIES.has(category) ? value === text : normalized(value) === normalized(text)
      const duplicate = entries.find((entry) => entry.category === category && sameText(entry.text))
      if (duplicate && !id) return { id: duplicate.id, changed: false }
      if (duplicate && duplicate.id !== id) throw new EditingMemoryError('This editing idea is already saved in another entry.')
      if (existing?.category === category && existing.text === text) return { id: existing.id, changed: false }
      if (!existing && entries.length >= MAX_ENTRIES) throw new EditingMemoryError('Editing memory is full. Update an existing idea or ask which idea to forget.')

      const updatedAt = new Date().toISOString()
      const entry = { id: id || randomUUID(), category, text, updatedAt }
      await this.commit(workspace, updatedAt, [entry, ...entries.filter((item) => item.id !== id)])
      return { id: entry.id, changed: true }
    })
  }

  forget(workspace: EditingMemoryWorkspace, id: string) {
    return this.writes.run(async () => {
      entryIdSchema.parse(id)
      const { entries } = await this.getSnapshot(workspace)
      const remaining = entries.filter((entry) => entry.id !== id)
      if (remaining.length === entries.length) return { id, changed: false }
      await this.commit(workspace, new Date().toISOString(), remaining)
      return { id, changed: true }
    })
  }
}

export const editingMemoryStore = new EditingMemoryStore(() => path.join(getDataPath(), MEMORIES_DIRECTORY))
