import { DurableSession, buildSessionContext, createCompactionSummaryMessage, convertToLlm } from './durable-session'
import * as durableSession from './durable-session'
import { DurableAgentAdapter, formatSkillInvocation, configureAgentRuntime } from './durable-agent'
import * as nativeTools from './native-tools'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { CanUseTool, Options } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool as McpTool } from '@modelcontextprotocol/sdk/types.js'
import type { TextStreamPart } from 'ai'
import { net } from 'electron'

import { isWin } from '@main/constant'
import { loggerService } from '@logger'
import { findGitBash, validateGitBashPath } from '@main/utils/process'
import type { MCPProgressEvent } from '@shared/config/types'
import { isAskUserQuestionTool } from '@shared/userInteraction'
import { IpcChannel } from '@shared/IpcChannel'
import { buildVectcutMcpToolName } from '@shared/mcp'
import { limitInlineToolPayload } from '@shared/sessionPayloadLimits'

import type { AgentStreamEvent } from '../../../interfaces/AgentStreamInterface'
import { SqlitePiSessionStorage } from '../../../database/repositories/piSessionStorage'
import { windowService } from '@main/services/WindowService'
import type { ClaudeRuntimeEnvironment, CustomReasoningSnapshot } from '../runtime/build-runtime'
import { applyCustomReasoningPatch } from '../reasoning-map'
import { isVectcutGatewayUrl } from '../../../gatewayAuth'
import type { ClaudeCodeInvokeContext } from '../runtime/types'
import type { PendingFileChangeSnapshot } from '../tools/runtime-file-helpers'
import { searchCodemodeTools, type CodemodeSearchEntry } from './codemode-search'
import { resolveMcpProgressCallIds } from './mcp-progress-call-id-map'
import { preserveMcpResult, projectMcpArtifactForContext } from './mcp-result-storage'
import { ImageInspectionState } from './image-inspection-state'
import { normalizeImageGenerationArguments } from './image-generation-action'
import { buildImageInputGuidance, createReadImageContextProjector } from './read-image-context'
import { createModelImageContextProjector, modelReadImageProcessor, normalizeModelImageContent } from './model-images'
import { createContextCompactor, type ContextCompactionProgress } from './context-compaction'
import { createTokenTelemetryCollector, type TokenTelemetryCollector } from './token-telemetry'
import { getPromptTokenSources } from '../runtime/prompt-provenance'

const logger = loggerService.withContext('ClaudeCodeHarness')

function throwIfCancelled(signal?: AbortSignal): void {
  signal?.throwIfAborted()
}

function isCancellation(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')
}

async function runBootstrapStep<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  throwIfCancelled(signal)
  const result = await run()
  throwIfCancelled(signal)
  return result
}

const MAX_RECORDED_PROJECTION_EVENTS = 200
const WORKSPACE_UPLOAD_TOOL_NAME = buildVectcutMcpToolName('file-upload', 'upload_file_to_oss')
const IMAGE_UNDERSTAND_TOOL_NAME = buildVectcutMcpToolName('image-understand', 'inspect_image')
const WORKSPACE_UPLOAD_TIMEOUT_MS = 3 * 60 * 1000

export type ClaudeCodeHarnessProjectionEvent = {
  kind: 'chunk' | 'lifecycle' | 'error'
  streamEventType: AgentStreamEvent['type']
  timestamp: string
  traceId: string
  topicId: string
  turnId?: string
  segmentId?: string
  piSessionId: string
  chunkType?: TextStreamPart<any>['type']
  errorMessage?: string
}

export type PiNestedToolEvent =
  | {
      type: 'update'
      toolCallId: string
      toolName: string
    }
  | {
      type: 'start'
      toolCallId: string
      toolName: string
      input: Record<string, unknown>
    }
  | {
      type: 'success'
      toolCallId: string
      toolName: string
      input: Record<string, unknown>
      result: unknown
    }
  | {
      type: 'error'
      toolCallId: string
      toolName: string
      input: Record<string, unknown>
      error: unknown
    }

type PiAgentCoreModule = typeof import('./pi-runtime')
type PiNodeModule = {
  NodeExecutionEnv: new (options: {
    cwd: string
    shellPath?: string
    shellEnv?: NodeJS.ProcessEnv
  }) => import('./native-tools').ExecutionEnv
}
type PiAiModule = typeof import('@earendil-works/pi-ai')
type PiCodemodeModule = typeof import('@earendil-works/pi-codemode')
type PiCodemodeTool = import('@earendil-works/pi-codemode').CodemodeTool
type PiApiModule = {
  stream: unknown
  streamSimple: unknown
}
type PiSession = import('./durable-session').DurableSession
type PiSessionStorage = import('./durable-session').SessionStorage
type PiAgentHarness = import('./durable-agent').DurableAgentAdapter
type PiMutableModels = import('@earendil-works/pi-ai').MutableModels
type PiModel = import('@earendil-works/pi-ai').Model<string>
type PiProvider = import('@earendil-works/pi-ai').Provider<string>
type PiStopReason = import('@earendil-works/pi-ai').StopReason
type PiUsage = import('@earendil-works/pi-ai').Usage
type PiTextContent = import('@earendil-works/pi-ai').TextContent
type PiImageContent = import('@earendil-works/pi-ai').ImageContent
type PiAgentHarnessTool = import('./native-tools').HostTool

type PiPackageBridge = {
  agentCore: PiAgentCoreModule
  agentNode: PiNodeModule
  piAi: PiAiModule
  piCodemode: PiCodemodeModule
  anthropicMessagesApi: PiApiModule
  openAiCompletionsApi: PiApiModule
  openAiResponsesApi: PiApiModule
  azureOpenAiResponsesApi: PiApiModule
}

type PiMcpClientBridge = {
  serverKey: string
  client: Client
  timeoutMs?: number
  longRunning?: boolean
  close(): Promise<void>
}

function resolveRuntimeMcpNamespace(serverKey: string): string {
  if (serverKey === 'filesystem') {
    return 'filesystem-server'
  }
  return serverKey
}

type PiRuntimeBridge = {
  storage: PiSessionStorage
  session: PiSession
  models: PiMutableModels
  provider: PiProvider
  model: PiModel
  tokenLimits?: ClaudeRuntimeEnvironment['modelTokenLimits']
  tokenTelemetry?: TokenTelemetryCollector
  unsubscribeTokenTelemetry?: () => void
  flushTokenTelemetryQueue?: () => Promise<void>
  harness: PiAgentHarness
  tools: PiAgentHarnessTool[]
  mcpClients: PiMcpClientBridge[]
  subscribeNestedToolEvents(listener: (event: PiNestedToolEvent) => void | Promise<void>): () => void
  contextCompaction?: {
    getFailure(): Error | undefined
    isCompacting(): boolean
    subscribe(listener: (event: ContextCompactionProgress) => void): () => void
  }
}

export type ClaudeCodeHarnessAdapter = {
  enabled: boolean
  mode: 'disabled' | 'local-adapter' | 'pi-npm'
  importStrategy: 'local-adapter' | 'npm-native-import'
  invokeContext: ClaudeCodeInvokeContext
  packageBridge?: PiPackageBridge
  runtimeBridge?: PiRuntimeBridge
  packageStatus?: {
    agentCoreLoaded: boolean
    piAiLoaded: boolean
    runtimeBootstrapped?: boolean
    bootstrapProviderId?: string
    bootstrapModelId?: string
    bridgedToolCount?: number
    bridgedMcpServerCount?: number
    agentCoreExportsPreview: string[]
    piAiExportsPreview: string[]
    loaderError?: string
  }
  appendUserPrompt(text: string): void
  appendAssistantResponse(input: { text: string; stopReason?: PiStopReason; errorMessage?: string }): void
  recordProjectionEvent(event: Omit<ClaudeCodeHarnessProjectionEvent, 'timestamp'>): void
  getProjectionEvents(): ClaudeCodeHarnessProjectionEvent[]
}

function persistSessionEntry(promise: Promise<unknown>, entryType: string, traceId: string): void {
  void promise.catch((error) => {
    logger.warn('[AgentCore] failed to persist pi session entry', {
      entryType,
      traceId,
      error: error instanceof Error ? error.message : String(error)
    })
  })
}

function createEmptyUsage(): PiUsage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0
    }
  }
}

const nativeDynamicImport = new Function('specifier', 'return import(specifier)') as <TModule>(
  specifier: string
) => Promise<TModule>

async function tryLoadPiPackageBridge(): Promise<PiPackageBridge> {
  const [agentCore, agentNode, piAi, piCodemode, anthropicMessagesApi, openAiCompletionsApi, openAiResponsesApi, azureOpenAiResponsesApi] = await Promise.all([
    nativeDynamicImport<typeof import('@earendil-works/pi-agent-core')>('@earendil-works/pi-agent-core'),
    nativeDynamicImport<typeof import('@earendil-works/pi-coding-agent')>('@earendil-works/pi-coding-agent'),
    nativeDynamicImport<PiAiModule>('@earendil-works/pi-ai'),
    nativeDynamicImport<PiCodemodeModule>('@earendil-works/pi-codemode'),
    nativeDynamicImport<PiApiModule>('@earendil-works/pi-ai/api/anthropic-messages'),
    nativeDynamicImport<PiApiModule>('@earendil-works/pi-ai/api/openai-completions'),
    nativeDynamicImport<PiApiModule>('@earendil-works/pi-ai/api/openai-responses'),
    nativeDynamicImport<PiApiModule>('@earendil-works/pi-ai/api/azure-openai-responses')
  ])

  configureAgentRuntime(agentCore.Agent)
  nativeTools.configureCodingTools(agentNode)
  return {
    agentCore: { ...agentCore, ...durableSession, ...nativeTools, DurableAgentAdapter, configureAgentRuntime, formatSkillInvocation,
      calculateContextTokens: agentNode.calculateContextTokens, estimateTokens: agentNode.estimateTokens, serializeConversation: agentNode.serializeConversation,
      buildSessionContext, createCompactionSummaryMessage, convertToLlm },
    agentNode: { NodeExecutionEnv: nativeTools.NodeExecutionEnv },
    piAi,
    piCodemode,
    anthropicMessagesApi,
    openAiCompletionsApi,
    openAiResponsesApi,
    azureOpenAiResponsesApi
  }
}

