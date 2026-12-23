import { isAskUserQuestionTool } from '@shared/userInteraction'
import {
  answerError,
  fileExtensions,
  questionId,
  optionId,
  groupId,
  questionType,
  resolveQuestionOptions,
  summarizeAnswer,
  type QuestionAnswer
} from '@shared/askUserQuestion'
import { loggerService } from '@logger'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import {
  selectPendingQuestion,
  selectUniqueActiveQuestionByToolName,
  userQuestionsActions
} from '@renderer/store/userQuestions'
import type { NormalToolResponse } from '@renderer/types'
import { cn } from '@renderer/utils'
import { parseMaybeJsonToolArguments, resolveToolArguments } from '@shared/parseToolArguments'
import { localQuestionMedia } from '@renderer/utils/localQuestionMedia'
import { Button, Checkbox, Input, Modal, Radio, Upload } from 'antd'
import { CheckCircle, CheckCircle2, ChevronLeft, ChevronRight, File, FileAudio, Plus, Send } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import './AskUserQuestionCard.css'
import { SkeletonValue } from './MessageAgentTools/GenericTools'
import { type AskUserQuestionItem, parseAskUserQuestionToolInput } from './MessageAgentTools/types'

const logger = loggerService.withContext('AskUserQuestionCard')

/** Special value used to indicate "Other" option with custom input */
const OTHER_OPTION_VALUE = '__other__'

/** Option previews accept an absolute local path or an https video URL (e.g. a prior generated output). */
function optionPreviewMedia(video?: string) {
  if (!video) return undefined
  const local = localQuestionMedia(video)
  if (local) return local
  if (/^https:\/\//i.test(video) && /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(video)) {
    return { kind: 'video' as const, url: video }
  }
  return undefined
}

// ==================== Sub Components ====================

interface CardHeaderProps {
  question?: string
  currentIndex: number
  totalQuestions: number
  extra?: ReactNode
  /** What the answer of another question narrowed this page to, e.g. the picked model. */
  subtitle?: string
}

function CardHeader({ question, currentIndex, totalQuestions, extra, subtitle }: CardHeaderProps) {
  return (
    <div className="ask-user-question-header">
      <div className="ask-user-question-header-main">
        <div className="ask-user-question-header-title" role="heading" aria-level={3}>
          <SkeletonValue value={question} width="100%" />
        </div>
        {subtitle && <div className="ask-user-question-header-subtitle">{subtitle}</div>}
      </div>
      <span className="ask-user-question-header-meta">
        <SkeletonValue value={totalQuestions > 0 ? `${currentIndex + 1} / ${totalQuestions}` : null} width="40px" />
        {extra}
      </span>
    </div>
  )
}

interface NavigationProps {
  showPrevious?: boolean
  isFirst: boolean
  onPrevious: () => void
  /** The right-side button (Next or Submit) */
  rightButton: ReactNode
}

function Navigation({ showPrevious = true, isFirst, onPrevious, rightButton }: NavigationProps) {
  const { t } = useTranslation('translation')
  return (
    <div
      className={cn(
        'ask-user-question-navigation',
        showPrevious ? 'ask-user-question-navigation--between' : 'ask-user-question-navigation--end'
      )}
    >
      {showPrevious && (
        <Button
          icon={<ChevronLeft size={16} />}
          disabled={isFirst}
          onClick={onPrevious}
          className="ask-user-question-navigation-button"
        >
          {t('agent.askUserQuestion.previous')}
        </Button>
      )}
      {rightButton}
    </div>
  )
}

interface OptionItemProps {
  label: string
  description?: string
  video?: string
  isSelected: boolean
  /** The form control element (Radio or Checkbox) to render */
  control: ReactNode
  onClick?: () => void
}

