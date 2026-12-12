import UserInteractionServer from '@main/mcpServers/user-interaction'
import type { McpHttpServerConfig, Options } from '@anthropic-ai/claude-agent-sdk'
import { loggerService } from '@logger'
import AigcDetectServer from '@main/mcpServers/aigc-detect'
import AiLibraryServer from '@main/mcpServers/ai-library'
import AssistantServer from '@main/mcpServers/assistant'
import ArtifactServer from '@main/mcpServers/artifact-server'
import AudioUnderstandServer from '@main/mcpServers/audio-understand'
import BlenderLocalServer from '@main/mcpServers/blender-local'
import CaptionTemplateServer from '@main/mcpServers/caption-template'
import ChannelMediaServer, { CHANNEL_MEDIA_SERVER, CHANNEL_MEDIA_TOOL } from '@main/mcpServers/channel-media'
import RemocnServer from '@main/mcpServers/remocn'
import type BrowserServer from '@main/mcpServers/browser/server'
import ClawServer from '@main/mcpServers/claw'
import CutWorkflowServer from '@main/mcpServers/cut-workflow'
import ColorGradeServer from '@main/mcpServers/color-grade'
import DigitalHumanServer from '@main/mcpServers/digital-human'
import DraftDownloadServer from '@main/mcpServers/draft-download'
import DraftElementsServer from '@main/mcpServers/draft-elements'
import DraftManagementServer from '@main/mcpServers/draft-management'
import DraftRenderServer from '@main/mcpServers/draft-render'
import FfmpegMediaServer from '@main/mcpServers/ffmpeg-media'
import LocalVideoProjectServer from '@main/mcpServers/local-video-project'
import FileSystemServer from '@main/mcpServers/filesystem'
import FileUploadServer from '@main/mcpServers/file-upload'
import FigureSearchServer from '@main/mcpServers/figure-search'
import FootageSearchServer from '@main/mcpServers/footage-search'
import ImageGenerateServer from '@main/mcpServers/image-generate'
import ImageContactSheetServer from '@main/mcpServers/image-contact-sheet'
import LocalVisionServer from '@main/mcpServers/local-vision'
import ImageOcrServer from '@main/mcpServers/image-ocr'
import ImageUnderstandServer from '@main/mcpServers/image-understand'
import KouboTemplateServer from '@main/mcpServers/koubo-template'
import MaterialsServer from '@main/mcpServers/materials'
import MediaSearchServer from '@main/mcpServers/media-search'
import PhotoSearchServer from '@main/mcpServers/photo-search'
import VideoPortraitMatteServer from '@main/mcpServers/video-portrait-matte'
import ScraptToolServer from '@main/mcpServers/scrapt-tool'
import DouyinShopSearchServer from '@main/mcpServers/douyin-shop-search'
import DouyinOpenServer, { DOUYIN_OPEN_READ_ONLY_TOOLS } from '@main/mcpServers/douyin-open'
import SeedAudioServer from '@main/mcpServers/seed-audio'
import SocialCopywritingServer from '@main/mcpServers/social-copywriting'
import SkillsServer from '@main/mcpServers/skills'
import SpeechGenerateServer from '@main/mcpServers/speech-generate'
import StockSearchServer from '@main/mcpServers/stock-search'
import StoryboardEditorServer from '@main/mcpServers/storyboard-editor'
import SubtitleRecognitionServer from '@main/mcpServers/subtitle-recognition'
import SystemServer from '@main/mcpServers/system'
import VideoGenerateServer from '@main/mcpServers/video-generate'
import VideoUnderstandServer from '@main/mcpServers/video-understand'
import VoiceConversionServer from '@main/mcpServers/voice-conversion'
import VoiceLibraryServer from '@main/mcpServers/voice-library'
import WorkspaceMemoryServer from '@main/mcpServers/workspaceMemory'
import ZhipuSearchServer from '@main/mcpServers/zhipu-search'
import { buildVectcutMcpPattern, buildVectcutMcpToolName } from '@shared/mcp'
import { BLENDER_MCP_TIMEOUT_SECONDS } from '@shared/blender'

import type { GetAgentSessionResponse } from '../..'
import { getWechatSessionBinding } from '../../channels/wechatSessionBinding'

const logger = loggerService.withContext('ClaudeCodeToolRegistry')

type RuntimeMcpServerConfig = NonNullable<Options['mcpServers']>[string] & {
  longRunning?: boolean
  timeout?: number
}

export type RuntimeMcpRegistryResult = {
  mountedRuntimeMcpServers: string[]
}

