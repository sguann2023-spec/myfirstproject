import { syncLegacyArtifacts } from '../../../artifactLegacySync'
import { insertAgentAtFront } from '../../database/repositories/servicePersistence'
import { modelsService } from '@main/apiServer/services/models'
import { normalizeDirectPresetAddRequest } from './presetAddRequest'
import { normalizeDirectAudioAddRequest } from './audioAddRequest'
import { normalizeDirectImageAddRequest } from './imageAddRequest'
import { normalizeDirectAiVideoRequest } from './aiVideoRequest'
import { buildDirectAiVideoErrorAssistantText } from './aiVideoError'
import { normalizeDirectImageGenerateRequest } from './imageGenerateRequest'
import {
  buildDirectDigitalHumanPackagingArgs,
  buildPackagedDraftExportArgs,
  isDirectDigitalHumanResponseComplete,
  mapDirectRequestStageProgress,
  normalizeDirectDigitalHumanRequest
} from './digitalHumanRequest'
import DraftDownloadServer from '@main/mcpServers/draft-download'
import DraftElementsServer from '@main/mcpServers/draft-elements'
import DraftManagementServer from '@main/mcpServers/draft-management'
import DigitalHumanServer from '@main/mcpServers/digital-human'
import KouboTemplateServer from '@main/mcpServers/koubo-template'
import SoundServer from '@main/mcpServers/sound'
import SpeechGenerateServer from '@main/mcpServers/speech-generate'
import ImageGenerateServer from '@main/mcpServers/image-generate'
import VideoGenerateServer from '@main/mcpServers/video-generate'
import VoiceConversionServer from '@main/mcpServers/voice-conversion'
import SocialCopywritingServer from '@main/mcpServers/social-copywriting'
import SubtitleRecognitionServer from '@main/mcpServers/subtitle-recognition'
import VideoUnderstandServer from '@main/mcpServers/video-understand'
import { buildVideoUnderstandBlocks, normalizeVideoUnderstandRequest, parseVideoUnderstandResult } from '../../../../../shared/videoUnderstand'
import { loggerService } from '@logger'
import { editingMemoryStore, resolveEditingMemoryWorkspace } from '@main/services/EditingMemoryService'
import { getDataPath } from '@main/utils'
import { t } from '@main/utils/locales'
import { IpcChannel } from '@shared/IpcChannel'
import { isMarkdownArtifactId } from '../../../../../shared/markdownArtifactLinks'
import { validateTextStyleRanges } from '../../../../../shared/textTypography'
import { normalizeTextEffectParams } from '../../../../../shared/textEffects'
import { normalizeSeedAudioSubmissionRequestPayload } from '../../../../../shared/seedAudioRequest'
import { buildReversePromptBlocks, normalizeReversePromptRequest, parseReversePromptResult } from '../../../../../shared/reversePrompt'
import { buildSubtitleRecognitionBlocks, normalizeSubtitleRecognitionRequest, parseSubtitleRecognitionResult } from '../../../../../shared/subtitleRecognition'
import { sql } from 'drizzle-orm'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { EOL } from 'node:os'
import path from 'node:path'
import { z } from 'zod'

import { windowService } from '../../../WindowService'
import { agentsTable } from '../../database/schema'
import { persistDirectRequestExchange } from './directRequestPersistence'
import { agentTurnRepository } from '../../database/repositories/agentTurnRepository'
import { allocateAgentInvocationIds } from '../agent-invocation-ids'
import { sessionService } from '../SessionService'
import { channelService } from '../ChannelService'
import { isTokenTelemetry, type SessionTokenStatsSnapshot } from '@shared/tokenTelemetry'
import { getWorkspaceActivityPaths, isWorkspaceRunning, workspaceActivity, workspacePathsOverlap } from '../workspaceRename'
import { CHERRY_CLAW_AGENT_ID } from '../builtin/BuiltinAgentIds'
import { conversationSegmentService } from '../claudecode/session-architecture/ConversationSegmentService'
import { sessionStreamBus, type SessionStreamChunk } from './SessionStreamBus'
import { activateWechatDesktopSession, createWechatDesktopRelay, validateWechatDesktopSession } from './wechatDesktopRelay'

const activeSubscriptions = new Map<string, () => void>()
const activeAbortControllers = new Map<string, { controller: AbortController; requestId: string }>()
const pendingHistoryWrites = new Set<string>()
let pendingSessionRequests = 0

export function hasPendingDesktopSessionWork(): boolean {
  return pendingSessionRequests > 0 || activeAbortControllers.size > 0 || pendingHistoryWrites.size > 0
}

const cancelledRequestIds = new Set<string>()
let sessionStreamIpcRegistered = false
let sessionMessageServicePromise: Promise<import('../SessionMessageService').SessionMessageService | null> | null = null
let channelMessageHandlerPromise: Promise<import('./ChannelMessageHandler').ChannelMessageHandler | null> | null = null
let agentServicePromise: Promise<import('../AgentService').AgentService | null> | null = null
const providerModelIdCache = new Map<string, string>()
const logger = loggerService.withContext('SessionStreamIpc')
const DEFAULT_RUNTIME_AGENT_ID = CHERRY_CLAW_AGENT_ID
const SESSION_MESSAGE_START_RETRY_LIMIT = 10
const SESSION_MESSAGE_START_RETRY_BASE_DELAY_MS = 800
const SESSION_MESSAGE_START_TIMEOUT_MS = 15_000
const DIRECT_DRAFT_SYSTEM_PROMPT_VERSION = 'draft-request-v1'
const DIRECT_DRAFT_SYSTEM_PROMPT_HASH = 'draft-request'

export type EditingMemoryResponse =
  | { ok: true; snapshot: { updatedAt: string | null; text: string } | null }
  | { ok: false; error: string }

export type EditingMemorySaveError = 'untrusted' | 'invalid' | 'unavailable' | 'failed'
export type EditingMemorySaveResponse = { ok: true; changed: boolean } | { ok: false; error: EditingMemorySaveError }

type DirectDraftRequestPayload = {
  sessionId: string
  agent_id?: string
  requestId?: string
  createdAt?: number
  userMessageId?: string
  assistantMessageId?: string
  userContent?: string
  model?: string
  reversePromptRequest?: { shareText?: string }
  videoUnderstandRequest?: { videoUrls?: string[]; prompt?: string }
  subtitleRecognitionRequest?: { url?: string; effectMode?: string; maxSentenceLength?: number; content?: string; language?: string }
  audioAddRequest?: Record<string, unknown>
  imageAddRequest?: Record<string, unknown>
  seedAudioRequest?: Record<string, unknown>
  voiceConversionRequest?: Record<string, unknown>
  aiVideoRequest?: Record<string, unknown>
  imageGenerateRequest?: Record<string, unknown>
  digitalHumanRequest?: Record<string, unknown>
  draftRequest?: {
    action?: 'create'
    width?: number
    height?: number
    name?: string
    cover?: string
  }
  draftDownloadRequest?: {
    draftId?: string
    draftName?: string
    cover?: string
    drafts?: Array<{
      draftId?: string
      draftName?: string
      cover?: string
    }>
  }
  draftExportRequest?: {
    draftId?: string
    draftName?: string
    cover?: string
    drafts?: Array<{
      draftId?: string
      draftName?: string
      cover?: string
    }>
  }
  draftModifyRequest?: {
    draftId?: string
    draft_id?: string
    name?: string
    cover?: string
  }
  textAddRequest?: {
    draftId?: string
    draft_id?: string
    text?: string
    start?: number
    end?: number
    font?: string
    font_color?: string
    fontColor?: string
    font_size?: number
    fontSize?: number
    textStyles?: Array<Record<string, unknown>>
    text_styles?: Array<Record<string, unknown>>
    font_alpha?: number
    border_alpha?: number
    border_color?: string
    border_width?: number
    background_color?: string
    background_style?: number
    background_alpha?: number
    background_round_radius?: number
    background_height?: number
    background_width?: number
    background_vertical_offset?: number
    background_horizontal_offset?: number
    shadow_enabled?: boolean
    shadow_alpha?: number
    shadow_angle?: number
    shadow_color?: string
    shadow_distance?: number
    shadow_smoothing?: number
    effect_effect_id?: string
    intro_animation?: string
    intro_duration?: number
    outro_animation?: string
    outro_duration?: number
    loop_animation?: string
    loop_duration?: number
    letter_spacing?: number
    letterSpacing?: number
    line_spacing?: number
    lineSpacing?: number
    bold?: boolean
    italic?: boolean
    underline?: boolean
    vertical?: boolean
    align?: number
    scale_x?: number
    scaleX?: number
    scale_y?: number
    scaleY?: number
    transform_x_px?: number
    transformXPx?: number
    transform_y_px?: number
    transformYPx?: number
    fixed_width_px?: number
    fixedWidthPx?: number
    fixed_height_px?: number
    fixedHeightPx?: number
    rotation?: number
    track_name?: string
    trackName?: string
    relative_index?: number
    relativeIndex?: number
  }
  presetAddRequest?: {
    draftId?: string
    draft_id?: string
    presetId?: string
    preset_id?: string
    replacements?: Array<Record<string, unknown>>
    targetStart?: number
    target_start?: number
    start?: number
    end?: number
    transform_x?: number
    transformX?: number
    transform_y?: number
    transformY?: number
    transform_x_px?: number
    transformXPx?: number
    transform_y_px?: number
    transformYPx?: number
    rotation?: number
    scale_x?: number
    scaleX?: number
    scale_y?: number
    scaleY?: number
    width?: number
    height?: number
    trackName?: string
    track_name?: string
    relativeIndex?: number
    relative_index?: number
    intro_animation?: string
    intro_animation_duration?: number
    outro_animation?: string
    outro_animation_duration?: number
    transition?: string
    transition_duration?: number
  }
  speechRequest?: {
    text?: string
    provider?: string
    model?: string
    voiceId?: string
    voice_id?: string
    speechSpeed?: number
    speech_speed?: number
    draftId?: string
    draft_id?: string
    onlyTts?: boolean
    only_tts?: boolean
    start?: number
    end?: number
    volume?: number
    targetStart?: number
    target_start?: number
    speed?: number
    trackName?: string
    track_name?: string
    effectType?: string
    effect_type?: string
    effectParams?: number[]
    effect_params?: number[]
    width?: number
    height?: number
    fadeInDuration?: number
    fade_in_duration?: number
    fadeOutDuration?: number
    fade_out_duration?: number
    licenseKey?: string
    license_key?: string
  }
  draftInspectRequest?: {
    requestId?: string
    draftId?: string
    draft_id?: string
    requirement?: string
    inspectRequirement?: string
    query?: string
  }
}

function parseDraftResultText(result: any): Record<string, any> {
  const text = Array.isArray(result?.content)
    ? result.content
      .filter((item: any) => item?.type === 'text' && typeof item?.text === 'string')
      .map((item: any) => item.text)
      .join('\n')
      .trim()
    : ''
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { rawText: text }
  }
}

// MCP may resolve with isError and a plain-text error instead of rejecting the call.
function parseDraftMutationResult(result: any, action: string): Record<string, any> {
  const response = parseDraftResultText(result)
  const detail = String(response?.rawText || response?.error || '')
  if (/invalid_grant|no refresh token found/i.test(detail)) {
    throw new Error('登录已失效，请重新登录后重试。')
  }
  if (result?.isError || response?.rawText || typeof response?.success !== 'boolean') {
    throw new Error(`${action}失败，未收到有效的执行结果。请检查草稿后重试。`)
  }
  if (response.success && !response.error && !response.error_code) return response
  return { ...response, success: false }
}

async function callDraftManagementTool(toolName: string, args: Record<string, unknown>, runtimeSessionId?: string) {
  const server = new DraftManagementServer(getDefaultAgentWorkspacePath(DEFAULT_RUNTIME_AGENT_ID), runtimeSessionId, { previewOnSuccessOnly: true })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Draft management server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callDraftDownloadTool(toolName: string, args: Record<string, unknown>) {
  const server = new DraftDownloadServer()
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Draft download server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callDraftElementsTool(toolName: string, args: Record<string, unknown>, runtimeSessionId?: string) {
  const server = new DraftElementsServer(undefined, runtimeSessionId, { previewOnSuccessOnly: true })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Draft elements server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callSpeechTool(toolName: string, args: Record<string, unknown>, runtimeSessionId?: string, workspaceRoot?: string) {
  const server = new SpeechGenerateServer(runtimeSessionId, workspaceRoot)
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Speech server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callSeedAudioTool(toolName: string, args: Record<string, unknown>, runtimeSessionId?: string, workspaceRoot?: string) {
  const server = new SoundServer({ runtimeSessionId, workspaceRoot })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Seed audio server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callVoiceConversionTool(toolName: string, args: Record<string, unknown>, workspacePath?: string, runtimeSessionId?: string) {
  const server = new VoiceConversionServer(workspacePath, { runtimeSessionId })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Voice conversion server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callVideoTool(toolName: string, args: Record<string, unknown>, runtimeSessionId?: string, workspaceRoot?: string) {
  const server = new VideoGenerateServer({ runtimeSessionId, workspaceRoot })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Video server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    {}
  )
}

async function callImageGenerateTool(toolName: string, args: Record<string, unknown>, extra?: Record<string, unknown>, runtimeSessionId?: string, workspaceRoot?: string) {
  const server = new ImageGenerateServer({ runtimeSessionId, workspaceRoot })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Image server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    extra || {}
  )
}

function createDirectToolProgressExtra(callId: string, stageStart: number, stageEnd: number) {
  return {
    requestId: callId,
    _meta: { progressToken: callId },
    sendNotification: async (notification: {
      params?: {
        progress?: number
        total?: number
      }
    }) => {
      const progress = mapDirectRequestStageProgress(
        Number(notification?.params?.progress || 0),
        Number(notification?.params?.total || 100),
        stageStart,
        stageEnd
      )
      const percent = Math.max(1, Math.min(99, Math.round(progress * 100)))
      windowService.getMainWindow()?.webContents.send(IpcChannel.Mcp_Progress, {
        callId,
        progress,
        message: `${percent}%`
      })
    }
  }
}

async function callDigitalHumanTool(
  toolName: string,
  args: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  runtimeSessionId?: string,
  workspaceRoot?: string
) {
  const server = new DigitalHumanServer({ runtimeSessionId, workspaceRoot })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Digital human server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    extra
  )
}

async function callKouboTemplateTool(
  toolName: string,
  args: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  runtimeSessionId?: string
) {
  const server = new KouboTemplateServer({ runtimeSessionId })
  const handlers = (server.mcpServer.server as any)?._requestHandlers
  const callToolHandler = handlers?.get('tools/call')
  if (typeof callToolHandler !== 'function') {
    throw new Error('Koubo template server did not register tools/call handler')
  }
  return callToolHandler(
    {
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args
      }
    },
    extra
  )
}

function normalizeDirectDraftDimension(value: unknown): number | undefined {
  const numericValue = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numericValue) || numericValue <= 0) return undefined
  return Math.trunc(numericValue)
}

function getDirectDraftOrientation(width?: number, height?: number): string {
  if (!width || !height) return ''
  if (width === height) return '方屏'
  return height > width ? '竖屏' : '横屏'
}

function buildDirectDraftAssistantText(input: {
  action: 'create'
  width?: number
  height?: number
  name?: string
  cover?: string
  toolResponse: Record<string, any>
}): string {
  const { width, height, name, cover, toolResponse } = input
  const output = toolResponse?.output && typeof toolResponse.output === 'object' ? toolResponse.output : {}
  const draftId = String(output?.draft_id || '').trim()
  const orientation = getDirectDraftOrientation(width, height)
  const resolutionText = width && height
    ? `${width} × ${height}${orientation ? `（${orientation}）` : ''}`
    : ''

  return [
    '草稿已创建成功！',
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    name ? `- 草稿名：${name}` : '',
    resolutionText ? `- 分辨率：${resolutionText}` : '',
    cover ? '- 封面图：已设置' : '',
    '',
    '你可以继续往这个草稿中添加视频、图片、文字、音频等素材。需要我帮你做些什么吗？'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectDraftAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
}) {
  const { assistantMessageId, modelId, toolCallId, toolArgs, toolResponse, assistantText, createdAtIso } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-management__create_draft',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-management__create_draft',
            name: 'mcp__vectcut__draft-management__create_draft',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      modelId,
      content: assistantText
    }
  ]
}

