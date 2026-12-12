export const SLASH_COMMANDS = [
  { name: 'new', description: '新建对话' },
  { name: 'switch', description: '切换对话', args: '<会话名>' },
  { name: 'delete', description: '删除对话', args: '<会话名>' },
  { name: 'history', description: '对话列表' },
  { name: 'models', description: '模型列表' },
  { name: 'model', description: '切换模型', args: '<序号|ID>' },
  { name: 'think', description: '切换思考强度', args: '<等级>' },
  { name: 'thinklevel', description: '查看思考级别' }
] as const

export type SlashCommandName = (typeof SLASH_COMMANDS)[number]['name']

const COMMAND_REGEX = new RegExp(`^\\/(${SLASH_COMMANDS.map((c) => c.name).join('|')})\\b`)

export function isSlashCommand(text: string): boolean {
  return COMMAND_REGEX.test(text.trim())
}

/**
 * A message that starts like a slash command but isn't a recognized one (e.g. a typo
 * such as "/swtich"). The first token must be a single slash-word with no further "/",
 * so absolute paths like "/Users/foo" still pass through as normal messages.
 */
export function isUnknownSlashCommand(text: string): boolean {
  const trimmed = text.trim()
  if (isSlashCommand(trimmed)) return false
  return /^\/[A-Za-z][A-Za-z0-9_-]*(?:\s|$)/.test(trimmed)
}

/** Commands must start the message; everything after the name is the argument. */
export function parseSlashCommand(text: string): { command: SlashCommandName; args?: string } | null {
  const trimmed = text.trim()
  const match = COMMAND_REGEX.exec(trimmed)
  if (!match) return null
  const args = trimmed.slice(match[0].length).trim()
  return { command: match[1] as SlashCommandName, ...(args ? { args } : {}) }
}

/** Operation guide appended to /new and to the first reply of a conversation. */
export function formatCommandGuide(): string {
  return [
    '---------------------',
    '操作列表：',
    ...SLASH_COMMANDS.map((cmd) => `${cmd.description}： /${cmd.name}${'args' in cmd ? ` ${cmd.args}` : ''}`)
  ].join('\n')
}