function mapProviderApiType(runtimeEnvironment: ClaudeRuntimeEnvironment): 'anthropic-messages' | 'openai-completions' {
  const providerType = String(runtimeEnvironment.modelInfo.provider?.type || '').trim()
  if (providerType === 'anthropic') return 'anthropic-messages'
  return 'openai-completions'
}

function summarizeValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function resolveWorkspaceUploadArguments(
  invokeContext: ClaudeCodeInvokeContext,
  rawParams: Record<string, unknown>
): Record<string, unknown> {
  const params = { ...rawParams }
  const filePath = typeof params.filePath === 'string' ? params.filePath.trim() : ''
  const base64Data = typeof params.base64Data === 'string' ? params.base64Data.trim() : ''
  const dataUrl = typeof params.dataUrl === 'string' ? params.dataUrl.trim() : ''
  if (filePath || base64Data || dataUrl) {
    return params
  }

  const attachedImages = Array.isArray(invokeContext.runtime.images) ? invokeContext.runtime.images : []
  if (attachedImages.length === 0) {
    return params
  }

  const requestedIndex = Number(params.attachmentIndex ?? params.imageIndex ?? params.image_index ?? (attachedImages.length === 1 ? 1 : 0))
  const normalizedIndex = Number.isFinite(requestedIndex) ? Math.max(1, Math.floor(requestedIndex)) : 0
  const image = normalizedIndex > 0 ? attachedImages[normalizedIndex - 1] : undefined
  if (!image?.data) {
    return params
  }

  params.base64Data = image.data
  params.contentType = typeof params.contentType === 'string' && params.contentType.trim() ? params.contentType : image.mediaType
  params.attachmentIndex = normalizedIndex
  return params
}

export function resolveShellExecutable(env: Record<string, string>): string {
  if (!isWin) {
    return process.env.SHELL || '/bin/bash'
  }

  const configuredGitBashPath = validateGitBashPath(env.CLAUDE_CODE_GIT_BASH_PATH)
  if (configuredGitBashPath) {
    return configuredGitBashPath
  }

  const discoveredGitBashPath = findGitBash()
  if (discoveredGitBashPath) {
    return discoveredGitBashPath
  }

  throw new Error(
    'Git Bash is required for shell execution on Windows, but no valid bash.exe was found. Ensure bundled PortableGit is packaged correctly or set CLAUDE_CODE_GIT_BASH_PATH.'
  )
}

export function buildPiBashTool(input: {
  agentCore: PiAgentCoreModule
  agentNode: PiNodeModule
  cwd: string
  env: Record<string, string>
}): PiAgentHarnessTool {
  const nativeTool = input.agentCore.createBashTool()
  return {
    ...nativeTool,
    name: 'Bash',
    label: 'Bash',
    description: [
      nativeTool.description,
      'For large JSON, API responses, transcripts or analysis reports, save the full result to a file inside the current workspace and print only its path, status, counts and the relevant fields needed for the next decision. Redirect output at the source; do not dump the full body with cat, tee, JSON.stringify or pretty-printing, or read the whole saved file back into the conversation. Use bounded queries such as jq selectors or a script to extract only required fields. Keep useful error diagnostics visible. This does not change the inline schemas returned by codemode tool discovery.'
    ].join('\n'),
    async execute(toolCallId, params, signal, onUpdate) {
      // Resolve lazily so conversations without shell calls do not require Git Bash.
      const shellPath = resolveShellExecutable(input.env)
      const { NodeExecutionEnv } = input.agentNode
      const env = new NodeExecutionEnv({ cwd: input.cwd, shellPath, shellEnv: input.env })
      const bashParams = params as import('./native-tools').BashToolInput
      try {
        return await nativeTool.execute(
          toolCallId, { ...bashParams, timeout: bashParams.timeout ?? 180 }, signal, onUpdate, { env }
        )
      } finally {
        await env.cleanup()
      }
    }
  }
}

// Map Claude Code style arguments onto the native pi schemas before the native
// prepareArguments runs: file_path -> path, old_string/new_string -> oldText/newText.
// replace_all is dropped because the native edit tool only supports unique-match edits.
function normalizePiNativeFileToolArguments(rawParams: unknown): unknown {
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) return rawParams
  const params = { ...(rawParams as Record<string, unknown>) }

  if (typeof params.file_path === 'string' && params.path === undefined) params.path = params.file_path
  delete params.file_path
  delete params.replace_all

  if (typeof params.old_string === 'string' && params.oldText === undefined) params.oldText = params.old_string
  if (typeof params.new_string === 'string' && params.newText === undefined) params.newText = params.new_string
  delete params.old_string
  delete params.new_string

  if (Array.isArray(params.edits)) {
    params.edits = params.edits.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
      const record = { ...(entry as Record<string, unknown>) }
      if (typeof record.old_string === 'string' && record.oldText === undefined) record.oldText = record.old_string
      if (typeof record.new_string === 'string' && record.newText === undefined) record.newText = record.new_string
      delete record.old_string
      delete record.new_string
      return record
    })
  }

  return params
}

export function wrapPiNativeFileTool(input: {
  nativeTool: PiAgentHarnessTool
  name: string
  agentNode: PiNodeModule
  cwd: string
}): PiAgentHarnessTool {
  const { nativeTool, name, agentNode, cwd } = input
  const nativePrepareArguments = nativeTool.prepareArguments?.bind(nativeTool)
  return {
    ...nativeTool,
    name,
    label: name,
    prepareArguments: (args: unknown) => {
      const normalized = normalizePiNativeFileToolArguments(args)
      return nativePrepareArguments ? nativePrepareArguments(normalized) : (normalized as never)
    },
    async execute(toolCallId, params, signal, onUpdate) {
      const { NodeExecutionEnv } = agentNode
      const env = new NodeExecutionEnv({ cwd })
      try {
        return await nativeTool.execute(toolCallId, params as never, signal, onUpdate, { env })
      } finally {
        await env.cleanup()
      }
    }
  }
}

function toPiContentArray(value: unknown): Array<PiTextContent | PiImageContent> {
  if (typeof value === 'string') {
    return [{ type: 'text', text: value }]
  }

  if (Array.isArray(value)) {
    const mapped: Array<PiTextContent | PiImageContent> = []
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') continue
      const record = entry as Record<string, unknown>

      if (record.type === 'text' && typeof record.text === 'string') {
        mapped.push({ type: 'text', text: record.text } satisfies PiTextContent)
        continue
      }

      if (record.type === 'image' && typeof record.data === 'string' && typeof record.mimeType === 'string') {
        mapped.push({ type: 'image', data: record.data, mimeType: record.mimeType } satisfies PiImageContent)
        continue
      }

      if (record.type === 'resource_link' && typeof record.uri === 'string') {
        mapped.push({ type: 'text', text: record.uri } satisfies PiTextContent)
      }
    }

    if (mapped.length > 0) return mapped
  }

  return [{ type: 'text', text: summarizeValue(value) }]
}

function extractToolText(value: unknown): string {
  return toPiContentArray(value)
    .map((part) => (part.type === 'text' ? part.text : `[image:${part.mimeType}]`))
    .join('\n')
}

type PiToolPayload = {
  content: Array<PiTextContent | PiImageContent>
  details: unknown
}

function splitPiToolPayload(value: unknown): PiToolPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {
      content: toPiContentArray(value),
      details: undefined
    }
  }

  const record = value as Record<string, unknown>
  const contentSource = 'content' in record ? record.content : value

  if ('structuredContent' in record) {
    return {
      content: toPiContentArray(contentSource),
      details: record.structuredContent
    }
  }

  const { content: _content, ...rest } = record
  return {
    content: toPiContentArray(contentSource),
    details: Object.keys(rest).length > 0 ? rest : undefined
  }
}

export function buildLimitedPiToolPayload(value: unknown, label: string): PiToolPayload {
  return splitPiToolPayload(limitInlineToolPayload(value, { label }))
}

function resolveToolPath(filePath: string, cwd: string): string {
  return path.normalize(path.isAbsolute(filePath) ? filePath : path.resolve(cwd, filePath))
}

const MAX_READ_IMAGE_AS_CONTENT_BYTES = 20 * 1024 * 1024

const IMAGE_MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif'
}

async function validateImageBuffer(buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_READ_IMAGE_AS_CONTENT_BYTES) {
    throw new Error(`Image is too large to load as content (${buffer.length} bytes)`)
  }
  const { default: sharp } = await import('sharp')
  let metadata: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
  try {
    metadata = await sharp(buffer).metadata()
  } catch {
    throw new Error(
      'ReadImageAsContent requires a valid image, not a video, audio file, or damaged image. For video, use the video-understanding tool or extract a real image frame first.'
    )
  }
  // HEIF containers must actually contain AV1 before being labeled as AVIF.
  const format = metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format
  const mimeType = format ? IMAGE_MIME_BY_FORMAT[format] : undefined
  if (!mimeType || !metadata.width || !metadata.height) {
    throw new Error(`ReadImageAsContent does not support this image format (${format || 'unknown'}).`)
  }
  return mimeType
}

