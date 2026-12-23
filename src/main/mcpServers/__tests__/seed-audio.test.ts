import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import { saveArtifactFile } from '../filesystem/tools/download'
vi.mock('../filesystem/tools/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../filesystem/tools/download')>()
  return { ...actual, saveArtifactFile: vi.fn(async (input) => input.workspaceRoot
    ? actual.saveArtifactFile(input) : '/workspace/artifact/test.mp3') }
})
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockNetFetch, mockStoreGet, mockStoreSet, mockSend, mockGetMainWindow } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockGetMainWindow: vi.fn(),
  mockNetFetch: vi.fn(),
  mockStoreGet: vi.fn(),
  mockStoreSet: vi.fn()
}))

vi.mock('electron', () => ({
  net: {
    fetch: mockNetFetch
  }
}))

vi.mock('electron-store', () => ({
  default: class MockStore {
    get(key: string) {
      return mockStoreGet(key)
    }

    set(key: string, value: unknown) {
      return mockStoreSet(key, value)
    }
  }
}))

vi.mock('@logger', () => ({
  loggerService: {
    withContext: vi.fn(() => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn()
    }))
  }
}))

vi.mock('@main/services/WindowService', () => ({
  windowService: { getMainWindow: mockGetMainWindow }
}))

import { IpcChannel } from '../../../packages/shared/IpcChannel'
import SeedAudioServer from '../seed-audio'

type SeedAudioServerInstance = InstanceType<typeof SeedAudioServer>

function createServer() {
  return new SeedAudioServer()
}

async function callTool(server: SeedAudioServerInstance, args: Record<string, unknown>, name = 'generate_seed_audio') {
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (!callToolHandler) {
    throw new Error('No tools/call handler registered')
  }
  return callToolHandler({ method: 'tools/call', params: { name, arguments: args } }, {})
}

async function listTools(server: SeedAudioServerInstance) {
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const listHandler = handlers?.get('tools/list')
  if (!listHandler) {
    throw new Error('No tools/list handler registered')
  }
  return listHandler({ method: 'tools/list', params: {} }, {})
}

function mockJsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data)
  } as Response
}

const submissionCases = [
  { name: 'generate_seed_audio', args: { prompt: 'Generate dialogue' }, endpoint: 'generate', external: false },
  { name: 'dub_seed_audio', args: { videoUrl: 'https://example.com/source.mp4', targetLanguage: 'fr' }, endpoint: 'dub', external: false },
  { name: 'separate_seed_audio', args: { prompt: 'Separate dialogue', audioUrl: 'https://example.com/mix.wav' }, endpoint: 'separate', external: false },
  { name: 'submit', args: { prompt: 'Generate dialogue' }, endpoint: 'generate', external: true }
]

describe.each(submissionCases)('Seed Audio model for $name', ({ name, args, endpoint, external }) => {
  beforeEach(() => {
    mockNetFetch.mockReset()
    mockStoreGet.mockReset()
    mockStoreGet.mockImplementation((key: string) => (key === 'auth.refresh_token' ? 'refresh-token' : undefined))
  })

  it.each([
    ['omitted', {}], ['null', { model: null }], ['empty', { model: '' }], ['blank', { model: ' \t ' }],
    ['canonical', { model: 'seed-audio-1.5' }], ['mixed-case canonical', { model: ' Seed-Audio-1.5 ' }],
    ['deprecated', { model: 'seed-audio-1.0' }], ['mixed-case deprecated', { model: ' SEED-AUDIO-1.0 ' }]
  ])('submits canonical 1.5 for %s', async (_label, modelArg) => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true }))
    const server = new SeedAudioServer({ external })
    const reply = await callTool(server, { ...args, ...modelArg }, name)
    expect(reply.isError).not.toBe(true)
    if (external) {
      const { task_id } = JSON.parse(reply.content[0].text)
      await vi.waitFor(async () => {
        const status = await callTool(server, { task_id }, 'task_status')
        expect(JSON.parse(status.content[0].text).status).toBe('completed')
      })
    }
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(mockNetFetch.mock.calls[1][0]).toBe(`https://open.vectcut.com/llm/tts/seed_audio/${endpoint}`)
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body).model).toBe('seed-audio-1.5')
  })

  it.each(['seed-audio-2.0', 'unrecognized', 1.5, false, { name: 'seed-audio-1.5' }, ['seed-audio-1.5']]
    .map(model => ({ model })))('rejects $model before any network call', async ({ model }) => {
    const reply = await callTool(new SeedAudioServer({ external }), { ...args, model }, name)
    expect(reply.isError).toBe(true)
    expect(reply.content[0].text).toMatch(/model/i)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })
})