function normalizeDirectDraftDownloadItem(input: Record<string, unknown>, index?: number) {
  const draftIdRaw = typeof input?.draftId === 'string' ? input.draftId : input?.draft_id
  const draftNameRaw = typeof input?.draftName === 'string' ? input.draftName : input?.draft_name
  const coverRaw = typeof input?.cover === 'string' ? input.cover : undefined
  const draftId = typeof draftIdRaw === 'string' ? draftIdRaw.trim() : ''
  if (!draftId) {
    const suffix = typeof index === 'number' ? ` at drafts[${index}]` : ''
    throw new Error(`draftId is required for draft download request${suffix}`)
  }
  const draftName = typeof draftNameRaw === 'string' && draftNameRaw.trim() ? draftNameRaw.trim() : draftId
  const cover = typeof coverRaw === 'string' && coverRaw.trim() ? coverRaw.trim() : undefined
  return {
    draftId,
    draftName,
    ...(cover ? { cover } : {})
  }
}

function normalizeDirectDraftDownloadRequest(input: Record<string, unknown> = {}) {
  const drafts = Array.isArray(input?.drafts) && input.drafts.length > 0
    ? input.drafts.map((item, index) => normalizeDirectDraftDownloadItem(item as Record<string, unknown>, index))
    : [normalizeDirectDraftDownloadItem(input)];
  return {
    drafts
  }
}

function normalizeDirectDraftExportRequest(input: Record<string, unknown> = {}) {
  return normalizeDirectDraftDownloadRequest(input)
}

function normalizeDirectDraftModifyRequest(input: Record<string, unknown> = {}) {
  const draftIdRaw = typeof input?.draftId === 'string' ? input.draftId : input?.draft_id
  const nameRaw = typeof input?.name === 'string' ? input.name : ''
  const coverRaw = typeof input?.cover === 'string' ? input.cover : ''
  const draftId = typeof draftIdRaw === 'string' ? draftIdRaw.trim() : ''
  if (!draftId) {
    throw new Error('draftId is required for draft modify request')
  }
  const name = typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : undefined
  const cover = typeof coverRaw === 'string' && coverRaw.trim() ? coverRaw.trim() : undefined
  return {
    draftId,
    ...(name ? { name } : {}),
    ...(cover ? { cover } : {})
  }
}

function normalizeDirectTextAddRequest(input: Record<string, unknown> = {}, fallbackText = '') {
  const draftIdRaw = typeof input?.draftId === 'string' ? input.draftId : input?.draft_id
  const draftId = typeof draftIdRaw === 'string' ? draftIdRaw.trim() : ''
  if (!draftId) {
    throw new Error('draftId is required for text add request')
  }

  const textRaw = typeof input?.text === 'string' ? input.text : fallbackText
  const text = String(textRaw || '')
  if (!text.trim()) {
    throw new Error('text is required for text add request')
  }
  const textStyles = validateTextStyleRanges(text, input?.text_styles ?? input?.textStyles)

  const startValue = typeof input?.start === 'number' ? input.start : Number(input?.start)
  const normalizedStart = Number.isFinite(startValue) ? Number(startValue) : 0
  const endValue = typeof input?.end === 'number' ? input.end : Number(input?.end)
  const normalizedEnd = Number.isFinite(endValue) && Number(endValue) > normalizedStart
    ? Number(endValue)
    : normalizedStart + 3
  const font = typeof input?.font === 'string' && input.font.trim() ? input.font.trim() : undefined
  const fontColorRaw = typeof input?.font_color === 'string'
    ? input.font_color
    : (typeof input?.fontColor === 'string' ? input.fontColor : '')
  const fontColor = typeof fontColorRaw === 'string' && fontColorRaw.trim() ? fontColorRaw.trim() : undefined
  const fontSizeRaw = Number(input?.font_size ?? input?.fontSize)
  const fontSize = Number.isFinite(fontSizeRaw) && fontSizeRaw > 0 ? fontSizeRaw : undefined
  const letterSpacingRaw = Number(input?.letter_spacing ?? input?.letterSpacing)
  const letterSpacing = Number.isFinite(letterSpacingRaw) ? letterSpacingRaw : undefined
  const lineSpacingRaw = Number(input?.line_spacing ?? input?.lineSpacing)
  const lineSpacing = Number.isFinite(lineSpacingRaw) ? lineSpacingRaw : undefined
  const bold = typeof input?.bold === 'boolean' ? input.bold : undefined
  const italic = typeof input?.italic === 'boolean' ? input.italic : undefined
  const underline = typeof input?.underline === 'boolean' ? input.underline : undefined
  const vertical = typeof input?.vertical === 'boolean' ? input.vertical : undefined
  const alignRaw = Number(input?.align)
  const align = Number.isInteger(alignRaw) ? alignRaw : undefined
  const scaleXRaw = Number(input?.scale_x ?? input?.scaleX)
  const scaleX = Number.isFinite(scaleXRaw) ? scaleXRaw : undefined
  const scaleYRaw = Number(input?.scale_y ?? input?.scaleY)
  const scaleY = Number.isFinite(scaleYRaw) ? scaleYRaw : undefined
  const transformXPxRaw = Number(input?.transform_x_px ?? input?.transformXPx)
  const transformXPx = Number.isFinite(transformXPxRaw) ? transformXPxRaw : undefined
  const transformYPxRaw = Number(input?.transform_y_px ?? input?.transformYPx)
  const transformYPx = Number.isFinite(transformYPxRaw) ? transformYPxRaw : undefined
  const fixedWidthPxRaw = Number(input?.fixed_width_px ?? input?.fixedWidthPx ?? input?.fixed_width ?? input?.fixedWidth)
  const fixedWidthPx = Number.isFinite(fixedWidthPxRaw) ? fixedWidthPxRaw : undefined
  const fixedHeightPxRaw = Number(input?.fixed_height_px ?? input?.fixedHeightPx ?? input?.fixed_height ?? input?.fixedHeight)
  const fixedHeightPx = Number.isFinite(fixedHeightPxRaw) ? fixedHeightPxRaw : undefined
  const rotationRaw = Number(input?.rotation)
  const rotation = Number.isFinite(rotationRaw) ? rotationRaw : undefined
  const trackNameRaw = typeof input?.track_name === 'string'
    ? input.track_name
    : (typeof input?.trackName === 'string' ? input.trackName : '')
  const trackName = typeof trackNameRaw === 'string' && trackNameRaw.trim() ? trackNameRaw.trim() : undefined
  const relativeIndex = Number(input?.relative_index ?? input?.relativeIndex)

  return {
    draft_id: draftId,
    text,
    start: normalizedStart,
    end: normalizedEnd,
    ...(font ? { font } : {}),
    ...(fontColor ? { font_color: fontColor } : {}),
    ...(fontSize ? { font_size: fontSize } : {}),
    ...(textStyles.length ? { text_styles: textStyles } : {}),
    ...normalizeTextEffectParams(input),
    ...(typeof letterSpacing === 'number' ? { letter_spacing: letterSpacing } : {}),
    ...(typeof lineSpacing === 'number' ? { line_spacing: lineSpacing } : {}),
    ...(typeof bold === 'boolean' ? { bold } : {}),
    ...(typeof italic === 'boolean' ? { italic } : {}),
    ...(typeof underline === 'boolean' ? { underline } : {}),
    ...(typeof vertical === 'boolean' ? { vertical } : {}),
    ...(typeof align === 'number' ? { align } : {}),
    ...(typeof scaleX === 'number' ? { scale_x: scaleX } : {}),
    ...(typeof scaleY === 'number' ? { scale_y: scaleY } : {}),
    ...(typeof transformXPx === 'number' ? { transform_x_px: transformXPx } : {}),
    ...(typeof transformYPx === 'number' ? { transform_y_px: transformYPx } : {}),
    ...(typeof fixedWidthPx === 'number' ? { fixed_width_px: fixedWidthPx } : {}),
    ...(typeof fixedHeightPx === 'number' ? { fixed_height_px: fixedHeightPx } : {}),
    ...(typeof rotation === 'number' ? { rotation } : {}),
    ...(trackName ? { track_name: trackName } : {}),
    ...(Number.isInteger(relativeIndex) ? { relative_index: relativeIndex } : {}),
  }
}

function normalizeDirectSpeechRequest(input: Record<string, unknown> = {}, fallbackText = '') {
  const textRaw = typeof input?.text === 'string' ? input.text : fallbackText
  const text = String(textRaw || '').trim()
  if (!text) {
    throw new Error('text is required for speech request')
  }

  const provider = typeof input?.provider === 'string' && input.provider.trim() ? input.provider.trim() : undefined
  const model = typeof input?.model === 'string' && input.model.trim() ? input.model.trim() : undefined
  const voiceIdRaw = typeof input?.voiceId === 'string' ? input.voiceId : input?.voice_id
  const voiceId = typeof voiceIdRaw === 'string' && voiceIdRaw.trim() ? voiceIdRaw.trim() : undefined
  const draftIdRaw = typeof input?.draftId === 'string' ? input.draftId : input?.draft_id
  const draftId = typeof draftIdRaw === 'string' && draftIdRaw.trim() ? draftIdRaw.trim() : undefined
  const trackNameRaw = typeof input?.trackName === 'string' ? input.trackName : input?.track_name
  const trackName = typeof trackNameRaw === 'string' && trackNameRaw.trim() ? trackNameRaw.trim() : undefined
  const effectTypeRaw = typeof input?.effectType === 'string' ? input.effectType : input?.effect_type
  const effectType = typeof effectTypeRaw === 'string' && effectTypeRaw.trim() ? effectTypeRaw.trim() : undefined
  const licenseKeyRaw = typeof input?.licenseKey === 'string' ? input.licenseKey : input?.license_key
  const licenseKey = typeof licenseKeyRaw === 'string' && licenseKeyRaw.trim() ? licenseKeyRaw.trim() : undefined
  const effectParamsRaw = Array.isArray(input?.effectParams)
    ? input.effectParams
    : (Array.isArray(input?.effect_params) ? input.effect_params : null)
  const optionalParams: Record<string, unknown> = {}
  const numberFields: Array<[string, unknown]> = [
    ['speech_speed', input?.speech_speed ?? input?.speechSpeed],
    ['start', input?.start],
    ['end', input?.end],
    ['volume', input?.volume],
    ['target_start', input?.target_start ?? input?.targetStart],
    ['speed', input?.speed],
    ['width', input?.width],
    ['height', input?.height],
    ['fade_in_duration', input?.fade_in_duration ?? input?.fadeInDuration],
    ['fade_out_duration', input?.fade_out_duration ?? input?.fadeOutDuration]
  ]

  numberFields.forEach(([key, value]) => {
    if (value === null || value === undefined || value === '') return
    const normalized = Number(value)
    if (Number.isFinite(normalized)) optionalParams[key] = normalized
  })

  if (effectParamsRaw) {
    const effectParams = effectParamsRaw.map((item) => Number(item)).filter((item) => Number.isFinite(item))
    if (effectParams.length) optionalParams.effect_params = effectParams
  }

  return {
    text,
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(voiceId ? { voice_id: voiceId } : {}),
    ...(draftId ? { draft_id: draftId } : {}),
    ...(trackName ? { track_name: trackName } : {}),
    ...(effectType ? { effect_type: effectType } : {}),
    ...(licenseKey ? { license_key: licenseKey } : {}),
    ...(typeof input?.only_tts === 'boolean'
      ? { only_tts: input.only_tts }
      : (typeof input?.onlyTts === 'boolean' ? { only_tts: input.onlyTts } : {})),
    ...optionalParams
  }
}

function normalizeDirectVoiceConversionRequest(input: Record<string, unknown> = {}) {
  const audioUrlRaw = typeof input?.audioUrl === 'string' ? input.audioUrl : input?.audio_url
  const videoUrlRaw = typeof input?.videoUrl === 'string' ? input.videoUrl : input?.video_url
  const voiceIdRaw = typeof input?.voiceId === 'string' ? input.voiceId : input?.voice_id
  const audioUrl = typeof audioUrlRaw === 'string' && audioUrlRaw.trim() ? audioUrlRaw.trim() : undefined
  const videoUrl = typeof videoUrlRaw === 'string' && videoUrlRaw.trim() ? videoUrlRaw.trim() : undefined
  const voiceId = typeof voiceIdRaw === 'string' && voiceIdRaw.trim() ? voiceIdRaw.trim() : undefined

  if (!audioUrl && !videoUrl) {
    throw new Error('audio_url or video_url is required for voice conversion request')
  }
  if (!voiceId) {
    throw new Error('voice_id is required for voice conversion request')
  }

  return {
    ...(videoUrl ? { video_url: videoUrl } : { audio_url: audioUrl }),
    voice_id: voiceId
  }
}

