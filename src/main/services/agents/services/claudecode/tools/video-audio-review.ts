import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import AudioUnderstandServer from '@main/mcpServers/audio-understand'
import { validatePath } from '@main/mcpServers/filesystem/types'
import type { VideoAudioReview } from '@main/mcpServers/video-generate'
import { listArtifacts } from '@main/services/artifactIndex'
import type { Question, QuestionAnswer, VideoAudioReviewPresentation } from '@shared/askUserQuestion'

import { buildNamespacedToolCallId } from '../claude-stream-state'
import { askUserQuestion } from '../user-questions'

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.webm', '.aiff', '.aif'])
const MAX_AUDIO_BYTES = 50 * 1024 * 1024
const MAX_TRACKS = 4
export const VIDEO_AUDIO_REVIEW_BUDGET_SECONDS = 15 * 60
const LISTEN_TIMEOUT_MS = 5 * 60 * 1000

export function createVideoAudioReview(sessionId: string, cwd: string, accessiblePaths: string[]): VideoAudioReview {
  const analyzer = new AudioUnderstandServer(cwd)

  async function resolveAudioFile(source: string): Promise<string> {
    const local = /^https?:\/\//i.test(source)
      ? listArtifacts(sessionId, 'audio').find(audio => audio.url === source && audio.filePath)?.filePath
      : source.startsWith('file://') ? fileURLToPath(source) : path.resolve(cwd, source)
    if (!local) throw new Error('Use a local workspace audio file or the filePath from `mcp__vectcut__sound__generate_seed_audio`. Remote audio must first be saved as a session artifact.')
    for (const root of [cwd, ...accessiblePaths]) {
      const file = await validatePath(local, root).catch(() => undefined)
      if (!file) continue
      const info = await stat(file)
      if (!info.isFile() || !AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase())) {
        throw new Error('Audio review requires a supported audio file such as WAV, MP3, or M4A.')
      }
      if (info.size <= 0 || info.size > MAX_AUDIO_BYTES) throw new Error('Audio review requires a non-empty audio file no larger than 50 MB.')
      return file
    }
    throw new Error('Audio review requires a file in this session’s workspace or authorized paths.')
  }

  return async ({ dialogue, sources, mixPreview, brief }, { signal, onAwaitingUser }) => {
    const inputs = [...sources.map((source, index) => ({
      source, label: `${dialogue ? '口型对白参考' : '视频参考音频'}${sources.length > 1 ? ` ${index + 1}` : ''}`, mix: false
    })), ...(mixPreview ? [{ source: mixPreview, label: '成片混音试听（不用于口型）', mix: true }] : [])]
    if (!inputs.length || inputs.length > MAX_TRACKS) throw new Error(`Audio review supports 1–${MAX_TRACKS} tracks including the mix preview.`)
    const phaseTimeout = AbortSignal.timeout(VIDEO_AUDIO_REVIEW_BUDGET_SECONDS * 1000 - LISTEN_TIMEOUT_MS)
    const analysisSignal = signal ? AbortSignal.any([signal, phaseTimeout]) : phaseTimeout
    analysisSignal.throwIfAborted()
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'vectcut-video-audio-review-'))
    const dispose = () => rm(tempDir, { recursive: true, force: true })
    let keepForSubmission = false
    try {
      // Analyze and play the same bytes that will be uploaded after approval.
      const snapshots = await Promise.allSettled(inputs.map(async ({ source, ...track }, index) => {
        analysisSignal.throwIfAborted()
        const local = await resolveAudioFile(source)
        const snapshot = path.join(tempDir, `${index}${path.extname(local).toLowerCase()}`)
        await copyFile(local, snapshot)
        return { ...track, source: snapshot }
      }))
      const prepared = snapshots.map(snapshot => {
        if (snapshot.status === 'rejected') throw snapshot.reason
        return snapshot.value
      })
      const tracks = await Promise.allSettled(prepared.map(async (track): Promise<VideoAudioReviewPresentation['tracks'][number]> => {
        const prompt = [
          '你是视频生成前的音频质检员。只根据这次实际听到的声音反馈，不要照读制作简报或把预期当成实测。',
          '逐项检查并用简洁中文分行输出：台词清楚度与内容、情绪和表演张力（重音/节奏/停顿）、背景音乐、环境声、音效、噪声或抢对白的声音。如有异常，给出大致时间点；无法辨认的项目请注明不确定。',
          track.mix ? '这是成片混音预览。核对声部是否符合简报，尤其是音乐或音效是否盖住对白。'
            : dialogue ? '这是口型同步用的干净对白参考。应有清晰自然的表演，音乐、环境声和音效在这条轨上应为无。'
              : '这是视频参考音轨，依据简报核对应该有和不应该有的声音。',
          `制作简报（仅供对照）：\n${brief || '未提供明确的声音要求；描述听到的声音并标记不确定项。'}`
        ].join('\n')
        const result = await analyzer.executeDirectRequest({ url: track.source, prompt }, { signal: analysisSignal })
        analysisSignal.throwIfAborted()
        const first = result.content[0]
        const report = first?.type === 'text' ? JSON.parse(first.text) : undefined
        if (result.isError || report?.success !== true || typeof report.content !== 'string' || !report.content.trim()) {
          throw new Error('Audio quality check failed. No video was submitted. Retry the check before requesting video generation.')
        }
        if (report.source_summary?.some((source: { truncated?: boolean }) => source.truncated)) {
          throw new Error('Audio quality check did not cover the whole track. Trim the preview and retry. No video was submitted.')
        }
        return { label: track.label, source: track.source, report: report.content.trim().slice(0, 2000) }
      }))
      analysisSignal.throwIfAborted()
      const reviewed = tracks.map(track => {
        if (track.status === 'rejected') throw track.reason
        return track.value
      })
      const questions: Question[] = [{
        id: 'confirm', type: 'single_select', header: '视频配音确认',
        question: '请试听并核对语气、情绪、背景音乐、环境声和音效。确认后才会提交视频生成。' +
          (mixPreview ? '' : ' 未提供成片混音预览；单独后期添加的配乐和音效尚未检查。'),
        options: [
          { id: 'approve', label: '确认并生成视频' },
          {
            id: 'revise', label: '调整或重做配音',
            input: {
              type: 'text', label: '修改意见（选填）', placeholder: '例如：语气更自然一些，背景音乐再轻一点',
              required: false, multiline: true, maxLength: 500
            }
          },
          { id: 'cancel', label: '取消生成' }
        ]
      }]
      await onAwaitingUser?.()
      const listenTimeout = AbortSignal.timeout(LISTEN_TIMEOUT_MS)
      const listenSignal = signal ? AbortSignal.any([signal, listenTimeout]) : listenTimeout
      const answer = await askUserQuestion({ questions }, {
        signal: listenSignal,
        toolName: 'video_audio_review',
        toolCallId: buildNamespacedToolCallId(sessionId, randomUUID()),
        presentation: { kind: 'video-audio-review', sessionId, tracks: reviewed }
      }).catch(error => {
        if (listenTimeout.aborted && !signal?.aborted) {
          throw new Error('Audio review expired without user confirmation. No video was submitted. Do not retry without a new user request.')
        }
        throw error
      })
      listenSignal.throwIfAborted()
      const confirmation = (answer.structuredAnswers as Record<string, QuestionAnswer> | undefined)?.confirm
      const selected = confirmation?.selectedIds
      if (selected?.length !== 1) return 'cancel'
      if (selected[0] === 'revise') {
        const feedback = confirmation?.optionInputs?.revise?.text?.trim()
        return feedback ? { decision: 'revise', feedback } : 'revise'
      }
      if (selected[0] !== 'approve') return 'cancel'
      keepForSubmission = true
      return { sources: reviewed.slice(0, sources.length).map(track => track.source), dispose }
    } finally {
      if (!keepForSubmission) await dispose()
    }
  }
}
