import { randomUUID } from 'node:crypto'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent, Message, TextContent, Usage } from '@earendil-works/pi-ai'
import { applyCompactedImageResults, type CompactedImageResults } from './read-image-context'

// These are the application's persisted tree records, not a PI runtime API.
interface EntryBase { id: string; parentId: string | null; timestamp: string }
export type SessionTreeEntry = EntryBase & (
  | { type: 'message'; message: AgentMessage }
  | { type: 'thinking_level_change'; thinkingLevel: string }
  | { type: 'model_change'; provider: string; modelId: string }
  | { type: 'active_tools_change'; activeToolNames: string[] }
  | { type: 'compaction'; summary: string; firstKeptEntryId?: string; tokensBefore: number; retainedTail?: AgentMessage[]; imageResults?: CompactedImageResults; details?: unknown; usage?: Usage; fromHook?: boolean }
  | { type: 'branch_summary'; summary: string; fromId: string; details?: unknown; usage?: Usage; fromHook?: boolean }
  | { type: 'custom'; customType: string; data?: unknown }
  | { type: 'custom_message'; customType: string; content: string | (TextContent | ImageContent)[]; display: boolean; details?: unknown }
  | { type: 'label'; targetId: string; label?: string }
  | { type: 'session_info'; name?: string }
  | { type: 'leaf'; targetId: string | null }
)
export interface SessionMetadata { id: string; createdAt: string }
export interface SessionEntryCursorOptions { afterEntrySeq?: number; limit?: number }
export interface SessionStats { messageCount: number; cachedTokens: number; uncachedTokens: number; totalTokens: number; costTotal: number }
export type SessionErrorCode = 'not_found' | 'invalid_session' | 'invalid_entry' | 'invalid_fork_target' | 'storage' | 'unknown'
export class SessionHistoryChangedError extends Error {
  constructor() { super('Session history leaf changed during compaction; retry with current history'); this.name = 'SessionHistoryChangedError' }
}
export class SessionError extends Error {
  constructor(public code: SessionErrorCode, message: string, cause?: Error) {
    super(message); this.name = 'SessionError'
    if (cause) Object.assign(this, { cause })
  }
}
export interface SessionStorage<T extends SessionMetadata = SessionMetadata> {
  getMetadata(): Promise<T>
  getLeafId(): Promise<string | null>
  setLeafId(id: string | null): Promise<void>
  createEntryId(): Promise<string>
  appendEntry(entry: SessionTreeEntry, guard?: { expectedLeafId: string | null }): Promise<void>
  getEntry(id: string): Promise<SessionTreeEntry | undefined>
  findEntries<K extends SessionTreeEntry['type']>(type: K): Promise<Extract<SessionTreeEntry, { type: K }>[]>
  getLabel(id: string): Promise<string | undefined>
  getSessionName(): Promise<string | undefined>
  getSessionStats(): Promise<SessionStats>
  getPathToRootOrCompaction(id: string | null): Promise<SessionTreeEntry[]>
  getEntries(options?: SessionEntryCursorOptions): Promise<SessionTreeEntry[]>
}
interface CompactionSummaryMessage { role: 'compactionSummary'; summary: string; tokensBefore: number; timestamp: number }
interface BranchSummaryMessage { role: 'branchSummary'; summary: string; fromId: string; timestamp: number }
interface CustomMessage { role: 'custom'; customType: string; content: string | (TextContent | ImageContent)[]; display: boolean; details?: unknown; timestamp: number }
declare module '@earendil-works/pi-agent-core' {
  interface CustomAgentMessages {
    compactionSummary: CompactionSummaryMessage
    branchSummary: BranchSummaryMessage
    custom: CustomMessage
  }
}
export function createCompactionSummaryMessage(summary: string, tokensBefore: number, timestamp: string): CompactionSummaryMessage {
  return { role: 'compactionSummary', summary, tokensBefore, timestamp: Date.parse(timestamp) }
}
export function convertToLlm(messages: AgentMessage[]): Message[] {
  return messages.flatMap((message): Message[] => {
    if (message.role === 'compactionSummary' || message.role === 'branchSummary') {
      return [{ role: 'user', content: `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${message.summary}\n</summary>`, timestamp: message.timestamp }]
    }
    if (message.role === 'custom') return [{ role: 'user', content: message.content, timestamp: message.timestamp }]
    if (message.role === 'bashExecution') return message.excludeFromContext ? [] : [{ role: 'user', content: `${message.command}\n${message.output}`, timestamp: message.timestamp }]
    return [message]
  })
}
export interface SessionContextBuildOptions {
  entryTransforms?: readonly ((entries: readonly SessionTreeEntry[]) => readonly SessionTreeEntry[])[]
  entryProjectors?: Readonly<Record<string, (entry: Extract<SessionTreeEntry, { type: 'custom' }>, index: number, entries: readonly SessionTreeEntry[]) => readonly AgentMessage[] | undefined>>
}
export function buildContextEntries(path: readonly SessionTreeEntry[], options: SessionContextBuildOptions = {}): SessionTreeEntry[] {
  const reversedIndex = [...path].reverse().findIndex(entry => entry.type === 'compaction' && !entry.imageResults)
  const index = reversedIndex < 0 ? -1 : path.length - reversedIndex - 1
  let entries = [...path]
  if (index >= 0) {
    const checkpoint = path[index] as Extract<SessionTreeEntry, { type: 'compaction' }>
    const kept = checkpoint.firstKeptEntryId ? path.findIndex(entry => entry.id === checkpoint.firstKeptEntryId) : -1
    entries = [checkpoint, ...(!checkpoint.retainedTail && kept >= 0 ? path.slice(kept, index) : []), ...path.slice(index + 1)]
  }
  for (const transform of options.entryTransforms ?? []) entries = [...transform(entries)]
  return entries
}
export function buildSessionContext(path: readonly SessionTreeEntry[], options: SessionContextBuildOptions = {}) {
  let thinkingLevel = 'off'
  let model: { provider: string; modelId: string } | null = null
  let activeToolNames: string[] | null = null
  for (const entry of path) {
    if (entry.type === 'thinking_level_change') thinkingLevel = entry.thinkingLevel
    if (entry.type === 'model_change') model = { provider: entry.provider, modelId: entry.modelId }
    if (entry.type === 'message' && entry.message.role === 'assistant') model = { provider: entry.message.provider, modelId: entry.message.model }
    if (entry.type === 'active_tools_change') activeToolNames = [...entry.activeToolNames]
  }
  const entries = buildContextEntries(path, options)
  let messages: AgentMessage[] = []
  for (const [index, entry] of entries.entries()) {
    if (entry.type === 'message') messages.push(entry.message)
    else if (entry.type === 'compaction') {
      if (entry.imageResults) messages = applyCompactedImageResults(messages, entry.imageResults)
      else messages.push(createCompactionSummaryMessage(entry.summary, entry.tokensBefore, entry.timestamp), ...(entry.retainedTail ?? []))
    } else if (entry.type === 'branch_summary' && entry.summary) {
      messages.push({ role: 'branchSummary', summary: entry.summary, fromId: entry.fromId, timestamp: Date.parse(entry.timestamp) })
    } else if (entry.type === 'custom_message') {
      messages.push({ role: 'custom', customType: entry.customType, content: entry.content, display: entry.display, details: entry.details, timestamp: Date.parse(entry.timestamp) })
    } else if (entry.type === 'custom') {
      messages.push(...(options.entryProjectors?.[entry.customType]?.(entry, index, entries) ?? []))
    }
  }
  return { messages, thinkingLevel, model, activeToolNames }
}