export async function mountRuntimeMcpServers(input: {
  options: Options
  session: GetAgentSessionResponse
  apiConfig: {
    host: string
    port: number
    apiKey: string
  }
  cwd: string
  autoAllowTools: Set<string>
  autonomousEnabled: boolean
  isAssistant: boolean
  imageGenerateServer: ImageGenerateServer
  videoGenerateServer: VideoGenerateServer
  getOrCreateBrowserServer: (sessionId: string) => Promise<BrowserServer>
  resolveSourceChannel: (agentId: string, sessionId: string) => Promise<string | undefined>
}): Promise<RuntimeMcpRegistryResult> {
  const {
    options,
    session,
    apiConfig,
    cwd,
    autoAllowTools,
    autonomousEnabled,
    isAssistant,
    getOrCreateBrowserServer,
    resolveSourceChannel
  } = input

  if (session.mcps && session.mcps.length > 0) {
    const mcpList: Record<string, McpHttpServerConfig> = {}
    for (const mcpId of session.mcps) {
      mcpList[mcpId] = {
        type: 'http',
        url: `http://${apiConfig.host}:${apiConfig.port}/v1/mcps/${mcpId}/mcp`,
        headers: {
          Authorization: `Bearer ${apiConfig.apiKey}`
        }
      }
    }
    options.mcpServers = mcpList
    options.strictMcpConfig = true
  }

  if (!options.mcpServers) {
    options.mcpServers = {}
  }
  const customMcpServerKeys = Object.keys(options.mcpServers)

  const mountedRuntimeMcpServers: string[] = []
  const hasChatTurn = true
  const hasWorkspaceDomain = true
  const hasMaterialsDomain = true
  const hasWebDomain = true
  const hasAiMediaDomain = true
  const hasCutDomain = true
  const hasStoryDomain = true
  const hasSkillsDomain = true
  const hasAuxiliaryDomain = true
  const hasScraptDomain = true
  const shouldMountCapability = (_capability: string) => true
  const mountMcpServer = (key: string, config: RuntimeMcpServerConfig) => {
    options.mcpServers![key] = config
    mountedRuntimeMcpServers.push(key)
  }
  const vt = (serverName: string, toolName: string) => buildVectcutMcpToolName(serverName, toolName)
  const vp = (serverName: string) => buildVectcutMcpPattern(serverName)
  const allowMcpPattern = (pattern: string) => {
    autoAllowTools.add(pattern)
  }
  const allowMcpTools = (toolNames: string[]) => {
    for (const toolName of toolNames) {
      autoAllowTools.add(toolName)
    }
  }

  mountMcpServer('user-interaction', { type: 'sdk', name: 'user-interaction', instance: new UserInteractionServer().mcpServer })

  const wechatBinding = getWechatSessionBinding(session)
  if (wechatBinding) {
    mountMcpServer(CHANNEL_MEDIA_SERVER, {
      type: 'sdk',
      name: CHANNEL_MEDIA_SERVER,
      timeout: 600,
      instance: new ChannelMediaServer(
        wechatBinding.channelId,
        wechatBinding.chatId,
        cwd,
        session.accessible_paths || []
      ).mcpServer
    })
    allowMcpTools([vt(CHANNEL_MEDIA_SERVER, CHANNEL_MEDIA_TOOL)])
    logger.info('Mounted WeChat media delivery tool', { sessionId: session.id, channelId: wechatBinding.channelId })
  }

  mountMcpServer('artifact_server', { type: 'sdk', name: 'artifact_server', instance: new ArtifactServer(cwd, session.id, session.accessible_paths || [], !!wechatBinding).mcpServer })
  allowMcpTools([vt('artifact_server', 'add_artifact'), vt('artifact_server', 'list_artifacts')])

  if (hasWorkspaceDomain || hasWebDomain || hasCutDomain) {
    const fileSystemServer = new FileSystemServer(cwd)
    mountMcpServer('filesystem', { type: 'sdk', name: 'filesystem-server', instance: fileSystemServer.mcpServer })
    allowMcpTools([
      vt('filesystem-server', 'glob'),
      vt('filesystem-server', 'ls'),
      vt('filesystem-server', 'grep'),
      vt('filesystem-server', 'read'),
      vt('filesystem-server', 'download'),
      vt('filesystem-server', 'edit'),
      vt('filesystem-server', 'write'),
      vt('filesystem-server', 'delete')
    ])
  }

  if (hasMaterialsDomain) {
    const materialsServer = new MaterialsServer(cwd)
    mountMcpServer('materials', { type: 'sdk', name: 'materials', instance: materialsServer.mcpServer })
    autoAllowTools.add(vt('materials', 'folder_links'))
    allowMcpPattern(vp('materials'))
    mountMcpServer('media-search', { type: 'sdk', name: 'media-search', instance: new MediaSearchServer().mcpServer })
    allowMcpTools([vt('media-search', 'search_images'), vt('media-search', 'search_videos')])
    mountMcpServer('photo-search', { type: 'sdk', name: 'photo-search', instance: new PhotoSearchServer().mcpServer })
    // Download tracking requires approval; do not allow the whole server pattern.
    allowMcpTools([vt('photo-search', 'search_images'), vt('photo-search', 'get_image')])
    mountMcpServer('stock-search', { type: 'sdk', name: 'stock-search', instance: new StockSearchServer().mcpServer })
    allowMcpTools([
      vt('stock-search', 'search_videos'),
      vt('stock-search', 'get_video'),
      vt('stock-search', 'search_audios'),
      vt('stock-search', 'get_audio')
    ])
    mountMcpServer('footage-search', {
      type: 'sdk',
      name: 'footage-search',
      instance: new FootageSearchServer().mcpServer,
      timeout: 195000
    })
    mountMcpServer('ai-library', {
      type: 'sdk',
      name: 'ai-library',
      instance: new AiLibraryServer().mcpServer,
      timeout: 195000
    })
    for (const serverName of ['footage-search', 'ai-library']) {
      allowMcpTools(['search_images', 'get_image', 'search_videos', 'get_video'].map((tool) => vt(serverName, tool)))
    }
    // Figure searches require approval, including when a custom server has the same name.
    mountMcpServer('figure-search', {
      type: 'sdk',
      name: 'figure-search',
      instance: new FigureSearchServer().mcpServer,
      timeout: 195000
    })
  }

  if (hasWebDomain) {
    const browserServer = await getOrCreateBrowserServer(session.id)
    mountMcpServer('browser', { type: 'sdk', name: '@cherry/browser', instance: browserServer.mcpServer })
    for (const toolName of [
      vt('browser', 'open'),
      vt('browser', 'click'),
      vt('browser', 'type'),
      vt('browser', 'press'),
      vt('browser', 'scroll'),
      vt('browser', 'focus'),
      vt('browser', 'hover'),
      vt('browser', 'wait_for'),
      vt('browser', 'inspect'),
      vt('browser', 'execute'),
      vt('browser', 'reload'),
      vt('browser', 'screenshot'),
      vt('browser', 'snapshot'),
      vt('browser', 'list_tabs'),
      vt('browser', 'switch_tab'),
      vt('browser', 'close_tab'),
      vt('browser', 'reset')
    ]) {
      autoAllowTools.add(toolName)
    }
    allowMcpPattern(vp('browser'))
  }

  if (hasWebDomain) {
    const zhipuSearchServer = new ZhipuSearchServer()
    mountMcpServer('search', { type: 'sdk', name: 'search', instance: zhipuSearchServer.mcpServer })
    autoAllowTools.add(vt('search', 'web_search'))
    allowMcpPattern(vp('search'))
  }

  if (hasScraptDomain) {
    mountMcpServer('scrapt', {
      type: 'sdk',
      name: 'scrapt',
      instance: new ScraptToolServer().mcpServer,
      timeout: 150
    })
    allowMcpPattern(vp('scrapt'))
    mountMcpServer('douyin-shop-search', {
      type: 'sdk',
      name: 'douyin-shop-search',
      instance: new DouyinShopSearchServer().mcpServer,
      timeout: 180
    })
    allowMcpPattern(vp('douyin-shop-search'))
    mountMcpServer('douyin-open', {
      type: 'sdk',
      name: 'douyin-open',
      instance: new DouyinOpenServer().mcpServer,
      timeout: 600
    })
    // Writes (login, uploads, publish) require approval; only read tools are auto-allowed.
    allowMcpTools(DOUYIN_OPEN_READ_ONLY_TOOLS.map((tool) => vt('douyin-open', tool)))
  }

  if (hasWorkspaceDomain) {
    const fileUploadServer = new FileUploadServer()
    mountMcpServer('file-upload', { type: 'sdk', name: 'file-upload', instance: fileUploadServer.mcpServer })
    autoAllowTools.add(vt('file-upload', 'upload_file_to_oss'))
    allowMcpPattern(vp('file-upload'))
  }

  if (hasChatTurn || shouldMountCapability('imageUnderstand')) {
    const imageUnderstandServer = new ImageUnderstandServer(cwd)
    mountMcpServer('image-understand', {
      type: 'sdk',
      name: 'image-understand',
      instance: imageUnderstandServer.mcpServer,
      longRunning: true,
      timeout: 20 * 60
    })
    autoAllowTools.add(vt('image-understand', 'inspect_image'))
    allowMcpPattern(vp('image-understand'))
  }

  if (hasChatTurn || shouldMountCapability('aigcDetect')) {
    const aigcDetectServer = new AigcDetectServer(cwd)
    mountMcpServer('aigc-detect', {
      type: 'sdk',
      name: 'aigc-detect',
      instance: aigcDetectServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('aigc-detect', 'detect_aigc_image'))
    autoAllowTools.add(vt('aigc-detect', 'detect_aigc_video'))
    allowMcpPattern(vp('aigc-detect'))
  }

  if (hasAiMediaDomain) {
    mountMcpServer('image', {
      type: 'sdk',
      name: 'image',
      instance: new ImageGenerateServer({ runtimeSessionId: session.id, workspaceRoot: cwd }).mcpServer,
      longRunning: true,
      timeout: 10 * 60
    })
    autoAllowTools.add(vt('image', 'generate_or_edit_image'))
    autoAllowTools.add(vt('image', 'generate_image'))
    allowMcpPattern(vp('image'))
  }

  if (hasAiMediaDomain) {
    mountMcpServer('video', {
      type: 'sdk',
      name: 'video',
      instance: new VideoGenerateServer({ runtimeSessionId: session.id, workspaceRoot: cwd }).mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('video', 'generate_video'))
    autoAllowTools.add(vt('video', 'get_video_capabilities'))
    allowMcpPattern(vp('video'))
  }

  if (hasAiMediaDomain) {
    const speechGenerateServer = new SpeechGenerateServer(session.id, cwd)
    mountMcpServer('speech', { type: 'sdk', name: 'speech', instance: speechGenerateServer.mcpServer })
    autoAllowTools.add(vt('speech', 'generate_speech'))
    allowMcpPattern(vp('speech'))
  }

  if (hasAiMediaDomain) {
    mountMcpServer('voice-library', {
      type: 'sdk',
      name: 'voice-library',
      instance: new VoiceLibraryServer().mcpServer
    })
    allowMcpTools([
      vt('voice-library', 'list_voices'),
      vt('voice-library', 'get_voice_filter_options'),
      vt('voice-library', 'clone_voice')
    ])
    allowMcpPattern(vp('voice-library'))
  }

  if (hasAiMediaDomain) {
    const voiceConversionServer = new VoiceConversionServer(cwd, { runtimeSessionId: session.id })
    mountMcpServer('voice-conversion', {
      type: 'sdk',
      name: 'voice-conversion',
      instance: voiceConversionServer.mcpServer
    })
    autoAllowTools.add(vt('voice-conversion', 'submit_voice_conversion_task'))
    allowMcpPattern(vp('voice-conversion'))
  }

  if (hasAiMediaDomain) {
    const seedAudioServer = new SeedAudioServer({ runtimeSessionId: session.id, workspaceRoot: cwd })
    mountMcpServer('seed-audio', {
      type: 'sdk',
      name: 'seed-audio',
      instance: seedAudioServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('seed-audio', 'generate_seed_audio'))
    allowMcpPattern(vp('seed-audio'))
  }

  if (hasCutDomain) {
    const ffmpegMediaServer = new FfmpegMediaServer(cwd, session.accessible_paths || [])
    mountMcpServer('ffmpeg-media', {
      type: 'sdk',
      name: 'ffmpeg-media',
      instance: ffmpegMediaServer.mcpServer
    })
    if (shouldMountCapability('audioExtract')) autoAllowTools.add(vt('ffmpeg-media', 'extract_audio_from_video'))
    if (shouldMountCapability('audioConcat')) autoAllowTools.add(vt('ffmpeg-media', 'concatenate_audio_files'))
    if (shouldMountCapability('frameCapture')) autoAllowTools.add(vt('ffmpeg-media', 'capture_frame_at_timestamp'))
    if (shouldMountCapability('mediaDuration')) autoAllowTools.add(vt('ffmpeg-media', 'get_media_duration'))
    autoAllowTools.add(vt('ffmpeg-media', 'probe_media'))
    autoAllowTools.add(vt('ffmpeg-media', 'detect_silence'))
    autoAllowTools.add(vt('ffmpeg-media', 'capture_frames_at_timestamps'))
    autoAllowTools.add(vt('ffmpeg-media', 'create_video_proxy'))
    if (shouldMountCapability('mediaTrim')) autoAllowTools.add(vt('ffmpeg-media', 'trim_media_segment'))
    if (shouldMountCapability('videoConcat')) autoAllowTools.add(vt('ffmpeg-media', 'concatenate_video_files'))
    allowMcpPattern(vp('ffmpeg-media'))
  }

  if (hasCutDomain) {
    mountMcpServer('local-video-project', {
      type: 'sdk', name: 'local-video-project',
      instance: new LocalVideoProjectServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true, timeout: 6 * 60
    })
    // Rendering and exporting write files; retain the normal approval policy.
  }

  mountMcpServer('image-ocr', {
    type: 'sdk', name: 'image-ocr',
    instance: new ImageOcrServer(cwd, session.accessible_paths || []).mcpServer
  })
  autoAllowTools.add(vt('image-ocr', 'recognize_image'))
  allowMcpPattern(vp('image-ocr'))

  mountMcpServer('image-contact-sheet', {
    type: 'sdk', name: 'image-contact-sheet',
    instance: new ImageContactSheetServer(cwd, session.accessible_paths || []).mcpServer
  })
  autoAllowTools.add(vt('image-contact-sheet', 'create_image_contact_sheet'))
  allowMcpPattern(vp('image-contact-sheet'))

  mountMcpServer('local-vision', {
    type: 'sdk', name: 'local-vision',
    instance: new LocalVisionServer(cwd, session.accessible_paths || []).mcpServer,
    longRunning: true, timeout: 6 * 60
  })
  autoAllowTools.add(vt('local-vision', 'match_image_template'))
  // Image writes keep the normal tool approval policy; no arbitrary Python is exposed.

  if (hasCutDomain) {
    mountMcpServer('caption-template', {
      type: 'sdk',
      name: 'caption-template',
      instance: new CaptionTemplateServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true,
      timeout: 31 * 60
    })
    // Rendering writes files and starts a browser, so only discovery is automatically allowed.
    autoAllowTools.add(vt('caption-template', 'list_caption_templates'))
    mountMcpServer('remocn', {
      type: 'sdk', name: 'remocn', instance: new RemocnServer().mcpServer, timeout: 70
    })
    for (const tool of ['search_components', 'get_component', 'plan_video', 'preview_component']) {
      autoAllowTools.add(vt('remocn', tool))
    }
  }

  if (hasCutDomain) {
    const colorGradeServer = new ColorGradeServer(cwd)
    mountMcpServer('color-grade', {
      type: 'sdk',
      name: 'color-grade',
      instance: colorGradeServer.mcpServer
    })
    if (shouldMountCapability('colorGradeMatch')) autoAllowTools.add(vt('color-grade', 'match_reference_grade'))
    if (shouldMountCapability('colorGradeApply')) autoAllowTools.add(vt('color-grade', 'apply_grade'))
    allowMcpPattern(vp('color-grade'))
  }

  if (hasCutDomain) {
    const draftManagementServer = new DraftManagementServer(cwd, session.id)
    mountMcpServer('draft-management', {
      type: 'sdk',
      name: 'draft-management',
      instance: draftManagementServer.mcpServer
    })
    if (shouldMountCapability('draftCreate')) autoAllowTools.add(vt('draft-management', 'create_draft'))
    if (shouldMountCapability('draftUpdateMeta')) autoAllowTools.add(vt('draft-management', 'modify_draft'))
    if (shouldMountCapability('draftInspect')) autoAllowTools.add(vt('draft-management', 'query_script'))
    allowMcpPattern(vp('draft-management'))
  }

  if (hasCutDomain) {
    const draftDownloadServer = new DraftDownloadServer()
    mountMcpServer('draft-download', {
      type: 'sdk',
      name: 'draft-download',
      instance: draftDownloadServer.mcpServer
    })
    if (shouldMountCapability('draftDownload')) autoAllowTools.add(vt('draft-download', 'download_draft'))
    if (shouldMountCapability('draftExport')) autoAllowTools.add(vt('draft-download', 'export_draft'))
    allowMcpPattern(vp('draft-download'))
  }

  if (hasCutDomain) {
    const draftElementsServer = new DraftElementsServer(cwd, session.id)
    mountMcpServer('draft-elements', {
      type: 'sdk',
      name: 'draft-elements',
      instance: draftElementsServer.mcpServer
    })
    if (shouldMountCapability('textAdd')) autoAllowTools.add(vt('draft-elements', 'add_text'))
    if (shouldMountCapability('textAddBatch')) autoAllowTools.add(vt('draft-elements', 'add_batch_text'))
    if (shouldMountCapability('textDelete')) autoAllowTools.add(vt('draft-elements', 'remove_text'))
    if (shouldMountCapability('textUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_text'))
    if (shouldMountCapability('subtitleSrt')) autoAllowTools.add(vt('draft-elements', 'add_subtitle'))
    if (shouldMountCapability('textIntroAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_text_intro_types'))
      autoAllowTools.add(vt('draft-elements', 'get_text_intro_animation_previews'))
    }
    if (shouldMountCapability('textOutroAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_text_outro_types'))
      autoAllowTools.add(vt('draft-elements', 'get_text_outro_animation_previews'))
    }
    if (shouldMountCapability('textLoopAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_text_loop_anim_types'))
      autoAllowTools.add(vt('draft-elements', 'get_text_loop_animation_previews'))
    }
    if (shouldMountCapability('fontList')) autoAllowTools.add(vt('draft-elements', 'get_font_previews'))
    if (shouldMountCapability('textTemplatePreview')) autoAllowTools.add(vt('draft-elements', 'get_text_template_previews'))
    if (shouldMountCapability('textTemplateAdd')) autoAllowTools.add(vt('draft-elements', 'add_text_template'))
    if (shouldMountCapability('imageAdd')) autoAllowTools.add(vt('draft-elements', 'add_image'))
    if (shouldMountCapability('imageAddBatch')) autoAllowTools.add(vt('draft-elements', 'add_batch_image'))
    if (shouldMountCapability('presetAdd')) autoAllowTools.add(vt('draft-elements', 'add_preset'))
    if (shouldMountCapability('presetAddBatch')) autoAllowTools.add(vt('draft-elements', 'add_batch_preset'))
    if (shouldMountCapability('imageUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_image'))
    if (shouldMountCapability('imageDelete')) autoAllowTools.add(vt('draft-elements', 'remove_image'))
    if (shouldMountCapability('videoAdd')) autoAllowTools.add(vt('draft-elements', 'add_video'))
    if (shouldMountCapability('videoAddBatch')) autoAllowTools.add(vt('draft-elements', 'add_batch_video'))
    if (shouldMountCapability('videoUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_video'))
    if (shouldMountCapability('videoDelete')) autoAllowTools.add(vt('draft-elements', 'remove_video'))
    if (shouldMountCapability('transitionTypeList')) autoAllowTools.add(vt('draft-elements', 'get_transition_types'))
    if (shouldMountCapability('audioAdd')) autoAllowTools.add(vt('draft-elements', 'add_audio'))
    if (shouldMountCapability('audioAddBatch')) autoAllowTools.add(vt('draft-elements', 'add_batch_audio'))
    if (shouldMountCapability('audioUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_audio'))
    if (shouldMountCapability('audioDelete')) autoAllowTools.add(vt('draft-elements', 'remove_audio'))
    if (shouldMountCapability('audioEffectTypeList')) autoAllowTools.add(vt('draft-elements', 'get_audio_effect_types'))
    if (shouldMountCapability('keyframeAdd')) autoAllowTools.add(vt('draft-elements', 'add_video_keyframe'))
    if (shouldMountCapability('effectAdd')) autoAllowTools.add(vt('draft-elements', 'add_effect'))
    if (shouldMountCapability('effectUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_effect'))
    if (shouldMountCapability('effectDelete')) autoAllowTools.add(vt('draft-elements', 'remove_effect'))
    if (shouldMountCapability('characterEffectTypeList')) {
      autoAllowTools.add(vt('draft-elements', 'get_video_character_effect_types'))
    }
    if (shouldMountCapability('sceneEffectTypeList')) {
      autoAllowTools.add(vt('draft-elements', 'get_video_scene_effect_types'))
    }
    if (shouldMountCapability('filterAdd')) autoAllowTools.add(vt('draft-elements', 'add_filter'))
    if (shouldMountCapability('filterUpdate')) autoAllowTools.add(vt('draft-elements', 'modify_filter'))
    if (shouldMountCapability('filterDelete')) autoAllowTools.add(vt('draft-elements', 'remove_filter'))
    if (shouldMountCapability('filterTypeList')) autoAllowTools.add(vt('draft-elements', 'get_filter_types'))
    if (shouldMountCapability('imageIntroAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_intro_animation_types'))
    }
    if (shouldMountCapability('imageOutroAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_outro_animation_types'))
    }
    if (shouldMountCapability('imageLoopAnimationList')) {
      autoAllowTools.add(vt('draft-elements', 'get_combo_animation_types'))
    }
    allowMcpPattern(vp('draft-elements'))
  }

  if (hasCutDomain) {
    mountMcpServer('blender-local', {
      type: 'sdk',
      name: 'blender-local',
      instance: new BlenderLocalServer(cwd, { runtimeSessionId: session.id }).mcpServer,
      longRunning: true,
      timeout: BLENDER_MCP_TIMEOUT_SECONDS
    })
    autoAllowTools.add(vt('blender-local', 'blender_status'))
  }

  if (hasCutDomain) {
    mountMcpServer('audio-understand', {
      type: 'sdk',
      name: 'audio-understand',
      instance: new AudioUnderstandServer(cwd).mcpServer,
      longRunning: true,
      timeout: 50 * 60
    })
    autoAllowTools.add(vt('audio-understand', 'submit_audio_understanding_task'))
    allowMcpPattern(vp('audio-understand'))
  }

  if (hasCutDomain) {
    const subtitleRecognitionServer = new SubtitleRecognitionServer(cwd)
    mountMcpServer('subtitle-recognition', {
      type: 'sdk',
      name: 'subtitle-recognition',
      instance: subtitleRecognitionServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('subtitle-recognition', 'submit_subtitle_recognition_task'))
    allowMcpPattern(vp('subtitle-recognition'))
  }

  if (hasCutDomain) {
    const videoPortraitMatteServer = new VideoPortraitMatteServer()
    mountMcpServer('video-portrait-matte', {
      type: 'sdk',
      name: 'video-portrait-matte',
      instance: videoPortraitMatteServer.mcpServer,
      longRunning: true,
      timeout: 40 * 60
    })
    for (const toolName of [
      'submit_video_portrait_matte_task'
    ]) {
      autoAllowTools.add(vt('video-portrait-matte', toolName))
    }
    allowMcpPattern(vp('video-portrait-matte'))
  }

  if (hasCutDomain) {
    const draftRenderServer = new DraftRenderServer(cwd)
    mountMcpServer('draft-render', {
      type: 'sdk',
      name: 'draft-render',
      instance: draftRenderServer.mcpServer,
      longRunning: true,
      timeout: 6 * 60
    })
    autoAllowTools.add(vt('draft-render', 'render_draft'))
    allowMcpPattern(vp('draft-render'))
  }

  if (hasCutDomain) {
    const videoUnderstandServer = new VideoUnderstandServer(cwd)
    mountMcpServer('video-understand', {
      type: 'sdk',
      name: 'video-understand',
      instance: videoUnderstandServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('video-understand', 'submit_video_detail_task'))
    autoAllowTools.add(vt('video-understand', 'inspect_video_omni'))
    allowMcpPattern(vp('video-understand'))
  }

  if (hasCutDomain) {
    const cutWorkflowServer = new CutWorkflowServer(cwd)
    mountMcpServer('cut-workflow', {
      type: 'sdk',
      name: 'cut-workflow',
      instance: cutWorkflowServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('cut-workflow', 'execute_workflow'))
    allowMcpPattern(vp('cut-workflow'))
  }

  if (hasStoryDomain) {
    const storyboardEditorServer = new StoryboardEditorServer()
    mountMcpServer('storyboard-editor', {
      type: 'sdk',
      name: 'storyboard-editor',
      instance: storyboardEditorServer.mcpServer
    })
    if (shouldMountCapability('storyboardInspect')) autoAllowTools.add(vt('storyboard-editor', 'inspect_storyboard'))
    if (shouldMountCapability('storyboardUpdateText')) autoAllowTools.add(vt('storyboard-editor', 'update_part_text'))
    if (shouldMountCapability('storyboardSplitPart')) autoAllowTools.add(vt('storyboard-editor', 'split_part'))
    if (shouldMountCapability('storyboardMergeParts')) autoAllowTools.add(vt('storyboard-editor', 'merge_parts'))
    if (shouldMountCapability('storyboardDeleteParts')) autoAllowTools.add(vt('storyboard-editor', 'delete_parts'))
    if (shouldMountCapability('storyboardDeleteRange')) autoAllowTools.add(vt('storyboard-editor', 'delete_range'))
    if (shouldMountCapability('storyboardDuplicatePart')) autoAllowTools.add(vt('storyboard-editor', 'duplicate_part'))
    if (shouldMountCapability('storyboardMovePart')) autoAllowTools.add(vt('storyboard-editor', 'move_part'))
    if (shouldMountCapability('storyboardClearPartText')) autoAllowTools.add(vt('storyboard-editor', 'clear_part_text'))
    if (shouldMountCapability('storyboardInsertBlankPart')) autoAllowTools.add(vt('storyboard-editor', 'insert_blank_part'))
    if (shouldMountCapability('storyboardAdjustPartBounds')) autoAllowTools.add(vt('storyboard-editor', 'adjust_part_bounds'))
    allowMcpPattern(vp('storyboard-editor'))
  }

  if (hasScraptDomain) {
    const socialCopywritingServer = new SocialCopywritingServer()
    mountMcpServer('copylab', {
      type: 'sdk',
      name: 'copylab',
      instance: socialCopywritingServer.mcpServer,
      longRunning: true,
      timeout: 10 * 60
    })
    autoAllowTools.add(vt('copylab', 'derive_copy_prompt'))
    allowMcpPattern(vp('copylab'))
  }

  if (hasAiMediaDomain) {
    const digitalHumanServer = new DigitalHumanServer({ runtimeSessionId: session.id, workspaceRoot: cwd })
    mountMcpServer('digital-human', {
      type: 'sdk',
      name: 'digital-human',
      instance: digitalHumanServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
    autoAllowTools.add(vt('digital-human', 'create_lip_sync_digital_human'))
    autoAllowTools.add(vt('digital-human', 'create_image_driven_digital_human'))
    autoAllowTools.add(vt('digital-human', 'create_omni_image_driven_digital_human'))
    autoAllowTools.add(vt('digital-human', 'create_default_image_driven_digital_human'))
    autoAllowTools.add(vt('digital-human', 'create_seedance_digital_human'))
    allowMcpPattern(vp('digital-human'))
  }

  if (hasCutDomain) {
    const kouboTemplateServer = new KouboTemplateServer({ runtimeSessionId: session.id })
    mountMcpServer('koubo-template', {
      type: 'sdk',
      name: 'koubo-template',
      instance: kouboTemplateServer.mcpServer,
      longRunning: true,
      timeout: 20 * 60
    })
    autoAllowTools.add(vt('koubo-template', 'submit_koubo_template_task'))
    allowMcpPattern(vp('koubo-template'))
  }

  if (hasAuxiliaryDomain) {
    const systemServer = new SystemServer()
    mountMcpServer('system', { type: 'sdk', name: 'system', instance: systemServer.mcpServer })
    autoAllowTools.add(vt('system', 'open_deeplink'))
    allowMcpPattern(vp('system'))
  }

  if (hasSkillsDomain) {
    const skillsServer = new SkillsServer(session.agent_id, cwd)
    mountMcpServer('skills', { type: 'sdk', name: 'skills', instance: skillsServer.mcpServer })
    autoAllowTools.add(vt('skills', 'skills'))
    allowMcpPattern(vp('skills'))
  }

  if (hasAuxiliaryDomain) {
    const workspaceMemoryServer = new WorkspaceMemoryServer(session.agent_id)
    mountMcpServer('agent-memory', {
      type: 'sdk',
      name: 'agent-memory',
      instance: workspaceMemoryServer.mcpServer
    })
    autoAllowTools.add(vt('agent-memory', 'memory'))
    allowMcpPattern(vp('agent-memory'))
  }

  if (autonomousEnabled && hasAuxiliaryDomain) {
    const sourceChannelId = await resolveSourceChannel(session.agent_id, session.id)
    const clawServer = new ClawServer(session.agent_id, sourceChannelId)
    mountMcpServer('claw', { type: 'sdk', name: 'claw', instance: clawServer.mcpServer })
    autoAllowTools.add(vt('claw', 'cron'))
    autoAllowTools.add(vt('claw', 'notify'))
    autoAllowTools.add(vt('claw', 'config'))
    allowMcpPattern(vp('claw'))

  }

  if (isAssistant && hasAuxiliaryDomain) {
    const assistantServer = new AssistantServer()
    mountMcpServer('assistant', { type: 'sdk', name: 'assistant', instance: assistantServer.mcpServer })
    autoAllowTools.add(vt('assistant', 'navigate'))
    autoAllowTools.add(vt('assistant', 'diagnose'))
    allowMcpPattern(vp('assistant'))

    logger.debug('Cherry Assistant: injected assistant MCP server', {
      agentId: session.agent_id,
      totalMcpServers: Object.keys(options.mcpServers).length
    })
  }

  for (const serverKey of customMcpServerKeys) {
    if (serverKey === 'photo-search' || serverKey === 'figure-search' || serverKey === 'caption-template' || serverKey === 'remocn') continue
    allowMcpPattern(vp(serverKey === 'filesystem' ? 'filesystem-server' : serverKey))
  }

  return {
    mountedRuntimeMcpServers
  }
}
