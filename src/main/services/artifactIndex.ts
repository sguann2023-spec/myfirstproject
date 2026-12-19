import Store from 'electron-store'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const artifactTypes = ['draft', 'project', 'video', 'image', 'audio', 'document'] as const
export type ArtifactType = typeof artifactTypes[number]
export type Artifact = {
  id: string; type: ArtifactType; runtimeSessionId: string; createdAt: number
  url?: string; filePath?: string; draftId?: string; taskId?: string; source?: string; name?: string; aliases?: string[]
  projectId?: string; workspaceRoot?: string
}
let store: Store | undefined
function storage() { return store ??= new Store({ name: 'session-artifacts' }) }
function key(session: string) { return `sessions.${Buffer.from(session).toString('hex')}` }
function location(item: Partial<Artifact>) {
  if (item.filePath) return path.normalize(item.filePath)
  if (item.url) { const url = new URL(item.url); url.hash = ''; return url.href }
  return undefined
}
export function listArtifacts(runtimeSessionId: string, type?: ArtifactType): Artifact[] {
  if (!runtimeSessionId?.trim()) throw new Error('A reliable runtime session is required')
  const stored = storage().get(key(runtimeSessionId), [])
  const items = Array.isArray(stored) ? stored as Artifact[] : []
  // Legacy entries may hold "pending:" placeholder draft IDs from the pre-registration event flow.
  return items.filter(item => (!type || item.type === type)
    && !(item.type === 'draft' && item.draftId?.startsWith('pending:')))
}
export function remapArtifactPaths(runtimeSessionId: string, remap: (value: string) => string): void {
  if (!runtimeSessionId?.trim()) return
  const items = listArtifacts(runtimeSessionId)
  let changed = false
  for (const item of items) {
    if (item.filePath) {
      const next = remap(item.filePath)
      if (next !== item.filePath) { item.filePath = next; changed = true }
    }
    if (item.aliases?.length) {
      const next = item.aliases.map(remap)
      if (next.some((value, index) => value !== item.aliases![index])) { item.aliases = next; changed = true }
    }
  }
  if (changed) storage().set(key(runtimeSessionId), items)
}

export function registerArtifact(input: Omit<Artifact, 'id' | 'createdAt'> & Partial<Pick<Artifact, 'id' | 'createdAt'>>): Artifact {
  if (!artifactTypes.includes(input.type)) throw new Error('Unsupported artifact type')
  let items = listArtifacts(input.runtimeSessionId)
  const target = location(input)
  if (!input.draftId && !target) throw new Error('An artifact location is required')
  // 同一份 project.json 不能既是草稿又是剪辑工程：模型手工 add_artifact 会造出重复卡片，这里硬兜底。
  const sameDeliverable = (item: Artifact) =>
    (input.projectId && item.draftId === input.projectId)
    || (input.draftId && item.projectId === input.draftId)
    || (target && location(item) === target)
  if (input.type === 'draft' && items.some((item) => item.type === 'project' && sameDeliverable(item))) {
    throw new Error('该交付物已是剪辑工程产物，不能再登记为草稿')
  }
  if (input.type === 'project') {
    const pruned = items.filter((item) => !(item.type === 'draft' && sameDeliverable(item)))
    if (pruned.length !== items.length) {
      items = pruned
      storage().set(key(input.runtimeSessionId), items)
    }
  }
  const existing = items.find(item => item.type === input.type && (
    (input.id && item.id === input.id && item.source === input.source) ||
    (input.draftId && item.draftId === input.draftId) ||
    (input.taskId && input.source && item.taskId === input.taskId && item.source === input.source) ||
    (target && location(item) === target) ||
    (input.url && item.url === input.url) ||
    (input.filePath && item.filePath === input.filePath) ||
    ([input.url, input.filePath, ...(input.aliases || [])].filter(Boolean).some(value => [item.url, item.filePath, ...(item.aliases || [])].includes(value!)))))
  if (existing) {
    const aliases = [...new Set([...(existing.aliases || []), ...(input.aliases || []), existing.url, existing.filePath, input.url, input.filePath].filter((value): value is string => Boolean(value)))]
    Object.assign(existing, input, { aliases, id: existing.id, createdAt: existing.createdAt })
    storage().set(key(input.runtimeSessionId), items)
    return existing
  }
  const item: Artifact = { ...input, id: input.id || randomUUID(), createdAt: input.createdAt ?? Date.now() }
  storage().set(key(input.runtimeSessionId), [...items, item])
  return item
}
