import { createHash, randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'

import type {
  SessionEntryCursorOptions,
  SessionErrorCode,
  SessionMetadata,
  SessionStats,
  SessionStorage,
  SessionTreeEntry
} from '@earendil-works/pi-agent-core'
import { loggerService } from '@logger'
import { and, eq, sql } from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'

import { piInvocationEntriesTable, piSessionEntriesTable, piSessionsTable } from '../schema'
import type * as schema from '../schema'
import { OrderedTaskQueue } from '../orderedTaskQueue'
import { ContextRecoveryQueue } from '../contextRecoveryQueue'
import { resolveMessageProjectionTables } from '../messageEventStore'
import { AgentTranscriptRepository } from './agentTranscriptRepository'
import type { AgentMessagePart, AgentMessageWithParts } from './agentTranscript.types'
import { captureOverlayBoundary, isPiOverlay, readOverlayPrefix, type OverlayContextBoundary } from './piOverlayContext'
import { resolvePersistedMedia } from './persistedMedia'
import { prepareHistoryImageProjection, relocateHistoryImageReferences, type HistoryImageProjectionStats } from './piHistoryImages'

export interface DurablePiSessionMetadata extends SessionMetadata {
  topicId: string
  metadata?: Record<string, unknown>
}

type AgentDatabase = LibSQLDatabase<typeof schema>
type DatabaseExecutor = AgentDatabase

const logger = loggerService.withContext('PiSessionStorage')

export const PI_HISTORY_LIMITS = {
  entryBytes: 8 * 1024 * 1024,
  batchBytes: 8 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  entries: 100000,
  metadataBatch: 512
} as const
// Per-topic admitted tasks (including in-flight/recovery) and UTF-8 payload
// bytes. This bounds recording backlog, not the live PI tree or JS heap.
export const PI_PERSISTENCE_LIMITS = {
  tasks: 1024,
  // Leave room for multiple large entries and their persistence metadata.
  bytes: 4 * PI_HISTORY_LIMITS.entryBytes
} as const
interface EntryMetadata { id: string; bytes: number }

function historyLimitError(): Error {
  const error = new Error('PI history exceeds safe reading limits; compact the conversation or start a new session.')
  error.name = 'PiHistoryLimitError'
  return error
}

type PiAgentMessage = Extract<SessionTreeEntry, { type: 'message' }>['message']


// pi-agent-core is ESM-only while the main process bundle is CJS, so the class
// must not be imported statically. Load the real SessionError lazily via native
// dynamic import (same technique as create-harness) so `instanceof SessionError`
// checks inside the PI harness keep working; fall back to a code-compatible
// error only if the package cannot be imported at runtime.
const nativeDynamicImport = new Function('specifier', 'return import(specifier)') as <TModule>(
  specifier: string
) => Promise<TModule>
type SessionErrorConstructor = new (code: SessionErrorCode, message: string, cause?: Error) => Error
let sessionErrorConstructor: SessionErrorConstructor | undefined

async function sessionError(code: SessionErrorCode, message: string, cause?: Error): Promise<Error> {
  if (!sessionErrorConstructor) {
    try {
      const mod = await nativeDynamicImport<{
        SessionError: new (code: SessionErrorCode, message: string, cause?: Error) => Error
      }>('@earendil-works/pi-agent-core')
      sessionErrorConstructor = mod.SessionError
    } catch {
      sessionErrorConstructor = class SessionError extends Error {
        readonly code: SessionErrorCode
        constructor(code: SessionErrorCode, message: string) {
          super(message)
          this.name = 'SessionError'
          this.code = code
        }
      }
    }
  }
  return new sessionErrorConstructor(code, message, cause)
}

function nextEntryId(): string {
  return randomUUID().replaceAll('-', '').slice(-12)
}

function stableEntryId(prefix: string, ...values: unknown[]): string {
  return `${prefix}_${createHash('sha256')
    .update(values.map((value) => String(value ?? '')).join('\u0000'))
    .digest('hex')
    .slice(0, 24)}`
}

function partText(part: AgentMessagePart): string {
  return String(part.data.text ?? part.data.content ?? '')
}

function emptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  }
}

function toolCallId(part: AgentMessagePart): string {
  return String(part.data.toolCallId ?? part.data.toolId ?? part.data.id ?? part.id)
}

function toolName(part: AgentMessagePart): string {
  return String(part.data.toolName ?? part.data.name ?? 'tool')
}