export class DurableSession<T extends SessionMetadata = SessionMetadata> {
  // Serial append allocation preserves parent order across asynchronous listeners.
  private writes = Promise.resolve()
  constructor(private storage: SessionStorage<T>, private options: SessionContextBuildOptions = {}) {}
  getMetadata() { return this.storage.getMetadata() }
  getStorage() { return this.storage }
  getLeafId() { return this.storage.getLeafId() }
  getEntry(id: string) { return this.storage.getEntry(id) }
  getEntries(options?: SessionEntryCursorOptions) { return this.storage.getEntries(options) }
  async getBranch(fromId?: string) { await this.writes; return this.storage.getPathToRootOrCompaction(fromId ?? await this.storage.getLeafId()) }
  private merged(options: SessionContextBuildOptions) {
    return { entryTransforms: [...(this.options.entryTransforms ?? []), ...(options.entryTransforms ?? [])], entryProjectors: { ...this.options.entryProjectors, ...options.entryProjectors } }
  }
  async buildContextEntries(options: SessionContextBuildOptions = {}) { return buildContextEntries(await this.getBranch(), this.merged(options)) }
  async buildContext(options: SessionContextBuildOptions = {}) { return buildSessionContext(await this.getBranch(), this.merged(options)) }
  getLabel(id: string) { return this.storage.getLabel(id) }
  getSessionName() { return this.storage.getSessionName() }
  getSessionStats() { return this.storage.getSessionStats() }
  private append(fields: Omit<SessionTreeEntry, keyof EntryBase> | Record<string, unknown>, guard?: { expectedLeafId: string | null }): Promise<string> {
    const operation = this.writes.then(async () => {
      const id = await this.storage.createEntryId()
      const parentId = guard ? guard.expectedLeafId : await this.storage.getLeafId()
      await this.storage.appendEntry({ ...fields, id, parentId, timestamp: new Date().toISOString() } as SessionTreeEntry, guard)
      return id
    })
    this.writes = operation.then(() => {}, () => {})
    return operation
  }
  appendMessage(message: AgentMessage) { return this.append({ type: 'message', message }) }
  appendThinkingLevelChange(thinkingLevel: string) { return this.append({ type: 'thinking_level_change', thinkingLevel }) }
  appendModelChange(provider: string, modelId: string) { return this.append({ type: 'model_change', provider, modelId }) }
  appendActiveToolsChange(activeToolNames: string[]) { return this.append({ type: 'active_tools_change', activeToolNames: [...activeToolNames] }) }
  appendCompaction(summary: string, firstKeptEntryId: string | undefined, tokensBefore: number, details?: unknown, fromHook?: boolean, usage?: Usage, retainedTail?: AgentMessage[], guard?: { expectedLeafId: string | null }) {
    return this.append({ type: 'compaction', summary, firstKeptEntryId, tokensBefore, details, fromHook, usage, retainedTail }, guard)
  }
  appendImageCompaction(imageResults: CompactedImageResults, summary: string, tokensBefore: number, details: unknown, expectedLeafId: string | null) {
    return this.append({ type: 'compaction', summary, tokensBefore, details, fromHook: true, imageResults }, { expectedLeafId })
  }
  appendCustomEntry(customType: string, data?: unknown) { return this.append({ type: 'custom', customType, data }) }
  appendCustomMessageEntry(customType: string, content: string | (TextContent | ImageContent)[], display: boolean, details?: unknown) { return this.append({ type: 'custom_message', customType, content, display, details }) }
  async appendLabel(targetId: string, label: string | undefined) {
    if (!await this.storage.getEntry(targetId)) throw new SessionError('not_found', `Entry ${targetId} not found`)
    return this.append({ type: 'label', targetId, label })
  }
  appendSessionName(name: string) { return this.append({ type: 'session_info', name: name.replace(/[\r\n]+/g, ' ').trim() }) }
  async moveTo(id: string | null, summary?: { summary: string; details?: unknown; usage?: Usage; fromHook?: boolean }) {
    await this.writes
    await this.storage.setLeafId(id)
    return summary ? this.append({ type: 'branch_summary', fromId: id ?? 'root', ...summary }) : undefined
  }
}

