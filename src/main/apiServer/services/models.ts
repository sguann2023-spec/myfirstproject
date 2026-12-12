import type { ApiModel, ApiModelsFilter, ApiModelsResponse } from '../../../renderer/src/types/apiModels'
import { parseOfficialModelCatalog } from '@shared/officialModelCatalog'
import { resolveClientType } from '@shared/network/clientMeta'
import { loggerService } from '../../services/LoggerService'

const logger = loggerService.withContext('ModelsService')
const CHAT_MODELS_URL = 'https://open.vectcut.com/llm/chat/model_list'

type ParsedModelItem = {
  modelId: string
  name: string
  providerId?: string
  providerType?: string
  providerName?: string
  contextWindowTokens?: number
  maxInputTokens?: number
  maxOutputTokens?: number
  compactionTriggerTokens?: number
  thinkingLevels?: string[]
  thinkingDefault?: string
}

const parsePositiveInteger = (value: unknown): number | undefined => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

const normalizeModelItem = (item: unknown): ParsedModelItem | undefined => {
  if (typeof item === 'string') {
    const value = item.trim()
    return value ? { modelId: value, name: value } : undefined
  }
  if (!item || typeof item !== 'object') return undefined
  const record = item as Record<string, unknown>
  const modelId = String(
    record.model_id || record.provider_model_id || record.model || record.name || record.id || record.value || record.model_name || ''
  ).trim()
  if (!modelId) return undefined
  return {
    modelId,
    name: String(record.name || record.display_name || modelId).trim() || modelId,
    providerId: String(record.provider_id || '').trim() || undefined,
    providerType: String(record.provider_type || '').trim() || undefined,
    providerName: String(record.provider_name || '').trim() || undefined,
    contextWindowTokens: parsePositiveInteger(record.context_window_tokens),
    maxInputTokens: parsePositiveInteger(record.max_input_tokens),
    maxOutputTokens: parsePositiveInteger(record.max_output_tokens),
    compactionTriggerTokens: parsePositiveInteger(record.compaction_trigger_tokens),
    thinkingLevels: Array.isArray(record.thinking_levels)
      ? record.thinking_levels.filter((level): level is string => typeof level === 'string' && !!level.trim()).map((level) => level.trim().toLowerCase())
      : undefined,
    thinkingDefault: typeof record.thinking_default === 'string' ? record.thinking_default.trim().toLowerCase() || undefined : undefined
  }
}

const parseModelList = (payload: any): ParsedModelItem[] => {
  const candidates = [
    payload?.model_items,
    payload?.data?.model_items,
    payload?.data?.models,
    payload?.data?.list,
    payload?.data,
    payload?.models,
    payload?.model_list,
    payload?.list,
    payload
  ]
  const rawList = candidates.find((item) => Array.isArray(item)) || []
  const modelSet = new Set<string>()
  const parsed: ParsedModelItem[] = []
  rawList.forEach((item: unknown) => {
    const model = normalizeModelItem(item)
    if (!model || modelSet.has(model.modelId)) return
    modelSet.add(model.modelId)
    parsed.push(model)
  })
  return parsed
}

const resolveProviderMeta = (modelId: string): {
  providerId: string
  providerName: string
  providerType: 'openai' | 'anthropic' | 'gemini' | 'openai-response'
} => {
  const lower = String(modelId || '').toLowerCase()
  if (lower.startsWith('claude-')) {
    return { providerId: 'anthropic', providerName: 'Anthropic', providerType: 'anthropic' }
  }
  if (lower.startsWith('gemini-')) {
    return { providerId: 'gemini', providerName: 'Gemini', providerType: 'gemini' }
  }
  return { providerId: 'openai', providerName: 'OpenAI', providerType: 'openai' }
}

// Re-export for backward compatibility

export type ModelsFilter = ApiModelsFilter

