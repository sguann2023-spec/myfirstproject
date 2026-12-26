const mockSaveArtifact = vi.hoisted(() => vi.fn(async () => '/workspace/artifact/generated'))
vi.mock('../filesystem/tools/download', () => ({ saveArtifactFile: mockSaveArtifact }))
vi.mock('@main/services/WindowService', () => ({ windowService: { getMainWindow: vi.fn(() => ({ isDestroyed: () => false, webContents: { send: mockVideoSend } })) } }))
const { mockVideoSend } = vi.hoisted(() => ({ mockVideoSend: vi.fn() }))
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockNetFetch, mockStat, mockStoreGet, mockStoreSet, mockUploadLocalFile, mockWriteFile, mockRename, mockReadFile, mockExistsSync, mockGetDataPath } = vi.hoisted(() => ({
  mockNetFetch: vi.fn(),
  mockStat: vi.fn(),
  mockStoreGet: vi.fn(),
  mockStoreSet: vi.fn(),
  mockUploadLocalFile: vi.fn(),
  mockWriteFile: vi.fn(),
  mockRename: vi.fn(),
  mockReadFile: vi.fn(),
  mockExistsSync: vi.fn(),
  mockGetDataPath: vi.fn()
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

vi.mock('node:fs/promises', () => ({
  stat: mockStat,
  writeFile: mockWriteFile,
  rename: mockRename,
  readFile: mockReadFile
}))

vi.mock('node:fs', () => ({
  existsSync: mockExistsSync
}))

vi.mock('@main/utils', () => ({
  getDataPath: mockGetDataPath
}))

vi.mock('@main/services/OssUploadService', () => ({
  ossUploadService: {
    uploadLocalFile: mockUploadLocalFile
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

import VideoGenerateServer, { type VideoAudioReview } from '../video-generate'

type VideoGenerateServerInstance = InstanceType<typeof VideoGenerateServer>

function createServer(options?: ConstructorParameters<typeof VideoGenerateServer>[0]) {
  return new VideoGenerateServer(options)
}

async function callTool(
  server: VideoGenerateServerInstance,
  args: Record<string, unknown>,
  toolName = 'generate_video',
  extra: { signal?: AbortSignal } = {}
) {
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (!callToolHandler) {
    throw new Error('No tools/call handler registered')
  }
  return callToolHandler({ method: 'tools/call', params: { name: toolName, arguments: args } }, extra)
}

async function listTools(server: VideoGenerateServerInstance) {
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const listHandler = handlers?.get('tools/list')
  if (!listHandler) {
    throw new Error('No tools/list handler registered')
  }
  return listHandler({ method: 'tools/list', params: {} }, {})
}

async function listToolsFromMcpServer(mcpServer: VideoGenerateServerInstance['mcpServer']) {
  const handlers = (mcpServer.server as any)._requestHandlers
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

describe('VideoGenerateServer', () => {
  beforeEach(() => {
    mockNetFetch.mockReset()
    mockNetFetch.mockImplementation(async (url: string) => {
      if (!url.includes('/aivideo/task_status?')) throw new Error(`Unexpected fetch: ${url}`)
      return mockJsonResponse({ status: 'succeeded', video_url: 'https://example.com/result.mp4' })
    })
    mockStat.mockReset()
    mockStoreGet.mockReset()
    mockStoreSet.mockReset()
    mockUploadLocalFile.mockReset()
    mockWriteFile.mockReset()
    mockRename.mockReset()
    mockReadFile.mockReset()
    mockExistsSync.mockReset()
    mockGetDataPath.mockReset()
    mockWriteFile.mockResolvedValue(undefined)
    mockRename.mockResolvedValue(undefined)
    mockReadFile.mockRejectedValue(new Error('no cache manifest'))
    mockExistsSync.mockReturnValue(false)
    mockGetDataPath.mockReturnValue('/data/video-model-samples')
    mockStoreGet.mockImplementation((key: string) => (key === 'auth.refresh_token' ? 'refresh-token' : undefined))
    mockStat.mockResolvedValue({
      isFile: () => true
    })
  })

  it('should expose generate_video and get_video_capabilities tools', async () => {
    const server = createServer()
    const result = await listTools(server)

    expect(result.tools).toHaveLength(2)
    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual(['generate_video', 'get_video_capabilities'])
  })

  it('describes the sound-first workflow for real and fictional speaking characters', async () => {
    const { tools: [generateVideo] } = await listTools(createServer())
    expect(generateVideo.description).toContain('real or fictional, including avatars and motion comics')
    expect(generateVideo.description).toContain('use the `sound` MCP before video generation')
    expect(generateVideo.description).toContain('Call `mcp__vectcut__sound__generate_seed_audio`')
    expect(generateVideo.description).not.toContain('mcp__vectcut__soundSubmit')
    expect(generateVideo.description).toContain('Do not use speech-generate (generate_speech) for character lines')
    expect(generateVideo.description).toContain('For a photo-driven talking avatar, use AI video generation')
    expect(generateVideo.inputSchema.properties.content.description).toContain('as reference_audio')
    expect(generateVideo.inputSchema.properties.content.description).toContain('specify lip-sync')

    const { tools: [submit] } = await listTools(new VideoGenerateServer({ external: true }))
    expect(submit.description).toContain('call `mcp__vectcut__soundSubmit` and wait for `mcp__vectcut__soundTaskStatus`')
    expect(submit.description).not.toContain('mcp__vectcut__sound__generate_seed_audio')
    expect(submit.description).toContain('role:"reference_audio"')
  })

  it('describes local references as tool-internal uploads instead of pre-upload requirements', async () => {
    const server = createServer()
    const result = await listTools(server)
    const generateVideoTool = result.tools.find((tool: { name: string }) => tool.name === 'generate_video')

    expect(generateVideoTool).toBeTruthy()
    expect(generateVideoTool.description).toContain('uploaded internally before submission')
    expect(generateVideoTool.description).toContain('Use workspace upload only when')
    expect(generateVideoTool.description).not.toContain('Prefer remotely accessible URLs produced by workspace upload')

    const properties = generateVideoTool.inputSchema?.properties ?? {}
    expect(properties.content.description).toContain('uploaded internally before submission')
    expect(properties.action).toBeUndefined()
    expect(properties.taskId).toBeUndefined()
    expect(properties.generate_audio).toBeUndefined()
    expect(properties.generateAudio).toBeUndefined()
    expect(generateVideoTool.description).not.toContain('backward compatibility')
    expect(properties.prompt).toBeUndefined()
    expect(properties.images).toBeUndefined()
    expect(properties.referenceImages).toBeUndefined()
    expect(properties.referenceVideos).toBeUndefined()
    expect(properties.referenceAudios).toBeUndefined()
  })

  it.each([{}, { generate_audio: false }, { generateAudio: false }, { generate_audio: true, generateAudio: true }])(
    'omits removed audio generation controls from submission: %j', async (audioArgs) => {
      const server = createServer() as any
      const { payload } = await server.buildVideoSubmitPayload({
        content: [{ type: 'text', text: 'A moving camera shot' }],
        ...audioArgs
      })
      expect(payload).not.toHaveProperty('generate_audio')
      expect(payload).not.toHaveProperty('generateAudio')
    }
  )

  it.each(['submit', 'status'])('does not let stale action=%s bypass internal waiting', async (action) => {
    const server = createServer() as any
    const completed = { content: [{ type: 'text', text: 'completed video' }] }
    const wait = vi.spyOn(server, 'submitAndWaitVideoTask').mockResolvedValue(completed)
    const submit = vi.spyOn(server, 'submitVideoTask')
    const status = vi.spyOn(server, 'getVideoTaskStatus')

    expect(await callTool(server, { action, content: [{ type: 'text', text: 'test' }] })).toEqual(completed)
    expect(wait).toHaveBeenCalledOnce()
    expect(submit).not.toHaveBeenCalled()
    expect(status).not.toHaveBeenCalled()
  })

  describe('audio review for internal video generation', () => {
    const brief = 'Match the speaker’s lip movements to the provided line.'
    const text = { type: 'text', text: brief }
    const portrait = { type: 'image_url', image_url: { url: '/tmp/portrait.png' }, role: 'reference_image' }
    const referenceVideo = { type: 'video_url', video_url: { url: '/tmp/guide.mp4' }, role: 'reference_video' }
    const dialoguePath = '/tmp/dialogue.wav'
    const musicUrl = 'https://example.com/music.mp3'
    const dialogue = { type: 'audio_url', audio_url: { url: dialoguePath }, role: 'reference_audio' }
    const music = { type: 'audio_url', audio_url: { url: musicUrl }, role: 'reference_audio' }
    const mixPreview = '/tmp/postprocessed-mix.wav'
    const confirmationFields = {
      approve: true,
      confirmed: true,
      answers: { audioReview: 'approve' },
      structuredAnswers: { audioReview: 'approve' }
    }
    const happyWanDialogueArgs = {
      model: 'happywan',
      generationMode: 'reference',
      audioIntent: 'on_screen_dialogue',
      content: [text, portrait, referenceVideo, dialogue]
    }

    function mockSuccessfulGeneration(model?: string) {
      mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
      if (model) {
        mockNetFetch.mockResolvedValueOnce(mockJsonResponse({
          capabilities: { [model]: { reference_supported: true, resolutions: {} } },
          prices: {}
        }))
      }
      mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ task_id: 'reviewed-task', status: 'queued' }))
    }

    function expectNoSubmission() {
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
      expect(mockNetFetch).not.toHaveBeenCalled()
    }

    function submittedPayload() {
      const submissions = mockNetFetch.mock.calls.filter(([url]) => String(url).endsWith('/generate_ai_video'))
      expect(submissions).toHaveLength(1)
      return JSON.parse(String(submissions[0][1]?.body))
    }

    it('requires an explicit audio intent and exposes an optional mix preview, not confirmation flags', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>()
      const { tools: [tool] } = await listTools(createServer({ reviewAudio }))
      const { properties, required } = tool.inputSchema

      expect(required).toContain('audioIntent')
      expect(properties.audioIntent).toMatchObject({ type: 'string' })
      expect([...properties.audioIntent.enum].sort()).toEqual(['no_on_screen_dialogue', 'on_screen_dialogue'])
      expect(properties.audioMixPreview).toMatchObject({ type: 'string' })
      expect(required).not.toContain('audioMixPreview')
      expect(properties).not.toHaveProperty('approve')
      expect(properties).not.toHaveProperty('confirmed')
      expect(tool.description).toContain('automatically runs an audio quality check and displays an inline audio review card')
      expect(tool.description).toContain('Do not call a separate AskUserQuestion for this same listening review')
      expect(tool.description).toContain('The videoModelPicker via AskUserQuestion is still used for model and resolution selection')
    })

    it('reviews HappyWan dialogue with image and video guides before any upload or backend request', async () => {
      const signal = new AbortController().signal
      let approve!: (decision: 'approve') => void
      const approval = new Promise<'approve'>((resolve) => { approve = resolve })
      let startReview!: () => void
      const reviewStarted = new Promise<void>((resolve) => { startReview = resolve })
      const reviewAudio = vi.fn<VideoAudioReview>().mockImplementation(() => {
        startReview()
        return approval
      })
      mockSuccessfulGeneration('happywan')
      const uploadedUrls: Record<string, string> = {
        '/tmp/portrait.png': 'https://oss.example.com/portrait.png',
        '/tmp/guide.mp4': 'https://oss.example.com/guide.mp4',
        [dialoguePath]: 'https://oss.example.com/dialogue.wav'
      }
      mockUploadLocalFile.mockImplementation(async (source: string) => ({ signedPublicUrl: uploadedUrls[source] }))

      const pending = callTool(createServer({ reviewAudio }), {
        ...happyWanDialogueArgs,
        content: [...happyWanDialogueArgs.content, music],
        audioMixPreview: mixPreview,
        ...confirmationFields
      }, 'generate_video', { signal })

      try {
        await Promise.race([reviewStarted, pending])
        expect(reviewAudio).toHaveBeenCalledExactlyOnceWith({
          dialogue: true,
          sources: [dialoguePath, musicUrl],
          mixPreview,
          brief: expect.stringContaining(brief)
        }, expect.objectContaining({ signal }))
        expectNoSubmission()
      } finally {
        approve('approve')
        await pending
      }

      const result = await pending
      expect(result.isError).not.toBe(true)
      expect(JSON.parse(result.content[0].text)).toMatchObject({ task_id: 'reviewed-task', status: 'succeeded' })
      expect(mockUploadLocalFile.mock.calls.map(([source]) => source).sort()).toEqual(Object.keys(uploadedUrls).sort())
      expect(submittedPayload()).toEqual({
        model: 'happywan',
        content: [
          text,
          { ...portrait, image_url: { url: uploadedUrls['/tmp/portrait.png'] } },
          { ...referenceVideo, video_url: { url: uploadedUrls['/tmp/guide.mp4'] } },
          { ...dialogue, audio_url: { url: uploadedUrls[dialoguePath] } },
          music
        ]
      })
    })

    it('uploads the approved dialogue snapshot instead of the original and disposes it after upload', async () => {
      const snapshotPath = '/tmp/approved-dialogue.wav'
      const uploadedSnapshotUrl = 'https://oss.example.com/approved-dialogue.wav'
      const dispose = vi.fn(async () => {})
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue({ sources: [snapshotPath], dispose })
      mockSuccessfulGeneration()
      mockUploadLocalFile.mockResolvedValue({ signedPublicUrl: uploadedSnapshotUrl })

      const result = await callTool(createServer({ reviewAudio }), {
        audioIntent: 'on_screen_dialogue',
        content: [text, dialogue]
      })

      expect(result.isError).not.toBe(true)
      expect(reviewAudio).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sources: [dialoguePath] }), expect.any(Object))
      expect(mockUploadLocalFile).toHaveBeenCalledExactlyOnceWith(snapshotPath, expect.any(Object))
      expect(dispose).toHaveBeenCalledOnce()
      expect(mockUploadLocalFile).toHaveBeenCalledBefore(dispose)
      expect(submittedPayload()).toEqual({ content: [text, { ...dialogue, audio_url: { url: uploadedSnapshotUrl } }] })
    })

    it('submits HappyWan visual guides without review when there is no on-screen dialogue or audio reference', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('cancel')
      mockSuccessfulGeneration('happywan')
      mockUploadLocalFile
        .mockResolvedValueOnce({ signedPublicUrl: 'https://oss.example.com/portrait.png' })
        .mockResolvedValueOnce({ signedPublicUrl: 'https://oss.example.com/guide.mp4' })
      const silentBrief = { type: 'text', text: 'Keep the person silent and use the guide for camera movement.' }

      const result = await callTool(createServer({ reviewAudio }), {
        ...happyWanDialogueArgs,
        audioIntent: 'no_on_screen_dialogue',
        content: [silentBrief, portrait, referenceVideo]
      })

      expect(result.isError).not.toBe(true)
      expect(reviewAudio).not.toHaveBeenCalled()
      expect(mockUploadLocalFile).toHaveBeenCalledTimes(2)
      expect(submittedPayload()).toMatchObject({
        model: 'happywan',
        content: [silentBrief, expect.objectContaining({ role: 'reference_image' }), expect.objectContaining({ role: 'reference_video' })]
      })
    })

    it.each([
      { type: 'audio_url', audio_url: { url: musicUrl } },
      { audio_url: musicUrl },
      { role: 'reference_audio', audio_url: { url: musicUrl } }
    ])('reviews non-dialogue audio detected in content: %j', async (audio) => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      mockSuccessfulGeneration()

      const result = await callTool(createServer({ reviewAudio }), {
        audioIntent: 'no_on_screen_dialogue',
        content: [{ type: 'text', text: 'Use music only, with no speaking.' }, audio]
      })

      expect(result.isError).not.toBe(true)
      expect(reviewAudio).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        dialogue: false,
        sources: [musicUrl]
      }), expect.any(Object))
      expect(submittedPayload()).toMatchObject({ content: [expect.any(Object), audio] })
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
    })

    it('reviews a postprocessed mix preview without adding it to the video model’s references', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      const musicBrief = { type: 'text', text: 'The soundtrack will be added in post; nobody speaks on screen.' }
      mockSuccessfulGeneration()

      const result = await callTool(createServer({ reviewAudio }), {
        audioIntent: 'no_on_screen_dialogue',
        audioMixPreview: mixPreview,
        content: [musicBrief]
      })

      expect(result.isError).not.toBe(true)
      expect(reviewAudio).toHaveBeenCalledExactlyOnceWith({
        dialogue: false,
        sources: [],
        mixPreview,
        brief: musicBrief.text
      }, expect.any(Object))
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
      expect(submittedPayload()).toEqual({ content: [musicBrief] })
    })

    it('rejects HappyWan on-screen dialogue without an actual dialogue reference, even with a mix preview', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      const result = await callTool(createServer({ reviewAudio }), {
        ...happyWanDialogueArgs,
        content: [text, portrait, referenceVideo],
        audioMixPreview: mixPreview
      })

      expect(result.isError).toBe(true)
      expect(reviewAudio).not.toHaveBeenCalled()
      expectNoSubmission()
    })

    it.each([
      ['absent with visual-only content', { content: [text, portrait, referenceVideo] }],
      ['absent with audio-guided content', { content: happyWanDialogueArgs.content }],
      ['empty', { content: happyWanDialogueArgs.content, audioIntent: '' }],
      ['unknown', { content: happyWanDialogueArgs.content, audioIntent: 'auto' }],
      ['not a string', { content: happyWanDialogueArgs.content, audioIntent: true }]
    ])('rejects audioIntent at runtime when it is %s', async (_label, args) => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      const result = await callTool(createServer({ reviewAudio }), { model: 'happywan', ...args })

      expect(result.isError).toBe(true)
      expect(reviewAudio).not.toHaveBeenCalled()
      expectNoSubmission()
    })

    it.each([
      { type: 'audio_url' },
      { role: 'reference_audio' },
      { audio_url: { url: '' } },
      { type: 'audio_url', audio_url: { url: 123 } },
      { type: 'audio_url', audio_url: { url: 'relative/dialogue.wav' } },
      { audio_url: 'data:audio/wav;base64,AA' }
    ])('rejects malformed or unsupported audio references without uploading or calling the backend: %j', async (invalidAudio) => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      mockSuccessfulGeneration('happywan')
      mockUploadLocalFile.mockResolvedValue({ signedPublicUrl: 'https://oss.example.com/guide' })

      const result = await callTool(createServer({ reviewAudio }), {
        ...happyWanDialogueArgs,
        audioIntent: 'no_on_screen_dialogue',
        content: [text, portrait, referenceVideo, invalidAudio]
      })

      expect(result.isError).toBe(true)
      expectNoSubmission()
    })

    it('rejects a non-string mix preview before reviewing or submitting', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('approve')
      const result = await callTool(createServer({ reviewAudio }), {
        ...happyWanDialogueArgs,
        audioMixPreview: { url: mixPreview }
      })

      expect(result.isError).toBe(true)
      expect(reviewAudio).not.toHaveBeenCalled()
      expectNoSubmission()
    })

    it.each(['cancel', 'revise', 'error'] as const)('does not upload or submit when audio review ends with %s', async (decision) => {
      const reviewAudio = vi.fn<VideoAudioReview>()
      if (decision === 'error') reviewAudio.mockRejectedValue(new Error('review unavailable'))
      else reviewAudio.mockResolvedValue(decision)

      const result = await callTool(createServer({ reviewAudio }), { ...happyWanDialogueArgs, ...confirmationFields })

      expect(result.isError).toBe(true)
      expect(reviewAudio).toHaveBeenCalledOnce()
      expectNoSubmission()
    })

    it('returns revision feedback to the agent without uploading, submitting, or entering snapshot cleanup', async () => {
      const feedback = '对白稍慢一些，尾句加停顿。\n背景音乐降低一点。'
      const dispose = vi.fn(async () => {})
      const revision = { decision: 'revise' as const, feedback, dispose }
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue(revision)

      const result = await callTool(createServer({ reviewAudio }), { ...happyWanDialogueArgs, ...confirmationFields })

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('No video was submitted')
      expect(result.content[0].text).toContain('without asking the user to repeat it')
      expect(result.content[0].text).toContain(feedback)
      expect(reviewAudio).toHaveBeenCalledOnce()
      expect(dispose).not.toHaveBeenCalled()
      expectNoSubmission()
    })

    it('does not upload or submit if the MCP request is aborted during audio review', async () => {
      const controller = new AbortController()
      const reviewAudio = vi.fn<VideoAudioReview>().mockImplementation(async () => {
        controller.abort()
        return 'approve'
      })

      const result = await callTool(createServer({ reviewAudio }), happyWanDialogueArgs, 'generate_video', {
        signal: controller.signal
      })

      expect(result.isError).toBe(true)
      expect(reviewAudio).toHaveBeenCalledExactlyOnceWith(expect.any(Object), expect.objectContaining({ signal: controller.signal }))
      expectNoSubmission()
    })

    it('keeps internal generation without an injected reviewer compatible', async () => {
      const server = createServer()
      const { tools: [tool] } = await listTools(server)
      expect(tool.inputSchema.properties).not.toHaveProperty('audioIntent')
      expect(tool.inputSchema.properties).not.toHaveProperty('audioMixPreview')
      const content = [text, { ...dialogue, audio_url: { url: 'https://example.com/dialogue.wav' } }]
      mockSuccessfulGeneration()

      const result = await callTool(server, { content })

      expect(result.isError).not.toBe(true)
      expect(submittedPayload()).toEqual({ content })
    })

    it('does not run the injected reviewer on external submit', async () => {
      const reviewAudio = vi.fn<VideoAudioReview>().mockResolvedValue('cancel')
      const server = createServer({ external: true, reviewAudio })
      const { tools: [tool] } = await listTools(server)
      expect(tool.inputSchema.properties).not.toHaveProperty('audioIntent')
      expect(tool.inputSchema.properties).not.toHaveProperty('audioMixPreview')
      const externalContent = [text, { ...dialogue, audio_url: { url: 'https://example.com/dialogue.wav' } }]
      mockSuccessfulGeneration()

      const result = await callTool(server, { content: externalContent }, 'submit')

      expect(result.isError).not.toBe(true)
      expect(reviewAudio).not.toHaveBeenCalled()
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
      expect(submittedPayload()).toEqual({ content: externalContent })
    })
  })

  it('should return filtered video capabilities', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              display_name: 'Seedance 2.0',
              description: '高质量视频生成',
              badges: ['限时优惠'],
              icon: 'https://example.com/seedance.svg',
              reference_supported: true,
              first_frame_extend_supported: true,
              first_last_frame_supported: true,
              multi_image_reference_supported: true,
              generate_audio_supported: true,
              seedance_offline_supported: false,
              super_resolve_supported: true,
              gen_durations: [4, 5, 6],
              generation_modes: [
                {
                  value: 'text_to_video',
                  label: '文生视频',
                  price_group: 'standard',
                  offline_price_group: ''
                },
                {
                  value: 'first_frame',
                  label: '首帧生成',
                  price_group: 'standard',
                  offline_price_group: ''
                },
                {
                  value: 'first_last_frame',
                  label: '首尾帧',
                  price_group: 'standard',
                  offline_price_group: ''
                },
                {
                  value: 'reference',
                  label: '参考生成',
                  price_group: 'reference_video',
                  offline_price_group: ''
                }
              ],
              resolutions: {
                '720p': [
                  { ratio: '16:9', size: '1280x720' },
                  { ratio: '9:16', size: '720x1280' }
                ],
                '1080p': [{ ratio: '16:9', size: '1920x1080' }]
              }
            }
          },
          prices: {
            'seedance-2.0': {
              standard: {
                '720p': {
                  project_id: '88',
                  resource_points_per_unit: 12
                }
              }
            }
          }
        })
      )

    const server = createServer()
    const result = await callTool(
      server,
      {
        model: 'seedance-2.0',
        ratio: '9:16'
      },
      'get_video_capabilities'
    )

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/llm/video/model_capabilities',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
          'X-Client-Type': 'pc'
        })
      })
    )

    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'capabilities',
      requested_model: 'seedance-2.0',
      resolved_model: 'seedance-2.0',
      models: [
        {
          model: 'seedance-2.0',
          display_name: 'Seedance 2.0',
          description: '高质量视频生成',
          badges: ['限时优惠'],
          icon: 'https://example.com/seedance.svg',
          reference_supported: true,
          real_person_reference: false,
          first_frame_extend_supported: true,
          first_last_frame_supported: true,
          multi_image_reference_supported: true,
          silent_video_supported: true,
          seedance_offline_supported: false,
          super_resolve_supported: true,
          gen_durations: [4, 5, 6],
          generation_modes: [
            {
              value: 'text_to_video',
              label: '文生视频',
              price_group: 'standard',
              offline_price_group: ''
            },
            {
              value: 'first_frame',
              label: '首帧生成',
              price_group: 'standard',
              offline_price_group: ''
            },
            {
              value: 'first_last_frame',
              label: '首尾帧',
              price_group: 'standard',
              offline_price_group: ''
            },
            {
              value: 'reference',
              label: '参考生成',
              price_group: 'reference_video',
              offline_price_group: ''
            }
          ],
          resolutions: {
            '720p': [{ ratio: '9:16', size: '720x1280' }]
          },
          price: {
            standard: {
              '720p': {
                project_id: '88',
                resource_points_per_unit: 12
              }
            }
          }
        }
      ]
    })
  })

  it('downloads sample videos by backend version and refreshes the local cache only when the version changes', async () => {
    const sampleUrl = 'https://player.install-ai-guider.top/example/video-model-samples/wan3.0.mp4'
    const caps = (version: string) => ({
      capabilities: {
        'wan3.0': {
          display_name: 'Wan3.0',
          resolutions: { '720p': [{ ratio: '16:9', size: '1280x720' }] }
        }
      },
      prices: {},
      samples: { 'wan3.0': { url: `${sampleUrl}?v=${version}`, version } }
    })
    const sampleResponse = {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array(2048).buffer
    } as Response
    const token = () => mockJsonResponse({ access_token: 'access-token', expires_in: 3600 })

    mockNetFetch
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(mockJsonResponse(caps('v1')))
      .mockResolvedValueOnce(sampleResponse)
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(mockJsonResponse(caps('v2')))
      .mockResolvedValueOnce(sampleResponse)
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(mockJsonResponse(caps('v2')))

    // First encounter: no cache -> download and expose the cached local path.
    const first = await callTool(createServer(), {}, 'get_video_capabilities')
    expect(JSON.parse(first.content[0].text).models[0].sample_video).toBe('/data/video-model-samples/wan3.0.mp4')
    expect(mockNetFetch).toHaveBeenCalledTimes(3)
    expect(mockRename).toHaveBeenCalledWith(
      '/data/video-model-samples/wan3.0.mp4.tmp',
      '/data/video-model-samples/wan3.0.mp4'
    )

    // Backend bumps the version -> re-download even though a file already exists.
    const second = await callTool(createServer(), {}, 'get_video_capabilities')
    expect(JSON.parse(second.content[0].text).models[0].sample_video).toBe('/data/video-model-samples/wan3.0.mp4')
    expect(mockNetFetch).toHaveBeenCalledTimes(6)

    // Fresh process (module state reset) with a matching on-disk manifest -> no re-download.
    mockReadFile.mockResolvedValue(
      JSON.stringify({ 'wan3.0': { version: 'v2', file: '/data/video-model-samples/wan3.0.mp4' } })
    )
    mockExistsSync.mockReturnValue(true)
    vi.resetModules()
    const FreshServer = (await import('../video-generate')).default
    const third = await callTool(new FreshServer(), {}, 'get_video_capabilities')
    expect(JSON.parse(third.content[0].text).models[0].sample_video).toBe('/data/video-model-samples/wan3.0.mp4')
    expect(mockNetFetch).toHaveBeenCalledTimes(8)
  })

  it.each([true, false])('exposes silent output support (%s) to agents while preserving the IPC field', async (supported) => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
      .mockResolvedValueOnce(mockJsonResponse({
        capabilities: { 'minimax-h3': { generate_audio_supported: supported } }
      }))

    const server = createServer()
    const ipcResult = await server.listVideoCapabilities()
    expect(ipcResult.models[0].generate_audio_supported).toBe(supported)

    const result = await callTool(server, {}, 'get_video_capabilities')
    const model = JSON.parse(result.content[0].text).models[0]
    expect(model.silent_video_supported).toBe(supported)
    expect(model).not.toHaveProperty('generate_audio_supported')
  })

  it('should cache video model list from capabilities', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-1.5-pro': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            },
            'seedance-2.0-fast': {
              resolutions: {
                '480p': [{ ratio: '16:9', size: '864x496' }]
              }
            }
          },
          prices: {}
        })
      )

    const server = createServer()
    const first = await server.getVideoModelList()
    const second = await server.getVideoModelList()

    expect(first).toEqual({
      models: ['seedance-1.5-pro', 'seedance-2.0-fast'],
      defaultModel: ''
    })
    expect(second).toEqual(first)
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
  })

  it('should create a fresh MCP server instance for each bridge session', async () => {
    const server = createServer()

    const freshMcpServer = server.createMcpServer()
    const originalTools = await listTools(server)
    const freshTools = await listToolsFromMcpServer(freshMcpServer)

    expect(freshMcpServer).not.toBe(server.mcpServer)
    expect(freshTools.tools).toEqual(originalTools.tools)
  })

  it('should submit and wait for a basic video generation task by default', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-1.5-pro': {
              resolutions: {
                '1080p': [{ ratio: '9:16', size: '1080x1920' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-123'
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          draft_id: 'dfd_video_123',
          draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_video_123',
          id: 'video-task-123',
          progress: 100,
          status: 'succeeded',
          video_url: 'https://example.com/result.mp4'
        })
      )

    const server = createServer()
    const result = await callTool(server, {
      content: [
        {
          type: 'text',
          text: '猫咪开车疾驰，开出跑道'
        }
      ],
      model: 'seedance-1.5-pro',
      resolution: '1080x1920',
      gen_duration: 10
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      3,
      'https://open.vectcut.com/cut_jianying/generate_ai_video',
      expect.objectContaining({
        method: 'POST'
      })
    )
    expect(mockNetFetch).toHaveBeenNthCalledWith(
      4,
      'https://open.vectcut.com/cut_jianying/aivideo/task_status?task_id=video-task-123',
      expect.objectContaining({
        method: 'GET'
      })
    )
    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      content: [
        {
          type: 'text',
          text: '猫咪开车疾驰，开出跑道'
        }
      ],
      model: 'seedance-1.5-pro',
      resolution: '1080x1920',
      gen_duration: 10,
    })

    expect(JSON.parse(result.content[0].text)).toMatchObject({
      provider: 'vectcut',
      action: 'submit_and_wait',
      task_id: 'video-task-123',
      status: 'succeeded',
      output: {
        draft_id: 'dfd_video_123',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_video_123',
        video_url: 'https://example.com/result.mp4'
      }
    })
  })

  it.each(['insufficient_balance', 'backend_timeout; task_id=video-task-failed'])(
    'preserves raw failed-task diagnostics for %s',
    async (error) => {
      mockNetFetch
        .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
        .mockResolvedValueOnce(mockJsonResponse({
          capabilities: { 'seedance-2.0': { resolutions: {} } },
          prices: {}
        }))
        .mockResolvedValueOnce(mockJsonResponse({ status: 'ok', task_id: 'video-task-failed' }))
        .mockResolvedValueOnce(mockJsonResponse({ status: 'failed', error }))

      const result = await callTool(createServer(), {
        model: 'seedance-2.0',
        content: [{ type: 'text', text: 'A cat driving' }]
      })

      expect(result).toEqual({
        content: [{ type: 'text', text: `Error: Video generation task failed: ${error}` }],
        isError: true
      })
    }
  )

  it('should keep super_resolve in submission payload', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'minimax-h3-max': {
              super_resolve_supported: true,
              resolutions: {
                '480p': [{ ratio: '16:9', size: '864x496' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-super-resolve'
        })
      )

    const server = createServer()
    await callTool(server, {
      content: [
        {
          type: 'text',
          text: '月球上一个人类基地内的日常生活'
        }
      ],
      model: 'minimax-h3-max',
      resolution: '864x496',
      gen_duration: 5,
      super_resolve: true
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      content: [
        {
          type: 'text',
          text: '月球上一个人类基地内的日常生活'
        }
      ],
      model: 'minimax-h3-max',
      resolution: '864x496',
      gen_duration: 5,
      super_resolve: true,
    })
  })

  it('should resolve video model aliases before submission', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-456'
        })
      )

    const server = createServer()
    const result = await callTool(server, {
      content: [
        {
          type: 'text',
          text: '一位女孩在海边奔跑'
        }
      ],
      model: 'doubao-seedance-2-0'
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      content: [
        {
          type: 'text',
          text: '一位女孩在海边奔跑'
        }
      ],
      model: 'seedance-2.0',
    })
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      requested_model: 'doubao-seedance-2-0',
      resolved_model: 'seedance-2.0'
    })
  })

  it('should upload local multimodal references inside content before submission', async () => {
    mockUploadLocalFile
      .mockResolvedValueOnce({
        signedPublicUrl: 'https://oss.example.com/reference/start.png?token=1'
      })
      .mockResolvedValueOnce({
        signedPublicUrl: 'https://oss.example.com/reference/music.mp3?token=1'
      })

    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-local-ref'
        })
      )

    const server = createServer()
    const result = await callTool(server, {
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '生成一条 9:16 的广告视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: '/tmp/start.png'
          },
          role: 'reference_image'
        },
        {
          type: 'audio_url',
          audio_url: {
            url: 'file:///tmp/music.mp3'
          },
          role: 'reference_audio'
        }
      ],
      gen_duration: 8,
      generateAudio: true
    })

    expect(mockUploadLocalFile).toHaveBeenNthCalledWith(
      1,
      '/tmp/start.png',
      expect.objectContaining({
        objectKeyPrefix: 'vectcut_ai_video_reference_'
      })
    )
    expect(mockUploadLocalFile).toHaveBeenNthCalledWith(
      2,
      '/tmp/music.mp3',
      expect.objectContaining({
        objectKeyPrefix: 'vectcut_ai_video_reference_'
      })
    )
    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '生成一条 9:16 的广告视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://oss.example.com/reference/start.png?token=1'
          },
          role: 'reference_image'
        },
        {
          type: 'audio_url',
          audio_url: {
            url: 'https://oss.example.com/reference/music.mp3?token=1'
          },
          role: 'reference_audio'
        }
      ],
      gen_duration: 8,
    })
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      prepared_references: [
        expect.objectContaining({
          mediaType: 'image',
          sourceKind: 'local_file'
        }),
        expect.objectContaining({
          mediaType: 'audio',
          sourceKind: 'local_file'
        })
      ]
    })
  })

  it('should preserve structured content instead of reshaping it into classic image arrays', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-1.5-pro': {
              resolutions: {
                '720p': [{ ratio: '9:16', size: '720x1280' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-seedance15'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '生成一个女生在海边慢慢回头的镜头'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/first-frame.png'
          },
          role: 'reference_image'
        }
      ],
      resolution: '720x1280',
      gen_duration: 5,
      generateAudio: true
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '生成一个女生在海边慢慢回头的镜头'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/first-frame.png'
          },
          role: 'reference_image'
        }
      ],
      resolution: '720x1280',
      gen_duration: 5,
    })
  })

  it('should preserve structured reference images when no explicit semantic mode is provided', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-seedance20'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '做一个镜头平稳推进的产品视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference-1.png'
          },
          role: 'reference_image'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference-2.png'
          },
          role: 'reference_image'
        }
      ],
      gen_duration: 8,
      generateAudio: false,
      resolution: '1280x720'
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '做一个镜头平稳推进的产品视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference-1.png'
          },
          role: 'reference_image'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference-2.png'
          },
          role: 'reference_image'
        }
      ],
      gen_duration: 8,
      resolution: '1280x720'
    })
  })

  it('should map Seedance 2.0 first and last frame images into explicit content roles', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-seedance20-first-last'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'seedance-2.0',
      generationMode: 'first_last_frame',
      content: [
        {
          type: 'text',
          text: '表情自然的转场。'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/first.jpg'
          },
          role: 'first_frame'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/last.jpg'
          },
          role: 'last_frame'
        }
      ],
      gen_duration: 5,
      resolution: '720p',
      ratio: '16:9',
      generateAudio: true
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '表情自然的转场。'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/first.jpg'
          },
          role: 'first_frame'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/last.jpg'
          },
          role: 'last_frame'
        }
      ],
      gen_duration: 5,
      resolution: '720p',
      ratio: '16:9',
    })
  })

  it('should preserve explicit first and last frame roles in structured content', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-1.5-pro': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-seedance15-first-last'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '猫咪开车疾驰，开出跑道'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/car1.png'
          },
          role: 'first_frame'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/car2.png'
          },
          role: 'last_frame'
        }
      ],
      resolution: '1280x720',
      gen_duration: 4
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '猫咪开车疾驰，开出跑道'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/car1.png'
          },
          role: 'first_frame'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/car2.png'
          },
          role: 'last_frame'
        }
      ],
      resolution: '1280x720',
      gen_duration: 4,
    })
  })

  it('should reject duration aliases and require gen_duration', async () => {
    const server = createServer()

    const durationResult = await callTool(server, {
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '生成一个产品视频'
        }
      ],
      duration: 5
    })
    expect(durationResult.isError).toBe(true)
    expect(durationResult.content[0].text).toContain("only accepts 'gen_duration'")

    const genDurationResult = await callTool(server, {
      model: 'seedance-2.0',
      content: [
        {
          type: 'text',
          text: '生成一个产品视频'
        }
      ],
      genDuration: 5
    })
    expect(genDurationResult.isError).toBe(true)
    expect(genDurationResult.content[0].text).toContain("only accepts 'gen_duration'")
  })

  it('should submit video references for non-Seedance 2.0 models without local support checks', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-1.5-pro': {
              resolutions: {
                '720p': [{ ratio: '9:16', size: '720x1280' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-non-seedance-reference'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '生成一个镜头平稳推进的视频'
        },
        {
          type: 'video_url',
          video_url: {
            url: 'https://example.com/reference-video.mp4'
          },
          role: 'reference_video'
        }
      ]
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'seedance-1.5-pro',
      content: [
        {
          type: 'text',
          text: '生成一个镜头平稳推进的视频'
        },
        {
          type: 'video_url',
          video_url: {
            url: 'https://example.com/reference-video.mp4'
          },
          role: 'reference_video'
        }
      ],
    })
  })

  it('should reject legacy prompt and convenience media fields', async () => {
    const server = createServer()
    const result = await callTool(server, {
      prompt: '做一个产品宣传视频',
      referenceImages: ['https://example.com/ref-1.png'],
      referenceVideos: ['https://example.com/ref-2.mp4'],
      referenceAudios: ['https://example.com/ref-3.mp3']
    })

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Legacy video submission fields are no longer supported')
    expect(result.content[0].text).toContain('prompt')
    expect(result.content[0].text).toContain('referenceImages')
  })

  it('should preserve reference image semantics whenever reference mode is explicit', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'minimax-h3': {
              reference_supported: true,
              first_frame_extend_supported: true,
              first_last_frame_supported: true,
              multi_image_reference_supported: true,
              resolutions: {
                '720p': [{ ratio: '9:16', size: '720x1280' }]
              }
            }
          },
          prices: {}
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          status: 'ok',
          task_id: 'video-task-minimax-reference'
        })
      )

    const server = createServer()
    await callTool(server, {
      model: 'minimax-h3',
      generation_mode: 'reference',
      content: [
        {
          type: 'text',
          text: '生成一个产品参考视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference.png'
          },
          role: 'reference_image'
        }
      ],
      resolution: '720x1280',
      gen_duration: 15
    })

    expect(JSON.parse(String(mockNetFetch.mock.calls[2]?.[1]?.body))).toEqual({
      model: 'minimax-h3',
      content: [
        {
          type: 'text',
          text: '生成一个产品参考视频'
        },
        {
          type: 'image_url',
          image_url: {
            url: 'https://example.com/reference.png'
          },
          role: 'reference_image'
        }
      ],
      resolution: '720x1280',
      gen_duration: 15,
    })
  })

  it('should query video generation task status through the external tool', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          draft_id: 'dfd_test_1',
          draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_test_1',
          id: 'video-task-789',
          progress: 100,
          status: 'succeeded',
          video_url: 'https://example.com/result.mp4'
        })
      )

    const server = new VideoGenerateServer({ external: true })
    const result = await callTool(server, {
      task_id: 'video-task-789'
    }, 'task_status')

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/aivideo/task_status?task_id=video-task-789',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token'
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'status',
      draft_id: 'dfd_test_1',
      draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_test_1',
      id: 'video-task-789',
      progress: 100,
      status: 'succeeded',
      video_url: 'https://example.com/result.mp4',
      task_id: 'video-task-789'
    })
  })

  it('should require prompt or content when submitting a task', async () => {
    const server = createServer()
    const result = await callTool(server, {
      action: 'submit'
    })

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain("'content' is required")
  })

  it('should reject unknown capability model filters', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          capabilities: {
            'seedance-2.0': {
              resolutions: {
                '720p': [{ ratio: '16:9', size: '1280x720' }]
              }
            }
          },
          prices: {}
        })
      )

    const server = createServer()
    const result = await callTool(
      server,
      {
        model: 'unknown-model'
      },
      'get_video_capabilities'
    )

    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Unknown video model')
  })
})

  describe('external tools', () => {
    beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })
    const invoke = (server: any, name: string, args: Record<string, unknown>) => callTool(server, args, name)
    it('only lists async tools and rejects hidden legacy tools', async () => {
      const server = new VideoGenerateServer({ external: true })
      expect((await listTools(server)).tools.map((tool: any) => tool.name)).toEqual(['submit', 'task_status', 'get_video_capabilities'])
      expect((await invoke(server, 'generate_video', {})).isError).toBe(true)
      expect(mockNetFetch).not.toHaveBeenCalled()
    })
    it.each(['/tmp/ref.png', 'file:///tmp/ref.png', 'data:image/png;base64,AA', 'http://localhost/a', 'http://127.0.0.1/a', 'http://10.0.0.1/a', 'http://[::1]/a', 'https://user:pass@example.com/a'])('rejects unsafe media %s before submission', async (url) => {
      const server = new VideoGenerateServer({ external: true })
      const result = await invoke(server, 'submit', { content: [{ type: 'image_url', image_url: { url } }] })
      expect(result.isError).toBe(true)
      expect(mockNetFetch).not.toHaveBeenCalled()
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
    })
    it('submits exactly once and never polls or uploads', async () => {
      const server = new VideoGenerateServer({ external: true })
      const request = vi.spyOn(server as any, 'requestWithAuth').mockResolvedValue(mockJsonResponse({ task_id: 'backend-id', status: 'queued', billing: { points: 2 } }))
      const result = await invoke(server, 'submit', { content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }], generateAudio: false })
      expect(JSON.parse(result.content[0].text)).toMatchObject({ task_id: 'backend-id', billing: { points: 2 } })
      expect(request).toHaveBeenCalledTimes(1)
      expect(request.mock.calls[0][0]).toBe('/cut_jianying/generate_ai_video')
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
    })
    it.each(['running', 'succeeded', 'failed'])('queries status once preserving %s and billing', async (status) => {
      const server = new VideoGenerateServer({ external: true })
      const payload = { task_id: 'backend-id', status, error: 'failure detail', result: { video_url: 'https://example.com/out.mp4', billing: { points: 3 } }, billing: { points: 2 } }
      const request = vi.spyOn(server as any, 'requestWithAuth').mockResolvedValue(mockJsonResponse(payload))
      const result = await invoke(server, 'task_status', { task_id: 'backend-id', mode: 'omni' })
      expect(JSON.parse(result.content[0].text)).toMatchObject(payload)
      expect(request).toHaveBeenCalledTimes(1)
    })
  })

  describe('external video references', () => {
    beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })
    it.each(['image_url', 'video_url', 'audio_url'])('checks direct and nested %s references', async (field) => {
      const server = new VideoGenerateServer({ external: true })
      for (const reference of ['/tmp/private', { url: 'data:audio/mp3;base64,AA' }]) {
        const result = await callTool(server, { content: [{ type: field, [field]: reference }] }, 'submit')
        expect(result.isError).toBe(true)
      }
      expect(mockNetFetch).not.toHaveBeenCalled()
      expect(mockUploadLocalFile).not.toHaveBeenCalled()
    })
    it('does not let legacy reference aliases bypass validation', async () => {
      const server = new VideoGenerateServer({ external: true })
      const result = await callTool(server, { content: [{ type: 'text', text: 'test' }], reference_images: ['/tmp/private'] }, 'submit')
      expect(result.isError).toBe(true)
      expect(mockNetFetch).not.toHaveBeenCalled()
    })
  })

 describe('external failure semantics', () => {
   beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })
   const invoke = (server: any, name: string, args: Record<string, unknown>) => callTool(server, args, name)
   const submitArgs = { content: [{ type: 'text', text: 'test' }] }
   it.each([
     { success: false, task_id: 'task', error: 'Insufficient remaining points', message: 'original', billing: { points: 2 } },
     { success: false, message: 'upstream rejected', billing: { points: 2 } },
     { success: true, status: 'queued' },
     { task_id: '   ' },
     { task_id: 'task', status: 'failed', error: 'backend failure' }
   ])('marks unsuccessful submission as an MCP error: %j', async (payload) => {
     const server = new VideoGenerateServer({ external: true })
     const request = vi.spyOn(server as any, 'requestWithAuth').mockResolvedValue(mockJsonResponse(payload))
     const result = await invoke(server, 'submit', submitArgs)
     const parsed = JSON.parse(result.content[0].text)
     expect(result.isError).toBe(true)
     expect(parsed).toMatchObject({ ...payload, success: false })
     expect(parsed.error).toEqual(payload.error || ('message' in payload && payload.message) || expect.stringContaining('task_id'))
     expect(request).toHaveBeenCalledTimes(1)
   })
   it.each([
     { status: 'failed', error: 'original error', message: 'original message' },
     { status: 'error', message: 'upstream rejected' },
     { status: 'cancelled' },
     { status: 'not_found' },
     { success: false, status: 'running', message: 'backend rejected query' }
   ])('marks explicit backend failure as an MCP error without dropping details: %j', async (payload) => {
     const server = new VideoGenerateServer({ external: true })
     const original = { ...payload, billing: { points: 3 }, result: { billing: { points: 1 }, detail: 'original' } }
     const request = vi.spyOn(server as any, 'requestWithAuth').mockResolvedValue(mockJsonResponse(original))
     const result = await invoke(server, 'task_status', { mode: 'omni', task_id: 'task' })
     expect(result.isError).toBe(true)
     expect(JSON.parse(result.content[0].text)).toMatchObject({ ...original, success: false, error: payload.error || payload.message || expect.any(String) })
     expect(request).toHaveBeenCalledTimes(1)
   })
   it.each(['running', 'succeeded'])('does not mark %s as an error', async (status) => {
     const server = new VideoGenerateServer({ external: true })
     vi.spyOn(server as any, 'requestWithAuth').mockResolvedValue(mockJsonResponse({ status }))
     const result = await invoke(server, 'task_status', { mode: 'omni', task_id: 'task' })
     expect(result.isError).not.toBe(true)
   })
   it.each(['network', 'http'])('reports %s status transport failure as unknown, not failed', async (failure) => {
     const server = new VideoGenerateServer({ external: true })
     const request = vi.spyOn(server as any, 'requestWithAuth')
     if (failure === 'network') request.mockRejectedValue(new Error('network timeout'))
     else request.mockResolvedValue(mockJsonResponse({ error: 'upstream unavailable' }, false, 503))
     const result = await invoke(server, 'task_status', { mode: 'omni', task_id: 'task' })
     expect(result.isError).toBe(true)
     expect(JSON.parse(result.content[0].text)).toMatchObject({ task_id: 'task', status: 'unknown', success: false, error: expect.stringContaining(failure === 'network' ? 'network timeout' : 'upstream unavailable') })
     expect(request).toHaveBeenCalledTimes(1)
   })
 })