export async function resolveReadImageAsContentInput(input: {
  source: string
  cwd: string
}): Promise<{ mimeType: string; base64: string; sourceLabel: string; byteLength: number }> {
  const source = String(input.source || '').trim()
  if (!source) {
    throw new Error('ReadImageAsContent requires file_path, path, url, or data_url')
  }

  const dataUrlMatch = source.match(/^data:([^;,]+);base64,([\s\S]*)$/i)
  if (dataUrlMatch) {
    const base64 = dataUrlMatch[2]
    if (!base64 || base64.length > Math.ceil(MAX_READ_IMAGE_AS_CONTENT_BYTES / 3) * 4) {
      throw new Error('Image data URL is empty or too large to load as content')
    }
    if (base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(base64)) {
      throw new Error('Image data URL contains invalid base64')
    }
    const buffer = Buffer.from(base64, 'base64')
    if (buffer.toString('base64') !== base64) {
      throw new Error('Image data URL contains invalid base64')
    }
    return {
      mimeType: await validateImageBuffer(buffer),
      base64: buffer.toString('base64'),
      sourceLabel: 'data-url',
      byteLength: buffer.length
    }
  }

  if (/^https?:\/\//i.test(source)) {
    const response = await net.fetch(source)
    if (!response.ok) {
      throw new Error(`Failed to download image: HTTP ${response.status}`)
    }

    const buffer = Buffer.from(await response.arrayBuffer())
    return {
      mimeType: await validateImageBuffer(buffer),
      base64: buffer.toString('base64'),
      sourceLabel: source,
      byteLength: buffer.length
    }
  }

  const resolvedPath = resolveToolPath(source, input.cwd)
  const buffer = await fsp.readFile(resolvedPath)
  return {
    mimeType: await validateImageBuffer(buffer),
    base64: buffer.toString('base64'),
    sourceLabel: resolvedPath,
    byteLength: buffer.length
  }
}

async function executeReadImageAsContent(input: {
  params: Record<string, unknown>
  invokeContext: ClaudeCodeInvokeContext
  cwd: string
}): Promise<{ content: Array<PiTextContent | PiImageContent>; details: Record<string, unknown> }> {
  const { params, invokeContext, cwd } = input
  const source = String(params.file_path || params.path || params.url || params.data_url || '').trim()
  const image = await resolveReadImageAsContentInput({ source, cwd })

  logger.info('[AgentCore] ReadImageAsContent loaded image', {
    traceId: invokeContext.runtime.traceId,
    topicId: invokeContext.projection.topicId,
    piSessionId: invokeContext.projection.piSessionId,
    modelId: invokeContext.runtime.model.id,
    sourceLabel: image.sourceLabel,
    mimeType: image.mimeType,
    byteLength: image.byteLength
  })

  return {
    content: await normalizeModelImageContent([
      {
        type: 'text',
        text: `Loaded image content from ${image.sourceLabel}. The next model turn can inspect this image directly.`
      },
      { type: 'image', data: image.base64, mimeType: image.mimeType }
    ] as Array<PiTextContent | PiImageContent>),
    details: {
      source: image.sourceLabel,
      mimeType: image.mimeType,
      byteLength: image.byteLength
    }
  }
}

async function capturePendingFileChangeSnapshots(input: {
  toolName: string
  toolInput: unknown
  toolCallId: string
  cwd: string
  pendingFileChanges: Map<string, PendingFileChangeSnapshot[]>
}): Promise<void> {
  const { toolName, toolInput, toolCallId, cwd, pendingFileChanges } = input
  const normalizedToolName = toolName.startsWith('builtin_') ? toolName.slice('builtin_'.length) : toolName
  const record = toolInput && typeof toolInput === 'object' && !Array.isArray(toolInput) ? (toolInput as Record<string, unknown>) : null
  if (!record) return

  const rawPath = String(record.file_path || record.path || '').trim()
  if (!rawPath) return

  let operation: PendingFileChangeSnapshot['operation'] | null = null
  if (normalizedToolName === 'Write') operation = fs.existsSync(resolveToolPath(rawPath, cwd)) ? 'update' : 'create'
  if (normalizedToolName === 'Edit' || normalizedToolName === 'MultiEdit' || normalizedToolName === 'NotebookEdit') {
    operation = 'update'
  }
  if (!operation) return

  const filePath = resolveToolPath(rawPath, cwd)
  let beforeSnapshot: string | undefined
  let beforeHash: string | undefined
  const existedBefore = fs.existsSync(filePath)

  if (existedBefore) {
    try {
      beforeSnapshot = await fsp.readFile(filePath, 'utf8')
    } catch {
      beforeSnapshot = undefined
    }
  }

  if (beforeSnapshot !== undefined) {
    beforeHash = String(beforeSnapshot.length)
  }

  pendingFileChanges.set(toolCallId, [
    {
      filePath,
      operation,
      existedBefore,
      beforeSnapshot,
      beforeHash
    }
  ])
}

export function buildBuiltinTools(input: {
  packageBridge: PiPackageBridge
  invokeContext: ClaudeCodeInvokeContext
  runtimeEnvironment: ClaudeRuntimeEnvironment
  interactiveUpdatedInputs: Map<string, Record<string, unknown>>
}): PiAgentHarnessTool[] {
  const { packageBridge, invokeContext, runtimeEnvironment, interactiveUpdatedInputs } = input
  const cwd = invokeContext.runtime.workspacePath

  const readTool = wrapPiNativeFileTool({
    nativeTool: packageBridge.agentCore.createReadTool({ imageProcessor: modelReadImageProcessor }),
    name: 'Read',
    agentNode: packageBridge.agentNode,
    cwd
  })
  readTool.description = invokeContext.tools.activeToolNames.includes('ReadImageAsContent')
    ? 'Use Read for text files. For image files or visual inspection, you MUST use ReadImageAsContent first instead of Read, including local image paths. '
      + readTool.description
    : 'Read text files by path, with optional offset and limit for partial reads. This model does not support image input; Read cannot be used to view or visually inspect images. If an image-understanding tool is available, use it to obtain a text analysis; otherwise explain that the current model cannot view images.'
  const writeTool = wrapPiNativeFileTool({
    nativeTool: packageBridge.agentCore.createWriteTool(),
    name: 'Write',
    agentNode: packageBridge.agentNode,
    cwd
  })
  const editTool = wrapPiNativeFileTool({
    nativeTool: packageBridge.agentCore.createEditTool(),
    name: 'Edit',
    agentNode: packageBridge.agentNode,
    cwd
  })
  const multiEditTool = wrapPiNativeFileTool({
    nativeTool: packageBridge.agentCore.createEditTool(),
    name: 'MultiEdit',
    agentNode: packageBridge.agentNode,
    cwd
  })

  const piBashTool = buildPiBashTool({
    agentCore: packageBridge.agentCore,
    agentNode: packageBridge.agentNode,
    cwd,
    env: runtimeEnvironment.env
  })
  const bashTool: PiAgentHarnessTool = {
    ...piBashTool,
    name: 'Bash',
    label: 'Bash',
    async execute(
      toolCallId: string,
      rawParams: unknown,
      signal?: AbortSignal,
      onUpdate?: (value: { content: Array<PiTextContent | PiImageContent>; details: unknown }) => void
    ) {
      const params = rawParams as Record<string, unknown>
      let result: Awaited<ReturnType<PiAgentHarnessTool['execute']>>
      try {
        result = await piBashTool.execute(toolCallId, params, signal, onUpdate, undefined)
      } catch (error) {
        logger.warn('[AgentCore] builtin tool execute failed', {
          traceId: invokeContext.runtime.traceId,
          topicId: invokeContext.projection.topicId,
          piSessionId: invokeContext.projection.piSessionId,
          toolName: 'Bash',
          toolCallId,
          error: error instanceof Error ? error.message.slice(0, 500) : String(error)
        })
        throw error
      }
      return result
    }
  } as any

  const readImageAsContentTool: PiAgentHarnessTool = {
    name: 'ReadImageAsContent',
    label: 'ReadImageAsContent',
    description:
      'Attach a still image from a local path, URL, or data URL for visual inspection. Images only; no audio/video or conversion. For video understanding, reference-video recreation, or shot/style analysis, first discover and use video-understand (submit_video_detail_task) via codemode instead of manually extracting frames. Use this image tool for supplemental frame inspection when needed, or as a fallback if video understanding is unavailable or fails.',
    parameters: { type: 'object', properties: {
      file_path: { type: 'string' }, path: { type: 'string' }, url: { type: 'string' }, data_url: { type: 'string' }
    } },
    async execute(_toolCallId: string, rawParams: unknown) {
      const params = (rawParams ?? {}) as Record<string, unknown>
      return await executeReadImageAsContent({
        params,
        invokeContext,
        cwd
      })
    }
  } as any

  const todoWriteTool: PiAgentHarnessTool = {
    name: 'TodoWrite',
    label: 'TodoWrite',
    description: 'Record a task checklist for progress tracking.',
    parameters: { type: 'object', additionalProperties: true },
    async execute(_toolCallId: string, rawParams: unknown) {
      const params = rawParams as Record<string, unknown>
      return {
        content: [{ type: 'text', text: summarizeValue(params) || 'Updated todo list.' }],
        details: params
      }
    }
  } as any

  const taskTool: PiAgentHarnessTool = {
    name: 'Task',
    label: 'Task',
    description: 'Record a delegated subtask request. Full sub-agent dispatch is not yet wired in the pi bridge.',
    parameters: { type: 'object', additionalProperties: true },
    async execute(_toolCallId: string, rawParams: unknown) {
      const params = rawParams as Record<string, unknown>
      return {
        content: [{ type: 'text', text: `Recorded task request:\n${summarizeValue(params)}` }],
        details: params
      }
    }
  } as any

  const notebookReadTool: PiAgentHarnessTool = {
    ...readTool,
    name: 'NotebookRead',
    label: 'NotebookRead',
    description: 'Read notebook content from a file path.'
  } as any

  const notebookEditTool: PiAgentHarnessTool = {
    ...editTool,
    name: 'NotebookEdit',
    label: 'NotebookEdit',
    description: 'Edit notebook content in a file path.'
  } as any

  const toolsByName = new Map<string, PiAgentHarnessTool>([
    ['Read', readTool],
    ['Write', writeTool],
    ['Edit', editTool],
    ['MultiEdit', multiEditTool],
    ['Bash', bashTool],
    ['ReadImageAsContent', readImageAsContentTool],
    ['TodoWrite', todoWriteTool],
    ['Task', taskTool],
    ['NotebookRead', notebookReadTool],
    ['NotebookEdit', notebookEditTool]
  ])

  return invokeContext.tools.activeToolNames
    .map((toolName) => toolsByName.get(toolName))
    .filter((tool): tool is PiAgentHarnessTool => Boolean(tool))
}