describe('SeedAudioServer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSend.mockReset()
    mockGetMainWindow.mockReset()
    mockGetMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: { send: mockSend } })
    mockStoreGet.mockImplementation((key: string) => (key === 'auth.refresh_token' ? 'refresh-token' : undefined))
  })

  async function generateWithResult(result: Record<string, unknown>, runtimeSessionId?: string) {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
      .mockResolvedValueOnce(mockJsonResponse(result))
    return callTool(new SeedAudioServer({ runtimeSessionId }), { prompt: '  actual request prompt  ' })
  }

  it('saves actual seed output before returning its local path', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'seed-artifact-'))
    try {
      const actual = await vi.importActual<typeof import('../filesystem/tools/download')>('../filesystem/tools/download')
      vi.mocked(saveArtifactFile).mockImplementationOnce(actual.saveArtifactFile)
      mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
        .mockResolvedValueOnce(mockJsonResponse({ success: true, url: 'https://example.com/generated.wav' }))
        .mockResolvedValueOnce(new Response('seed-bytes'))
      const result = JSON.parse((await callTool(new SeedAudioServer({ runtimeSessionId: 'seed', workspaceRoot: root }), { prompt: 'hello' })).content[0].text)
      expect(result.file_path).toBe(result.filePath)
      expect(await fs.readFile(result.filePath, 'utf8')).toBe('seed-bytes')
      expect(path.basename(path.dirname(result.filePath))).toBe('artifact')
      expect(result.url).toBe('https://example.com/generated.wav')
      expect(mockNetFetch).toHaveBeenCalledTimes(3)
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  })

  it('restores seed task saving without generating again', async () => {
    const server = new SeedAudioServer({ external: true, runtimeSessionId: 'seed', workspaceRoot: '/workspace' })
    const result = { success: true, url: 'https://example.com/generated.wav', saveError: 'old save error' }
    ;(server as any).tasks.set('restored', { status: 'completed', updatedAt: Date.now(), result })
    vi.mocked(saveArtifactFile).mockResolvedValueOnce('/workspace/artifact/restored.wav')
    const response = JSON.parse((await (server.mcpServer.server as any)._requestHandlers.get('tools/call')({ method: 'tools/call', params: { name: 'task_status', arguments: { task_id: 'restored' } } }, {})).content[0].text)
    expect(response).toMatchObject({ filePath: '/workspace/artifact/restored.wav', file_path: '/workspace/artifact/restored.wav' })
    expect(response.saveError).toBeUndefined()
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('retains generated remote audio and exposes saving failures without regenerating', async () => {
    vi.mocked(saveArtifactFile).mockRejectedValueOnce(new Error('disk unavailable'))
    const result = await generateWithResult({ success: true, url: 'https://example.com/generated.wav' }, 'session-seed')
    expect(JSON.parse(result.content[0].text)).toMatchObject({ success: true, url: 'https://example.com/generated.wav', saveError: expect.stringContaining('disk unavailable') })
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('preserves settled billing alongside the saved audio without using resource credits as points', async () => {
    const billing = { consume: 12.34, status: 'charged', consumption_log_id: 123 }
    const result = await generateWithResult({
      success: true, url: 'https://example.com/generated.wav', duration_seconds: 93.08,
      resource_amount: 99, billing
    }, 'session-seed')
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      action: 'generate_seed_audio', success: true, billing, resource_amount: 99,
      filePath: '/workspace/artifact/test.mp3', file_path: '/workspace/artifact/test.mp3'
    })
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
  })

  it('archives successful audio with runtime, actual payload prompt and duration, not resource credits', async () => {
    await generateWithResult({
      success: true, url: 'https://example.com/generated.wav', text_prompt: 'different response title',
      duration_seconds: 18.2, resource_amount: 99
    }, 'session-seed')
    expect(mockSend).toHaveBeenCalledExactlyOnceWith(IpcChannel.App_AudioGenerated, {
      id: expect.any(String), runtimeSessionId: 'session-seed', filePath: '/workspace/artifact/test.mp3', audioUrl: 'https://example.com/generated.wav',
      text: 'actual request prompt', createdAt: expect.any(Number), status: 'completed', durationSeconds: 18.2
    })
  })

  it.each([undefined, '', '  '])('does not archive without a session (%s)', async runtime => {
    await generateWithResult({ success: true, url: 'https://example.com/generated.wav' }, runtime)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it.each([
    { success: false, url: 'https://example.com/audio.wav' },
    { url: 'https://example.com/audio.wav' },
    { success: true, error: 'failed', url: 'https://example.com/audio.wav' },
    { success: true, error_code: 'failed', url: 'https://example.com/audio.wav' },
    ...[undefined, '', 'not a URL', 'file:///tmp/audio.wav', 'data:audio/wav;base64,AA==', 'https://'].map(url => ({ success: true, url }))
  ])('does not archive failures or invalid URLs (%j)', async result => {
    await generateWithResult(result, 'session-seed')
    expect(mockSend).not.toHaveBeenCalled()
  })

  it.each([null, { isDestroyed: () => true }])('ignores unavailable windows (%j)', async window => {
    mockGetMainWindow.mockReturnValue(window)
    const result = await generateWithResult({ success: true, url: 'https://example.com/audio.wav' }, 'session-seed')
    expect(JSON.parse(result.content[0].text).success).toBe(true)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('returns successful generation even if notification throws', async () => {
    mockSend.mockImplementation(() => { throw new Error('notification failed') })
    const result = await generateWithResult({ success: true, url: 'http://example.com/audio.wav', duration_seconds: -1 }, 'session-seed')
    expect(JSON.parse(result.content[0].text).success).toBe(true)
    expect(mockSend.mock.calls[0][1]).not.toHaveProperty('durationSeconds')
  })

  it('does not notify on HTTP failure', async () => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
      .mockResolvedValueOnce(mockJsonResponse({ error: 'failed' }, false, 500))
    const result = await callTool(new SeedAudioServer({ runtimeSessionId: 'session-seed' }), { prompt: 'test' })
    expect(result.isError).toBe(true)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('retains external mode compatibility with runtime options', async () => {
    const result = await listTools(new SeedAudioServer({ external: true, runtimeSessionId: 'session-seed' }))
    expect(result.tools.map((tool: any) => tool.name)).toEqual(['submit', 'task_status'])
    expect(result.tools[0].description).toContain('digital human/avatar videos')
    expect(result.tools[0].description).toContain('task_status for the generated audio url')
    expect(result.tools[0].description).toContain('reference_audio')
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('exposes generation, dubbing and separation on desktop', async () => {
    const server = createServer()
    const result = await listTools(server)

    expect(result.tools.map((tool: any) => tool.name)).toEqual(['generate_seed_audio', 'dub_seed_audio', 'separate_seed_audio'])
    expect(result.tools[0].description).toContain('digital human/avatar videos, motion comics, and AI-generated videos (real or fictional characters)')
    expect(result.tools[0].description).toContain('ambience, background music, and sound effects')
    expect(result.tools[0].description).toContain('Use generate_speech only for plain off-screen narration')
    expect(result.tools[0].description).toContain('role:"reference_audio"')
  })

  it.each([false, true])('exposes optional creative prompt guidance (external: %s)', async (external) => {
    const { tools } = await listTools(new SeedAudioServer({ external }))
    const generation = tools.find((tool: any) => tool.name === (external ? 'submit' : 'generate_seed_audio'))

    expect(generation.description).toContain('Optional prompt guidance')
    expect(generation.description).toContain('specific instruments, groove and texture')
    expect(generation.description).toContain('lower the piano under dialogue')
    expect(generation.inputSchema.anyOf).toContainEqual({ required: ['prompt'] })
  })

  it('should generate seed audio with default model', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          refresh_token: 'refresh-token-next',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          provider: 'volc',
          model: 'seed-audio-1.5',
          url: 'https://example.com/seed-audio.wav',
          text_prompt: '多人对话，带背景音乐和音效',
          voice_id: null,
          duration_seconds: 18.2,
          billing: { resource_amount: 18.25, project_id: '591', consume: 54.75 }
        })
      )

    const server = createServer()
    const result = await callTool(server, {
      prompt: '  多人对话，带背景音乐和音效  ',
      speaker: 'female_1',
      audioUrl: 'https://example.com/ref.mp3',
      audioConfig: {
        format: 'wav',
        sample_rate: 44100
      }
    })

    expect(mockStoreSet).toHaveBeenCalledWith('auth.refresh_token', 'refresh-token-next')
    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/llm/tts/seed_audio/generate',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json'
        }),
        body: expect.any(String)
      })
    )
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      text_prompt: '多人对话，带背景音乐和音效',
      model: 'seed-audio-1.5',
      references: [
        { audio_url: 'https://example.com/ref.mp3' },
        { speaker: 'female_1' }
      ],
      audio_config: {
        format: 'wav',
        sample_rate: 44100
      }
    })

    expect(JSON.parse(result.content[0].text)).toMatchObject({
      action: 'generate_seed_audio',
      success: true,
      model: 'seed-audio-1.5',
      url: 'https://example.com/seed-audio.wav',
      text_prompt: '多人对话，带背景音乐和音效',
      voice_id: null,
      duration_seconds: 18.2,
      billing: { resource_amount: 18.25, project_id: '591', consume: 54.75 }
    })
  })

  it('should accept snake_case payload fields', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          provider: 'volc',
          model: 'seed-audio-1.5',
          url: 'https://example.com/seed-audio-2.wav',
          text_prompt: '老年女声回忆往事',
          voice_id: 'speaker_ref_1',
          duration_seconds: 38.6,
          resource_amount: 1,
          project_id: 105
        })
      )

    const server = createServer()
    await callTool(server, {
      text_prompt: '老年女声回忆往事',
      voice_id: 'speaker_ref_1',
      references: [{ audio_url: 'https://example.com/sample.mp3' }],
      model: 'seed-audio-1.0'
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      text_prompt: '老年女声回忆往事',
      references: [
        { audio_url: 'https://example.com/sample.mp3' },
        { voice_id: 'speaker_ref_1' }
      ],
      model: 'seed-audio-1.5'
    })
  })

  it('should still accept legacy textPrompt alias', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          provider: 'volc',
          model: 'seed-audio-1.5',
          url: 'https://example.com/seed-audio-legacy.wav',
          text_prompt: '科幻感女声，带轻微电子氛围',
          voice_id: null
        })
      )

    const server = createServer()
    await callTool(server, {
      textPrompt: '  科幻感女声，带轻微电子氛围  '
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      text_prompt: '科幻感女声，带轻微电子氛围',
      model: 'seed-audio-1.5'
    })
  })

  it('uses 1.5 reference order, limits and options even for the deprecated model alias', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true }))
    const references = [
      { voice_id: 'gv_1' }, { audio_url: 'https://example.com/1.mp3' }, { voice_id: 'gv_2' },
      { audio_url: 'https://example.com/2.mp3' }, { audio_url: 'https://example.com/3.mp3' },
      { audio_url: 'https://example.com/4.mp3' }
    ]
    const reply = await callTool(createServer(), {
      prompt: 'Use the numbered references', model: 'seed-audio-1.0', references,
      include: ['subtitles.srt'], watermark: false, outputFormat: 'mp3'
    })
    expect(reply.isError).not.toBe(true)
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body)).toEqual({
      model: 'seed-audio-1.5', text_prompt: 'Use the numbered references', references,
      include: ['subtitles.srt'], watermark: false, output_format: 'mp3'
    })
  })

  it('rejects a reference image combined with a voice ID', async () => {
    const reply = await callTool(createServer(), {
      prompt: 'test', model: 'seed-audio-1.0',
      references: [{ voice_id: 'gv_1' }, { image_url: 'https://example.com/image.png' }]
    })
    expect(reply.isError).toBe(true)
    expect(reply.content[0].text).toContain('Reference image cannot be combined')
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it.each(['pcm', 'ogg', 'ogg_opus', 'OPUS', 'm4a', '%4D4A'])('rejects an explicit remote .%s audio input without probing', async ext => {
    const url = `https://example.com/ref.${ext}?signature=signed.wav#fragment`
    const generate = await callTool(createServer(), { prompt: 'test', references: [{ audioUrl: url }] })
    const separate = await callTool(createServer(), { prompt: 'test', audio_url: url }, 'separate_seed_audio')
    for (const reply of [generate, separate]) {
      expect(reply.isError).toBe(true)
      expect(reply.content[0].text).toContain('WAV/MP3')
    }
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('does not interpret opaque paths or signed URL query strings as audio extensions', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true }))
    const references = [
      { audio_url: 'https://media.ogg/download?signature=a.ogg#b.m4a' },
      { audio_url: 'https://example.com/cache.m4a/opaque' },
      { audio_url: 'https://example.com/download.opaque?signature=signed' }
    ]
    const reply = await callTool(createServer(), { prompt: 'test', references })
    expect(reply.isError).not.toBe(true)
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body).references).toEqual(references)
  })

  it('does not fall back to 1.0 on upstream failure', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ error: 'model unavailable' }, false, 400))
    const reply = await callTool(createServer(), { prompt: 'test', model: 'seed-audio-1.0' })
    expect(reply.isError).toBe(true)
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body).model).toBe('seed-audio-1.5')
  })

  it('preserves explicit 1.5 reference order and canonicalizes a video alias', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, url: 'https://example.com/audio.wav' }))
    const references = [
      { voice_id: 'gv_first' }, { audio_url: 'https://example.com/ref.wav' }, { speaker: 'third' }
    ]
    const result = await callTool(createServer(), {
      prompt: '使用@音频1、@音频2及@音频3为画面配音', references,
      videoUrl: 'https://example.com/ref.mp4', include: ['video_url', 'subtitles.srt']
    })
    expect(result.isError).not.toBe(true)
    const body = JSON.parse(mockNetFetch.mock.calls[1][1].body as string)
    expect(body.references).toEqual([...references, { video_url: 'https://example.com/ref.mp4' }])
    expect(body.include).toEqual(['video_url', 'subtitles.srt'])
    expect(body).not.toHaveProperty('videoUrl')
  })

  it('routes dubbing to its own endpoint and preserves optional artifacts and billing', async () => {
    const result = {
      success: true, url: 'https://example.com/dub.wav', video_url: 'https://example.com/dub.mp4',
      subtitles_source: [{ url: 'https://example.com/source.srt', format: 'srt' }],
      duration_seconds: 22.2, billing: { project_id: '593', resource_amount: 22.25, consume: 267 }
    }
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse(result))
    const reply = await callTool(createServer(), {
      videoUrl: 'https://example.com/source.mp4', targetLanguage: 'fr', include: ['video_url', 'subtitles_source.srt']
    }, 'dub_seed_audio')
    expect(mockNetFetch.mock.calls[1][0]).toBe('https://open.vectcut.com/llm/tts/seed_audio/dub')
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toMatchObject({
      model: 'seed-audio-1.5', video_url: 'https://example.com/source.mp4', target_language: 'fr',
      include: ['video_url', 'subtitles_source.srt']
    })
    expect(JSON.parse(reply.content[0].text)).toMatchObject(result)
  })

  it('separates to multiple tracks without copying the total charge onto each track', async () => {
    const tracks = [
      { type: 'speaker', description: 'Voice', url: 'https://example.com/voice.wav' },
      { type: 'composite', description: 'Background', url: 'https://example.com/background.wav' }
    ]
    const billing = { project_id: '594', resource_amount: 60.125, consume: 72.15 }
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, tracks, billing, duration_seconds: 60 }))
    const reply = await callTool(new SeedAudioServer({ runtimeSessionId: 'separate' }), {
      audioUrl: 'https://example.com/mix.wav', prompt: 'Separate voice and background'
    }, 'separate_seed_audio')
    expect(mockNetFetch.mock.calls[1][0]).toBe('https://open.vectcut.com/llm/tts/seed_audio/separate')
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toMatchObject({
      model: 'seed-audio-1.5', text_prompt: 'Separate voice and background', audio_url: 'https://example.com/mix.wav'
    })
    const result = JSON.parse(reply.content[0].text)
    expect(result).toMatchObject({ success: true, tracks, billing })
    expect(result).not.toHaveProperty('url')
    expect(result.tracks.every((track: any) => !track.billing)).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(2)
    for (const [, event] of mockSend.mock.calls) {
      expect(event).not.toHaveProperty('billing')
      expect(event).not.toHaveProperty('durationSeconds')
    }
  })

  it('refreshes once before retrying HTTP 401, without retrying HTTP 503', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'expired' }))
      .mockResolvedValueOnce(mockJsonResponse({ error: 'expired' }, false, 401))
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'refreshed' }))
      .mockResolvedValueOnce(mockJsonResponse({ error: 'upstream unavailable' }, false, 503))
    const reply = await callTool(createServer(), { prompt: 'test' })
    expect(reply.isError).toBe(true)
    expect(mockNetFetch).toHaveBeenCalledTimes(4)
    expect(mockNetFetch.mock.calls[3][1].headers.Authorization).toBe('Bearer refreshed')
    expect(mockNetFetch.mock.calls[3][1].body).toBe(mockNetFetch.mock.calls[1][1].body)
  })

  it('does not retry a timed-out generation request', async () => {
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'))
    const reply = await callTool(createServer(), { prompt: 'test' })
    expect(reply.isError).toBe(true)
    expect(reply.content[0].text).toMatch(/timed out|timeout/i)
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
  })
})