describe('video billing estimate', () => {
  it('quotes list price when completion lands before billing settlement', async () => {
    const server = createServer() as any
    vi.spyOn(server, 'requestWithAuth')
      .mockResolvedValueOnce(mockJsonResponse({ task_id: 'video-task-estimate' }))
      .mockResolvedValueOnce(mockJsonResponse({
        status: 'succeeded',
        video_url: 'https://example.com/result.mp4',
        billing: null,
        billing_attempted: true,
        project_id: '339',
        resource_amount: 2
      }))
      .mockResolvedValueOnce(mockJsonResponse({
        capabilities: {},
        prices: { 'wan3.0': { standard: { '480P': { project_id: '339', resource_points_per_unit: 36 } } } }
      }))

    const result = await callTool(server, { content: [{ type: 'text', text: '少女变身狼' }] })

    expect(JSON.parse(result.content[0].text).billing).toEqual({
      status: 'pending',
      estimated_points: 72,
      project_id: '339',
      resource_amount: 2,
      resource_points_per_unit: 36
    })
  })

  it('keeps settled billing untouched and skips the price lookup', async () => {
    const server = createServer() as any
    const request = vi.spyOn(server, 'requestWithAuth')
      .mockResolvedValueOnce(mockJsonResponse({ task_id: 'video-task-settled' }))
      .mockResolvedValueOnce(mockJsonResponse({
        status: 'succeeded',
        video_url: 'https://example.com/result.mp4',
        billing: { consume: 72 },
        project_id: '339',
        resource_amount: 2
      }))

    const result = await callTool(server, { content: [{ type: 'text', text: '少女变身狼' }] })

    expect(JSON.parse(result.content[0].text).billing).toEqual({ consume: 72 })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('skips the estimate when the price table has no matching project', async () => {
    const server = createServer() as any
    vi.spyOn(server, 'requestWithAuth')
      .mockResolvedValueOnce(mockJsonResponse({ task_id: 'video-task-unknown-price' }))
      .mockResolvedValueOnce(mockJsonResponse({
        status: 'succeeded',
        video_url: 'https://example.com/result.mp4',
        billing: null,
        project_id: '999',
        resource_amount: 2
      }))
      .mockResolvedValueOnce(mockJsonResponse({ capabilities: {}, prices: {} }))

    const result = await callTool(server, { content: [{ type: 'text', text: '少女变身狼' }] })

    expect(JSON.parse(result.content[0].text).billing).toBeNull()
  })
})

describe('video-generate completion notifications', () => {
  beforeEach(() => mockVideoSend.mockReset())
  it('replays stable identity and timestamp across status and wait completion observations', async () => {
    const server = new VideoGenerateServer({ runtimeSessionId: 'session-video' }) as any
    vi.spyOn(server, 'requestWithAuth').mockResolvedValue(mockJsonResponse({ status: 'succeeded', video_url: 'https://example.com/video.mp4' }))
    await server.getVideoTaskStatus('notify-task')
    await server.notifyCompleted('notify-task', 'https://example.com/video.mp4')
    expect(mockVideoSend).toHaveBeenCalledTimes(2)
    expect(mockVideoSend.mock.calls[0]).toEqual(mockVideoSend.mock.calls[1])
    expect(mockVideoSend.mock.calls[0][1]).toEqual({ id: 'video-generate:notify-task', source: 'video-generate', taskId: 'notify-task', runtimeSessionId: 'session-video', videoUrl: 'https://example.com/video.mp4', filePath: '/workspace/artifact/generated', createdAt: expect.any(Number), status: 'completed' })
  })
  it('does not emit for failed status, missing session, external or invalid URL', async () => {
    for (const options of [{}, { external: true, runtimeSessionId: 'session-video' }, { runtimeSessionId: 'session-video' }]) {
      const server = new VideoGenerateServer(options) as any
      vi.spyOn(server, 'requestWithAuth').mockResolvedValue(mockJsonResponse({ status: 'failed', video_url: 'https://example.com/video.mp4' }))
      await server.getVideoTaskStatus('failed-task')
      await server.notifyCompleted('invalid-task', 'file:///tmp/video.mp4')
      if (!options.runtimeSessionId || options.external) server.notifyCompleted('no-session', 'https://example.com/video.mp4')
    }
    expect(mockVideoSend).not.toHaveBeenCalled()
  })
})


describe('video wait notification delivery', () => {
  it('notifies on actual wait completion and tolerates IPC failure', async () => {
    mockVideoSend.mockReset()
    const server = new VideoGenerateServer({ runtimeSessionId: 'wait-session' }) as any
    vi.spyOn(server, 'buildVideoSubmitPayload').mockResolvedValue({ payload: {}, preparedReferenceAssets: [] })
    vi.spyOn(server, 'requestWithAuth').mockResolvedValue(mockJsonResponse({ task_id: 'actual-wait' }))
    vi.spyOn(server, 'queryVideoTaskStatus').mockResolvedValue({ status: 'succeeded', video_url: 'https://example.com/wait.mp4' })
    mockVideoSend.mockImplementationOnce(() => { throw new Error('window closed') })
    const result = await server.submitAndWaitVideoTask({})
    expect(JSON.parse(result.content[0].text)).toMatchObject({ filePath: '/workspace/artifact/generated', file_path: '/workspace/artifact/generated', output: { video_url: 'https://example.com/wait.mp4', file_path: '/workspace/artifact/generated' } })
    expect(mockVideoSend).toHaveBeenCalledTimes(1)
    await server.notifyCompleted('actual-wait', 'https://example.com/wait.mp4')
    expect(mockVideoSend.mock.calls[0]).toEqual(mockVideoSend.mock.calls[1])
  })
})

 describe('VideoGenerateServer artifact persistence', () => {
  it('awaits saving before returning a local file path', async () => {
    const server = new VideoGenerateServer({ runtimeSessionId: 'save-session', workspaceRoot: '/workspace' }) as any
    const result: any = { status: 'succeeded', video_url: 'https://example.com/result.mp4' }
    let release!: (path: string) => void
    mockSaveArtifact.mockImplementationOnce(() => new Promise<string>(resolve => { release = resolve }))
    let settled = false
    const pending = server.notifyCompleted('save-test', result.video_url).then((value: any) => { settled = true; return value })
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(mockSaveArtifact).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceRoot: '/workspace' }))
    release('/workspace/artifact/result')
    const response = await pending
    expect(response).toMatchObject({ filePath: '/workspace/artifact/result', file_path: '/workspace/artifact/result' })
  })
  it('preserves completed remote output when saving fails without resubmitting', async () => {
    const server = new VideoGenerateServer({ runtimeSessionId: 'save-session', workspaceRoot: '/workspace' }) as any
    const result: any = { status: 'succeeded', video_url: 'https://example.com/result.mp4' }
    const request = vi.spyOn(server, 'requestWithAuth')
    mockSaveArtifact.mockRejectedValueOnce(new Error('download exhausted after 5 attempts'))
    const response = await server.notifyCompleted('save-test', result.video_url)
    expect(response).toMatchObject({ save_failed: true, remote_url: result.video_url })
    expect(request).not.toHaveBeenCalled()
  })
 })
