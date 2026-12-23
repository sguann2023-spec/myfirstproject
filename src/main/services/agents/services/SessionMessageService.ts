import { readMessageProjection } from '../database/messageEventStore'
import { beginHistoryActivity, observeIdleHistory, withHistoryActivity } from '../database/historyActivity'
import type { SessionMessageRow } from '../database/schema'
import { randomUUID } from 'node:crypto'
import { getWorkspaceActivityPaths, workspaceActivity } from './workspaceRename'

import { loggerService } from '@logger'
import type { TokenTelemetry } from '@shared/tokenTelemetry'
import type {
  AgentPersistedMessage,
  AgentSessionMessageEntity,
  CreateSessionMessageRequest,
  GetAgentSessionResponse,
  ListOptions
} from '@types'
import type { TextStreamPart } from 'ai'
import { and, desc, eq, not, sql } from 'drizzle-orm'

import { BaseService } from '../BaseService'
import { sessionMessagesTable } from '../database/schema'
import { agentTranscriptRepository } from '../database/repositories/agentTranscriptRepository'
import { agentTurnRepository } from '../database/repositories/agentTurnRepository'
import { OrderedTaskQueue } from '../database/orderedTaskQueue'
import type { AgentInvocationIds, AgentStream, AgentStreamEvent } from '../interfaces/AgentStreamInterface'
import { agentMessageRepository } from '../database/sessionMessageRepository'
import { allocateAgentInvocationIds } from './agent-invocation-ids'
import ClaudeCodeService from './claudecode'
import { TextStreamAccumulator, type HeadlessPersistedBlock } from './session-stream-accumulator'

const claudeCodeService = new ClaudeCodeService()

const logger = loggerService.withContext('SessionMessageService')

type SessionStreamResult = {
  stream: ReadableStream<TextStreamPart<Record<string, any>>>
  streamFinished: Promise<void>
  runtimeFinished?: Promise<void>
  /** Optional history notification; never part of the message lifecycle. */
  historyPersisted?: Promise<{
    userMessage?: AgentSessionMessageEntity
    assistantMessage?: AgentSessionMessageEntity
  }>
  completion: Promise<{
    userMessage?: AgentSessionMessageEntity
    assistantMessage?: AgentSessionMessageEntity
  }>
}

type PersistedUsage = {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  prompt_tokens_details?: {
    cached_tokens?: number
    cache_creation_input_tokens?: number
    cache_write_tokens?: number
  }
  input_tokens_details?: {
    cached_tokens?: number
    cache_creation_input_tokens?: number
    cache_write_tokens?: number
  }
}

export type CreateMessageOptions = {
  /** When true, persist user+assistant messages to DB on stream complete. Use for headless callers (channels, scheduler) where no UI handles persistence. */
  persist?: boolean
  /** Optional display-safe user content for persistence. When set, this is stored instead of req.content (which may contain security wrappers not meant for display). */
  displayContent?: string
  /** User images for persistence and optional multimodal model input. */
  images?: Array<{ data: string; media_type: string }>
  /** Extra user-message metadata that should survive persisted hydrate. */
  userMessageExtras?: Record<string, unknown>
  /** Stable identities supplied by a retrying caller. Omit for first acceptance. */
  invocationIds?: AgentInvocationIds
  /** The desktop chat can present and answer video audio reviews. */
  desktopVideoAudioReview?: boolean
}

// Ensure errors emitted through SSE are serializable
function serializeError(error: unknown): { message: string; name?: string; stack?: string } {
  if (error instanceof Error) {
    return {
      message: error.message,
      name: error.name,
      stack: error.stack
    }
  }

  if (typeof error === 'string') {
    return { message: error }
  }

  return {
    message: 'Unknown error'
  }
}