async function createMcpClientBridge(serverKey: string, config: NonNullable<Options['mcpServers']>[string], signal?: AbortSignal): Promise<PiMcpClientBridge | null> {
  throwIfCancelled(signal)
  if (config.type !== 'http' && config.type !== 'sdk') return null
  const client = new Client({ name: 'CapCutHelper', version: 'pi-bridge' }, { capabilities: {} })
  const timeoutSeconds = typeof (config as { timeout?: unknown }).timeout === 'number' ? Number((config as { timeout?: number }).timeout) : undefined
  const timeoutMs = timeoutSeconds && timeoutSeconds > 0 ? timeoutSeconds * 1000 : undefined
  const longRunning = (config as { longRunning?: unknown }).longRunning === true
  const closers: Array<() => Promise<void>> = [() => client.close()]
  const close = async () => { await Promise.allSettled(closers.map((fn) => Promise.resolve().then(fn))) }
  // Also close a transport stuck in its non-cancellable start/connect implementation.
  const onAbort = () => { void close() }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (config.type === 'http') {
      const transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.headers ?? {} } })
      closers.push(() => transport.close())
      await client.connect(transport, { signal })
    } else {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      closers.push(() => clientTransport.close(), () => serverTransport.close())
      const server = (config as { instance?: { connect?: (transport: unknown) => Promise<void>; close?: () => Promise<void> } }).instance
      if (!server?.connect) { await close(); return null }
      if (server.close) closers.push(() => server.close!())
      await server.connect(serverTransport)
      throwIfCancelled(signal)
      await client.connect(clientTransport, { signal })
    }
    throwIfCancelled(signal)
    return { serverKey, client, timeoutMs, longRunning, close }
  } catch (error) {
    await close()
    throwIfCancelled(signal)
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function buildMcpTools(input: {
  packageBridge: PiPackageBridge
  invokeContext: ClaudeCodeInvokeContext
  options: Options
  signal?: AbortSignal
}): Promise<{ tools: PiAgentHarnessTool[]; clients: PiMcpClientBridge[] }> {
  const { packageBridge, invokeContext, options, signal } = input
  const tools: PiAgentHarnessTool[] = []
  const clients: PiMcpClientBridge[] = []
  const imageInspectionState = new ImageInspectionState(invokeContext.runtime.workspacePath)

  try {
    throwIfCancelled(signal)
    for (const [serverKey, config] of Object.entries(options.mcpServers ?? {})) {
      const bridge = await runBootstrapStep(signal, async () => {
        const created = await createMcpClientBridge(serverKey, config, signal)
        if (created) clients.push(created)
        return created
      })
      if (!bridge) continue
      const runtimeNamespace = resolveRuntimeMcpNamespace(serverKey)

      let listedTools: McpTool[] = []
      try {
        const response = await runBootstrapStep(signal, () => bridge.client.listTools(undefined, { signal }))
        listedTools = response.tools ?? []
      } catch (error) {
        if (isCancellation(error, signal)) { throwIfCancelled(signal); throw error }
        await bridge.close()
        clients.splice(clients.indexOf(bridge), 1)
        logger.warn('[AgentCore] failed to list tools for bridged MCP server', {
          serverKey,
          error: error instanceof Error ? error.message : String(error)
        })
        continue
      }

      for (const tool of listedTools) {
        const namespacedName = buildVectcutMcpToolName(runtimeNamespace, tool.name)
        if (namespacedName === IMAGE_UNDERSTAND_TOOL_NAME && invokeContext.runtime.model?.supportsImageInput === true) {
          logger.info('[AgentCore] skipped image-understand MCP tool for multimodal model', {
            traceId: invokeContext.runtime.traceId,
            topicId: invokeContext.projection.topicId,
            piSessionId: invokeContext.projection.piSessionId,
            modelId: invokeContext.runtime.model.id,
            serverKey,
            toolName: namespacedName
          })
          continue
        }

        const mcpTool: PiAgentHarnessTool = {
          name: namespacedName,
          label: namespacedName,
          description: tool.description ? `[${serverKey}] ${tool.description}` : `[${serverKey}] ${tool.name}`,
          parameters: (tool.inputSchema as any) ?? {},
          async execute(
            toolCallId: string,
            rawParams: unknown,
            signal?: AbortSignal,
            onUpdate?: (value: { content: Array<PiTextContent | PiImageContent>; details: unknown }) => void
          ) {
            const originalParams = (rawParams ?? {}) as Record<string, unknown>
            const params =
              namespacedName === WORKSPACE_UPLOAD_TOOL_NAME
                ? resolveWorkspaceUploadArguments(invokeContext, originalParams)
                : normalizeImageGenerationArguments(namespacedName, originalParams)
            const requestTimeoutMs =
              namespacedName === WORKSPACE_UPLOAD_TOOL_NAME ? WORKSPACE_UPLOAD_TIMEOUT_MS : bridge.timeoutMs
            let result
            try {
              result = await bridge.client.callTool(
                { name: tool.name, arguments: params },
                undefined,
                {
                  signal,
                  timeout: requestTimeoutMs,
                  resetTimeoutOnProgress: bridge.longRunning,
                  maxTotalTimeout: bridge.longRunning ? requestTimeoutMs : undefined,
                  onprogress(progress) {
                    const total = Number((progress as { total?: unknown }).total || 1)
                    const current = Number((progress as { progress?: unknown }).progress || 0)
                    const normalizedProgress = total > 0 ? current / total : 0
                    const progressTargets = resolveMcpProgressCallIds(toolCallId)
                    const mainWindow = windowService.getMainWindow()
                    if (mainWindow && progressTargets.length > 0) {
                      for (const progressCallId of progressTargets) {
                        mainWindow.webContents.send(IpcChannel.Mcp_Progress, {
                          callId: progressCallId,
                          progress: normalizedProgress,
                          message: typeof progress.message === 'string' ? progress.message : undefined
                        } satisfies MCPProgressEvent)
                      }
                    }
                    if (typeof progress.message === 'string' && progress.message.trim()) {
                      const progressPayload = buildLimitedPiToolPayload(
                        {
                          content: [{ type: 'text', text: progress.message }],
                          structuredContent: progress
                        },
                        `${namespacedName} 进度`
                      )
                      onUpdate?.({
                        content: progressPayload.content,
                        details: progressPayload.details
                      })
                    }
                  }
                }
              )

              if ((result as { isError?: boolean }).isError) {
                const failedOutput = extractToolText((result as { content?: unknown }).content)
                logger.warn('[AgentCore] mcp tool execute failed', {
                  traceId: invokeContext.runtime.traceId,
                  topicId: invokeContext.projection.topicId,
                  piSessionId: invokeContext.projection.piSessionId,
                  toolName: namespacedName,
                  toolCallId,
                  serverKey,
                  outputPreview: failedOutput.slice(0, 500)
                })
                throw new Error(failedOutput)
              }
            } catch (error) {
              if (signal?.aborted) throw error
              throw imageInspectionState.inspectionError(namespacedName, params, error)
            }
            imageInspectionState.recordSuccess(namespacedName, params, result)
            const preservedPayload = await preserveMcpResult(result, invokeContext.runtime.workspacePath)
            return {
              content: toPiContentArray(preservedPayload.content),
              details: preservedPayload.details
            }
          }
        } as any
        tools.push(mcpTool)
      }
    }

    throwIfCancelled(signal)
    return { tools, clients }
  } catch (error) {
    await Promise.allSettled(clients.map((client) => client.close()))
    throw error
  }
}

export function buildCodemodeTool(input: {
  packageBridge: PiPackageBridge
  mcpTools: PiAgentHarnessTool[]
  invokeContext: ClaudeCodeInvokeContext
  canUseTool?: CanUseTool
  pendingFileChanges: Map<string, PendingFileChangeSnapshot[]>
  emitNestedToolEvent(event: PiNestedToolEvent): Promise<void>
}): PiAgentHarnessTool {
  const { packageBridge, mcpTools, invokeContext, canUseTool, pendingFileChanges, emitNestedToolEvent } = input
  const searchableTools: CodemodeSearchEntry[] = mcpTools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters as Record<string, unknown>
  }))
  type DiscoveredTool = Omit<CodemodeSearchEntry, 'inputSchema'> & {
    inputSchema?: CodemodeSearchEntry['inputSchema'] | null
  }

  const buildCodemodeTools = (onToolCall: () => void): PiCodemodeTool[] => mcpTools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters as Record<string, unknown>,
    async execute(args, context) {
      onToolCall()
      const nestedToolCallId = `codemode-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      const toolArgs =
        args && typeof args === 'object' && !Array.isArray(args)
          ? (args as Record<string, unknown>)
          : {}
      let resolvedArgs: Record<string, unknown> = toolArgs

      try {
        if (isAskUserQuestionTool(tool.name)) await emitNestedToolEvent({ type: 'start', toolCallId: nestedToolCallId, toolName: tool.name, input: toolArgs })
        await capturePendingFileChangeSnapshots({
          toolName: tool.name,
          toolInput: toolArgs,
          toolCallId: nestedToolCallId,
          cwd: invokeContext.runtime.workspacePath,
          pendingFileChanges
        })

        if (canUseTool) {
          const decision = await canUseTool(tool.name, toolArgs, {
            signal: context.signal,
            suggestions: [],
            toolUseID: nestedToolCallId
          })
          if (decision.behavior === 'deny') {
            throw new Error(decision.message || `Permission denied for ${tool.name}`)
          }
          if (
            decision.behavior === 'allow' &&
            decision.updatedInput &&
            typeof decision.updatedInput === 'object' &&
            !Array.isArray(decision.updatedInput)
          ) {
            resolvedArgs = decision.updatedInput
          }
        }

        if (!isAskUserQuestionTool(tool.name)) await emitNestedToolEvent({
          type: 'start',
          toolCallId: nestedToolCallId,
          toolName: tool.name,
          input: resolvedArgs
        })
        const result = await tool.execute(
          nestedToolCallId,
          resolvedArgs as never,
          context.signal,
          () => {
            void emitNestedToolEvent({
              type: 'update',
              toolCallId: nestedToolCallId,
              toolName: tool.name
            })
          },
          undefined
        )
        const text = extractToolText(result.content)
        await emitNestedToolEvent({
          type: 'success',
          toolCallId: nestedToolCallId,
          toolName: tool.name,
          input: resolvedArgs,
          result
        })
        if (result.details !== undefined) {
          let parsed: unknown
          try {
            parsed = JSON.parse(text)
          } catch {
            // Keep non-JSON results as text.
          }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { ...parsed, text, content: [{ type: 'text', text }], structuredContent: result.details }
          }
          return {
            text,
            structuredContent: result.details
          }
        }
        return text
      } catch (error) {
        logger.warn('[AgentCore] codemode nested MCP tool failed', {
          traceId: invokeContext.runtime.traceId,
          topicId: invokeContext.projection.topicId,
          toolName: tool.name,
          toolCallId: nestedToolCallId,
          error: error instanceof Error ? error.message : String(error)
        })
        await emitNestedToolEvent({
          type: 'error',
          toolCallId: nestedToolCallId,
          toolName: tool.name,
          input: resolvedArgs,
          error
        })
        throw error
      }
    }
  }))

  const buildGlobals = (discoveredTools: Map<string, DiscoveredTool>): PiCodemodeTool[] => [
    {
      name: 'searchTools',
      description: 'Search available MCP tools and return matching names, short descriptions and complete input schemas. Prefer concise English capability keywords.',
      spread: true,
      signature: '(query: string, limit?: number): Promise<Array<{ name: string; description: string; inputSchema: object | boolean | null }>>',
      async execute(rawArgs) {
        const args = Array.isArray(rawArgs) ? rawArgs : [rawArgs]
        const query = String(args[0] || '').trim()
        const limit = Number(args[1] ?? 5)

        const nestedToolCallId = `discovery-search-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
        const input = { query, max_results: limit }
        await emitNestedToolEvent({
          type: 'start',
          toolCallId: nestedToolCallId,
          toolName: 'ToolSearch',
          input
        })

        const results = searchCodemodeTools(searchableTools, query, limit)
        for (const tool of results) discoveredTools.set(tool.name, tool)

        await emitNestedToolEvent({
          type: 'success',
          toolCallId: nestedToolCallId,
          toolName: 'ToolSearch',
          input,
          result: results.map((r) => ({ type: 'tool_reference', tool_name: r.name }))
        })

        return results
      }
    },
    {
      name: 'describeTool',
      description: 'Return the description and input schema for one exact MCP tool name.',
      spread: true,
      signature: '(name: string): Promise<{ name: string; description: string; inputSchema: object }>',
      async execute(rawArgs) {
        const args = Array.isArray(rawArgs) ? rawArgs : [rawArgs]
        const requestedName = String(args[0] || '').trim()

        const nestedToolCallId = `discovery-describe-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
        const input = { name: requestedName }
        await emitNestedToolEvent({
          type: 'start',
          toolCallId: nestedToolCallId,
          toolName: 'ToolDescribe',
          input
        })

        const tool = searchableTools.find((entry) => entry.name === requestedName)
        if (tool) discoveredTools.set(tool.name, tool)

        if (!tool) {
          const error = new Error(`Unknown MCP tool: ${requestedName}`)
          await emitNestedToolEvent({
            type: 'error',
            toolCallId: nestedToolCallId,
            toolName: 'ToolDescribe',
            input,
            error: error.message
          })
          throw error
        }

        await emitNestedToolEvent({
          type: 'success',
          toolCallId: nestedToolCallId,
          toolName: 'ToolDescribe',
          input,
          result: tool
        })

        return tool
      }
    }
  ]

  return {
    name: 'codemode',
    label: 'Codemode',
    description: [
      'Run sandboxed JavaScript to discover and call MCP tools without loading the entire tool catalog into the main model context.',
      'The script is an async function body with top-level await. It cannot access process, filesystem, network, require, fetch, or timers except through tools.',
      'Discovery: `return await searchTools("generate video", 8)`.',
      'Inspection: `return await describeTool("mcp__vectcut__video__generate_video")`.',
      'Execution: `return await tools["mcp__vectcut__video__generate_video"]({ ...args })`.',
      'Tool results may be objects or text. Inspect the actual result shape: parsed JSON fields may be at the top level (for example result.frames or result.outputPath); use result.data only when that field exists. Never JSON.parse an object; parse a string only when it contains JSON. Check reported errors and partial/recognition status before consuming results. Large results may provide artifact.file_path or structuredContent.artifact.file_path; read only needed fields from that file. Do not treat a truncated preview as empty or repeat a paid call to recover it.',
      'Tool search returns each candidate name, short description and complete inputSchema. Use the returned schema to build arguments directly; do not call describeTool just to retrieve the same schema. Use describeTool when you need the full description or inputSchema is null. The host automatically includes discovered tools and their full schemas inline in the final result, even if the script returns only names or no value. Discovery-only scripts return this canonical tool list instead of custom text/projections. Do not read attachments to retrieve these discovery schemas.',
      'Prefer specialized MCP tools for common local operations: recognize_image for OCR, probe_media for metadata, detect_silence for audio intervals, capture_frames_at_timestamps for multiple frames, and trim_media_segment/extract_audio_from_video for clips. Do not compile ad-hoc OCR programs when these tools support the task.',
      'Use create_image_contact_sheet for frame/image grids and create_video_proxy for bounded local proxies. Discover and inspect these tools before writing equivalent scripts or installing OpenCV/Python packages. Use absolute source paths or paths relative to the active workspace; if a source is missing, verify its path rather than retrying the same call.',
      'For local sequential edits, reusable PNG title/subtitle layers, narration/BGM mixing, reference comparison and OTIO handoff, discover local-video-project before writing render/build/compare scripts. Save a versioned project JSON in the workspace and change configuration between versions. For comparison, pass renderedPath to reuse a completed MP4. These bounded tools do not support animation or transitions; use specialized tools for unsupported operations. Return artifact paths and concise summaries. Local project tools share one execution slot; invoke them sequentially, not with Promise.all.',
      'Use concise English keywords for discovery. Use Promise.all for independent calls. Return a JSON-serializable value; do not both text() and return the same value.'
    ].join('\n'),
    parameters: { type: 'object', properties: { code: {
      type: 'string', description: 'JavaScript async function body that discovers or invokes MCP tools.'
    } }, required: ['code'] },
    async execute(
      _toolCallId: string,
      rawParams: unknown,
      signal?: AbortSignal
    ) {
      const params = (rawParams ?? {}) as Record<string, unknown>
      const code = String(params.code || '').trim()
      if (!code) throw new Error('codemode requires non-empty code')

      const discoveredTools = new Map<string, DiscoveredTool>()
      let actualToolCalls = 0
      const sandbox = new packageBridge.piCodemode.CodemodeSandbox({
        tools: buildCodemodeTools(() => { actualToolCalls += 1 }),
        globals: buildGlobals(discoveredTools),
        timeoutMs: 45 * 60 * 1000,
        memoryLimitBytes: 128 * 1024 * 1024
      })

      try {
        const result = await sandbox.execute(code, { signal })
        const content: Array<PiTextContent | PiImageContent> = result.output.map((item) => {
          if (item.type === 'image') {
            return {
              type: 'image',
              data: item.data,
              mimeType: item.mimeType
            } as PiImageContent
          }
          return {
            type: 'text',
            text: item.text
          } as PiTextContent
        })

        if (result.ok && result.value !== undefined) {
          content.push({
            type: 'text',
            text: typeof result.value === 'string' ? result.value : JSON.stringify(result.value, null, 2)
          })
        }
        if (result.ok === false) {
          throw new Error(result.error.stack || result.error.message)
        }

        const discoveryContent = discoveredTools.size > 0
          ? [{ type: 'text' as const, text: JSON.stringify(Array.from(discoveredTools.values())) }]
          : []
        // Only host-captured catalog data bypasses offloading, never arbitrary sandbox output.
        const discoveryOnly = discoveryContent.length > 0 && actualToolCalls === 0
          && !content.some((item) => item.type === 'image')
        const storedOutput = discoveryOnly
          ? { details: undefined }
          : await preserveMcpResult({ content }, invokeContext.runtime.workspacePath)
        const artifact = (storedOutput.details as { artifact?: unknown } | undefined)?.artifact
        const modelContent = discoveryOnly ? discoveryContent : artifact
          ? [{
              type: 'text' as const,
              text: JSON.stringify({
                truncated: true,
                reason: 'Output exceeds the inline limit. It is not empty. Read the saved file with Read or Bash; do not repeat the API call.',
                artifact
              })
            }]
          : content
        if (!discoveryOnly) modelContent.push(...discoveryContent)
        return {
          content: modelContent.length > 0 ? modelContent : [{ type: 'text', text: '(codemode completed with no output)' }],
          details: {
            ...(storedOutput.details as Record<string, unknown> | undefined),
            ...(discoveryContent.length > 0 ? { codemodeDiscovery: { toolCount: discoveredTools.size } } : {}),
            calls: result.calls
          }
        }
      } catch (error) {
        logger.warn('[AgentCore] codemode sandbox execution failed', {
          traceId: invokeContext.runtime.traceId,
          topicId: invokeContext.projection.topicId,
          toolCallId: _toolCallId,
          error: error instanceof Error ? error.message : String(error)
        })
        throw error
      } finally {
        await sandbox.close()
      }
    }
  } as any
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function ensureOpenAiApiVersionBaseUrl(value: string): string {
  const normalized = trimTrailingSlash(String(value || '').trim())
  if (!normalized) return ''
  if (normalized.endsWith('/v1')) return normalized
  return `${normalized}/v1`
}

/** Repair only adjacent OpenAI tool-result blocks; never borrow results across turns.
 * The returned array is new; input messages (including real failure/empty results) are untouched.
 */
export function normalizeOpenAiMessages(messages: readonly unknown[]): unknown[] {
  const normalized: unknown[] = []
  const asRecord = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : undefined

  for (let index = 0; index < messages.length; index++) {
    const message = asRecord(messages[index])
    // Orphans, duplicates and late results must not leak into a different turn.
    if (message?.role === 'tool') continue
    normalized.push(messages[index])
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls) || !message.tool_calls.length) continue

    const pending = new Set<string>()
    for (const call of message.tool_calls) {
      const id = asRecord(call)?.id
      if (typeof id === 'string' && id.length > 0) pending.add(id)
    }
    while (index + 1 < messages.length) {
      const result = asRecord(messages[index + 1])
      if (result?.role !== 'tool') break
      index++
      if (typeof result.tool_call_id === 'string' && pending.delete(result.tool_call_id)) {
        normalized.push(messages[index])
      }
    }
    for (const id of pending) {
      normalized.push({
        role: 'tool',
        tool_call_id: id,
        content: 'Tool failed or was interrupted: no result was received. Execution success is unknown; do not assume the tool completed successfully.'
      })
    }
  }
  return normalized
}

function normalizeProviderPayload(input: {
  payload: unknown
  providerApiType: 'anthropic-messages' | 'openai-completions'
  invokeContext: ClaudeCodeInvokeContext
  baseUrl?: string
  customReasoning?: CustomReasoningSnapshot
}): void {
  const { payload } = input
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return

  const record = payload as Record<string, unknown>
  delete record.enable_thinking
  delete record.thinking
  delete record.reasoning
  delete record.reasoning_effort
  delete record.chat_template_kwargs
  if (record.output_config && typeof record.output_config === 'object' && !Array.isArray(record.output_config)) {
    const { effort: _effort, ...rest } = record.output_config as Record<string, unknown>
    if (Object.keys(rest).length) record.output_config = rest
    else delete record.output_config
  }

  const provider = input.invokeContext.runtime?.provider
  if (provider?.id.startsWith('custom-') && input.customReasoning) {
    const patched = applyCustomReasoningPatch(record, input.customReasoning.patch)
    for (const key of Object.keys(record)) delete record[key]
    Object.assign(record, patched)
  }

  const level = input.invokeContext.thinkingLevel
  if (typeof level === 'string' && ['off', 'on', 'low', 'medium', 'high', 'xhigh', 'max', 'none'].includes(level)
    && provider && !provider.id.startsWith('custom-') && isVectcutGatewayUrl(input.baseUrl || '')) {
    const enabled = level === 'on' || (level !== 'off' && level !== 'none'
      && /deepseek/i.test(input.invokeContext.runtime.model.id))
    // /messages reads thinking + output_config.effort, not the OpenAI extension fields.
    if (input.providerApiType === 'anthropic-messages') {
      if (level === 'off' || enabled) record.thinking = { type: enabled ? 'enabled' : 'disabled' }
      if (level !== 'off' && level !== 'on') {
        record.output_config = { ...(record.output_config as Record<string, unknown> || {}), effort: level }
      }
    } else {
      if (level === 'off' || enabled) record.enable_thinking = enabled
      if (level !== 'off' && level !== 'on') record.reasoning_effort = level
    }
  }

  if (input.providerApiType === 'openai-completions' && Array.isArray(record.messages)) {
    record.messages = normalizeOpenAiMessages(record.messages)
  }

  const tools = Array.isArray(record.tools) ? record.tools : []
  if (tools.length === 0) return
  if (record.tool_choice !== undefined) return

  record.tool_choice = input.providerApiType === 'anthropic-messages' ? { type: 'auto' } : 'auto'
}

export function wrapPiApiModuleWithPayloadNormalization(input: {
  apiModule: PiApiModule
  invokeContext: ClaudeCodeInvokeContext
  providerApiType: 'anthropic-messages' | 'openai-completions'
  baseUrl?: string
  customReasoning?: CustomReasoningSnapshot
  tokenTelemetry?: TokenTelemetryCollector
}): PiApiModule {
  const { apiModule, invokeContext, providerApiType, baseUrl, customReasoning } = input
  const normalizeOptions = (options: unknown, observation?: ReturnType<TokenTelemetryCollector['begin']>) => {
    let fetchAttempts = 0
    const typedOptions = ((options && typeof options === 'object' ? options : {}) as Record<string, unknown>)
    const originalFetch = typeof typedOptions.fetch === 'function' ? typedOptions.fetch as typeof globalThis.fetch : globalThis.fetch
    return {
      ...typedOptions,
      fetch: async (...args: Parameters<typeof globalThis.fetch>) => {
        if (++fetchAttempts > 1) observation?.attempt()
        return originalFetch(...args)
      },
      onPayload: async (payload: unknown, payloadModel: unknown) => {
        const originalOnPayload = typeof typedOptions.onPayload === 'function' ? typedOptions.onPayload : undefined
        const replacement = originalOnPayload ? await originalOnPayload(payload, payloadModel as any) : undefined
        const effectivePayload = replacement ?? payload
        const isCompaction = (typedOptions.metadata as Record<string, unknown> | undefined)?.context_compaction === 'true'
        const payloadContext = isCompaction ? { ...invokeContext, thinkingLevel: 'off' } : invokeContext
        normalizeProviderPayload({ payload: effectivePayload, providerApiType, invokeContext: payloadContext, baseUrl, customReasoning: isCompaction ? undefined : customReasoning })
        observation?.prepared(effectivePayload)
        // Whitelist scalar controls only: never log messages, URLs, headers or keys.
        const body = effectivePayload as Record<string, any> | null
        logger.info('[AgentCore] thinking payload', {
          traceId: invokeContext.runtime?.traceId,
          model: invokeContext.runtime?.model?.id,
          protocol: providerApiType,
          selectedLevel: typeof payloadContext.thinkingLevel === 'string' ? payloadContext.thinkingLevel : null,
          gatewayEligible: Boolean(invokeContext.runtime?.provider && !invokeContext.runtime.provider.id.startsWith('custom-') && isVectcutGatewayUrl(baseUrl || '')),
          // Explicit null survives JSON logging and means the control was omitted.
          enableThinking: typeof body?.enable_thinking === 'boolean' ? body.enable_thinking : null,
          thinkingType: typeof body?.thinking?.type === 'string' ? body.thinking.type : null,
          effort: typeof body?.reasoning_effort === 'string' ? body.reasoning_effort
            : typeof body?.output_config?.effort === 'string' ? body.output_config.effort : null
        })
        return replacement
      }
    }
  }
  const observe = (method: 'stream' | 'streamSimple', model: unknown, context: unknown, options: unknown) => {
    const operation = (options as any)?.metadata?.context_compaction === 'true' ? 'compaction' : 'model'
    const observation = input.tokenTelemetry?.begin(model, operation)
    try {
      const stream = (apiModule[method] as any)(model, context, normalizeOptions(options, observation))
      // result() is an independent promise in pi's EventStream. Never iterate/tee
      // the stream: doing so would steal events from the harness consumer.
      if (observation && typeof stream?.result === 'function') {
        void Promise.resolve(stream.result()).then(result => observation.finish(result), error => observation.finish(undefined, error))
      }
      return stream
    } catch (error) {
      observation?.finish(undefined, error)
      throw error
    }
  }
  return {
    stream: (model: unknown, context: unknown, options: unknown) => observe('stream', model, context, options),
    streamSimple: (model: unknown, context: unknown, options: unknown) => observe('streamSimple', model, context, options)
  }
}

/** A synchronous subscription: projection IO runs only in its own serial queue. */
export function createRuntimeTelemetryObserver(input: {
  harness: { getModel(): { id: string } }
  session: { buildContext(): Promise<{ messages: any[] }> }
  projectReadImageContext(messages: any[]): Promise<any[]>
  contextPayload(messages: any[]): unknown
  tokenTelemetry: TokenTelemetryCollector
  modelId: string
  providerId: string
}) {
  let queue = Promise.resolve()
  const listener = (event: { type: string }): void => {
    if (!['model_update', 'thinking_level_update', 'tools_update', 'resources_update', 'session_before_compact', 'session_tree', 'message_end', 'turn_end', 'session_compact'].includes(event.type)) return
    queue = queue.then(async () => {
      try {
        if (['model_update', 'thinking_level_update', 'tools_update', 'resources_update', 'session_before_compact', 'session_tree'].includes(event.type)) {
          input.tokenTelemetry.observeContext({}, 'invalidated', input.harness.getModel().id, input.providerId, `runtime-${event.type}`)
        } else {
          const activeModel = input.harness.getModel()
          const actual = await input.session.buildContext()
          const messages = await input.projectReadImageContext(actual.messages)
          input.tokenTelemetry.observeContext(input.contextPayload(messages), event.type === 'session_compact' ? 'post-compaction' : 'post-response', activeModel.id, input.providerId,
            'rebuilt-from-runtime-session-and-active-tools')
        }
      } catch {
        input.tokenTelemetry.observeContext({}, 'invalidated', input.modelId, input.providerId, 'runtime-context-rebuild-unavailable')
      }
    })
  }
  return { listener, flush: async () => { await queue } }
}

export function resolvePiRuntimeApiKey(runtimeEnvironment: ClaudeRuntimeEnvironment, baseUrl: string): string {
  // Login credentials may only follow the actual request destination to our gateway.
  return !runtimeEnvironment.modelInfo.provider?.id?.startsWith('custom-') && isVectcutGatewayUrl(baseUrl)
    ? String(runtimeEnvironment.env.ANTHROPIC_API_KEY || runtimeEnvironment.env.ANTHROPIC_AUTH_TOKEN || '').trim()
    : String(runtimeEnvironment.modelInfo.provider?.apiKey || '').trim()
}

export async function buildPiRuntimeBridge(input: {
  packageBridge: PiPackageBridge
  invokeContext: ClaudeCodeInvokeContext
  runtimeEnvironment: ClaudeRuntimeEnvironment
  options: Options
  signal?: AbortSignal
  canUseTool?: CanUseTool
  pendingFileChanges: Map<string, PendingFileChangeSnapshot[]>
}): Promise<PiRuntimeBridge> {
  const { packageBridge, invokeContext, runtimeEnvironment, options, canUseTool, pendingFileChanges } = input
  throwIfCancelled(input.signal)
  const providerApiType = mapProviderApiType(runtimeEnvironment)
  const providerId = `capcuthelper-claudecode-${providerApiType}`
  const modelId = invokeContext.runtime.model.id || 'claudecode-bootstrap-model'
  const providerApiHost = String(runtimeEnvironment.modelInfo.provider?.apiHost || '').trim()
  const providerAnthropicHost = String(runtimeEnvironment.modelInfo.provider?.anthropicApiHost || '').trim()
  const baseUrl = runtimeEnvironment.modelInfo.provider?.id?.startsWith('custom-')
    ? providerApiHost
    : providerApiType === 'openai-completions'
      ? ensureOpenAiApiVersionBaseUrl(providerApiHost)
      : String(providerAnthropicHost || providerApiHost || '').trim()
  const runtimeGatewayToken = resolvePiRuntimeApiKey(runtimeEnvironment, baseUrl)
  const contextWindowTokens = runtimeEnvironment.modelTokenLimits?.contextWindowTokens ?? 200_000
  const maxOutputTokens = Math.min(runtimeEnvironment.modelTokenLimits?.maxOutputTokens ?? 32_000, 32_000)

  const tokenProvenance = [
    ...getPromptTokenSources(invokeContext.prompt?.systemPrompt),
    ...getPromptTokenSources(invokeContext.runtime.prompt),
    ...(invokeContext.prompt?.initialMessages || []).flatMap(message => getPromptTokenSources(message.content)),
    ...(invokeContext.runtime.prompt ? [{ text: invokeContext.runtime.prompt, category: 'user' as const, role: 'user' as const }] : []),
    ...(invokeContext.skills?.skillInvocationContext ? invokeContext.prompt.resources.skills
      .filter(skill => skill.name === invokeContext.skills.skillInvocationContext?.skillName)
      .map(skill => ({ text: packageBridge.agentCore.formatSkillInvocation(skill), category: 'skills' as const, role: 'user' as const })) : []),
    { text: buildImageInputGuidance(invokeContext.runtime.model?.supportsImageInput === true), category: 'system' as const, role: 'system' as const }
  ]
  const telemetryProviderId = invokeContext.runtime.provider?.id || runtimeEnvironment.modelInfo.provider?.id || providerId
  const tokenTelemetry = createTokenTelemetryCollector({
    runtimeSessionId: invokeContext.runtime.sessionId,
    invocationId: invokeContext.runtime.traceId,
    modelId,
    providerId: telemetryProviderId,
    contextWindowTokens: runtimeEnvironment.modelTokenLimits?.contextWindowTokens,
    provenance: tokenProvenance
  })
  const rawApiModule =
    providerApiType === 'openai-completions'
      ? packageBridge.openAiCompletionsApi
      : packageBridge.anthropicMessagesApi
  const apiModule = wrapPiApiModuleWithPayloadNormalization({
    apiModule: rawApiModule,
    invokeContext,
    providerApiType,
    baseUrl,
    customReasoning: runtimeEnvironment.customReasoning,
    tokenTelemetry
  })

  const models = packageBridge.piAi.createModels()
  const provider = packageBridge.piAi.createProvider({
    id: providerId,
    name: 'CapCutHelper ClaudeCode',
    baseUrl,
    auth: {
      apiKey: {
        name: 'CapCutHelper runtime API key',
        async resolve() {
          if (!runtimeGatewayToken) return undefined
          return {
            auth: {
              headers: {
                Authorization: `Bearer ${runtimeGatewayToken}`
              }
            }
          }
        }
      }
    },
    models: [
      {
        id: modelId,
        name: `CapCutHelper ${modelId}`,
        api: providerApiType,
        provider: providerId,
        baseUrl,
        reasoning: false,
        input: ['text', 'image'],
        compat:
          providerApiType === 'openai-completions'
            ? {
                supportsDeveloperRole: false
              }
            : undefined,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0
        },
        contextWindow: contextWindowTokens,
        maxTokens: maxOutputTokens
      }
    ],
    api: apiModule as any
  })
  models.setProvider(provider)

  // Await database recovery only. Runtime storage is shared topic memory;
  // background persistence must never become a prompt/completion barrier.
  const storage = await runBootstrapStep(input.signal, () => SqlitePiSessionStorage.openOrCreate({
    topicId: invokeContext.projection.topicId,
    requestedSessionId: invokeContext.projection.piSessionId,
    invocationId: invokeContext.projection.userMessageId ?? invokeContext.runtime.traceId,
    metadata: {
      agentId: invokeContext.runtime.agentId,
      workspacePath: invokeContext.runtime.workspacePath
    }
  }))
  const session = new DurableSession(storage)

  const model = models.getModel(providerId, modelId) as PiModel | undefined
  if (!model) {
    throw new Error(`Failed to resolve pi model ${providerId}/${modelId}`)
  }

  const interactiveUpdatedInputs = new Map<string, Record<string, unknown>>()
  const nestedToolListeners = new Set<(event: PiNestedToolEvent) => void | Promise<void>>()
  const emitNestedToolEvent = async (event: PiNestedToolEvent): Promise<void> => {
    await Promise.allSettled(Array.from(nestedToolListeners, (listener) => listener(event)))
  }

  const builtinTools = buildBuiltinTools({
    packageBridge,
    invokeContext,
    runtimeEnvironment,
    interactiveUpdatedInputs
  })
  const mcpTools = await buildMcpTools({
    packageBridge,
    invokeContext,
    options,
    signal: input.signal
  })
  try {
    throwIfCancelled(input.signal)
    const codemodeTool = buildCodemodeTool({
      packageBridge,
      mcpTools: mcpTools.tools,
      invokeContext,
      canUseTool,
      pendingFileChanges,
      emitNestedToolEvent
    })
    const tools = [...builtinTools, codemodeTool, ...mcpTools.tools]
    const activeToolNames = [...builtinTools.map((tool) => tool.name), codemodeTool.name]

    const systemPrompt = [
      invokeContext.prompt.systemPrompt,
      buildImageInputGuidance(invokeContext.runtime.model?.supportsImageInput === true)
    ].filter(Boolean).join('\n\n')
    const harness = new packageBridge.agentCore.DurableAgentAdapter({
      session,
      models,
      model,
      systemPrompt,
      tools,
      activeToolNames,
      resources: {
        skills: invokeContext.prompt.resources.skills.map((skill) => ({
          name: skill.name,
          description: skill.description,
          content: skill.content,
          filePath: skill.filePath
        })),
        promptTemplates: invokeContext.prompt.resources.promptTemplates.map((template) => ({
          name: template.name,
          description: template.description,
          content: template.content
        }))
      }
    })

    const mcpToolNames = new Set(mcpTools.tools.map((tool) => tool.name))
    const projectReadImageContext = createReadImageContextProjector(invokeContext.runtime.workspacePath, undefined, {
      supportsImageInput: invokeContext.runtime.model?.supportsImageInput === true
    })
    const projectModelImages = createModelImageContextProjector(input.signal)
    const compactionListeners = new Set<(event: ContextCompactionProgress) => void>()
    const compactor = createContextCompactor({
      core: packageBridge.agentCore, models, model, session, systemPrompt,
      isRetryableAssistantError: packageBridge.piAi.isRetryableAssistantError,
      tools: tools.filter(tool => activeToolNames.includes(tool.name)),
      limits: runtimeEnvironment.modelTokenLimits,
      signal: input.signal,
      onProgress(event) {
        for (const listener of compactionListeners) listener(event)
      },
      log(event, fields) {
        logger.info(`[PiContext] ${event}`, {
          traceId: invokeContext.runtime.traceId, sessionId: invokeContext.runtime.sessionId,
          model: model.id, ...fields
        })
      }
    })
    let compactionCompleted = false
    compactionListeners.add(event => {
      if (event.phase === 'start') tokenTelemetry.observeContext({}, 'invalidated', model.id, telemetryProviderId, 'context-compaction-in-progress')
      if (event.phase === 'complete') compactionCompleted = true
    })
    const contextPayload = (messages: unknown[]) => ({
      system: systemPrompt,
      messages: messages.map((message: any) => message.role === 'compactionSummary'
        ? { role: 'user', content: message.content ?? message.summary }
        : message),
      tools: harness.getActiveTools().map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))
    })
    harness.on('context', async (context: any, signal?: AbortSignal) => {
      const messages = await compactor.project(await projectModelImages(await projectReadImageContext(context.messages)), signal)
      if (compactionCompleted) {
        tokenTelemetry.observeContext(contextPayload(messages), 'post-compaction')
        compactionCompleted = false
      }
      return { messages }
    })
    const runtimeTelemetryObserver = createRuntimeTelemetryObserver({
      harness, session, projectReadImageContext, contextPayload, tokenTelemetry,
      modelId: model.id, providerId: telemetryProviderId
    })
    const unsubscribeRuntimeTelemetry = harness.subscribe(runtimeTelemetryObserver.listener)
    harness.on('tool_result', async (context: any) => {
      if (context.isError) return undefined
      const artifact = mcpToolNames.has(context.toolName)
        ? projectMcpArtifactForContext(context, invokeContext.runtime.workspacePath) : undefined
      if (artifact) return artifact
      if (!Array.isArray(context.content) || !context.content.some((part: any) => part.type === 'image')) return undefined
      return {
        content: await normalizeModelImageContent(context.content, input.signal),
        details: context.details, usage: context.usage, isError: context.isError
      }
    })

    harness.on('tool_call', async (context: any, signal?: AbortSignal) => {
      await capturePendingFileChangeSnapshots({
        toolName: context.toolName,
        toolInput: context.input,
        toolCallId: context.toolCallId,
        cwd: invokeContext.runtime.workspacePath,
        pendingFileChanges
      })

      if (!canUseTool) return undefined

      const decision = await canUseTool(context.toolName, context.input, {
        signal: signal ?? input.signal ?? new AbortController().signal,
        suggestions: [],
        toolUseID: context.toolCallId
      })

      if (decision.behavior === 'deny') {
        return {
          block: true,
          reason: decision.message
        }
      }

      if (
        decision.behavior === 'allow' &&
        decision.updatedInput &&
        typeof decision.updatedInput === 'object' &&
        !Array.isArray(decision.updatedInput)
      ) {
        interactiveUpdatedInputs.set(context.toolCallId, decision.updatedInput as Record<string, unknown>)
        for (const key of Object.keys(context.input)) delete context.input[key]
        Object.assign(context.input, decision.updatedInput)
      }

      return undefined
    })

    persistSessionEntry(
      session.appendSessionName(`ClaudeCode ${invokeContext.runtime.sessionId}`),
      'session_name',
      invokeContext.runtime.traceId
    )
    persistSessionEntry(
      session.appendCustomEntry('claudecode_invoke_context', {
        // Base64 payloads can push this diagnostic entry past the storage
        // entry-size limit, which would brick session restore. Keep types only.
        runtime: { ...invokeContext.runtime, images: invokeContext.runtime.images?.map(({ mediaType }) => ({ mediaType })) },
        skills: invokeContext.skills,
        tools: {
          activeToolNames: invokeContext.tools.activeToolNames,
          bridgedActiveToolNames: activeToolNames,
          toolLayer: invokeContext.tools.toolLayer,
          mountedMcpServers: invokeContext.tools.mountedMcpServers
        },
        projection: invokeContext.projection
      }),
      'claudecode_invoke_context',
      invokeContext.runtime.traceId
    )

    throwIfCancelled(input.signal)
    return {
      storage,
      session,
      models,
      provider,
      model,
      tokenLimits: runtimeEnvironment.modelTokenLimits,
      tokenTelemetry,
      unsubscribeTokenTelemetry: unsubscribeRuntimeTelemetry,
      flushTokenTelemetryQueue: runtimeTelemetryObserver.flush,
      harness,
      contextCompaction: {
        getFailure: compactor.getFailure,
        isCompacting: compactor.isCompacting,
        subscribe(listener) {
          compactionListeners.add(listener)
          return () => { compactionListeners.delete(listener) }
        }
      },
      tools,
      mcpClients: mcpTools.clients,
      subscribeNestedToolEvents(listener) {
        nestedToolListeners.add(listener)
        return () => {
          nestedToolListeners.delete(listener)
        }
      }
    }
  } catch (error) {
    await Promise.allSettled(mcpTools.clients.map((client) => client.close()))
    throw error
  }
}

export async function createClaudeCodeHarness(input: {
  invokeContext: ClaudeCodeInvokeContext
  runtimeEnvironment: ClaudeRuntimeEnvironment
  options: Options
  signal?: AbortSignal
  canUseTool?: CanUseTool
  pendingFileChanges: Map<string, PendingFileChangeSnapshot[]>
}): Promise<ClaudeCodeHarnessAdapter> {
  const { invokeContext } = input
  throwIfCancelled(input.signal)
  const projectionEvents: ClaudeCodeHarnessProjectionEvent[] = []

  const createAdapter = (
    mode: ClaudeCodeHarnessAdapter['mode'],
    importStrategy: ClaudeCodeHarnessAdapter['importStrategy'],
    extras?: Pick<ClaudeCodeHarnessAdapter, 'packageBridge' | 'runtimeBridge' | 'packageStatus'>
  ): ClaudeCodeHarnessAdapter => ({
    enabled: mode !== 'disabled',
    mode,
    importStrategy,
    invokeContext,
    packageBridge: extras?.packageBridge,
    runtimeBridge: extras?.runtimeBridge,
    packageStatus: extras?.packageStatus,
    appendUserPrompt(text) {
      const normalizedText = String(text || '').trim()
      if (!normalizedText || !extras?.runtimeBridge) return

      persistSessionEntry(
        extras.runtimeBridge.session.appendMessage({
          role: 'user',
          content: normalizedText,
          timestamp: Date.now()
        }),
        'message:user',
        invokeContext.runtime.traceId
      )
    },
    appendAssistantResponse(entry) {
      const normalizedText = String(entry.text || '').trim()
      if (!normalizedText || !extras?.runtimeBridge) return

      persistSessionEntry(
        extras.runtimeBridge.session.appendMessage({
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: normalizedText
            }
          ],
          api: extras.runtimeBridge.model.api,
          provider: extras.runtimeBridge.model.provider,
          model: extras.runtimeBridge.model.id,
          usage: createEmptyUsage(),
          stopReason: entry.stopReason ?? 'stop',
          errorMessage: entry.errorMessage,
          timestamp: Date.now()
        }),
        'message:assistant',
        invokeContext.runtime.traceId
      )
    },
    recordProjectionEvent(event) {
      // Chunk telemetry is not durable conversation history.
      if (mode === 'disabled' || event.kind === 'chunk') return

      const persistedEvent = {
        ...event,
        timestamp: new Date().toISOString()
      }

      projectionEvents.push(persistedEvent)

      if (projectionEvents.length > MAX_RECORDED_PROJECTION_EVENTS) {
        projectionEvents.splice(0, projectionEvents.length - MAX_RECORDED_PROJECTION_EVENTS)
      }

      if (extras?.runtimeBridge) {
        persistSessionEntry(
          extras.runtimeBridge.session.appendCustomEntry('claudecode_projection_event', persistedEvent),
          'claudecode_projection_event',
          invokeContext.runtime.traceId
        )
      }
    },
    getProjectionEvents() {
      return [...projectionEvents]
    }
  })

  try {
    const packageBridge = await runBootstrapStep(input.signal, tryLoadPiPackageBridge)
    const runtimeBridge = await buildPiRuntimeBridge({
      packageBridge,
      invokeContext,
      runtimeEnvironment: input.runtimeEnvironment,
      options: input.options,
      canUseTool: input.canUseTool,
      signal: input.signal,
      pendingFileChanges: input.pendingFileChanges
    })
    const packageStatus = {
      agentCoreLoaded: true,
      piAiLoaded: true,
      runtimeBootstrapped: true,
      bootstrapProviderId: runtimeBridge.model.provider,
      bootstrapModelId: runtimeBridge.model.id,
      bridgedToolCount: runtimeBridge.tools.length,
      bridgedMcpServerCount: runtimeBridge.mcpClients.length,
      agentCoreExportsPreview: Object.keys(packageBridge.agentCore).slice(0, 12),
      piAiExportsPreview: Object.keys(packageBridge.piAi).slice(0, 12)
    }

    return createAdapter('pi-npm', 'npm-native-import', {
      packageBridge,
      runtimeBridge,
      packageStatus
    })
  } catch (error) {
    if (isCancellation(error, input.signal)) { throwIfCancelled(input.signal); throw error }
    const loaderError = error instanceof Error ? error.message : String(error)
    logger.error('[AgentCore] failed to bootstrap mandatory pi harness', {
      traceId: invokeContext.runtime.traceId,
      topicId: invokeContext.projection.topicId,
      piSessionId: invokeContext.projection.piSessionId,
      importStrategy: 'npm-native-import',
      loaderError
    })
    throw new Error(`Failed to bootstrap pi harness: ${loaderError}`)
  }
}