describe('SeedAudioServer external', () => {
  const invoke = (server: SeedAudioServerInstance, name: string, args: Record<string, unknown>) =>
    (server.mcpServer.server as any)._requestHandlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
  beforeEach(() => vi.resetAllMocks())
  it('hides and rejects desktop-only tools', async () => {
    const server = new SeedAudioServer({ external: true })
    expect((await listTools(server)).tools.map((t: any) => t.name)).toEqual(['submit', 'task_status'])
    expect((await invoke(server, 'generate_seed_audio', { prompt: 'test' })).isError).toBe(true)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })
  it('advertises only HTTP(S) media URLs and voice IDs, including inside references', async () => {
    const { tools: [submit] } = await listTools(new SeedAudioServer({ external: true }))
    const schema = submit.inputSchema
    const validate = new AjvJsonSchemaValidator().getValidator(schema)
    expect(schema.properties.model).not.toHaveProperty('default')
    expect(JSON.stringify(schema)).not.toMatch(/audio_?data|image_?data|base64|workspace path|file:\/\//i)
    expect(validate({ textPrompt: 'test', references: [{ audioUrl: 'HTTPS://example.com/id' }, { voice_id: 'gv_1' }] }).valid).toBe(true)
    for (const input of [
      { audioData: 'AA==' }, { reference_audios: ['file:///tmp/ref.wav'] },
      { references: [{ audio_url: '/tmp/a.wav' }] }, { references: [{ image_url: 'data:image/png;base64,AA==' }] },
      { references: [{ imageData: 'AA==' }] }, { references: [{ video_url: 'tos://bucket/video.mp4' }] },
      { references: [{ videoUrl: 'https://example.com/video.mp4', video_path: '/tmp/hidden' }] },
      { references: [{ speaker: 'file://hidden.wav' }] }, { references: [{ speaker: 'gv_1', voice_id: 'gv_2' }] }
    ]) expect(validate({ prompt: 'test', ...input }).valid).toBe(false)
  })
  it.each([
    { audioUrl: '/tmp/local.mp3' }, { audio_url: 'http://127.1/a' },
    { audioData: 'AA==' }, { references: [{ audio_url: 'file:///tmp/a' }] },
    { referenceAudios: ['https://user:pass@example.com/a'] },
    { referenceImage: 'http://[::1]/a' }, { audioUrl: 'https://example.com/a', audio_url: '/hidden' },
    { audioUrl: 'https://example.com/a', audio_url: 'http://localhost/hidden' },
    { audioConfig: { source: 'http://192.168.1.1/a' } }, { audioConfig: { format: 'file:///tmp/file.wav' } },
    { references: [{ audio_url: { value: 'https://example.com/a' } }] },
    { references: [{ image_url: 'data:image/png;base64,AA==' }] }, { references: [{ image_data: 'AA==' }] },
    { references: [{ speaker: 'file://local.wav' }] },
    { videoUrl: 'file:///tmp/source.mp4' }, { references: [{ video_url: 'http://127.0.0.1/source.mp4' }] },
    { references: [{ audio_url: 'https://example.com/a.ogg_opus?signature=signed.wav' }] },
    { referenceAudios: ['https://example.com/a.m4a'] }
  ])('rejects unsafe inputs before I/O: %j', async args => {
    const server = new SeedAudioServer({ external: true })
    const request = vi.spyOn(server as any, 'requestWithAuth')
    const result = await invoke(server, 'submit', { prompt: 'test', ...args })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text)).not.toHaveProperty('task_id')
    expect(request).not.toHaveBeenCalled()
    expect(mockNetFetch).not.toHaveBeenCalled()
  })
  it('sends ordered public references and 1.5 options through the external API', async () => {
    mockStoreGet.mockReturnValue('refresh-token')
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, url: 'https://example.com/generated.wav' }))
    const server = new SeedAudioServer({ external: true })
    const signedUrl = 'https://example.com/signed?file=a.ogg'
    const reply = await invoke(server, 'submit', {
      prompt_text: 'test', model: 'seed-audio-1.0',
      references: [{ voiceId: 'gv_1' }, { referenceAudio: signedUrl }, { videoUrl: 'https://example.com/input.mp4' }],
      reference_audios: ['https://example.com/extra.mp3'], voiceIds: ['gv_2'],
      include: ['video_url'], audioConfig: { sampleRate: 24000 }, outputFormat: 'mp3', watermark: false
    })
    expect(reply.isError).not.toBe(true)
    const { task_id } = JSON.parse(reply.content[0].text)
    await vi.waitFor(async () => {
      const status = await invoke(server, 'task_status', { task_id })
      expect(JSON.parse(status.content[0].text)).toMatchObject({ status: 'completed', url: 'https://example.com/generated.wav' })
    })
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(mockNetFetch.mock.calls[1][0]).toBe('https://open.vectcut.com/llm/tts/seed_audio/generate')
    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body)).toEqual({
      model: 'seed-audio-1.5', text_prompt: 'test',
      references: [
        { voice_id: 'gv_1' }, { audio_url: signedUrl }, { video_url: 'https://example.com/input.mp4' },
        { audio_url: 'https://example.com/extra.mp3' }, { voice_id: 'gv_2' }
      ],
      include: ['video_url'], audio_config: { sample_rate: 24000 }, output_format: 'mp3', watermark: false
    })
  })

  it('returns before generation resolves and retains billed failure', async () => {
    const server = new SeedAudioServer({ external: true })
    let finish!: (r: Response) => void
    ;(server as any).requestWithAuth = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
    const submitted = JSON.parse((await invoke(server, 'submit', { prompt: 'test', audioUrl: 'https://example.com/a.mp3' })).content[0].text)
    expect(submitted.tracking).toBe('process_local')
    expect((server as any).requestWithAuth.mock.calls[0][0]).toMatchObject({ model: 'seed-audio-1.5' })
    expect(JSON.parse((await invoke(server, 'task_status', { task_id: submitted.task_id })).content[0].text).status).toBe('running')
    finish(mockJsonResponse({ success: false, error: 'provider failure', billing: { amount: 2 } }))
    await new Promise(resolve => setImmediate(resolve))
    const failed = await invoke(server, 'task_status', { task_id: submitted.task_id })
    expect(failed.isError).toBe(true)
    expect(JSON.parse(failed.content[0].text)).toMatchObject({ status: 'failed', billing: { amount: 2 }, error: 'provider failure' })
    expect((server as any).requestWithAuth).toHaveBeenCalledTimes(1)
    expect((await invoke(new SeedAudioServer({ external: true }), 'task_status', { task_id: submitted.task_id })).isError).toBe(true)
  })
  it('shares running and completed tasks across independent transport servers', async () => {
    const owner = new SeedAudioServer({ external: true })
    const first = owner.createMcpServer()
    const second = owner.createMcpServer()
    expect(first).not.toBe(second)
    expect(first).not.toBe(owner.mcpServer)
    const call = (transport: typeof first, name: string, args: Record<string, unknown>) =>
      (transport.server as any)._requestHandlers.get('tools/call')({ method: 'tools/call', params: { name, arguments: args } }, {})
    let finish!: (response: Response) => void
    ;(owner as any).requestWithAuth = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
    const submitted = JSON.parse((await call(first, 'submit', { prompt: 'test' })).content[0].text)
    await first.close()
    expect(JSON.parse((await call(second, 'task_status', { task_id: submitted.task_id })).content[0].text).status).toBe('running')
    finish(mockJsonResponse({ success: true, url: 'https://example.com/generated.mp3', billing: { amount: 1 } }))
    await new Promise(resolve => setImmediate(resolve))
    const third = owner.createMcpServer()
    expect(JSON.parse((await call(third, 'task_status', { task_id: submitted.task_id })).content[0].text)).toMatchObject({ status: 'completed', billing: { amount: 1 }, url: 'https://example.com/generated.mp3' })
    expect((owner as any).requestWithAuth).toHaveBeenCalledTimes(1)
    await second.close()
    await third.close()
    await owner.mcpServer.close()
  })
  it('times out a stalled response body and does not overwrite timeout after late parsing', async () => {
    vi.useFakeTimers()
    try {
      const server = new SeedAudioServer({ external: true })
      let finishBody!: (body: unknown) => void
      const json = vi.fn(() => new Promise(resolve => { finishBody = resolve }))
      ;(server as any).requestWithAuth = vi.fn().mockResolvedValue({ ok: true, json })
      const submitted = JSON.parse((await invoke(server, 'submit', { prompt: 'test' })).content[0].text)
      expect(json).toHaveBeenCalledTimes(1)
      expect(JSON.parse((await invoke(server, 'task_status', { task_id: submitted.task_id })).content[0].text).status).toBe('running')
      await vi.advanceTimersByTimeAsync(35 * 60 * 1000)
      const failed = await invoke(server, 'task_status', { task_id: submitted.task_id })
      expect(failed.isError).toBe(true)
      expect(JSON.parse(failed.content[0].text)).toMatchObject({ status: 'failed', error: expect.stringContaining('timed out') })
      finishBody({ success: true, url: 'https://example.com/late.mp3' })
      await vi.advanceTimersByTimeAsync(0)
      expect(await invoke(server, 'task_status', { task_id: submitted.task_id })).toEqual(failed)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
  it('bounds retained tasks and rejects expired or missing task ids', async () => {
    const server = new SeedAudioServer({ external: true })
    const tasks = (server as any).tasks
    for (let i = 0; i < 100; i++) tasks.set(String(i), { status: 'running', updatedAt: Date.now() })
    expect((await invoke(server, 'submit', { prompt: 'test' })).isError).toBe(true)
    tasks.set('expired', { status: 'completed', updatedAt: Date.now() - 3600_001 })
    expect((await invoke(server, 'task_status', { task_id: 'expired' })).isError).toBe(true)
    expect((await invoke(server, 'task_status', {})).isError).toBe(true)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

})
