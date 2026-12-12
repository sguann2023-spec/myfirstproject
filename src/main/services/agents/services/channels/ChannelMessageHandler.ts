import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { getDataPath } from '@main/utils'
import type { GetAgentSessionResponse, PermissionMode } from '@types'

import { agentService } from '../AgentService'
import { channelService } from '../ChannelService'
import { sanitizeChannelOutput, wrapExternalContent } from '../security'
import { sessionMessageService } from '../SessionMessageService'
import { sessionService } from '../SessionService'
import { OrderedTaskQueue } from '../../database/orderedTaskQueue'
import type {
  ChannelAdapter,
  ChannelCommandEvent,
  ChannelMessageEvent,
  FileAttachment,
  ImageAttachment
} from './ChannelAdapter'
import { SLASH_COMMANDS } from './constants'
import { sessionStreamBus } from './SessionStreamBus'
import { broadcastSessionChanged, broadcastSessionStreamEvent } from './sessionStreamIpc'
import { splitMessage } from './utils'
import { buildWechatSessionBinding, compareWechatSessions, getWechatActiveAt, isWechatChannel, matchesWechatSession } from './wechatSessionBinding'

const logger = loggerService.withContext('ChannelMessageHandler')

const MAX_MESSAGE_LENGTH = 4096
const TYPING_INTERVAL_MS = 4000
const WECHAT_BUSY_REPLY = '当前会话正在处理消息，请稍后重新发送。'

const isWechatSessionBusy = (error: unknown): boolean =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'WECHAT_SESSION_BUSY'

/** Max number of entries in the session tracker before evicting oldest entries. */
const SESSION_TRACKER_MAX_SIZE = 500

/**
 * How long to wait for additional messages before flushing a batch.
 * IM users (especially on WeChat) often send multiple short messages in rapid
 * succession. Debouncing prevents each fragment from triggering a separate
 * agent round-trip and avoids concurrent stream interleaving.
 */
const MESSAGE_BATCH_DELAY_MS = 8000

type BatchResolver = {
  resolve: () => void
  reject: (err: unknown) => void
}

type PendingBatch = {
  adapter: ChannelAdapter
  messages: ChannelMessageEvent[]
  timer: ReturnType<typeof setTimeout>
  resolvers: BatchResolver[]
}

export class ChannelMessageHandler {
  private static instance: ChannelMessageHandler | null = null
  // TODO: in v2 use cacheService
  private readonly sessionTracker = new Map<string, string>() // `${agentId}:${channelId}:${chatId}` -> sessionId
  private readonly pendingResolutions = new Map<string, Promise<GetAgentSessionResponse | null>>()
  private readonly wechatSessionQueue = new OrderedTaskQueue()
  /** Per-chat debounce buffer — accumulates rapid messages before flushing */
  private readonly pendingBatches = new Map<string, PendingBatch>()
  /** Per-chat serial queue — ensures only one stream runs at a time per chat */
  private readonly chatQueues = new Map<string, Promise<void>>()
  /** Active abort controllers per session — allows renderer to abort via IPC */
  private readonly activeAbortControllers = new Map<string, AbortController>()

  static getInstance(): ChannelMessageHandler {
    if (!ChannelMessageHandler.instance) {
      ChannelMessageHandler.instance = new ChannelMessageHandler()
    }
    return ChannelMessageHandler.instance
  }

  handleIncoming(adapter: ChannelAdapter, message: ChannelMessageEvent): Promise<void> {
    const batchKey = `${adapter.agentId}:${adapter.channelId}:${message.chatId}`

    return new Promise<void>((resolve, reject) => {
      const existing = this.pendingBatches.get(batchKey)
      if (existing) {
        // Append to existing batch and reset the debounce timer
        existing.messages.push(message)
        existing.resolvers.push({ resolve, reject })
        clearTimeout(existing.timer)
        existing.timer = setTimeout(() => this.flushBatch(batchKey), MESSAGE_BATCH_DELAY_MS)
        logger.debug('Message appended to pending batch', {
          batchKey,
          batchSize: existing.messages.length
        })
        return
      }

      // Start a new batch
      const batch: PendingBatch = {
        adapter,
        messages: [message],
        timer: setTimeout(() => this.flushBatch(batchKey), MESSAGE_BATCH_DELAY_MS),
        resolvers: [{ resolve, reject }]
      }
      this.pendingBatches.set(batchKey, batch)
    })
  }

