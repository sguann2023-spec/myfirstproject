import path from 'node:path'

import { loggerService } from '@logger'
import type { AggregateServerEntry } from '@main/apiServer/utils/mcp'
import { setAggregateServerEntries } from '@main/apiServer/utils/mcp'
import { getDataPath } from '@main/utils'

const logger = loggerService.withContext('LocalAggregateMcpService')
const LOCAL_AGGREGATE_AGENT_ID = 'vectcut_claw_default'

let initializePromise: Promise<void> | null = null

function getLocalAggregateWorkspacePath(): string {
  return path.join(getDataPath(), 'local-mcp-workspace')
}

export async function initializeLocalAggregateMcpService(): Promise<void> {
  if (initializePromise) {
    return initializePromise
  }

  initializePromise = (async () => {
    const workspacePath = getLocalAggregateWorkspacePath()
    const [
      { default: AigcDetectServer },
      { default: AiLibraryServer },
      { default: FigureSearchServer },
      { default: FootageSearchServer },
      { default: AssistantServer },
      { default: AudioUnderstandServer },
      { default: BrowserServer },
      { default: CutWorkflowServer },
      { default: DigitalHumanServer },
      { default: DraftDownloadServer },
      { default: DraftElementsServer },
      { default: DraftManagementServer },
      { default: DraftRenderServer },
      { default: FfmpegMediaServer },
      { default: FileSystemServer },
      { default: FileUploadServer },
      { default: ImageGenerateServer },
      { default: ImageOcrServer },
      { default: ImageContactSheetServer },
      { default: LocalVisionServer },
      { default: ImageUnderstandServer },
      { default: KouboTemplateServer },
      { default: MaterialsServer },
      { default: MediaSearchServer },
      { default: PhotoSearchServer },
      { default: PointsTransactionsServer },
      { default: VideoPortraitMatteServer },
      { default: ScraptToolServer },
      { default: DouyinShopSearchServer },
      { default: SoundServer },
      { default: SocialCopywritingServer },
      { default: SkillsServer },
      { default: SpeechGenerateServer },
      { default: StockSearchServer },
      { default: StoryboardEditorServer },
      { default: SubtitleRecognitionServer },
      { default: SystemServer },
      { default: VideoGenerateServer },
      { default: VideoUnderstandServer },
      { default: VoiceConversionServer },
      { default: VoiceLibraryServer },
      { default: ClawServer },
      { default: ZhipuSearchServer },
      { default: ColorGradeServer },
      { default: CaptionTemplateServer },
      { default: TextAnimationServer },
      { default: FlowerTextServer },
      { default: TextTemplateServer },
      { default: MediaAnimationServer },
      { default: VideoEffectServer },
      { default: VideoTransitionServer },
      { default: RemocnServer },
      { default: VectCutProjectServer },
      { default: WxChannelsDownloadServer }
    ] = await Promise.all([
      import('@main/mcpServers/aigc-detect'),
      import('@main/mcpServers/ai-library'),
      import('@main/mcpServers/figure-search'),
      import('@main/mcpServers/footage-search'),
      import('@main/mcpServers/assistant'),
      import('@main/mcpServers/audio-understand'),
      import('@main/mcpServers/browser/server'),
      import('@main/mcpServers/cut-workflow'),
      import('@main/mcpServers/digital-human'),
      import('@main/mcpServers/draft-download'),
      import('@main/mcpServers/draft-elements'),
      import('@main/mcpServers/draft-management'),
      import('@main/mcpServers/draft-render'),
      import('@main/mcpServers/ffmpeg-media'),
      import('@main/mcpServers/filesystem'),
      import('@main/mcpServers/file-upload'),
      import('@main/mcpServers/image-generate'),
      import('@main/mcpServers/image-ocr'),
      import('@main/mcpServers/image-contact-sheet'),
      import('@main/mcpServers/local-vision'),
      import('@main/mcpServers/image-understand'),
      import('@main/mcpServers/koubo-template'),
      import('@main/mcpServers/materials'),
      import('@main/mcpServers/media-search'),
      import('@main/mcpServers/photo-search'),
      import('@main/mcpServers/points-transactions'),
      import('@main/mcpServers/video-portrait-matte'),
      import('@main/mcpServers/scrapt-tool'),
      import('@main/mcpServers/douyin-shop-search'),
      import('@main/mcpServers/sound'),
      import('@main/mcpServers/social-copywriting'),
      import('@main/mcpServers/skills'),
      import('@main/mcpServers/speech-generate'),
      import('@main/mcpServers/stock-search'),
      import('@main/mcpServers/storyboard-editor'),
      import('@main/mcpServers/subtitle-recognition'),
      import('@main/mcpServers/system'),
      import('@main/mcpServers/video-generate'),
      import('@main/mcpServers/video-understand'),
      import('@main/mcpServers/voice-conversion'),
      import('@main/mcpServers/voice-library'),
      import('@main/mcpServers/claw'),
      import('@main/mcpServers/zhipu-search'),
      import('@main/mcpServers/color-grade'),
      import('@main/mcpServers/caption-template'),
      import('@main/mcpServers/text-animation'),
      import('@main/mcpServers/flower-text'),
      import('@main/mcpServers/text-template'),
      import('@main/mcpServers/media-animation'),
      import('@main/mcpServers/video-effect'),
      import('@main/mcpServers/video-transition'),
      import('@main/mcpServers/remocn'),
      import('@main/mcpServers/vectcut-project'),
      import('@main/mcpServers/wx-channels-download')
    ])

    const imageGenerateServer = new ImageGenerateServer({ external: true })
    const videoGenerateServer = new VideoGenerateServer({ external: true })
    const soundServer = new SoundServer({ external: true })
    const videoUnderstandServer = new VideoUnderstandServer(workspacePath, { external: true })
    const draftRenderServer = new DraftRenderServer(workspacePath, { external: true })

    const entries: AggregateServerEntry[] = [
      {
        serverId: 'filesystem-server',
        serverName: 'filesystem-server',
        createInstance: () => new FileSystemServer(workspacePath).mcpServer
      },
      {
        serverId: 'materials',
        serverName: 'materials',
        createInstance: () => new MaterialsServer(workspacePath).mcpServer
      },
      {
        serverId: 'media-search',
        serverName: 'media-search',
        createInstance: () => new MediaSearchServer().mcpServer
      },
      {
        serverId: 'photo-search',
        serverName: 'photo-search',
        createInstance: () => new PhotoSearchServer().mcpServer
      },
      {
        serverId: 'stock-search',
        serverName: 'stock-search',
        createInstance: () => new StockSearchServer().mcpServer
      },
      {
        serverId: 'footage-search',
        serverName: 'footage-search',
        createInstance: () => new FootageSearchServer().mcpServer
      },
      {
        serverId: 'ai-library',
        serverName: 'ai-library',
        createInstance: () => new AiLibraryServer().mcpServer
      },
      {
        serverId: 'figure-search',
        serverName: 'figure-search',
        createInstance: () => new FigureSearchServer().mcpServer
      },
      {
        serverId: 'browser',
        serverName: 'browser',
        createInstance: () => new BrowserServer().mcpServer
      },
      {
        serverId: 'search',
        serverName: 'search',
        createInstance: () => new ZhipuSearchServer().mcpServer
      },
      {
        serverId: 'file-upload',
        serverName: 'file-upload',
        createInstance: () => new FileUploadServer().mcpServer
      },
      {
        serverId: 'image-understand',
        serverName: 'image-understand',
        createInstance: () => new ImageUnderstandServer(workspacePath).mcpServer
      },
      {
        serverId: 'aigc-detect',
        serverName: 'aigc-detect',
        createInstance: () => new AigcDetectServer(workspacePath).mcpServer
      },
      {
        serverId: 'image',
        serverName: 'image',
        createInstance: () => imageGenerateServer.createMcpServer()
      },
      {
        serverId: 'video',
        serverName: 'video',
        createInstance: () => videoGenerateServer.createMcpServer()
      },
      {
        serverId: 'speech',
        serverName: 'speech',
        timeoutMs: 5 * 60 * 1000,
        createInstance: () => new SpeechGenerateServer().mcpServer
      },
      {
        serverId: 'voice-library',
        serverName: 'voice-library',
        createInstance: () => new VoiceLibraryServer().mcpServer
      },
      {
        serverId: 'voice-conversion',
        serverName: 'voice-conversion',
        createInstance: () => new VoiceConversionServer(workspacePath, { external: true }).mcpServer
      },
      {
        serverId: 'scrapt',
        serverName: 'scrapt',
        createInstance: () => new ScraptToolServer().mcpServer
      },
      {
        serverId: 'wx-channels-download',
        serverName: 'wx-channels-download',
        timeoutMs: 10 * 60 * 1000,
        createInstance: () => new WxChannelsDownloadServer(workspacePath).mcpServer
      },
      {
        serverId: 'douyin-shop-search',
        serverName: 'douyin-shop-search',
        createInstance: () => new DouyinShopSearchServer().mcpServer
      },
      {
        serverId: 'sound',
        serverName: 'sound',
        legacyToolNames: {
          submit: 'mcp__vectcut__seedAudioSubmit',
          task_status: 'mcp__vectcut__seedAudioTaskStatus'
        },
        createInstance: () => soundServer.createMcpServer()
      },
      {
        serverId: 'ffmpeg-media',
        serverName: 'ffmpeg-media',
        createInstance: () => new FfmpegMediaServer(workspacePath).mcpServer
      },
      {
        serverId: 'image-ocr',
        serverName: 'image-ocr',
        createInstance: () => new ImageOcrServer(workspacePath).mcpServer
      },
      {
        serverId: 'image-contact-sheet',
        serverName: 'image-contact-sheet',
        createInstance: () => new ImageContactSheetServer(workspacePath).mcpServer
      },
      {
        serverId: 'local-vision',
        serverName: 'local-vision',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new LocalVisionServer(workspacePath).mcpServer
      },
      {
        serverId: 'color-grade',
        serverName: 'color-grade',
        createInstance: () => new ColorGradeServer(workspacePath).mcpServer
      },
      {
        serverId: 'caption-template',
        serverName: 'caption-template',
        timeoutMs: 31 * 60 * 1000,
        createInstance: () => new CaptionTemplateServer(workspacePath).mcpServer
      },
      {
        serverId: 'text-animation',
        serverName: 'text-animation',
        timeoutMs: 31 * 60 * 1000,
        createInstance: () => new TextAnimationServer(workspacePath).mcpServer
      },
      {
        serverId: 'flower-text',
        serverName: 'flower-text',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new FlowerTextServer(workspacePath).mcpServer
      },
      {
        serverId: 'text-template',
        serverName: 'text-template',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new TextTemplateServer(workspacePath).mcpServer
      },
      {
        serverId: 'media-animation',
        serverName: 'media-animation',
        timeoutMs: 26 * 60 * 1000,
        createInstance: () => new MediaAnimationServer(workspacePath).mcpServer
      },
      {
        serverId: 'video-effect',
        serverName: 'video-effect',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new VideoEffectServer(workspacePath).mcpServer
      },
      {
        serverId: 'video-transition',
        serverName: 'video-transition',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new VideoTransitionServer(workspacePath).mcpServer
      },
      {
        serverId: 'remocn',
        serverName: 'remocn',
        timeoutMs: 70_000,
        createInstance: () => new RemocnServer().mcpServer
      },
      {
        serverId: 'vectcut-project',
        serverName: 'vectcut-project',
        timeoutMs: 6 * 60 * 1000,
        createInstance: () => new VectCutProjectServer(workspacePath).mcpServer
      },
      {
        serverId: 'draft-management',
        serverName: 'draft-management',
        createInstance: () => new DraftManagementServer(workspacePath).mcpServer
      },
      {
        serverId: 'draft-render',
        serverName: 'draft-render',
        createInstance: () => draftRenderServer.createMcpServer()
      },
      {
        serverId: 'draft-download',
        serverName: 'draft-download',
        createInstance: () => new DraftDownloadServer().mcpServer
      },
      {
        serverId: 'draft-elements',
        serverName: 'draft-elements',
        createInstance: () => new DraftElementsServer(workspacePath).mcpServer
      },
      {
        serverId: 'audio-understand',
        serverName: 'audio-understand',
        createInstance: () => new AudioUnderstandServer(workspacePath, { external: true }).mcpServer
      },
      {
        serverId: 'subtitle-recognition',
        serverName: 'subtitle-recognition',
        createInstance: () => new SubtitleRecognitionServer(workspacePath, { external: true }).mcpServer
      },
      {
        serverId: 'video-portrait-matte',
        serverName: 'video-portrait-matte',
        createInstance: () => new VideoPortraitMatteServer({ external: true }).mcpServer
      },
      {
        serverId: 'storyboard-editor',
        serverName: 'storyboard-editor',
        createInstance: () => new StoryboardEditorServer().mcpServer
      },
      {
        serverId: 'video-understand',
        serverName: 'video-understand',
        createInstance: () => videoUnderstandServer.createMcpServer()
      },
      {
        serverId: 'cut-workflow',
        serverName: 'cut-workflow',
        createInstance: () => new CutWorkflowServer(workspacePath).mcpServer
      },
      {
        serverId: 'copylab',
        serverName: 'copylab',
        createInstance: () => new SocialCopywritingServer().mcpServer
      },
      {
        serverId: 'digital-human',
        serverName: 'digital-human',
        createInstance: () => new DigitalHumanServer({ external: true }).mcpServer
      },
      {
        serverId: 'koubo-template',
        serverName: 'koubo-template',
        createInstance: () => new KouboTemplateServer({ external: true }).mcpServer
      },
      {
        serverId: 'system',
        serverName: 'system',
        createInstance: () => new SystemServer().mcpServer
      },
      {
        serverId: 'points-transactions',
        serverName: 'points-transactions',
        createInstance: () => new PointsTransactionsServer().mcpServer
      },
      {
        serverId: 'skills',
        serverName: 'skills',
        createInstance: () => new SkillsServer(LOCAL_AGGREGATE_AGENT_ID, workspacePath).mcpServer
      },
      {
        serverId: 'claw',
        serverName: 'claw',
        createInstance: () => new ClawServer(LOCAL_AGGREGATE_AGENT_ID).mcpServer
      },
      {
        serverId: 'assistant',
        serverName: 'assistant',
        createInstance: () => new AssistantServer().mcpServer
      }
    ]

    setAggregateServerEntries(entries)
    logger.info('Initialized local aggregate MCP entries', { count: entries.length })
  })().catch((error) => {
    initializePromise = null
    logger.error('Failed to initialize local aggregate MCP entries', error as Error)
    throw error
  })

  return initializePromise
}