function buildDirectDraftDownloadAssistantText(input: {
  drafts: Array<{
    draftId: string
    draftName?: string
  }>
}): string {
  const drafts = Array.isArray(input?.drafts) ? input.drafts : []
  return [
    '草稿下载任务已提交成功！',
    '',
    ...drafts.map((item, index) => {
      const draftId = String(item?.draftId || '').trim()
      const draftName = String(item?.draftName || '').trim()
      const primaryText = draftName && draftName !== draftId ? `${draftName}（${draftId}）` : draftId
      return `- 草稿${index + 1}：${primaryText}`
    }),
    '',
    `共 ${drafts.length} 个草稿已加入下载队列，下载完成后会自动打开剪映，您可以在剪映里继续编辑。`
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectPresetAddAssistantText(input: { draftId?: string; presetId?: string }): string {
  const draftId = String(input?.draftId || '').trim()
  const presetId = String(input?.presetId || '').trim()
  return [
    '预设添加任务已提交成功！',
    '',
    draftId ? `- 草稿ID：${draftId}` : '',
    presetId ? `- 预设ID：${presetId}` : '',
    '',
    '请稍候，预设会添加到目标草稿中。'
  ].filter(Boolean).join(EOL)
}

function buildDirectAudioAddAssistantText(input: { draftId?: string; audioUrl?: string; musicId?: string }): string {
  const draftId = String(input?.draftId || '').trim()
  const audioName = path.basename(String(input?.audioUrl || '').trim())
  const musicId = String(input?.musicId || '').trim()
  return [
    '音频添加任务已提交成功！',
    '',
    draftId ? `- 草稿ID：${draftId}` : '',
    audioName ? `- 音频文件：${audioName}` : '',
    musicId ? `- 素材ID：${musicId}` : '',
    '',
    '请稍候，音频会添加到目标草稿中。'
  ].filter(Boolean).join(EOL)
}

function buildDirectImageAddAssistantText(input: { draftId?: string; imageUrl?: string }): string {
  const draftId = String(input?.draftId || '').trim()
  const imageName = path.basename(String(input?.imageUrl || '').trim())
  return [
    '图片添加任务已提交成功！',
    '',
    draftId ? `- 草稿ID：${draftId}` : '',
    imageName ? `- 图片文件：${imageName}` : '',
    '',
    '请稍候，图片会添加到目标草稿中。'
  ].filter(Boolean).join(EOL)
}

function buildDirectImageAddErrorAssistantText(input: { draftId?: string; imageUrl?: string; errorCode?: string }): string {
  const draftId = String(input?.draftId || '').trim()
  const imageName = path.basename(String(input?.imageUrl || '').trim())
  const errorCode = String(input?.errorCode || '').trim()
  const errorHint = (() => {
    switch (errorCode) {
      case 'SEGMENT_OVERLAP':
        return '当前图片和草稿里已有片段发生了轨道冲突。可以调整开始/结束时间，或者换一个不同的视频轨道再试。'
      case 'MISSING_REQUIRED_PARAM':
        return '请求缺少必要参数。请确认草稿和图片文件都已选择，并设置了结束时间。'
      case 'DRAFT_NOT_FOUND':
        return '目标草稿不存在，或者当前环境拿不到这个草稿。请重新选择草稿后再试。'
      case 'INVALID_PARAMETER':
        return '请求参数不合法。请检查时间线、缩放、位置等设置。'
      default:
        return '图片添加失败，请稍后重试，或调整图片/时间线设置后再发送。'
    }
  })()
  return [
    '图片添加失败。',
    '',
    draftId ? `- 草稿ID：${draftId}` : '',
    imageName ? `- 图片文件：${imageName}` : '',
    errorCode ? `- 错误码：${errorCode}` : '',
    '',
    errorHint
  ].filter(Boolean).join(EOL)
}

function buildDirectAudioAddErrorAssistantText(input: {
  draftId?: string
  audioUrl?: string
  musicId?: string
  errorCode?: string
}): string {
  const draftId = String(input?.draftId || '').trim()
  const audioName = path.basename(String(input?.audioUrl || '').trim())
  const musicId = String(input?.musicId || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  const errorHint = (() => {
    switch (errorCode) {
      case 'SEGMENT_OVERLAP':
        return '当前音频和草稿里已有片段发生了轨道冲突。可以调整开始时间，或者换一个不同的音频轨道再试。'
      case 'MISSING_REQUIRED_PARAM':
        return '请求缺少必要参数。请确认草稿和音频文件都已选择。'
      case 'DRAFT_NOT_FOUND':
        return '目标草稿不存在，或者当前环境拿不到这个草稿。请重新选择草稿后再试。'
      case 'INVALID_PARAMETER':
        return '请求参数不合法。请检查音量、时间线、淡入淡出时长等设置。'
      case 'UNKNOWN_ERROR':
        return '后端返回了未知错误。建议保留当前参数，换一个开始时间或轨道名后重试。'
      default:
        return '当前请求执行失败。请检查草稿、音频文件和时间线设置后重试。'
    }
  })()

  return [
    '音频添加失败。',
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    audioName ? `- 音频文件：${audioName}` : '',
    musicId ? `- 素材ID：${musicId}` : '',
    errorCode ? `- 错误码：${errorCode}` : '',
    '',
    errorHint
  ].filter(Boolean).join(EOL)
}

function buildDirectPresetAddErrorAssistantText(input: {
  draftId?: string
  presetId?: string
  errorCode?: string
}): string {
  const draftId = String(input?.draftId || '').trim()
  const presetId = String(input?.presetId || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  const errorHint = (() => {
    switch (errorCode) {
      case 'SEGMENT_OVERLAP':
        return '当前预设片段和草稿里已有片段发生了轨道冲突，不能添加。可以调整目标开始时间 target_start，或者换一个不同的轨道 track_name 再试。'
      case 'MISSING_REQUIRED_PARAM':
        return '请求缺少必要参数。请确认预设 ID、草稿 ID 和替换参数都已正确传入。'
      case 'DRAFT_NOT_FOUND':
        return '目标草稿不存在，或者当前环境拿不到这个草稿。请重新选择草稿后再试。'
      case 'PRESET_NOT_FOUND':
        return '目标预设不存在，或者当前账号没有权限使用这个预设。请重新选择预设后再试。'
      case 'INVALID_PARAMETER':
        return '请求参数不合法。请检查替换素材、目标时间、轨道名、位置、缩放等参数是否超出允许范围。'
      case 'MATERIAL_NOT_FOUND':
        return '预设依赖的素材没有找到。请确认预设素材完整，或重新选择预设后再试。'
      case 'UNKNOWN_ERROR':
        return '后端返回了未知错误。建议先保留当前参数，再换一个 target_start 或 track_name 后重试。'
      default:
        return '当前请求执行失败。请检查草稿、预设 ID 和替换参数后重试。'
    }
  })()

  return [
    '预设添加失败。',
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    presetId ? `- 预设 ID：${presetId}` : '',
    errorCode ? `- 错误码：${errorCode}` : '',
    '',
    errorHint
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectWorkspaceFileText(response: Record<string, any>): string {
  const sources = [response, response.output, response.result, response.artifact].filter(Boolean)
  const failure = sources.find((value) => value.saveError || value.save_failed || value.save_error)
  if (failure) return `- 工作区保存失败：${String(failure.saveError || failure.save_error || '文件未保存，请使用远程链接')}`
  if (response.success === false || response.status === 'failed') return ''
  const filePath = sources.map((value) => value.filePath || value.file_path).find((value) => typeof value === 'string' && value.trim())
  if (!filePath) return ''
  const normalized = filePath.trim().replace(/\\/g, '/')
  if (!normalized.startsWith('/') && !/^[A-Za-z]:\//.test(normalized) && !normalized.startsWith('file://')) return ''
  const href = normalized.startsWith('file://') ? normalized : `file://${normalized.startsWith('/') ? '' : '/'}${normalized}`
  const encoded = encodeURI(href).replace(/[()#?]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  const label = filePath.replace(/[\\[\]]/g, '\\$&')
  return `- 工作区文件：[${label}](${encoded})`
}

function buildDirectSpeechAssistantText(input: {
  text?: string
  voiceId?: string
  provider?: string
  toolResponse: Record<string, any>
}): string {
  const text = String(input?.text || '').trim()
  const voiceId = String(input?.voiceId || '').trim()
  const provider = String(input?.provider || '').trim()
  const output = input?.toolResponse?.output && typeof input.toolResponse.output === 'object'
    ? input.toolResponse.output
    : {}
  const audioUrl = String(output?.audio_url || '').trim()
  const draftId = String(output?.draft_id || '').trim()
  const draftUrl = String(output?.draft_url || '').trim()

  return [
    '语音已生成成功！',
    '',
    text ? `- 文案：${text}` : '',
    provider ? `- 厂商：${provider}` : '',
    voiceId ? `- 音色 ID：${voiceId}` : '',
    buildDirectWorkspaceFileText(input.toolResponse),
    audioUrl ? `- 音频链接：${audioUrl}` : '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    draftUrl ? `- 草稿链接：${draftUrl}` : '',
    '',
    '还需要继续生成其他配音，或者把音频添加到草稿里吗？'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectSpeechErrorAssistantText(input: {
  text?: string
  voiceId?: string
  provider?: string
  errorCode?: string
}): string {
  const text = String(input?.text || '').trim()
  const voiceId = String(input?.voiceId || '').trim()
  const provider = String(input?.provider || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  return [
    '语音生成失败。',
    '',
    text ? `- 文案：${text}` : '',
    provider ? `- 厂商：${provider}` : '',
    voiceId ? `- 音色 ID：${voiceId}` : '',
    errorCode ? `- 错误码：${errorCode}` : '',
    '',
    '请检查文案、音色 ID 和厂商是否匹配后重试。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectSeedAudioAssistantText(input: {
  prompt?: string
  toolResponse: Record<string, any>
}): string {
  const prompt = String(input?.prompt || '').trim()
  const audioUrl = String(input?.toolResponse?.url || input?.toolResponse?.audio_url || '').trim()
  const model = String(input?.toolResponse?.model || '').trim()
  const duration = Number(input?.toolResponse?.duration_seconds)
  return [
    'AI音频已生成成功！',
    '',
    prompt ? `- 提示词：${prompt}` : '',
    model ? `- 模型：${model}` : '',
    Number.isFinite(duration) ? `- 时长：${duration.toFixed(2)}s` : '',
    buildDirectWorkspaceFileText(input.toolResponse),
    audioUrl ? `- 音频链接：${audioUrl}` : '',
    '',
    '还需要继续生成其他音频，或者把这段音频添加到草稿里吗？'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectSeedAudioErrorAssistantText(input: { prompt?: string; errorCode?: string }): string {
  const prompt = String(input?.prompt || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  return [
    'AI音频生成失败。',
    '',
    prompt ? `- 提示词：${prompt}` : '',
    errorCode ? `- 错误：${errorCode}` : '',
    '',
    '请检查提示词或参考素材链接后重试。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectVoiceConversionAssistantText(input: {
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, any>
}): string {
  const toolArgs = input?.toolArgs || {}
  const toolResponse = input?.toolResponse || {}
  const output = toolResponse.output && typeof toolResponse.output === 'object' ? toolResponse.output : {}
  const artifact = toolResponse.artifact && typeof toolResponse.artifact === 'object' ? toolResponse.artifact : {}
  const billing = toolResponse.billing && typeof toolResponse.billing === 'object' ? toolResponse.billing : {}
  const taskId = String(toolResponse.task_id || toolResponse.id || '').trim()
  const outputUrl = String(output?.video_url || output?.audio_url || output?.url || toolResponse.url || '').trim()
  const remoteUrl = String(output?.remote_url || toolResponse.remote_url || output?.converted_url || '').trim()
  const artifactPath = String((artifact as any)?.file_path || '').trim()
  const consume = Number((billing as any)?.total_consumed_points ?? (billing as any)?.points_consumed ?? (billing as any)?.consume)
  const priceText = String((billing as any)?.price_text || '').trim()
  const billingUnits = Number((billing as any)?.billing_units ?? (billing as any)?.resource_amount)

  return [
    '变声处理完成！',
    '',
    taskId ? `- 任务 ID：${taskId}` : '',
    String(toolArgs.audio_url || '').trim() ? `- 输入音频：${String(toolArgs.audio_url)}` : '',
    String(toolArgs.video_url || '').trim() ? `- 输入视频：${String(toolArgs.video_url)}` : '',
    String(toolArgs.voice_id || '').trim() ? `- 目标音色 ID：${String(toolArgs.voice_id)}` : '',
    buildDirectWorkspaceFileText(toolResponse),
    outputUrl && outputUrl !== artifactPath ? `- 输出链接：${outputUrl}` : '',
    remoteUrl ? `- 远程链接：${remoteUrl}` : '',
    priceText ? `- 计费单价：${priceText}` : '',
    Number.isFinite(billingUnits) ? `- 计费时长：${billingUnits} 分钟` : '',
    Number.isFinite(consume) ? `- 消耗点数：${consume}` : '',
    '',
    '你可以继续试听结果，或者把变声后的音视频添加到草稿中。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectVoiceConversionErrorAssistantText(input: {
  toolArgs: Record<string, unknown>
  errorCode?: string
}): string {
  const toolArgs = input?.toolArgs || {}
  const errorCode = String(input?.errorCode || '').trim()
  return [
    '变声处理失败。',
    '',
    String(toolArgs.audio_url || '').trim() ? `- 输入音频：${String(toolArgs.audio_url)}` : '',
    String(toolArgs.video_url || '').trim() ? `- 输入视频：${String(toolArgs.video_url)}` : '',
    String(toolArgs.voice_id || '').trim() ? `- 目标音色 ID：${String(toolArgs.voice_id)}` : '',
    errorCode ? `- 错误信息：${errorCode}` : '',
    '',
    '请检查音视频时长、文件大小和 ElevenLabs 音色 ID 后重试。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectAiVideoAssistantText(input: {
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, any>
}): string {
  const toolArgs = input?.toolArgs || {}
  const toolResponse = input?.toolResponse || {}
  const output = toolResponse.output && typeof toolResponse.output === 'object' ? toolResponse.output : {}
  const content = Array.isArray(toolArgs.content) ? toolArgs.content : []
  const prompt = String((content.find((item: any) => item?.type === 'text') as any)?.text || '').trim()
  const videoUrl = String(output?.video_url || toolResponse.digital_human_url || toolResponse.video_url || '').trim()
  const draftId = String(output?.draft_id || toolResponse.draft_id || '').trim()
  const draftUrl = String(output?.draft_url || toolResponse.draft_url || '').trim()
  const taskId = String(toolResponse.task_id || toolResponse.id || '').trim()

  return [
    'AI 视频生成完成！',
    '',
    prompt ? `- 提示词：${prompt}` : '',
    toolArgs.model ? `- 模型：${String(toolArgs.model)}` : '',
    toolArgs.resolution ? `- 分辨率：${String(toolArgs.resolution)}` : '',
    toolArgs.gen_duration ? `- 时长：${String(toolArgs.gen_duration)} 秒` : '',
    taskId ? `- 任务 ID：${taskId}` : '',
    buildDirectWorkspaceFileText(input.toolResponse),
    videoUrl ? `- 视频链接：${videoUrl}` : '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    draftUrl ? `- 草稿链接：${draftUrl}` : '',
    '',
    '你可以继续基于这个结果做剪辑、配音或添加到草稿。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectImageGenerateAssistantText(input: {
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, any>
}): string {
  const toolArgs = input?.toolArgs || {}
  const toolResponse = input?.toolResponse || {}
  const output = toolResponse.output && typeof toolResponse.output === 'object' ? toolResponse.output : {}
  const result = toolResponse.result && typeof toolResponse.result === 'object' ? toolResponse.result : {}
  const prompt = String(toolArgs.prompt || '').trim()
  const imageUrl = String(output?.image_url || result?.image || toolResponse.image_url || '').trim()
  const draftId = String(output?.draft_id || result?.draft_id || toolResponse.draft_id || '').trim()
  const draftUrl = String(output?.draft_url || result?.draft_url || toolResponse.draft_url || '').trim()
  const taskId = String(toolResponse.task_id || toolResponse.id || '').trim()

  return [
    'AI 图片生成完成！',
    '',
    prompt ? `- 提示词：${prompt}` : '',
    toolArgs.model ? `- 模型：${String(toolArgs.model)}` : '',
    toolArgs.size ? `- 尺寸：${String(toolArgs.size)}` : '',
    toolArgs.outputFormat ? `- 格式：${String(toolArgs.outputFormat)}` : '',
    taskId ? `- 任务 ID：${taskId}` : '',
    buildDirectWorkspaceFileText(input.toolResponse),
    imageUrl ? `- 图片链接：${imageUrl}` : '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    draftUrl ? `- 草稿链接：${draftUrl}` : '',
    '',
    '你可以继续基于这张图做编辑、生成视频或添加到草稿。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectImageGenerateErrorAssistantText(input: {
  toolArgs: Record<string, unknown>
  errorCode?: string
}): string {
  const prompt = String(input?.toolArgs?.prompt || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  return [
    'AI 图片生成失败。',
    '',
    prompt ? `- 提示词：${prompt}` : '',
    input?.toolArgs?.model ? `- 模型：${String(input.toolArgs.model)}` : '',
    errorCode ? `- 错误信息：${errorCode}` : '',
    '',
    '请检查模型、尺寸、提示词和参考图片后重试。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function getDirectDigitalHumanVideoUrl(toolResponse: Record<string, any> = {}): string {
  const output = toolResponse.output && typeof toolResponse.output === 'object' ? toolResponse.output : {}
  const result = toolResponse.result && typeof toolResponse.result === 'object' ? toolResponse.result : {}
  return String(
    output?.video_url
    || result?.video_url
    || toolResponse.digital_human_url
    || toolResponse.video_url
    || ''
  ).trim()
}

function buildDirectDigitalHumanAssistantText(input: {
  mode?: string
  toolResponse: Record<string, any>
  packagingTemplate?: string
  packagingResponse?: Record<string, any>
  autoExported?: boolean
}): string {
  const mode = String(input?.mode || '').trim()
  const toolResponse = input?.toolResponse || {}
  const modeLabel = mode === 'lip_sync' ? '口型驱动数字人' : '图片驱动数字人'
  const taskId = String(toolResponse.task_id || toolResponse.id || '').trim()
  const videoUrl = getDirectDigitalHumanVideoUrl(toolResponse)
  const packagingTemplate = String(input?.packagingTemplate || '').trim()
  const packagingOutput = input?.packagingResponse?.output && typeof input.packagingResponse.output === 'object'
    ? input.packagingResponse.output
    : {}
  const draftId = String(packagingOutput?.draft_id || '').trim()
  const draftUrl = String(packagingOutput?.draft_url || '').trim()

  return [
    packagingTemplate ? `${modeLabel}生成并完成智能包装！` : `${modeLabel}生成完成！`,
    '',
    taskId ? `- 任务 ID：${taskId}` : '',
    buildDirectWorkspaceFileText(input.toolResponse),
    videoUrl ? `- 视频链接：${videoUrl}` : '',
    packagingTemplate ? `- 包装模板：${packagingTemplate}` : '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    draftUrl ? `- 草稿链接：${draftUrl}` : '',
    '',
    packagingTemplate
      ? input.autoExported
        ? '包装后的草稿已加入自动导出队列。'
        : '你可以打开包装后的草稿继续编辑。'
      : '你可以继续预览结果，或者把视频添加到草稿中。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectDigitalHumanErrorAssistantText(input: { mode?: string; errorCode?: string }): string {
  const mode = String(input?.mode || '').trim()
  const modeLabel = mode === 'lip_sync' ? '口型驱动数字人' : '图片驱动数字人'
  const errorCode = String(input?.errorCode || '').trim()
  return [
    `${modeLabel}生成失败。`,
    '',
    errorCode ? `- 错误信息：${errorCode}` : '',
    '',
    '请检查文案、音色和人物素材后重试。'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectDraftExportAssistantText(input: {
  drafts: Array<{
    draftId: string
    draftName?: string
  }>
}): string {
  const drafts = Array.isArray(input?.drafts) ? input.drafts : []
  return [
    '草稿导出任务已提交成功！',
    '',
    ...drafts.map((item, index) => {
      const draftId = String(item?.draftId || '').trim()
      const draftName = String(item?.draftName || '').trim()
      const primaryText = draftName && draftName !== draftId ? `${draftName}（${draftId}）` : draftId
      return `- 草稿${index + 1}：${primaryText}`
    }),
    '',
    `共 ${drafts.length} 个草稿已加入导出队列，导出完成后，您可以在桌面端查看导出的文件。`
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectDraftDownloadAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
}) {
  const { assistantMessageId, modelId, toolCallId, toolArgs, toolResponse, assistantText, createdAtIso } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-download__download_draft',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-download__download_draft',
            name: 'mcp__vectcut__draft-download__download_draft',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectDraftExportAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
}) {
  const { assistantMessageId, modelId, toolCallId, toolArgs, toolResponse, assistantText, createdAtIso } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-download__export_draft',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-download__export_draft',
            name: 'mcp__vectcut__draft-download__export_draft',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectDraftModifyAssistantText(input: {
  draftId: string
  name?: string
  cover?: string
}): string {
  const draftId = String(input?.draftId || '').trim()
  const name = String(input?.name || '').trim()
  const cover = String(input?.cover || '').trim()
  const headline = name && cover
    ? '草稿信息已修改成功！'
    : name
      ? '草稿名已修改成功！'
      : cover
        ? '草稿封面已修改成功！'
        : '草稿已修改成功！'

  return [
    headline,
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    name ? `- 新草稿名：${name}` : '',
    cover ? '- 新封面：已设置' : '',
    '',
    '还需要对这个草稿做其他修改吗？'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectTextAddAssistantText(input: {
  draftId: string
  text: string
  start: number
  end: number
}): string {
  const draftId = String(input?.draftId || '').trim()
  const text = String(input?.text || '').trim()
  const start = Number(input?.start || 0)
  const end = Number(input?.end || 0)
  const durationText = Number.isFinite(start) && Number.isFinite(end) && end > start
    ? `${start}s - ${end}s`
    : ''
  return [
    '文本已添加成功！',
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    text ? `- 文本内容：${text}` : '',
    durationText ? `- 时间范围：${durationText}` : '',
    '',
    '还需要继续添加其他文本，或者继续调整这个草稿吗？'
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectTextAddErrorAssistantText(input: {
  draftId: string
  text: string
  errorCode?: string
}): string {
  const draftId = String(input?.draftId || '').trim()
  const text = String(input?.text || '').trim()
  const errorCode = String(input?.errorCode || '').trim()
  const errorHint = (() => {
    switch (errorCode) {
      case 'SEGMENT_OVERLAP':
        return '当前时间段和现有文本片段发生了重叠。可以调整时间范围，或者换一个不同的轨道 track_name 再试。'
      case 'UNSUPPORTED_FONT':
        return '当前字体不被后端服务支持。请换一个受支持的字体名称后重试。'
      case 'MISSING_REQUIRED_PARAM':
        return '请求缺少必要参数。请确认草稿 ID、文本内容、开始时间和结束时间都已正确传入。'
      case 'INVALID_PARAMETER':
        return '请求参数不合法。请检查字号、颜色、对齐方式、字间距、行间距等设置是否超出允许范围。'
      case 'DRAFT_NOT_FOUND':
        return '目标草稿不存在，或者当前环境拿不到这个草稿。请重新选择草稿后再试。'
      case 'TRACK_NOT_FOUND':
        return '指定的轨道不存在。请改用已有轨道名，或者不要传自定义 track_name。'
      case 'INVALID_TRACK_TYPE':
        return '指定轨道类型不正确。请确认文本被添加到文本轨道，而不是视频或音频轨道。'
      case 'MATERIAL_NOT_FOUND':
        return '依赖的素材没有找到。请确认草稿资源完整，或重新选择目标草稿后再试。'
      case 'UNKNOWN_ERROR':
        return '后端返回了未知错误。建议先保留当前参数，再换一个 track_name 或稍后重试。'
      default:
        return '当前请求执行失败。请检查文本参数和草稿状态后重试。'
    }
  })()

  return [
    '文本添加失败。',
    '',
    draftId ? `- 草稿 ID：${draftId}` : '',
    text ? `- 文本内容：${text}` : '',
    errorCode ? `- 错误码：${errorCode}` : '',
    '',
    errorHint
  ].filter((line) => line !== null && line !== undefined).join(EOL)
}

function buildDirectDraftModifyAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
}) {
  const { assistantMessageId, modelId, toolCallId, toolArgs, toolResponse, assistantText, createdAtIso } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-management__modify_draft',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-management__modify_draft',
            name: 'mcp__vectcut__draft-management__modify_draft',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: 'success',
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectTextAddAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-elements__add_text',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-elements__add_text',
            name: 'mcp__vectcut__draft-elements__add_text',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectPresetAddAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-elements__add_preset',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-elements__add_preset',
            name: 'mcp__vectcut__draft-elements__add_preset',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectAudioAddAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-elements__add_audio',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-elements__add_audio',
            name: 'mcp__vectcut__draft-elements__add_audio',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectImageAddAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__draft-elements__add_image',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__draft-elements__add_image',
            name: 'mcp__vectcut__draft-elements__add_image',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectSpeechAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__speech__generate_speech',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__speech__generate_speech',
            name: 'mcp__vectcut__speech__generate_speech',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectSeedAudioAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__sound__generate_seed_audio',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__sound__generate_seed_audio',
            name: 'mcp__vectcut__sound__generate_seed_audio',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectVoiceConversionAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__voice-conversion__submit_voice_conversion_task',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__voice-conversion__submit_voice_conversion_task',
            name: 'mcp__vectcut__voice-conversion__submit_voice_conversion_task',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectAiVideoAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName: 'mcp__vectcut__video__generate_video',
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: 'mcp__vectcut__video__generate_video',
            name: 'mcp__vectcut__video__generate_video',
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectImageGenerateAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  const toolName = 'mcp__vectcut__image__generate_or_edit_image'
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName,
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: toolName,
            name: toolName,
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

function buildDirectDigitalHumanAssistantBlocks(input: {
  assistantMessageId: string
  modelId: string
  toolCallId: string
  toolName: string
  toolArgs: Record<string, unknown>
  toolResponse: Record<string, unknown>
  assistantText: string
  createdAtIso: string
  status?: 'success' | 'error'
}) {
  const {
    assistantMessageId,
    modelId,
    toolCallId,
    toolName,
    toolArgs,
    toolResponse,
    assistantText,
    createdAtIso,
    status = 'success'
  } = input
  return [
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'tool',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      model: modelId,
      toolId: toolCallId,
      toolName,
      arguments: toolArgs,
      content: toolResponse,
      metadata: {
        rawMcpToolResponse: {
          id: toolCallId,
          tool: {
            id: toolName,
            name: toolName,
            serverName: 'vectcut',
            serverId: 'vectcut',
            type: 'mcp'
          },
          arguments: toolArgs,
          status: 'done',
          response: toolResponse,
          responseRaw: toolResponse,
          truncated: false
        }
      }
    },
    {
      id: randomUUID(),
      messageId: assistantMessageId,
      type: 'main_text',
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status,
      modelId,
      content: assistantText
    }
  ]
}

async function ensureDirectRequestSegment(session: any): Promise<any> {
  let activeSegment = await conversationSegmentService.getActiveSegment(session.id)
  if (!activeSegment) {
    activeSegment = await conversationSegmentService.createRootSegment({
      topicId: session.id,
      sdkSessionId: '',
      systemPromptVersion: DIRECT_DRAFT_SYSTEM_PROMPT_VERSION,
      systemPromptHash: DIRECT_DRAFT_SYSTEM_PROMPT_HASH,
      basePromptSnapshot: String(session?.instructions || '')
    })
  }
  return activeSegment
}

function getDefaultAgentWorkspacePath(agentId: string): string {
  return path.join(getDataPath(), 'Agents', agentId)
}

async function ensureSessionWorkspacePath(session: any): Promise<string> {
  let workspacePath = (session.configuration as any)?.selected_workspace_path || session.accessible_paths?.[0]
  if (!workspacePath) {
    workspacePath = path.join(getDefaultAgentWorkspacePath(session.agent_id), session.id)
    fs.mkdirSync(workspacePath, { recursive: true })
    await sessionService.updateSession(session.agent_id, session.id, {
      accessible_paths: [workspacePath],
      configuration: { ...session.configuration, selected_workspace_path: workspacePath } as any
    })
  }
  return String(workspacePath || '').trim()
}

function createSessionMessageStartTimeoutError(timeoutMs: number): Error {
  const error = new Error(`Session message stream did not start within ${timeoutMs}ms`)
  error.name = 'SessionMessageStartTimeoutError'
  Object.assign(error, { code: 'SESSION_MESSAGE_START_TIMEOUT' })
  return error
}

function isRetriableSessionStartError(error: Error): boolean {
  const name = String(error.name || '').trim()
  const message = String(error.message || '').trim()
  const normalized = `${name} ${message}`.toLowerCase()

  return (
    name === 'SessionMessageStartTimeoutError'
    || /\b502\b|\b503\b|\b504\b/.test(message)
    || normalized.includes('connection error')
    || normalized.includes('socket hang up')
    || normalized.includes('econnreset')
    || normalized.includes('ecconnreset')
    || normalized.includes('connection reset')
    || normalized.includes('network error')
    || normalized.includes('fetch failed')
    || normalized.includes('enotfound')
    || normalized.includes('getaddrinfo')
    || normalized.includes('upstream request failed')
    || normalized.includes('database is locked')
    || normalized.includes('sqlite_busy')
    || normalized.includes('unique constraint failed: agent_messages')
    || normalized.includes('unique constraint failed: agent_message_parts')
    || normalized.includes('unique constraint failed: pi_session_entries')
    || normalized.includes('上游请求失败')
    || normalized.includes('timed out')
    || normalized.includes('timeout')
  )
}

function buildRetryStatusText(attempt: number, maxRetries: number): string {
  return `第${attempt}/${maxRetries}次重试`
}

async function waitForRetryDelay(delayMs: number, abortSignal?: AbortSignal): Promise<void> {
  if (delayMs <= 0) return
  if (abortSignal?.aborted) {
    throw new DOMException('Request was aborted', 'AbortError')
  }

  await new Promise<void>((resolve, reject) => {
    const timeoutHandle = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)

    const onAbort = () => {
      clearTimeout(timeoutHandle)
      abortSignal?.removeEventListener('abort', onAbort)
      reject(new DOMException('Request was aborted', 'AbortError'))
    }

    abortSignal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function createSessionMessageWithTimeout<T>(
  factory: Promise<T>,
  timeoutMs: number,
  abortSignal?: AbortSignal
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined
  const onAbort = () => rejectAbort?.(new DOMException('Request was aborted', 'AbortError'))
  let rejectAbort: ((reason: unknown) => void) | undefined
  try {
    return await Promise.race<T>([
      factory,
      new Promise<T>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(createSessionMessageStartTimeoutError(timeoutMs))
        }, timeoutMs)
        rejectAbort = reject
        if (abortSignal?.aborted) onAbort()
        else abortSignal?.addEventListener('abort', onAbort, { once: true })
      })
    ])
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
    abortSignal?.removeEventListener('abort', onAbort)
  }
}

async function getSessionMessageService() {
  if (!sessionMessageServicePromise) {
    sessionMessageServicePromise = import('../SessionMessageService')
      .then((mod) => {
        if (!mod?.sessionMessageService) {
          throw new Error('SessionMessageService export not found')
        }
        return mod.sessionMessageService
      })
  }
  return await sessionMessageServicePromise
}

async function getChannelMessageHandler() {
  if (!channelMessageHandlerPromise) {
    channelMessageHandlerPromise = import('./ChannelMessageHandler')
      .then((mod) => mod.channelMessageHandler)
      .catch(() => null)
  }
  return await channelMessageHandlerPromise
}

async function getAgentService() {
  if (!agentServicePromise) {
    agentServicePromise = import('../AgentService')
      .then((mod) => mod.agentService)
      .catch(() => null)
  }
  return await agentServicePromise
}

async function normalizeProviderModelId(model: unknown): Promise<string> {
  const startedAt = Date.now()
  const raw = String(model || '').trim()
  if (!raw) return ''
  if (raw.includes(':')) {
    return raw
  }

  const cached = providerModelIdCache.get(raw)
  if (cached) {
    return cached
  }

  try {
    const listed = await modelsService.getModels({})
    const rows = Array.isArray(listed?.data) ? listed.data : []
    const sample = rows.slice(0, 5).map((item: any) => ({
      id: String(item?.id || '').trim(),
      provider_model_id: String(item?.provider_model_id || '').trim(),
      provider: String(item?.provider || '').trim()
    }))
    const hit = rows.find((item: any) => {
      const id = String(item?.id || '').trim()
      if (!id) return false
      return id === raw || id.endsWith(`:${raw}`)
    })
    const normalized = String(hit?.id || '').trim()
    if (normalized.includes(':')) {
      providerModelIdCache.set(raw, normalized)
      return normalized
    }
    logger.warn('[SessionStreamIpc][ModelNormalize] unable to normalize model', {
      raw,
      rowsCount: rows.length,
      sample,
      elapsedMs: Date.now() - startedAt
    })
  } catch (error) {
    logger.error('[SessionStreamIpc][ModelNormalize] getModels failed', error as Error, {
      raw,
      elapsedMs: Date.now() - startedAt
    })
  }

  return ''
}

async function ensureDefaultAgentExists(modelHint?: string): Promise<boolean> {
  const agentService = await getAgentService()
  if (!agentService) return false

  const workspacePath = getDefaultAgentWorkspacePath(DEFAULT_RUNTIME_AGENT_ID)
  try {
    fs.mkdirSync(workspacePath, { recursive: true })
  } catch {
    // best effort, DB write below still proceeds
  }

  const existing = await agentService.getAgent(DEFAULT_RUNTIME_AGENT_ID)
  if (existing) {
    const hasPath = Array.isArray((existing as any).accessible_paths) && (existing as any).accessible_paths.length > 0
    const normalizedHintModel = await normalizeProviderModelId(String(modelHint || '').trim())
    const existingModel = String((existing as any).model || '').trim()
    const shouldBackfillModel = !existingModel && !!normalizedHintModel

    if (!hasPath || shouldBackfillModel) {
      try {
        const database = await (agentService as any).getDatabase()
        const updatePayload: Record<string, unknown> = {
          updated_at: new Date().toISOString()
        }
        if (!hasPath) {
          updatePayload.accessible_paths = JSON.stringify([workspacePath])
        }
        if (shouldBackfillModel) {
          updatePayload.model = normalizedHintModel
        }
        await database
          .update(agentsTable)
          .set(updatePayload)
          .where(sql`${agentsTable.id} = ${DEFAULT_RUNTIME_AGENT_ID}`)
      } catch {
        // ignore race / transient DB issues
      }
    }
    return true
  }

  let modelId = await normalizeProviderModelId(modelHint)
  if (!modelId) {
    // Prefer the backend-designated default model over the first anthropic model.
    modelId = await normalizeProviderModelId(await modelsService.getDefaultModel())
  }
  if (!modelId) {
    const preferred = await modelsService.getModels({ providerType: 'anthropic', limit: 1 })
    modelId = String(preferred?.data?.[0]?.id || '').trim()
  }
  if (!modelId) {
    const fallback = await modelsService.getModels({ limit: 1 })
    modelId = String(fallback?.data?.[0]?.id || '').trim()
  }
  if (!modelId) return false

  const now = new Date().toISOString()

  try {
    const database = await (agentService as any).getDatabase()
    await insertAgentAtFront(database, {
        id: DEFAULT_RUNTIME_AGENT_ID,
        type: 'claude-code',
        name: 'Default Agent',
        description: 'Default agent for chat runtime',
        instructions: 'You are a helpful assistant.',
        model: modelId,
        accessible_paths: JSON.stringify([workspacePath]),
        configuration: JSON.stringify({
          max_turns: 100,
          soul_enabled: true,
          env_vars: {}
        }),
        sort_order: 0,
        created_at: now,
        updated_at: now
    })
  } catch {
    // ignore duplicate/parallel insert races
  }

  return Boolean(await agentService.getAgent(DEFAULT_RUNTIME_AGENT_ID))
}

const LegacyChannels = Object.freeze({
  SessionCreate: 'agent:session:create',
  SessionGet: 'agent:session:get',
  SessionList: 'agent:session:list',
  SessionMessageCreate: 'agent:session:message:create',
  SessionMessageList: 'agent:session:message:list',
  SessionAbort: 'agent:session:abort'
})

const CherryChannels = Object.freeze({
  SessionCreate: IpcChannel.CherryChatStream_SessionCreate,
  SessionGet: IpcChannel.CherryChatStream_SessionGet,
  SessionUpdate: IpcChannel.CherryChatStream_SessionUpdate,
  SessionDelete: IpcChannel.CherryChatStream_SessionDelete,
  SessionList: IpcChannel.CherryChatStream_SessionList,
  SessionMessageCreate: IpcChannel.CherryChatStream_MessageCreate,
  SessionMessageList: IpcChannel.CherryChatStream_MessageList,
  SessionAbort: IpcChannel.CherryChatStream_Abort,
  SessionStreamSubscribe: IpcChannel.CherryChatStream_Subscribe,
  SessionStreamUnsubscribe: IpcChannel.CherryChatStream_Unsubscribe,
  SessionStreamChunk: IpcChannel.CherryChatStream_Chunk
})

function buildSubscriptionKey(channel: string, sessionId: string): string {
  return `${channel}::${sessionId}`
}

function isRequestCancelled(requestId: string): boolean {
  return cancelledRequestIds.has(requestId)
}

function markRequestCancelled(requestId: string): void {
  cancelledRequestIds.add(requestId)
}

function clearCancelledRequest(requestId: string): void {
  setTimeout(() => {
    cancelledRequestIds.delete(requestId)
  }, 30_000)
}

async function resolveSessionById(sessionId: string, preferredAgentId?: string) {
  const candidateAgentId = String(preferredAgentId || '').trim()
  if (candidateAgentId) {
    const direct = await sessionService.getSession(candidateAgentId, sessionId)
    if (direct) return direct
  }
  return sessionService.getSession(undefined, sessionId)
}

export function registerSessionStreamIpc(): void {
  if (sessionStreamIpcRegistered) {
    logger.info('[SessionStreamIpc] Skip duplicate IPC registration')
    return
  }

  // The service emits inside its session queue, so stream, model changes and clear
  // all publish exactly the accepted snapshot using the same revision clock.
  sessionService.onTokenStatsChanged((agentId, tokenStats) => {
    broadcastSessionChanged(agentId, tokenStats.sessionId, true, { reason: 'token-stats', tokenStats })
  })

  const registerStreamSubscribeHandler = (subscribeChannel: string, chunkChannel: string) => {
    ipcMain.handle(subscribeChannel, (_event, { sessionId }: { sessionId: string }) => {
      const key = buildSubscriptionKey(subscribeChannel, sessionId)
      if (activeSubscriptions.has(key)) return { success: true }

      const unsubscribe = sessionStreamBus.subscribe(sessionId, (chunk: SessionStreamChunk) => {
        const mainWindow = windowService.getMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(chunkChannel, chunk)
        }
      })

      activeSubscriptions.set(key, unsubscribe)
      logger.info('[SessionStreamIpc] Registered stream subscription', {
        sessionId,
        subscribeChannel,
        chunkChannel,
        hasSubscribers: sessionStreamBus.hasSubscribers(sessionId),
        subscriberCount: sessionStreamBus.subscriberCount(sessionId)
      })
      return { success: true }
    })
  }

  const registerStreamUnsubscribeHandler = (subscribeChannel: string, unsubscribeChannel: string) => {
    ipcMain.handle(unsubscribeChannel, (_event, { sessionId }: { sessionId: string }) => {
      const key = buildSubscriptionKey(subscribeChannel, sessionId)
      const unsub = activeSubscriptions.get(key)
      if (unsub) {
        unsub()
        activeSubscriptions.delete(key)
        logger.info('[SessionStreamIpc] Unregistered stream subscription', {
          sessionId,
          subscribeChannel,
          unsubscribeChannel,
          hasSubscribers: sessionStreamBus.hasSubscribers(sessionId),
          subscriberCount: sessionStreamBus.subscriberCount(sessionId)
        })
      }
      return { success: true }
    })
  }

  const registerAbortHandler = (abortChannel: string) => {
    ipcMain.handle(abortChannel, async (_event, { sessionId }: { sessionId: string }) => {
      const activeRequest = activeAbortControllers.get(sessionId)
      if (activeRequest) {
        logger.info('[SessionStreamIpc] Abort requested for active stream', {
          sessionId,
          requestId: activeRequest.requestId,
          hasSubscribers: sessionStreamBus.hasSubscribers(sessionId),
          subscriberCount: sessionStreamBus.subscriberCount(sessionId)
        })
        markRequestCancelled(activeRequest.requestId)
        activeRequest.controller.abort()
        activeAbortControllers.delete(sessionId)
        sessionStreamBus.publish(sessionId, {
          sessionId,
          agentId: '',
          requestId: activeRequest.requestId,
          type: 'cancelled',
          error: { message: 'Request aborted by user', code: 'ABORTED' }
        })
        return { success: true }
      }
      const handler = await getChannelMessageHandler()
      const aborted = handler ? handler.abortSession(sessionId) : false
      return { success: aborted }
    })
  }

  registerStreamSubscribeHandler(IpcChannel.AgentSessionStream_Subscribe, IpcChannel.AgentSessionStream_Chunk)
  registerStreamUnsubscribeHandler(IpcChannel.AgentSessionStream_Subscribe, IpcChannel.AgentSessionStream_Unsubscribe)
  registerAbortHandler(IpcChannel.AgentSessionStream_Abort)

  registerStreamSubscribeHandler(CherryChannels.SessionStreamSubscribe, CherryChannels.SessionStreamChunk)
  registerStreamUnsubscribeHandler(CherryChannels.SessionStreamSubscribe, CherryChannels.SessionStreamUnsubscribe)
  registerAbortHandler(CherryChannels.SessionAbort)

  ipcMain.handle(LegacyChannels.SessionAbort, async (_event, { sessionId }: { sessionId: string }) => {
    const handler = await getChannelMessageHandler()
    return { success: handler ? handler.abortSession(sessionId) : false }
  })

  const handleSessionGet = async (_event: unknown, payload: any = {}) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      const session = await resolveSessionById(sessionId, payload?.agent_id)
      if (!session) return { ok: false, error: 'session not found' }
      return { ok: true, session }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleTokenStats = async (event: any, payload: any = {}) => {
    try {
      const mainWindow = windowService.getMainWindow()
      if (!event?.sender || !mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { ok: false, error: 'Untrusted sender' }
      }
      if (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame) {
        return { ok: false, error: 'Untrusted sender frame' }
      }
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : ''
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      const session = await resolveSessionById(sessionId, payload?.agent_id)
      if (!session || (payload?.agent_id && payload.agent_id !== session.agent_id)) {
        return { ok: false, error: 'session not found' }
      }
      return await sessionService.getTokenStats(session.agent_id, sessionId)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleEditingMemoryGet = async (event: IpcMainInvokeEvent, payload?: { agentId?: unknown; sessionId?: unknown }): Promise<EditingMemoryResponse> => {
    const mainWindow = windowService.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed() || event?.sender !== mainWindow.webContents) {
      return { ok: false, error: 'Untrusted sender' }
    }
    if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) {
      return { ok: false, error: 'Untrusted sender frame' }
    }
    const agentId = typeof payload?.agentId === 'string' ? payload.agentId.trim() : ''
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : ''
    if (!agentId || !sessionId) return { ok: false, error: 'agentId and sessionId are required' }

    try {
      const session = await sessionService.getSession(agentId, sessionId)
      if (!session || session.agent_id !== agentId || session.id !== sessionId) return { ok: false, error: 'session not found' }
      const workspace = await resolveEditingMemoryWorkspace(session)
      if (!workspace) return { ok: true, snapshot: null }
      const { updatedAt, text } = await editingMemoryStore.getMemory(workspace)
      return { ok: true, snapshot: { updatedAt, text } }
    } catch {
      // The renderer only needs the status, not internal paths or storage errors.
      return { ok: false, error: 'Unable to read editing memory' }
    }
  }

  const handleEditingMemorySave = async (
    event: IpcMainInvokeEvent,
    payload?: { agentId?: unknown; sessionId?: unknown; text?: unknown }
  ): Promise<EditingMemorySaveResponse> => {
    const mainWindow = windowService.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed() || event?.sender !== mainWindow.webContents) {
      return { ok: false, error: 'untrusted' }
    }
    if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) {
      return { ok: false, error: 'untrusted' }
    }
    const agentId = typeof payload?.agentId === 'string' ? payload.agentId.trim() : ''
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : ''
    const text = typeof payload?.text === 'string' ? payload.text : ''
    if (!agentId || !sessionId || !text.trim()) return { ok: false, error: 'invalid' }

    try {
      const session = await sessionService.getSession(agentId, sessionId)
      if (!session || session.agent_id !== agentId || session.id !== sessionId) return { ok: false, error: 'unavailable' }
      const workspace = await resolveEditingMemoryWorkspace(session)
      if (!workspace) return { ok: false, error: 'unavailable' }
      const { changed } = await editingMemoryStore.write(workspace, text)
      return { ok: true, changed }
    } catch (error) {
      // The renderer maps stable codes to localized messages instead of surfacing storage details.
      if (error instanceof z.ZodError) return { ok: false, error: 'invalid' }
      return { ok: false, error: 'failed' }
    }
  }

  const handleSessionUpdate = async (_event: unknown, payload: any = {}) => {
    try {
      const sessionId = String(payload?.sessionId || payload?.id || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      const existing = await resolveSessionById(sessionId, payload?.agent_id)
      if (!existing || (payload?.agent_id && payload.agent_id !== existing.agent_id)) {
        return { ok: false, error: 'session not found' }
      }

      const { sessionId: _sessionId, id: _id, agent_id: _agentId, activateWechat, ...updates } = payload || {}
      // The desktop picker uses bare official model ids; sessions store `provider:modelId`.
      if (typeof updates?.model === 'string' && updates.model.trim()) {
        updates.model = (await normalizeProviderModelId(updates.model)) || updates.model.trim()
      }
      if (existing.agent_id === DEFAULT_RUNTIME_AGENT_ID) {
        const ensured = await ensureDefaultAgentExists(String(updates?.model || '').trim())
        if (!ensured) return { ok: false, error: 'Agent not found' }
      }
      if (activateWechat === true) await validateWechatDesktopSession({ ...existing, ...updates })
      const session = Object.keys(updates).length
        ? await sessionService.updateSession(existing.agent_id, sessionId, updates) : existing
      if (!session) return { ok: false, error: 'session not found' }
      if (activateWechat === true) await activateWechatDesktopSession(session)
      broadcastSessionChanged(existing.agent_id, sessionId, true, { reason: 'metadata' })
      return { ok: true, session }
    } catch (error) {
      if (payload?.activateWechat === true) return {
        ok: false, code: 'WECHAT_SESSION_ACTIVATION_FAILED', error: '微信会话激活失败，请检查 Agent 和渠道绑定。'
      }
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleSessionDelete = async (_event: unknown, payload: any = {}) => {
    try {
      const sessionId = String(payload?.sessionId || payload?.id || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      const existing = await resolveSessionById(sessionId, payload?.agent_id)
      if (!existing || (payload?.agent_id && payload.agent_id !== existing.agent_id)) {
        return { ok: false, error: 'session not found' }
      }
      const deleted = await sessionService.deleteSession(existing.agent_id, sessionId)
      if (!deleted) return { ok: false, error: 'session not found' }
      // A stale channel pointer would resurrect the session on next channel resolve.
      const channelRow = await channelService.findBySessionId(sessionId).catch(() => null)
      if (channelRow) {
        await channelService.updateChannel(channelRow.id, { sessionId: null }).catch(() => {})
      }
      broadcastSessionChanged(existing.agent_id, sessionId, true, { reason: 'deleted' })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleSessionList = async (_event: unknown, payload: any = {}) => {
    try {
      const agentId = String(payload?.agent_id || '').trim() || undefined
      const { sessions, total } = await sessionService.listSessions(agentId)
      return { ok: true, sessions, total }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), sessions: [] }
    }
  }

  const handleSessionMessageList = async (_event: unknown, payload: any = {}) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required', messages: [] }
      const { agentHistoryService } = await import('../../database/agentHistoryService')
      const history = await agentHistoryService.getHistory(sessionId)
      const messages = history.messages.map((content, index) => ({
        id: Number.isFinite((content.message as any)?.sequence) ? Number((content.message as any).sequence) : index,
        session_id: sessionId,
        role: content.message.role,
        content,
        agent_session_id: '',
        metadata: { sequence: history.sequences[index], canonical: true },
        created_at: content.message.createdAt,
        updated_at: content.message.updatedAt ?? content.message.createdAt
      }))
      return { ok: true, messages }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), messages: [] }
    }
  }

  const handleSessionMessageCreate = async (_event: unknown, payload: any = {}) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      const content = String(payload?.content || '').trim()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const invocationIds = allocateAgentInvocationIds()
      invocationIds.traceId = requestId
      const createdAt =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : undefined
      const images = Array.isArray(payload?.images)
        ? payload.images.filter(
            (item: unknown): item is { data: string; media_type: string } =>
              !!item &&
              typeof item === 'object' &&
              typeof (item as { data?: unknown }).data === 'string' &&
              typeof (item as { media_type?: unknown }).media_type === 'string'
          )
        : undefined
      const skillTemplateSource = payload?.skillTemplateSource
        && typeof payload.skillTemplateSource.folderName === 'string'
        && typeof payload.skillTemplateSource.version === 'string'
        ? { folderName: payload.skillTemplateSource.folderName, version: payload.skillTemplateSource.version } : undefined
      if (payload?.skillTemplateSource && !skillTemplateSource) return { ok: false, error: '模版来源信息无效' }
      const draftInspectRequest =
        payload?.draftInspectRequest && typeof payload.draftInspectRequest === 'object'
          ? payload.draftInspectRequest as Record<string, unknown>
          : undefined
      const subtitleStoryboardRequest =
        payload?.subtitleStoryboardRequest && typeof payload.subtitleStoryboardRequest === 'object'
          ? { ...payload.subtitleStoryboardRequest, requestId }
          : undefined
      if (!sessionId) return { ok: false, error: 'sessionId is required' }
      if (!content) return { ok: false, error: 'content is required' }

      let session = await resolveSessionById(sessionId, payload?.agent_id)
      if (!session || (payload?.agent_id && payload.agent_id !== session.agent_id)) {
        return { ok: false, error: 'session not found' }
      }
      if (content === '/clear') await sessionService.invalidateTokenContext(session.agent_id, sessionId)
      const sessionMessageService = await getSessionMessageService()
      const rawModel = String(payload?.model || '').trim()
      if (session.agent_id === DEFAULT_RUNTIME_AGENT_ID) {
        const ensured = await ensureDefaultAgentExists(rawModel)
        if (!ensured) return { ok: false, error: 'Agent not found' }
      }
      const normalizedModel = await normalizeProviderModelId(rawModel)
      const effectiveModel = normalizedModel || rawModel
      if (effectiveModel && effectiveModel !== String(session.model || '').trim()) {
        const updatedSession = await sessionService.updateSession(session.agent_id, sessionId, {
          model: effectiveModel
        })
        if (updatedSession) {
          session = updatedSession
        }
      }

      if (Object.prototype.hasOwnProperty.call(session.configuration ?? {}, 'wechat_channel')) {
        try {
          // Activate once before Agent startup, never from delayed channel delivery.
          await activateWechatDesktopSession(session)
        } catch {
          return { ok: false, code: 'WECHAT_SESSION_ACTIVATION_FAILED',
            error: '微信会话激活失败，请检查 Agent 和渠道绑定。' }
        }
      }

      sessionStreamBus.publish(sessionId, {
        sessionId,
        agentId: session.agent_id,
        requestId,
        type: 'started'
      })
      const contextGeneration = await sessionService.getTokenContextGeneration(session.agent_id, sessionId)
      if (contextGeneration === null) return { ok: false, error: 'session not found' }
      const streamStartedAt = Date.now()
      let stream: ReadableStream<any> | undefined
      let streamFinished: Promise<void> | undefined
      let completion: Promise<any> | undefined
      let historyPersisted: Promise<any> | undefined

      for (let attemptIndex = 0; attemptIndex <= SESSION_MESSAGE_START_RETRY_LIMIT; attemptIndex += 1) {
        if (isRequestCancelled(requestId)) {
          const activeRequest = activeAbortControllers.get(sessionId)
          if (activeRequest?.requestId === requestId) {
            activeAbortControllers.delete(sessionId)
          }
          return { ok: true, requestId }
        }
        const attemptNumber = attemptIndex + 1
        const abortController = new AbortController()
        activeAbortControllers.set(sessionId, { controller: abortController, requestId })

        let startupPromise: ReturnType<typeof sessionMessageService.createSessionMessage> | undefined
        try {
          startupPromise = sessionMessageService.createSessionMessage(
              skillTemplateSource ? { ...session, configuration: { ...session.configuration,
                quick_skill_source: skillTemplateSource } } : session,
              {
                content,
                model: effectiveModel || undefined,
                createdAt,
                effort: payload?.effort,
                thinking: payload?.thinking,
                thinkingLevel: typeof payload?.thinkingLevel === 'string' ? payload.thinkingLevel : undefined
              },
              abortController,
              {
                persist: true,
                desktopVideoAudioReview: true,
                displayContent: content,
                images,
                userMessageExtras: {
                  ...(skillTemplateSource ? { skillTemplateSource } : {}),
                  ...(draftInspectRequest ? { draftInspectRequest } : {}),
                  ...(subtitleStoryboardRequest ? { subtitleStoryboardRequest } : {})
                },
                invocationIds
              }
            )
          const startedStream = await createSessionMessageWithTimeout(
            startupPromise,
            SESSION_MESSAGE_START_TIMEOUT_MS,
            abortController.signal
          )
          stream = startedStream.stream
          streamFinished = startedStream.streamFinished
          completion = startedStream.completion
          historyPersisted = startedStream.historyPersisted
          break
        } catch (error) {
          const errorObj = error instanceof Error ? error : new Error(String(error))
          const requestCancelled = isRequestCancelled(requestId)
          abortController.abort()
          if (requestCancelled) {
            const activeRequest = activeAbortControllers.get(sessionId)
            if (activeRequest?.requestId === requestId) {
              activeAbortControllers.delete(sessionId)
            }
            return { ok: true, requestId }
          }
          const shouldRetry =
            attemptIndex < SESSION_MESSAGE_START_RETRY_LIMIT
            && isRetriableSessionStartError(errorObj)

          if (!shouldRetry) {
            throw errorObj
          }

          // Keep cancellation reachable during cleanup and backoff, independently of
          // the attempt controller which was aborted above.
          const retryController = new AbortController()
          activeAbortControllers.set(sessionId, { controller: retryController, requestId })
          try {
            if (startupPromise) {
              await createSessionMessageWithTimeout(
                startupPromise.then(() => undefined, () => undefined),
                2_000,
                retryController.signal
              )
            }
          } catch {
            if (isRequestCancelled(requestId)) return { ok: true, requestId }
            // Do not overlap a new startup with an attempt that ignored abort.
            throw errorObj
          }
          logger.warn('[SessionStreamIpc] createSessionMessage startup failed before first stream, scheduling retry', {
            sessionId,
            requestId,
            attempt: attemptNumber,
            maxRetries: SESSION_MESSAGE_START_RETRY_LIMIT,
            error: errorObj.message
          })
          sessionStreamBus.publish(sessionId, {
            sessionId,
            agentId: session.agent_id,
            requestId,
            type: 'chunk',
            chunk: {
              type: 'retry-status',
              attempt: attemptNumber,
              maxRetries: SESSION_MESSAGE_START_RETRY_LIMIT,
              text: buildRetryStatusText(attemptNumber, SESSION_MESSAGE_START_RETRY_LIMIT)
            } as any
          })
          try {
            await waitForRetryDelay(SESSION_MESSAGE_START_RETRY_BASE_DELAY_MS * attemptNumber, retryController.signal)
          } catch (error) {
            if (!isRequestCancelled(requestId)) throw error
          }
          if (isRequestCancelled(requestId)) {
            const activeRequest = activeAbortControllers.get(sessionId)
            if (activeRequest?.requestId === requestId) {
              activeAbortControllers.delete(sessionId)
            }
            return { ok: true, requestId }
          }
        }
      }

      if (!stream || !streamFinished || !completion) {
        throw new Error('Session message stream did not initialize after retries')
      }
      let relayCancelled = false
      const wechatRelay = createWechatDesktopRelay(session,
        () => relayCancelled || isRequestCancelled(requestId), undefined, (message) => {
          sessionStreamBus.publish(sessionId, { sessionId, agentId: session.agent_id, requestId,
            type: 'delivery-error', error: { message, code: 'WECHAT_DELIVERY_FAILED' } })
          logger.warn('[SessionStreamIpc] WeChat desktop delivery failed', { sessionId, requestId })
        })
      wechatRelay?.sendUser(content)
      void streamFinished.then(() => {
        if (isRequestCancelled(requestId)) {
          return
        }
        sessionStreamBus.publish(sessionId, {
          sessionId,
          agentId: session.agent_id,
          requestId,
          type: 'stream-finished'
        })
      })

      void (async () => {
        try {
          const reader = stream.getReader()
          let firstChunkLogged = false
          const firstChunkWarnTimer = setTimeout(() => {
            if (firstChunkLogged) return
            logger.warn('[SessionStreamIpc][TRACE] waiting too long for first chunk', {
              sessionId,
              requestId,
              waitMs: Date.now() - streamStartedAt,
              hasSubscribers: sessionStreamBus.hasSubscribers(sessionId),
              subscriberCount: sessionStreamBus.subscriberCount(sessionId)
            })
          }, 8000)
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (isRequestCancelled(requestId)) {
              break
            }
            wechatRelay?.collect(value)
            if (!firstChunkLogged) {
              firstChunkLogged = true
              clearTimeout(firstChunkWarnTimer)
            }
            if (value?.type === 'raw' && value.rawValue?.type === 'token-telemetry'
              && isTokenTelemetry(value.rawValue.data)) {
              // Ledger updates remain observable even if context generation/revision is rejected.
              void Promise.resolve().then(() => sessionService.ingestTokenTelemetry(
                session.agent_id, sessionId, value.rawValue.data, contextGeneration
              )).catch(error => logger.warn('[SessionStreamIpc] Token telemetry observer failed', {
                sessionId, error: error instanceof Error ? error.message : String(error)
              }))
            }
            sessionStreamBus.publish(sessionId, {
              sessionId,
              agentId: session.agent_id,
              requestId,
              type: 'chunk',
              chunk: value
            })
          }
          clearTimeout(firstChunkWarnTimer)
          if (isRequestCancelled(requestId)) {
            relayCancelled = true
            await completion.catch(() => undefined)
            return
          }
          const deliveryError = wechatRelay?.error
          // Transport delivery is independent of UI completion and history persistence.
          void wechatRelay?.finish()
          // Finish the UI after all chunks have been delivered, not after DB writes.
          sessionStreamBus.publish(sessionId, {
            sessionId,
            agentId: session.agent_id,
            requestId,
            type: 'complete',
            ...(deliveryError ? { error: { message: deliveryError, code: 'WECHAT_DELIVERY_FAILED' } } : {})
          })
          if (historyPersisted) pendingHistoryWrites.add(requestId)
          void historyPersisted?.then((completionResult) => {
            if (!completionResult?.assistantMessage || isRequestCancelled(requestId)) {
              return
            }
            // Only refresh history when a persisted message was returned.
            broadcastSessionChanged(session.agent_id, sessionId, true, { reason: 'turn-completed', requestId, outcome: 'success' })
          }).catch((error) => {
            logger.error('[SessionStreamIpc] Background history persistence failed', {
              sessionId,
              requestId,
              error: error instanceof Error ? error.message : String(error)
            })
          }).finally(() => pendingHistoryWrites.delete(requestId))
        } catch (error) {
          relayCancelled = true
          if (isRequestCancelled(requestId)) {
            return
          }
          sessionStreamBus.publish(sessionId, {
            sessionId,
            agentId: session.agent_id,
            requestId,
            type: 'error',
            error: { message: error instanceof Error ? error.message : String(error) }
          })
        } finally {
          const activeRequest = activeAbortControllers.get(sessionId)
          if (activeRequest?.requestId === requestId) {
            activeAbortControllers.delete(sessionId)
          }
          clearCancelledRequest(requestId)
        }
      })()

      return { ok: true, requestId }
    } catch (error) {
      const sessionId = String(payload?.sessionId || '').trim()
      const requestId = String(payload?.requestId || '').trim()
      const activeRequest = sessionId ? activeAbortControllers.get(sessionId) : undefined
      if (activeRequest && (!requestId || activeRequest.requestId === requestId)) {
        activeAbortControllers.delete(sessionId)
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ...((error as any)?.code ? { code: String((error as any).code) } : {})
      }
    }
  }

  const handleDraftRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const draftRequest = payload?.draftRequest && typeof payload.draftRequest === 'object'
        ? payload.draftRequest
        : {}
      const action = draftRequest.action === 'create' ? 'create' : 'create'
      if (action !== 'create') {
        return { ok: false, error: 'unsupported draft request action' }
      }

      const width = normalizeDirectDraftDimension(draftRequest.width)
      const height = normalizeDirectDraftDimension(draftRequest.height)
      const name = String(draftRequest.name || '').trim()
      const cover = String(draftRequest.cover || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()

      const toolArgs: Record<string, unknown> = {}
      if (width) toolArgs.width = width
      if (height) toolArgs.height = height
      if (name) toolArgs.name = name
      if (cover) toolArgs.cover = cover
      const normalizedDraftRequest = {
        action: 'create',
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        ...(name ? { name } : {}),
        ...(cover ? { cover } : {})
      }

      const toolCallId = `draft_request_${requestId}`
      const toolResult = await callDraftManagementTool('create_draft', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '创建草稿')
      const createdId = String(toolResponse.output?.draft_id || '').trim()
      if (!toolResponse.success || !createdId || createdId.startsWith('pending:')) {
        throw new Error('创建草稿失败，未获得有效的草稿 ID。请检查草稿列表后重试。')
      }
      const assistantText = buildDirectDraftAssistantText({
        action,
        width,
        height,
        name,
        cover,
        toolResponse
      })
      const assistantBlocks = buildDirectDraftAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: 'completed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              draftRequest: normalizedDraftRequest,
              blocks: [
                `${userMessageId}-main`
              ]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: 'success',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleDraftExportRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedDraftExportRequest = normalizeDirectDraftExportRequest(
        payload?.draftExportRequest && typeof payload.draftExportRequest === 'object'
          ? payload.draftExportRequest as Record<string, unknown>
          : {}
      )
      const drafts = normalizedDraftExportRequest.drafts
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `draft_export_request_${requestId}`
      const toolArgs: Record<string, unknown> = drafts.length === 1
        ? { ...drafts[0] }
        : { drafts: drafts.map((item) => ({ ...item })) }

      const toolResult = await callDraftDownloadTool('export_draft', toolArgs)
      const toolResponse = parseDraftResultText(toolResult)
      const assistantText = buildDirectDraftExportAssistantText({ drafts })
      const assistantBlocks = buildDirectDraftExportAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: 'completed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              draftExportRequest: normalizedDraftExportRequest,
              blocks: [
                `${userMessageId}-main`
              ]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: 'success',
              content: assistantText,
              blocks: assistantBlocks.map((block) => block.id)
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })
      return {
        ok: true,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('handleDraftExportRequest failed', { error: message })
      return { ok: false, error: message }
    }
  }

  const handleDraftDownloadRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedDraftDownloadRequest = normalizeDirectDraftDownloadRequest(
        payload?.draftDownloadRequest && typeof payload.draftDownloadRequest === 'object'
          ? payload.draftDownloadRequest as Record<string, unknown>
          : {}
      )
      const drafts = normalizedDraftDownloadRequest.drafts
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `draft_download_request_${requestId}`
      const toolArgs: Record<string, unknown> = drafts.length === 1
        ? { ...drafts[0] }
        : { drafts: drafts.map((item) => ({ ...item })) }

      const toolResult = await callDraftDownloadTool('download_draft', toolArgs)
      const toolResponse = parseDraftResultText(toolResult)
      const assistantText = buildDirectDraftDownloadAssistantText({ drafts })
      const assistantBlocks = buildDirectDraftDownloadAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: 'completed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              draftDownloadRequest: normalizedDraftDownloadRequest,
              blocks: [
                `${userMessageId}-main`
              ]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: 'success',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleDraftModifyRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedDraftModifyRequest = normalizeDirectDraftModifyRequest(
        payload?.draftModifyRequest && typeof payload.draftModifyRequest === 'object'
          ? payload.draftModifyRequest as Record<string, unknown>
          : {}
      )
      const draftId = normalizedDraftModifyRequest.draftId
      const name = String(normalizedDraftModifyRequest.name || '').trim()
      const cover = String(normalizedDraftModifyRequest.cover || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `draft_modify_request_${requestId}`
      const toolArgs: Record<string, unknown> = {
        draftId,
        ...(name ? { name } : {}),
        ...(cover ? { cover } : {})
      }

      const toolResult = await callDraftManagementTool('modify_draft', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '修改草稿')
      if (!toolResponse.success) throw new Error('修改草稿失败，请检查草稿状态后重试。')
      const assistantText = buildDirectDraftModifyAssistantText({
        draftId,
        name,
        cover
      })
      const assistantBlocks = buildDirectDraftModifyAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: 'completed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              draftModifyRequest: normalizedDraftModifyRequest,
              blocks: [
                `${userMessageId}-main`
              ]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: 'success',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleTextAddRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedTextAddRequest = normalizeDirectTextAddRequest(
        payload?.textAddRequest && typeof payload.textAddRequest === 'object'
          ? payload.textAddRequest as Record<string, unknown>
          : {},
        String(payload?.userContent || '').trim()
      )
      const draftId = String(normalizedTextAddRequest?.draft_id || '').trim()
      const text = String(normalizedTextAddRequest?.text || '').trim()
      const start = Number(normalizedTextAddRequest?.start || 0)
      const end = Number(normalizedTextAddRequest?.end || 0)
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `text_add_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedTextAddRequest }

      const toolResult = await callDraftElementsTool('add_text', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '添加文本')
      const errorCode = String(toolResponse?.error_code || '').trim()
      const responseSuccess = toolResponse.success
      const assistantText = responseSuccess
        ? buildDirectTextAddAssistantText({
            draftId,
            text,
            start,
            end
          })
        : buildDirectTextAddErrorAssistantText({
            draftId,
            text,
            errorCode
          })
      const assistantBlocks = buildDirectTextAddAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              textAddRequest: normalizedTextAddRequest,
              blocks: [
                `${userMessageId}-main`
              ]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: responseSuccess ? 'success' : 'error' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handlePresetAddRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedPresetAddRequest = normalizeDirectPresetAddRequest(
        payload?.presetAddRequest && typeof payload.presetAddRequest === 'object'
          ? payload.presetAddRequest as Record<string, unknown>
          : {}
      )
      const draftId = String(normalizedPresetAddRequest?.draft_id || '').trim()
      const presetId = String(normalizedPresetAddRequest?.preset_id || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `preset_add_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedPresetAddRequest }

      const toolResult = await callDraftElementsTool('add_preset', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '添加预设')
      const errorCode = String(toolResponse?.error_code || '').trim()
      const responseSuccess = toolResponse.success
      const assistantText = responseSuccess
        ? buildDirectPresetAddAssistantText({ draftId, presetId })
        : buildDirectPresetAddErrorAssistantText({
          draftId,
          presetId,
          errorCode
        })
      const assistantBlocks = buildDirectPresetAddAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              presetAddRequest: normalizedPresetAddRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: responseSuccess ? 'success' : 'error' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleAudioAddRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedAudioAddRequest = normalizeDirectAudioAddRequest(
        payload?.audioAddRequest && typeof payload.audioAddRequest === 'object'
          ? payload.audioAddRequest as Record<string, unknown>
          : {}
      )
      const draftId = String(normalizedAudioAddRequest?.draft_id || '').trim()
      const audioUrl = String(normalizedAudioAddRequest?.audio_url || '').trim()
      const musicId = String(normalizedAudioAddRequest?.music_id || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `audio_add_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedAudioAddRequest }

      const toolResult = await callDraftElementsTool('add_audio', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '添加音频')
      const errorCode = String(toolResponse?.error_code || '').trim()
      const responseSuccess = toolResponse.success
      const assistantText = responseSuccess
        ? buildDirectAudioAddAssistantText({ draftId, audioUrl, musicId })
        : buildDirectAudioAddErrorAssistantText({ draftId, audioUrl, musicId, errorCode })
      const assistantBlocks = buildDirectAudioAddAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              audioAddRequest: normalizedAudioAddRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: responseSuccess ? 'success' : 'error' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleImageAddRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedImageAddRequest = normalizeDirectImageAddRequest(
        payload?.imageAddRequest && typeof payload.imageAddRequest === 'object'
          ? payload.imageAddRequest as Record<string, unknown>
          : {}
      )
      const draftId = String(normalizedImageAddRequest?.draft_id || '').trim()
      const imageUrl = String(normalizedImageAddRequest?.image_url || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `image_add_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedImageAddRequest }

      const toolResult = await callDraftElementsTool('add_image', toolArgs, session.id)
      const toolResponse = parseDraftMutationResult(toolResult, '添加图片')
      const errorCode = String(toolResponse?.error_code || '').trim()
      const responseSuccess = toolResponse.success
      const assistantText = responseSuccess
        ? buildDirectImageAddAssistantText({ draftId, imageUrl })
        : buildDirectImageAddErrorAssistantText({ draftId, imageUrl, errorCode })
      const assistantBlocks = buildDirectImageAddAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              imageAddRequest: normalizedImageAddRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: responseSuccess ? 'success' : 'error' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleSpeechRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedSpeechRequest = normalizeDirectSpeechRequest(
        payload?.speechRequest && typeof payload.speechRequest === 'object'
          ? payload.speechRequest as Record<string, unknown>
          : {},
        String(payload?.userContent || '').trim()
      )
      const text = String(normalizedSpeechRequest?.text || '').trim()
      const provider = String(normalizedSpeechRequest?.provider || '').trim()
      const voiceId = String(normalizedSpeechRequest?.voice_id || '').trim()
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `speech_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedSpeechRequest }

      const toolResult = await callSpeechTool('generate_speech', toolArgs, session.id, await ensureSessionWorkspacePath(session))
      const toolResponse = parseDraftResultText(toolResult)
      const errorCode = String(toolResponse?.error_code || toolResponse?.error || toolResponse?.rawText || '').trim()
      const responseSuccess = !toolResult?.isError && toolResponse?.success !== false && !errorCode
      const assistantText = responseSuccess
        ? buildDirectSpeechAssistantText({ text, voiceId, provider, toolResponse })
        : buildDirectSpeechErrorAssistantText({ text, voiceId, provider, errorCode })
      const assistantBlocks = buildDirectSpeechAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              speechRequest: normalizedSpeechRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleSeedAudioRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedSeedAudioRequest = normalizeSeedAudioSubmissionRequestPayload(
        payload?.seedAudioRequest ?? {},
        String(payload?.userContent || '').trim()
      )
      if (!normalizedSeedAudioRequest) throw new Error('Invalid parameter: a Seed Audio request with text_prompt is required')
      const prompt = normalizedSeedAudioRequest.text_prompt
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `seed_audio_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedSeedAudioRequest }

      const toolResult = await callSeedAudioTool('generate_seed_audio', toolArgs, session.id, await ensureSessionWorkspacePath(session))
      const toolResponse = parseDraftResultText(toolResult)
      const errorCode = String(toolResponse?.error_code || toolResponse?.error || toolResponse?.rawText || '').trim()
      const responseSuccess = !toolResult?.isError && toolResponse?.success !== false && !errorCode
      const assistantText = responseSuccess
        ? buildDirectSeedAudioAssistantText({ prompt, toolResponse })
        : buildDirectSeedAudioErrorAssistantText({ prompt, errorCode })
      const assistantBlocks = buildDirectSeedAudioAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              seedAudioRequest: normalizedSeedAudioRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleVoiceConversionRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedVoiceConversionRequest = normalizeDirectVoiceConversionRequest(
        payload?.voiceConversionRequest && typeof payload.voiceConversionRequest === 'object'
          ? payload.voiceConversionRequest as Record<string, unknown>
          : {}
      )
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `voice_conversion_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedVoiceConversionRequest }
      const workspacePath = await ensureSessionWorkspacePath(session)

      const toolResult = await callVoiceConversionTool('submit_voice_conversion_task', toolArgs, workspacePath, session.id)
      const toolResponse = parseDraftResultText(toolResult)
      const errorCode = String(toolResponse?.error_code || toolResponse?.error || toolResponse?.rawText || '').trim()
      const responseSuccess = !toolResult?.isError && toolResponse?.success !== false && !errorCode
      const assistantText = responseSuccess
        ? buildDirectVoiceConversionAssistantText({ toolArgs, toolResponse })
        : buildDirectVoiceConversionErrorAssistantText({ toolArgs, errorCode })
      const assistantBlocks = buildDirectVoiceConversionAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              voiceConversionRequest: normalizedVoiceConversionRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleAiVideoRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedAiVideoRequest = normalizeDirectAiVideoRequest(
        payload?.aiVideoRequest && typeof payload.aiVideoRequest === 'object'
          ? payload.aiVideoRequest as Record<string, unknown>
          : {},
        String(payload?.userContent || '').trim()
      )
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `ai_video_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedAiVideoRequest }

      const toolResult = await callVideoTool('generate_video', toolArgs, session.id, await ensureSessionWorkspacePath(session))
      const toolResponse = parseDraftResultText(toolResult)
      const errorCode = String(toolResponse?.error_code || toolResponse?.error || toolResponse?.rawText || '').trim()
      const responseSuccess = !toolResult?.isError && toolResponse?.success !== false && !errorCode
      const assistantText = responseSuccess
        ? buildDirectAiVideoAssistantText({ toolArgs, toolResponse })
        : buildDirectAiVideoErrorAssistantText({ toolArgs, errorCode }, t)
      const assistantBlocks = buildDirectAiVideoAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              aiVideoRequest: normalizedAiVideoRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleImageGenerateRequest = async (_event: unknown, payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedImageGenerateRequest = normalizeDirectImageGenerateRequest(
        payload?.imageGenerateRequest && typeof payload.imageGenerateRequest === 'object'
          ? payload.imageGenerateRequest as Record<string, unknown>
          : {},
        String(payload?.userContent || '').trim()
      )
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `image_generate_request_${requestId}`
      const toolArgs: Record<string, unknown> = { ...normalizedImageGenerateRequest }

      const toolResult = await callImageGenerateTool(
        'generate_or_edit_image',
        toolArgs,
        createDirectToolProgressExtra(toolCallId, 0.01, 0.99),
        session.id,
        await ensureSessionWorkspacePath(session)
      )
      const toolResponse = parseDraftResultText(toolResult)
      const errorCode = String(toolResponse?.error_code || toolResponse?.error || toolResponse?.rawText || '').trim()
      const responseSuccess = !toolResult?.isError && toolResponse?.success !== false && !errorCode
      const assistantText = responseSuccess
        ? buildDirectImageGenerateAssistantText({ toolArgs, toolResponse })
        : buildDirectImageGenerateErrorAssistantText({ toolArgs, errorCode })
      const assistantBlocks = buildDirectImageGenerateAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolArgs,
        toolResponse,
        assistantText,
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: responseSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              imageGenerateRequest: normalizedImageGenerateRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [
              {
                id: `${userMessageId}-main`,
                messageId: userMessageId,
                type: 'main_text',
                createdAt: createdAtIso,
                status: 'success',
                content: userContent
              }
            ]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: responseSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleDigitalHumanRequest = async (
    _event: unknown,
    payload: DirectDraftRequestPayload = {} as DirectDraftRequestPayload
  ) => {
    try {
      const sessionId = String(payload?.sessionId || '').trim()
      if (!sessionId) return { ok: false, error: 'sessionId is required' }

      const session = await resolveSessionById(sessionId, payload?.agent_id as string | undefined)
      if (!session) return { ok: false, error: 'session not found' }

      const normalizedRequest = normalizeDirectDigitalHumanRequest(
        payload?.digitalHumanRequest && typeof payload.digitalHumanRequest === 'object'
          ? payload.digitalHumanRequest as Record<string, unknown>
          : {},
        String(payload?.userContent || '').trim()
      )
      const mode = String(normalizedRequest.mode || '').trim()
      const provider = String(normalizedRequest.voice_provider || '').trim()
      const packagingTemplate = String(normalizedRequest.packaging_template || '').trim()
      const toolConfig = mode === 'lip_sync'
        ? {
            name: 'create_lip_sync_digital_human',
            fullName: 'mcp__vectcut__digital-human__create_lip_sync_digital_human',
            args: {
              copywriting: normalizedRequest.copywriting,
              voiceId: normalizedRequest.voice_id,
              ...(provider ? { provider } : {}),
              videoUrl: normalizedRequest.video_url
            }
          }
        : mode === 'seedance'
          ? {
              name: 'create_default_image_driven_digital_human',
              fullName: 'mcp__vectcut__digital-human__create_default_image_driven_digital_human',
              args: {
                copywriting: normalizedRequest.copywriting,
                voiceId: normalizedRequest.voice_id,
                imageUrl: normalizedRequest.image_url
              }
            }
          : {
              name: 'create_omni_image_driven_digital_human',
              fullName: 'mcp__vectcut__digital-human__create_omni_image_driven_digital_human',
              args: {
                copywriting: normalizedRequest.copywriting,
                voiceId: normalizedRequest.voice_id,
                ...(provider ? { provider } : {}),
                imageUrl: normalizedRequest.image_url,
                prompt: normalizedRequest.prompt,
                outputResolution: normalizedRequest.output_resolution
              }
            }
      const userContent = String(payload?.userContent || '').trim()
      const createdAtMs =
        typeof payload?.createdAt === 'number' && Number.isFinite(payload.createdAt)
          ? Math.floor(payload.createdAt)
          : Date.now()
      const createdAtIso = new Date(createdAtMs).toISOString()
      const assistantMessageId = String(payload?.assistantMessageId || '').trim() || randomUUID()
      const userMessageId = String(payload?.userMessageId || '').trim() || randomUUID()
      const requestId = String(payload?.requestId || '').trim() || randomUUID()
      const modelId = String(payload?.model || session?.model || '').trim()
      const toolCallId = `digital_human_request_${requestId}`
      const toolArgs = toolConfig.args as Record<string, unknown>
      const displayToolArgs = Object.fromEntries(
        Object.entries(toolArgs).filter(([key, value]) => key !== 'provider' && value !== undefined && value !== '')
      )

      const digitalHumanProgressEnd = packagingTemplate ? 0.7 : 0.99
      const toolResult = await callDigitalHumanTool(
        toolConfig.name,
        toolArgs,
        createDirectToolProgressExtra(toolCallId, 0.01, digitalHumanProgressEnd),
        session.id,
        await ensureSessionWorkspacePath(session)
      )
      const toolResponse = parseDraftResultText(toolResult)
      const hasCompletedStatus = isDirectDigitalHumanResponseComplete(mode, toolResponse)
      const errorCode = String(
        toolResponse?.error_code
        || toolResponse?.error
        || toolResponse?.rawText
        || (!hasCompletedStatus ? '数字人任务尚未完成' : '')
      ).trim()
      const responseSuccess =
        !toolResult?.isError
        && toolResponse?.success !== false
        && !errorCode
        && hasCompletedStatus
      const digitalHumanBlocks = buildDirectDigitalHumanAssistantBlocks({
        assistantMessageId,
        modelId,
        toolCallId,
        toolName: toolConfig.fullName,
        toolArgs: displayToolArgs,
        toolResponse,
        assistantText: '',
        createdAtIso,
        status: responseSuccess ? 'success' : 'error'
      })
      let packagingResponse: Record<string, any> | null = null
      let packagingToolResult: any = null
      let packagingError = ''
      let draftExportResponse: Record<string, any> | null = null
      let draftExportToolResult: any = null
      let draftExportError = ''
      const packagingToolCallId = `koubo_template_request_${requestId}`
      const packagingToolName = 'mcp__vectcut__koubo-template__submit_koubo_template_task'
      const draftExportToolCallId = `draft_export_request_${requestId}`
      const draftExportToolName = 'mcp__vectcut__draft-download__export_draft'
      const packagingArgs = packagingTemplate
        ? buildDirectDigitalHumanPackagingArgs({
            template: packagingTemplate,
            videoUrl: getDirectDigitalHumanVideoUrl(toolResponse),
            copywriting: normalizedRequest.copywriting
          })
        : null

      if (responseSuccess && packagingArgs) {
        if (!packagingArgs.videoUrl) {
          packagingError = '数字人结果中没有可用于智能包装的视频链接'
        } else {
          try {
            packagingToolResult = await callKouboTemplateTool(
              'submit_koubo_template_task',
              packagingArgs,
              createDirectToolProgressExtra(toolCallId, 0.7, 0.99),
              session.id
            )
            packagingResponse = parseDraftResultText(packagingToolResult)
            packagingError = String(
              packagingResponse?.error
              || packagingResponse?.rawText
              || (packagingResponse?.success === false ? packagingResponse?.message : '')
              || ''
            ).trim()
          } catch (error) {
            // A later stage must not discard the already generated video.
            packagingError = error instanceof Error ? error.message : String(error)
            packagingResponse = { error: packagingError }
          }
        }
      }

      const packagingSuccess = !packagingTemplate
        || (Boolean(packagingResponse) && !packagingToolResult?.isError && packagingResponse?.success !== false && !packagingError)
      const draftExportArgs = packagingTemplate && packagingSuccess
        ? buildPackagedDraftExportArgs(packagingResponse, packagingTemplate)
        : null

      if (responseSuccess && packagingSuccess && packagingTemplate) {
        if (!draftExportArgs) {
          draftExportError = '智能包装结果中没有可导出的草稿 ID'
        } else {
          try {
            draftExportToolResult = await callDraftDownloadTool('export_draft', draftExportArgs)
            draftExportResponse = parseDraftResultText(draftExportToolResult)
            draftExportError = String(
              draftExportResponse?.error
              || draftExportResponse?.rawText
              || ''
            ).trim()
          } catch (error) {
            draftExportError = error instanceof Error ? error.message : String(error)
            draftExportResponse = { error: draftExportError }
          }
        }
      }

      const draftExportSuccess = !packagingTemplate
        || (
          packagingSuccess
          && Boolean(draftExportArgs)
          && !draftExportToolResult?.isError
          && Number(draftExportResponse?.accepted || 0) > 0
          && !draftExportError
        )
      const overallSuccess = responseSuccess && packagingSuccess && draftExportSuccess
      let assistantText = ''
      if (!responseSuccess) {
        assistantText = buildDirectDigitalHumanErrorAssistantText({ mode, errorCode })
      } else if (!packagingSuccess) {
        assistantText = [
          buildDirectDigitalHumanAssistantText({ mode, toolResponse }),
          '',
          '智能包装失败。',
          packagingError ? `- 错误信息：${packagingError}` : ''
        ].filter(Boolean).join(EOL)
      } else if (!draftExportSuccess) {
        assistantText = [
          buildDirectDigitalHumanAssistantText({
            mode,
            toolResponse,
            packagingTemplate,
            packagingResponse: packagingResponse || undefined
          }),
          '',
          '自动导出草稿失败。',
          draftExportError ? `- 错误信息：${draftExportError}` : ''
        ].filter(Boolean).join(EOL)
      } else {
        assistantText = buildDirectDigitalHumanAssistantText({
          mode,
          toolResponse,
          packagingTemplate,
          packagingResponse: packagingResponse || undefined,
          autoExported: Boolean(packagingTemplate)
        })
      }
      const packagingBlocks = responseSuccess && packagingArgs
        ? buildDirectDigitalHumanAssistantBlocks({
            assistantMessageId,
            modelId,
            toolCallId: packagingToolCallId,
            toolName: packagingToolName,
            toolArgs: packagingArgs,
            toolResponse: packagingResponse || { error: packagingError },
            assistantText: '',
            createdAtIso,
            status: packagingSuccess ? 'success' : 'error'
          })
        : []
      const draftExportBlocks = responseSuccess && packagingSuccess && draftExportArgs
        ? buildDirectDigitalHumanAssistantBlocks({
            assistantMessageId,
            modelId,
            toolCallId: draftExportToolCallId,
            toolName: draftExportToolName,
            toolArgs: draftExportArgs,
            toolResponse: draftExportResponse || { error: draftExportError },
            assistantText: '',
            createdAtIso,
            status: draftExportSuccess ? 'success' : 'error'
          })
        : []
      const assistantBlocks = [
        digitalHumanBlocks[0],
        ...(packagingBlocks.length > 0 ? [packagingBlocks[0]] : []),
        ...(draftExportBlocks.length > 0 ? [draftExportBlocks[0]] : []),
        {
          ...digitalHumanBlocks[digitalHumanBlocks.length - 1],
          content: assistantText,
          status: overallSuccess ? 'success' : 'error'
        }
      ]

      const activeSegment = await ensureDirectRequestSegment(session)
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId,
        topicId: session.id,
        segmentId: activeSegment.id,
        userMessageId,
        assistantMessageId,
        userText: userContent,
        assistantText,
        startedAt: createdAtIso,
        completedAt: createdAtIso,
        status: overallSuccess ? 'completed' : 'failed'
      })

      const topicId = `agent-session:${session.id}`
      const persisted = await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: userMessageId,
              role: 'user',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              status: 'success',
              digitalHumanRequest: normalizedRequest,
              blocks: [`${userMessageId}-main`]
            },
            blocks: [{
              id: `${userMessageId}-main`,
              messageId: userMessageId,
              type: 'main_text',
              createdAt: createdAtIso,
              status: 'success',
              content: userContent
            }]
          } as any
        },
        assistant: {
          createdAt: createdAtIso,
          payload: {
            message: {
              id: assistantMessageId,
              role: 'assistant',
              assistantId: session.agent_id,
              topicId,
              createdAt: createdAtIso,
              updatedAt: createdAtIso,
              status: overallSuccess ? 'success' : 'error',
              blocks: assistantBlocks.map((block) => block.id),
              modelId
            },
            blocks: assistantBlocks
          } as any
        }
      })

      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: 'success' })

      return {
        ok: true,
        requestId,
        toolResponse,
        assistantText,
        assistantBlocks,
        persisted
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const handleReversePromptRequest = async (_event: unknown, payload: DirectDraftRequestPayload) => {
    const sessionId = String(payload?.sessionId || '').trim()
    const requestId = String(payload?.requestId || '').trim() || randomUUID()
    const controller = new AbortController()
    try {
      const isSubtitle = Boolean(payload?.subtitleRecognitionRequest)
      const isVideo = Boolean(payload?.videoUnderstandRequest)
      const request = isVideo ? normalizeVideoUnderstandRequest(payload.videoUnderstandRequest) : isSubtitle
        ? normalizeSubtitleRecognitionRequest(payload.subtitleRecognitionRequest)
        : normalizeReversePromptRequest(payload?.reversePromptRequest)
      const session = await resolveSessionById(sessionId, payload?.agent_id)
      if (!session) throw new Error('session not found')
      if (activeAbortControllers.has(sessionId)) throw new Error('当前会话已有任务正在执行')
      activeAbortControllers.set(sessionId, { controller, requestId })
      const assistantMessageId = payload.assistantMessageId || randomUUID()
      const userMessageId = payload.userMessageId || randomUUID()
      const createdAt = new Date(payload.createdAt || Date.now()).toISOString()
      const modelId = String(payload.model || session.model || '')
      let workspacePath: string | undefined
      if (isSubtitle || isVideo) {
        workspacePath = (session.configuration as any)?.selected_workspace_path || session.accessible_paths?.[0]
        if (!workspacePath) {
          workspacePath = path.join(getDefaultAgentWorkspacePath(session.agent_id), session.id)
          fs.mkdirSync(workspacePath, { recursive: true })
          await sessionService.updateSession(session.agent_id, session.id, {
            accessible_paths: [workspacePath],
            configuration: { ...session.configuration, selected_workspace_path: workspacePath } as any
          })
        }
      }
      const server = isVideo ? new VideoUnderstandServer(workspacePath)
        : isSubtitle ? new SubtitleRecognitionServer(workspacePath) : new SocialCopywritingServer()
      let parsed
      let failure: string | undefined
      try {
        const callTool = (server.mcpServer.server as any)?._requestHandlers?.get('tools/call')
        if (typeof callTool !== 'function') throw new Error(isSubtitle ? '字幕识别工具未注册' : '反推提示词工具未注册')
        const result = isVideo ? await (server as VideoUnderstandServer).executeDirectRequest(request, {
          signal: controller.signal, requestId,
          _meta: { progressToken: `video_understand_request_${requestId}` },
          sendNotification: async (notification) => {
            windowService.getMainWindow()?.webContents.send(IpcChannel.Mcp_Progress, {
              callId: `video_understand_request_${requestId}`,
              progress: notification.params.progress / (notification.params.total || 100),
              message: notification.params.message,
            })
          },
        }) : isSubtitle ? await (server as SubtitleRecognitionServer).executeDirectRequest(request, {
          signal: controller.signal, requestId,
          _meta: { progressToken: `subtitle_recognition_request_${requestId}` },
          sendNotification: async (notification) => {
            windowService.getMainWindow()?.webContents.send(IpcChannel.Mcp_Progress, {
              callId: `subtitle_recognition_request_${requestId}`,
              progress: notification.params.progress / (notification.params.total || 100),
              message: notification.params.message
            })
          }
        }) : await callTool({
          method: 'tools/call',
          params: { name: 'derive_copy_prompt', arguments: request }
        }, {
          signal: controller.signal,
          requestId,
          toolCallId: `reverse_prompt_request_${requestId}`,
          sendNotification: async () => {}
        })
        if (controller.signal.aborted) return { ok: false, aborted: true }
        try {
          parsed = isVideo ? parseVideoUnderstandResult(result)
            : isSubtitle ? parseSubtitleRecognitionResult(result, request) : parseReversePromptResult(result)
        } catch (error) {
          const toolResponse = (error as Error & { toolResponse?: Record<string, unknown> }).toolResponse
          if (!toolResponse) throw error
          failure = error instanceof Error ? error.message : String(error)
          parsed = { response: toolResponse, assistantText: isVideo ? `逐帧拉片失败：${failure}` : isSubtitle ? `字幕识别失败：${failure}` : '' }
        }
      } finally {
        await server.mcpServer.close()
      }
      const { response, assistantText } = parsed
      const assistantBlocks = (isVideo ? buildVideoUnderstandBlocks : isSubtitle ? buildSubtitleRecognitionBlocks : buildReversePromptBlocks)({
        assistantMessageId, requestId, request, modelId, createdAt,
        status: failure ? 'error' : 'success', response, assistantText
      })
      const activeSegment = await ensureDirectRequestSegment(session)
      if (controller.signal.aborted) return { ok: false, aborted: true }
      const completedAt = new Date().toISOString()
      const turnId = `turn_${randomUUID()}`
      await agentTurnRepository.save({
        id: turnId, topicId: session.id, segmentId: activeSegment.id,
        userMessageId, assistantMessageId, userText: String(payload.userContent || ''),
        assistantText, startedAt: createdAt, completedAt, status: failure ? 'failed' : 'completed'
      })
      const topicId = `agent-session:${session.id}`
      await persistDirectRequestExchange({
        turnId,
        sessionId: session.id,
        agentSessionId: session.id,
        user: {
          createdAt,
          payload: {
            message: {
              id: userMessageId, role: 'user', assistantId: session.agent_id, topicId,
              createdAt, status: 'success',
              [isVideo ? 'videoUnderstandRequest' : isSubtitle ? 'subtitleRecognitionRequest' : 'reversePromptRequest']: { ...request, requestId },
              blocks: [`${userMessageId}-main`]
            },
            blocks: [{
              id: `${userMessageId}-main`, messageId: userMessageId, type: 'main_text',
              createdAt, status: 'success', content: String(payload.userContent || '')
            }]
          } as any
        },
        assistant: {
          createdAt,
          payload: {
            message: {
              id: assistantMessageId, role: 'assistant', assistantId: session.agent_id, topicId,
              createdAt, updatedAt: completedAt, status: failure ? 'error' : 'success', modelId,
              ...(failure ? { error: { message: failure } } : {}),
              blocks: assistantBlocks.map((block) => block.id)
            },
            blocks: assistantBlocks
          } as any
        }
      })
      broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'turn-completed', requestId, outcome: failure ? 'error' : 'success' })
      return { ok: !failure, ...(failure ? { error: failure } : {}), assistantText, assistantBlocks }
    } catch (error) {
      return { ok: false, aborted: controller.signal.aborted, error: error instanceof Error ? error.message : String(error) }
    } finally {
      if (activeAbortControllers.get(sessionId)?.controller === controller) {
        activeAbortControllers.delete(sessionId)
      }
    }
  }

  const handleSessionCreate = async (_event: unknown, payload: any = {}) => {
    try {
      const agentId = String(payload?.agent_id || DEFAULT_RUNTIME_AGENT_ID).trim() || DEFAULT_RUNTIME_AGENT_ID
      const { agent_id, ...req } = payload || {}
      const normalizedReq: any = { ...req }
      const rawModel = String(normalizedReq?.model || '').trim()
      const normalizedModel = await normalizeProviderModelId(rawModel)
      const effectiveModel = normalizedModel || rawModel
      if (effectiveModel) {
        normalizedReq.model = effectiveModel
      } else {
        delete normalizedReq.model
      }

      if (!Array.isArray(normalizedReq.accessible_paths)) {
        normalizedReq.accessible_paths = []
      }

      if (agentId === DEFAULT_RUNTIME_AGENT_ID) {
        const ensured = await ensureDefaultAgentExists(normalizedReq.model)
        if (!ensured) {
          return { ok: false, error: 'Agent not found' }
        }
      }

      const session = await sessionService.createSession(agentId, normalizedReq)
      return { ok: true, session }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  let workspaceMutationPending = false
  const pendingWorkspaceRequests = new Map<symbol, string[] | null>()
  const guardWorkspaceRequest = (handler: (...args: any[]) => any, resolveWorkspace = true) => async (...args: any[]) => {
    if (workspaceMutationPending) return { ok: false, error: '工作空间正在重命名，请稍后重试' }
    const request = Symbol()
    // Keep an unresolved request protected until its workspace has been loaded.
    pendingWorkspaceRequests.set(request, null)
    pendingSessionRequests++
    try {
      const payload = args[1] || {}
      const sessionId = String(payload.sessionId || payload.id || '').trim()
      if (sessionId && resolveWorkspace) {
        const session = await resolveSessionById(sessionId, payload.agent_id)
        if (session) pendingWorkspaceRequests.set(request,
          [...getWorkspaceActivityPaths(session), ...getWorkspaceActivityPaths(payload)])
      }
      return await handler(...args)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      pendingWorkspaceRequests.delete(request)
      pendingSessionRequests--
    }
  }
  ipcMain.handle('app:artifacts-sync', async (event, payload = {}) => {
    if (event.sender !== windowService.getMainWindow()?.webContents) throw new Error('Untrusted sender')
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
    if (!sessionId || !await resolveSessionById(sessionId)) throw new Error('Unknown session')
    return syncLegacyArtifacts(sessionId, payload.items)
  })
  ipcMain.handle('app:artifact-preview-resolve', async (event, payload = {}) => {
    const mainContents = windowService.getMainWindow()?.webContents
    if (!mainContents || event.sender !== mainContents || !event.senderFrame || event.senderFrame !== mainContents.mainFrame) {
      throw new Error('Untrusted sender')
    }
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : ''
    const artifactId = payload?.artifactId
    if (!isMarkdownArtifactId(artifactId)) throw new Error('Invalid artifact ID')
    if (!sessionId || !await resolveSessionById(sessionId)) throw new Error('Unknown session')
    const { listArtifacts } = await import('@main/services/artifactIndex')
    const artifact = listArtifacts(sessionId).find((item) => item.id === artifactId)
    if (!artifact) return { status: 'not-found' }
    if (artifact.type === 'project') return { status: 'project' }
    if (artifact.type === 'draft') return { status: 'unsupported' }
    const filePath = artifact.filePath
    if (!filePath || !path.isAbsolute(filePath)) return { status: 'unreadable' }
    try {
      if (!(await fs.promises.stat(filePath)).isFile()) return { status: 'unreadable' }
      await fs.promises.access(filePath, fs.constants.R_OK)
    } catch {
      return { status: 'unreadable' }
    }
    return { status: 'file', filePath }
  })
  // 路径只从产物索引取，渲染进程传不了任意路径。
  ipcMain.handle('app:project-preview-open', async (event, payload = {}) => {
    if (event.sender !== windowService.getMainWindow()?.webContents) throw new Error('Untrusted sender')
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
    const artifactId = typeof payload.artifactId === 'string' ? payload.artifactId.trim() : ''
    if (!sessionId || !await resolveSessionById(sessionId)) throw new Error('Unknown session')
    const { listArtifacts } = await import('@main/services/artifactIndex')
    const artifact = listArtifacts(sessionId, 'project').find((item) => item.id === artifactId)
    if (!artifact?.filePath || !artifact.workspaceRoot) throw new Error('剪辑工程产物不存在')
    const { requestPreviewTab } = await import('@main/mcpServers/vectcut-project/previewTab')
    return requestPreviewTab(artifact.filePath, artifact.workspaceRoot)
  })
  ipcMain.handle(IpcChannel.CherryChatStream_WorkspaceRename, async (_event, payload = {}) => {
    const isBusy = () => isWorkspaceRunning(payload.source)
      || [...pendingWorkspaceRequests.values()].some((paths) => paths === null || workspacePathsOverlap(payload.source, paths))
    if (workspaceMutationPending || isBusy()) {
      return { ok: false, error: '存在运行中的会话或工作空间操作，请等待该工作空间的任务结束后重命名' }
    }
    workspaceMutationPending = true
    workspaceActivity.renaming = true
    try {
      const result = await sessionService.renameWorkspace(payload.source, payload.name, isBusy)
      for (const session of result.sessions) broadcastSessionChanged(session.agent_id, session.id, true, { reason: 'metadata' })
      return { ok: true, ...result }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally { workspaceMutationPending = false; workspaceActivity.renaming = false }
  })
  ipcMain.handle(LegacyChannels.SessionCreate, guardWorkspaceRequest(handleSessionCreate))
  ipcMain.handle(LegacyChannels.SessionGet, guardWorkspaceRequest(handleSessionGet, false))
  ipcMain.handle(LegacyChannels.SessionList, guardWorkspaceRequest(handleSessionList))
  ipcMain.handle(LegacyChannels.SessionMessageList, guardWorkspaceRequest(handleSessionMessageList, false))
  ipcMain.handle(LegacyChannels.SessionMessageCreate, guardWorkspaceRequest(handleSessionMessageCreate))

  ipcMain.handle(CherryChannels.SessionCreate, guardWorkspaceRequest(handleSessionCreate))
  ipcMain.handle(CherryChannels.SessionGet, guardWorkspaceRequest(handleSessionGet, false))
  ipcMain.handle(IpcChannel.CherryChatStream_TokenStats, guardWorkspaceRequest(handleTokenStats, false))
  ipcMain.handle(IpcChannel.CherryChatStream_EditingMemoryGet, handleEditingMemoryGet)
  ipcMain.handle(IpcChannel.CherryChatStream_EditingMemorySave, handleEditingMemorySave)
  ipcMain.handle(CherryChannels.SessionUpdate, guardWorkspaceRequest(handleSessionUpdate))
  ipcMain.handle(CherryChannels.SessionDelete, guardWorkspaceRequest(handleSessionDelete))
  ipcMain.handle(CherryChannels.SessionList, guardWorkspaceRequest(handleSessionList))
  ipcMain.handle(CherryChannels.SessionMessageList, guardWorkspaceRequest(handleSessionMessageList, false))
  ipcMain.handle(CherryChannels.SessionMessageCreate, guardWorkspaceRequest(handleSessionMessageCreate))
  ipcMain.handle(IpcChannel.CherryChatStream_DraftRequest, guardWorkspaceRequest(handleDraftRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_DraftModifyRequest, guardWorkspaceRequest(handleDraftModifyRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_TextAddRequest, guardWorkspaceRequest(handleTextAddRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_PresetAddRequest, guardWorkspaceRequest(handlePresetAddRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_AudioAddRequest, guardWorkspaceRequest(handleAudioAddRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_ImageAddRequest, guardWorkspaceRequest(handleImageAddRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_SpeechRequest, guardWorkspaceRequest(handleSpeechRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_SeedAudioRequest, guardWorkspaceRequest(handleSeedAudioRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_VoiceConversionRequest, guardWorkspaceRequest(handleVoiceConversionRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_AiVideoRequest, guardWorkspaceRequest(handleAiVideoRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_ImageGenerateRequest, guardWorkspaceRequest(handleImageGenerateRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_DigitalHumanRequest, guardWorkspaceRequest(handleDigitalHumanRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_ReversePromptRequest, guardWorkspaceRequest(handleReversePromptRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_SubtitleRecognitionRequest, guardWorkspaceRequest(handleReversePromptRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_DraftExportRequest, guardWorkspaceRequest(handleDraftExportRequest))
  ipcMain.handle(IpcChannel.CherryChatStream_DraftDownloadRequest, guardWorkspaceRequest(handleDraftDownloadRequest))

  // Keep the process-lifetime subscription independent of the window lifetime.
  // The invalidation carries no workspace identifiers or memory contents.
  let editingMemoryChangeTimer: ReturnType<typeof setTimeout> | undefined
  editingMemoryStore.subscribe(() => {
    if (editingMemoryChangeTimer) return
    editingMemoryChangeTimer = setTimeout(() => {
      editingMemoryChangeTimer = undefined
      const mainWindow = windowService.getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send(IpcChannel.CherryChatStream_EditingMemoryChanged)
      }
    }, 50)
  })

  sessionStreamIpcRegistered = true
  logger.info('[SessionStreamIpc] IPC registration completed')
}

export function broadcastSessionChanged(
  agentId: string,
  sessionId: string,
  headless?: boolean,
  change?: { reason: 'metadata' | 'turn-started' | 'turn-completed' | 'token-stats' | 'deleted'; tokenStats?: SessionTokenStatsSnapshot; outcome?: 'success' | 'error' | 'cancelled'; requestId?: string; turnId?: string }
): void {
  const mainWindow = windowService.getMainWindow()
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IpcChannel.AgentSession_Changed, { agentId, sessionId, headless: !!headless, ...change })
  } else {
    logger.warn('[SessionStreamIpc] Skipped AgentSession_Changed broadcast: main window unavailable', {
      agentId,
      sessionId,
      headless: !!headless
    })
  }
}

// WeChat incoming turns are persisted by main; live events go straight to the window
// so a renderer that has not subscribed to the session yet still receives them.
export function broadcastSessionStreamEvent(event: SessionStreamChunk): void {
  const mainWindow = windowService.getMainWindow()
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IpcChannel.CherryChatStream_Chunk, event)
  }
}
