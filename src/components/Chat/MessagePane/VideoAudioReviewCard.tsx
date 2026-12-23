import appStore, { useAppSelector } from '@renderer/store'
import {
  type UserQuestionEntry,
  type UserQuestionRequestPayload,
  type UserQuestionResultPayload,
  type UserQuestionsState,
  userQuestionsActions
} from '@renderer/store/userQuestions'
import type { Question, QuestionAnswer, VideoAudioReviewPresentation } from '@shared/askUserQuestion'
import React, { useEffect, useId, useRef, useState } from 'react'

import './VideoAudioReviewCard.css'

type ReviewRequest = UserQuestionRequestPayload & { presentation: VideoAudioReviewPresentation }
type ReviewEntry = UserQuestionEntry & ReviewRequest
const decisions = ['approve', 'revise', 'cancel'] as const
type Decision = (typeof decisions)[number]

function isReviewRequest<T extends UserQuestionRequestPayload>(request: T | undefined): request is T & ReviewRequest {
  const presentation = (request as ReviewRequest | undefined)?.presentation
  return request?.toolName === 'video_audio_review' && presentation?.kind === 'video-audio-review' && !!presentation.sessionId
}

// HomePage routes ordinary AskUserQuestion requests to message cards. Capture only
// video reviews here so a pending card survives switching away from its chat.
const stream = typeof window !== 'undefined' ? window.electronAPI?.cherryChatStream : undefined
if (stream) {
  const offRequest = stream.onQuestionRequest((payload: ReviewRequest) => {
    if (isReviewRequest(payload) && !appStore.getState().userQuestions.requests[payload.requestId]) {
      appStore.dispatch(userQuestionsActions.requestReceived(payload))
    }
  })
  const offResult = stream.onQuestionResult((payload: UserQuestionResultPayload) => {
    const entry = appStore.getState().userQuestions.requests[payload.requestId]
    if (!isReviewRequest(entry)) return
    appStore.dispatch(userQuestionsActions.requestResolved(payload))
    // Unlike ordinary questions, there is no AskUserQuestion tool block to retire an answered review.
    if (payload.status === 'answered') {
      appStore.dispatch(userQuestionsActions.removeByToolCallId({ toolCallId: entry.toolCallId }))
    }
  })
  import.meta.hot?.dispose(() => { offRequest(); offResult() })
}

