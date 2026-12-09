import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NormalToolResponse } from '@renderer/types'
import { MessageBlockType, type ToolMessageBlock } from '@renderer/types/newMessage'

vi.stubGlobal('React', React)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {} }) } }))
vi.mock('@renderer/store', () => ({ useAppSelector: () => undefined }))
vi.mock('@renderer/store/toolPermissions', () => ({ selectPendingPermission: () => undefined }))
vi.mock('@renderer/utils/mcp-tools', () => ({ isToolAutoApproved: () => false }))
vi.mock('@renderer/utils/userConfirmation', () => ({ isToolPending: () => false }))
vi.mock('../../hooks/useToolApproval', () => ({ useToolApproval: () => ({}) }))
vi.mock('../../hooks/useAgentToolApproval', () => ({ useAgentToolApproval: () => ({ isExecuting: false }) }))
vi.mock('@renderer/components/Icons', () => ({ LoadingIcon: () => null }))
vi.mock('@renderer/utils/file', () => ({ formatFileSize: () => '' }))
vi.mock('@renderer/components/CodeViewer', () => ({ default: () => null }))
vi.mock('@renderer/components/ImageViewer', () => ({ default: () => null }))
vi.mock('@renderer/utils/code-language', () => ({ getLanguageByFilePath: () => '' }))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('@renderer/utils/image', () => ({}))
vi.mock('../../AskUserQuestionCard', () => ({ AskUserQuestionCard: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key
}) }))

import MessageTool from '../../MessageTool'
import { isToolBlockRendered } from '../../../Blocks/toolGrouping'

const block = (status = 'done', overrides: Partial<NormalToolResponse> = {}): ToolMessageBlock => ({
  id: 'codemode-call', messageId: 'message', type: MessageBlockType.TOOL, toolName: 'codemode',
  metadata: { rawMcpToolResponse: {
    id: 'codemode-call', toolCallId: 'codemode-call', status,
    tool: { name: 'codemode' }, arguments: { code: "return await searchTools('video', 5);" },
    response: 'EXECUTION_RESULT', ...overrides
  } as NormalToolResponse }
} as ToolMessageBlock)

describe('codemode execution cards', () => {
  it.each(['streaming', 'invoking', 'done', 'error', 'cancelled'])('renders the native tool name for %s', status => {
    const value = block(status)
    expect(isToolBlockRendered(value)).toBe(true)
    const html = renderToStaticMarkup(<MessageTool block={value} />)
    expect(html).toContain('Code execution')
    expect(html.includes('tool-call-running')).toBe(status === 'streaming' || status === 'invoking')
  })

  it.each([
    ['done', {}, "return await searchTools('video', 5);", 'EXECUTION_RESULT'],
    ['error', { response: 'EXECUTION_ERROR' }, "return await searchTools('video', 5);", 'EXECUTION_ERROR'],
    ['done', { response: 'CLIPPED', responseRaw: { content: [{ type: 'text', text: 'RAW_RESULT' }] } }, "return await searchTools('video', 5);", 'RAW_RESULT'],
    ['streaming', { arguments: undefined, partialArguments: '{"code":"return 1;"' }, 'return 1;', ''],
    ['done', { arguments: undefined, response: undefined }, '', '']
  ])('expands %s code/results without hiding or crashing', async (status, overrides, code, output) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => { root.render(<MessageTool block={block(status as string, overrides as Partial<NormalToolResponse>)} />) })
      expect(host.querySelector('.ant-collapse-item-active')).toBeNull()
      await act(async () => { (host.querySelector('.ant-collapse-header') as HTMLElement).click() })
      expect(host.querySelector('.ant-collapse-item-active')).not.toBeNull()
      if (code) expect(host.textContent).toContain(code)
      if (output) expect(host.textContent).toContain(output)
      if (status === 'streaming') expect(host.textContent).not.toContain('EXECUTION_RESULT')
      expect(host.textContent).not.toContain('CLIPPED')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('continues hiding unknown native tools', () => {
    const value = block()
    value.metadata!.rawMcpToolResponse!.tool.name = 'UnknownNative'
    expect(isToolBlockRendered(value)).toBe(false)
    expect(renderToStaticMarkup(<MessageTool block={value} />)).toBe('')
  })
})