function toolInput(part: AgentMessagePart): Record<string, unknown> {
  const value = part.data.arguments ?? part.data.input
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function toolResultContent(part: AgentMessagePart): Array<{ type: 'text'; text: string }> {
  const raw = part.data.metadata && typeof part.data.metadata === 'object'
    ? (part.data.metadata as Record<string, any>).rawMcpToolResponse?.responseRaw
    : undefined
  const value = raw ?? part.data.rawOutput ?? part.data.output ?? part.data.content ?? part.data.result ?? part.data.error
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return [{ type: 'text', text: text || 'Tool completed without output.' }]
}

function isToolError(part: AgentMessagePart): boolean {
  const status = String(part.data.status ?? '').toLowerCase()
  return status === 'error' || status === 'failed' || part.data.isError === true
}

function hasToolResult(part: AgentMessagePart): boolean {
  const status = String(part.data.status ?? '').toLowerCase()
  if (!['success', 'completed', 'complete', 'error', 'failed', 'cancelled'].includes(status) && part.data.isError !== true) {
    return false
  }
  return ['rawOutput', 'output', 'content', 'result', 'error'].some(
    (key) => part.data[key] !== undefined && part.data[key] !== null
  ) || Boolean(
    part.data.metadata &&
    typeof part.data.metadata === 'object' &&
    (part.data.metadata as Record<string, any>).rawMcpToolResponse?.responseRaw !== undefined
  )
}

export function canonicalMessageToPi(entry: AgentMessageWithParts, includeProviderHidden = false): PiAgentMessage[] {
  const { message, parts } = entry
  const timestamp = Date.parse(message.createdAt) || Date.now()
  if (!includeProviderHidden && message.semantics?.providerVisibility === 'hidden') return []
  if (message.role === 'user') {
    const content: any[] = []
    for (const part of parts) {
      if (part.type === 'text') content.push({ type: 'text', text: partText(part) })
      if (part.type === 'image') {
        const file = part.data.file && typeof part.data.file === 'object' ? part.data.file as { path?: unknown } : undefined
        const storedData = String(part.data.data ?? '')
        const dataIsPath = /^(?:\/|[a-z]:[\\/]|file:\/\/)/i.test(storedData)
        const source = part.data.source ?? part.data.sourcePath ?? file?.path ?? part.data.url ?? (dataIsPath ? storedData : undefined)
        const data = dataIsPath ? '' : storedData
        if (!data && typeof source === 'string' && /^(?:\/|[a-z]:[\\/]|https?:\/\/)/i.test(source)) {
          content.push({ type: 'text', text: `Previously loaded image: ${JSON.stringify(source)}. Use ReadImageAsContent with this file_path or URL if visual inspection is needed again.` })
          continue
        }
        const mimeType = String(part.data.mediaType ?? part.data.mimeType ?? 'image/png')
        if (data) content.push({ type: 'image', data, mimeType })
        else if (typeof part.data.url === 'string') {
          const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(part.data.url)
          if (match) content.push({ type: 'image', data: match[2], mimeType: match[1] })
        }
      }
    }
    const normalized = content.filter((item) => item.type !== 'text' || item.text)
    return [{ role: 'user', content: normalized.length === 1 && normalized[0].type === 'text' ? normalized[0].text : normalized, timestamp } as PiAgentMessage]
  }
  if (message.role === 'assistant') {
    const content: any[] = []
    for (const part of parts) {
      if (part.type === 'reasoning') {
        const thinking = partText(part)
        if (thinking) content.push({ type: 'thinking', thinking })
      } else if (part.type === 'text') {
        const text = partText(part)
        if (text) content.push({ type: 'text', text })
      } else if (part.type === 'tool') {
        content.push({ type: 'toolCall', id: toolCallId(part), name: toolName(part), arguments: toolInput(part) })
      }
    }
    const usage = message.usage ?? {}
    const assistant = {
      role: 'assistant',
      content,
      api: 'openai-completions',
      provider: String(message.provider?.providerId ?? 'provider'),
      model: String(message.provider?.modelId ?? 'model'),
      usage: {
        ...emptyUsage(),
        input: Number(usage.inputTokens ?? 0),
        output: Number(usage.outputTokens ?? 0),
        cacheRead: Number(usage.cacheReadTokens ?? 0),
        cacheWrite: Number(usage.cacheWriteTokens ?? 0),
        totalTokens: Number(usage.totalTokens ?? 0)
      },
      // A failed direct tool is a completed exchange, not a failed model stream.
      // Keep its real error results (and any earlier successful stages) replayable.
      stopReason: message.semantics?.origin !== 'direct_request' &&
        (message.status === 'failed' || message.status === 'interrupted') ? 'error' : 'stop',
      errorMessage: message.error?.message,
      timestamp
    } as PiAgentMessage
    const results = parts
      .filter((part) => part.type === 'tool' && hasToolResult(part))
      .map((part) => ({
        role: 'toolResult',
        toolCallId: toolCallId(part),
        toolName: toolName(part),
        content: toolResultContent(part),
        details: part.data,
        isError: isToolError(part),
        timestamp: Date.parse(part.updatedAt) || timestamp
      }) as PiAgentMessage)
    return [assistant, ...results]
  }
  if (message.role === 'tool') {
    return parts.filter((part) => part.type === 'tool' && hasToolResult(part)).map((part) => ({
      role: 'toolResult',
      toolCallId: toolCallId(part),
      toolName: toolName(part),
      content: toolResultContent(part),
      details: part.data,
      isError: isToolError(part),
      timestamp
    }) as PiAgentMessage)
  }
  return []
}

function leafAfterEntry(entry: SessionTreeEntry): string | null {
  return entry.type === 'leaf' ? entry.targetId : entry.id
}

function usageForEntry(entry: SessionTreeEntry) {
  if (entry.type === 'message' && entry.message.role === 'assistant') return entry.message.usage
  if (entry.type === 'compaction' || entry.type === 'branch_summary') return entry.usage
  return undefined
}

function overlayInterruptedResult(entry: SessionTreeEntry, contentIndex: number): SessionTreeEntry | undefined {
  if (entry.type !== 'message' || entry.message.role !== 'assistant' || ['aborted', 'error'].includes(entry.message.stopReason)) return undefined
  const content = entry.message.content[contentIndex]
  if (content?.type !== 'toolCall') return undefined
  return {
    type: 'message', id: `overlay_interrupted:${entry.id}:${contentIndex}`, parentId: entry.id, timestamp: entry.timestamp,
    message: { role: 'toolResult', toolCallId: content.id, toolName: content.name,
      content: [{ type: 'text', text: 'Tool execution was interrupted before completion.' }],
      isError: true, timestamp: entry.message.timestamp, details: { code: 'interrupted', synthetic: true } }
  }
}

interface PiMemoryState {
  metadata: DurablePiSessionMetadata
  entries: SessionTreeEntry[]
  byId: Map<string, SessionTreeEntry>
  leafId: string | null
  claims: Map<string, string>
  hiddenIds: Set<string>
  overlay: boolean
  nextSequence: number
  writes: OrderedTaskQueue
  persistenceFailed: boolean
  pendingWrites: number
  pendingWriteBytes: number
}

interface PiContextInput {
  topicId: string
  requestedSessionId?: string
  metadata?: Record<string, unknown>
  database?: AgentDatabase
  isCurrent?: () => boolean
  onQueued?: (promote: () => () => void) => void
}

interface PendingWarmContext {
  identity: string
  isCurrent?: () => boolean
  expiresAt: number
  invalid: boolean
  settled: boolean
  promise: Promise<void>
  queued?: Promise<void>
  generation: string
  sourceRevision?: string
  storage?: SqlitePiSessionStorage
}

const PI_PREWARM_TTL_MS = 60_000
const PI_PREWARM_LIMIT = 2

interface DatabaseSessions {
  topics: Map<string, Promise<PiMemoryState>>
  owners: Map<string, string>
  initialization: ContextRecoveryQueue
  pendingWarm: Map<string, PendingWarmContext>
}

function contextIsCurrent(isCurrent?: () => boolean): boolean {
  try { return isCurrent?.() ?? true } catch { return false }
}

function pendingWarmRejection(sessions: DatabaseSessions, topicId: string, pending: PendingWarmContext): string | undefined {
  if (sessions.pendingWarm.get(topicId) !== pending) return 'superseded'
  if (pending.invalid) return 'invalidated'
  if (pending.expiresAt <= Date.now()) return 'expired'
  if (sessions.topics.has(topicId)) return 'topic_already_open'
  if (!contextIsCurrent(pending.isCurrent)) return 'selection_or_history_activity'
}

function pendingWarmIsCurrent(sessions: DatabaseSessions, topicId: string, pending: PendingWarmContext): boolean {
  return pendingWarmRejection(sessions, topicId, pending) === undefined
}

function logWarmOutcome(topicId: string, pending: PendingWarmContext, phase: string, reason?: string): void {
  logger.info('[PiPrewarm] outcome', { topicId, generation: pending.generation, phase, ...(reason ? { reason } : {}) })
}

function prunePendingWarm(sessions: DatabaseSessions): void {
  for (const [topicId, pending] of sessions.pendingWarm) {
    const reason = pendingWarmRejection(sessions, topicId, pending)
    if (!reason) continue
    if (!pending.invalid) logWarmOutcome(topicId, pending, 'discarded', reason)
    pending.invalid = true
    pending.storage = undefined
    // Keep an invalid running task's slot until it settles. Repeated invalidation
    // must not grow the initialization queue beyond the preparation limit.
    if (pending.settled) sessions.pendingWarm.delete(topicId)
  }
}

function waitForContext<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    // Both handlers remain attached after cancellation: the shared work is not
    // cancelled, and a late failure cannot become an unhandled rejection.
    void operation.then(value => {
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }, error => {
      signal.removeEventListener('abort', onAbort)
      reject(error)
    })
    if (signal.aborted) onAbort()
  })
}

const databaseSessions = new WeakMap<AgentDatabase, DatabaseSessions>()

function sessionsFor(db: AgentDatabase): DatabaseSessions {
  let sessions = databaseSessions.get(db)
  if (!sessions) {
    sessions = { topics: new Map(), owners: new Map(), initialization: new ContextRecoveryQueue(), pendingWarm: new Map() }
    databaseSessions.set(db, sessions)
  }
  return sessions
}

/** Database recovery happens once per database/topic. PI only sees memory thereafter. */
export class SqlitePiSessionStorage implements SessionStorage<DurablePiSessionMetadata> {
  private invocationId?: string
  private workspacePath?: string
  private state!: PiMemoryState
  private recoveryWrites: Array<{ operation: () => Promise<void>; bytes: number }> | undefined = []

  private constructor(private readonly topicId: string, private readonly db: AgentDatabase) {}

  private static async database(injected?: AgentDatabase): Promise<AgentDatabase> {
    if (injected) return injected
    const { DatabaseManager } = await import('../DatabaseManager')
    return (await DatabaseManager.getInstance()).getDatabase()
  }

