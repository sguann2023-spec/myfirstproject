import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import MessageTokens from '../MessageTokens'

const mockState = {
  messages: {
    entities: {}
  },
  messageBlocks: {
    entities: {}
  }
}

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      info: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    })
  }
}))

vi.mock('@renderer/store', () => ({
  useAppSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState)
}))

vi.mock('@renderer/services/EventService', () => ({
  EVENT_NAMES: {
    LOCATE_MESSAGE: 'LOCATE_MESSAGE'
  },
  EventEmitter: {
    emit: vi.fn()
  }
}))

vi.mock('i18next', () => ({
  t: (key: string) => {
    if (key === 'message.accounting.unavailable') return '未返回'
    if (key === 'settings.messages.estimated_price') {
      return '预估花费'
    }
    return key
  }
}))

const popover = vi.hoisted(() => ({ content: null as React.ReactNode }))

vi.mock('antd', () => ({
  Popover: ({ children, content }: { children: React.ReactNode; content: React.ReactNode }) => {
    popover.content = content
    return children
  }
}))

describe('MessageTokens', () => {
  const pollutedPricing = {
    precise_uncached_input_resource_points_per_unit: 1000000,
    precise_cache_read_resource_points_per_unit: 100000,
    precise_output_resource_points_per_unit: 1000000
  }

  it.each([
    { provider: 'custom-example', id: 'official-model' },
    { provider: 'custom-example', id: 'custom-example:official-model' },
    { provider: 'openai', id: 'custom-example:official-model' },
    { id: 'custom-example:official-model' }
  ])('第三方模型忽略历史平台 pricing，保留 token 和缓存：%j', (model) => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'custom-model', role: 'assistant', status: 'success', blocks: [],
      model: { ...model, pricing: pollutedPricing },
      usageSteps: [
        { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cache_read_input_tokens: 500 },
        { prompt_tokens: 1000, completion_tokens: 300, total_tokens: 1300, cache_read_input_tokens: 250 }
      ]
    } as any} />)
    expect(html).toContain('2.50K')
    expect(html).toContain('↑2.00K')
    expect(html).toContain('↓500')
    expect(html).toContain('缓存命中 750')
    expect(html).not.toContain('第三方 API 结算')
    expect(html).toContain('预估消耗')
    expect(html).not.toContain('节省')
    expect(html).toContain('>0.00</span>')
    const tooltip = renderToStaticMarkup(<>{popover.content}</>)
    expect(tooltip).not.toContain('第三方 API 结算')
    expect(tooltip).toContain('对话模型')
    expect(tooltip).toContain('>0.00</span>')
    expect(tooltip).toContain('<img')
  })

  it.each([true, false])('第三方对话零平台积分与真实工具费用统一合计（有 usage：%s）', (hasUsage) => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'custom-tool', role: 'assistant', status: 'success',
      model: { provider: 'custom-example', id: 'official-model', pricing: pollutedPricing },
      usage: hasUsage ? { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 } : undefined,
      blocks: [{ id: 'tool', type: 'tool', toolName: 'read', metadata: {
        rawMcpToolResponse: { responseRaw: { billing: { consume: 2.75 } } }
      } }]
    } as any} />)
    expect(html).not.toContain('第三方 API 结算')
    expect(html).not.toContain('工具消耗:')
    expect(html).toContain('>2.75</span>')
    expect(html).toContain('预估消耗')
    expect(html).not.toContain('≥2.75')
    const tooltip = renderToStaticMarkup(<>{popover.content}</>)
    expect(tooltip).not.toContain('第三方 API 结算')
    expect(tooltip).toContain('对话模型')
    expect(tooltip).toContain('>2.75</span>')
    expect(tooltip).toContain('>0.00</span>')
  })

  it('第三方模型无 pricing 或只有 metrics 时显示零平台积分', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'custom-metrics', role: 'assistant', status: 'error', blocks: [],
      model: { provider: 'custom-example', id: 'official-model' },
      metrics: { completion_tokens: 704 }
    } as any} />)
    expect(html).toContain('↓704')
    expect(html).not.toContain('第三方 API 结算')
    expect(html).toContain('>0.00</span>')
    expect(html).toContain('预估消耗')
  })

  it('优先按 store 最新第三方身份屏蔽旧 props 的平台计费', () => {
    mockState.messages.entities = {
      'custom-live': {
        id: 'custom-live', role: 'assistant',
        model: { provider: 'custom-live', id: 'official-model', pricing: pollutedPricing }
      }
    }
    mockState.messageBlocks.entities = {}
    try {
      const html = renderToStaticMarkup(<MessageTokens message={{
        id: 'custom-live', role: 'assistant', status: 'success', blocks: [],
        model: { provider: 'openai', id: 'official-model', pricing: pollutedPricing },
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
      } as any} />)
      expect(html).toContain('↑0')
      expect(html).toContain('↓0')
      expect(html).not.toContain('第三方 API 结算')
      expect(html).toContain('>0.00</span>')
      expect(html).toContain('预估消耗')
    } finally {
      mockState.messages.entities = {}
    }
  })

  it('官方模型仍按平台 pricing 展示积分和缓存节省', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'official-cache', role: 'assistant', status: 'success', blocks: [],
      model: { provider: 'openai', id: 'official-model', pricing: pollutedPricing },
      usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cache_read_input_tokens: 500 }
    } as any} />)
    expect(html).toContain('预估消耗')
    expect(html).toContain('>750.00</span>')
    expect(html).toContain('缓存命中 500')
    expect(html).toContain('节省 90%')
    expect(html).not.toContain('第三方 API 结算')
    const tooltip = renderToStaticMarkup(<>{popover.content}</>)
    expect(tooltip).toContain('对话模型')
    expect(tooltip).toContain('750.00')
  })

  it('keeps completed step tokens and tool charges visible after a later request fails', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'failed-turn', role: 'assistant', status: 'error',
      blocks: [{ id: 'read', type: 'tool', toolName: 'read', metadata: {
        rawMcpToolResponse: { responseRaw: { billing: { consume: 20 } } }
      } }],
      model: { pricing: {
        precise_uncached_input_resource_points_per_unit: 1000,
        precise_output_resource_points_per_unit: 2000
      } },
      usageSteps: [
        { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
        { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 }
      ]
    } as any} />)
    expect(html).toContain('3.00K')
    expect(html).toContain('↑2.00K')
    expect(html).toContain('↓1.00K')
    expect(html).toContain('24.00')
    expect(html).not.toContain('用量可能不完整')
  })

  it('does not equate missing model usage with zero consumption when a tool charged 20 points', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'missing-usage', role: 'assistant', status: 'error',
      blocks: [{ id: 'read', type: 'tool', toolName: 'read', metadata: {
        rawMcpToolResponse: { responseRaw: { billing: { consume: 20 } } }
      } }]
    } as any} />)
    expect(html).toContain('未返回')
    expect(html).toContain('>20.00</span>')
    expect(html).not.toContain('≥')
    expect(html).not.toContain('↑0')
    expect(html).not.toContain('↓0')
  })

  it('counts the client-side list-price quote when the backend has not settled yet', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'video-estimated-billing', role: 'assistant', status: 'success',
      blocks: [{ id: 'video', type: 'tool', toolName: 'generate_video', metadata: {
        rawMcpToolResponse: { responseRaw: { billing: { status: 'pending', estimated_points: 72, project_id: '339', resource_amount: 2, resource_points_per_unit: 36 } } }
      } }]
    } as any} />)
    expect(html).toContain('>72.00</span>')
    const tooltip = renderToStaticMarkup(<>{popover.content}</>)
    expect(tooltip).toContain('72.00')
  })

  it('preserves explicit zero usage and fallback steps when the live store has not received accounting', () => {
    mockState.messages.entities = { 'zero-usage': { id: 'zero-usage', role: 'assistant', blocks: [] } }
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'zero-usage', role: 'assistant', status: 'success', blocks: [],
      usageSteps: [{ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }]
    } as any} />)
    expect(html).toContain('↑0')
    expect(html).toContain('↓0')
    expect(html).toContain('0.00')
    expect(html).not.toContain('未返回')
    mockState.messages.entities = {}
  })

  it.each([
    { result_summary: { segment_count: 10 } },
    JSON.stringify({ result_summary: { segment_count: 10 } }),
    { content: [{ type: 'text', text: JSON.stringify({ success: true }) }] },
    { output: { result: { success: true } } },
    { content: [{ type: 'text', text: 'not JSON' }, { type: 'image', data: 'abc' }] }
  ])('无计费字段的工具结果正常结束解析：%j', (responseRaw) => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const parse = vi.spyOn(JSON, 'parse')
    try {
      const html = renderToStaticMarkup(<MessageTokens message={{
        id: 'unbilled-tool', role: 'assistant', status: 'success',
        blocks: [{
          id: 'unbilled', type: 'tool', toolName: 'bash',
          metadata: { rawMcpToolResponse: { responseRaw } }
        }],
        model: { pricing: {
          precise_uncached_input_resource_points_per_unit: 1000000,
          precise_output_resource_points_per_unit: 1000000
        } },
        usageSteps: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }]
      } as any} />)
      expect(html).toContain('3.00')
      expect(parse.mock.calls.length).toBeLessThanOrEqual(2)
    } finally {
      parse.mockRestore()
    }
  })

  it('循环引用和过深的工具结果不会阻塞后续扣费解析', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}
    const cyclic: Record<string, unknown> = {}
    cyclic.response = cyclic
    let deep: Record<string, unknown> = { success: true }
    for (let i = 0; i < 1000; i++) deep = { response: deep }

    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'guarded-billing', role: 'assistant', status: 'success',
      blocks: [{
        id: 'guarded', type: 'tool', toolName: 'mcp__subtitle-recognition__submit_subtitle_recognition_task',
        metadata: { rawMcpToolResponse: { responseRaw: {
          responseRaw: cyclic,
          response: deep,
          output: { success: true },
          content: [
            { type: 'text', text: JSON.stringify({ success: true }) },
            { type: 'text', text: JSON.stringify({ billing: { consume: 2.75 } }) }
          ]
        } } }
      }],
      model: { pricing: {
        precise_uncached_input_resource_points_per_unit: 1000000,
        precise_output_resource_points_per_unit: 1000000
      } },
      usageSteps: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }]
    } as any} />)
    expect(html).toContain('5.75')
  })

  it.each([
    'submit_video_portrait_matte_task'
  ])('将 %s 的扣费计入最终点数且只计算一次', (tool) => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      videoPortraitMatte: {
        id: 'videoPortraitMatte', type: 'tool', toolName: `mcp__vectcut__video-portrait-matte__${tool}`,
        metadata: {
          rawMcpToolResponse: {
            responseRaw: {
              content: [{ type: 'text', text: JSON.stringify({
                billing: { consume: 2.75 },
                result: { billing: { consume: 2.75 }, mask_url: 'https://example.com/mask.mp4' }
              }) }]
            }
          }
        }
      }
    }
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: `video-portrait-matte-${tool}`, role: 'assistant', blocks: ['videoPortraitMatte'], status: 'success',
      model: { pricing: {
        precise_uncached_input_resource_points_per_unit: 1000000,
        precise_output_resource_points_per_unit: 1000000
      } },
      usageSteps: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }]
    } as any} />)
    expect(html).toContain('5.75')
    expect(html).not.toContain('8.50')
  })

  it('将字幕摘要的实际扣费计入合计，不重复累计文件内的 billing', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      subtitle: {
        id: 'subtitle', type: 'tool',
        toolName: 'mcp__subtitle-recognition__submit_subtitle_recognition_task',
        metadata: {
          rawMcpToolResponse: {
            response: {
              content: [{ type: 'text', text: JSON.stringify({
                billing: { consume: 3 },
                artifact: { storage: 'workspace_file', file_path: '/workspace/task.json' },
                result_summary: { segment_count: 10 }
              }) }]
            }
          }
        }
      }
    }
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'subtitle-billing', role: 'assistant', blocks: ['subtitle'], status: 'success',
      model: { pricing: {
        precise_uncached_input_resource_points_per_unit: 1000000,
        precise_output_resource_points_per_unit: 1000000
      } },
      usageSteps: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }]
    } as any} />)
    expect(html).toContain('6.00')
  })

  it('不重复统计 Codemode 返回的嵌套工具扣费', () => {
    mockState.messages.entities = {}
    const billingResponse = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            billing: { consume: 3 },
            result_summary: { segment_count: 20 }
          })
        }
      ]
    }
    mockState.messageBlocks.entities = {
      codemode: {
        id: 'codemode',
        type: 'tool',
        toolName: 'codemode',
        metadata: {
          rawMcpToolResponse: {
            tool: { name: 'codemode' },
            responseRaw: billingResponse
          }
        }
      },
      subtitle: {
        id: 'subtitle',
        type: 'tool',
        toolName: 'mcp__vectcut__subtitle-recognition__submit_subtitle_recognition_task',
        metadata: {
          rawMcpToolResponse: {
            tool: { name: 'mcp__vectcut__subtitle-recognition__submit_subtitle_recognition_task' },
            responseRaw: billingResponse
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'codemode-nested-billing',
            role: 'assistant',
            blocks: ['codemode', 'subtitle'],
            status: 'success',
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [{ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }]
          } as any
        }
      />
    )

    expect(html).toContain('6.00')
    expect(html).not.toContain('9.00')
  })

  it('在存在 usageSteps 时优先按 step 聚合展示', () => {
    mockState.messageBlocks.entities = {}

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-1',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: [],
            usage: {
              prompt_tokens: 325,
              completion_tokens: 351,
              total_tokens: 39844
            },
            usageSteps: [
              {
                prompt_tokens: 1200,
                completion_tokens: 300,
                total_tokens: 1500,
                cache_read_input_tokens: 200
              },
              {
                prompt_tokens: 800,
                completion_tokens: 200,
                total_tokens: 1000,
                cache_read_input_tokens: 50
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('Tokens:')
    expect(html).toContain('2.50K')
    expect(html).toContain('2.00K')
    expect(html).toContain('500')
    expect(html).toContain('缓存命中 250')
  })

  it('在没有 usageSteps 时回退到最终 usage', () => {
    mockState.messageBlocks.entities = {}

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-2',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: [],
            usage: {
              prompt_tokens: 261780,
              completion_tokens: 2533,
              total_tokens: 264313
            }
          } as any
        }
      />
    )

    expect(html).toContain('Tokens:')
    expect(html).toContain('264.31K')
    expect(html).toContain('261.78K')
    expect(html).toContain('2.53K')
  })

  it('在中止场景只有 metrics 时也显示已生成 token', () => {
    mockState.messageBlocks.entities = {}

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-4',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'error',
            blocks: [],
            metrics: {
              completion_tokens: 704,
              time_completion_millsec: 1000
            }
          } as any
        }
      />
    )

    expect(html).toContain('Tokens:')
    expect(html).toContain('704')
  })

  it('预估花费按 usageSteps 逐步累加，而不是按聚合 token 重算', () => {
    mockState.messageBlocks.entities = {}

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-3',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: [],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 0,
                total_tokens: 1
              },
              {
                prompt_tokens: 0,
                completion_tokens: 2,
                total_tokens: 2
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('预估消耗')
    expect(html).toContain('3.00')
  })

  it('会把 MCP tool 返回的 billing 点数累计进预估消耗', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      'tool-block-1': {
        id: 'tool-block-1',
        type: 'tool',
        toolId: 'tool-1',
        metadata: {
          rawMcpToolResponse: {
            response: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    billing: {
                      total_consumed_points: 1.25
                    }
                  })
                }
              ]
            }
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-5',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: ['tool-block-1'],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('4.25')
  })

  it('会解析字符串化的 MCP tool response billing', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      'tool-block-1': {
        id: 'tool-block-1',
        type: 'tool',
        toolId: 'tool-1',
        metadata: {
          rawMcpToolResponse: {
            tool: {
              name: 'mcp__image-understand__inspect_image'
            },
            response: JSON.stringify({
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    billing: {
                      total_consumed_points: 2.14
                    }
                  })
                }
              ]
            })
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-6',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: ['tool-block-1'],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('5.14')
  })

  it('优先从 responseRaw 里解析 MCP tool billing', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      'tool-block-1': {
        id: 'tool-block-1',
        type: 'tool',
        toolId: 'tool-1',
        metadata: {
          rawMcpToolResponse: {
            tool: {
              name: 'mcp__image-understand__inspect_image'
            },
            response: {
              content: [
                {
                  type: 'text',
                  text: '{"note":"trimmed"}'
                }
              ]
            },
            responseRaw: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    billing: {
                      total_consumed_points: 1.46
                    }
                  })
                }
              ]
            }
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-7',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: ['tool-block-1'],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('4.46')
  })

  it('会优先使用 store 中最新 message 的 tool blocks', () => {
    mockState.messages.entities = {
      'assistant-8': {
        id: 'assistant-8',
        role: 'assistant',
        assistantId: 'agent-1',
        topicId: 'topic-1',
        createdAt: new Date().toISOString(),
        status: 'success',
        blocks: ['tool-block-2'],
        model: {
          pricing: {
            precise_uncached_input_resource_points_per_unit: 1000000,
            precise_output_resource_points_per_unit: 1000000
          }
        },
        usageSteps: [
          {
            prompt_tokens: 1,
            completion_tokens: 2,
            total_tokens: 3
          }
        ]
      }
    }
    mockState.messageBlocks.entities = {
      'tool-block-2': {
        id: 'tool-block-2',
        type: 'tool',
        toolId: 'tool-2',
        metadata: {
          rawMcpToolResponse: {
            tool: {
              name: 'mcp__image-understand__inspect_image'
            },
            responseRaw: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    billing: {
                      total_consumed_points: 1.5
                    }
                  })
                }
              ]
            }
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-8',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: [],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('4.50')
  })

  it('会解析 media generation 嵌套在 result.billing.consume 里的点数', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {
      'tool-block-3': {
        id: 'tool-block-3',
        type: 'tool',
        toolId: 'tool-3',
        metadata: {
          rawMcpToolResponse: {
            tool: {
              name: 'mcp__image__generate_image'
            },
            responseRaw: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    error: '',
                    progress: 100,
                    prompt: '一只猫咪在月光下奔跑',
                    result: {
                      billing: {
                        consume: 3.0
                      },
                      image: 'https://example.com/cat.jpg'
                    },
                    success: true
                  })
                }
              ]
            }
          }
        }
      }
    }

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-10',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: ['tool-block-3'],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('6.00')
  })

  it('会兼容 message.blocks 直接保存 block 对象的场景', () => {
    mockState.messages.entities = {}
    mockState.messageBlocks.entities = {}

    const html = renderToStaticMarkup(
      <MessageTokens
        message={
          {
            id: 'assistant-9',
            role: 'assistant',
            assistantId: 'agent-1',
            topicId: 'topic-1',
            createdAt: new Date().toISOString(),
            status: 'success',
            blocks: [
              {
                id: 'inline-tool-block',
                type: 'tool',
                toolName: 'mcp__image-understand__inspect_image',
                metadata: {
                  rawMcpToolResponse: {
                    responseRaw: {
                      content: [
                        {
                          type: 'text',
                          text: JSON.stringify({
                            billing: {
                              total_consumed_points: 1.5
                            }
                          })
                        }
                      ]
                    }
                  }
                }
              }
            ],
            model: {
              pricing: {
                precise_uncached_input_resource_points_per_unit: 1000000,
                precise_output_resource_points_per_unit: 1000000
              }
            },
            usageSteps: [
              {
                prompt_tokens: 1,
                completion_tokens: 2,
                total_tokens: 3
              }
            ]
          } as any
        }
      />
    )

    expect(html).toContain('4.50')
  })

  it('反推内部 token 展示但不按外层模型重新计费', () => {
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'reverse-prompt-accounting', role: 'assistant',
      model: { pricing: { precise_uncached_input_resource_points_per_unit: 1000000, precise_output_resource_points_per_unit: 1000000 } },
      blocks: [{
        id: 'reverse-tool', type: 'tool', toolName: 'mcp__vectcut__copylab__derive_copy_prompt',
        metadata: { rawMcpToolResponse: { response: {
          billing: { total_consumed_points: 1.8, complete: true },
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
        } } }
      }]
    } as any} />)
    expect(html).toContain('>150</span>')
    expect(html).toContain('>1.80</span>')
    expect(html).toContain('↑100')
    expect(html).toContain('↓50')
    expect(html).not.toContain('151.80')
  })

  it('反推未返回内部 token 时不显示为零消耗', () => {
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'reverse-prompt-missing-usage', role: 'assistant',
      blocks: [{
        id: 'reverse-tool', type: 'tool', toolName: 'mcp__vectcut__copylab__derive_copy_prompt',
        metadata: { rawMcpToolResponse: { response: { billing: { total_consumed_points: 1.8 } } } }
      }]
    } as any} />)
    expect(html).toContain('未返回')
    expect(html).toContain('1.80')
  })

  it('反推计费完全缺失时总消耗也不能显示为 0.00', () => {
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'reverse-prompt-missing-billing', role: 'assistant',
      blocks: [{
        id: 'reverse-tool', type: 'tool', toolName: 'mcp__vectcut__copylab__derive_copy_prompt',
        metadata: { rawMcpToolResponse: { response: { billing: { complete: false } } } }
      }]
    } as any} />)
    expect(html.match(/未返回/g)).toHaveLength(4)
    expect(html).not.toContain('>0.00</span>')
  })

  it('部分阶段未返回计费时显示已返回消耗的下界', () => {
    mockState.messageBlocks.entities = {}
    const html = renderToStaticMarkup(<MessageTokens message={{
      id: 'reverse-prompt-partial-billing', role: 'assistant',
      blocks: [{
        id: 'reverse-tool', type: 'tool', toolName: 'mcp__vectcut__copylab__derive_copy_prompt',
        metadata: { rawMcpToolResponse: { response: {
          billing: { total_consumed_points: 19.71, complete: false },
          usage: { prompt_tokens: 2460, completion_tokens: 2580, total_tokens: 5040 }
        } } }
      }]
    } as any} />)
    expect(html).toContain('>19.71</span>')
    expect(html).not.toContain('≥')
    expect(html).not.toContain('（已知）')
  })
})