function OptionItem({ label, description, video, isSelected, control, onClick }: OptionItemProps) {
  const media = optionPreviewMedia(video)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const showVideo = media?.kind === 'video' && !failed
  const seekPreviewFrame = (el: HTMLVideoElement) => {
    if (el.duration > 0) el.currentTime = Math.min(0.01, el.duration / 2)
  }
  return (
    <div
      className={cn('ask-user-question-option', isSelected ? 'ask-user-question-option--selected' : undefined)}
      onClick={onClick}
    >
      {control}
      <div className="ask-user-question-option-body">
        <div className="ask-user-question-option-label">{label}</div>
        {description && <div className="ask-user-question-option-description">{description}</div>}
      </div>
      {showVideo && (
        <video
          ref={videoRef}
          className="ask-user-question-option-video"
          src={media.url}
          muted
          loop
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
          onLoadedMetadata={(e) => seekPreviewFrame(e.currentTarget)}
          onMouseEnter={() => { videoRef.current?.play().catch(() => {}) }}
          onMouseLeave={() => { const el = videoRef.current; if (el) { el.pause(); seekPreviewFrame(el) } }}
          onClick={(e) => { e.stopPropagation(); setPreviewOpen(true) }}
        />
      )}
      {showVideo && previewOpen && (
        <Modal
          open
          centered
          footer={null}
          width="min(96vw, 1400px)"
          title={label}
          onCancel={() => setPreviewOpen(false)}
        >
          <video
            className="ask-user-question-option-video-preview"
            src={media.url}
            controls
            autoPlay
            loop
            playsInline
          />
        </Modal>
      )}
    </div>
  )
}

interface OptionsListProps {
  options: Array<{ label: string; description?: string; video?: string }>
  selected: string[]
  hasCustomInput: boolean
  multiSelect?: boolean
  onSelect: (label: string, checked?: boolean) => void
  otherLabel: string
  showOther?: boolean
  useIds?: boolean
}

function OptionsList({
  options,
  selected,
  hasCustomInput,
  multiSelect,
  onSelect,
  otherLabel,
  useIds,
  showOther = true
}: OptionsListProps) {
  const renderOptionItem = (
    option: { label: string; description?: string; id?: string; video?: string },
    isOther = false,
    index = 0
  ) => {
    const label = isOther ? otherLabel : option.label
    const value = isOther ? OTHER_OPTION_VALUE : useIds ? optionId(option, index) : option.label
    const isSelected = isOther ? hasCustomInput : selected.includes(value)

    return (
      <OptionItem
        key={value}
        label={label}
        description={isOther ? undefined : option.description}
        video={isOther ? undefined : option.video}
        isSelected={isSelected}
        control={
          multiSelect ? (
            <Checkbox checked={isSelected} />
          ) : (
            <Radio checked={isSelected} value={value} />
          )
        }
        onClick={() => onSelect(value, !isSelected)}
      />
    )
  }

  const optionItems = (
    <>
      {options.map((option, i) => renderOptionItem(option, false, i))}
      {showOther && renderOptionItem({ label: '' }, true)}
    </>
  )

  return (
    <div className="ask-user-question-options">
      {multiSelect ? (
        optionItems
      ) : (
        <Radio.Group
          value={hasCustomInput ? OTHER_OPTION_VALUE : selected[0]}
          onChange={(e) => onSelect(e.target.value)}
          className="ask-user-question-radio-group"
        >
          <div className="ask-user-question-options-stack">{optionItems}</div>
        </Radio.Group>
      )}
    </div>
  )
}

// ==================== Completed Mode Content ====================

interface CompletedContentProps {
  question: AskUserQuestionItem
  answer?: string
}

function CompletedContent({ answer }: CompletedContentProps) {
  if (!answer) return null
  return (
    <div className="ask-user-question-content ask-user-question-content--completed">
      {answer && (
        <div className="ask-user-question-answer">
          <CheckCircle2 className="ask-user-question-answer-icon" />
          <span className="ask-user-question-answer-text">{answer}</span>
        </div>
      )}
    </div>
  )
}

// ==================== Pending Mode Content ====================

interface PendingContentProps {
  question: AskUserQuestionItem
  selected: string[]
  hasCustomInput: boolean
  customInputValue: string
  isAnswered: boolean
  /**
   * Unified handler for option selection.
   * - Single-select: onSelect(label) - replaces current selection
   * - Multi-select: onSelect(label, checked) - adds/removes from selection
   */
  onSelect: (label: string, checked?: boolean) => void
  onCustomInputChange: (value: string) => void
}