async function waitForContextPreparation<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason ?? new DOMException('Request was aborted', 'AbortError')
  return await new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(signal.reason ?? new DOMException('Request was aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

type ContextPreparation = {
  promise: Promise<void>
  expiresAt: number
  isCurrent: () => boolean
  release: () => void
  promote?: () => () => void
  releaseForeground?: () => void
  foreground: boolean
}

export class WechatSessionBusyError extends Error {
  readonly code = 'WECHAT_SESSION_BUSY'
  readonly retryable = true

  constructor() {
    super('微信会话正在处理另一端的消息，请稍后重试')
    this.name = 'WechatSessionBusyError'
  }
}

export class SessionMessageService extends BaseService {
  private static instance: SessionMessageService | null = null
  private readonly activeSessions = new Map<string, number>()
  private readonly contextPreparations = new Map<string, ContextPreparation>()

  static getInstance(): SessionMessageService {
    if (!SessionMessageService.instance) {
      SessionMessageService.instance = new SessionMessageService()
    }
    return SessionMessageService.instance
  }

  prewarmSessionContext(session: GetAgentSessionResponse, isCurrentOpen: () => boolean = () => true): Promise<void> {
    if (!isCurrentOpen() || workspaceActivity.renaming || this.activeSessions.has(session.id)) return Promise.resolve()
    for (const [id, preparation] of this.contextPreparations) {
      if (preparation.expiresAt <= Date.now() || !preparation.isCurrent()) {
        preparation.release()
        this.contextPreparations.delete(id)
      }
    }
    const existing = this.contextPreparations.get(session.id)
    if (existing) return existing.promise
    if (this.contextPreparations.size >= 2) return Promise.resolve()
    const idle = observeIdleHistory(session.id)
    if (!idle) return Promise.resolve()
    const run = Symbol(`prewarm:${session.id}`)
    workspaceActivity.runPaths.set(run, getWorkspaceActivityPaths(session))
    workspaceActivity.runs++
    const preparation: ContextPreparation = {
      promise: Promise.resolve(), expiresAt: Date.now() + 60_000,
      isCurrent: () => isCurrentOpen() && idle.isCurrent() && preparation.expiresAt > Date.now()
        && this.contextPreparations.get(session.id) === preparation,
      release: idle.release,
      foreground: false
    }
    this.contextPreparations.set(session.id, preparation)
    preparation.promise = Promise.resolve().then(async () => {
      const { SqlitePiSessionStorage } = await import('../database/repositories/piSessionStorage')
      const identity = await this.contextPreparationIdentity(session)
      if (!preparation.isCurrent()) return
      await SqlitePiSessionStorage.prepareContext({ ...identity, isCurrent: preparation.isCurrent, onQueued: (promote) => {
        preparation.promote = promote
        if (preparation.foreground && preparation.isCurrent()) preparation.releaseForeground ??= promote()
      } })
    }).catch(() => {
      logger.warn('Background context preparation failed; using on-demand recovery', { sessionId: session.id })
      preparation.release()
      if (this.contextPreparations.get(session.id) === preparation) this.contextPreparations.delete(session.id)
    }).finally(() => {
      workspaceActivity.runPaths.delete(run)
      workspaceActivity.runs--
    })
    return preparation.promise
  }

  private async contextPreparationIdentity(session: GetAgentSessionResponse) {
    const [{ conversationSegmentService }, { resolveWorkspaceCwd }] = await Promise.all([
      import('./claudecode/session-architecture/ConversationSegmentService'),
      import('./claudecode/runtime/build-runtime')
    ])
    const [segment, lastSessionId] = await Promise.all([
      conversationSegmentService.getActiveSegment(session.id), this.getLastAgentSessionId(session.id)
    ])
    return {
      topicId: session.id,
      requestedSessionId: segment?.sdkSessionId || lastSessionId || session.id,
      metadata: { agentId: session.agent_id, workspacePath: resolveWorkspaceCwd(session) }
    }
  }

  private async adoptContextPreparation(session: GetAgentSessionResponse, signal: AbortSignal): Promise<void> {
    const preparation = this.contextPreparations.get(session.id)
    if (!preparation) return
    try {
      preparation.foreground = true
      preparation.releaseForeground ??= preparation.promote?.()
      await waitForContextPreparation(preparation.promise, signal)
      if (!preparation.isCurrent() || this.activeSessions.get(session.id) !== 1) return
      const { SqlitePiSessionStorage } = await import('../database/repositories/piSessionStorage')
      const identity = await waitForContextPreparation(this.contextPreparationIdentity(session), signal)
      const adopted = await SqlitePiSessionStorage.adoptPreparedContext({ ...identity, signal, isCurrent: preparation.isCurrent })
      logger.info('Context preparation lookup', { sessionId: session.id, adopted })
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? new DOMException('Request was aborted', 'AbortError')
      logger.warn('Context preparation was not adopted; using on-demand recovery', { sessionId: session.id })
    } finally {
      preparation.foreground = false
      preparation.releaseForeground?.()
      preparation.releaseForeground = undefined
      preparation.release()
      if (this.contextPreparations.get(session.id) === preparation) this.contextPreparations.delete(session.id)
    }
  }

  async sessionMessageExists(id: number): Promise<boolean> {
    const database = await this.getDatabase()
    const result = await database
      .select({ id: sessionMessagesTable.id })
      .from(sessionMessagesTable)
      .where(eq(sessionMessagesTable.id, id))
      .limit(1)

    return result.length > 0
  }

  async listSessionMessages(
    sessionId: string,
    options: ListOptions = {}
  ): Promise<{ messages: AgentSessionMessageEntity[] }> {
    // Get messages with pagination
    const database = await this.getDatabase()
    const rows = (await readMessageProjection<SessionMessageRow>(database, 'session_messages', sessionId))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
    const result = options.limit === undefined ? rows : rows.slice(options.offset ?? 0, (options.offset ?? 0) + options.limit)

    const messages = result.map((row) => this.deserializeSessionMessage(row))

    return { messages }
  }

  async deleteSessionMessage(sessionId: string, messageId: string | number): Promise<boolean> {
    return withHistoryActivity(sessionId, () => this.deleteSessionMessageWithActivity(sessionId, messageId))
  }

  private async deleteSessionMessageWithActivity(sessionId: string, messageId: string | number): Promise<boolean> {
    const logicalMessageId = String(messageId)
    const canonicalDeleted = await agentTranscriptRepository.tombstoneMessage(sessionId, logicalMessageId)

    const database = await this.getDatabase()
    const rows = await database
      .select()
      .from(sessionMessagesTable)
      .where(
        and(
          eq(sessionMessagesTable.session_id, sessionId),
          sql`json_extract(${sessionMessagesTable.content}, '$.message.id') = ${logicalMessageId}`
        )
      )
    if (rows.length > 0) {
      const now = new Date().toISOString()
      for (const row of rows) {
        const content = this.deserializeSessionMessage(row).content as Record<string, any>
        const tombstoned = {
          ...content,
          message: { ...(content?.message ?? {}), visibility: 'hidden', deletedAt: now, tombstone: true }
        }
        await database
          .update(sessionMessagesTable)
          .set({ content: JSON.stringify(tombstoned), updated_at: now })
          .where(eq(sessionMessagesTable.id, row.id))
      }
    }
    // A queued lazy migration may have inserted the canonical copy after the
    // initial tombstone lookup. Hide the source first, then close that window.
    if (rows.length > 0 && !canonicalDeleted) await agentTranscriptRepository.tombstoneMessage(sessionId, logicalMessageId)
    if (canonicalDeleted || rows.length > 0) return true

    // Compatibility for callers still passing the legacy integer row id. Keep
    // the row for downgrade/fallback safety and mark its payload invisible.
    const numericId = typeof messageId === 'number' ? messageId : Number(messageId)
    if (!Number.isInteger(numericId)) return false
    const [row] = await database
      .select()
      .from(sessionMessagesTable)
      .where(and(eq(sessionMessagesTable.id, numericId), eq(sessionMessagesTable.session_id, sessionId)))
      .limit(1)
    if (!row) return false
    const content = this.deserializeSessionMessage(row).content as Record<string, any>
    const now = new Date().toISOString()
    const tombstoned = {
      ...content,
      message: { ...(content?.message ?? {}), visibility: 'hidden', deletedAt: now, tombstone: true }
    }
    await database
      .update(sessionMessagesTable)
      .set({ content: JSON.stringify(tombstoned), updated_at: now })
      .where(and(eq(sessionMessagesTable.id, numericId), eq(sessionMessagesTable.session_id, sessionId)))
    const canonicalId = String(content?.message?.id ?? '').trim()
    if (canonicalId) await agentTranscriptRepository.tombstoneMessage(sessionId, canonicalId)
    return true
  }

  async createSessionMessage(
    session: GetAgentSessionResponse,
    messageData: CreateSessionMessageRequest,
    abortController: AbortController,
    options?: CreateMessageOptions
  ): Promise<SessionStreamResult> {
    // Reserve synchronously before any await so desktop and channel starts cannot overlap.
    if ((session.configuration as Record<string, unknown> | undefined)?.wechat_channel
      && this.activeSessions.has(session.id)) throw new WechatSessionBusyError()
    if (workspaceActivity.renaming) throw new Error('工作空间正在重命名，请稍后重试')
    const run = Symbol(session.id)
    workspaceActivity.runPaths.set(run, getWorkspaceActivityPaths(session))
    workspaceActivity.runs++
    this.activeSessions.set(session.id, (this.activeSessions.get(session.id) ?? 0) + 1)
    let releaseHistory: (() => void) | undefined
    const release = () => {
      releaseHistory?.()
      const remaining = (this.activeSessions.get(session.id) ?? 1) - 1
      if (remaining) this.activeSessions.set(session.id, remaining)
      else this.activeSessions.delete(session.id)
      workspaceActivity.runPaths.delete(run)
      workspaceActivity.runs--
    }
    try {
      await this.adoptContextPreparation(session, abortController.signal)
      abortController.signal.throwIfAborted()
      releaseHistory = beginHistoryActivity(session.id)
      const result = await this.startSessionMessageStream(session, messageData, abortController, options)
      void Promise.allSettled([result.streamFinished, result.completion, result.runtimeFinished]).then(
        release)
      return result
    } catch (error) {
      release()
      throw error
    }
  }

  private async startSessionMessageStream(
    session: GetAgentSessionResponse,
    req: CreateSessionMessageRequest,
    abortController: AbortController,
    options?: CreateMessageOptions
  ): Promise<SessionStreamResult> {
    const throwIfCancelled = () => {
      if (abortController.signal.aborted) throw new DOMException('Request was aborted', 'AbortError')
    }
    throwIfCancelled()
    const agentSessionId = await this.getLastAgentSessionId(session.id)
    throwIfCancelled()
    const accumulator = new TextStreamAccumulator()
    const invocationIds = options?.invocationIds ?? allocateAgentInvocationIds()
    const headlessAssistantMsgId = invocationIds.assistantMessageId
    const headlessUserMsgId = invocationIds.userMessageId
    const createdAtIso = SessionMessageService.toIsoCreatedAt(req.createdAt, new Date().toISOString())
    const canonicalPartIds = {
      userText: `part_${randomUUID()}`,
      assistantText: `part_${randomUUID()}`,
      assistantReasoning: `part_${randomUUID()}`,
      assistantTools: new Map<string, string>()
    }
    const persistenceQueue = new OrderedTaskQueue()
    let finished = false
    let readerCancelled = false
    let acceptingEvents = true

    const queuePersistence = <T>(operation: () => Promise<T>, failureMessage: string): Promise<T | undefined> =>
      persistenceQueue.run(() => withHistoryActivity(session.id, operation)).catch((error) => {
        logger.error(failureMessage, error as Error)
        return undefined
      })

    void queuePersistence(() => this.persistCanonicalTurnStart({
      session,
      invocationIds,
      userContent: options?.displayContent ?? req.content,
      modelId: req.model,
      createdAtIso,
      userTextPartId: canonicalPartIds.userText,
      images: options?.images
    }), 'Failed to persist canonical turn at stream start')

    throwIfCancelled()
    if (options?.persist) {
      // Best-effort history writes never delay runtime dispatch or UI rendering.
      void queuePersistence(() => this.persistHeadlessUserMessage(
        session,
        options?.displayContent ?? req.content,
        agentSessionId,
        headlessUserMsgId,
        options?.images,
        options?.userMessageExtras,
        req.createdAt
      ), 'Failed to persist headless user message at stream start')
    }

    let claudeStream: AgentStream
    try {
      claudeStream = await claudeCodeService.invoke(
        req.content,
        session,
        abortController,
        agentSessionId,
        {
          effort: req.effort,
          thinking: req.thinking,
          thinkingLevel: req.thinkingLevel
        },
        req.model,
        options?.images,
        invocationIds,
        {
          desktopVideoAudioReview: options?.desktopVideoAudioReview,
          onQuestionReceived: (question, signal) => {
            if (finished || !acceptingEvents || signal.aborted || abortController.signal.aborted) {
              throw new DOMException('Request was aborted', 'AbortError')
            }
            const ids = [question.toolCallId, question.rawToolCallId, ...question.aliases].filter(Boolean)
            const existing = accumulator.getAssistantBlocks(headlessAssistantMsgId, req.model)
              .find((block) => block.type === 'tool' && ids.includes(block.toolId))
            const toolCallId = existing?.toolId ?? question.aliases[question.aliases.length - 1] ?? question.rawToolCallId ?? question.toolCallId
            accumulator.add({ type: 'tool-call', toolCallId, toolName: question.toolName, input: question.input } as TextStreamPart<any>)
          }
        }
      )
    } catch (error) {
      finished = true
      acceptingEvents = false
      const serialized = serializeError(error)
      accumulator.settleCompactions('failed')
      const blocks = structuredClone(accumulator.getAssistantBlocks(headlessAssistantMsgId, req.model))
      const usage = accumulator.getUsage()
      const usageSteps = accumulator.getUsageSteps()
      const tokenTelemetry = accumulator.getTokenTelemetry()
      void queuePersistence(() => this.finalizeCanonicalAssistant({
        sessionId: session.id,
        invocationIds,
        modelId: req.model,
        blocks,
        usage,
        usageSteps,
        tokenTelemetry,
        createdAtIso,
        status: 'failed',
        partIds: canonicalPartIds,
        error: serialized
      }), 'Failed to persist invocation initialization error')
      void queuePersistence(async () => {
        const turn = await agentTurnRepository.getById(invocationIds.turnId)
        if (turn?.status === 'running') {
          await agentTurnRepository.update(invocationIds.turnId, {
            status: 'failed',
            completedAt: new Date().toISOString()
          })
        }
      }, 'Failed to finalize agent turn after initialization error')
      throw error
    }

    let resolveHistoryPersisted!: (value: {
      userMessage?: AgentSessionMessageEntity
      assistantMessage?: AgentSessionMessageEntity
    }) => void
    let resolveCompletion!: (value: {}) => void
    let resolveStreamFinished!: () => void
    let streamFinishedResolved = false

    const historyPersisted = new Promise<{
      userMessage?: AgentSessionMessageEntity
      assistantMessage?: AgentSessionMessageEntity
    }>((resolve) => {
      resolveHistoryPersisted = resolve
    })
    const completion = new Promise<{}>((resolve) => { resolveCompletion = resolve })
    const streamFinished = new Promise<void>((resolve) => {
      resolveStreamFinished = () => {
        if (streamFinishedResolved) return
        streamFinishedResolved = true
        resolve()
      }
    })

    const cleanup = () => {
      if (finished) return
      finished = true
      acceptingEvents = false
      claudeStream.removeAllListeners()
    }

    const finishPersistence = (
      status: 'completed' | 'cancelled' | 'failed',
      error?: unknown,
      persistExchange = false
    ) => {
      try {
        accumulator.settleCompactions(status)
        const assistantBlocks = structuredClone(accumulator.getAssistantBlocks(headlessAssistantMsgId, req.model))
        const usage = structuredClone(accumulator.getUsage())
        const usageSteps = structuredClone(accumulator.getUsageSteps())
        const tokenTelemetry = accumulator.getTokenTelemetry()
        const resolvedSessionId = claudeStream.sdkSessionId || agentSessionId
        const serializedError = status === 'failed' ? serializeError(error) : undefined
        const finalized = queuePersistence(() => this.finalizeCanonicalAssistant({
          sessionId: session.id,
          invocationIds,
          modelId: req.model,
          blocks: assistantBlocks,
          usage,
          usageSteps,
          tokenTelemetry,
          createdAtIso,
          status,
          partIds: canonicalPartIds,
          error: serializedError,
          finish: status === 'failed' ? undefined : { reason: status === 'completed' ? 'complete' : 'cancelled' }
        }), 'Failed to finalize canonical assistant state')
        if (options?.persist && persistExchange && (status === 'completed' || assistantBlocks.length > 0 || usage || tokenTelemetry)) {
          void queuePersistence(() => this.persistHeadlessExchange(
            session,
            options?.displayContent ?? req.content,
            assistantBlocks,
            resolvedSessionId,
            headlessAssistantMsgId,
            options?.images,
            options?.userMessageExtras,
            req.model,
            usage,
            usageSteps,
            req.createdAt,
            status === 'cancelled',
            headlessUserMsgId,
            tokenTelemetry
          ), 'Failed to persist headless exchange').then((result) => resolveHistoryPersisted(result ?? {}))
        } else {
          void finalized.then(() => resolveHistoryPersisted({}))
        }
      } catch (captureError) {
        logger.error('Failed to capture final assistant history', captureError as Error)
        resolveHistoryPersisted({})
      }
    }

    const stream = new ReadableStream<TextStreamPart<Record<string, any>>>({
      start: (controller) => {
        const processEvent = (event: AgentStreamEvent) => {
          if (finished || !acceptingEvents) return
          try {
            switch (event.type) {
              case 'chunk': {
                const chunk = event.chunk as TextStreamPart<Record<string, any>> | undefined
                if (!chunk) {
                  logger.warn('Received agent chunk event without chunk payload')
                  return
                }
                // Persist at PI turn checkpoints and invocation termination, never per chunk.
                accumulator.add(chunk)
                if (!readerCancelled) controller.enqueue(chunk)
                break
              }

              case 'turn-checkpoint': {
                // Freeze this boundary before later chunks mutate the accumulator.
                const blocks = structuredClone(accumulator.getAssistantBlocks(headlessAssistantMsgId, req.model))
                const usage = structuredClone(accumulator.getUsage())
                const usageSteps = accumulator.getUsageSteps()
                const tokenTelemetry = accumulator.getTokenTelemetry()
                void queuePersistence(() => this.finalizeCanonicalAssistant({
                  sessionId: session.id,
                  invocationIds,
                  modelId: req.model,
                  blocks,
                  usage,
                  usageSteps,
                  tokenTelemetry,
                  createdAtIso,
                  status: 'streaming',
                  partIds: canonicalPartIds
                }), 'Failed to persist PI turn checkpoint')
                break
              }

              case 'stream-finished': {
                resolveStreamFinished()
                break
              }

              case 'error': {
                const stderrMessage = (event as any)?.data?.stderr as string | undefined
                const streamError = event.error ?? (stderrMessage ? new Error(stderrMessage) : new Error('Stream error'))
                resolveStreamFinished()
                cleanup()
                if (!readerCancelled) controller.error(streamError)
                resolveCompletion({})
                finishPersistence('failed', streamError)
                break
              }

              case 'complete': {
                resolveStreamFinished()
                cleanup()
                if (!readerCancelled) controller.close()
                resolveCompletion({})
                finishPersistence('completed', undefined, true)
                break
              }

              case 'cancelled': {
                resolveStreamFinished()
                cleanup()
                if (!readerCancelled) controller.close()
                resolveCompletion({})
                finishPersistence('cancelled', undefined, true)
                break
              }

              default:
                logger.warn('Unknown event type from Claude Code service:', {
                  type: event.type
                })
                break
            }
          } catch (error) {
            cleanup()
            resolveStreamFinished()
            abortController.abort(error)
            if (!readerCancelled) controller.error(error)
            resolveCompletion({})
            finishPersistence('failed', error)
          }
        }
        claudeStream.on('data', processEvent)
      },
      cancel: (reason: unknown) => {
        readerCancelled = true
        if (finished) return
        cleanup()
        resolveStreamFinished()
        resolveCompletion({})
        abortController.abort(typeof reason === 'string' ? reason : 'stream cancelled')
        finishPersistence('cancelled')
      }
    })

    return { stream, streamFinished, completion, historyPersisted, runtimeFinished: claudeStream.runtimeFinished }
  }

  private async persistCanonicalTurnStart(params: {
    session: GetAgentSessionResponse
    invocationIds: AgentInvocationIds
    userContent: string
    modelId?: string
    createdAtIso: string
    userTextPartId: string
    images?: Array<{ data: string; media_type: string }>
  }): Promise<void> {
    const { session, invocationIds, userContent, modelId, createdAtIso, userTextPartId, images } = params
    await agentTranscriptRepository.upsertMessages([
      {
        id: invocationIds.userMessageId,
        sessionId: session.id,
        turnId: invocationIds.turnId,
        role: 'user',
        status: 'completed',
        semantics: { origin: 'real_user', uiVisibility: 'visible', providerVisibility: 'visible' },
        createdAt: createdAtIso,
        completedAt: createdAtIso
      },
      {
        id: invocationIds.assistantMessageId,
        sessionId: session.id,
        turnId: invocationIds.turnId,
        parentMessageId: invocationIds.userMessageId,
        role: 'assistant',
        status: 'streaming',
        semantics: { origin: 'agent_runtime', uiVisibility: 'visible', providerVisibility: 'visible' },
        provider: { modelId, requestId: invocationIds.traceId },
        createdAt: createdAtIso
      }
    ])
    await agentTranscriptRepository.upsertParts([
      {
        id: userTextPartId,
        sessionId: session.id,
        messageId: invocationIds.userMessageId,
        type: 'text',
        data: { text: userContent },
        createdAt: createdAtIso
      },
      ...(images ?? []).map((image, index) => ({
        id: `part_${invocationIds.userMessageId}_image_${index}`,
        sessionId: session.id,
        messageId: invocationIds.userMessageId,
        type: 'image',
        data: { mediaType: image.media_type, data: image.data },
        createdAt: createdAtIso
      }))
    ])
  }

  private canonicalAssistantParts(params: {
    sessionId: string
    messageId: string
    blocks: HeadlessPersistedBlock[]
    partIds: {
      assistantText: string
      assistantReasoning: string
      assistantTools: Map<string, string>
    }
    createdAtIso: string
  }) {
    const { sessionId, messageId, blocks, partIds, createdAtIso } = params
    let textIndex = 0
    let reasoningIndex = 0
    const parts: Array<{
      id: string
      sessionId: string
      messageId: string
      type: string
      data: Record<string, unknown>
      createdAt: string
    }> = []
    for (const [transcriptBlockIndex, block] of blocks.entries()) {
      let partId: string
      let type: string
      if (block.type === 'main_text' || block.type === 'thinking') {
        const isText = block.type === 'main_text'
        const index = isText ? textIndex++ : reasoningIndex++
        const baseId = isText ? partIds.assistantText : partIds.assistantReasoning
        // Accumulator block IDs change per snapshot; segment ordinals do not.
        partId = index === 0 ? baseId : `${baseId}_${index}`
        type = isText ? 'text' : 'reasoning'
      } else if (block.type === 'tool') {
        const toolCallId = String(block.toolId || block.id)
        let toolPartId = partIds.assistantTools.get(toolCallId)
        if (!toolPartId) {
          toolPartId = `part_${randomUUID()}`
          partIds.assistantTools.set(toolCallId, toolPartId)
        }
        partId = toolPartId
        type = 'tool'
      } else if (block.type === 'compact') {
        // The accumulator retains one block identity per compaction operation.
        // Keep it distinct from tool execution and provider-visible text.
        partId = block.id
        type = 'compact'
      } else {
        continue
      }
      parts.push({
        id: partId,
        sessionId,
        messageId,
        type,
        data: {
          ...block,
          id: undefined,
          messageId: undefined,
          type: undefined,
          createdAt: undefined,
          updatedAt: undefined,
          ...(type === 'text' || type === 'reasoning' ? { text: String(block.content ?? '') } : {}),
          transcriptBlockIndex
        },
        createdAt: createdAtIso
      })
    }
    return parts
  }

  private canonicalUsage(usage?: PersistedUsage): Record<string, number> | undefined {
    if (!usage) return undefined
    return {
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      totalTokens: usage.total_tokens,
      cacheReadTokens: Number(usage.cache_read_input_tokens ?? 0),
      cacheWriteTokens: Number(usage.cache_creation_input_tokens ?? 0)
    }
  }

  private async finalizeCanonicalAssistant(params: {
    sessionId: string
    invocationIds: AgentInvocationIds
    modelId?: string
    blocks: HeadlessPersistedBlock[]
    usage?: PersistedUsage
    usageSteps?: PersistedUsage[]
    tokenTelemetry?: TokenTelemetry
    createdAtIso: string
    status: 'streaming' | 'completed' | 'cancelled' | 'failed'
    partIds: {
      assistantText: string
      assistantReasoning: string
      assistantTools: Map<string, string>
    }
    error?: { message: string; name?: string; stack?: string }
    finish?: { reason: string }
  }): Promise<void> {
    const now = new Date().toISOString()
    const parts = this.canonicalAssistantParts({
      sessionId: params.sessionId,
      messageId: params.invocationIds.assistantMessageId,
      blocks: params.blocks,
      partIds: params.partIds,
      createdAtIso: params.createdAtIso
    }).map((part) => ({
      ...part,
      // A compaction can fail or finish before the enclosing reply does.
      data: part.type === 'compact' ? part.data : { ...part.data, status: params.status }
    }))
    // Publish terminal message status only after its content has been acknowledged.
    if (parts.length > 0) await agentTranscriptRepository.upsertParts(parts)
    await agentTranscriptRepository.upsertMessage({
      id: params.invocationIds.assistantMessageId,
      sessionId: params.sessionId,
      turnId: params.invocationIds.turnId,
      parentMessageId: params.invocationIds.userMessageId,
      role: 'assistant',
      status: params.status,
      semantics: { origin: 'agent_runtime', uiVisibility: 'visible', providerVisibility: 'visible' },
      provider: { modelId: params.modelId, requestId: params.invocationIds.traceId },
      usage: params.usage || params.usageSteps?.length || params.tokenTelemetry
        ? {
            ...this.canonicalUsage(params.usage),
            ...(params.usageSteps?.length ? { usageSteps: params.usageSteps } : {}),
            ...(params.tokenTelemetry ? { tokenTelemetry: params.tokenTelemetry } : {})
          }
        : undefined,
      error: params.error,
      finish: params.finish,
      createdAt: params.createdAtIso,
      completedAt: params.status === 'streaming' ? undefined : now,
      updatedAt: now
    })
  }

  /**
   * Persist the user message for headless callers as soon as the turn starts,
   * so a hard kill mid-stream cannot lose the prompt. The complete-time
   * exchange persist must reuse the same message id to update this row.
   */
  private async persistHeadlessUserMessage(
    session: GetAgentSessionResponse,
    userContent: string,
    agentSessionId: string,
    userMsgId: string,
    images?: Array<{ data: string; media_type: string }>,
    userMessageExtras?: Record<string, unknown>,
    userCreatedAt?: number
  ): Promise<void> {
    const createdAtIso = SessionMessageService.toIsoCreatedAt(userCreatedAt, new Date().toISOString())
    const userPayload = this.buildHeadlessUserPayload({
      session,
      userContent,
      userMsgId,
      createdAtIso,
      images,
      userMessageExtras
    })

    await agentMessageRepository.persistUserMessage({
      sessionId: session.id,
      agentSessionId,
      payload: userPayload,
      createdAt: createdAtIso
    })

  }

  private static toIsoCreatedAt(userCreatedAt: number | undefined, fallbackIso: string): string {
    return typeof userCreatedAt === 'number' && Number.isFinite(userCreatedAt)
      ? new Date(userCreatedAt).toISOString()
      : fallbackIso
  }

  private buildHeadlessUserPayload(params: {
    session: GetAgentSessionResponse
    userContent: string
    userMsgId: string
    createdAtIso: string
    images?: Array<{ data: string; media_type: string }>
    userMessageExtras?: Record<string, unknown>
  }): AgentPersistedMessage {
    const { session, userContent, userMsgId, createdAtIso, images, userMessageExtras } = params
    const userBlockId = randomUUID()
    const topicId = `agent-session:${session.id}`

    // Build image blocks for user message
    const imageBlocks: Array<{
      id: string
      messageId: string
      type: string
      createdAt: string
      status: string
      url: string
    }> = []
    if (images && images.length > 0) {
      for (const img of images) {
        imageBlocks.push({
          id: randomUUID(),
          messageId: userMsgId,
          type: 'image',
          createdAt: createdAtIso,
          status: 'success',
          url: `data:${img.media_type};base64,${img.data}`
        })
      }
    }

    return {
      message: {
        id: userMsgId,
        role: 'user' as const,
        assistantId: session.agent_id,
        topicId,
        createdAt: createdAtIso,
        status: 'success',
        blocks: [userBlockId, ...imageBlocks.map((b) => b.id)],
        ...(userMessageExtras && typeof userMessageExtras === 'object' ? userMessageExtras : {})
      },
      blocks: [
        {
          id: userBlockId,
          messageId: userMsgId,
          type: 'main_text',
          createdAt: createdAtIso,
          status: 'success',
          content: userContent
        },
        ...imageBlocks
      ]
    } as AgentPersistedMessage
  }

  private buildHeadlessAssistantPayload(params: {
    session: GetAgentSessionResponse
    assistantMsgId: string
    blocks: HeadlessPersistedBlock[]
    createdAtIso: string
    updatedAtIso: string
    modelId?: string
    usage?: PersistedUsage
    usageSteps?: PersistedUsage[]
    tokenTelemetry?: TokenTelemetry
    aborted: boolean
    status: string
  }): AgentPersistedMessage {
    const {
      session,
      assistantMsgId,
      blocks,
      createdAtIso,
      updatedAtIso,
      modelId,
      usage,
      usageSteps,
      tokenTelemetry,
      aborted,
      status
    } = params
    const assistantDurationMs = Math.max(0, Date.parse(updatedAtIso) - Date.parse(createdAtIso))
    logger.info('Assistant message finalized', {
      sessionId: session.id,
      messageId: assistantMsgId,
      status,
      durationMs: assistantDurationMs,
      usage: {
        prompt_tokens: usage?.prompt_tokens,
        completion_tokens: usage?.completion_tokens,
        total_tokens: usage?.total_tokens
      }
    })
    const assistantBlocks: HeadlessPersistedBlock[] = blocks.map((block) => ({
      ...block,
      messageId: assistantMsgId,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso
    }))

    return {
      message: {
        id: assistantMsgId,
        role: 'assistant' as const,
        assistantId: session.agent_id,
        topicId: `agent-session:${session.id}`,
        createdAt: createdAtIso,
        updatedAt: updatedAtIso,
        status,
        aborted,
        blocks: assistantBlocks.map((block) => block.id),
        modelId: modelId || session.model,
        metrics: {
          completion_tokens: Number(usage?.completion_tokens ?? 0),
          time_completion_millsec: assistantDurationMs
        },
        usage,
        tokenTelemetry,
        usageSteps: Array.isArray(usageSteps) && usageSteps.length > 0 ? usageSteps : undefined
      },
      blocks: assistantBlocks
    } as AgentPersistedMessage
  }

  /**
   * Persist user + assistant messages for headless callers (channels, scheduler)
   * that have no UI to handle persistence via IPC.
   */
  private async persistHeadlessExchange(
    session: GetAgentSessionResponse,
    userContent: string,
    assistantBlocksInput: HeadlessPersistedBlock[],
    agentSessionId: string,
    assistantMsgId: string,
    images?: Array<{ data: string; media_type: string }>,
    userMessageExtras?: Record<string, unknown>,
    modelId?: string,
    usage?: PersistedUsage,
    usageSteps?: PersistedUsage[],
    userCreatedAt?: number,
    aborted = false,
    userMsgId?: string,
    tokenTelemetry?: TokenTelemetry
  ): Promise<{ userMessage?: AgentSessionMessageEntity; assistantMessage?: AgentSessionMessageEntity }> {
    const now = new Date().toISOString()
    const normalizedUserCreatedAt = SessionMessageService.toIsoCreatedAt(userCreatedAt, now)
    const normalizedAssistantCreatedAt = normalizedUserCreatedAt
    const resolvedUserMsgId = userMsgId || randomUUID()

    const userPayload = this.buildHeadlessUserPayload({
      session,
      userContent,
      userMsgId: resolvedUserMsgId,
      createdAtIso: normalizedUserCreatedAt,
      images,
      userMessageExtras
    })

    const assistantPayload = this.buildHeadlessAssistantPayload({
      session,
      assistantMsgId,
      blocks: assistantBlocksInput,
      createdAtIso: normalizedAssistantCreatedAt,
      updatedAtIso: now,
      modelId,
      usage,
      usageSteps,
      tokenTelemetry,
      aborted,
      status: aborted ? 'cancelled' : 'success'
    })

    const result = await agentMessageRepository.persistExchange({
      sessionId: session.id,
      agentSessionId,
      user: { payload: userPayload, createdAt: normalizedUserCreatedAt },
      assistant: { payload: assistantPayload, createdAt: normalizedAssistantCreatedAt }
    })

    return result
  }

  private async getLastAgentSessionId(sessionId: string): Promise<string> {
    try {
      const database = await this.getDatabase()
      const result = await database
        .select({ agent_session_id: sessionMessagesTable.agent_session_id })
        .from(sessionMessagesTable)
        .where(and(eq(sessionMessagesTable.session_id, sessionId), not(eq(sessionMessagesTable.agent_session_id, ''))))
        .orderBy(desc(sessionMessagesTable.created_at))
        .limit(1)

      return result[0]?.agent_session_id || ''
    } catch (error) {
      logger.error('Failed to get last agent session ID', {
        sessionId,
        error
      })
      return ''
    }
  }

  private deserializeSessionMessage(data: any): AgentSessionMessageEntity {
    if (!data) return data

    const deserialized = { ...data }

    // Parse content JSON
    if (deserialized.content && typeof deserialized.content === 'string') {
      try {
        deserialized.content = JSON.parse(deserialized.content)
      } catch (error) {
        logger.warn(`Failed to parse content JSON:`, error as Error)
      }
    }

    // Parse metadata JSON
    if (deserialized.metadata && typeof deserialized.metadata === 'string') {
      try {
        deserialized.metadata = JSON.parse(deserialized.metadata)
      } catch (error) {
        logger.warn(`Failed to parse metadata JSON:`, error as Error)
      }
    }

    return deserialized
  }
}

export const sessionMessageService = SessionMessageService.getInstance()