  private static async contextIdentity(input: PiContextInput): Promise<string> {
    let workspace = typeof input.metadata?.workspacePath === 'string' ? input.metadata.workspacePath : undefined
    if (workspace) {
      workspace = resolve(workspace)
      try { workspace = await realpath(workspace) } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      }
    }
    return JSON.stringify([input.requestedSessionId ?? input.topicId, workspace ?? null])
  }

  private static async historyRevision(db: AgentDatabase, topicId: string, requestedSessionId: string): Promise<string | undefined> {
    const client = (db as AgentDatabase & { $client?: { topicHistoryRevision?: (topicId: string, requestedSessionId?: string) => Promise<string | undefined> } }).$client
    return client?.topicHistoryRevision?.(topicId, requestedSessionId)
  }

  /** Best-effort detached recovery. Only bounded media/TEMP work may write before adoption. */
  static async prepareContext(input: PiContextInput): Promise<void> {
    if (!contextIsCurrent(input.isCurrent)) return
    try {
      const db = await this.database(input.database)
      const sessions = sessionsFor(db)
      prunePendingWarm(sessions)
      if (sessions.topics.has(input.topicId) || !contextIsCurrent(input.isCurrent)) return
      const metadata = input.metadata === undefined ? undefined : structuredClone(input.metadata)
      const snapshot = { ...input, metadata }
      const identity = await this.contextIdentity(snapshot)
      prunePendingWarm(sessions)
      if (sessions.topics.has(input.topicId) || !contextIsCurrent(input.isCurrent)) return
      const previous = sessions.pendingWarm.get(input.topicId)
      if (previous && previous.identity === identity && !previous.invalid) {
        if (previous.queued) input.onQueued?.(() => {
          const release = sessions.initialization.holdForeground()
          sessions.initialization.promote(previous.queued!)
          return release
        })
        await previous.promise
        return
      }
      if (previous) {
        previous.invalid = true
        prunePendingWarm(sessions)
        if (!previous.settled) return
      }
      if (sessions.pendingWarm.size >= PI_PREWARM_LIMIT) return
      const pending: PendingWarmContext = {
        identity, isCurrent: input.isCurrent, expiresAt: Date.now() + PI_PREWARM_TTL_MS,
        invalid: false, settled: false, promise: Promise.resolve(), generation: randomUUID()
      }
      sessions.pendingWarm.set(input.topicId, pending)
      const queuedAt = Date.now()
      const queued = sessions.initialization.run(async () => {
        logger.info('[PiPrewarm] started', { topicId: input.topicId, generation: pending.generation, queueWaitMs: Date.now() - queuedAt })
        if (!pendingWarmIsCurrent(sessions, input.topicId, pending)) return
        const revision = await this.historyRevision(db, input.topicId, snapshot.requestedSessionId ?? input.topicId)
        if (revision === undefined) {
          logWarmOutcome(input.topicId, pending, 'discarded', 'revision_unavailable')
          return
        }
        if (!pendingWarmIsCurrent(sessions, input.topicId, pending)) return
        const storage = new SqlitePiSessionStorage(input.topicId, db)
        await storage.restore(snapshot.requestedSessionId ?? input.topicId, metadata)
        const after = await this.historyRevision(db, input.topicId, snapshot.requestedSessionId ?? input.topicId)
        if (after !== revision) {
          logWarmOutcome(input.topicId, pending, 'discarded', 'history_changed_during_restore')
          return
        }
        if (!pendingWarmIsCurrent(sessions, input.topicId, pending)) return
        if (await this.contextIdentity(snapshot) !== identity) {
          logWarmOutcome(input.topicId, pending, 'discarded', 'identity_changed')
          return
        }
        if (!pendingWarmIsCurrent(sessions, input.topicId, pending)) return
        pending.sourceRevision = revision
        pending.storage = storage
        logWarmOutcome(input.topicId, pending, 'ready')
      }, 'background')
      pending.queued = queued
      input.onQueued?.(() => {
        const release = sessions.initialization.holdForeground()
        sessions.initialization.promote(queued)
        return release
      })
      pending.promise = queued.catch(() => {
        logWarmOutcome(input.topicId, pending, 'discarded', 'restore_error')
        // Speculative failure is a cache miss, never an unhandled rejection or
        // a permanent topic failure. The next prepare/open may retry normally.
        pending.invalid = true
      }).finally(() => {
        pending.settled = true
        if (!pending.storage) pending.invalid = true
        prunePendingWarm(sessions)
      })
      await pending.promise
    } catch {
      // Unsupported/unavailable revision access and identity errors disable only
      // this speculative attempt; ordinary open/cache semantics stay unchanged.
    }
  }

  /** Returns true only when this call publishes a prepared state; a miss returns false. */
  static async adoptPreparedContext(input: PiContextInput & { signal?: AbortSignal }): Promise<boolean> {
    input.signal?.throwIfAborted()
    if (!contextIsCurrent(input.isCurrent)) return false
    const db = await waitForContext(this.database(input.database), input.signal)
    const sessions = sessionsFor(db)
    prunePendingWarm(sessions)
    if (sessions.topics.has(input.topicId) || !contextIsCurrent(input.isCurrent)) return false
    const snapshot = { ...input, metadata: input.metadata === undefined ? undefined : structuredClone(input.metadata) }
    const identity = await waitForContext(this.contextIdentity(snapshot), input.signal)
    prunePendingWarm(sessions)
    const pending = sessions.pendingWarm.get(input.topicId)
    if (!pending) {
      logger.info('[PiPrewarm] miss', { topicId: input.topicId, reason: 'not_ready_or_discarded' })
      return false
    }
    if (pending.identity !== identity) {
      logWarmOutcome(input.topicId, pending, 'miss', 'identity_mismatch')
      return false
    }
    if (!pendingWarmIsCurrent(sessions, input.topicId, pending)) return false
    // Keep the foreground handoff reserved while promise continuations validate
    // and enqueue adoption; otherwise drain could start another background job.
    const releaseForeground = sessions.initialization.holdForeground()
    try {
      // Foreground sends reuse and promote their queued preparation instead of
      // waiting behind unrelated speculative recoveries or creating another one.
      if (pending.queued) sessions.initialization.promote(pending.queued)
      // Await preparation BEFORE enqueueing adoption to avoid a queue deadlock.
      await waitForContext(pending.promise, input.signal)
      input.signal?.throwIfAborted()
      if (!pendingWarmIsCurrent(sessions, input.topicId, pending) || !contextIsCurrent(input.isCurrent)) {
        prunePendingWarm(sessions)
        return false
      }
      const adoption = sessions.initialization.run(async () => {
        input.signal?.throwIfAborted()
        if (!pendingWarmIsCurrent(sessions, input.topicId, pending) || !contextIsCurrent(input.isCurrent)) {
          prunePendingWarm(sessions)
          return false
        }
        const storage = pending.storage
        const owner = storage && sessions.owners.get(storage.state.metadata.id)
        if (!storage || (owner && owner !== input.topicId)) {
          pending.invalid = true
          prunePendingWarm(sessions)
          return false
        }
        const currentIdentity = await this.contextIdentity(snapshot)
        // Another topic may claim the requested PI identity without changing this
        // topic's history revision. Recheck the durable unique owner as well.
        const [durableOwner] = await db.select({ topicId: piSessionsTable.topic_id }).from(piSessionsTable)
          .where(eq(piSessionsTable.pi_session_id, storage.state.metadata.id)).limit(1)
        let revision: string | undefined
        try { revision = await this.historyRevision(db, input.topicId, snapshot.requestedSessionId ?? input.topicId) } catch { /* Treat an unavailable source as stale. */ }
        input.signal?.throwIfAborted()
        const currentOwner = sessions.owners.get(storage.state.metadata.id)
        const reason = currentIdentity !== identity ? 'identity_changed'
          : (currentOwner && currentOwner !== input.topicId) || (durableOwner && durableOwner.topicId !== input.topicId) ? 'owner_conflict'
          : revision === undefined ? 'revision_unavailable'
          : revision !== pending.sourceRevision ? 'history_changed_before_adopt'
          : pendingWarmRejection(sessions, input.topicId, pending) ?? (!contextIsCurrent(input.isCurrent) ? 'request_no_longer_current' : undefined)
        if (reason) {
          logWarmOutcome(input.topicId, pending, 'discarded', reason)
          pending.invalid = true
          prunePendingWarm(sessions)
          return false
        }
        // No await between the final guards and publication/scheduling. Recovery
        // recordings enter the same per-topic write queue as an ordinary open.
        sessions.pendingWarm.delete(input.topicId)
        pending.storage = undefined
        sessions.owners.set(storage.state.metadata.id, input.topicId)
        sessions.topics.set(input.topicId, Promise.resolve(storage.state))
        const writes = storage.recoveryWrites!
        storage.recoveryWrites = undefined
        for (const write of writes) storage.scheduleWrite(write.operation, write.bytes)
        logWarmOutcome(input.topicId, pending, 'adopted')
        return true
      })
      return await waitForContext(adoption, input.signal)
    } finally { releaseForeground() }
  }

  static async openOrCreate(input: {
    topicId: string
    requestedSessionId?: string
    invocationId?: string
    metadata?: Record<string, unknown>
    database?: AgentDatabase
  }): Promise<SqlitePiSessionStorage> {
    const startedAt = Date.now()
    const db = await this.database(input.database)
    const sessions = sessionsFor(db)
    const storage = new SqlitePiSessionStorage(input.topicId, db)
    storage.setInvocationId(input.invocationId)
    let opening = sessions.topics.get(input.topicId)
    const cache = opening ? 'reused' : 'cold'
    logger.info('[PiSessionStorage] open start', { topicId: input.topicId, cache })
    if (!opening) {
      const queuedAt = Date.now()
      opening = sessions.initialization.run(async () => {
        const initializationStartedAt = Date.now()
        const queueWaitMs = initializationStartedAt - queuedAt
        let status = 'error'
        logger.info('[PiSessionStorage] initialization start', { topicId: input.topicId, queueWaitMs })
        try {
          await storage.restore(input.requestedSessionId ?? input.topicId, input.metadata)
          sessions.owners.set(storage.state.metadata.id, input.topicId)
          const writes = storage.recoveryWrites!
          storage.recoveryWrites = undefined
          for (const write of writes) storage.scheduleWrite(write.operation, write.bytes)
          status = 'success'
          return storage.state
        } finally {
          logger.info('[PiSessionStorage] initialization timing', {
            topicId: input.topicId, status, queueWaitMs, elapsedMs: Date.now() - initializationStartedAt
          })
        }
      })
      sessions.topics.set(input.topicId, opening)
      void opening.catch(() => {
        if (sessions.topics.get(input.topicId) === opening) sessions.topics.delete(input.topicId)
      })
    }
    prunePendingWarm(sessions)
    let status = 'error'
    try {
      storage.state = await opening
      storage.recoveryWrites = undefined
      status = 'success'
      // Once a topic exists, its identity wins over any requested replacement ID.
      return storage
    } finally {
      logger.info('[PiSessionStorage] open timing', { topicId: input.topicId, cache, status, elapsedMs: Date.now() - startedAt })
    }
  }

  static async appendCanonicalExchange(input: {
    topicId: string
    userMessageId: string
    assistantMessageId: string
    database?: AgentDatabase
  }): Promise<void> {
    const db = await this.database(input.database)
    const repository = new AgentTranscriptRepository(db)
    const transcript: AgentMessageWithParts[] = []
    for (const id of [input.userMessageId, input.assistantMessageId]) {
      const message = await repository.getMessage(input.topicId, id)
      if (!message) throw new Error(`Direct request message ${id} was not persisted`)
      transcript.push({ message, parts: await repository.listMessageParts(input.topicId, id) })
    }
    // Exclude this exchange from first-open hydration, then explicitly append it
    // to the active PI branch. Never rescan or expand a frozen history prefix.
    const storage = await this.openOrCreate({
      topicId: input.topicId, invocationId: input.userMessageId, database: db
    })
    // Commit the complete exchange without yielding so another append cannot
    // interleave its user message between the tool call and its result.
    for (const item of transcript) {
      for (const [index, message] of canonicalMessageToPi(item).entries()) {
        const id = stableEntryId('canonical', input.topicId, item.message.id, index)
        if (storage.state.byId.has(id)) continue
        storage.commitEntry({ type: 'message', id, parentId: storage.state.leafId,
          timestamp: item.message.createdAt, message },
        message.role === 'user' ? item.message.id : undefined)
      }
    }
  }

  static async hasDurableConversation(input: {
    topicId: string
    excludeMessageIds?: string[]
    workspacePath?: string
    database?: AgentDatabase
  }): Promise<boolean> {
    const db = await this.database(input.database)
    const opening = sessionsFor(db).topics.get(input.topicId)
    if (opening) {
      const state = await opening
      const excluded = new Set(input.excludeMessageIds ?? [])
      const excludedEntries = new Set([...state.claims].filter(([id]) => excluded.has(id)).map(([, id]) => id))
      for (const id of excluded) excludedEntries.add(stableEntryId('canonical', input.topicId, id, 0))
      return state.entries.some(entry => entry.type === 'message' && !state.hiddenIds.has(entry.id) &&
        !(entry as any).__providerHidden && !excludedEntries.has(entry.id))
    }
    const [entry] = await db.select({ id: piSessionEntriesTable.entry_id }).from(piSessionEntriesTable)
      .where(and(eq(piSessionEntriesTable.topic_id, input.topicId), eq(piSessionEntriesTable.entry_type, 'message'))).limit(1)
    if (entry) return true
    // This is a startup existence probe, not history restoration. Never transfer
    // message bodies or project/offload images here; openOrCreate owns that work.
    const tables = await resolveMessageProjectionTables(db, input.topicId)
    const excluded = input.excludeMessageIds ?? []
    const exclusions = excluded.length
      ? sql`AND id NOT IN (${sql.join(excluded.map(id => sql`${id}`), sql`, `)})`
      : sql``
    // Mirror hasToolResult without transferring tool outputs across the worker.
    const toolResult = (data: ReturnType<typeof sql>) => sql`
      (lower(coalesce(json_extract(${data},'$.status'),'')) IN
        ('success','completed','complete','error','failed','cancelled') OR json_extract(${data},'$.isError')=1)
      AND (json_type(${data},'$.rawOutput') NOT IN ('null') OR json_type(${data},'$.output') NOT IN ('null')
        OR json_type(${data},'$.content') NOT IN ('null') OR json_type(${data},'$.result') NOT IN ('null')
        OR json_type(${data},'$.error') NOT IN ('null')
        OR json_type(${data},'$.metadata.rawMcpToolResponse.responseRaw') IS NOT NULL)`
    const canonicalTable = sql.identifier(tables.agent_messages)
    const [canonical] = await db.all(sql`SELECT id FROM ${canonicalTable}
      WHERE session_id=${input.topicId} ${exclusions}
        AND coalesce(json_extract(semantics_json,'$.providerVisibility'),'')<>'hidden'
        AND (role IN ('user','assistant') OR (role='tool' AND EXISTS (
          SELECT 1 FROM ${sql.identifier(tables.agent_message_parts)} AS part
          WHERE part.session_id=${input.topicId} AND part.message_id=${canonicalTable}.id
            AND part.type='tool' AND ${toolResult(sql`part.data_json`)}))) LIMIT 1`)
    const overlay = await isPiOverlay(db)
    if (!overlay) return Boolean(canonical)
    const legacy = sql.identifier(tables.session_messages)
    const payload = sql`CASE WHEN json_valid(${legacy}.content) THEN ${legacy}.content ELSE '{}' END`
    const legacyExclusions = excluded.length
      ? sql`AND coalesce(CAST(json_extract(${payload},'$.message.id') AS TEXT),'') NOT IN
          (${sql.join(excluded.map(id => sql`${id}`), sql`, `)})`
      : sql``
    const eligibleLegacy = sql`session_id=${input.topicId} ${legacyExclusions}
      AND NOT EXISTS (SELECT 1 FROM ${canonicalTable} AS canonical
        WHERE canonical.session_id=${input.topicId}
          AND canonical.id=CAST(json_extract(${payload},'$.message.id') AS TEXT))`
    // Validate metadata in SQLite, even if a valid canonical row already exists.
    // Do not silently treat corrupt/non-message legacy payloads as conversation.
    const [invalid] = await db.all(sql`SELECT id FROM ${legacy} WHERE ${eligibleLegacy}
      AND (NOT json_valid(content) OR json_type(${payload},'$.message') IS NOT 'object'
        OR trim(coalesce(CAST(json_extract(${payload},'$.message.id') AS TEXT),''))=''
        OR coalesce(json_extract(${payload},'$.message.role'),'') NOT IN ('user','assistant','agent','system','tool')) LIMIT 1`)
    if (invalid) throw new Error('PI overlay legacy history has an invalid or unsupported message payload')
    if (canonical) return true
    const blockData = sql`CASE WHEN block.type='object' THEN block.value ELSE '{}' END`
    const [previous] = await db.all(sql`SELECT id FROM ${legacy} WHERE ${eligibleLegacy}
      AND coalesce(json_extract(${payload},'$.message.visibility'),'')<>'hidden'
      AND (json_extract(${payload},'$.message.role') IN ('user','assistant','agent')
        OR (json_extract(${payload},'$.message.role')='tool' AND EXISTS (
          SELECT 1 FROM json_each(CASE WHEN json_type(${payload},'$.blocks')='array'
            THEN json_extract(${payload},'$.blocks') ELSE '[]' END) AS block
          WHERE json_extract(${blockData},'$.type')='tool' AND ${toolResult(blockData)}))) LIMIT 1`)
    return Boolean(previous)
  }

  setInvocationId(invocationId: string | undefined): void {
    this.invocationId = invocationId?.trim() || undefined
  }

  private stopPersistence(reason: unknown): void {
    const state = this.state
    if (state.persistenceFailed) return
    state.persistenceFailed = true
    if (this.recoveryWrites) {
      this.recoveryWrites.length = 0
      state.pendingWrites = 0
      state.pendingWriteBytes = 0
    }
    console.error('[PiSessionStorage] background persistence stopped', { topicId: this.topicId, error: reason })
  }

  private enqueue(payload: unknown, operation: () => Promise<void>): void {
    const state = this.state
    // Admission happens before extending the Promise chain, including recovery.
    if (state.persistenceFailed) return
    let bytes: number
    try {
      bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
    } catch (error) {
      this.stopPersistence(error)
      return
    }
    if (state.pendingWrites >= PI_PERSISTENCE_LIMITS.tasks ||
      bytes > PI_PERSISTENCE_LIMITS.bytes - state.pendingWriteBytes) {
      this.stopPersistence(new Error('PI background persistence queue limit exceeded'))
      return
    }
    state.pendingWrites++
    state.pendingWriteBytes += bytes
    if (this.recoveryWrites) {
      this.recoveryWrites.push({ operation, bytes })
      return
    }
    this.scheduleWrite(operation, bytes)
  }

  private scheduleWrite(operation: () => Promise<void>, bytes: number): void {
    const state = this.state
    void state.writes.run(async () => {
      try {
        if (state.persistenceFailed) return
        await operation()
      } catch (error) {
        // Never retry a partially persisted tree or let SQL failure affect PI.
        this.stopPersistence(error)
      } finally {
        state.pendingWrites--
        state.pendingWriteBytes -= bytes
      }
    })
  }

  private async restore(requestedSessionId: string, metadata?: Record<string, unknown>): Promise<void> {
    let stage = 'metadata'
    let startedAt = Date.now()
    const finishStage = (status: string, counts?: Record<string, number | boolean>) => {
      logger.info('[PiSessionStorage] restore timing', {
        topicId: this.topicId, stage, status, elapsedMs: Date.now() - startedAt, ...counts
      })
    }
    const nextStage = (next: string, counts?: Record<string, number | boolean>) => {
      finishStage('success', counts)
      stage = next
      startedAt = Date.now()
      logger.info('[PiSessionStorage] restore start', { topicId: this.topicId, stage })
    }
    logger.info('[PiSessionStorage] restore start', { topicId: this.topicId, stage })
    try {
      await this.restoreState(requestedSessionId, metadata, nextStage)
      finishStage('success', { entryCount: this.state.entries.length })
    } catch (error) {
      finishStage('error')
      throw error
    }
  }

  private async restoreState(requestedSessionId: string, metadata: Record<string, unknown> | undefined,
    nextStage: (stage: string, counts?: Record<string, number | boolean>) => void): Promise<void> {
    const db = this.db
    const [row] = await db.select().from(piSessionsTable).where(eq(piSessionsTable.topic_id, this.topicId)).limit(1)
    const sessionId = row?.pi_session_id ?? requestedSessionId
    if (!row) {
      const owner = sessionsFor(db).owners.get(sessionId)
      const [collision] = await db.select({ topicId: piSessionsTable.topic_id }).from(piSessionsTable)
        .where(eq(piSessionsTable.pi_session_id, sessionId)).limit(1)
      if ((owner && owner !== this.topicId) || (collision && collision.topicId !== this.topicId)) {
        throw await sessionError('invalid_session', `PI session id ${sessionId} already belongs to topic ${owner ?? collision!.topicId}`)
      }
    }
    const persistedMetadata = structuredClone(row?.metadata_json ?? metadata ?? {})
    const previousWorkspaces = new Set<string>(Array.isArray(persistedMetadata.__historyImageWorkspaces)
      ? persistedMetadata.__historyImageWorkspaces.filter((value): value is string => typeof value === 'string') : [])
    if (typeof persistedMetadata.workspacePath === 'string') previousWorkspaces.add(persistedMetadata.workspacePath)
    const workspacePath = metadata?.workspacePath ?? persistedMetadata.workspacePath
    this.workspacePath = typeof workspacePath === 'string' ? workspacePath : undefined
    if (this.workspacePath) {
      try { this.workspacePath = await realpath(this.workspacePath) } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      }
    }
    const workspaceChanged = Boolean(this.workspacePath && persistedMetadata.workspacePath !== this.workspacePath)
    if (this.workspacePath) persistedMetadata.workspacePath = this.workspacePath
    if (workspaceChanged) persistedMetadata.__historyImageWorkspaces = [...previousWorkspaces]
    nextStage('stored_entries', { existingSession: Boolean(row), workspaceChanged })
    let stored = await this.getStoredEntries()
    nextStage('relocation', { entryCount: stored.length })
    let relocatedWorkspaces = 0
    if (this.workspacePath) {
      for (const previous of previousWorkspaces) {
        stored = await relocateHistoryImageReferences(stored, previous, this.workspacePath)
        relocatedWorkspaces++
      }
    }
    nextStage('claims_hidden', { entryCount: stored.length, workspaceCount: relocatedWorkspaces })
    const claims = await db.select().from(piInvocationEntriesTable).where(eq(piInvocationEntriesTable.topic_id, this.topicId))
    const overlay = await isPiOverlay(db)
    this.state = {
      metadata: { id: sessionId, topicId: this.topicId, createdAt: row?.created_at ?? new Date().toISOString(),
        metadata: Object.fromEntries(Object.entries(persistedMetadata).filter(([key]) => !['__canonicalHydration', '__overlayContext', '__historyImageWorkspaces'].includes(key))) },
      entries: [], byId: new Map(), leafId: row?.active_leaf_id ?? null,
      claims: new Map(claims.filter(claim => claim.entry_kind === 'user_message').map(claim => [claim.invocation_id, claim.entry_id])),
      hiddenIds: await this.getProviderHiddenCanonicalEntryIds(db), overlay,
      nextSequence: 0, writes: new OrderedTaskQueue(), persistenceFailed: false,
      pendingWrites: 0, pendingWriteBytes: 0
    }
    if (!row) {
      const values = { topic_id: this.topicId, pi_session_id: sessionId, created_at: this.state.metadata.createdAt,
        active_leaf_id: null, metadata_json: structuredClone(persistedMetadata), updated_at: this.state.metadata.createdAt }
      this.enqueue(values, async () => { await db.insert(piSessionsTable).values(values) })
    } else if (workspaceChanged) {
      this.saveRecoveryMetadata(persistedMetadata)
    }
    nextStage('overlay_prefix', { claimCount: this.state.claims.size, hiddenCount: this.state.hiddenIds.size, overlay })
    let prefixCount = 0
    if (overlay) {
      let boundary = persistedMetadata.__overlayContext as OverlayContextBoundary | undefined
      if (boundary || !stored.length) {
        boundary ??= await captureOverlayBoundary(db, this.topicId, this.invocationId)
        const prefix = await readOverlayPrefix(db, this.topicId, boundary,
          (messageId, index) => stableEntryId('canonical', this.topicId, messageId, index), this.workspacePath)
        const treeDigest = createHash('sha256').update(JSON.stringify(prefix.map(entry => [entry.id, entry.parentId]))).digest('hex')
        if (boundary.treeDigest && boundary.treeDigest !== treeDigest) {
          throw await sessionError('invalid_session', 'PI overlay source context changed or is unavailable; cannot restore its parent tree without migration')
        }
        for (const entry of prefix) this.restoreEntry(entry)
        prefixCount = prefix.length
        if (!persistedMetadata.__overlayContext) {
          persistedMetadata.__overlayContext = { ...boundary, treeDigest }
          this.state.leafId = prefix[prefix.length - 1]?.id ?? null
          this.saveRecoveryMetadata(persistedMetadata)
        }
      }
    }
    nextStage('stored_tree', { entryCount: prefixCount, overlay })
    for (const entry of stored) this.restoreEntry(entry)
    for (const [invocationId, entryId] of this.state.claims) {
      if (!this.state.byId.has(entryId)) this.state.claims.delete(invocationId)
    }
    const [sequence] = await db.select({ next: sql<number>`coalesce(max(${piSessionEntriesTable.sequence}), -1) + 1` })
      .from(piSessionEntriesTable).where(eq(piSessionEntriesTable.topic_id, this.topicId))
    this.state.nextSequence = Number(sequence?.next ?? 0)
    nextStage('canonical_hydration', { entryCount: this.state.entries.length, claimCount: this.state.claims.size })
    let canonicalMessageCount = 0
    let hydratedEntryCount = 0
    if (!overlay) {
      const marker = persistedMetadata.__canonicalHydration as { complete?: boolean; excludeMessageId?: string } | undefined
      if (!marker?.complete && (!stored.length || marker)) {
        const excluded = marker ? marker.excludeMessageId : this.invocationId
        if (this.workspacePath) {
          const boundary = await captureOverlayBoundary(db, this.topicId, excluded)
          // Canonical hydration has no legacy fallback, but must use the same
          // pre-transfer image projection as an overlay prefix.
          boundary.legacyId = -1
          const prefix = await readOverlayPrefix(db, this.topicId, boundary,
            (messageId, index) => stableEntryId('canonical', this.topicId, messageId, index), this.workspacePath)
          if (prefix.length) {
            persistedMetadata.__canonicalHydration = { complete: false, excludeMessageId: excluded }
            this.saveRecoveryMetadata(persistedMetadata)
            for (const entry of prefix) if (!this.state.byId.has(entry.id)) {
              this.commitEntry(entry)
              hydratedEntryCount++
            }
            this.state.leafId = prefix[prefix.length - 1].id
            persistedMetadata.__canonicalHydration = { complete: true, excludeMessageId: excluded }
            this.saveRecoveryMetadata(persistedMetadata)
          }
        } else {
          const transcript = (await new AgentTranscriptRepository(db).listTranscript(this.topicId)).filter(item =>
            !excluded || (item.message.id !== excluded && item.message.parentMessageId !== excluded))
          canonicalMessageCount = transcript.length
          if (transcript.length) {
            persistedMetadata.__canonicalHydration = { complete: false, excludeMessageId: excluded }
            this.saveRecoveryMetadata(persistedMetadata)
            let parentId: string | null = null
            const messageLeaves = new Map<string, string | null>()
            for (const item of transcript) {
              if (item.message.parentMessageId) {
                if (!messageLeaves.has(item.message.parentMessageId)) {
                  throw await sessionError('invalid_session', `Canonical parent ${item.message.parentMessageId} is unavailable`)
                }
                parentId = messageLeaves.get(item.message.parentMessageId) ?? null
              }
              const messages = canonicalMessageToPi(item)
              for (const [index, message] of messages.entries()) {
                const entry: SessionTreeEntry = { type: 'message', id: stableEntryId('canonical', this.topicId, item.message.id, index),
                  parentId, timestamp: item.message.createdAt, message }
                if (!this.state.byId.has(entry.id)) {
                  this.commitEntry(entry)
                  hydratedEntryCount++
                }
                parentId = entry.id
              }
              messageLeaves.set(item.message.id, parentId)
            }
            this.state.leafId = parentId
            persistedMetadata.__canonicalHydration = { complete: true, excludeMessageId: excluded }
            this.saveRecoveryMetadata(persistedMetadata)
          }
        }
      }
    }
    nextStage('tree_validation', { canonicalMessageCount, hydratedEntryCount })
    const sizes: EntryMetadata[] = []
    let bytes = 0
    for (const entry of this.state.entries) {
      const size = { id: entry.id, bytes: Buffer.byteLength(JSON.stringify(entry)) }
      bytes = this.checkHistoryMetadata(sizes, size, bytes)
      sizes.push(size)
    }
    // Validate the active tree during recovery, not on every database read.
    if (this.state.leafId !== null) await this.getPathToRootOrCompaction(this.state.leafId)
    nextStage('interrupted_tools', { entryCount: sizes.length, bytes })
    if (!overlay) await this.closeInterruptedToolCalls()
  }

  private saveRecoveryMetadata(metadata: Record<string, unknown>): void {
    const snapshot = structuredClone(metadata)
    const leafId = this.state.leafId
    this.enqueue({ topicId: this.topicId, metadata: snapshot, leafId }, async () => {
      await this.db.update(piSessionsTable).set({ metadata_json: snapshot, active_leaf_id: leafId })
        .where(eq(piSessionsTable.topic_id, this.topicId))
    })
  }

  private restoreEntry(entry: SessionTreeEntry): void {
    const invocationId = (entry as SessionTreeEntry & { __piInvocationId?: string }).__piInvocationId
    if (invocationId && entry.type === 'message' && entry.message.role === 'user') {
      this.state.claims.set(invocationId, entry.id)
      delete (entry as SessionTreeEntry & { __piInvocationId?: string }).__piInvocationId
    }
    if (this.state.byId.has(entry.id)) return
    this.state.entries.push(entry)
    this.state.byId.set(entry.id, entry)
  }

  private commitEntry(entry: SessionTreeEntry, invocationId?: string): void {
    const state = this.state
    this.restoreEntry(entry)
    state.leafId = leafAfterEntry(entry)
    if (invocationId) state.claims.set(invocationId, entry.id)
    const sequence = state.nextSequence++
    const leafId = state.leafId
    this.enqueue({ topicId: this.topicId, entry, invocationId, sequence, leafId }, async () => {
      await this.db.insert(piSessionEntriesTable).values({ topic_id: this.topicId, sequence,
        entry_id: entry.id, parent_entry_id: entry.parentId, entry_type: entry.type,
        entry_json: { ...entry, ...(invocationId ? { __piInvocationId: invocationId } : {}) }, created_at: entry.timestamp })
      await this.db.update(piSessionsTable).set({ active_leaf_id: leafId, updated_at: new Date().toISOString() })
        .where(eq(piSessionsTable.topic_id, this.topicId))
      if (invocationId) await this.db.insert(piInvocationEntriesTable).values({ topic_id: this.topicId,
        invocation_id: invocationId, entry_kind: 'user_message', entry_id: entry.id, created_at: entry.timestamp })
    })
  }

  private async closeInterruptedToolCalls(): Promise<void> {
    const path = await this.getPathToRootOrCompaction(this.state.leafId)
    const resolved = new Set(path.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' ? [entry.message.toolCallId] : []))
    for (const entry of path) {
      if (entry.type !== 'message' || entry.message.role !== 'assistant' || ['aborted', 'error'].includes(entry.message.stopReason)) continue
      for (const [index, content] of entry.message.content.entries()) {
        if (content.type !== 'toolCall' || resolved.has(content.id)) continue
        resolved.add(content.id)
        const result = overlayInterruptedResult(entry, index)!
        const id = stableEntryId('interrupted_tool', this.topicId, entry.id, index, this.state.leafId)
        if (this.state.byId.has(id)) await this.setLeafId(id)
        else this.commitEntry({ ...result, id, parentId: this.state.leafId })
      }
    }
  }

  async getMetadata(): Promise<DurablePiSessionMetadata> {
    return structuredClone(this.state.metadata)
  }

  async getLeafId(): Promise<string | null> {
    return this.state.leafId
  }

  async setLeafId(leafId: string | null): Promise<void> {
    if (leafId !== null && !this.lookupEntry(leafId)) throw await sessionError('not_found', `Entry ${leafId} not found`)
    // Allocate synchronously so a concurrent move cannot capture a stale leaf.
    this.commitEntry({ type: 'leaf', id: this.allocateEntryId(), parentId: this.state.leafId,
      timestamp: new Date().toISOString(), targetId: leafId })
  }

  private allocateEntryId(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const id = nextEntryId()
      if (!this.lookupEntry(id)) return id
    }
    return randomUUID()
  }

  async createEntryId(): Promise<string> {
    return this.allocateEntryId()
  }

  async appendEntry(entry: SessionTreeEntry): Promise<void> {
    const snapshot = structuredClone(entry)
    if (this.state.byId.has(snapshot.id)) {
      if (JSON.stringify(this.state.byId.get(snapshot.id)) !== JSON.stringify(snapshot)) {
        throw await sessionError('invalid_entry', `Entry ${snapshot.id} already exists with different content`)
      }
      return
    }
    const invocationId = snapshot.type === 'message' && snapshot.message.role === 'user' ? this.invocationId : undefined
    if (invocationId && this.state.claims.has(invocationId)) return
    if (snapshot.parentId !== null && !this.lookupEntry(snapshot.parentId)) {
      throw await sessionError('invalid_entry', `Parent entry ${snapshot.parentId} not found`)
    }
    if (snapshot.type === 'leaf' && snapshot.targetId !== null && !this.lookupEntry(snapshot.targetId)) {
      throw await sessionError('invalid_entry', `Entry ${snapshot.targetId} not found`)
    }
    if (snapshot.id === snapshot.parentId) throw await sessionError('invalid_entry', `Cycle at entry ${snapshot.id}`)
    // Explicit parents are intentional branches; never rewrite them to the active leaf.
    this.commitEntry(snapshot, invocationId)
  }

  private lookupEntry(id: string): SessionTreeEntry | undefined {
    if (Buffer.byteLength(id) > 1024) throw historyLimitError()
    const entry = this.state.byId.get(id)
    if (entry) return entry
    const closure = this.state.overlay && /^overlay_interrupted:(.+):(\d+)$/.exec(id)
    if (!closure) return undefined
    const assistant = this.state.byId.get(closure[1])
    return assistant ? overlayInterruptedResult(assistant, Number(closure[2])) : undefined
  }

  async getEntry(id: string): Promise<SessionTreeEntry | undefined> {
    const entry = this.lookupEntry(id)
    return entry ? structuredClone(entry) : undefined
  }

  private visible(entries: SessionTreeEntry[], closeInterrupted = false): SessionTreeEntry[] {
    const visible = entries.filter(entry => !this.state.hiddenIds.has(entry.id) && !(entry as any).__providerHidden)
    const discarded = new Set<string>()
    const replayable = new Set<string>()
    for (const entry of visible) {
      if (entry.type !== 'message' || entry.message.role !== 'assistant') continue
      const calls = ['aborted', 'error'].includes(entry.message.stopReason) ? discarded : replayable
      for (const content of entry.message.content) if (content.type === 'toolCall') calls.add(content.id)
    }
    const filtered = visible.filter(entry => entry.type !== 'message' || entry.message.role !== 'toolResult' ||
      !discarded.has(entry.message.toolCallId) || replayable.has(entry.message.toolCallId))
    if (!this.state.overlay || !closeInterrupted) return filtered
    const resolved = new Set(filtered.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' ? [entry.message.toolCallId] : []))
    const result: SessionTreeEntry[] = []
    for (const entry of filtered) {
      result.push(entry)
      if (entry.type !== 'message' || entry.message.role !== 'assistant' || ['aborted', 'error'].includes(entry.message.stopReason)) continue
      for (const [index, content] of entry.message.content.entries()) {
        if (content.type !== 'toolCall' || resolved.has(content.id)) continue
        resolved.add(content.id)
        result.push(overlayInterruptedResult(entry, index)!)
      }
    }
    return result
  }

  async findEntries<TType extends SessionTreeEntry['type']>(type: TType): Promise<Array<Extract<SessionTreeEntry, { type: TType }>>> {
    return (await this.getEntries()).filter(entry => entry.type === type) as Array<Extract<SessionTreeEntry, { type: TType }>>
  }

  async getLabel(id: string): Promise<string | undefined> {
    const labels = this.state.entries.filter(entry => entry.type === 'label' && entry.targetId === id)
    const last = labels[labels.length - 1] as Extract<SessionTreeEntry, { type: 'label' }> | undefined
    return last?.label?.trim() || undefined
  }

  async getSessionName(): Promise<string | undefined> {
    const entries = await this.findEntries('session_info')
    return entries[entries.length - 1]?.name?.trim() || undefined
  }

  async getSessionStats(): Promise<SessionStats> {
    const stats = { messageCount: 0, cachedTokens: 0, uncachedTokens: 0, totalTokens: 0, costTotal: 0 }
    for (const entry of await this.getEntries()) {
      if (entry.type === 'message') stats.messageCount++
      const usage = usageForEntry(entry)
      if (!usage) continue
      stats.cachedTokens += Number(usage.cacheRead ?? 0)
      stats.uncachedTokens += Number(usage.input ?? 0) + Number(usage.cacheWrite ?? 0)
      stats.totalTokens += Number(usage.input ?? 0) + Number(usage.output ?? 0) + Number(usage.cacheRead ?? 0) + Number(usage.cacheWrite ?? 0)
      stats.costTotal += Number(usage.cost?.total ?? 0)
    }
    return stats
  }

  async getPathToRootOrCompaction(leafId: string | null): Promise<SessionTreeEntry[]> {
    const path: SessionTreeEntry[] = []
    const visited = new Set<string>()
    let next = leafId
    let stopAt: string | null = null
    while (next !== null) {
      if (visited.has(next)) throw await sessionError('invalid_session', `Cycle at entry ${next}`)
      if (visited.size >= PI_HISTORY_LIMITS.entries) throw historyLimitError()
      visited.add(next)
      const entry = this.lookupEntry(next)
      if (!entry) throw await sessionError(path.length ? 'invalid_session' : 'not_found', `Entry ${next} not found`)
      // These entries are already in memory. Database transfer limits must not
      // reject a live image before the model/context projector can consume it.
      path.push(entry)
      if (entry.id === stopAt || (entry.type === 'compaction' && Array.isArray(entry.retainedTail))) break
      if (entry.type === 'compaction') stopAt = entry.firstKeptEntryId ?? null
      next = entry.parentId
    }
    return structuredClone(this.visible(path.reverse(), true))
  }

  async getEntries(options?: SessionEntryCursorOptions): Promise<SessionTreeEntry[]> {
    const after = options?.afterEntrySeq ?? 0
    const limit = options?.limit ?? this.state.entries.length
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 0) throw historyLimitError()
    return structuredClone(this.visible(this.state.entries.slice(after, after + limit)))
  }

  private async getProviderHiddenCanonicalEntryIds(db: DatabaseExecutor): Promise<Set<string>> {
    const tables = await resolveMessageProjectionTables(db, this.topicId)
    const hidden = await db.all<{ id: string; role: string; tools: number }>(sql`
      SELECT substr(m.id, 1, 1025) AS id, m.role, count(p.id) AS tools
      FROM ${sql.identifier(tables.agent_messages)} m LEFT JOIN ${sql.identifier(tables.agent_message_parts)} p
        ON p.session_id = m.session_id AND p.message_id = m.id AND p.type = 'tool'
      WHERE m.session_id = ${this.topicId}
        AND json_extract(m.semantics_json, '$.providerVisibility') = 'hidden'
      GROUP BY m.id, m.role LIMIT ${PI_HISTORY_LIMITS.entries + 1}
    `)
    if (hidden.length > PI_HISTORY_LIMITS.entries) throw historyLimitError()
    const ids = new Set<string>()
    for (const item of hidden) {
      if (Buffer.byteLength(item.id) > 1024) throw historyLimitError()
      // Tool parts give an upper bound on projected results. Extra IDs cannot
      // match another message, and this never loads hidden images/tool bodies.
      const count = item.role === 'user' ? 1 : item.role === 'assistant' ? 1 + Number(item.tools) : item.role === 'tool' ? Number(item.tools) : 0
      if (ids.size + count > PI_HISTORY_LIMITS.entries) throw historyLimitError()
      for (let index = 0; index < count; index += 1) {
        ids.add(stableEntryId('canonical', this.topicId, item.id, index))
      }
    }
    return ids
  }

  private checkHistoryMetadata(previous: EntryMetadata[], row: EntryMetadata, total: number): number {
    const bytes = Number(row.bytes)
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > PI_HISTORY_LIMITS.entryBytes ||
      previous.length >= PI_HISTORY_LIMITS.entries || total + bytes > PI_HISTORY_LIMITS.totalBytes) throw historyLimitError()
    return total + bytes
  }

  private restoredEntryJson() {
    // Project in SQLite so historical image payloads never cross the worker
    // boundary. Keep images without a reusable source rather than losing them.
    const source = sql`json_extract(entry_json, '$.message.details.source')`
    return sql`CASE WHEN
      json_extract(entry_json, '$.type') = 'custom'
      AND json_extract(entry_json, '$.customType') = 'claudecode_invoke_context'
      AND json_type(entry_json, '$.data.runtime.images') = 'array'
      THEN json_remove(entry_json, '$.data.runtime.images')
      WHEN
      json_extract(entry_json, '$.message.role') = 'toolResult'
      AND json_extract(entry_json, '$.message.toolName') IN ('ReadImageAsContent', 'builtin_ReadImageAsContent', 'Read', 'builtin_Read')
      AND coalesce(json_extract(entry_json, '$.message.isError'), 0) = 0
      AND json_type(entry_json, '$.message.content') = 'array'
      AND json_type(entry_json, '$.message.details.source') = 'text'
      AND (substr(${source}, 1, 1) = '/' OR ${source} LIKE 'https://%' OR ${source} LIKE 'http://%'
        OR substr(${source}, 2, 2) IN (':\\', ':/'))
      THEN json_set(entry_json, '$.message.content', json((
        SELECT json_group_array(json(part)) FROM (
          SELECT CASE WHEN json_extract(value, '$.type') = 'image'
            THEN json_object('type', 'text', 'text',
              'Previously loaded image: ' || json_quote(${source}) ||
              '. Raw image omitted when restoring history. Use ReadImageAsContent with this file_path or URL if visual inspection is needed again.')
            ELSE value END AS part
          FROM json_each(entry_json, '$.message.content') ORDER BY CAST(key AS INTEGER)
        )
      ))) ELSE entry_json END`
  }

  private async readBoundedEntries(db: DatabaseExecutor, metadata: EntryMetadata[], projectedJson = this.restoredEntryJson()): Promise<SessionTreeEntry[]> {
    const entries: SessionTreeEntry[] = []
    let total = 0
    for (let offset = 0; offset < metadata.length;) {
      const batch: EntryMetadata[] = []
      let bytes = 0
      while (offset < metadata.length && batch.length < PI_HISTORY_LIMITS.metadataBatch && bytes + metadata[offset].bytes <= PI_HISTORY_LIMITS.batchBytes) {
        const item = metadata[offset++]
        batch.push(item)
        bytes += item.bytes
      }
      if (!batch.length) throw historyLimitError()
      const ids = sql.join(batch.map(item => sql`${item.id}`), sql`, `)
      // Recheck projected byte counts before returning any body, in case a
      // record changed between metadata and body reads. Oversize bodies are NULL.
      const rows = await db.all<{ id: string; bytes: number; entry: string | null }>(sql`
        WITH projected AS MATERIALIZED (
          SELECT entry_id AS id, ${projectedJson} AS entry FROM pi_session_entries
          WHERE topic_id = ${this.topicId} AND entry_id IN (${ids})
        ), sizes AS (
          SELECT id, octet_length(entry) AS bytes FROM projected
        ), bounded AS (
          SELECT id, bytes, sum(bytes) OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) AS running_bytes FROM sizes
        )
        SELECT bounded.id, bounded.bytes,
          CASE WHEN bounded.bytes <= ${PI_HISTORY_LIMITS.entryBytes} AND bounded.running_bytes <= ${PI_HISTORY_LIMITS.batchBytes}
            THEN e.entry END AS entry
        FROM bounded JOIN projected e ON e.id = bounded.id
      `)
      if (rows.length !== batch.length) throw await sessionError('invalid_session', 'History changed during reading')
      const bodies = new Map<string, { id: string; bytes: number; entry: string | null }>(rows.map(row => [row.id, row]))
      for (const item of batch) {
        const row = bodies.get(item.id)!
        total += Number(row.bytes)
        if (typeof row.entry !== 'string' || total > PI_HISTORY_LIMITS.totalBytes) throw historyLimitError()
        const entry = resolvePersistedMedia(JSON.parse(row.entry)) as SessionTreeEntry
        if (entry.id !== item.id) throw await sessionError('invalid_session', 'History entry identity mismatch')
        entries.push(entry)
        bodies.delete(item.id)
      }
    }
    return entries
  }

  private async getStoredEntries(options?: SessionEntryCursorOptions): Promise<SessionTreeEntry[]> {
    const db = this.db
    const projectionStartedAt = Date.now()
    let projection: Awaited<ReturnType<typeof prepareHistoryImageProjection>>
    let projectionStatus = 'error'
    let projectionStats: HistoryImageProjectionStats | undefined
    try {
      projection = await prepareHistoryImageProjection(db, 'pi_session_entries', 'entry_json',
        sql`topic_id=${this.topicId}`, 'entry_id', this.workspacePath, this.restoredEntryJson(), stats => { projectionStats = stats })
      projectionStatus = 'success'
    } finally {
      logger.info('[PiSessionStorage] stored entries timing', {
        topicId: this.topicId, stage: 'projection', status: projectionStatus, elapsedMs: Date.now() - projectionStartedAt,
        ...projectionStats
      })
    }
    const readStartedAt = Date.now()
    const metadata: EntryMetadata[] = []
    let total = 0
    let status = 'error'
    try {
      const projectedJson = projection.expression
      const limit = options?.limit ?? PI_HISTORY_LIMITS.entries + 1
      if (!Number.isSafeInteger(limit) || limit < 0) throw historyLimitError()
      let sequence = (options?.afterEntrySeq ?? 0) - 1
      while (metadata.length < limit) {
        const count = Math.min(PI_HISTORY_LIMITS.metadataBatch, limit - metadata.length)
        const rows = await db.all<EntryMetadata & { sequence: number }>(sql`
          SELECT substr(entry_id, 1, 1025) AS id, octet_length(${projectedJson}) AS bytes, sequence
          FROM pi_session_entries WHERE topic_id = ${this.topicId} AND sequence > ${sequence}
          ORDER BY sequence LIMIT ${count}
        `)
        for (const row of rows) {
          if (Buffer.byteLength(row.id) > 1024) throw historyLimitError()
          total = this.checkHistoryMetadata(metadata, row, total)
          metadata.push({ id: row.id, bytes: Number(row.bytes) })
          sequence = Number(row.sequence)
        }
        if (rows.length < count) break
      }
      const entries = await this.readBoundedEntries(db, metadata, projectedJson)
      status = 'success'
      return entries
    } finally {
      logger.info('[PiSessionStorage] stored entries timing', {
        topicId: this.topicId, stage: 'entry_reads', status, elapsedMs: Date.now() - readStartedAt,
        entryCount: metadata.length, projectedBytes: total
      })
      await projection.dispose()
    }
  }

}