export class InMemorySessionStorage implements SessionStorage {
  private entries: SessionTreeEntry[] = []
  private leaf: string | null = null
  private metadata: SessionMetadata
  constructor(options: { id?: string } = {}) { this.metadata = { id: options.id ?? randomUUID(), createdAt: new Date().toISOString() } }
  async getMetadata() { return structuredClone(this.metadata) }
  async getLeafId() { return this.leaf }
  async createEntryId() { return randomUUID() }
  async getEntry(id: string) { return structuredClone(this.entries.find(entry => entry.id === id)) }
  async appendEntry(entry: SessionTreeEntry, guard?: { expectedLeafId: string | null }) {
    if (this.entries.some(item => item.id === entry.id)) throw new SessionError('invalid_entry', 'Duplicate entry')
    if (entry.parentId !== null && !await this.getEntry(entry.parentId)) throw new SessionError('invalid_entry', 'Missing parent')
    if (guard && this.leaf !== guard.expectedLeafId) throw new SessionHistoryChangedError()
    this.entries.push(structuredClone(entry)); this.leaf = entry.type === 'leaf' ? entry.targetId : entry.id
  }
  async setLeafId(id: string | null) {
    if (id !== null && !await this.getEntry(id)) throw new SessionError('not_found', `Entry ${id} not found`)
    await this.appendEntry({ type: 'leaf', id: randomUUID(), parentId: this.leaf, targetId: id, timestamp: new Date().toISOString() })
  }
  async getEntries(options?: SessionEntryCursorOptions) { return structuredClone(this.entries.slice(options?.afterEntrySeq ?? 0, options?.limit === undefined ? undefined : (options.afterEntrySeq ?? 0) + options.limit)) }
  async findEntries<K extends SessionTreeEntry['type']>(type: K) { return (await this.getEntries()).filter(entry => entry.type === type) as Extract<SessionTreeEntry, { type: K }>[] }
  async getLabel(id: string) { return (await this.findEntries('label')).reverse().find(entry => entry.targetId === id)?.label }
  async getSessionName() { return (await this.findEntries('session_info')).reverse()[0]?.name }
  async getSessionStats(): Promise<SessionStats> {
    const stats = { messageCount: 0, cachedTokens: 0, uncachedTokens: 0, totalTokens: 0, costTotal: 0 }
    for (const entry of this.entries) {
      if (entry.type === 'message') stats.messageCount++
      const usage = entry.type === 'message' && entry.message.role === 'assistant' ? entry.message.usage : 'usage' in entry ? entry.usage : undefined
      if (usage) { stats.cachedTokens += usage.cacheRead; stats.uncachedTokens += usage.input + usage.cacheWrite; stats.totalTokens += usage.totalTokens; stats.costTotal += usage.cost.total }
    }
    return stats
  }
  async getPathToRootOrCompaction(id: string | null) {
    const entries: SessionTreeEntry[] = [], seen = new Set<string>()
    let stopAt: string | undefined
    while (id !== null) {
      if (seen.has(id)) throw new SessionError('invalid_session', 'Cyclic tree')
      seen.add(id)
      const entry = await this.getEntry(id)
      if (!entry) throw new SessionError('not_found', `Entry ${id} not found`)
      entries.push(entry)
      if (entry.id === stopAt || entry.type === 'compaction' && entry.retainedTail) break
      if (entry.type === 'compaction' && !entry.imageResults) stopAt = entry.firstKeptEntryId
      id = entry.parentId
    }
    return entries.reverse()
  }
}
