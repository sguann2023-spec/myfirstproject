// Agent-agnostic streaming interface
// This interface should be implemented by all agent services

import type { EventEmitter } from 'node:events'

import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { GetAgentSessionResponse } from '@types'
import type { TextStreamPart } from 'ai'

// Generic agent stream event that works with any agent type
export interface AgentStreamEvent {
  type: 'chunk' | 'turn-checkpoint' | 'stream-finished' | 'error' | 'complete' | 'cancelled'
  chunk?: TextStreamPart<any> // Standard AI SDK chunk for UI consumption
  error?: Error
}

// Agent stream interface that all agents should implement
export interface AgentStream extends EventEmitter {
  emit(event: 'data', data: AgentStreamEvent): boolean
  on(event: 'data', listener: (data: AgentStreamEvent) => void): this
  once(event: 'data', listener: (data: AgentStreamEvent) => void): this
  /** SDK session_id captured from the init message, used for resume. */
  sdkSessionId?: string
  /** Resolves after the provider runtime and its tool clients have stopped. */
  runtimeFinished?: Promise<void>
}

export interface AgentThinkingOptions {
  effort?: Options['effort']
  thinking?: Options['thinking']
  /** Gateway model selection; deliberately separate from SDK effort enums. */
  thinkingLevel?: string
}

export interface AgentInvocationIds {
  turnId: string
  traceId: string
  userMessageId: string
  assistantMessageId: string
}

export interface AgentPersistenceHooks {
  desktopVideoAudioReview?: boolean
  onQuestionReceived?: (question: {
    toolName: string
    toolCallId: string
    rawToolCallId?: string
    aliases: readonly string[]
    input: Record<string, unknown>
  }, signal: AbortSignal) => void | Promise<void>
}

// Base agent service interface
export interface AgentServiceInterface {
  invoke(
    prompt: string,
    session: GetAgentSessionResponse,
    abortController: AbortController,
    lastAgentSessionId?: string,
    thinkingOptions?: AgentThinkingOptions,
    modelOverride?: string,
    images?: Array<{ data: string; media_type: string }>,
    invocationIds?: AgentInvocationIds,
    persistenceHooks?: AgentPersistenceHooks
  ): Promise<AgentStream>
}
