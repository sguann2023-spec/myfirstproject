import { createInstance } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import enUs from '../../../../../../i18n/locales/en-us.json'
import zhCn from '../../../../../../i18n/locales/zh-cn.json'
import zhTw from '../../../../../../i18n/locales/zh-tw.json'
import { createMissingKeyHandler } from '../../../../../../i18n/missingKeyHandler'
import { VECTCUT_PROJECT_TOOLS } from '../../../../../../../../main/mcpServers/vectcut-project/tools'

import { getMcpToolDisplayName, parseMcpToolName, shouldHideSearchToolDetails } from '../mcpToolDisplay'

describe('mcpToolDisplay', () => {
  it.each([
    ['zh-CN', zhCn, '视频理解：视频理解'],
    ['zh-TW', zhTw, '影片理解：影片理解'],
    ['en-US', enUs, 'Video Understanding: Video Understanding']
  ] as const)('localizes current and historical video-understand tools without missing keys in %s', async (language, locale, title) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, saveMissing: true,
      missingKeyHandler: missing, resources: { [language]: { translation: locale } } })
    for (const tool of ['inspect_video_omni', 'submit_video_detail_task']) {
      for (const name of [`mcp__vectcut__video-understand__${tool}`, `mcp__video-understand__${tool}`, `video-understand:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(title)
      }
    }
    expect(missing).not.toHaveBeenCalled()
  })

  it('silently falls back for unknown MCP titles without hiding unrelated translation errors', async () => {
    const log = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: 'en-US', fallbackLng: false, saveMissing: true,
      missingKeyHandler: createMissingKeyHandler(log), resources: {} })
    for (let index = 0; index < 100; index += 1) {
      expect(getMcpToolDisplayName({ serverName: 'custom-tools', toolName: 'unknown_tool', t: i18n.t }))
        .toBe('Custom Tools: Unknown Tool')
    }
    expect(log).not.toHaveBeenCalled()
    i18n.t('unrelated.missing')
    i18n.t('unrelated.missing')
    expect(log.mock.calls).toEqual([
      ['Missing key: unrelated.missing'], ['Missing key: unrelated.missing']
    ])
  })

  it.each([
    ['scrapt', 'search'],
    ['footage-search', 'search_images'],
    ['photo-search', 'get_image'],
    ['stock-search', 'get_audio'],
    ['media-search', 'unknown_tool'],
    ['audio-understand', 'unknown_tool'],
    ['draft-render', 'unknown_tool'],
    ['blender-local', 'unknown_tool'],
    ['channel-media', 'unknown_tool']
  ])('does not report missing fallback titles for %s/%s', async (serverName, toolName) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: 'en-US', fallbackLng: false, saveMissing: true,
      missingKeyHandler: createMissingKeyHandler(missing), resources: {} })
    expect(getMcpToolDisplayName({ serverName, toolName, t: i18n.t })).not.toContain('message.tools.mcp.')
    expect(missing).not.toHaveBeenCalled()
  })

  it('separates missing MCP diagnostics by language and namespace and bounds retained keys', () => {
    const log = vi.fn()
    const missing = createMissingKeyHandler(log)
    const key = 'message.tools.mcp.tools.custom.first'
    missing(['en-US'], 'translation', key)
    missing(['en-US'], 'translation', key)
    missing(['zh-CN'], 'translation', key)
    missing(['en-US'], 'other', key)
    expect(log).toHaveBeenCalledTimes(3)
    for (let index = 0; index < 512; index += 1) {
      missing(['en-US'], 'translation', `message.tools.mcp.tools.custom.tool_${index}`)
    }
    missing(['en-US'], 'translation', key)
    expect(log).toHaveBeenCalledTimes(516)
  })

  it.each([
    ['zh-cn', zhCn, '文字动效', ['搜索文字动效组件', '查看组件用法', '规划文字展示视频', '预览文字动效'], '：'],
    ['zh-tw', zhTw, '文字動效', ['搜尋文字動效元件', '檢視元件用法', '規劃文字展示影片', '預覽文字動效'], '：'],
    ['en-us', enUs, 'Text Motion', ['Search Motion Components', 'Read Component Usage', 'Plan Text-led Video', 'Preview Text Motion'], ': ']
  ] as const)('localizes Remocn tools in %s', async (lng, locale, server, titles, colon) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    const tools = ['search_components', 'get_component', 'plan_video', 'preview_component']
    for (const [index, tool] of tools.entries()) {
      for (const name of [`mcp__vectcut__remocn__${tool}`, `mcp__remocn__${tool}`, `remocn:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${titles[index]}`)
      }
    }
  })
  it.each([
    ['zh-cn', zhCn, '检测本地 Blender', '本地 Blender 渲染'],
    ['zh-tw', zhTw, '偵測本機 Blender', '本機 Blender 算圖'],
    ['en-us', enUs, 'Check Local Blender', 'Local Blender Rendering']
  ] as const)('shows local Blender titles in %s', async (lng, locale, status, render) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    for (const [tool, title] of [['blender_status', status], ['blender_render', render]]) {
      expect(getMcpToolDisplayName({
        ...parseMcpToolName(`mcp__vectcut__blender-local__${tool}`), t: i18n.t
      })).toBe(title)
    }
  })

  it.each([
    ['zh-cn', zhCn, '产出', '添加产出', '查看产出', '：'],
    ['zh-tw', zhTw, '產出', '新增產出', '檢視產出', '：'],
    ['en-us', enUs, 'Artifacts', 'Add Artifact', 'List Artifacts', ': ']
  ] as const)('resolves artifact tool keys with real i18next in %s', async (lng, locale, server, add, list, colon) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    expect(i18n.t('message.tools.mcp.servers.artifact_server')).toBe(server)
    for (const [tool, title] of [['add_artifact', add], ['list_artifacts', list]]) {
      expect(i18n.t(`message.tools.mcp.tools.artifact_server.${tool}`)).toBe(title)
      for (const name of [`mcp__artifact_server__${tool}`, `mcp__vectcut__artifact_server__${tool}`, `artifact_server:${tool}`]) {
        expect(parseMcpToolName(name)).toEqual({ serverName: 'artifact_server', toolName: tool })
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${title}`)
      }
      expect(getMcpToolDisplayName({ serverName: 'artifact_server', toolName: tool, t: i18n.t })).toBe(`${server}${colon}${title}`)
    }
  })
  it.each([
    ['zh-cn', zhCn, '调色', '复刻参考色调', '批量套用滤镜', '：'],
    ['zh-tw', zhTw, '調色', '複刻參考色調', '批次套用濾鏡', '：'],
    ['en-us', enUs, 'Color Grade', 'Match Reference Look', 'Apply to Batch', ': ']
  ] as const)('resolves color-grade tool keys with real i18next in %s', async (lng, locale, server, match, apply, colon) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    expect(i18n.t('message.tools.mcp.servers.color_grade')).toBe(server)
    for (const [tool, title] of [['match_reference_grade', match], ['apply_grade', apply]] as const) {
      expect(i18n.t(`message.tools.mcp.tools.color_grade.${tool}`)).toBe(title)
      // 运行时真实名字用连字符 color-grade，normalizeKeyPart 会归一成 color_grade
      for (const name of [`mcp__vectcut__color-grade__${tool}`, `mcp__color-grade__${tool}`, `color-grade:${tool}`]) {
        expect(parseMcpToolName(name)).toEqual({ serverName: 'color-grade', toolName: tool })
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${title}`)
      }
      expect(getMcpToolDisplayName({ serverName: 'color-grade', toolName: tool, t: i18n.t })).toBe(`${server}${colon}${title}`)
    }
  })
  it.each([
    ['zh-CN', zhCn, 'AI生成音频', ['生成音频', '视频翻配', '音频分轨'], '：'],
    ['zh-TW', zhTw, 'AI音訊', ['生成AI音訊', '影片翻譯配音', '音訊分軌'], '：'],
    ['en-US', enUs, 'AI Audio', ['Generate Audio', 'Video Dubbing', 'Audio Separation'], ': ']
  ] as const)('localizes current and historical Sound tools in %s without language fallback', async (language, locale, server, titles, colon) => {
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    for (const [index, tool] of ['generate_seed_audio', 'dub_seed_audio', 'separate_seed_audio'].entries()) {
      const expected = `${server}${colon}${titles[index]}`
      for (const serverName of ['sound', 'seed-audio']) {
        for (const name of [`mcp__vectcut__${serverName}__${tool}`, `mcp__${serverName}__${tool}`, `${serverName}:${tool}`]) {
          expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(expected)
        }
        expect(getMcpToolDisplayName({ serverName, toolName: tool, t: i18n.t })).toBe(expected)
      }
    }
  })

  it.each([
    ['zh-cn', zhCn, '字幕动画', ['查看模板和字体', '预览字幕动画', '合成字幕视频'], '：'],
    ['zh-tw', zhTw, '字幕動畫', ['檢視範本與字型', '預覽字幕動畫', '合成字幕影片'], '：'],
    ['en-us', enUs, 'Caption Animation', ['List Templates and Fonts', 'Preview Caption Animation', 'Render Caption Video'], ': ']
  ] as const)('localizes caption-template tools in %s without English fallback', async (lng, locale, server, titles, colon) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    const tools = ['list_caption_templates', 'preview_caption_template', 'render_caption_template']
    expect(Object.keys(locale.message.tools.mcp.tools.caption_template).sort()).toEqual([...tools].sort())
    expect(i18n.t('message.tools.mcp.servers.caption_template')).toBe(server)
    tools.forEach((tool, index) => {
      for (const name of [`mcp__vectcut__caption-template__${tool}`, `mcp__caption-template__${tool}`, `caption-template:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${titles[index]}`)
      }
      expect(getMcpToolDisplayName({ serverName: 'caption-template', toolName: tool, t: i18n.t })).toBe(`${server}${colon}${titles[index]}`)
    })
  })
  it.each([
    ['zh-cn', zhCn, '文字动画', ['查看文字动画和字体', '预览文字动画', '合成文字动画视频'], '：'],
    ['zh-tw', zhTw, '文字動畫', ['檢視文字動畫與字型', '預覽文字動畫', '合成文字動畫影片'], '：'],
    ['en-us', enUs, 'Text Animation', ['List Text Animations and Fonts', 'Preview Text Animation', 'Render Text Animation Video'], ': ']
  ] as const)('localizes text-animation tools in %s without English fallback', async (lng, locale, server, titles, colon) => {
    const i18n = createInstance()
    const language = lng.replace(/-([a-z]+)/, (_, region: string) => `-${region.toUpperCase()}`)
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    const tools = ['list_text_animations', 'preview_text_animation', 'render_text_animation']
    expect(Object.keys(locale.message.tools.mcp.tools.text_animation).sort()).toEqual([...tools].sort())
    expect(i18n.t('message.tools.mcp.servers.text_animation')).toBe(server)
    tools.forEach((tool, index) => {
      for (const name of [`mcp__vectcut__text-animation__${tool}`, `mcp__text-animation__${tool}`, `text-animation:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${titles[index]}`)
      }
      expect(getMcpToolDisplayName({ serverName: 'text-animation', toolName: tool, t: i18n.t })).toBe(`${server}${colon}${titles[index]}`)
    })
  })
  it.each([
    ['zh-CN', zhCn, '：'], ['zh-TW', zhTw, '：'], ['en-US', enUs, ': ']
  ] as const)('localizes all preset MCP tools in %s', async (language, locale, colon) => {
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    const groups = {
      media_animation: ['list_media_animations', 'preview_media_animation', 'render_media_animation'],
      flower_text: ['search_flower_text_presets', 'preview_flower_text_preset', 'add_flower_text_preset'],
      text_template: ['search_text_templates', 'preview_text_template', 'add_text_template_preset'],
      video_effect: ['search_video_effects', 'preview_video_effect', 'set_video_effects'],
      video_transition: ['search_video_transitions', 'preview_video_transition', 'set_video_transition']
    } as const
    const { servers, tools } = locale.message.tools.mcp
    for (const key of Object.keys(groups) as (keyof typeof groups)[]) {
      const server = key.replaceAll('_', '-')
      const titles: Record<string, string> = tools[key]
      expect(Object.keys(titles).sort()).toEqual([...groups[key]].sort())
      for (const tool of groups[key]) {
        const expected = `${servers[key]}${colon}${titles[tool]}`
        for (const name of [`mcp__vectcut__${server}__${tool}`, `mcp__${server}__${tool}`, `${server}:${tool}`]) {
          expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(expected)
        }
      }
    }
  })
  it.each([
    ['scrapt', 'douyin_search_fetch_music_search'],
    ['search', 'web_search'],
    ['media-search', 'search_images'],
    ['pixabay', 'search_videos'],
    ['footage-search', 'get_image'],
    ['footage-search', 'get_video'],
    ['ai-library', 'search_images'],
    ['ai-library', 'get_video'],
    ['stock-search', 'search_audios'],
    ['stock-search', 'get_audio']
  ])('disables details for every search name format: %s/%s', (server, tool) => {
    for (const name of [`mcp__vectcut__${server}__${tool}`, `mcp__${server}__${tool}`, `${server}:${tool}`]) {
      expect(shouldHideSearchToolDetails(name)).toBe(true)
    }
    expect(shouldHideSearchToolDetails(tool, server)).toBe(true)
    expect(shouldHideSearchToolDetails(tool, server.replaceAll('-', '_'))).toBe(true)
  })

  it('disables Agent web search without hiding unrelated tools', () => {
    expect(shouldHideSearchToolDetails('WebSearch')).toBe(true)
    for (const name of ['Search', 'Grep', 'Glob', 'ToolSearch', 'WebFetch', 'mcp__photo-search__search_images',
      'mcp__figure-search__search_images', 'mcp__custom-tools__search_images', 'mcp__footage-search__unknown_tool']) {
      expect(shouldHideSearchToolDetails(name)).toBe(false)
    }
  })

  const t = ((key: string) =>
    (
      {
        'message.tools.mcp.servers.cut_workflow': '剪辑工作流',
        'message.tools.mcp.tools.cut_workflow.execute_workflow': '执行工作流',
        'message.tools.mcp.servers.subtitle_template': '字幕模板',
        'message.tools.mcp.tools.subtitle_template.generate_smart_subtitle': '智能字幕生成',
        'message.tools.mcp.servers.materials': '素材库',
        'message.tools.mcp.tools.materials.folder_links': '查看文件夹',
        'message.tools.mcp.servers.image': '图像',
        'message.tools.mcp.tools.image.generate_or_edit_image': '生成或编辑图片',
        'message.tools.mcp.servers.image_understand': '图片理解',
        'message.tools.mcp.tools.image_understand.inspect_image': '识图',
        'message.tools.mcp.servers.video': '视频',
        'message.tools.mcp.tools.video.generate_video': '生成视频'
      } as Record<string, string>
    )[key] ?? key) as any

  it('parses namespaced MCP tool names', () => {
    expect(parseMcpToolName('mcp__subtitle-template__generate_smart_subtitle')).toEqual({
      serverName: 'subtitle-template',
      toolName: 'generate_smart_subtitle'
    })
  })

  it('returns translated MCP display names when translations exist', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'subtitle-template',
        toolName: 'generate_smart_subtitle',
        t
      })
    ).toBe('字幕模板：智能字幕生成')
  })

  it('returns translated names for cut workflow MCP tools', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'cut-workflow',
        toolName: 'execute_workflow',
        t
      })
    ).toBe('剪辑工作流：执行工作流')
  })

  it.each([
    ['mcp__vectcut__draft-render__render_draft', '预渲染', '預渲染', 'Pre-render'],
    ['mcp__vectcut__draft-elements__add_text_template', '草稿处理：添加文字模板', '草稿處理：添加文字範本', 'Draft Processing: Add Text Template'],
    ['mcp__vectcut__draft-elements__get_text_template_previews', '草稿处理：查看文字模板预览', '草稿處理：查看文字範本預覽', 'Draft Processing: Preview Text Templates'],
    ['mcp__draft-render__render_draft', '预渲染', '預渲染', 'Pre-render'],
    ['draft-render:render_draft', '预渲染', '預渲染', 'Pre-render'],
    ['mcp__vectcut__video-portrait-matte__submit_video_portrait_matte_task', '视频人像抠像：抠人像', '視訊人像去背：摳人像', 'Video Portrait Matting: Portrait Matting']
  ])('uses localized names for %s', (name, simplified, traditional, english) => {
    const parts = parseMcpToolName(name)
    for (const [locale, expected] of [[zhCn, simplified], [zhTw, traditional], [enUs, english]] as const) {
      const translate = ((key: string) =>
        key.split('.').reduce<unknown>(
          (value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined),
          locale
        ) ?? key) as any
      expect(getMcpToolDisplayName({ ...parts, t: translate })).toBe(expected)
    }
  })

  it('returns translated names for materials MCP tools', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'materials',
        toolName: 'folder_links',
        t
      })
    ).toBe('素材库：查看文件夹')
  })

  it('uses full-width colon for localized Chinese MCP display names', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'video',
        toolName: 'generate_video',
        t
      })
    ).toBe('视频：生成视频')
  })

  it('returns translated names for image understand MCP tools', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'image-understand',
        toolName: 'inspect_image',
        t
      })
    ).toBe('图片理解：识图')
  })

  it('falls back to humanized English for unknown MCP tools', () => {
    expect(
      getMcpToolDisplayName({
        serverName: 'custom-tools',
        toolName: 'generate_or_edit_image',
        t
      })
    ).toBe('Custom Tools: Generate Or Edit Image')
  })

  it.each(['media-search', 'pixabay'])('uses one asset search title for %s in all primary locales', (server) => {
    for (const [tool, simplified, traditional, english] of [
      ['search_images', '联网搜索：素材搜索', '聯網搜尋：素材搜尋', 'Web Search: Asset Search'],
      ['search_videos', '联网搜索：素材搜索', '聯網搜尋：素材搜尋', 'Web Search: Asset Search'],
      ['unknown_tool', '联网搜索：素材搜索', '聯網搜尋：素材搜尋', 'Web Search: Asset Search']
    ]) {
      for (const name of [`mcp__vectcut__${server}__${tool}`, `mcp__${server}__${tool}`, `${server}:${tool}`]) {
        for (const [locale, expected] of [[zhCn, simplified], [zhTw, traditional], [enUs, english]] as const) {
          const translate = ((key: string, options?: { defaultValue?: string }) =>
            key.split('.').reduce<unknown>(
              (value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
              locale
            ) ?? options?.defaultValue ?? key) as any
          expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
        }
      }
    }
  })

  it.each(['media-search', 'pixabay'])('uses English search fallbacks for %s when translations are missing', (serverName) => {
    const translate = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as any
    expect(getMcpToolDisplayName({ serverName, toolName: 'search_images', t: translate })).toBe('Web Search: Asset Search')
    expect(getMcpToolDisplayName({ serverName, toolName: 'search_videos', t: translate })).toBe('Web Search: Asset Search')
  })

  it.each([
    ['search_videos', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['get_video', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['search_audios', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['get_audio', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search']
  ])('uses standalone stock titles for %s in all primary locales', (tool, simplified, traditional, english) => {
    for (const name of [`mcp__vectcut__stock-search__${tool}`, `mcp__stock-search__${tool}`, `stock-search:${tool}`]) {
      for (const [locale, expected] of [[zhCn, simplified], [zhTw, traditional], [enUs, english]] as const) {
        const translate = ((key: string, options?: { defaultValue?: string }) =>
          key.split('.').reduce<unknown>(
            (value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
            locale
          ) ?? options?.defaultValue ?? key) as any
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
      }
    }
    const translate = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as any
    expect(getMcpToolDisplayName({ serverName: 'stock-search', toolName: tool, t: translate })).toBe(english)
  })

  it.each([
    ['search_images', '照片搜索', '照片搜尋', 'Photo Search'],
    ['get_image', '获取照片', '取得照片', 'Get Photo'],
    ['track_download', '记录照片下载', '記錄照片下載', 'Track Photo Download']
  ])('uses standalone photo titles for %s in all primary locales', (tool, simplified, traditional, english) => {
    for (const name of [`mcp__vectcut__photo-search__${tool}`, `mcp__photo-search__${tool}`, `photo-search:${tool}`]) {
      for (const [locale, expected] of [[zhCn, simplified], [zhTw, traditional], [enUs, english]] as const) {
        const translate = ((key: string, options?: { defaultValue?: string }) =>
          key.split('.').reduce<unknown>(
            (value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
            locale
          ) ?? options?.defaultValue ?? key) as any
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
      }
    }
    const translate = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as any
    expect(getMcpToolDisplayName({ serverName: 'photo-search', toolName: tool, t: translate })).toBe(english)
  })

  it('has exactly three photo tool translations in each primary locale', () => {
    for (const locale of [zhCn, zhTw, enUs]) {
      expect(Object.keys(locale.message.tools.mcp.tools.photo_search).sort()).toEqual([
        'get_image', 'search_images', 'track_download'
      ])
      expect(locale.message.tools.mcp.servers.photo_search).toBeTruthy()
    }
  })

  it.each([
    ['footage-search', 'search_images', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['footage-search', 'get_image', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['footage-search', 'search_videos', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['footage-search', 'get_video', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['ai-library', 'search_images', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['ai-library', 'get_image', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['ai-library', 'search_videos', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['ai-library', 'get_video', '联网搜索：联网搜索', '聯網搜尋：聯網搜尋', 'Web Search: Web Search'],
    ['figure-search', 'search_images', '火柴人素材搜索', '火柴人素材搜尋', 'Stick Figure Search']
  ])('uses standalone material titles for %s/%s', (server, tool, simplified, traditional, english) => {
    for (const name of [`mcp__vectcut__${server}__${tool}`, `mcp__${server}__${tool}`, `${server}:${tool}`]) {
      for (const [locale, expected] of [[zhCn, simplified], [zhTw, traditional], [enUs, english]] as const) {
        const translate = ((key: string, options?: { defaultValue?: string }) =>
          key.split('.').reduce<unknown>(
            (value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
            locale
          ) ?? options?.defaultValue ?? key) as any
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
      }
      const translate = ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as any
      expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(english)
    }
  })

  it('has exactly the supported material search translations in every primary locale', () => {
    for (const locale of [zhCn, zhTw, enUs]) {
      for (const server of ['footage_search', 'ai_library'] as const) {
        expect(Object.keys(locale.message.tools.mcp.tools[server]).sort()).toEqual([
          'get_image', 'get_video', 'search_images', 'search_videos'
        ])
        expect(locale.message.tools.mcp.servers[server]).toBeTruthy()
      }
      expect(Object.keys(locale.message.tools.mcp.tools.figure_search)).toEqual(['search_images'])
      expect(locale.message.tools.mcp.servers.figure_search).toBeTruthy()
    }
  })

  it.each([
    ['footage-search', 'unknown_tool', 'Footage Search: Unknown Tool'],
    ['ai-library', 'unknown_tool', 'AI Library: Unknown Tool'],
    ['figure-search', 'get_image', 'Figure Search: Get Image'],
    ['figure-search', 'search_videos', 'Figure Search: Search Videos'],
    ['figure-search', 'constructor', 'Figure Search: Constructor'],
    ['custom-tools', 'get_video', 'Custom Tools: Get Video']
  ])('does not apply standalone material titles to %s/%s', (serverName, toolName, expected) => {
    expect(getMcpToolDisplayName({ serverName, toolName, t })).toBe(expected)
  })

  it('preserves server prefixes for unrelated search tools and unknown media tools', () => {
    expect(getMcpToolDisplayName({ serverName: 'custom-tools', toolName: 'search_images', t })).toBe('Custom Tools: Search Images')
    expect(getMcpToolDisplayName({ serverName: 'stock-search', toolName: 'unknown_tool', t })).toBe('Stock Search: Unknown Tool')
    expect(getMcpToolDisplayName({ serverName: 'photo-search', toolName: 'unknown_tool', t })).toBe('Photo Search: Unknown Tool')
    expect(getMcpToolDisplayName({ serverName: 'custom-tools', toolName: 'get_image', t })).toBe('Custom Tools: Get Image')
    expect(getMcpToolDisplayName({ serverName: 'custom-tools', toolName: 'track_download', t })).toBe('Custom Tools: Track Download')
    expect(getMcpToolDisplayName({ serverName: 'custom-tools', toolName: 'get_audio', t })).toBe('Custom Tools: Get Audio')
  })

  it.each([
    [zhCn, '联网搜索：联网搜索PRO'],
    [zhTw, '聯網搜尋：聯網搜尋PRO'],
    [enUs, 'Web Search: Web Search PRO']
  ])('uses one localized title for all scrapt tools', (locale, expected) => {
    const translate = ((key: string, options?: { defaultValue?: string }) =>
      key.split('.').reduce<unknown>(
        (value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined,
        locale
      ) ?? options?.defaultValue ?? key) as any
    for (const tool of Object.keys(zhCn.message.tools.mcp.tools.scrapt)) {
      for (const name of [`mcp__vectcut__scrapt__${tool}`, `mcp__scrapt__${tool}`, `scrapt:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
      }
    }
  })

  it('has matching title coverage for all media tools in each supported primary locale', () => {
    const names = Object.keys(zhCn.message.tools.mcp.tools.scrapt)
    expect(names).toHaveLength(998)
    for (const locale of [zhCn, zhTw, enUs]) {
      const titles = locale.message.tools.mcp.tools.scrapt
      expect(Object.keys(titles).sort()).toEqual([...names].sort())
      expect(Object.values(titles).every((title) => title.length > 0 && !title.includes('Scrapt'))).toBe(true)
    }
  })

  it.each([
    ['zh-CN', zhCn, '剪辑工程：创建剪辑工程', '剪辑工程：预览剪辑工程画面'],
    ['zh-TW', zhTw, '剪輯工程：建立剪輯工程', '剪輯工程：預覽剪輯工程畫面'],
    ['en-US', enUs, 'Edit Project: Create Project', 'Edit Project: Preview Project Frame']
  ] as const)('localizes every vectcut-project tool without missing keys in %s', async (language, locale, createTitle, previewTitle) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, saveMissing: true,
      missingKeyHandler: missing, resources: { [language]: { translation: locale } } })
    // The server-level tools are declared in vectcut-project.ts, not in the shared tool table.
    const names = [...VECTCUT_PROJECT_TOOLS.map((tool) => tool.name),
      'create_project', 'query_project', 'list_project', 'list_project_fonts', 'open_project_preview', 'capture_project_preview', 'control_project_preview', 'record_project_preview', 'export_project_video', 'add_code_layer', 'remove_code_layer', 'set_media_animation']
    expect(Object.keys(locale.message.tools.mcp.tools.vectcut_project).sort()).toEqual([...names].sort())
    for (const tool of names) {
      for (const name of [`mcp__vectcut__vectcut-project__${tool}`, `mcp__vectcut-project__${tool}`, `vectcut-project:${tool}`]) {
        const title = getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })
        expect(title).not.toContain('_')
        expect(title).not.toContain('Vectcut')
      }
    }
    expect(getMcpToolDisplayName({ serverName: 'vectcut-project', toolName: 'create_project', t: i18n.t })).toBe(createTitle)
    expect(getMcpToolDisplayName({ serverName: 'vectcut-project', toolName: 'capture_project_preview', t: i18n.t })).toBe(previewTitle)
    expect(missing).not.toHaveBeenCalled()
  })
  it.each([
    [zhCn, '联网搜索：联网搜索PRO'],
    [zhTw, '聯網搜尋：聯網搜尋PRO'],
    [enUs, 'Web Search: Web Search PRO']
  ])('uses the localized PRO title and hidden-details policy for Douyin shop tools', (locale, expected) => {
    const translate = ((key: string, options?: { defaultValue?: string }) =>
      key.split('.').reduce<unknown>((value, part) => value && typeof value === 'object'
        ? (value as Record<string, unknown>)[part] : undefined, locale) ?? options?.defaultValue ?? key) as any
    for (const operation of ['search_products', 'get_product_details', 'get_product_skus', 'get_product_comments', 'get_shop_products']) {
      for (const name of [`mcp__vectcut__douyin-shop-search__${operation}`, `mcp__douyin-shop-search__${operation}`, `douyin-shop-search:${operation}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: translate })).toBe(expected)
        expect(shouldHideSearchToolDetails(name)).toBe(true)
      }
      expect(shouldHideSearchToolDetails(operation, 'douyin-shop-search')).toBe(true)
    }
  })

  it.each([
    ['zh-CN', zhCn, '浏览器', '打开网页', '页面截图', '：'],
    ['zh-TW', zhTw, '瀏覽器', '開啟網頁', '頁面截圖', '：'],
    ['en-US', enUs, 'Browser', 'Open Web Page', 'Take Screenshot', ': ']
  ] as const)('resolves the runtime browser server key to cherry_browser titles in %s', async (language, locale, server, open, screenshot, colon) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, saveMissing: true,
      missingKeyHandler: missing, resources: { [language]: { translation: locale } } })
    for (const [tool, title] of [['open', open], ['screenshot', screenshot]] as const) {
      for (const name of [`mcp__browser__${tool}`, `mcp__vectcut__browser__${tool}`, `browser:${tool}`]) {
        expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(`${server}${colon}${title}`)
      }
    }
    expect(missing).not.toHaveBeenCalled()
  })

  it.each([
    ['zh-CN', zhCn, '图片联系表：生成图片联系表'],
    ['zh-TW', zhTw, '圖片聯繫表：產生圖片聯繫表'],
    ['en-US', enUs, 'Image Contact Sheet: Create Image Contact Sheet']
  ] as const)('localizes the full image contact sheet title in %s', async (language, locale, title) => {
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: locale } } })
    for (const name of [
      'mcp__vectcut__image-contact-sheet__create_image_contact_sheet',
      'mcp__image_contact_sheet__create_image_contact_sheet',
      'image-contact-sheet:create_image_contact_sheet'
    ]) {
      expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(title)
    }
  })

  it.each([
    ['zh-CN', zhCn, '推荐音色'],
    ['zh-TW', zhTw, '推薦音色'],
    ['en-US', enUs, 'Recommend Voices']
  ] as const)('localizes voice_library recommend_voices in %s', async (language, locale, title) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, saveMissing: true,
      missingKeyHandler: missing, resources: { [language]: { translation: locale } } })
    expect(getMcpToolDisplayName({ ...parseMcpToolName('mcp__voice_library__recommend_voices'), t: i18n.t }))
      .toContain(title)
    expect(missing).not.toHaveBeenCalled()
  })

  it.each([
    ['zh-CN', zhCn, '发送到微信'],
    ['zh-TW', zhTw, '傳送到微信'],
    ['en-US', enUs, 'Send to WeChat']
  ] as const)('uses a standalone WeChat delivery title in %s', async (language, locale, title) => {
    const missing = vi.fn()
    const i18n = createInstance()
    await i18n.init({ lng: language, fallbackLng: false, saveMissing: true,
      missingKeyHandler: missing, resources: { [language]: { translation: locale } } })
    for (const name of [
      'mcp__vectcut__channel-media__send_media',
      'mcp__channel-media__send_media',
      'channel-media:send_media'
    ]) {
      expect(getMcpToolDisplayName({ ...parseMcpToolName(name), t: i18n.t })).toBe(title)
    }
    expect(missing).not.toHaveBeenCalled()
  })

})
