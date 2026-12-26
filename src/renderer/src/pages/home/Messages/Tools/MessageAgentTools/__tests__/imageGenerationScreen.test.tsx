import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import type { NormalToolResponse } from '@renderer/types'
import { MessageBlockType, type ToolMessageBlock } from '@renderer/types/newMessage'

vi.stubGlobal('React', React)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info() {}, warn() {} }) } }))
vi.mock('@renderer/store', () => ({ useAppSelector: () => undefined }))
vi.mock('@renderer/store/userQuestions', () => ({ selectPendingQuestion: () => undefined }))
vi.mock('@renderer/components/Icons', () => ({ LoadingIcon: () => null }))
vi.mock('@renderer/utils/file', () => ({ formatFileSize: () => '' }))
vi.mock('@renderer/components/CodeViewer', () => ({ default: () => null }))
vi.mock('@renderer/components/ImageViewer', () => ({ default: () => null }))
vi.mock('@renderer/utils/code-language', () => ({ getLanguageByFilePath: () => '' }))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('@renderer/utils/image', () => ({}))
vi.mock('../../AskUserQuestionCard', () => ({ AskUserQuestionCard: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import MessageTool from '../../MessageTool'

const toolName = 'mcp__vectcut__image__generate_or_edit_image'
const callId = 'codemode-call/1'
const policyMessage = '图片生成未通过内容审核，请调整提示词或参考图片后重试'
const errorResult = { isError: true, content: [{ type: 'text', text: `Error: Image generation task failed: ${policyMessage}` }] }

const block = (status: NormalToolResponse['status'], overrides: Partial<NormalToolResponse> = {}) => ({
  id: callId, messageId: 'message', type: MessageBlockType.TOOL, toolName,
  metadata: { rawMcpToolResponse: {
    id: callId, toolCallId: callId, status, tool: { type: 'mcp', name: toolName, serverName: 'image' },
    arguments: { prompt: '分镜图' }, ...overrides
  } }
}) as ToolMessageBlock

async function withCard(run: (host: HTMLDivElement, render: (value: ToolMessageBlock) => Promise<void>, updateProgress: () => Promise<void>) => Promise<void>) {
  let onProgress: ((_event: unknown, data: { callId: string; progress: number; message: string }) => void) | undefined
  vi.stubGlobal('electron', { ipcRenderer: { on: (_channel: string, listener: typeof onProgress) => {
    onProgress = listener
    return () => { onProgress = undefined }
  } } })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await run(host, async value => { await act(async () => { root.render(<MessageTool block={value} />) }) }, async () => {
      await act(async () => { onProgress?.(undefined, { callId, progress: 0.3, message: '开始生成图片' }) })
    })
  } finally {
    await act(async () => { root.unmount() })
    host.remove()
  }
}

const expand = async (host: HTMLDivElement) => {
  await act(async () => { (host.querySelector('.ant-collapse-header') as HTMLElement).click() })
}

describe('image generation tool cards', () => {
  it('replaces progress and the loading preview with the terminal failure reason', async () => {
    await withCard(async (host, render, updateProgress) => {
      await render(block('invoking'))
      await expand(host)
      await updateProgress()
      expect(host.textContent).toContain('30%')
      expect(host.querySelector('.image-generation-tool-loading-video')).not.toBeNull()

      await render(block('error', { response: errorResult }))
      expect(host.querySelector('.ant-collapse-header')?.textContent).toContain('message.tools.status.failed')
      expect(host.textContent).not.toContain('30%')
      expect(host.textContent).not.toContain('开始生成图片')
      expect(host.querySelector('.image-generation-tool-preview-card')).toBeNull()
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(policyMessage)
    })
  })

  it('shows a structured failure even when the status lookup itself succeeded', async () => {
    await withCard(async (host, render) => {
      await render(block('done', { response: { success: true, status: 'failed', error: policyMessage } }))
      expect(host.querySelector('.ant-collapse-header')?.textContent).toContain('message.tools.status.failed')
      await expand(host)
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(policyMessage)
    })
  })

  it('prefers the full error over the clipped preview of a stored invocation', async () => {
    await withCard(async (host, render) => {
      await render(block('error', { response: 'Clipped preview', responseRaw: errorResult }))
      await expand(host)
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(policyMessage)
    })
  })

  it('does not turn a cancelled invocation into an error', async () => {
    await withCard(async (host, render) => {
      await render(block('cancelled', { response: 'Cancelled' }))
      await expand(host)
      expect(host.querySelector('[role="alert"]')).toBeNull()
      expect(host.querySelector('.image-generation-tool-loading-video')).toBeNull()
    })
  })

  it('continues to display successful image previews', async () => {
    await withCard(async (host, render) => {
      await render(block('done', { response: { status: 'success', image_url: 'https://example.com/result.png' } }))
      await expand(host)
      expect(host.querySelector('.image-generation-tool-preview-image')?.getAttribute('src')).toBe('https://example.com/result.png')
      expect(host.querySelector('[role="alert"]')).toBeNull()
    })
  })
})