function PendingContent({
  question,
  selected,
  hasCustomInput,
  customInputValue,
  isAnswered,
  onSelect,
  onCustomInputChange
}: PendingContentProps) {
  const { t } = useTranslation('translation')

  return (
    <div className="ask-user-question-content ask-user-question-content--pending">
      {isAnswered && <CheckCircle className="ask-user-question-status-icon" />}

      {question?.options ? (
        <OptionsList
          options={question.options}
          selected={selected}
          hasCustomInput={hasCustomInput}
          multiSelect={question.multiSelect}
          onSelect={onSelect}
          otherLabel={t('agent.askUserQuestion.other')}
        />
      ) : (
        <div className="ask-user-question-skeletons">
          <SkeletonValue value={null} width="100%" />
          <SkeletonValue value={null} width="100%" />
        </div>
      )}

      {hasCustomInput && (
        <Input
          className="ask-user-question-custom-input"
          placeholder={t('agent.askUserQuestion.customPlaceholder')}
          value={customInputValue}
          onChange={(e) => onCustomInputChange(e.target.value)}
          autoFocus
        />
      )}
    </div>
  )
}

function QuestionField({
  question: q,
  answer,
  disabled,
  onChange,
  showPrompt = false
}: {
  showPrompt?: boolean
  question: AskUserQuestionItem
  answer?: QuestionAnswer
  disabled: boolean
  onChange: (answer: QuestionAnswer) => void
}) {
  const { t } = useTranslation('translation')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ path: string; name: string } | null>(null)
  const [failedMedia, setFailedMedia] = useState<Record<string, boolean>>({})
  const media = preview ? localQuestionMedia(preview.path) : undefined
  const player = useRef<HTMLMediaElement | null>(null)
  const closePreview = () => {
    player.current?.pause()
    setPreview(null)
  }
  useEffect(() => () => { player.current?.pause() }, [])
  const type = questionType(q)
  const a = answer ?? { type }
  const [other, setOther] = useState(!!a.text)
  const live = useRef({ a, disabled, onChange })
  live.current = { a, disabled, onChange }
  const mounted = useRef(false)
  const selecting = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  return (
    <div className="ask-user-question-content ask-user-question-content--pending">
      {showPrompt && (
        <div className="ask-user-question-prompt ask-user-question-prompt--strong">{q.question}</div>
      )}
      {type === 'text' &&
        (q.multiline ? (
          <Input.TextArea
            className="ask-user-question-custom-input"
            autoSize={{ minRows: 3, maxRows: 8 }}
            disabled={disabled}
            aria-label={q.question}
            placeholder={q.placeholder}
            value={a.text ?? ''}
            maxLength={q.maxLength}
            onChange={(e) => onChange({ type, text: e.target.value })}
          />
        ) : (
          <Input
            disabled={disabled}
            aria-label={q.question}
            placeholder={q.placeholder}
            value={a.text ?? ''}
            maxLength={q.maxLength}
            onChange={(e) => onChange({ type, text: e.target.value })}
          />
        ))}
      {(type === 'single_select' || type === 'multi_select') && (
        <>
          <OptionsList
            options={q.options ?? []}
            useIds
            showOther={!q.groups?.length}
            selected={a.selectedIds ?? []}
            hasCustomInput={other}
            multiSelect={type === 'multi_select'}
            otherLabel={t('agent.askUserQuestion.other')}
            onSelect={(label, checked) => {
              if (disabled) return
              if (label === OTHER_OPTION_VALUE) {
                setOther(checked !== false)
                onChange({
                  ...a,
                  text: checked !== false ? (a.text ?? '') : undefined,
                  selectedIds: type === 'single_select' ? [] : a.selectedIds,
                  optionInputs: type === 'single_select' ? undefined : a.optionInputs
                })
              } else {
                const id = label
                const ids =
                  type === 'single_select'
                    ? [id]
                    : checked
                      ? [...(a.selectedIds ?? []), id]
                      : (a.selectedIds ?? []).filter((v) => v !== id)
                if (type === 'single_select') setOther(false)
                onChange({
                  ...a,
                  selectedIds: [...new Set(ids)],
                  text: type === 'single_select' ? undefined : a.text,
                  optionInputs: Object.fromEntries(
                    Object.entries(a.optionInputs ?? {}).filter(([key]) => ids.includes(key))
                  )
                })
              }
            }}
          />
          {other && (
            <Input
              autoFocus
              disabled={disabled}
              aria-label={t('agent.askUserQuestion.other')}
              className="ask-user-question-custom-input"
              placeholder={t('agent.askUserQuestion.customPlaceholder')}
              value={a.text ?? ''}
              onChange={(e) => onChange({ ...a, text: e.target.value })}
            />
          )}
          {(q.options ?? []).map(
            (o, i) =>
              o.input &&
              a.selectedIds?.includes(optionId(o, i)) && (
                <QuestionField
                  showPrompt
                  key={optionId(o, i)}
                  question={{
                    ...o.input,
                    header: o.input.label ?? o.label,
                    question: o.input.label ?? o.label
                  }}
                  answer={a.optionInputs?.[optionId(o, i)]}
                  disabled={disabled}
                  onChange={(value) =>
                    onChange({
                      ...a,
                      optionInputs: {
                        ...a.optionInputs,
                        [optionId(o, i)]: value
                      }
                    })
                  }
                />
              )
          )}
        </>
      )}
      {type === 'upload' && (
        <>
          <div
            className="ask-user-question-upload"
            onDropCapture={(event) => { event.preventDefault(); event.stopPropagation() }}
            onDragOverCapture={(event) => { event.preventDefault(); event.stopPropagation() }}
          >
            <Upload
              listType="picture-card"
              disabled={disabled}
              openFileDialogOnClick={false}
              beforeUpload={() => false}
              isImageUrl={() => false}
              iconRender={(file) => {
                const source = localQuestionMedia(file.uid)
                if (!source || failedMedia[file.uid]) return <span className="ask-user-question-file-fallback"><File size={28} /></span>
                const fail = () => setFailedMedia((prev) => ({ ...prev, [file.uid]: true }))
                if (source.kind === 'image') return <img className="ask-user-question-media-thumb" src={source.url} alt={file.name} onError={fail} />
                if (source.kind === 'video') return <video className="ask-user-question-media-thumb" src={source.url} muted playsInline preload="metadata" onError={fail} onLoadedMetadata={(event) => { if (event.currentTarget.duration > 0) event.currentTarget.currentTime = Math.min(0.01, event.currentTarget.duration / 2) }} />
                return <FileAudio size={28} />
              }}
              onPreview={(file) => {
                if (localQuestionMedia(file.uid) && !failedMedia[file.uid]) setPreview({ path: file.uid, name: file.name })
              }}
              showUploadList={{
                showPreviewIcon: (file) => !!localQuestionMedia(file.uid) && !failedMedia[file.uid],
                showRemoveIcon: !disabled
              }}
              fileList={(a.files ?? []).map((file) => ({
                uid: file.path,
                name: file.name,
                size: file.size,
                url: localQuestionMedia(file.path)?.url,
                status: 'done' as const
              }))}
              onRemove={(file) => {
                if (!mounted.current || live.current.disabled) return false
                setError('')
                live.current.onChange({
                  ...live.current.a,
                  files: live.current.a.files?.filter((value) => value.path !== file.uid)
                })
                return false
              }}
              itemRender={(node, file) => <div className="ask-user-question-upload-item" title={file.uid}>{node}</div>}
            >
              <button
                type="button"
                className="ask-user-question-file-picker"
                disabled={disabled}
                onClick={async () => {
                  if (live.current.disabled || selecting.current) return
                  selecting.current = true
                  try {
                    const selected = await window.api.file.select({
                      properties: ['openFile', 'multiSelections'],
                      // Explicit unrestricted filter when the question has no extension constraint.
                      filters: [{
                        name: t('agent.askUserQuestion.selectFiles'),
                        extensions: fileExtensions(q.extensions).filter((ext) => !ext.startsWith('unsupported:')).length
                          ? fileExtensions(q.extensions).filter((ext) => !ext.startsWith('unsupported:'))
                          : ['*']
                      }]
                    })
                    if (!mounted.current || live.current.disabled || !selected?.length) return
                    const files = [...(live.current.a.files ?? [])]
                    for (const f of selected) {
                      if (!f.path) continue
                      if (!files.some((existing) => existing.path === f.path)) {
                        files.push({ path: f.path, name: f.origin_name || f.name, size: f.size })
                      }
                    }
                    const next = { ...live.current.a, files }
                    const failure = answerError({ ...q, minFiles: 0, required: false }, next)
                    if (failure) {
                      const errorKeys: Record<string, string> = {
                        'Invalid file count': 'fileCount',
                        'Invalid file path': 'filePath',
                        'Duplicate file path': 'duplicateFile',
                        'Invalid file extension': 'fileExtension'
                      }
                      setError(t(`agent.askUserQuestion.errors.${errorKeys[failure] ?? 'invalidAnswer'}`, {
                        min: q.minFiles ?? (q.required === false ? 0 : 1),
                        max: q.maxFiles ?? '∞',
                        extensions: q.extensions?.join(', ')
                      }))
                      return
                    }
                    setError('')
                    live.current.onChange(next)
                  } catch {
                    if (mounted.current && !live.current.disabled) setError(t('agent.askUserQuestion.selectFilesFailed'))
                  } finally {
                    selecting.current = false
                  }
                }}
              >
                <Plus size={24} aria-hidden="true" />
                <span>{t('agent.askUserQuestion.selectFiles')}</span>
              </button>
            </Upload>
          </div>
        </>
      )}
      {preview && media && (
        <Modal open title={`${t('agent.askUserQuestion.previewMedia')} · ${preview.name}`} footer={null} onCancel={closePreview}>
          {failedMedia[preview.path] ? <div role="alert">{t('agent.askUserQuestion.previewFailed')}</div>
            : media.kind === 'image' ? <img className="ask-user-question-media-preview" src={media.url} alt={preview.name} onError={() => setFailedMedia((prev) => ({ ...prev, [preview.path]: true }))} />
              : media.kind === 'video' ? <video ref={(node) => { player.current = node }} className="ask-user-question-media-preview" src={media.url} controls preload="metadata" onError={() => setFailedMedia((prev) => ({ ...prev, [preview.path]: true }))} />
                : <audio ref={(node) => { player.current = node }} src={media.url} controls preload="metadata" onError={() => setFailedMedia((prev) => ({ ...prev, [preview.path]: true }))} />}
        </Modal>
      )}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}

