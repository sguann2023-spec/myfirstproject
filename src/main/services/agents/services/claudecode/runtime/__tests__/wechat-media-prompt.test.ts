import { describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {}, error() {}, debug() {} }) } }))
vi.mock('@main/utils', () => ({ getDataPath: () => '/tmp/mock-data' }))
vi.mock('../../../ChannelService', () => ({ channelService: { findBySessionId: async () => ({ id: 'ch-1', type: 'wechat' }) } }))
vi.mock('../../../cherryclaw/prompt', () => ({
  PromptBuilder: class { async buildSystemPrompt() { return '# Rules\n- Register deliverables via artifact_server.add_artifact before replying.' } }
}))
vi.mock('../assistant-context', () => ({ buildAssistantContext: async () => '' }))
vi.mock('../../../../database/repositories/piSessionStorage', () => ({ SqlitePiSessionStorage: { hasDurableConversation: async () => true } }))
vi.mock('../../../../database/repositories/agentTurnRepository', () => ({ agentTurnRepository: { listBySegmentId: async () => [], save: async () => null } }))
vi.mock('../../../../database/repositories/agentArtifactRepository', () => ({ agentArtifactRepository: { listByTurnId: async () => [] } }))
vi.mock('../../session-architecture/ConversationSegmentService', () => ({
  conversationSegmentService: {
    getActiveSegment: async () => ({ id: 'seg-1', topicId: 'session', continuationSummary: undefined }),
    createRootSegment: async () => ({ id: 'seg-1', topicId: 'session' })
  }
}))

import { CHANNEL_SECURITY_PROMPT, WECHAT_MEDIA_PROMPT } from '@shared/agents/claudecode/constants'
import { WECHAT_INTERACTION_GUIDANCE } from '@shared/userInteraction'
import { buildInvocationPromptState } from '../build-invocation-prompt'

function build(configuration: Record<string, unknown>) {
  return buildInvocationPromptState({
    session: {
      id: 'session', agent_id: 'agent', configuration,
      accessible_paths: ['/tmp/mock-workspace'], instructions: 'You are a helpful assistant.'
    } as any,
    cwd: '/tmp/mock-workspace',
    sdkPrompt: '把artifact文件夹里的图片发给我',
    requestPrompt: '把artifact文件夹里的图片发给我',
    modelId: 'deepseek-v4.1-flash',
    toolSurface: { builtinTools: ['Bash'], autoAllowedTools: new Set(), toolsOption: ['Bash'], layer: 'codemode' } as any,
    toolGuidanceOptions: {} as any,
    isAssistant: false,
    agentConfig: {} as any,
    invocationIds: {
      traceId: 'trace-1', turnId: 'turn-1', userMessageId: 'msg-u', assistantMessageId: 'msg-a'
    } as any
  })
}

const wechatConfiguration = { wechat_channel: { channelId: 'ch-1', chatId: 'user@im.wechat' } }

describe('WeChat media delivery guidance in the invocation prompt', () => {
  it('places the delivery instruction after the channel security policy', async () => {
    const state = await build(wechatConfiguration)
    const prompt = state.promptEnvelope.systemPrompt
    expect(prompt).toContain(WECHAT_INTERACTION_GUIDANCE)
    expect(prompt).toContain(WECHAT_MEDIA_PROMPT)
    expect(prompt).toContain('mcp__vectcut__channel-media__send_media')
    // The security policy forbids exfiltration; the sanctioning delivery block must be read last.
    expect(prompt.indexOf(WECHAT_MEDIA_PROMPT)).toBeGreaterThan(prompt.indexOf(CHANNEL_SECURITY_PROMPT))
    expect(prompt.trimEnd().endsWith(WECHAT_MEDIA_PROMPT.trimEnd())).toBe(true)
  })

  it('keeps the delivery instruction out of sessions without a WeChat binding', async () => {
    const state = await build({})
    expect(state.promptEnvelope.systemPrompt).not.toContain(WECHAT_MEDIA_PROMPT)
    expect(state.promptEnvelope.systemPrompt).toContain(CHANNEL_SECURITY_PROMPT)
  })
})