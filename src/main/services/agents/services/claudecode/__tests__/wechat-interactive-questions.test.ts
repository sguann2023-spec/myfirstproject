import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubEnv('CHERRY_AUTO_ALLOW_TOOLS', '1')
const approval = vi.hoisted(() => vi.fn())
vi.mock('../tool-permissions', () => ({ promptForToolApproval: approval }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ debug() {}, info() {}, warn() {} }) } }))
vi.mock('../session-architecture/FileChangeJournalService', () => ({ fileChangeJournalService: {} }))

import { createToolPermissionHandlers } from '../tools/permission-hooks'
import { requiresInteractiveApproval, normalizeToolName, isRecord } from '../tools/runtime-file-helpers'

function createHandlers(options: { disableInteractiveQuestions?: boolean; autoAllowTools?: Set<string> } = {}) {
  return createToolPermissionHandlers({
    sessionId: 'wechat-session', cwd: '/tmp/wechatclaw',
    autoAllowTools: options.autoAllowTools ?? new Set<string>(),
    sessionAllowedTools: new Set(), readFilesInSession: new Set(), interactiveApprovalCache: new Map(),
    capturePendingFileChanges: vi.fn(async () => {}), normalizeToolName, requiresInteractiveApproval, isRecord,
    attachInternalToolContext: (_name, input) => input, resolveToolFilePath: () => null,
    disableInteractiveQuestions: options.disableInteractiveQuestions
  })
}

const questionInput = { questions: [{ question: '选哪个模型?', header: '模型', options: [{ label: 'A' }] }] }
const signal = () => new AbortController().signal

function preToolUse(toolName: string, permissionMode = 'bypassPermissions') {
  return {
    hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: questionInput,
    permission_mode: permissionMode, cwd: '/tmp/wechatclaw', session_id: 'wechat-session'
  } as any
}

beforeEach(() => {
  approval.mockReset()
  approval.mockResolvedValue({ behavior: 'allow', updatedInput: {} })
})

describe('WeChat sessions cannot use AskUserQuestion', () => {
  it.each([
    'AskUserQuestion',
    'builtin_AskUserQuestion',
    'mcp__user-interaction__AskUserQuestion',
    'mcp__vectcut__user-interaction__AskUserQuestion'
  ])('canUseTool denies %s without prompting the renderer', async (toolName) => {
    const result = await createHandlers({ disableInteractiveQuestions: true }).canUseTool(
      toolName, questionInput, { signal: signal(), toolUseID: 'q-1' } as any
    )
    expect(result.behavior).toBe('deny')
    expect(result.message).toContain('WeChat')
    expect(approval).not.toHaveBeenCalled()
  })

  it.each(['bypassPermissions', 'default'])('PreToolUse denies under %s before any card is broadcast', async (mode) => {
    const decision = await createHandlers({ disableInteractiveQuestions: true }).preToolUseHook(
      preToolUse('AskUserQuestion', mode), 'q-2', { signal: signal() } as any
    )
    expect(decision).toMatchObject({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
    })
    expect(approval).not.toHaveBeenCalled()
  })

  it('PreToolUse denies even when the tool is auto-allowed', async () => {
    const handlers = createHandlers({
      disableInteractiveQuestions: true,
      autoAllowTools: new Set(['AskUserQuestion'])
    })
    const decision = await handlers.preToolUseHook(preToolUse('AskUserQuestion'), 'q-3', { signal: signal() } as any)
    expect(decision).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect(approval).not.toHaveBeenCalled()
  })

  it('leaves other tools on the normal approval policy', async () => {
    const handlers = createHandlers({ disableInteractiveQuestions: true, autoAllowTools: new Set(['Bash']) })
    const decision = await handlers.preToolUseHook({
      hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' },
      permission_mode: 'bypassPermissions', cwd: '/tmp/wechatclaw', session_id: 'wechat-session'
    } as any, 'bash-1', { signal: signal() } as any)
    expect(decision).toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } })
    expect(approval).toHaveBeenCalledWith('Bash', { command: 'ls' }, expect.objectContaining({ autoApprove: true }))
  })

  it('still prompts for AskUserQuestion in sessions without the WeChat marker', async () => {
    const result = await createHandlers().canUseTool(
      'AskUserQuestion', questionInput, { signal: signal(), toolUseID: 'q-4' } as any
    )
    expect(result.behavior).toBe('allow')
    expect(approval).toHaveBeenCalledTimes(1)
  })
})