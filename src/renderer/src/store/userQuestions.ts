import { isAskUserQuestionTool } from '@shared/userInteraction'
/**
 * @deprecated Scheduled for removal in v2.0.0
 * --------------------------------------------------------------------------
 * ⚠️ NOTICE: V2 DATA&UI REFACTORING (by 0xfullex)
 * --------------------------------------------------------------------------
 * STOP: Feature PRs affecting this file are currently BLOCKED.
 * Only critical bug fixes are accepted during this migration phase.
 *
 * This file is being refactored to v2 standards.
 * Any non-critical changes will conflict with the ongoing work.
 *
 * 🔗 Context & Status:
 * - Contribution Hold: https://github.com/CherryHQ/cherry-studio/issues/10954
 * - v2 Refactor PR   : https://github.com/CherryHQ/cherry-studio/pull/10162
 * --------------------------------------------------------------------------
 */
import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'

export type UserQuestionRequestPayload = {
  requestId: string
  toolName: string
  toolId: string
  toolCallId: string
  // 同一次工具调用在渲染端的其它 ID（如 pi 流式合成 ID `pi_tool_...`）。
  // 工具块持有的是合成 ID，问题请求持有的是命名空间 ID，靠别名才能精确配对。
  toolCallIdAliases?: string[]
  description?: string
  input: Record<string, unknown>
  inputPreview: string
  createdAt: number
}

export type UserQuestionResultPayload = {
  requestId: string
  status: 'answered' | 'cancelled'
  message?: string
  reason: 'response' | 'aborted' | 'no-window'
  toolCallId?: string
  updatedInput?: Record<string, unknown>
}

export type UserQuestionStatus = 'pending' | 'submitting' | 'invoking'

export type UserQuestionEntry = UserQuestionRequestPayload & {
  status: UserQuestionStatus
  resolvedInput?: Record<string, unknown>
}

export interface UserQuestionsState {
  requests: Record<string, UserQuestionEntry>
  resolvedInputs: Record<string, Record<string, unknown>>
}

const ACTIVE_QUESTION_STATUSES: UserQuestionStatus[] = ['pending', 'submitting', 'invoking']

const initialState: UserQuestionsState = {
  requests: {},
  resolvedInputs: {}
}

const userQuestionsSlice = createSlice({
  name: 'userQuestions',
  initialState,
  reducers: {
    requestReceived: (state, action: PayloadAction<UserQuestionRequestPayload>) => {
      const payload = action.payload
      state.requests[payload.requestId] = {
        ...payload,
        status: 'pending'
      }
    },
    submissionSent: (state, action: PayloadAction<{ requestId: string }>) => {
      const { requestId } = action.payload
      const entry = state.requests[requestId]
      if (!entry) return

      entry.status = 'submitting'
    },
    submissionFailed: (state, action: PayloadAction<{ requestId: string }>) => {
      const entry = state.requests[action.payload.requestId]
      if (!entry) return
      entry.status = 'pending'
    },
    requestResolved: (state, action: PayloadAction<UserQuestionResultPayload>) => {
      const { requestId, status, updatedInput } = action.payload
      const entry = state.requests[requestId]

      if (!entry) return

      if (status === 'answered') {
        entry.status = 'invoking'
        entry.resolvedInput = updatedInput
        if (updatedInput && entry.toolCallId) {
          state.resolvedInputs[entry.toolCallId] = updatedInput
        }
      } else {
        delete state.requests[requestId]
      }
    },
    removeByToolCallId: (state, action: PayloadAction<{ toolCallId: string }>) => {
      const { toolCallId } = action.payload

      const idsToRemove = new Set<string>([toolCallId])
      for (const entry of Object.values(state.requests)) {
        const matches = entry.toolCallId === toolCallId || entry.toolCallIdAliases?.includes(toolCallId)
        if (!matches) continue

        delete state.requests[entry.requestId]
        idsToRemove.add(entry.toolCallId)
        entry.toolCallIdAliases?.forEach((alias) => idsToRemove.add(alias))
      }
      idsToRemove.forEach((id) => delete state.resolvedInputs[id])
    },
    clearAll: (state) => {
      state.requests = {}
      state.resolvedInputs = {}
    },
    clearPending: (state) => {
      for (const [key, entry] of Object.entries(state.requests)) {
        if (entry.status === 'pending' || entry.status === 'submitting') {
          delete state.requests[key]
        }
      }
    }
  }
})

export const userQuestionsActions = userQuestionsSlice.actions

export const selectActiveQuestion = (state: UserQuestionsState): UserQuestionEntry | null => {
  const activeEntries = Object.values(state.requests).filter((entry) => ACTIVE_QUESTION_STATUSES.includes(entry.status))

  if (activeEntries.length === 0) return null

  activeEntries.sort((a, b) => a.createdAt - b.createdAt)
  return activeEntries[0]
}

const entryMatchesToolCallId = (entry: UserQuestionEntry, toolCallId: string): boolean =>
  entry.toolCallId === toolCallId || (entry.toolCallIdAliases?.includes(toolCallId) ?? false)

export const selectPendingQuestion = (
  state: UserQuestionsState,
  toolCallId: string
): UserQuestionEntry | undefined => {
  const statusPriority: Record<UserQuestionStatus, number> = {
    pending: 0,
    'submitting': 1,
    invoking: 3
  }

  const activeEntries = Object.values(state.requests)
    .filter((entry) => entryMatchesToolCallId(entry, toolCallId))
    .filter((entry) => ACTIVE_QUESTION_STATUSES.includes(entry.status))

  if (activeEntries.length === 0) return undefined

  activeEntries.sort((a, b) => {
    const priorityDiff = statusPriority[a.status] - statusPriority[b.status]
    if (priorityDiff !== 0) return priorityDiff
    return b.createdAt - a.createdAt
  })

  return activeEntries[0]
}

export const selectUniqueActiveQuestionByToolName = (
  state: UserQuestionsState,
  toolName: string
): UserQuestionEntry | undefined => {
  const activeEntries = Object.values(state.requests)
    .filter((entry) => (entry.toolName === toolName || (isAskUserQuestionTool(toolName) && isAskUserQuestionTool(entry.toolName))))
    .filter((entry) => ACTIVE_QUESTION_STATUSES.includes(entry.status))

  if (activeEntries.length !== 1) return undefined

  return activeEntries[0]
}

export default userQuestionsSlice.reducer