// ==================== Main Component ====================
export function AskUserQuestionCard({ toolResponse }: { toolResponse: NormalToolResponse }) {
  const { t } = useTranslation('translation')
  const dispatch = useAppDispatch()
  const isTerminal = ['done', 'error', 'cancelled'].includes(toolResponse.status)
  const request = useAppSelector((state) => {
    const directMatch =
      selectPendingQuestion(state.userQuestions, toolResponse.toolCallId) ??
      selectPendingQuestion(state.userQuestions, toolResponse.id)
    if (directMatch) return directMatch
    // Finished cards may read their own request, but never borrow another call's input.
    if (isTerminal) return undefined

    // pi-agent currently reports a synthetic streamed toolCallId to the renderer,
    // while the question request keeps the namespaced provider toolCallId.
    // Fall back only when there is a single active AskUserQuestion request.
    return isAskUserQuestionTool(toolResponse.tool?.name)
      ? selectUniqueActiveQuestionByToolName(state.userQuestions, 'AskUserQuestion')
      : undefined
  })

  // HomePage runtime may keep the tool block in "streaming" while the
  // question request is already pending. Treat any active request as the
  // interactive state so we can render the question/options immediately.
  const isPending = !isTerminal && !!request
  const retainedInput = useRef<{ toolCallId: string; input: unknown } | undefined>(undefined)

  // A pending request is complete and authoritative, even when its input is invalid.
  // 流式阶段参数可能只以 JSON 字符串形式停留在 partialArguments 上（arguments 尚未回填），
  // 此时也要能渲染出问题，否则多会话并行时卡片只剩标题和骨架。
  const { questions, answers, structuredAnswers } = useMemo(() => {
    const cached = retainedInput.current
    const retained = cached && cached.toolCallId === toolResponse.toolCallId ? cached.input : undefined
    const source = isPending
      ? parseMaybeJsonToolArguments(request?.input)
      : resolveToolArguments(toolResponse.arguments, toolResponse.partialArguments, request?.input, retained)
    const result = parseAskUserQuestionToolInput(source)
    const parsed = result?.questions.every((q) =>
      q.question.trim() && (!isPending || !answerError(q)?.startsWith('Invalid'))
    ) ? result : undefined

    // Debug: log data source
    if (!parsed?.questions?.length) {
      logger.debug('AskUserQuestion: no questions parsed', {
        isPending,
        status: toolResponse.status,
        hasRequestInput: !!request?.input,
        hasArguments: !!toolResponse.arguments,
        hasPartialArguments: !!toolResponse.partialArguments,
        source
      })
    }

    return {
      questions: parsed?.questions ?? [],
      answers: parsed?.answers ?? {},
      structuredAnswers: parsed?.structuredAnswers ?? {}
    }
  }, [
    isPending,
    request?.input,
    toolResponse.arguments,
    toolResponse.partialArguments,
    toolResponse.status,
    toolResponse.toolCallId,
    toolResponse.id
  ])

  // Keep the already displayed question through question cleanup until the saved block catches up.
  useEffect(() => {
    retainedInput.current =
      questions.length > 0
        ? {
            toolCallId: toolResponse.toolCallId,
            input: { questions, answers, structuredAnswers }
          }
        : undefined
  }, [questions, answers, structuredAnswers, toolResponse.toolCallId])

  const [fields, setFields] = useState<Record<string, QuestionAnswer>>({})
  const [currentIndex, setCurrentIndex] = useState(0)
  // Use question index as key to avoid collision when questions have identical text
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string[]>>({})
  const [customInputs, setCustomInputs] = useState<Record<number, string>>({})
  const [showCustomInput, setShowCustomInput] = useState<Record<number, boolean>>({})
  const [submittedAnswers, setSubmittedAnswers] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState('')

  const displayAnswers = Object.keys(answers).length > 0 ? answers : submittedAnswers

  useEffect(() => {
    setCurrentIndex(0)
    setFields({})
    setSelectedAnswers({})
    setCustomInputs({})
    setShowCustomInput({})
    setSubmittedAnswers({})
    setSubmitError('')
  }, [toolResponse.toolCallId])
  const isSubmitting = request?.status === 'submitting'
  const resolvedQuestion = (q: AskUserQuestionItem, idx: number) =>
    q.optionsBy
      ? {
          ...q,
          options: resolveQuestionOptions(
            q,
            questions,
            Object.fromEntries(questions.map((item, i) => [questionId(item, i), getAnswer(item, i)]))
          )
        }
      : q
  /** Name the choice this page was narrowed to, so a dependent page never hides which answer it belongs to. */
  const dependentSourceLabel = (q: AskUserQuestionItem) => {
    if (!q.optionsBy) return undefined
    const sourceIndex = questions.findIndex((item, i) => questionId(item, i) === q.optionsBy!.questionId)
    if (sourceIndex < 0) return undefined
    const source = questions[sourceIndex]
    const answer = getAnswer(source, sourceIndex)
    const selectedId = answer?.selectedIds?.[0]
    const option = selectedId ? (source.options ?? []).find((o, i) => optionId(o, i) === selectedId) : undefined
    return option?.label ?? (answer?.text?.trim() || undefined)
  }
  const pages = questions.flatMap((q, index) =>
    q.type?.startsWith('group_')
      ? (q.groups ?? []).map((g, gi) => ({
          index,
          group: groupId(g, gi),
          question: {
            ...q,
            type: q.type === 'group_multi_check' ? ('multi_select' as const) : ('single_select' as const),
            header: g.label,
            options: g.options,
            required: g.required ?? q.required
          }
        }))
      : [{ index, group: undefined as string | undefined, question: resolvedQuestion(q, index) }]
  )
  const page = pages[currentIndex]
  const currentQuestion = isPending ? page?.question : questions[page?.index ?? currentIndex]
  const totalQuestions = pages.length
  const isFirstQuestion = currentIndex === 0
  const isLastQuestion = currentIndex === totalQuestions - 1

  function getAnswer(q: AskUserQuestionItem, idx: number): QuestionAnswer | undefined {
    const id = questionId(q, idx)
    if (q.type || q.options?.some((o) => o.input)) return fields[id] ?? structuredAnswers[id]
    const ids = (q.options ?? []).flatMap((o, i) =>
      (selectedAnswers[idx] ?? []).includes(o.label) ? [optionId(o, i)] : []
    )
    return {
      type: questionType(q),
      selectedIds: ids,
      text: showCustomInput[idx] ? customInputs[idx] : undefined
    }
  }
  const isCurrentAnswered =
    !!currentQuestion &&
    !answerError(
      currentQuestion,
      page?.group
        ? {
            type: questionType(currentQuestion),
            selectedIds: getAnswer(questions[page.index], page.index)?.groups?.[page.group],
            optionInputs: getAnswer(questions[page.index], page.index)?.groupInputs?.[page.group]
          }
        : getAnswer(currentQuestion, page?.index ?? currentIndex)
    )
  const allAnswered = questions.length > 0 && questions.every((q, i) => !answerError(resolvedQuestion(q, i), getAnswer(q, i)))

  const handleSelect = useCallback(
    (questionIndex: number, label: string, checked?: boolean) => {
      const isMulti = questions[questionIndex]?.multiSelect

      if (label === OTHER_OPTION_VALUE) {
        const showOther = checked ?? true
        setShowCustomInput((prev) => ({ ...prev, [questionIndex]: showOther }))
        if (!showOther) setCustomInputs((prev) => ({ ...prev, [questionIndex]: '' }))
        if (!isMulti) setSelectedAnswers((prev) => ({ ...prev, [questionIndex]: [] }))
        return
      }

      if (isMulti) {
        setSelectedAnswers((prev) => {
          const current = prev[questionIndex] ?? []
          return checked
            ? { ...prev, [questionIndex]: [...current, label] }
            : { ...prev, [questionIndex]: current.filter((l) => l !== label) }
        })
      } else {
        setShowCustomInput((prev) => ({ ...prev, [questionIndex]: false }))
        setSelectedAnswers((prev) => ({
          ...prev,
          [questionIndex]: checked === false ? [] : [label]
        }))
        setCustomInputs((prev) => ({ ...prev, [questionIndex]: '' }))
      }
    },
    [questions]
  )

  const handlePrevious = useCallback(() => {
    if (!isFirstQuestion) setCurrentIndex((prev) => prev - 1)
  }, [isFirstQuestion])

  const handleNext = useCallback(() => {
    if (!isLastQuestion) setCurrentIndex((prev) => prev + 1)
  }, [isLastQuestion])

  const handleSubmit = useCallback(async () => {
    if (isTerminal || request?.status !== 'pending' || !allAnswered) return

    const collectedAnswers: Record<string, string> = {}
    const collectedStructured: Record<string, QuestionAnswer> = {}
    questions.forEach((q, idx) => {
      const answer = getAnswer(q, idx)
      // An untouched optional question stays unanswered: an empty answer object would make the
      // main process apply constraints (minFiles, group requirements) this card never showed.
      if (answer) collectedStructured[questionId(q, idx)] = answer
      collectedAnswers[q.question] = answer ? summarizeAnswer(resolvedQuestion(q, idx), answer) : ''
    })

    logger.info('AskUserQuestion submit start', {
      requestId: request.requestId,
      toolCallId: toolResponse.toolCallId,
      questionsCount: questions.length,
      answersCount: Object.keys(collectedAnswers).length,
      hasCustomInput: Object.values(showCustomInput).some(Boolean),
      requestStatus: request.status
    })

    setSubmittedAnswers(collectedAnswers)
    setSubmitError('')
    dispatch(
      userQuestionsActions.submissionSent({
        requestId: request.requestId,
      })
    )

    try {
      logger.info('AskUserQuestion answerQuestion send', {
        requestId: request.requestId,
        toolCallId: toolResponse.toolCallId,
        updatedInputKeys: Object.keys({
          ...request.input,
          answers: collectedAnswers
        })
      })
      const response = await window.api.agentTools.answerQuestion({
        requestId: request.requestId,
        updatedInput: {
          ...request.input,
          answers: collectedAnswers,
          structuredAnswers: collectedStructured
        }
      })

      logger.info('AskUserQuestion answerQuestion result', {
        requestId: request.requestId,
        toolCallId: toolResponse.toolCallId,
        success: Boolean(response?.success),
        error: response?.error || '',
        reason: response?.reason || ''
      })

      if (!response?.success) throw new Error(response?.reason || 'Response rejected by main process')
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      logger.error('Failed to submit AskUserQuestion answers', { error, reason })
      setSubmitError(
        reason === 'Response rejected by main process'
          ? t('agent.askUserQuestion.sendFailed', 'Failed to submit answer')
          : t('agent.askUserQuestion.submitRejected', { reason })
      )
      window.toast?.error?.(t('agent.askUserQuestion.sendFailed', 'Failed to submit answer'))
      setSubmittedAnswers({})
      dispatch(
        userQuestionsActions.submissionFailed({
          requestId: request.requestId
        })
      )
    }
  }, [
    dispatch,
    isTerminal,
    request,
    questions,
    selectedAnswers,
    customInputs,
    showCustomInput,
    t,
    fields,
    structuredAnswers,
    allAnswered
  ])

  if (isPending && (questions.length === 0 || !currentQuestion)) {
    return <div className="ask-user-question-waiting" role="alert">{t('agent.askUserQuestion.invalidInput')}</div>
  }
  if (!isTerminal && !questions.length) {
    return <div className="ask-user-question-waiting">{t('agent.askUserQuestion.loading')}</div>
  }
  // A finished call whose arguments never parsed must not leave a blank card behind.
  if (!questions.length || !currentQuestion) {
    return <div className="ask-user-question-waiting" role="alert">{t('agent.askUserQuestion.invalidInput')}</div>
  }

  const answeredCount = Object.keys(displayAnswers).length

  const submitButton = (
    <Button
      type="primary"
      icon={<Send size={16} />}
      loading={isSubmitting}
      disabled={!allAnswered || isSubmitting}
      onClick={handleSubmit}
    >
      {t('agent.askUserQuestion.submit')}
    </Button>
  )

  function renderRightButton(): ReactNode {
    if (isPending && isLastQuestion) {
      return submitButton
    }
    if (isPending) {
      return (
        <Button
          type="primary"
          disabled={!isCurrentAnswered}
          onClick={handleNext}
          iconPosition="end"
          icon={<ChevronRight size={16} />}
        >
          {t('agent.askUserQuestion.next')}
        </Button>
      )
    }
    return (
      <Button
        disabled={isLastQuestion}
        onClick={handleNext}
        className="ask-user-question-navigation-button"
        iconPosition="end"
        icon={<ChevronRight size={16} />}
      >
        {t('agent.askUserQuestion.next')}
      </Button>
    )
  }

  return (
    <div className="ask-user-question-card">
      <div className="ask-user-question-card-inner">
        <CardHeader
          question={currentQuestion?.question}
          currentIndex={currentIndex}
          totalQuestions={totalQuestions}
          subtitle={isPending && page && !page.group ? dependentSourceLabel(questions[page.index]) : undefined}
          extra={
            !isPending && answeredCount > 0 ? ` · ${answeredCount} ${t('agent.askUserQuestion.answered')}` : undefined
          }
        />

        {isPending && (currentQuestion.type || currentQuestion.options?.some((o) => o.input)) ? (
          <QuestionField
            key={`${page?.index}-${page?.group ?? ''}`}
            question={currentQuestion}
            answer={
              page?.group
                ? {
                    type: questionType(currentQuestion),
                    selectedIds: getAnswer(questions[page.index], page.index)?.groups?.[page.group],
                    optionInputs: getAnswer(questions[page.index], page.index)?.groupInputs?.[page.group]
                  }
                : getAnswer(currentQuestion, page?.index ?? currentIndex)
            }
            disabled={isSubmitting}
            onChange={(answer) =>
              setFields((prev) => ({
                ...prev,
                [questionId(questions[page.index], page.index)]: page.group
                  ? {
                      ...(getAnswer(questions[page.index], page.index) ?? {
                        type: questionType(questions[page.index])
                      }),
                      groups: {
                        ...getAnswer(questions[page.index], page.index)?.groups,
                        [page.group]: answer.selectedIds ?? []
                      },
                      groupInputs: {
                        ...getAnswer(questions[page.index], page.index)?.groupInputs,
                        [page.group]: answer.optionInputs ?? {}
                      }
                    }
                  : answer
              }))
            }
          />
        ) : isPending ? (
          <PendingContent
            question={currentQuestion}
            selected={selectedAnswers[page?.index ?? currentIndex] ?? []}
            hasCustomInput={showCustomInput[page?.index ?? currentIndex] ?? false}
            customInputValue={customInputs[page?.index ?? currentIndex] ?? ''}
            isAnswered={isCurrentAnswered}
            onSelect={(label, checked) => {
              if (!isSubmitting) handleSelect(page?.index ?? currentIndex, label, checked)
            }}
            onCustomInputChange={(value) =>
              !isSubmitting &&
              setCustomInputs((prev) => ({
                ...prev,
                [page?.index ?? currentIndex]: value
              }))
            }
          />
        ) : (
          <CompletedContent
            question={currentQuestion}
            answer={
              currentQuestion
                ? structuredAnswers[questionId(currentQuestion, page?.index ?? currentIndex)]
                  ? summarizeAnswer(
                      currentQuestion,
                      structuredAnswers[questionId(currentQuestion, page?.index ?? currentIndex)]
                    )
                  : displayAnswers[currentQuestion.question]
                : undefined
            }
          />
        )}

        {submitError && <div className="ask-user-question-submit-error" role="alert">{submitError}</div>}

        {(totalQuestions > 1 || isPending) && (
          <Navigation
            showPrevious={totalQuestions > 1}
            isFirst={isFirstQuestion}
            onPrevious={handlePrevious}
            rightButton={totalQuestions === 1 && isPending ? submitButton : renderRightButton()}
          />
        )}
      </div>
    </div>
  )
}

export default AskUserQuestionCard
