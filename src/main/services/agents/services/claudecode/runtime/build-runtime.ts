import path from 'node:path'

import { loggerService } from '@logger'
import { config as apiConfigService } from '@main/apiServer/config'
import { modelsService } from '@main/apiServer/services/models'
import { validateModelId } from '@main/apiServer/utils'
import { isWin } from '@main/constant'
import { CustomChatModelsService } from '@main/services/CustomChatModelsService'
import { compileCustomReasoningMap } from '../reasoning-map'
import { resolveCustomReasoningMap } from '../../../../../../components/ModelSettings/modelCatalog.js'
import { getProxyEnvironment } from '@main/services/proxy/nodeProxy'
import { agentRuntimeAuthService } from '@main/services/agents/services/AgentRuntimeAuthService'
import { CHERRY_CLAW_AGENT_ID } from '@main/services/agents/services/builtin/BuiltinAgentIds'
import { getResourcePath } from '@main/utils'
import { autoDiscoverGitBash, findBundledPython, getBinaryPath, prependPathEntry } from '@main/utils/process'
import getLoginShellEnvironment from '@main/utils/shell-env'
import { withoutTrailingApiVersion } from '@shared/utils'
import { app } from 'electron'

import type { GetAgentSessionResponse } from '../..'
import { isVectcutGatewayUrl } from '../../../gatewayAuth'

const logger = loggerService.withContext('ClaudeCodeRuntime')

type ValidatedModelInfo = Awaited<ReturnType<typeof validateModelId>>
type RuntimeApiConfig = Awaited<ReturnType<typeof apiConfigService.get>>

export type CustomReasoningSnapshot = Readonly<{
  level: string
  patch: Record<string, unknown>
}>

export type ClaudeRuntimeEnvironment = {
  customReasoning?: CustomReasoningSnapshot
  cwd: string
  modelInfo: ValidatedModelInfo
  modelTokenLimits?: {
    contextWindowTokens?: number
    maxInputTokens?: number
    maxOutputTokens?: number
    compactionTriggerTokens?: number
  }
  apiConfig: RuntimeApiConfig
  env: Record<string, string>
}

const BLOCKED_ENV_KEYS = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_GIT_BASH_PATH',
  'CHERRY_STUDIO_PYTHON_PATH',
  'CHERRY_STUDIO_NODE_PROXY_RULES',
  'CHERRY_STUDIO_NODE_PROXY_BYPASS_RULES',
  'VECTCUT_FONTS_DIR',
  'VECTCUT_FONT_HELPER',
  'NODE_OPTIONS',
  '__PROTO__',
  'CONSTRUCTOR',
  'PROTOTYPE'
])

export function resolveWorkspaceCwd(session: GetAgentSessionResponse): string {
  const configuredWorkspacePath = String(
    (session.configuration as Record<string, unknown> | undefined)?.selected_workspace_path || ''
  ).trim()
  const cwdCandidate = path.isAbsolute(configuredWorkspacePath) ? configuredWorkspacePath : session.accessible_paths[0] || ''
  return cwdCandidate ? path.normalize(path.resolve(cwdCandidate)) : ''
}

