import { randomUUID } from 'node:crypto'

import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import {
  answerError, askUserQuestionInputError, normalizeAskUserQuestionInput, questionId, resolveQuestionOptions, summarizeAnswer,
  type Question, type QuestionAnswer, type VideoAudioReviewPresentation
} from '@shared/askUserQuestion'
import { ipcMain } from 'electron'

import { windowService } from '../../../WindowService'
import type { AgentPersistenceHooks } from '../../interfaces/AgentStreamInterface'
import { resolveMcpProgressCallIds } from './harness/mcp-progress-call-id-map'

const logger = loggerService.withContext('UserQuestions')

type PendingQuestion = {
  input: Record<string, unknown>
  toolCallId: string
  reviewSender?: Electron.WebContents
  resolve: (input: Record<string, unknown>) => void
  reject: (error: Error) => void
  dispose: () => void
}
const pendingQuestions = new Map<string, PendingQuestion>()
let registered = false

function finishQuestion(requestId: string, input?: Record<string, unknown>, message?: string) {
  const pending = pendingQuestions.get(requestId)
  if (!pending) return
  pendingQuestions.delete(requestId)
  pending.dispose()
  const recipient = pending.reviewSender ?? windowService.getMainWindow()?.webContents
  try {
    if (recipient && !recipient.isDestroyed?.()) recipient.send(IpcChannel.UserQuestion_Result, {
      requestId, toolCallId: pending.toolCallId,
      status: input ? 'answered' : 'cancelled', reason: input ? 'response' : 'aborted',
      updatedInput: input, message
    })
  } catch (error) {
    logger.warn('Unable to deliver user question result', { requestId, error: String(error) })
  }
  if (input) pending.resolve(input)
  else pending.reject(new Error(message || 'User question cancelled'))
}

function registerAnswerHandler() {
  if (registered) return
  registered = true
  ipcMain.handle(IpcChannel.UserQuestion_Response, async (_event, payload: {
    requestId: string
    updatedInput?: Record<string, unknown>
  }) => {
    const pending = pendingQuestions.get(payload?.requestId)
    if (!pending) return { success: false, error: 'unknown-request' }
    if (pending.reviewSender && _event.sender !== pending.reviewSender) return { success: false, error: 'invalid-sender' }
    const reject = (reason: string) => {
      logger.warn('Rejected user question answer', {
        requestId: payload?.requestId, toolCallId: pending.toolCallId, reason
      })
      return { success: false, error: 'invalid-answers', reason }
    }
    const submitted = payload.updatedInput ?? {}
    const questions = pending.input.questions as Question[]
    const structured = submitted.structuredAnswers as Record<string, QuestionAnswer> | undefined
    if (pending.reviewSender && structured?.confirm?.selectedIds?.length !== 1)
      return reject('missing review confirmation')
    if (!Array.isArray(questions)) return { success: false, error: 'invalid-questions' }
    if (new Set(questions.map(questionId)).size !== questions.length)
      return { success: false, error: 'duplicate-question-id' }
    try {
      if (structured) {
        const unknown = Object.keys(structured).find((id) => !questions.some((q, i) => questionId(q, i) === id))
        if (unknown) return reject(`unknown question id ${unknown}`)
        for (const [i, q] of questions.entries()) {
          const error = answerError(
            q.optionsBy ? { ...q, options: resolveQuestionOptions(q, questions, structured) } : q,
            structured[questionId(q, i)]
          )
          if (error) return reject(`${questionId(q, i)}: ${error}`)
        }
      } else if (questions.some(q => q.type || (q.required !== false &&
        (typeof (submitted.answers as Record<string, unknown>)?.[q.question] !== 'string' ||
          !(submitted.answers as Record<string, string>)[q.question].trim())))) {
        return reject('missing answer text')
      }
    } catch (error) {
      return reject(String(error))
    }
    // The renderer supplies answers, never replacements for the authoritative questions/constraints.
    const answers = structured
      ? Object.fromEntries(questions.map((q, i) => [q.question,
          structured[questionId(q, i)] ? summarizeAnswer(q, structured[questionId(q, i)]) : '']))
      : submitted.answers
    finishQuestion(payload.requestId, { ...pending.input, answers, structuredAnswers: structured })
    return { success: true }
  })
}

