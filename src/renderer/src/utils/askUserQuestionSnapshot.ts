import { isAskUserQuestionTool } from '@shared/userInteraction'
import {
  selectPendingQuestion,
  selectUniqueActiveQuestionByToolName,
  type UserQuestionsState
} from '../store/userQuestions'
import type { MCPToolResponse, NormalToolResponse } from '../types'
import { resolveToolArguments } from '@shared/parseToolArguments'

export function restorePendingAskUserQuestion<T extends MCPToolResponse | NormalToolResponse>(
  response: T,
  questionsState: UserQuestionsState
): T {
  if (!isAskUserQuestionTool(response.tool?.name) || ['done', 'error', 'cancelled'].includes(response.status))
    return response
  // Restoration requires an exact call/alias match, never the global tool-name fallback.
  const request =
    selectPendingQuestion(questionsState, response.toolCallId ?? response.id) ??
    selectPendingQuestion(questionsState, response.id)
  if (!request || !['pending', 'submitting'].includes(request.status)) return response
  return {
    ...response,
    status: 'pending',
    arguments: resolveToolArguments(request.input, response.arguments, response.partialArguments)
  }
}

export function preserveAskUserQuestionInput<T extends MCPToolResponse | NormalToolResponse>(
  response: T,
  questionsState: UserQuestionsState
): T {
  if (!isAskUserQuestionTool(response.tool?.name)) return response

  const isTerminal = ['done', 'error', 'cancelled'].includes(response.status)
  const request =
    selectPendingQuestion(questionsState, response.toolCallId ?? response.id) ??
    selectPendingQuestion(questionsState, response.id) ??
    (isTerminal ? undefined : selectUniqueActiveQuestionByToolName(questionsState, 'AskUserQuestion'))
  const args = resolveToolArguments(response.arguments, response.partialArguments, request?.input)
  const resolved =
    questionsState.resolvedInputs[response.toolCallId ?? response.id] ??
    questionsState.resolvedInputs[response.id] ??
    request?.resolvedInput
  if (resolved) return { ...response, arguments: { ...args, ...resolved } }
  if (args === response.arguments) return response

  // Copy request-only questions into the durable snapshot before question cleanup.
  return { ...response, arguments: args }
}