function audioSrc(source: string): string | undefined {
  if (/^https:\/\//i.test(source)) return source
  const windowsDrive = /^[a-z]:[\\/]/i.test(source)
  const windowsShare = /^\\\\[^\\/]+[\\/][^\\/]+/.test(source)
  if (!windowsDrive && !windowsShare && !source.startsWith('/')) return undefined
  const path = windowsDrive || windowsShare ? source.replace(/\\/g, '/') : source
  const encoded = path.split('/').map((part, index) =>
    windowsDrive && index === 0 ? part : encodeURIComponent(part)
  ).join('/')
  return windowsShare ? `file:${encoded}` : `file://${windowsDrive ? '/' : ''}${encoded}`
}

function ReviewTrack({ label, source, report }: VideoAudioReviewPresentation['tracks'][number]) {
  const [playbackFailed, setPlaybackFailed] = useState(false)
  const playerRef = useRef<HTMLAudioElement>(null)
  const src = audioSrc(source)
  useEffect(() => {
    const player = playerRef.current
    // A detached HTMLMediaElement can continue playing after a switch of conversations.
    return () => { if (player && !player.paused) player.pause() }
  }, [src])
  return (
    <div className="video-audio-review-card__track">
      <h4>{label}</h4>
      {src && (
        <audio
          ref={playerRef}
          aria-label={label}
          src={src}
          controls
          preload="none"
          onError={() => setPlaybackFailed(true)}
        />
      )}
      {(!src || playbackFailed) && <p role="status">无法播放此音轨，请选择调整或取消。</p>}
    </div>
  )
}

function ReviewForm({ request }: { request: ReviewEntry }) {
  const titleId = useId()
  const [decision, setDecision] = useState<Decision>()
  const [revision, setRevision] = useState('')
  const [sendFailed, setSendFailed] = useState(false)
  const { requestId, presentation } = request
  const questions = request.input.questions as Question[] | undefined
  const confirm = questions?.find(({ id }) => id === 'confirm')
  const submitting = request.status === 'submitting'
  const canSubmit = !!decision && !submitting
  const submit = async () => {
    // Read the live entry so another click cannot send before React disables the form.
    if (!decision || !canSubmit || appStore.getState().userQuestions.requests[requestId]?.status !== 'pending') return
    setSendFailed(false)
    appStore.dispatch(userQuestionsActions.submissionSent({ requestId }))
    const answer: QuestionAnswer = { type: 'single_select', selectedIds: [decision] }
    const text = revision.trim()
    if (decision === 'revise' && text) answer.optionInputs = { revise: { type: 'text', text } }
    try {
      const result = await window.api.agentTools.answerQuestion({
        requestId,
        updatedInput: { structuredAnswers: { confirm: answer } }
      })
      if (result?.success) return // Wait for UserQuestion_Result, including when the user chose cancel.
    } catch {
      // An IPC transport failure is retryable while the request is still active.
    }
    if (appStore.getState().userQuestions.requests[requestId]?.status === 'submitting') {
      appStore.dispatch(userQuestionsActions.submissionFailed({ requestId }))
      setSendFailed(true)
    }
  }
  return (
    <form
      className="video-audio-review-card"
      aria-labelledby={titleId}
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      <h3 id={titleId}>{confirm?.header ?? '视频音频审核'}</h3>
      {confirm?.question && <p className="video-audio-review-card__prompt">{confirm.question}</p>}
      {presentation.tracks.map((track, index) => (
        <ReviewTrack key={`${index}:${track.source}`} {...track} />
      ))}
      <fieldset className="video-audio-review-card__choices" disabled={submitting}>
        <legend>审核决定</legend>
        {decisions.map((choice) => {
          const option = confirm?.options?.find(({ id }) => id === choice)
          const fallback = { cancel: '取消', revise: '修改', approve: '确认' }[choice]
          return (
            <label className="video-audio-review-card__choice" key={choice}>
              <input
                type="radio"
                name="decision"
                value={choice}
                checked={decision === choice}
                disabled={submitting}
                onChange={() => setDecision(choice)}
              />
              <span>{option?.label ?? fallback}</span>
            </label>
          )
        })}
        {decision === 'revise' && (
          <label className="video-audio-review-card__revision">
            修改说明（可选）
            <textarea rows={3} maxLength={500} value={revision} onChange={(event) => setRevision(event.target.value)} />
          </label>
        )}
      </fieldset>
      <div className="video-audio-review-card__footer">
        <div>
          {submitting && <p role="status">正在提交审核决定…</p>}
          {sendFailed && <p role="alert">提交审核决定失败，请重试。</p>}
        </div>
        <button type="submit" disabled={!canSubmit}>提交</button>
      </div>
    </form>
  )
}

export function selectVideoAudioReview(state: UserQuestionsState, sessionId: string): ReviewEntry | undefined {
  if (!sessionId) return undefined
  return Object.values(state.requests).reduce<ReviewEntry | undefined>((oldest, entry) => {
    if (!isReviewRequest(entry) || entry.presentation.sessionId !== sessionId || entry.status === 'invoking') return oldest
    return !oldest || entry.createdAt < oldest.createdAt ? entry : oldest
  }, undefined)
}

export default function VideoAudioReviewCard({ sessionId }: { sessionId: string }) {
  const request = useAppSelector((state) => selectVideoAudioReview(state.userQuestions, sessionId))
  return request ? <ReviewForm key={request.requestId} request={request} /> : null
}