  private flushBatch(batchKey: string): void {
    const batch = this.pendingBatches.get(batchKey)
    if (!batch) return
    this.pendingBatches.delete(batchKey)

    const merged = this.mergeMessages(batch.messages)
    const { resolvers } = batch

    if (batch.messages.length > 1) {
      logger.info('Flushing merged message batch', {
        batchKey,
        messageCount: batch.messages.length
      })
    }

    // Serialize with any in-flight stream to avoid interleaving
    const prev = this.chatQueues.get(batchKey) ?? Promise.resolve()
    const current = prev
      .then(() => this.processIncoming(batch.adapter, merged))
      .then(
        () => resolvers.forEach((r) => r.resolve()),
        (err) => resolvers.forEach((r) => r.reject(err))
      )
      .finally(() => {
        // Clean up queue entry when no newer work has been enqueued
        if (this.chatQueues.get(batchKey) === settled) {
          this.chatQueues.delete(batchKey)
        }
      })
    // Log errors but keep the queue chain intact
    const settled = current.catch((err) => {
      const errMsg = err instanceof Error ? err.message : String(err)
      logger.error('Channel message processing failed', { batchKey, error: errMsg })

      // Best-effort: notify the user with a generic message (no internal details)
      try {
        const adapter = batch.adapter
        const chatId = merged.chatId
        if (adapter && chatId) {
          adapter
            .sendMessage(chatId, '⚠️ An error occurred while processing your message. Please try again later.')
            .catch((sendErr) => {
              logger.debug('Failed to send error notification to channel', {
                chatId,
                error: sendErr instanceof Error ? sendErr.message : String(sendErr)
              })
            })
        }
      } catch {
        // Do not let error notification break the queue
      }
    })
    this.chatQueues.set(batchKey, settled)
  }

  private mergeMessages(messages: ChannelMessageEvent[]): ChannelMessageEvent {
    if (messages.length === 1) return messages[0]

    const first = messages[0]
    const mergedText = messages
      .map((m) => m.text)
      .filter(Boolean)
      .join('\n')
    const mergedImages = messages.flatMap((m) => m.images ?? [])
    const mergedFiles = messages.flatMap((m) => m.files ?? [])

    return {
      chatId: first.chatId,
      userId: first.userId,
      userName: first.userName,
      text: mergedText,
      ...(mergedImages.length > 0 ? { images: mergedImages } : {}),
      ...(mergedFiles.length > 0 ? { files: mergedFiles } : {})
    }
  }

