import { askUserQuestion } from '../user-questions'
import { buildNamespacedToolCallId } from '../claude-stream-state'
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
import FlowerTextServer from '@main/mcpServers/flower-text'
import MediaAnimationServer from '@main/mcpServers/media-animation'
import TextAnimationServer from '@main/mcpServers/text-animation'
import TextTemplateServer from '@main/mcpServers/text-template'
import ChannelMediaServer, { CHANNEL_MEDIA_SERVER } from '@main/mcpServers/channel-media'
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
import VectCutProjectServer from '@main/mcpServers/vectcut-project'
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
import PointsTransactionsServer from '@main/mcpServers/points-transactions'
import VideoPortraitMatteServer from '@main/mcpServers/video-portrait-matte'
import ScraptToolServer from '@main/mcpServers/scrapt-tool'
import DouyinShopSearchServer from '@main/mcpServers/douyin-shop-search'
import SoundServer from '@main/mcpServers/sound'
import SocialCopywritingServer from '@main/mcpServers/social-copywriting'
import SkillsServer from '@main/mcpServers/skills'
import SpeechGenerateServer from '@main/mcpServers/speech-generate'
import StockSearchServer from '@main/mcpServers/stock-search'
import StoryboardEditorServer from '@main/mcpServers/storyboard-editor'
import SubtitleRecognitionServer from '@main/mcpServers/subtitle-recognition'
import SystemServer from '@main/mcpServers/system'
import VideoEffectServer from '@main/mcpServers/video-effect'
import VideoGenerateServer from '@main/mcpServers/video-generate'
import VideoTransitionServer from '@main/mcpServers/video-transition'
import VideoUnderstandServer from '@main/mcpServers/video-understand'
import VoiceConversionServer from '@main/mcpServers/voice-conversion'
import VoiceLibraryServer from '@main/mcpServers/voice-library'
import WorkspaceMemoryServer from '@main/mcpServers/workspaceMemory'
import WxChannelsDownloadServer from '@main/mcpServers/wx-channels-download'
import ZhipuSearchServer from '@main/mcpServers/zhipu-search'
import { resolveEditingMemoryWorkspace, type EditingMemoryWorkspace } from '@main/services/EditingMemoryService'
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
  editingMemoryWorkspace?: EditingMemoryWorkspace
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
  autonomousEnabled: boolean
  isAssistant: boolean
  imageGenerateServer: ImageGenerateServer
  videoGenerateServer: VideoGenerateServer
  getOrCreateBrowserServer: (sessionId: string) => Promise<BrowserServer>
  desktopVideoAudioReview?: boolean
  onQuestionReceived?: import('../../../interfaces/AgentStreamInterface').AgentPersistenceHooks['onQuestionReceived']
  resolveSourceChannel: (agentId: string, sessionId: string) => Promise<string | undefined>
}): Promise<RuntimeMcpRegistryResult> {
  const {
    options,
    session,
    apiConfig,
    cwd,
    autonomousEnabled,
    isAssistant,
    getOrCreateBrowserServer,
    resolveSourceChannel,
    desktopVideoAudioReview,
    onQuestionReceived
  } = input

  if (session.mcps && session.mcps.length > 0) {
    const { getMCPServersFromRedux } = await import('@main/apiServer/utils/mcp')
    const configured = await getMCPServersFromRedux()
    const configuredIds = new Set(configured.map(server => server.id))
    const mcpList: Record<string, McpHttpServerConfig> = {}
    for (const mcpId of session.mcps) {
      if (!configuredIds.has(mcpId)) continue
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

  mountMcpServer('user-interaction', { type: 'sdk', name: 'user-interaction', instance: new UserInteractionServer(async (input, signal) => askUserQuestion(input, {
    signal, toolName: 'mcp__vectcut__user-interaction__AskUserQuestion',
    rawToolCallId: String(input.__toolCallId || ''),
    toolCallId: buildNamespacedToolCallId(session.id, String(input.__toolCallId || '')),
    onQuestionReceived
  })).mcpServer })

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
    logger.info('Mounted WeChat media delivery tool', { sessionId: session.id, channelId: wechatBinding.channelId })
  }

  mountMcpServer('artifact_server', { type: 'sdk', name: 'artifact_server', instance: new ArtifactServer(cwd, session.id, session.accessible_paths || [], !!wechatBinding).mcpServer })

  if (hasWorkspaceDomain || hasWebDomain || hasCutDomain) {
    // Desktop chat opts in via the existing desktop-only invocation flag.
    const fileSystemServer = new FileSystemServer(cwd, { allowOutsideWorkspace: desktopVideoAudioReview === true })
    mountMcpServer('filesystem', { type: 'sdk', name: 'filesystem-server', instance: fileSystemServer.mcpServer })
  }

  if (hasMaterialsDomain) {
    const materialsServer = new MaterialsServer(cwd)
    mountMcpServer('materials', { type: 'sdk', name: 'materials', instance: materialsServer.mcpServer })
    mountMcpServer('media-search', { type: 'sdk', name: 'media-search', instance: new MediaSearchServer().mcpServer })
    mountMcpServer('photo-search', { type: 'sdk', name: 'photo-search', instance: new PhotoSearchServer().mcpServer })
    mountMcpServer('stock-search', { type: 'sdk', name: 'stock-search', instance: new StockSearchServer().mcpServer })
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
  }

  if (hasWebDomain) {
    const zhipuSearchServer = new ZhipuSearchServer()
    mountMcpServer('search', { type: 'sdk', name: 'search', instance: zhipuSearchServer.mcpServer })
  }

  if (hasScraptDomain) {
    mountMcpServer('scrapt', {
      type: 'sdk',
      name: 'scrapt',
      instance: new ScraptToolServer().mcpServer,
      timeout: 150
    })
    mountMcpServer('douyin-shop-search', {
      type: 'sdk',
      name: 'douyin-shop-search',
      instance: new DouyinShopSearchServer().mcpServer,
      timeout: 180
    })
    mountMcpServer('wx-channels-download', {
      type: 'sdk',
      name: 'wx-channels-download',
      instance: new WxChannelsDownloadServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true,
      timeout: 10 * 60
    })
  }

  if (hasWorkspaceDomain) {
    const fileUploadServer = new FileUploadServer()
    mountMcpServer('file-upload', { type: 'sdk', name: 'file-upload', instance: fileUploadServer.mcpServer })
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
  }

  if (hasAiMediaDomain) {
    mountMcpServer('image', {
      type: 'sdk',
      name: 'image',
      instance: new ImageGenerateServer({ runtimeSessionId: session.id, workspaceRoot: cwd }).mcpServer,
      longRunning: true,
      timeout: 10 * 60
    })
  }

  if (hasAiMediaDomain) {
    const audioReview = desktopVideoAudioReview ? await import('./video-audio-review') : undefined
    const reviewAudio = audioReview?.createVideoAudioReview(session.id, cwd, session.accessible_paths || [])
    mountMcpServer('video', {
      type: 'sdk',
      name: 'video',
      instance: new VideoGenerateServer({ runtimeSessionId: session.id, workspaceRoot: cwd, reviewAudio }).mcpServer,
      longRunning: true,
      timeout: 35 * 60 + (audioReview ? audioReview.VIDEO_AUDIO_REVIEW_BUDGET_SECONDS + 60 : 0)
    })
  }

  if (hasAiMediaDomain) {
    const speechGenerateServer = new SpeechGenerateServer(session.id, cwd)
    mountMcpServer('speech', { type: 'sdk', name: 'speech', instance: speechGenerateServer.mcpServer, timeout: 5 * 60 })
  }

  if (hasAiMediaDomain) {
    mountMcpServer('voice-library', {
      type: 'sdk',
      name: 'voice-library',
      instance: new VoiceLibraryServer().mcpServer
    })
  }

  if (hasAiMediaDomain) {
    const voiceConversionServer = new VoiceConversionServer(cwd, { runtimeSessionId: session.id })
    mountMcpServer('voice-conversion', {
      type: 'sdk',
      name: 'voice-conversion',
      instance: voiceConversionServer.mcpServer
    })
  }

  if (hasAiMediaDomain) {
    const soundServer = new SoundServer({ runtimeSessionId: session.id, workspaceRoot: cwd })
    mountMcpServer('sound', {
      type: 'sdk',
      name: 'sound',
      instance: soundServer.mcpServer,
      longRunning: true,
      timeout: 35 * 60
    })
  }

  if (hasCutDomain) {
    const ffmpegMediaServer = new FfmpegMediaServer(cwd, session.accessible_paths || [])
    mountMcpServer('ffmpeg-media', {
      type: 'sdk',
      name: 'ffmpeg-media',
      instance: ffmpegMediaServer.mcpServer
    })
  }

  if (hasCutDomain) {
    mountMcpServer('vectcut-project', {
      type: 'sdk', name: 'vectcut-project',
      instance: new VectCutProjectServer(cwd, session.id).mcpServer,
      // 录屏按区间和倍速实时录，整条时间线录一遍可能十分钟以上；服务端按调用自己设上限，这里只管别提前掐断。
      longRunning: true, timeout: 26 * 60
    })
  }

  mountMcpServer('image-ocr', {
    type: 'sdk', name: 'image-ocr',
    instance: new ImageOcrServer(cwd, session.accessible_paths || []).mcpServer
  })

  mountMcpServer('image-contact-sheet', {
    type: 'sdk', name: 'image-contact-sheet',
    instance: new ImageContactSheetServer(cwd, session.accessible_paths || []).mcpServer
  })

  mountMcpServer('local-vision', {
    type: 'sdk', name: 'local-vision',
    instance: new LocalVisionServer(cwd, session.accessible_paths || []).mcpServer,
    longRunning: true, timeout: 6 * 60
  })
  // Image tools do not expose arbitrary Python execution.

  if (hasCutDomain) {
    mountMcpServer('caption-template', {
      type: 'sdk',
      name: 'caption-template',
      instance: new CaptionTemplateServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true,
      timeout: 31 * 60
    })
    mountMcpServer('text-animation', {
      type: 'sdk',
      name: 'text-animation',
      instance: new TextAnimationServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true,
      timeout: 31 * 60
    })
    mountMcpServer('flower-text', {
      type: 'sdk', name: 'flower-text',
      instance: new FlowerTextServer(cwd, session.id).mcpServer,
      longRunning: true, timeout: 6 * 60
    })
    mountMcpServer('text-template', {
      type: 'sdk', name: 'text-template',
      instance: new TextTemplateServer(cwd, session.id).mcpServer,
      longRunning: true, timeout: 6 * 60
    })
    mountMcpServer('media-animation', {
      type: 'sdk', name: 'media-animation',
      instance: new MediaAnimationServer(cwd, session.accessible_paths || []).mcpServer,
      longRunning: true, timeout: 26 * 60
    })
    mountMcpServer('video-effect', {
      type: 'sdk', name: 'video-effect',
      instance: new VideoEffectServer(cwd, session.accessible_paths || [], session.id).mcpServer,
      longRunning: true, timeout: 6 * 60
    })
    mountMcpServer('video-transition', {
      type: 'sdk', name: 'video-transition',
      instance: new VideoTransitionServer(cwd, session.accessible_paths || [], session.id).mcpServer,
      longRunning: true, timeout: 6 * 60
    })
    mountMcpServer('remocn', {
      type: 'sdk', name: 'remocn', instance: new RemocnServer().mcpServer, timeout: 70
    })
  }

  if (hasCutDomain) {
    const colorGradeServer = new ColorGradeServer(cwd)
    mountMcpServer('color-grade', {
      type: 'sdk',
      name: 'color-grade',
      instance: colorGradeServer.mcpServer
    })
  }

  if (hasCutDomain) {
    const draftManagementServer = new DraftManagementServer(cwd, session.id)
    mountMcpServer('draft-management', {
      type: 'sdk',
      name: 'draft-management',
      instance: draftManagementServer.mcpServer
    })
  }

  if (hasCutDomain) {
    const draftDownloadServer = new DraftDownloadServer()
    mountMcpServer('draft-download', {
      type: 'sdk',
      name: 'draft-download',
      instance: draftDownloadServer.mcpServer
    })
  }

  if (hasCutDomain) {
    const draftElementsServer = new DraftElementsServer(cwd, session.id)
    mountMcpServer('draft-elements', {
      type: 'sdk',
      name: 'draft-elements',
      instance: draftElementsServer.mcpServer
    })
  }

  if (hasCutDomain) {
    mountMcpServer('blender-local', {
      type: 'sdk',
      name: 'blender-local',
      instance: new BlenderLocalServer(cwd, { runtimeSessionId: session.id }).mcpServer,
      longRunning: true,
      timeout: BLENDER_MCP_TIMEOUT_SECONDS
    })
  }

  if (hasCutDomain) {
    mountMcpServer('audio-understand', {
      type: 'sdk',
      name: 'audio-understand',
      instance: new AudioUnderstandServer(cwd).mcpServer,
      longRunning: true,
      timeout: 50 * 60
    })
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
  }

  if (hasStoryDomain) {
    const storyboardEditorServer = new StoryboardEditorServer()
    mountMcpServer('storyboard-editor', {
      type: 'sdk',
      name: 'storyboard-editor',
      instance: storyboardEditorServer.mcpServer
    })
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
  }

  if (hasAuxiliaryDomain) {
    const systemServer = new SystemServer()
    mountMcpServer('system', { type: 'sdk', name: 'system', instance: systemServer.mcpServer })
    mountMcpServer('points-transactions', {
      type: 'sdk',
      name: 'points-transactions',
      instance: new PointsTransactionsServer().mcpServer
    })
  }

  if (hasSkillsDomain) {
    const skillsServer = new SkillsServer(session.agent_id, cwd)
    mountMcpServer('skills', { type: 'sdk', name: 'skills', instance: skillsServer.mcpServer })
  }

  let editingMemoryWorkspace: EditingMemoryWorkspace | undefined
  if (hasAuxiliaryDomain) {
    const workspace = await resolveEditingMemoryWorkspace(session).catch(() => null)
    if (workspace) {
      const server = new WorkspaceMemoryServer(async () => {
        const { sessionService } = await import('../../SessionService')
        const current = await sessionService.getSession(session.agent_id, session.id)
        const resolved = current && await resolveEditingMemoryWorkspace(current)
        return resolved?.key === workspace.key ? resolved : null
      })
      mountMcpServer('agent-memory', { type: 'sdk', name: 'agent-memory', instance: server.mcpServer })
      editingMemoryWorkspace = workspace
    }
  }

  if (autonomousEnabled && hasAuxiliaryDomain) {
    const sourceChannelId = await resolveSourceChannel(session.agent_id, session.id)
    const clawServer = new ClawServer(session.agent_id, sourceChannelId)
    mountMcpServer('claw', { type: 'sdk', name: 'claw', instance: clawServer.mcpServer })

  }

  if (isAssistant && hasAuxiliaryDomain) {
    const assistantServer = new AssistantServer()
    mountMcpServer('assistant', { type: 'sdk', name: 'assistant', instance: assistantServer.mcpServer })

    logger.debug('Cherry Assistant: injected assistant MCP server', {
      agentId: session.agent_id,
      totalMcpServers: Object.keys(options.mcpServers).length
    })
  }

  for (const serverKey of customMcpServerKeys) {
    if (serverKey === 'photo-search' || serverKey === 'figure-search' || serverKey === 'caption-template' || serverKey === 'text-animation' || serverKey === 'remocn') continue
  }

  return {
    mountedRuntimeMcpServers,
    editingMemoryWorkspace
  }
}