export class ModelsService {
  // in-memory 缓存 model_list 拉取结果，避免同一进程内每次都走网络。
  // TTL 短一点，保证运营侧上新模型时能自动刷新。
  private static readonly BACKEND_LIST_CACHE_TTL_MS = 5 * 60 * 1000
  private backendListCache: { data: ParsedModelItem[]; defaultModel: string; expiresAt: number } | null = null
  private backendListInflight: Promise<ParsedModelItem[]> | null = null

  private async fetchBackendModelList(): Promise<ParsedModelItem[]> {
    const now = Date.now()
    if (this.backendListCache && this.backendListCache.expiresAt > now) {
      return this.backendListCache.data
    }
    if (this.backendListInflight) {
      return this.backendListInflight
    }

    this.backendListInflight = (async () => {
      // client_type makes the backend return the rich catalog (model_items + default_model);
      // without it the endpoint only sends a bare OpenAI-style list with no default.
      const url = new URL(CHAT_MODELS_URL)
      url.searchParams.set('client_type', resolveClientType())
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: '*/*' }
      })
      if (!res.ok) throw new Error(`model_list request failed: ${res.status}`)
      const payload = await res.json()
      const parsed = parseModelList(payload)
      this.backendListCache = {
        data: parsed,
        defaultModel: parseOfficialModelCatalog(payload).defaultModel,
        expiresAt: Date.now() + ModelsService.BACKEND_LIST_CACHE_TTL_MS
      }
      return parsed
    })().catch((error) => {
      if (this.backendListCache) {
        logger.warn('Failed to refresh model_list; using stale cache', { error })
        return this.backendListCache.data
      }
      throw error
    })

    try {
      return await this.backendListInflight
    } finally {
      this.backendListInflight = null
    }
  }

  async getModels(filter: ModelsFilter): Promise<ApiModelsResponse> {
    try {

      const providerType = String(filter.providerType || '').trim().toLowerCase()
      const offset = filter?.offset || 0
      const limit = filter?.limit

      const rawModels = await this.fetchBackendModelList()
      let modelData: ApiModel[] = rawModels.map((entry) => {
        const fallback = resolveProviderMeta(entry.modelId)
        const providerId = entry.providerId || fallback.providerId
        const providerType = (entry.providerType as any) || fallback.providerType
        const providerName = entry.providerName || fallback.providerName
        return {
          id: `${providerId}:${entry.modelId}`,
          object: 'model',
          created: 0,
          name: entry.name || entry.modelId,
          owned_by: providerId,
          provider: providerId,
          provider_name: providerName,
          provider_type: providerType,
          provider_model_id: entry.modelId,
          context_window_tokens: entry.contextWindowTokens,
          max_input_tokens: entry.maxInputTokens,
          max_output_tokens: entry.maxOutputTokens,
          compaction_trigger_tokens: entry.compactionTriggerTokens,
          thinking_levels: entry.thinkingLevels,
          thinking_default: entry.thinkingDefault
        }
      })

      if (providerType) {
        modelData = modelData.filter((item) => {
          const itemType = String(item.provider_type || '').toLowerCase()
          if (providerType === 'openai-response') return itemType === 'openai' || itemType === 'openai-response'
          return itemType === providerType
        })
      }

      const total = modelData.length
      if (limit !== undefined) {
        modelData = modelData.slice(offset, offset + limit)
      } else if (offset > 0) {
        modelData = modelData.slice(offset)
      }

      return {
        object: 'list',
        data: modelData,
        ...(limit !== undefined || offset !== 0 ? { total, offset } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    } catch (error: any) {
      logger.error('Error getting models', { error, filter })
      return {
        object: 'list',
        data: []
      }
    }
  }

  /** Backend-designated default model (bare id), or '' when unavailable. */
  async getDefaultModel(): Promise<string> {
    try {
      await this.fetchBackendModelList()
    } catch (error) {
      logger.warn('Failed to load default model', { error })
    }
    return this.backendListCache?.defaultModel || ''
  }
}

// Export singleton instance
export const modelsService = new ModelsService()
