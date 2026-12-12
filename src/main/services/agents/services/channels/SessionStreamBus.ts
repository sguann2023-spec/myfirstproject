import { EventEmitter } from 'node:events'

import type { TextStreamPart } from 'ai'

export type SessionStreamChunk = {
  sessionId: string
  agentId: string
  requestId?: string
  type: 'started' | 'user-message' | 'chunk' | 'stream-finished' | 'complete' | 'error' | 'cancelled' | 'delivery-error'
  chunk?: TextStreamPart<Record<string, any>>
  userMessage?: {
    chatId: string
    userId: string
    userName: string
    text: string
    images?: Array<{ data: string; media_type: string }>
  }
  /** delivery-error is non-terminal and may arrive after complete; keep it visible by requestId. */
  error?: { message: string; code?: string }
  /** WeChat live display: main owns persistence; renderer must render without persisting. */
  mainPersisted?: boolean
}

class SessionStreamBus extends EventEmitter {
  private static instance: SessionStreamBus | null = null

  static getInstance(): SessionStreamBus {
    if (!SessionStreamBus.instance) {
      SessionStreamBus.instance = new SessionStreamBus()
    }
    return SessionStreamBus.instance
  }

  publish(sessionId: string, event: SessionStreamChunk): void {
    this.emit(sessionId, event)
  }

  subscribe(sessionId: string, listener: (event: SessionStreamChunk) => void): () => void {
    this.on(sessionId, listener)
    return () => this.removeListener(sessionId, listener)
  }

  hasSubscribers(sessionId: string): boolean {
    return this.listenerCount(sessionId) > 0
  }

  subscriberCount(sessionId: string): number {
    return this.listenerCount(sessionId)
  }

  cleanup(sessionId: string): void {
    this.removeAllListeners(sessionId)
  }
}

export const sessionStreamBus = SessionStreamBus.getInstance()