export async function buildClaudeRuntimeEnvironment(input: {
  session: GetAgentSessionResponse
  modelOverride?: string
  thinkingLevel?: string
  cwd: string
  enableToolSearch: boolean
}): Promise<ClaudeRuntimeEnvironment> {
  const { session, modelOverride, cwd, enableToolSearch } = input

  const runtimeModel = String(modelOverride || session.model || '').trim()
  const validatedModelInfo = await validateModelId(runtimeModel)
  // Validation may return a cached provider; runtime normalization must stay invocation-local.
  const modelInfo = {
    ...validatedModelInfo,
    provider: validatedModelInfo.provider ? { ...validatedModelInfo.provider } : undefined
  }
  if (!modelInfo.valid) {
    throw new Error(`Invalid model ID '${runtimeModel}': ${JSON.stringify(modelInfo.error)}`)
  }

  const provider = modelInfo.provider
  if (!provider) {
    throw new Error('Provider not found for model')
  }

  const isCustomProvider = provider.id?.startsWith('custom-') === true
  let modelTokenLimits: ClaudeRuntimeEnvironment['modelTokenLimits']
  let isCatalogModel = false
  if (!isCustomProvider) {
    try {
      const listedModels = await modelsService.getModels({})
      const remoteModel = listedModels.data.find(
        (item) =>
          item.id === runtimeModel ||
          (item.provider === provider.id && item.provider_model_id === modelInfo.modelId)
      )
      if (remoteModel) {
        isCatalogModel = true
        modelTokenLimits = {
          contextWindowTokens: remoteModel.context_window_tokens,
          maxInputTokens: remoteModel.max_input_tokens,
          maxOutputTokens: remoteModel.max_output_tokens,
          compactionTriggerTokens: remoteModel.compaction_trigger_tokens
        }
      }
    } catch (error) {
      logger.warn('Failed to resolve model token limits; using runtime defaults', {
        model: runtimeModel,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  if (isCustomProvider && (!['openai', 'anthropic'].includes(provider.type) || !provider.apiKey?.trim())) {
    throw new Error('Custom providers require an explicit protocol and API key')
  }
  let customReasoning: CustomReasoningSnapshot | undefined
  if (isCustomProvider) {
    // Resolve the persisted exact composite key, never renderer-provided map text or
    // a bare provider model ID (which may be shared by multiple custom entries).
    const customModel = new CustomChatModelsService().list().find(
      (model) => `${model.id}:${model.modelId}` === runtimeModel
    )
    if (!customModel) {
      throw new Error(`Custom model '${runtimeModel}' is missing, disabled, or incomplete. Enable and configure this exact model in Model Settings, then select it again.`)
    }
    // Custom limits belong to this exact persisted entry, not remote metadata.
    modelTokenLimits = {
      contextWindowTokens: customModel.context_window_tokens,
      maxOutputTokens: customModel.max_output_tokens
    }
    const source = resolveCustomReasoningMap(customModel.modelId, customModel.protocol, customModel.reasoning_level_map, customModel.baseUrl)
    const levels = customModel.reasoning_levels ?? []
    if (levels.length > 0 || source?.trim()) {
      const level = input.thinkingLevel === undefined ? levels[0] : input.thinkingLevel
      if (typeof level !== 'string' || !levels.includes(level)) {
        throw new Error(`Invalid custom reasoning level for '${runtimeModel}'. Select one of the configured reasoning_levels: ${levels.join(', ') || '(none; configure levels in Model Settings)'}`)
      }
      try {
        // Evaluate once: subsequent settings edits cannot change an in-flight invocation.
        customReasoning = Object.freeze({ level, patch: compileCustomReasoningMap(source ?? '').evaluate(level) })
      } catch (error) {
        throw new Error(`Invalid custom reasoning_level_map for '${runtimeModel}'. Fix the mapping in Model Settings: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    let url: URL
    try { url = new URL(customModel.baseUrl) } catch { throw new Error('Invalid custom provider URL') }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.hash) {
      throw new Error('Invalid custom provider URL')
    }
    // Restore the persisted endpoint: provider validation may append /v1, while
    // the Anthropic SDK appends /v1/messages itself. Never use session overrides.
    provider.apiHost = customModel.baseUrl.trim().replace(/\/+$/, '')
    provider.anthropicApiHost = provider.apiHost
  }
  const isAzureOpenAI = provider.type === 'azure-openai'
  const isAnthropicType = provider.type === 'anthropic'
  const sessionEnvVars = (session.configuration as Record<string, unknown> | undefined)?.env_vars as
    | Record<string, unknown>
    | undefined
  const gatewayAnthropicBaseUrl = String(
    sessionEnvVars?.VECTCUT_ANTHROPIC_API_BASE_URL || sessionEnvVars?.VECTCUT_API_BASE_URL || ''
  ).trim()

  // Catalog provider IDs describe protocols, not direct vendor credentials.
  // The built-in channel agent must use the same gateway as desktop chats.
  if (session.agent_id === CHERRY_CLAW_AGENT_ID && isCatalogModel
    && ['anthropic', 'openai', 'gemini'].includes(provider.id)) {
    provider.apiHost = 'https://open.vectcut.com/llm/chat'
    provider.anthropicApiHost = provider.apiHost
  }

  if (!provider.apiHost?.trim() && gatewayAnthropicBaseUrl) {
    provider.apiHost = gatewayAnthropicBaseUrl
  }

  if (!isCustomProvider && !provider.anthropicApiHost?.trim() && gatewayAnthropicBaseUrl) {
    provider.anthropicApiHost = gatewayAnthropicBaseUrl
  }

  const hasAnthropicHost = provider.anthropicApiHost?.trim() || provider.apiHost?.trim() || gatewayAnthropicBaseUrl

  if (!isAnthropicType && !isAzureOpenAI && !hasAnthropicHost) {
    logger.error('Anthropic provider configuration is missing', {
      modelInfo
    })
    throw new Error(`Invalid provider type '${provider.type}'. Expected 'anthropic' provider type.`)
  }

  if (!provider.apiKey) {
    provider.apiKey = provider.id
  }

  const apiConfig = await apiConfigService.get()

  const loginShellEnv = await getLoginShellEnvironment()
  const customGitBashPath = isWin ? autoDiscoverGitBash() : null
  const bundledPythonPath = findBundledPython()
  const bunPath = await getBinaryPath('bun')

  const resolveAnthropicBaseUrl = (): string => {
    if (isAzureOpenAI) {
      const host = withoutTrailingApiVersion(provider.apiHost).replace(/\/openai$/, '')
      return `${host}/anthropic`
    }
    return withoutTrailingApiVersion(provider.anthropicApiHost?.trim() || provider.apiHost || gatewayAnthropicBaseUrl)
  }

  const anthropicBaseUrl = resolveAnthropicBaseUrl()
  const sessionVectcutApiKey = String(sessionEnvVars?.VECTCUT_API_KEY || '').trim()
  const providerApiKey = String(provider.apiKey || '').trim()
  // Pi's OpenAI transport uses apiHost, not the optional Anthropic host.
  const credentialBaseUrl = isAnthropicType ? anthropicBaseUrl : String(provider.apiHost || '').trim()
  const shouldUseRuntimeGatewayToken = !isCustomProvider && isVectcutGatewayUrl(credentialBaseUrl)
  let runtimeAuthToken = providerApiKey

  if (shouldUseRuntimeGatewayToken) {
    try {
      runtimeAuthToken = await agentRuntimeAuthService.ensureValidAccessToken()
    } catch (error) {
      if (sessionVectcutApiKey) {
        runtimeAuthToken = sessionVectcutApiKey
        logger.warn('Falling back to session-scoped VECTCUT_API_KEY after runtime token refresh failed', {
          sessionId: session.id,
          error: error instanceof Error ? error.message : String(error)
        })
      } else {
        throw error
      }
    }
  }

  const env: Record<string, string> = {
    ...loginShellEnv,
    ...getProxyEnvironment(process.env),
    CLAUDE_CODE_USE_BEDROCK: '0',
    ANTHROPIC_API_KEY: runtimeAuthToken,
    ANTHROPIC_AUTH_TOKEN: runtimeAuthToken,
    ANTHROPIC_BASE_URL: anthropicBaseUrl,
    ANTHROPIC_MODEL: modelInfo.modelId,
    ANTHROPIC_DEFAULT_OPUS_MODEL: modelInfo.modelId,
    ANTHROPIC_DEFAULT_SONNET_MODEL: modelInfo.modelId,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: modelInfo.modelId,
    ELECTRON_RUN_AS_NODE: '1',
    ELECTRON_NO_ATTACH_CONSOLE: '1',
    // Windows Python defaults to the ANSI code page (GBK on zh-CN) for stdio
    // and open(); force UTF-8 so child output matches the UTF-8 decode path.
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    CLAUDE_CONFIG_DIR: path.join(app.getPath('userData'), '.claude'),
    ENABLE_TOOL_SEARCH: enableToolSearch ? 'auto' : '0',
    CHERRY_STUDIO_BUN_PATH: bunPath,
    WORKSPACE_ROOT: cwd,
    VECTCUT_FONTS_DIR: path.join(getResourcePath(), 'fonts'),
    VECTCUT_FONT_HELPER: path.join(getResourcePath(), 'fonts', 'bundled_font.py'),
    VECTCUT_SLIMSAM_SCRIPT: path.join(getResourcePath(), 'slimsam', 'segment.py'),
    VECTCUT_SLIMSAM_MODELS: path.join(getResourcePath(), 'slimsam', 'models'),
    ...(customGitBashPath ? { CLAUDE_CODE_GIT_BASH_PATH: customGitBashPath } : {})
  }

  if (customGitBashPath) {
    logger.info('Prepared Claude Git Bash env', {
      sessionId: session.id,
      cwd,
      resourcesPath: process.resourcesPath,
      gitBashPath: customGitBashPath,
      gitBashDir: path.dirname(customGitBashPath)
    })
  }

  if (bundledPythonPath) {
    prependPathEntry(env, path.dirname(bundledPythonPath))
    env.CHERRY_STUDIO_PYTHON_PATH = bundledPythonPath
  }

  if (sessionEnvVars && typeof sessionEnvVars === 'object') {
    for (const [key, value] of Object.entries(sessionEnvVars)) {
      const upperKey = key.toUpperCase()
      if (BLOCKED_ENV_KEYS.has(upperKey)) {
        logger.warn('Blocked user env var override for system-critical variable', { key })
      } else if (typeof value === 'string') {
        env[key] = value
      }
    }
  }

  return {
    cwd,
    modelInfo,
    modelTokenLimits,
    customReasoning,
    apiConfig,
    env
  }
}
