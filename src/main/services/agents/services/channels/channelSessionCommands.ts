import { loggerService } from '@logger'
import { modelsService } from '@main/apiServer/services/models'
import { CustomChatModelsService, getDisabledOfficialModelIds } from '@main/services/CustomChatModelsService'
import Store from 'electron-store'

const logger = loggerService.withContext('ChannelSessionCommands')

/** Renderer-owned chat store; titles only exist there (backend `name` is the agent name). */
const CHAT_STORAGE_KEY = 'capcut-helper-chat-sessions-v1'

let chatStoreView: Store | null = null

/** runtimeSessionId → desktop chat title. Empty when the desktop never imported the session. */
export function readDesktopChatTitles(): Map<string, string> {
  const titles = new Map<string, string>()
  try {
    chatStoreView ??= new Store({ name: 'vectcut' })
    const sessions = chatStoreView.get(CHAT_STORAGE_KEY)
    if (!Array.isArray(sessions)) return titles
    for (const session of sessions) {
      const id = String((session as Record<string, unknown>)?.runtimeSessionId || '').trim()
      const title = String((session as Record<string, unknown>)?.title || '').trim()
      if (id && title) titles.set(id, title)
    }
  } catch (error) {
    logger.warn('Failed to read desktop chat titles', { error: error instanceof Error ? error.message : String(error) })
  }
  return titles
}

export type ChannelModelChoice = {
  /** Composite `provider:modelId` persisted on the session. */
  value: string
  /** What the user is shown and can type: bare model id for official models. */
  alias: string
  label: string
  thinkingLevels: string[]
  thinkingDefault?: string
}

const levels = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()).map((item) => item.trim().toLowerCase())
  : []

/** Same sources and filters as the desktop picker: enabled official models plus enabled custom models. */
export async function listChannelModels(): Promise<ChannelModelChoice[]> {
  const choices: ChannelModelChoice[] = []
  const disabled = new Set(getDisabledOfficialModelIds().map((id) => id.toLowerCase()))
  const listed = await modelsService.getModels({})
  for (const item of listed.data) {
    const value = String(item.id || '').trim()
    if (!value) continue
    const alias = String(item.provider_model_id || '').trim() || value
    // The desktop disables official models by their bare id (the picker's option value).
    if (disabled.has(alias.toLowerCase())) continue
    choices.push({
      value,
      alias,
      label: String(item.name || '').trim() || value,
      thinkingLevels: levels(item.thinking_levels),
      thinkingDefault: item.thinking_default
    })
  }
  try {
    for (const model of new CustomChatModelsService().list()) {
      const value = `${model.id}:${model.modelId}`
      choices.push({
        value,
        alias: value,
        label: String(model.name || '').trim() || value,
        thinkingLevels: levels(model.reasoning_levels)
      })
    }
  } catch (error) {
    logger.warn('Failed to list custom models for channel command', {
      error: error instanceof Error ? error.message : String(error)
    })
  }
  return choices
}

export function findModelChoice(choices: ChannelModelChoice[], model: string): ChannelModelChoice | undefined {
  const target = String(model || '').trim().toLowerCase()
  if (!target) return undefined
  return choices.find((choice) => choice.value.toLowerCase() === target || choice.alias.toLowerCase() === target)
}

/** Default model for a brand-new channel conversation: the backend default if enabled, else the first enabled model. */
export async function resolveDefaultChannelModel(): Promise<string> {
  const choices = await listChannelModels()
  if (choices.length === 0) return ''
  const preferred = await modelsService.getDefaultModel()
  const hit = preferred ? findModelChoice(choices, preferred) : undefined
  return (hit || choices[0]).value
}

/** Accepts a 1-based index from /models, an exact id, or a unique id/name fragment. */
export function resolveModelChoice(choices: ChannelModelChoice[], arg: string): ChannelModelChoice | undefined {
  const target = String(arg || '').trim()
  if (!target) return undefined
  if (/^\d+$/.test(target)) {
    const index = Number(target)
    return index >= 1 && index <= choices.length ? choices[index - 1] : undefined
  }
  const exact = findModelChoice(choices, target)
  if (exact) return exact
  const lower = target.toLowerCase()
  const matches = choices.filter((choice) => [choice.value, choice.alias, choice.label]
    .some((field) => field.toLowerCase().includes(lower)))
  return matches.length === 1 ? matches[0] : undefined
}

export function formatModelList(choices: ChannelModelChoice[], current: string): string {
  if (choices.length === 0) return '模型列表为空，请检查网络或模型设置。'
  const active = findModelChoice(choices, current)
  return [
    `可用模型（当前：${active?.alias || current || '未设置'}）`,
    ...choices.map((choice, index) => `${index + 1}. ${choice.alias}`),
    '',
    '用 /model <序号或ID> 切换'
  ].join('\n')
}

export function formatThinkingStatus(choice: ChannelModelChoice | undefined, current: string): string {
  if (!choice || choice.thinkingLevels.length === 0) return '当前模型不支持调节思考强度。'
  const effective = current || choice.thinkingDefault || choice.thinkingLevels[0]
  return [
    `当前思考强度：${effective}（${choice.alias}）`,
    `可选：${choice.thinkingLevels.join(' / ')}`,
    '',
    '用 /think <等级> 切换'
  ].join('\n')
}

export type ChannelSessionChoice = { id: string; title: string }

/** /switch takes the conversation name; the /history index and the session id remain shortcuts. */
export function resolveSessionChoice(choices: ChannelSessionChoice[], arg: string): ChannelSessionChoice | undefined {
  const target = String(arg || '').trim()
  if (!target) return undefined
  const lower = target.toLowerCase()
  const exact = choices.find((choice) => choice.title.toLowerCase() === lower)
  if (exact) return exact
  const byTitle = choices.filter((choice) => choice.title.toLowerCase().includes(lower))
  if (byTitle.length === 1) return byTitle[0]
  if (byTitle.length > 1) return undefined
  if (/^\d+$/.test(target)) {
    const index = Number(target)
    return index >= 1 && index <= choices.length ? choices[index - 1] : undefined
  }
  const byId = choices.filter((choice) => choice.id.toLowerCase() === lower || choice.id.toLowerCase().startsWith(lower))
  return byId.length === 1 ? byId[0] : undefined
}