  private async processIncoming(adapter: ChannelAdapter, message: ChannelMessageEvent): Promise<void> {
    const { agentId } = adapter
    const isWechat = isWechatChannel(adapter.channelType)
    let liveRequestId = ''
    let liveSession: GetAgentSessionResponse | null = null
    let liveTurnSettled = false

    try {
      const session = await this.resolveSession(agentId, adapter.channelId, adapter.channelType, message.chatId)
      if (!session) {
        logger.error('Failed to resolve session', { agentId })
        return
      }
      liveSession = session

      // Apply channel-level permission mode override on every message (not just session creation).
      // This ensures changes to the channel's permission_mode take effect immediately,
      // even for sessions created before the setting was changed.
      await this.applyChannelPermissionMode(session, adapter.channelId)

      const workDir = session.accessible_paths[0]

      // Save images to agent workspace so the agent can read them via the Read tool
      let imagePaths: string[] = []
      if (message.images && message.images.length > 0 && workDir) {
        try {
          imagePaths = await this.persistImages(workDir, message.images)
          logger.info('Persisted channel images to workspace', {
            agentId,
            count: imagePaths.length,
            dir: path.join(workDir, '.cherry-studio', 'channel-images')
          })
        } catch (error) {
          logger.warn('Failed to persist channel images', {
            agentId,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }

      // Save files to agent workspace so the agent can read them via the Read tool
      let filePaths: string[] = []
      if (message.files && message.files.length > 0 && workDir) {
        try {
          filePaths = await this.persistFiles(workDir, message.files)
          logger.info('Persisted channel files to workspace', {
            agentId,
            count: filePaths.length,
            dir: path.join(workDir, '.cherry-studio', 'channel-files')
          })
        } catch (error) {
          logger.warn('Failed to persist channel files', {
            agentId,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }

      // Build text with attachment file paths appended so the agent knows where they are saved
      let textWithAttachments = message.text
      if (imagePaths.length > 0) {
        textWithAttachments += `\n\n[Attached images saved to workspace]\n${imagePaths.map((p) => `- ${p}`).join('\n')}`
      }
      if (filePaths.length > 0) {
        textWithAttachments += `\n\n[Attached files saved to workspace]\n${filePaths.map((p) => `- ${p}`).join('\n')}`
      }

      // Wrap untrusted channel input with security boundary markers
      const securedContent = wrapExternalContent(textWithAttachments, {
        chatId: message.chatId,
        userId: message.userId,
        userName: message.userName,
        channelType: adapter.channelType
      })

      // Build display text: append filenames so the user can see them in the UI
      let displayText = message.text
      if (message.files && message.files.length > 0) {
        const names = message.files.map((f) => `📎 ${f.filename}`).join('\n')
        displayText = displayText ? `${displayText}\n${names}` : names
      }

      // Snapshot subscriber state ONCE — this single check drives:
      // 1. Whether user-message is published to the renderer
      // 2. The persist flag (renderer persistence vs headless persistence)
      // 3. Whether stream chunks / complete events are forwarded
      // Checking once eliminates the race where subscribe() IPC completes
      // between the user-message publish and the persist decision.
      // WeChat history belongs to main even when the renderer subscribes. Live
      // events are still broadcast (mainPersisted) so the UI can render the turn
      // without persisting it; main remains the single writer.
      const rendererIsWatching = !isWechatChannel(adapter.channelType) && sessionStreamBus.hasSubscribers(session.id)

      if (isWechat) {
        liveRequestId = randomUUID()
        broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-started', requestId: liveRequestId })
        broadcastSessionStreamEvent({
          sessionId: session.id,
          agentId: session.agent_id,
          requestId: liveRequestId,
          type: 'user-message',
          mainPersisted: true,
          userMessage: {
            chatId: message.chatId,
            userId: message.userId,
            userName: message.userName,
            text: displayText,
            images: message.images
          }
        })
      }

      if (rendererIsWatching) {
        sessionStreamBus.publish(session.id, {
          sessionId: session.id,
          agentId: session.agent_id,
          type: 'user-message',
          userMessage: {
            chatId: message.chatId,
            userId: message.userId,
            userName: message.userName,
            text: displayText,
            images: message.images
          }
        })
      }

      const abortController = new AbortController()
      this.activeAbortControllers.set(session.id, abortController)

      // Show typing indicator immediately and keep refreshing every 4s
      adapter.sendTypingIndicator(message.chatId).catch(() => {})
      const typingInterval = setInterval(
        () => adapter.sendTypingIndicator(message.chatId).catch(() => {}),
        TYPING_INTERVAL_MS
      )

      try {
        const responseText = await this.collectStreamResponse(
          session,
          securedContent,
          abortController,
          adapter,
          message.chatId,
          displayText,
          message.images,
          rendererIsWatching,
          liveRequestId
        )
        liveTurnSettled = true

        if (responseText) {
          // Sanitize output to prevent accidental secret leakage through channels
          const { text: sanitizedText } = sanitizeChannelOutput(responseText)
          const finalized = await adapter.onStreamComplete(message.chatId, sanitizedText).catch(() => false)
          if (!finalized) {
            await this.sendChunked(adapter, message.chatId, sanitizedText)
          }
        }
      } catch (streamError) {
        if (isWechatChannel(adapter.channelType) && isWechatSessionBusy(streamError)) {
          if (liveRequestId) {
            broadcastSessionStreamEvent({
              sessionId: session.id,
              agentId: session.agent_id,
              requestId: liveRequestId,
              type: 'cancelled',
              mainPersisted: true
            })
          }
          await adapter.sendMessage(message.chatId, WECHAT_BUSY_REPLY)
          return
        }
        // Notify adapter of the error so it can update streaming UI
        adapter
          .onStreamError(message.chatId, streamError instanceof Error ? streamError.message : String(streamError))
          .catch(() => {})
        throw streamError
      } finally {
        this.activeAbortControllers.delete(session.id)
        clearInterval(typingInterval)
      }
    } catch (error) {
      if (liveRequestId && liveSession && !liveTurnSettled) {
        broadcastSessionStreamEvent({
          sessionId: liveSession.id,
          agentId: liveSession.agent_id,
          requestId: liveRequestId,
          type: 'error',
          mainPersisted: true,
          error: { message: error instanceof Error ? error.message : String(error) }
        })
      }
      logger.error('Error handling incoming message', {
        agentId,
        chatId: message.chatId,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  async handleCommand(adapter: ChannelAdapter, command: ChannelCommandEvent): Promise<void> {
    const { agentId } = adapter
    try {
      switch (command.command) {
        case 'new': {
          const agent = await agentService.getAgent(agentId)
          const channelRow = await channelService.getChannel(adapter.channelId)
          const permMode = channelRow?.permissionMode as PermissionMode | undefined
          const previousSession = isWechatChannel(adapter.channelType)
            ? await this.findExistingSession(agentId, adapter.channelId, adapter.channelType, command.chatId, channelRow?.sessionId)
            : null
          const binding = isWechatChannel(adapter.channelType)
            ? buildWechatSessionBinding(getDataPath(), adapter.channelId, command.chatId, previousSession ?? undefined)
            : undefined

          const newSession = await sessionService.createSession(agentId, {
            ...(binding ? { accessible_paths: binding.accessible_paths } : {}),
            ...(agent?.configuration || binding
              ? {
                  configuration: {
                    ...agent?.configuration,
                    ...(binding ? {
                      selected_workspace_path: (binding.configuration as Record<string, unknown>).selected_workspace_path,
                      wechat_channel: (binding.configuration as Record<string, unknown>).wechat_channel
                    } : {}),
                    ...(permMode ? { permission_mode: permMode } : {})
                  }
                }
              : {})
          })
          if (newSession) {
            if (isWechatChannel(adapter.channelType)) {
              await this.wechatSessionQueue.run(() => this.persistWechatActivation(newSession, adapter.channelId, command.chatId))
            } else {
              await channelService.updateChannel(adapter.channelId, { sessionId: newSession.id })
              const trackerKey = `${agentId}:${adapter.channelId}:${command.chatId}`
              this.sessionTracker.set(trackerKey, newSession.id)
              this.evictSessionTracker()
            }
            broadcastSessionChanged(agentId, newSession.id, true, { reason: 'metadata' })
            await adapter.sendMessage(command.chatId, 'New session created.')
          }
          break
        }
        case 'compact': {
          const session = await this.resolveSession(agentId, adapter.channelId, adapter.channelType, command.chatId)
          if (!session) {
            await adapter.sendMessage(command.chatId, 'No active session.')
            return
          }
          const abortController = new AbortController()
          adapter.sendTypingIndicator(command.chatId).catch(() => {})
          const typingInterval = setInterval(
            () => adapter.sendTypingIndicator(command.chatId).catch(() => {}),
            TYPING_INTERVAL_MS
          )
          try {
            const response = await this.collectStreamResponse(
              session,
              '/compact',
              abortController,
              adapter,
              command.chatId
            )
            await adapter.sendMessage(command.chatId, response || 'Session compacted.')
          } finally {
            clearInterval(typingInterval)
          }
          break
        }
        case 'help': {
          const agent = await agentService.getAgent(agentId)
          const name = agent?.name ?? 'VectcutClaw'
          const description = agent?.description ?? ''
          const helpText = [
            `*${name}*`,
            description ? `_${description}_` : '',
            '',
            'Available commands:',
            ...SLASH_COMMANDS.map((cmd) => `/${cmd.name} - ${cmd.description}`)
          ]
            .filter(Boolean)
            .join('\n')
          await adapter.sendMessage(command.chatId, helpText)
          break
        }
        case 'whoami': {
          await adapter.sendMessage(
            command.chatId,
            [
              `Current chat ID: \`${command.chatId}\``,
              '',
              'Add this value to `allow_ids` in settings to receive notifications.'
            ].join('\n')
          )
          break
        }
      }
    } catch (error) {
      if (isWechatChannel(adapter.channelType) && isWechatSessionBusy(error)) {
        await adapter.sendMessage(command.chatId, WECHAT_BUSY_REPLY).catch(() => {})
        return
      }
      logger.error('Error handling command', {
        agentId,
        command: command.command,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  /**
   * Look up the channel's current permission_mode from the agent config and
   * override the session's configuration in-place. This ensures that changes
   * to the channel permission mode take effect immediately — even for sessions
   * that were created before the setting was changed.
   */
  private async applyChannelPermissionMode(session: GetAgentSessionResponse, channelId: string): Promise<void> {
    const channel = await channelService.getChannel(channelId)
    if (channel?.permissionMode && session.configuration) {
      session.configuration = {
        ...session.configuration,
        permission_mode: channel.permissionMode as PermissionMode
      }
    }
  }

  /** Evict oldest session tracker entries when the map exceeds the size limit. */
  private evictSessionTracker(): void {
    if (this.sessionTracker.size <= SESSION_TRACKER_MAX_SIZE) return
    const excess = this.sessionTracker.size - SESSION_TRACKER_MAX_SIZE
    const iter = this.sessionTracker.keys()
    for (let i = 0; i < excess; i++) {
      const { value } = iter.next()
      if (value) this.sessionTracker.delete(value)
    }
  }

  /** Clear session tracking for an agent (used when agent is deleted/updated) */
  clearSessionTracker(agentId: string): void {
    for (const key of this.sessionTracker.keys()) {
      if (key.startsWith(`${agentId}:`)) {
        this.sessionTracker.delete(key)
      }
    }
    for (const [key, batch] of this.pendingBatches.entries()) {
      if (key.startsWith(`${agentId}:`)) {
        clearTimeout(batch.timer)
        this.pendingBatches.delete(key)
      }
    }
    for (const key of this.chatQueues.keys()) {
      if (key.startsWith(`${agentId}:`)) {
        this.chatQueues.delete(key)
      }
    }
  }

  /** Abort an active stream for the given session. Returns true if aborted. */
  abortSession(sessionId: string): boolean {
    const controller = this.activeAbortControllers.get(sessionId)
    if (controller) {
      controller.abort()
      return true
    }
    return false
  }

  /** Desktop callers must await activation before sending a turn to this session. */
  public activateWechatSession(session: GetAgentSessionResponse): Promise<GetAgentSessionResponse> {
    return this.wechatSessionQueue.run(async () => {
      const binding = (session.configuration as Record<string, unknown> | undefined)?.wechat_channel as
        | { channelId?: unknown; chatId?: unknown } | undefined
      if (!session.id || !session.agent_id || typeof binding?.channelId !== 'string' || !binding.channelId.trim()
        || typeof binding.chatId !== 'string' || !binding.chatId.trim()) {
        throw new Error('Invalid WeChat session binding')
      }
      const channel = await channelService.getChannel(binding.channelId)
      if (!channel || channel.id !== binding.channelId || channel.type !== 'wechat' || channel.agentId !== session.agent_id) {
        throw new Error('WeChat channel does not belong to session agent')
      }
      const persisted = await sessionService.getSession(session.agent_id, session.id)
      if (!persisted || persisted.agent_id !== session.agent_id
        || !matchesWechatSession(persisted, binding.channelId, binding.chatId)) {
        throw new Error('WeChat session chat binding does not match persisted session')
      }
      const activated = await this.persistWechatActivation(persisted, binding.channelId, binding.chatId)
      Object.assign(session, activated)
      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'metadata' })
      return activated
    })
  }

  private async persistWechatActivation(
    session: GetAgentSessionResponse, channelId: string, chatId: string
  ): Promise<GetAgentSessionResponse> {
    const { sessions } = await sessionService.listSessions(session.agent_id)
    const previousActiveAt = sessions.filter((item) => matchesWechatSession(item, channelId, chatId))
      .reduce((latest, item) => Math.max(latest, getWechatActiveAt(item)), getWechatActiveAt(session))
    const activeAt = Math.max(Date.now(), previousActiveAt + 1)
    if (!Number.isSafeInteger(activeAt)) throw new Error('Invalid WeChat activation timestamp')
    const binding = buildWechatSessionBinding(getDataPath(), channelId, chatId, session)
    binding.configuration = { ...binding.configuration, wechat_active_at: activeAt } as GetAgentSessionResponse['configuration']
    const updated = await sessionService.updateSession(session.agent_id, session.id, binding)
    if (!updated) throw new Error('Failed to persist WeChat session activation')
    // Per-chat configuration is authoritative; the channel pointer is only a compatibility hint.
    Object.assign(session, updated, binding)
    this.sessionTracker.set(`${session.agent_id}:${channelId}:${chatId}`, session.id)
    this.evictSessionTracker()
    await channelService.updateChannel(channelId, { sessionId: session.id }).catch((error) => {
      logger.warn('Failed to update WeChat channel compatibility pointer', { channelId, error: error as Error })
    })
    return session
  }

  private async resolveSession(
    agentId: string,
    channelId: string,
    channelType: string,
    chatId: string
  ): Promise<GetAgentSessionResponse | null> {
    const trackerKey = `${agentId}:${channelId}:${chatId}`

    // Coalesce concurrent resolutions for the same chat to avoid duplicate sessions
    const pending = this.pendingResolutions.get(trackerKey)
    if (pending) return pending

    const resolve = () => this.doResolveSession(agentId, channelId, channelType, chatId, trackerKey)
    const resolution = isWechatChannel(channelType) ? this.wechatSessionQueue.run(resolve) : resolve()
    this.pendingResolutions.set(trackerKey, resolution)
    try {
      return await resolution
    } finally {
      this.pendingResolutions.delete(trackerKey)
    }
  }

  private async findExistingSession(
    agentId: string,
    channelId: string,
    channelType: string,
    chatId: string,
    channelSessionId?: string | null
  ): Promise<GetAgentSessionResponse | null> {
    const trackerKey = `${agentId}:${channelId}:${chatId}`
    const accepts = (session: GetAgentSessionResponse) => !isWechatChannel(channelType)
      || matchesWechatSession(session, channelId, chatId)
    const trackedId = this.sessionTracker.get(trackerKey)
    if (trackedId) {
      const session = await sessionService.getSession(agentId, trackedId)
      if (session && accepts(session)) return session
      this.sessionTracker.delete(trackerKey)
    }
    // The channel pointer may be stale or belong to another chat. Persisted activation wins.
    if (isWechatChannel(channelType)) {
      const { sessions } = await sessionService.listSessions(agentId)
      const candidates = sessions.filter((session) => matchesWechatSession(session, channelId, chatId)).sort(compareWechatSessions)
      for (const match of candidates) {
        const session = await sessionService.getSession(agentId, match.id)
        if (session && matchesWechatSession(session, channelId, chatId)) return session
      }
    }
    if (channelSessionId) {
      const session = await sessionService.getSession(agentId, channelSessionId)
      if (session && accepts(session)) return session
    }
    return null
  }

  private async doResolveSession(
    agentId: string,
    channelId: string,
    channelType: string,
    chatId: string,
    trackerKey: string
  ): Promise<GetAgentSessionResponse | null> {
    const channelRow = await channelService.getChannel(channelId)
    const existingSession = await this.findExistingSession(agentId, channelId, channelType, chatId, channelRow?.sessionId)
    if (existingSession) {
      if (isWechatChannel(channelType)) {
        const binding = buildWechatSessionBinding(getDataPath(), channelId, chatId, existingSession)
        if (JSON.stringify(binding.accessible_paths) !== JSON.stringify(existingSession.accessible_paths)
          || JSON.stringify(binding.configuration) !== JSON.stringify(existingSession.configuration)) {
          const updated = await sessionService.updateSession(agentId, existingSession.id, binding)
          if (!updated) throw new Error('Failed to persist WeChat session binding')
          Object.assign(existingSession, binding)
        }
      }
      if (isWechatChannel(channelType) && !getWechatActiveAt(existingSession)) {
        return this.persistWechatActivation(existingSession, channelId, chatId)
      }
      if (channelRow && channelRow.sessionId !== existingSession.id) {
        const update = channelService.updateChannel(channelId, { sessionId: existingSession.id })
        if (isWechatChannel(channelType)) await update
        else void update.catch(() => {})
      }
      this.sessionTracker.set(trackerKey, existingSession.id)
      this.evictSessionTracker()
      return existingSession
    }

    // No existing session found — create a new one
    logger.info('No existing session for channel, creating new session', {
      agentId,
      channelId,
      channelSessionId: channelRow?.sessionId ?? null,
      trackerKey
    })
    const agent = await agentService.getAgent(agentId)
    const channelPermissionMode = channelRow?.permissionMode as PermissionMode | undefined
    const binding = isWechatChannel(channelType)
      ? buildWechatSessionBinding(getDataPath(), channelId, chatId)
      : undefined

    const newSession = await sessionService.createSession(agentId, {
      ...(binding ? { accessible_paths: binding.accessible_paths } : {}),
      ...(agent?.configuration || binding
        ? {
            configuration: {
              ...agent?.configuration,
              ...binding?.configuration,
              ...(channelPermissionMode ? { permission_mode: channelPermissionMode } : {})
            }
          }
        : {})
    })
    if (newSession) {
      if (isWechatChannel(channelType)) return this.persistWechatActivation(newSession, channelId, chatId)
      // Link channel to the new session
      await channelService.updateChannel(channelId, { sessionId: newSession.id })
      this.sessionTracker.set(trackerKey, newSession.id)
      this.evictSessionTracker()
      return newSession
    }

    return null
  }

  private async collectStreamResponse(
    session: GetAgentSessionResponse,
    content: string,
    abortController: AbortController,
    adapter: ChannelAdapter,
    chatId: string,
    displayContent?: string,
    images?: ImageAttachment[],
    rendererIsWatching: boolean = false,
    liveRequestId: string = ''
  ): Promise<string> {
    const wechatLive = isWechatChannel(adapter.channelType)
    rendererIsWatching = rendererIsWatching && !wechatLive
    // Use the pre-computed rendererIsWatching flag from processIncoming.
    // When renderer is watching: persist=false (renderer handles rich block persistence),
    //   stream chunks and events are forwarded to the renderer via the bus.
    // When renderer is NOT watching: persist=true (main persists via persistHeadlessExchange),
    //   stream events are NOT forwarded (no subscriber or subscriber arrived late).
    // WeChat live display is the exception: main persists, but chunks are still
    // broadcast (mainPersisted) so the renderer can render without persisting.
    const requestId = liveRequestId || randomUUID()
    const { stream, historyPersisted } = await sessionMessageService.createSessionMessage(
      session,
      { content },
      abortController,
      { persist: !rendererIsWatching, displayContent, images }
    )

    const reader = stream.getReader()
    let completedText = '' // text from finished blocks/turns
    let currentBlockText = '' // cumulative text within the current block

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        // Only forward chunks to renderer when it was confirmed watching at stream start.
        // This prevents late-subscribing renderers from receiving partial chunks
        // while main process is also persisting (which would cause duplicates).
        if (rendererIsWatching) {
          sessionStreamBus.publish(session.id, {
            sessionId: session.id,
            agentId: session.agent_id,
            requestId,
            type: 'chunk',
            chunk: value
          })
        } else if (wechatLive) {
          broadcastSessionStreamEvent({
            sessionId: session.id,
            agentId: session.agent_id,
            requestId,
            type: 'chunk',
            chunk: value,
            mainPersisted: true
          })
        }

        // Skip user message echoes — only accumulate assistant text for the channel reply
        const rawType = (value as any).providerMetadata?.raw?.type
        if (rawType === 'user') continue

        switch (value.type) {
          case 'text-delta':
            // PI emits incremental text; adapters receive the accumulated reply.
            if (value.text) {
              currentBlockText += value.text
              // Notify adapter of text update — adapter owns its own throttle/flush
              const fullText = completedText + currentBlockText
              adapter.onTextUpdate(chatId, fullText).catch(() => {})
            }
            break
          case 'text-end':
            // Block finished — commit current block text and reset for next turn
            if (currentBlockText) {
              completedText += currentBlockText + '\n\n'
              currentBlockText = ''
            }
            break
        }
      }

      if (rendererIsWatching) {
        // Rendering and channel delivery never wait for history writes.
        sessionStreamBus.publish(session.id, {
          sessionId: session.id,
          agentId: session.agent_id,
            requestId,
          type: 'complete'
        })
      } else if (wechatLive) {
        broadcastSessionStreamEvent({
          sessionId: session.id,
          agentId: session.agent_id,
          requestId,
          type: 'complete',
          mainPersisted: true
        })
      }
      void historyPersisted?.then((result) => {
        if (result?.assistantMessage) {
          broadcastSessionChanged(session.agent_id, session.id, !rendererIsWatching, { reason: 'turn-completed', requestId, outcome: abortController.signal.aborted ? 'cancelled' : 'success' })
        }
      }).catch((error) => logger.error('Background channel history persistence failed', error as Error))

      // Trim trailing separator
      return (completedText + currentBlockText).replace(/\n+$/, '')
    } catch (error) {
      broadcastSessionChanged(session.agent_id, session.id, !rendererIsWatching, {
        reason: 'turn-completed', requestId, outcome: abortController.signal.aborted ? 'cancelled' : 'error'
      })
      if (rendererIsWatching) {
        sessionStreamBus.publish(session.id, {
          sessionId: session.id,
          agentId: session.agent_id,
            requestId,
          type: 'error',
          error: { message: error instanceof Error ? error.message : String(error) }
        })
      }
      throw error
    }
  }

  private async sendChunked(adapter: ChannelAdapter, chatId: string, text: string): Promise<void> {
    if (text.length <= MAX_MESSAGE_LENGTH) {
      await adapter.sendMessage(chatId, text)
      return
    }

    const chunks = splitMessage(text, MAX_MESSAGE_LENGTH)
    for (const chunk of chunks) {
      await adapter.sendMessage(chatId, chunk)
    }
  }

  /**
   * Save images to the agent's workspace so the agent can read them via the Read tool.
   * Returns the list of absolute file paths written.
   */
  private async persistImages(workDir: string, images: ImageAttachment[]): Promise<string[]> {
    const dir = path.join(workDir, '.cherry-studio', 'channel-images')
    await fs.mkdir(dir, { recursive: true })

    const paths: string[] = []
    for (const img of images) {
      const ext = img.media_type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
      const filename = `${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`
      const filePath = path.join(dir, filename)
      await fs.writeFile(filePath, Buffer.from(img.data, 'base64'))
      paths.push(filePath)
    }

    return paths
  }

  /**
   * Save files to the agent's workspace so the agent can read them via the Read tool.
   * Returns the list of absolute file paths written.
   */
  private async persistFiles(workDir: string, files: FileAttachment[]): Promise<string[]> {
    const dir = path.join(workDir, '.cherry-studio', 'channel-files')
    await fs.mkdir(dir, { recursive: true })

    const paths: string[] = []
    for (const file of files) {
      // Prefix with timestamp to avoid collisions, preserve original filename for readability
      const safeName = file.filename.replace(/[/\\:*?"<>|]/g, '_')
      const filename = `${Date.now()}-${safeName}`
      const filePath = path.join(dir, filename)
      await fs.writeFile(filePath, Buffer.from(file.data, 'base64'))
      paths.push(filePath)
    }

    return paths
  }
}

export const channelMessageHandler = ChannelMessageHandler.getInstance()
