import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ send: vi.fn(), handle: vi.fn(), window: vi.fn(), picker: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ error: vi.fn(), warn: vi.fn() }) } }))
vi.mock('../../../../WindowService', () => ({ windowService: { getMainWindow: mocks.window } }))
vi.mock('@main/mcpServers/video-generate', () => ({ expandVideoModelPicker: mocks.picker }))

const question = { id: 'name', type: 'text', header: 'Name', question: 'Your name?', minLength: 3 }
const input = { questions: [question] }
const options = (signal?: AbortSignal) => ({ signal, toolName: 'mcp__vectcut__user-interaction__AskUserQuestion', toolCallId: 'session:call', rawToolCallId: 'call' })
async function service() { return (await import('../user-questions')).askUserQuestion }
async function sent() {
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled())
  return mocks.send.mock.calls.find(call => call[0] === 'user-question:request')![1]
}
function submit(payload: unknown) { return mocks.handle.mock.calls[0][1]({}, payload) }

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.window.mockReturnValue({ webContents: { send: mocks.send } })
})

describe('independent user question execution', () => {
  it('waits for an answer, validates it, and preserves authoritative constraints', async () => {
    const ask = await service()
    const pending = ask(input, options())
    const request = await sent()
    expect(request).not.toHaveProperty('suggestions')
    expect(request).not.toHaveProperty('autoApprove')
    expect(request).not.toHaveProperty('requiresPermissions')
    expect(await submit({ requestId: request.requestId, updatedInput: { structuredAnswers: { name: { type: 'text', text: 'a' } } } }))
      .toMatchObject({ success: false, error: 'invalid-answers', reason: 'name: Invalid text length' })
    expect(await submit({ requestId: request.requestId, updatedInput: {
      questions: [{ question: 'tampered' }], structuredAnswers: { name: { type: 'text', text: 'Alice' } }
    } })).toEqual({ success: true })
    const result = await pending
    expect(result.questions).toEqual(input.questions)
    expect(result.answers).toEqual({ 'Your name?': 'Alice' })
    expect(mocks.send.mock.calls.at(-1)?.[1]).toMatchObject({ status: 'answered', reason: 'response' })
    expect(await submit({ requestId: request.requestId, updatedInput: {} })).toEqual({ success: false, error: 'unknown-request' })
  })

  it('keeps an untouched optional question unanswered and names what a fabricated answer breaks', async () => {
    const ask = await service()
    const questions = [
      { id: 'voice', type: 'upload', header: 'Voice', question: 'Upload voice?', required: false, minFiles: 1 },
      { id: 'outfit', type: 'single_select', header: 'Outfit', question: 'Wear?', options: [{ id: 'keep', label: 'Keep' }] }
    ]
    const pending = ask({ questions }, options())
    const { requestId } = await sent()
    expect(await submit({ requestId, updatedInput: { structuredAnswers: {
      voice: { type: 'upload' }, outfit: { type: 'single_select', selectedIds: ['keep'] }
    } } })).toMatchObject({ success: false, error: 'invalid-answers', reason: 'voice: Invalid file count' })
    expect(await submit({ requestId, updatedInput: { structuredAnswers: {
      outfit: { type: 'single_select', selectedIds: ['keep'] }
    } } })).toEqual({ success: true })
    await expect(pending).resolves.toMatchObject({ answers: { 'Upload voice?': '', 'Wear?': 'Keep' } })
  })

  it('cancels pending interaction and rejects late answers', async () => {
    const controller = new AbortController()
    const pending = (await service())(input, options(controller.signal))
    const rejected = expect(pending).rejects.toThrow('cancelled')
    const request = await sent()
    controller.abort()
    await rejected
    expect(await submit({ requestId: request.requestId, updatedInput: {} })).toEqual({ success: false, error: 'unknown-request' })
    expect(mocks.send.mock.calls.at(-1)?.[1]).toMatchObject({ status: 'cancelled' })
  })

  it('rejects pre-aborted calls without opening a UI', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled early'))
    await expect((await service())(input, options(controller.signal))).rejects.toThrow('cancelled early')
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('rejects malformed questions and unavailable renderer without any approval fallback', async () => {
    const ask = await service()
    await expect(ask({ questions: [] }, options())).rejects.toThrow('Invalid AskUserQuestion')
    mocks.window.mockReturnValue(null)
    await expect(ask(input, options())).rejects.toThrow('renderer not ready')
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('requires a structured video review answer from the renderer that received it', async () => {
    const sender = { send: mocks.send, once: vi.fn(), removeListener: vi.fn() }
    mocks.window.mockReturnValue({ webContents: sender })
    const presentation = { kind: 'video-audio-review' as const, sessionId: 'session', tracks: [] }
    const pending = (await service())({ questions: [{
      id: 'confirm', type: 'single_select', header: 'Audio', question: 'Ready?', options: [{ id: 'approve', label: 'Approve' }]
    }] }, { ...options(), toolName: 'video_audio_review', presentation })
    const { requestId } = await sent()
    expect(mocks.send.mock.calls[0][1].presentation).toEqual(presentation)
    const handler = mocks.handle.mock.calls[0][1]
    const structuredAnswers = { confirm: { type: 'single_select', selectedIds: ['approve'] } }
    const response = { requestId, updatedInput: { structuredAnswers } }
    expect(await handler({ sender: {} }, response)).toEqual({ success: false, error: 'invalid-sender' })
    expect(await handler({ sender }, { requestId, updatedInput: { answers: { 'Ready?': 'Approve' } } }))
      .toMatchObject({ success: false, error: 'invalid-answers' })
    expect(await handler({ sender }, response)).toEqual({ success: true })
    await expect(pending).resolves.toMatchObject({ structuredAnswers })
    expect(await handler({ sender }, response)).toEqual({ success: false, error: 'unknown-request' })
    expect(sender.removeListener).toHaveBeenCalledWith('destroyed', expect.any(Function))
  })

  it('expands the compact model picker before requesting an answer', async () => {
    mocks.picker.mockResolvedValue([question])
    const pending = (await service())({ videoModelPicker: { mode: 'text_to_video' } }, options())
    const request = await sent()
    expect(request.input.questions).toEqual([question])
    expect(request.input).not.toHaveProperty('videoModelPicker')
    await submit({ requestId: request.requestId, updatedInput: { structuredAnswers: { name: { type: 'text', text: 'Alice' } } } })
    await pending
  })

  it('persists the question before broadcasting and never broadcasts after cancellation', async () => {
    const controller = new AbortController()
    const persist = vi.fn(async () => { controller.abort(new Error('stop')) })
    await expect((await service())(input, { ...options(controller.signal), onQuestionReceived: persist })).rejects.toThrow('stop')
    expect(persist).toHaveBeenCalledTimes(1)
    expect(mocks.send).not.toHaveBeenCalled()
  })
})
