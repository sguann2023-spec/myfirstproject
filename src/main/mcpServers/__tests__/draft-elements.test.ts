import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockNetFetch, mockStoreGet, mockStoreSet, mockWebContentsSend, mockGetMainWindow } = vi.hoisted(() => ({
  mockNetFetch: vi.fn(),
  mockStoreGet: vi.fn(),
  mockStoreSet: vi.fn(),
  mockWebContentsSend: vi.fn(),
  mockGetMainWindow: vi.fn()
}))

vi.mock('@main/services/WindowService', () => ({
  windowService: { getMainWindow: mockGetMainWindow }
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

import DraftElementsServer from '../draft-elements'
import { draftTestRegistry } from '../draft-test-registry'

type DraftElementsServerInstance = InstanceType<typeof DraftElementsServer>
type ListedTool = {
  name: string
  description: string
  inputSchema: {
    properties: Record<string, unknown>
    required?: string[]
  }
}

function createServer() {
  return new DraftElementsServer(undefined, 'runtime-elements-owner')
}

async function callTool(server: DraftElementsServerInstance, toolName: string, args: Record<string, unknown>) {
  const handlers = (server.mcpServer.server as any)._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (!callToolHandler) {
    throw new Error('No tools/call handler registered')
  }
  return callToolHandler({ method: 'tools/call', params: { name: toolName, arguments: args } }, {})
}

async function listTools(server: DraftElementsServerInstance) {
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

describe('DraftElementsServer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMainWindow.mockReturnValue({
      isDestroyed: () => false,
      webContents: { send: mockWebContentsSend }
    })
    mockStoreGet.mockImplementation((key: string) => (key === 'auth.refresh_token' ? 'refresh-token' : undefined))
  })

  it('publishes direct previews only after a confirmed write', async () => {
    const server = new DraftElementsServer(undefined, 'session-1', { previewOnSuccessOnly: true })
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ error: 'invalid_grant' }, false, 400))
    const failed = await callTool(server, 'add_text', { draft_id: 'draft-1', text: 'Hello', start: 0, end: 3 })
    expect(failed.isError).toBe(true)
    expect(mockNetFetch).toHaveBeenCalledOnce()
    expect(mockWebContentsSend).not.toHaveBeenCalled()

    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'draft-1' } }))
    await callTool(server, 'add_text', { draft_id: 'draft-1', text: 'Hello', start: 0, end: 3 })
    expect(mockWebContentsSend).toHaveBeenCalledExactlyOnceWith('app:draft-created', expect.objectContaining({
      status: 'completed', draftId: 'draft-1'
    }))
  })

  it('keeps text pre-render guidance inside authorized drafts and library browsing draft-free', async () => {
    const { tools } = await listTools(createServer())
    for (const name of ['add_text', 'add_batch_text', 'add_subtitle', 'modify_text', 'add_text_template']) {
      const tool = tools.find((item: ListedTool) => item.name === name)
      expect(tool.description).toContain('only within a user-authorized draft workflow')
      expect(tool.description).toContain('For direct video output, inspect the actual output video instead')
      expect(tool.description).toContain('If the user says no drafts, do not use draft mutation or render tools')
      expect(tool.description).not.toContain('audio effects or volume')
    }
    const library = tools.find((item: ListedTool) => item.name === 'get_text_template_previews')
    expect(library.description).toContain('Inspect the returned sprites or preview_video_url')
    expect(library.description).toContain('no draft creation or render_draft is needed for library browsing')
    expect(library.description).not.toContain('create a separate cloud test draft')
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it.each(['draftId', 'draft_id'])('should suppress both element events for registered test IDs via %s', async (idKey) => {
    const saved = new Map<string, unknown>()
    mockStoreSet.mockImplementation((key, value) => saved.set(key, value))
    mockStoreGet.mockImplementation((key) => key === 'auth.refresh_token' ? 'refresh-token' : saved.get(key))
    draftTestRegistry.markTest('test-elements')
    mockNetFetch.mockResolvedValueOnce(mockJsonResponse({ access_token: 'token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'test-elements', material_id: 'text-1' } }))
    const result = await callTool(createServer(), 'add_text', {
      text: 'Hello', start: 0, end: 5, [idKey]: 'test-elements'
    })
    expect(result.isError).not.toBe(true)
    expect(mockNetFetch).toHaveBeenCalledTimes(2)
    expect(mockWebContentsSend).not.toHaveBeenCalled()
  })

  it('should expose text, subtitle, media, audio, effect, filter, and animation tools', async () => {
    const server = createServer()
    const result = await listTools(server)

    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'add_text',
      'add_batch_text',
      'remove_text',
      'modify_text',
      'add_subtitle',
      'add_text_template',
      'get_text_intro_types',
      'get_text_outro_types',
      'get_text_loop_anim_types',
      'get_text_intro_animation_previews',
      'get_text_outro_animation_previews',
      'get_text_loop_animation_previews',
      'add_image',
      'add_batch_image',
      'add_preset',
      'add_batch_preset',
      'modify_image',
      'remove_image',
      'add_video',
      'add_batch_video',
      'modify_video',
      'remove_video',
      'get_transition_types',
      'add_audio',
      'add_batch_audio',
      'modify_audio',
      'remove_audio',
      'get_audio_effect_types',
      'add_video_keyframe',
      'add_effect',
      'modify_effect',
      'remove_effect',
      'get_video_character_effect_types',
      'get_video_scene_effect_types',
      'add_filter',
      'modify_filter',
      'remove_filter',
      'get_filter_types',
      'get_intro_animation_types',
      'get_outro_animation_types',
      'get_combo_animation_types',
      'get_text_position_preview',
      'get_text_style_preview',
      'get_font_previews',
      'get_text_template_previews'
    ])
  })

  it('should prioritize a style or font preview before add_text/add_batch_text/add_subtitle/modify_text', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    for (const name of ['add_text', 'add_batch_text', 'add_subtitle', 'modify_text']) {
      const description = toolsByName.get(name).description
      expect(description).toContain('HIGH-PRIORITY PREVIEW BEFORE ADDING OR MODIFYING TEXT')
      expect(description).toContain('always check the visual effect first with get_text_style_preview')
      expect(description).toContain('get_font_previews')
      expect(description).toContain('skip it only when the user explicitly asks to skip previews')
      // 预览规则必须排在字号规则之前，避免被长描述埋没导致不触发
      expect(description.indexOf('HIGH-PRIORITY PREVIEW BEFORE ADDING OR MODIFYING TEXT')).toBeLessThan(
        description.indexOf('MANDATORY FONT-SIZE LIMITS')
      )
      // font 参数不能只说「随机选推荐字体」而短路字体预览
      const font = toolsByName.get(name).inputSchema.properties.font as { description: string }
      expect(font.description).toContain('get_font_previews')
    }
  })

  it('should prioritize an animation preview before choosing text animations', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    for (const name of ['add_text', 'add_batch_text', 'modify_text']) {
      const description = toolsByName.get(name).description
      expect(description).toContain('HIGH-PRIORITY ANIMATION PREVIEW BEFORE CHOOSING TEXT ANIMATIONS')
      expect(description).toContain('get_text_intro_animation_previews')
      expect(description).toContain('get_text_outro_animation_previews')
      expect(description).toContain('get_text_loop_animation_previews')
      expect(description).toContain('skip it only when the user explicitly asks to skip previews')
      // 动画预览规则必须排在字号规则之前，避免被长描述埋没导致不触发
      expect(description.indexOf('HIGH-PRIORITY ANIMATION PREVIEW')).toBeLessThan(
        description.indexOf('MANDATORY FONT-SIZE LIMITS')
      )
      // 旧的深埋引导句不应残留
      expect(description).not.toContain('For animations, preview the actual motion')
    }

    // 名称列表工具不能短路视觉预览：必须指向对应的动画预览工具
    const pairs: Array<[string, string]> = [
      ['get_text_intro_types', 'get_text_intro_animation_previews'],
      ['get_text_outro_types', 'get_text_outro_animation_previews'],
      ['get_text_loop_anim_types', 'get_text_loop_animation_previews']
    ]
    for (const [typesTool, previewTool] of pairs) {
      expect(toolsByName.get(typesTool).description).toContain(previewTool)
      expect(toolsByName.get(typesTool).description).toContain('do not pick from names alone')
    }
  })

  it('should expose official VectCut params and required fields for representative tools', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    expect(Object.keys(toolsByName.get('add_text').inputSchema.properties)).toEqual(
      expect.arrayContaining([
        'font',
        'font_color',
        'font_size',
        'background_color',
        'shadow_enabled',
        'loop_animation',
        'transform_x_px',
        'bold',
        'clientRequestId'
      ])
    )
    expect(Object.keys(toolsByName.get('modify_text').inputSchema.properties)).toEqual(
      expect.arrayContaining(['start', 'end', 'align', 'rotation', 'bubble_effect_id', 'text_styles'])
    )
    expect(Object.keys(toolsByName.get('add_subtitle').inputSchema.properties)).toEqual(
      expect.arrayContaining(['font', 'bold', 'font_color', 'background_color', 'transform_x_px'])
    )
    expect(Object.keys(toolsByName.get('add_batch_text').inputSchema.properties)).toEqual(
      expect.arrayContaining(['end', 'ends', 'font', 'background_color', 'shadow_enabled', 'text_styles'])
    )
    expect(Object.keys(toolsByName.get('add_image').inputSchema.properties)).toEqual(
      expect.arrayContaining(['transition', 'mask_type', 'background_blur', 'mix_type'])
    )
    expect(Object.keys(toolsByName.get('add_batch_image').inputSchema.properties)).toEqual(
      expect.arrayContaining(['width', 'transition', 'mask_type', 'background_blur', 'mix_type'])
    )
    expect(toolsByName.get('add_preset').inputSchema.required).toEqual(['preset_id'])
    expect(Object.keys(toolsByName.get('add_preset').inputSchema.properties)).toEqual(
      expect.arrayContaining(['preset_id', 'replacements', 'target_start', 'track_name', 'rotation'])
    )
    expect(toolsByName.get('add_batch_preset').inputSchema.required).toEqual(['preset_ids', 'starts', 'ends'])
    expect(Object.keys(toolsByName.get('add_batch_preset').inputSchema.properties)).toEqual(
      expect.arrayContaining(['preset_ids', 'replacements', 'starts', 'ends', 'target_starts', 'target_ends'])
    )
    expect(Object.keys(toolsByName.get('modify_image').inputSchema.properties)).toEqual(
      expect.arrayContaining(['transition', 'mask_type', 'background_blur', 'mix_type'])
    )
    expect(Object.keys(toolsByName.get('add_video').inputSchema.properties)).toEqual(
      expect.arrayContaining(['speed', 'duration', 'transition', 'volume', 'mask_type'])
    )
    expect(Object.keys(toolsByName.get('add_batch_video').inputSchema.properties)).toEqual(
      expect.arrayContaining(['durations', 'speed', 'transition', 'volume', 'mask_type'])
    )
    expect(toolsByName.get('add_batch_video').inputSchema.required).toEqual([
      'video_urls',
      'starts',
      'ends',
      'durations',
      'target_starts',
      'target_ends'
    ])
    expect(Object.keys(toolsByName.get('modify_video').inputSchema.properties)).toEqual(
      expect.arrayContaining(['target_start', 'speed', 'duration', 'transition', 'rotation'])
    )
    expect(Object.keys(toolsByName.get('add_audio').inputSchema.properties)).toEqual(
      expect.arrayContaining(['music_id', 'musicId', 'speed', 'duration', 'effect_type', 'effect_params', 'fade_out_duratioin', 'clientRequestId'])
    )
    expect(toolsByName.get('add_audio').inputSchema.properties.effect_params).toMatchObject({
      type: 'array',
      items: { type: 'number' }
    })
    expect(Object.keys(toolsByName.get('add_batch_audio').inputSchema.properties)).toEqual(
      expect.arrayContaining(['durations', 'speed', 'effect_type', 'effect_params', 'fade_out_duratioin'])
    )
    expect(toolsByName.get('add_batch_audio').inputSchema.required).toEqual([
      'audio_urls',
      'starts',
      'ends',
      'durations',
      'target_starts',
      'target_ends'
    ])
    expect(Object.keys(toolsByName.get('modify_audio').inputSchema.properties)).toEqual(
      expect.arrayContaining(['speed', 'duration', 'effect_type', 'effect_params', 'fade_out_duratioin'])
    )
    expect(toolsByName.get('modify_audio').inputSchema.properties.effect_params).toMatchObject({
      type: 'array',
      items: { type: 'number' }
    })
    expect(toolsByName.get('add_effect').inputSchema.required).toEqual(['effect_type', 'effect_category'])
    expect(Object.keys(toolsByName.get('add_effect').inputSchema.properties)).toEqual(
      expect.arrayContaining(['start', 'end', 'track_name', 'params', 'width', 'height'])
    )
    expect(toolsByName.get('add_filter').inputSchema.required).toEqual(['filter_type', 'start', 'end'])
    expect(Object.keys(toolsByName.get('add_filter').inputSchema.properties)).toEqual(
      expect.arrayContaining(['track_name', 'relative_index', 'intensity', 'width', 'height'])
    )
    expect(toolsByName.get('modify_filter').inputSchema.required).toEqual(['material_id'])
  })

  it('should guide audio/video adds to trim original media on the draft timeline', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    for (const kind of ['video', 'audio']) {
      const single = toolsByName.get(`add_${kind}`).description
      const batch = toolsByName.get(`add_batch_${kind}`).description
      for (const description of [single, batch]) {
        expect(description).toContain('Reference the original media URL or local file path')
        expect(description).toContain('do not pre-cut, re-encode, or create intermediate files')
      }
      expect(single).toContain('start and end as source timestamps')
      expect(single).toContain('target_start as the draft timeline start')
      expect(batch).toContain('starts/ends select source timestamps')
      expect(batch).toContain('target_starts/target_ends specify the destination range')
    }
  })

  it('should require all timing arrays on batch video/audio tools in both description and schema', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    for (const [toolName, urlField] of [
      ['add_batch_video', 'video_urls'],
      ['add_batch_audio', 'audio_urls']
    ] as const) {
      const tool = toolsByName.get(toolName)
      const description = tool.description
      // 工具级描述必须点名全部必填数组，避免模型漏传 durations/starts/ends
      expect(description).toContain('REQUIRED')
      for (const field of [urlField, 'starts', 'ends', 'durations', 'target_starts', 'target_ends']) {
        expect(description).toContain(field)
      }
      expect(description).toContain('must ALL be provided')
      // 参数级描述与 schema required 口径一致
      const properties = tool.inputSchema.properties as Record<string, { description: string }>
      for (const field of ['starts', 'ends', 'durations', 'target_starts', 'target_ends']) {
        expect(properties[field].description).toMatch(/^Required/)
      }
      expect(tool.inputSchema.required).toEqual([urlField, 'starts', 'ends', 'durations', 'target_starts', 'target_ends'])
    }
  })

  it('should add a text template with aliases normalized to official fields', async () => {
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
          error: '',
          output: {
            draft_id: 'dfd_template_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_template_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_text_template', {
      templateId: '7393022390638251303',
      texts: ['重点标题'],
      draftId: 'dfd_template_1',
      start: 1,
      end: 4,
      transformXPx: 120,
      trackName: 'text_template_main'
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_text_template',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          template_id: '7393022390638251303',
          texts: ['重点标题'],
          draft_id: 'dfd_template_1',
          start: 1,
          end: 4,
          transform_x_px: 120,
          track_name: 'text_template_main'
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_text_template',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_template_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_template_1'
      }
    })
  })

  it('should fetch text template previews with inline sprite images', async () => {
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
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
          error: '',
          success: true,
          output: {
            page: 2,
            page_size: 8,
            total: 12,
            total_pages: 2,
            items: [
              {
                orientation: 'portrait',
                preview_url: 'https://example.com/sprite.png',
                preview_video_url: 'https://example.com/video.mp4',
                text_template_id: '8012240580843515483',
                texts_count: 2
              }
            ]
          }
        })
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => Buffer.from(pngBase64, 'base64')
      } as unknown as Response)

    const server = createServer()
    const result = await callTool(server, 'get_text_template_previews', {
      page: 2,
      orientation: 'portrait',
      textTemplateId: '8012240580843515483'
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/get_text_template_previews?page=2&page_size=8&text_template_id=8012240580843515483&orientation=portrait',
      expect.objectContaining({ method: 'GET' })
    )
    const text = result.content.find((part: { type: string }) => part.type === 'text')
    const image = result.content.find((part: { type: string }) => part.type === 'image')
    expect(text.text).toContain('Text templates page 2/2')
    expect(text.text).toContain('text_template_id=8012240580843515483 orientation=portrait texts_count=2')
    expect(text.text).toContain('motion_preview=https://example.com/video.mp4')
    expect(image.mimeType).toBe('image/png')
    expect(typeof image.data).toBe('string')
  })

  it('should normalize add_batch_text official end param into runtime ends', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_batch_text_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_batch_text_1'
          },
          success: true
        })
      )

    const server = createServer()
    await callTool(server, 'add_batch_text', {
      texts: ['第一段', '第二段'],
      starts: [0, 2],
      end: [1, 3],
      draftId: 'dfd_batch_text_1',
      font: '系统'
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_batch_text',
      expect.objectContaining({ method: 'POST' })
    )
    const requestInit = mockNetFetch.mock.calls[1][1] as { body: string }
    expect(JSON.parse(requestInit.body)).toEqual({
      texts: ['第一段', '第二段'],
      starts: [0, 2],
      end: [1, 3],
      ends: [1, 3],
      draft_id: 'dfd_batch_text_1',
      font: '系统'
    })
  })

  it('should add text with camelCase aliases normalized to snake_case', async () => {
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
          error: '',
          output: {
            draft_id: 'dfd_text_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_text_1',
            material_id: 'text_mat_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_text', {
      text: '你好',
      start: 0,
      end: 5,
      draftId: 'dfd_text_1',
      trackName: 'text_main',
      introAnimation: '向下飞入'
    })

    expect(mockStoreSet).toHaveBeenCalledWith('auth.refresh_token', 'refresh-token-next')
    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_text',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          text: '你好',
          start: 0,
          end: 5,
          draft_id: 'dfd_text_1',
          track_name: 'text_main',
          intro_animation: '向下飞入'
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_text',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_text_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_text_1',
        material_id: 'text_mat_1'
      }
    })
  })

  it.each(['draftId', 'draft_id'])('should emit correlated add_text previews using %s', async (idKey) => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockImplementationOnce(async () => {
        expect(mockWebContentsSend).toHaveBeenCalledExactlyOnceWith(
          'app:draft-created',
          expect.objectContaining({
            action: 'modify', draftId: 'draft-1', clientRequestId: 'request-1', runtimeSessionId: 'runtime-elements-owner', status: 'in_progress'
          })
        )
        return mockJsonResponse({ success: true, output: { material_id: 'text-1' } })
      })

    await callTool(createServer(), 'add_text', {
      text: 'Hello', start: 0, end: 5, [idKey]: 'draft-1', clientRequestId: ' request-1 '
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body)).not.toHaveProperty('clientRequestId')
    expect(mockWebContentsSend).toHaveBeenCalledTimes(2)
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'modify', draftId: 'draft-1', clientRequestId: 'request-1', runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it('should replace the pending preview with the draft returned by add_text', async () => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'new-draft' } }))

    await callTool(createServer(), 'add_text', { text: 'Hello', start: 0, end: 5, width: 1920, height: 1080 })

    const pending = mockWebContentsSend.mock.calls[0][1]
    expect(pending).toEqual(expect.objectContaining({
      action: 'create', draftId: `pending:${pending.clientRequestId}`, runtimeSessionId: 'runtime-elements-owner', status: 'in_progress',
      width: 1920, height: 1080, createdAt: expect.any(Number)
    }))
    expect(pending.clientRequestId).toEqual(expect.any(String))
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'create', draftId: 'new-draft', clientRequestId: pending.clientRequestId, runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it.each([
    { success: false, error: 'Rejected' },
    { success: true, error: 'Rejected' }
  ])('should not emit a completed preview for business errors: %j', async (data) => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse(data))

    await callTool(createServer(), 'add_text', { text: 'Hello', start: 0, end: 5, draft_id: 'draft-1' })

    expect(mockWebContentsSend).toHaveBeenCalledTimes(1)
    expect(mockWebContentsSend.mock.calls[0][1].status).toBe('in_progress')
  })

  it('should not emit completed previews for HTTP failures', async () => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true }, false, 500))

    await callTool(createServer(), 'add_text', { text: 'Hello', start: 0, end: 5, draft_id: 'draft-1' })

    expect(mockWebContentsSend).toHaveBeenCalledTimes(1)
  })

  it.each([null, { isDestroyed: () => true }])('should still add text without a live window: %j', async (window) => {
    mockGetMainWindow.mockReturnValue(window)
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'draft-1' } }))

    const result = await callTool(createServer(), 'add_text', { text: 'Hello', start: 0, end: 5 })

    expect(JSON.parse(result.content[0].text).success).toBe(true)
    expect(mockWebContentsSend).not.toHaveBeenCalled()
  })

  it('should validate add_text before emitting a preview', async () => {
    const result = await callTool(createServer(), 'add_text', { text: 'Hello', start: 0 })

    expect(result.isError).toBe(true)
    expect(mockWebContentsSend).not.toHaveBeenCalled()
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('should add image and normalize marterial_id into material_id', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_image_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_image_1',
            marterial_id: 'image_mat_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_image', {
      imageUrl: 'https://example.com/demo.png',
      end: 8,
      draftId: 'dfd_image_1',
      introAnimationDuration: 0.5
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_image',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          image_url: 'https://example.com/demo.png',
          end: 8,
          draft_id: 'dfd_image_1',
          intro_animation_duration: 0.5
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_image',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_image_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_image_1',
        marterial_id: 'image_mat_1',
        material_id: 'image_mat_1'
      }
    })
    expect(mockWebContentsSend).toHaveBeenCalledTimes(2)
    expect(mockWebContentsSend).toHaveBeenNthCalledWith(1, 'app:draft-created', expect.objectContaining({
      action: 'modify', draftId: 'dfd_image_1', runtimeSessionId: 'runtime-elements-owner', status: 'in_progress'
    }))
    expect(mockWebContentsSend).toHaveBeenNthCalledWith(2, 'app:draft-created', expect.objectContaining({
      action: 'modify', draftId: 'dfd_image_1', runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it('should add preset with camelCase aliases normalized to snake_case', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_preset_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_preset_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_preset', {
      presetId: 'preset_123',
      draftId: 'dfd_preset_1',
      targetStart: 2,
      trackName: 'my_preset_track',
      replacements: [{ text1: '流光剪辑' }]
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_preset',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          preset_id: 'preset_123',
          draft_id: 'dfd_preset_1',
          target_start: 2,
          track_name: 'my_preset_track',
          replacements: [{ text1: '流光剪辑' }]
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_preset',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_preset_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_preset_1'
      }
    })
  })

  it('should expose and forward every documented add_preset body field', async () => {
    const documentedBody = {
      preset_id: 'preset_123',
      replacements: [{ text1: 'Title' }, { image1: 'https://example.com/image.png' }, { video1: 'https://example.com/video.mp4' }, { audio1: 'https://example.com/audio.mp3' }],
      target_start: 2,
      start: 1,
      end: 4,
      draft_id: 'draft_456',
      transform_x: 0.5,
      transform_y: -0.25,
      transform_x_px: 10,
      transform_y_px: -20,
      rotation: 15,
      scale_x: 1.2,
      scale_y: 0.8,
      track_name: 'preset_track_2',
      width: 1080,
      height: 1920,
      relative_index: 2,
      mask_type: 'rectangle',
      mask_center_x: 0.1,
      mask_center_y: -0.1,
      mask_size: 0.5,
      mask_rotation: 30,
      mask_feather: 10,
      mask_invert: false,
      mask_rect_width: 0.75,
      mask_round_corner: 20,
      intro_animation: 'Fade In',
      intro_animation_duration: 0.5,
      outro_animation: 'Fade Out',
      outro_animation_duration: 0.5,
      transition: 'Dissolve',
      transition_duration: 0.25,
      volume: 0.8
    }

    const { tools } = await listTools(createServer())
    const presetTool = tools.find((tool: { name: string }) => tool.name === 'add_preset')
    expect(presetTool.inputSchema.required).toEqual(['preset_id'])
    expect(Object.keys(presetTool.inputSchema.properties)).toEqual(
      expect.arrayContaining(Object.keys(documentedBody))
    )

    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token', expires_in: 3600 }))
      .mockResolvedValueOnce(mockJsonResponse({ error: '', output: { draft_id: 'draft_456' }, success: true }))

    await callTool(createServer(), 'add_preset', documentedBody)
    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_preset',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(documentedBody) })
    )
  })

  it('should add batch preset with camelCase aliases normalized to snake_case', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_batch_preset_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_batch_preset_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_batch_preset', {
      presetIds: ['preset_a', 'preset_b'],
      starts: [0, 0],
      ends: [5, 3],
      targetStarts: [2, 7],
      targetEnds: [7, 10],
      replacements: [[{ text1: '第一段预设' }], [{ text1: '第二段预设' }]]
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_batch_preset',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          preset_ids: ['preset_a', 'preset_b'],
          starts: [0, 0],
          ends: [5, 3],
          target_starts: [2, 7],
          target_ends: [7, 10],
          replacements: [[{ text1: '第一段预设' }], [{ text1: '第二段预设' }]]
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_batch_preset',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_batch_preset_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_batch_preset_1'
      }
    })
  })

  it('should advertise local path support on batch media tools to avoid pre-uploads', async () => {
    const server = createServer()
    const result = await listTools(server)
    const toolsByName = new Map<string, ListedTool>(result.tools.map((tool: ListedTool) => [tool.name, tool]))

    for (const [toolName, field] of [
      ['add_batch_video', 'video_urls'],
      ['add_batch_audio', 'audio_urls'],
      ['add_batch_image', 'image_urls']
    ] as const) {
      const properties = toolsByName.get(toolName).inputSchema.properties as Record<string, { description: string }>
      expect(properties[field].description).toContain('local file paths')
      expect(properties[field].description).toContain('do not pre-upload')
    }

    for (const [toolName, field] of [
      ['modify_video', 'video_url'],
      ['modify_audio', 'audio_url'],
      ['modify_image', 'image_url']
    ] as const) {
      const properties = toolsByName.get(toolName).inputSchema.properties as Record<string, { description: string }>
      expect(properties[field].description).toContain('local file path')
    }
  })

  it('should keep local file paths in image_url before add_image', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_image_local',
            material_id: 'image_mat_local'
          },
          success: true
        })
      )

    const server = createServer()
    await callTool(server, 'add_image', {
      imageUrl: '/tmp/demo.png',
      end: 8
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      image_url: '/tmp/demo.png',
      end: 8
    })
  })

  it('should add video with camelCase aliases normalized to snake_case', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_video_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_video_1',
            material_id: 'video_mat_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_video', {
      videoUrl: 'https://example.com/demo.mp4',
      draftId: 'dfd_video_1',
      targetStart: 3,
      introAnimationDuration: 0.5
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_video',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          video_url: 'https://example.com/demo.mp4',
          draft_id: 'dfd_video_1',
          target_start: 3,
          intro_animation_duration: 0.5
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_video',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_video_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_video_1',
        material_id: 'video_mat_1'
      }
    })
  })

  it('should keep local file URLs in video_url before add_video', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_video_local',
            material_id: 'video_mat_local'
          },
          success: true
        })
      )

    const server = createServer()
    await callTool(server, 'add_video', {
      videoUrl: 'file:///tmp/demo.mp4',
      targetStart: 3
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      video_url: 'file:///tmp/demo.mp4',
      target_start: 3
    })
  })

  it('should add audio with camelCase aliases normalized to snake_case', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_audio_1',
            draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_audio_1',
            material_id: 'audio_mat_1'
          },
          success: true
        })
      )

    const server = createServer()
    const result = await callTool(server, 'add_audio', {
      audioUrl: 'https://example.com/demo.mp3',
      draftId: 'dfd_audio_1',
      targetStart: 4,
      effectType: '回音'
    })

    expect(mockNetFetch).toHaveBeenNthCalledWith(
      2,
      'https://open.vectcut.com/cut_jianying/add_audio',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          audio_url: 'https://example.com/demo.mp3',
          draft_id: 'dfd_audio_1',
          target_start: 4,
          effect_type: '回音'
        })
      })
    )
    expect(JSON.parse(result.content[0].text)).toEqual({
      provider: 'vectcut',
      action: 'add_audio',
      success: true,
      error: '',
      output: {
        draft_id: 'dfd_audio_1',
        draft_url: 'https://www.vectcut.com/draft/downloader?draft_id=dfd_audio_1',
        material_id: 'audio_mat_1'
      }
    })
  })

  it('should keep local file paths in audio_url before add_audio', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_audio_local',
            material_id: 'audio_mat_local'
          },
          success: true
        })
      )

    const server = createServer()
    await callTool(server, 'add_audio', {
      audioUrl: '/tmp/demo.mp3',
      effectType: '回音'
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      audio_url: '/tmp/demo.mp3',
      effect_type: '回音'
    })
  })

  it('should add library audio using music_id without audio_url', async () => {
    mockNetFetch
      .mockResolvedValueOnce(
        mockJsonResponse({
          access_token: 'access-token',
          expires_in: 3600
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          error: '',
          output: {
            draft_id: 'dfd_audio_music',
            material_id: 'audio_mat_music'
          },
          success: true
        })
      )

    const server = createServer()
    await callTool(server, 'add_audio', {
      musicId: '7515257126543981234',
      draftId: 'dfd_audio_music',
      targetStart: 2
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).toEqual({
      music_id: '7515257126543981234',
      draft_id: 'dfd_audio_music',
      target_start: 2
    })
  })

  it.each(['draftId', 'draft_id'])('should emit correlated add_audio previews using %s', async (idKey) => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockImplementationOnce(async () => {
        expect(mockWebContentsSend).toHaveBeenCalledExactlyOnceWith(
          'app:draft-created',
          expect.objectContaining({
            action: 'modify', draftId: 'draft-audio-1', clientRequestId: 'audio-request-1', runtimeSessionId: 'runtime-elements-owner', status: 'in_progress'
          })
        )
        return mockJsonResponse({ success: true, output: { material_id: 'audio-1' } })
      })

    await callTool(createServer(), 'add_audio', {
      audioUrl: 'https://example.com/demo.mp3', [idKey]: 'draft-audio-1', clientRequestId: ' audio-request-1 '
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body as string)).not.toHaveProperty('clientRequestId')
    expect(mockWebContentsSend).toHaveBeenCalledTimes(2)
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'modify', draftId: 'draft-audio-1', clientRequestId: 'audio-request-1', runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it('should replace the pending preview with the draft returned by add_audio', async () => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'new-audio-draft' } }))

    await callTool(createServer(), 'add_audio', { audioUrl: 'https://example.com/demo.mp3', width: 1920, height: 1080 })

    const pending = mockWebContentsSend.mock.calls[0][1]
    expect(pending).toEqual(expect.objectContaining({
      action: 'create', draftId: `pending:${pending.clientRequestId}`, runtimeSessionId: 'runtime-elements-owner', status: 'in_progress',
      width: 1920, height: 1080, createdAt: expect.any(Number)
    }))
    expect(pending.clientRequestId).toEqual(expect.any(String))
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'create', draftId: 'new-audio-draft', clientRequestId: pending.clientRequestId, runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it.each(['draftId', 'draft_id'])('should emit correlated add_image previews using %s', async (idKey) => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockImplementationOnce(async () => {
        expect(mockWebContentsSend).toHaveBeenCalledExactlyOnceWith(
          'app:draft-created',
          expect.objectContaining({
            action: 'modify', draftId: 'draft-image-1', clientRequestId: 'image-request-1', runtimeSessionId: 'runtime-elements-owner', status: 'in_progress'
          })
        )
        return mockJsonResponse({ success: true, output: { material_id: 'image-1' } })
      })

    await callTool(createServer(), 'add_image', {
      image_url: 'https://example.com/demo.png', end: 3, [idKey]: 'draft-image-1', clientRequestId: ' image-request-1 '
    })

    expect(JSON.parse(mockNetFetch.mock.calls[1][1].body)).not.toHaveProperty('clientRequestId')
    expect(mockWebContentsSend).toHaveBeenCalledTimes(2)
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'modify', draftId: 'draft-image-1', clientRequestId: 'image-request-1', runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })

  it('should replace the pending preview with the draft returned by add_image', async () => {
    mockNetFetch
      .mockResolvedValueOnce(mockJsonResponse({ access_token: 'access-token' }))
      .mockResolvedValueOnce(mockJsonResponse({ success: true, output: { draft_id: 'new-image-draft' } }))

    await callTool(createServer(), 'add_image', { image_url: '/tmp/demo.png', end: 3, width: 1080, height: 1920 })

    const pending = mockWebContentsSend.mock.calls[0][1]
    expect(pending).toEqual(expect.objectContaining({
      action: 'create', draftId: `pending:${pending.clientRequestId}`, runtimeSessionId: 'runtime-elements-owner', status: 'in_progress',
      width: 1080, height: 1920, createdAt: expect.any(Number)
    }))
    expect(pending.clientRequestId).toEqual(expect.any(String))
    expect(mockWebContentsSend).toHaveBeenLastCalledWith('app:draft-created', expect.objectContaining({
      action: 'create', draftId: 'new-image-draft', clientRequestId: pending.clientRequestId, runtimeSessionId: 'runtime-elements-owner', status: 'completed'
    }))
  })
})
