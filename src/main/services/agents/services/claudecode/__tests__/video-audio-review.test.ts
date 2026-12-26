import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'

import { answerError, type QuestionAnswer } from '@shared/askUserQuestion'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { analyze, ask, list } = vi.hoisted(() => ({ analyze: vi.fn(), ask: vi.fn(), list: vi.fn() }))
vi.mock('@main/mcpServers/audio-understand', () => ({ default: class { executeDirectRequest = analyze } }))
vi.mock('@main/services/artifactIndex', () => ({ listArtifacts: list }))
vi.mock('@main/mcpServers/filesystem/types', () => ({
  validatePath: async (file: string, root: string) => {
    if (!file.startsWith(`${root}${path.sep}`)) throw new Error('outside workspace')
    return file
  }
}))
vi.mock('../claude-stream-state', () => ({ buildNamespacedToolCallId: (session: string, id: string) => `${session}:${id}` }))
vi.mock('../user-questions', () => ({ askUserQuestion: ask }))

import { createVideoAudioReview } from '../tools/video-audio-review'

let workspace: string
beforeEach(async () => {
  vi.resetAllMocks()
  workspace = await mkdtemp(path.join(os.tmpdir(), 'video-audio-review-test-'))
  await writeFile(path.join(workspace, 'dialogue.wav'), 'original dialogue')
  await writeFile(path.join(workspace, 'mix.wav'), 'original mix')
  analyze.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({ success: true, content: '语气自然，音乐未抢对白' }) }] })
})
afterEach(async () => { await rm(workspace, { recursive: true, force: true }) })

function vote(selected: string, feedback?: string) {
  const confirm: QuestionAnswer = {
    type: 'single_select', selectedIds: [selected],
    ...(feedback !== undefined ? { optionInputs: { revise: { type: 'text', text: feedback } } } : {})
  }
  return { structuredAnswers: { confirm } }
}

function review(mix = false) {
  return createVideoAudioReview('video-session', workspace, [])({
    dialogue: true,
    sources: [path.join(workspace, 'dialogue.wav')],
    ...(mix ? { mixPreview: path.join(workspace, 'mix.wav') } : {}),
    brief: '热情，衬底轻柔，开头有提示音'
  }, {})
}

describe('desktop video audio review', () => {
  it('analyzes distinct, stable dialogue and mix snapshots and keeps only dialogue for video submission', async () => {
    ask.mockImplementation(async (_input, options) => {
      expect(analyze).toHaveBeenCalledTimes(2)
      const tracks = options.presentation.tracks
      expect(options.presentation.sessionId).toBe('video-session')
      expect(tracks.map((track: { source: string }) => track.source)).toEqual(analyze.mock.calls.map(([args]) => args.url))
      expect(analyze.mock.calls[0][0].prompt).toContain('口型同步用的干净对白参考')
      expect(analyze.mock.calls[1][0].prompt).toContain('成片混音预览')
      await writeFile(path.join(workspace, 'dialogue.wav'), 'changed after listening')
      return vote('approve', '未提交的修改草稿')
    })
    const result = await review(true)
    if (typeof result !== 'object' || !('sources' in result)) throw new Error('expected an approved audio snapshot')
    try {
      expect(result.sources).toHaveLength(1)
      expect(await readFile(result.sources[0], 'utf8')).toBe('original dialogue')
    } finally { await result.dispose() }
    await expect(readFile(result.sources[0])).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports the absence of a mix and releases the preview when revisions are requested', async () => {
    ask.mockResolvedValue(vote('revise'))
    await expect(review()).resolves.toBe('revise')
    expect(ask.mock.calls[0][0].questions[0].question).toContain('尚未检查')
    await expect(readFile(analyze.mock.calls[0][0].url)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('offers optional multiline revision feedback capped at 500 characters and returns it without retaining snapshots', async () => {
    const feedback = '台词再有张力一些。\n背景音乐再轻一点。'
    ask.mockImplementation(async ({ questions: [question] }) => {
      expect(question.options.find((option: { id: string }) => option.id === 'revise')?.input).toMatchObject({
        type: 'text', required: false, multiline: true, maxLength: 500
      })
      expect(answerError(question, vote('revise').structuredAnswers.confirm)).toBeUndefined()
      expect(answerError(question, vote('revise', '字'.repeat(500)).structuredAnswers.confirm)).toBeUndefined()
      expect(answerError(question, vote('revise', '字'.repeat(501)).structuredAnswers.confirm)).toBe('Invalid text length')
      return vote('revise', ` ${feedback} \n`)
    })

    await expect(review(true)).resolves.toEqual({ decision: 'revise', feedback })
    expect(ask).toHaveBeenCalledOnce()
    for (const [{ url }] of analyze.mock.calls) {
      await expect(readFile(url)).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it.each([
    ['revise', ' \n ', 'revise'],
    ['cancel', '这条意见未提交', 'cancel']
  ])('ignores unused or blank feedback for %s', async (selection, feedback, result) => {
    ask.mockResolvedValue(vote(selection, feedback))
    await expect(review()).resolves.toBe(result)
    await expect(readFile(analyze.mock.calls[0][0].url)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not start remote analysis if a preview track cannot be opened', async () => {
    await rm(path.join(workspace, 'mix.wav'))
    await expect(review(true)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(analyze).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('points to the built-in sound tool filePath when a remote track is not saved as an artifact', async () => {
    list.mockReturnValue([])
    await expect(createVideoAudioReview('video-session', workspace, [])({
      dialogue: true,
      sources: ['https://example.com/dialogue.wav'],
      brief: ''
    }, {})).rejects.toThrow('filePath from `mcp__vectcut__sound__generate_seed_audio`')
    expect(analyze).not.toHaveBeenCalled()
  })

  it('does not ask for approval if audio understanding failed', async () => {
    analyze.mockResolvedValue({ isError: true, content: [] })
    await expect(review()).rejects.toThrow('Audio quality check failed')
    expect(ask).not.toHaveBeenCalled()
  })
})