/** Wait for a human answer as part of AskUserQuestion execution, not tool authorization. */
export async function askUserQuestion(input: Record<string, unknown>, options: {
  signal?: AbortSignal
  toolName: string
  toolCallId: string
  rawToolCallId?: string
  presentation?: VideoAudioReviewPresentation
  onQuestionReceived?: AgentPersistenceHooks['onQuestionReceived']
}): Promise<Record<string, unknown>> {
  options.signal?.throwIfAborted()
  let expanded = input
  const picker = input.videoModelPicker
  if (picker && typeof picker === 'object' && !Array.isArray(picker)) {
    const { expandVideoModelPicker } = await import('@main/mcpServers/video-generate')
    const questions = await expandVideoModelPicker(picker as import('@main/mcpServers/video-generate').VideoModelPickerParams)
    expanded = { ...input, questions: [...questions, ...(Array.isArray(input.questions) ? input.questions : [])] }
    delete expanded.videoModelPicker
  }
  const normalized = normalizeAskUserQuestionInput(expanded)
  delete normalized.__toolCallId
  const inputError = askUserQuestionInputError(normalized)
  if (inputError) throw new Error(`Invalid AskUserQuestion input: ${inputError}`)
  options.signal?.throwIfAborted()
  const mainWindow = windowService.getMainWindow()
  if (!mainWindow) throw new Error('Unable to ask user: renderer not ready')
  registerAnswerHandler()
  const requestId = randomUUID()
  const aliases = [...new Set((options.rawToolCallId ? resolveMcpProgressCallIds(options.rawToolCallId) : [])
    .filter(id => id && id !== options.toolCallId))]
  if (options.onQuestionReceived) {
    try {
      const signal = options.signal
      let onAbort: (() => void) | undefined
      const saved = Promise.resolve(options.onQuestionReceived({ toolName: options.toolName, toolCallId: options.toolCallId,
        rawToolCallId: options.rawToolCallId, aliases, input: normalized }, signal ?? new AbortController().signal))
      try {
        if (signal) {
          const cancelled = new Promise<never>((_resolve, reject) => {
            onAbort = () => reject(signal.reason)
            signal.addEventListener('abort', onAbort, { once: true })
            if (signal.aborted) onAbort()
          })
          await Promise.race([saved, cancelled])
        } else await saved
      } finally {
        if (onAbort) signal?.removeEventListener('abort', onAbort)
      }
    } catch (error) {
      logger.error('Failed to persist received question', error as Error)
    }
  }
  options.signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const onAbort = () => finishQuestion(requestId, undefined, 'User question cancelled')
    const reviewSender = options.presentation ? mainWindow.webContents : undefined
    pendingQuestions.set(requestId, { input: normalized, toolCallId: options.toolCallId, resolve, reject, reviewSender,
      dispose: () => {
        options.signal?.removeEventListener('abort', onAbort)
        reviewSender?.removeListener('destroyed', onAbort)
      } })
    reviewSender?.once('destroyed', onAbort)
    options.signal?.addEventListener('abort', onAbort, { once: true })
    if (options.signal?.aborted) { onAbort(); return }
    try {
      mainWindow.webContents.send(IpcChannel.UserQuestion_Request, {
        requestId, toolName: options.toolName, toolId: options.toolName,
        toolCallId: options.toolCallId, toolCallIdAliases: aliases, input: normalized,
        inputPreview: JSON.stringify(normalized, null, 2).slice(0, 2000), createdAt: Date.now(),
        ...(options.presentation ? { presentation: options.presentation } : {})
      })
    } catch (error) {
      finishQuestion(requestId, undefined, `Unable to ask user: ${String(error)}`)
    }
  })
}
