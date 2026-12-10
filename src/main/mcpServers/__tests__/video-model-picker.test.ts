const { mockNetFetch, mockStoreGet, mockStoreSet } = vi.hoisted(() => ({
  mockNetFetch: vi.fn(),
  mockStoreGet: vi.fn(),
  mockStoreSet: vi.fn()
}))

vi.mock('electron', () => ({ net: { fetch: mockNetFetch } }))
vi.mock('electron-store', () => ({
  default: class MockStore {
    get(key: string) {
      return mockStoreGet(key)
    }
    set(key: string, value: unknown) {
      return mockStoreSet(key, value)
    }
  }
}))
vi.mock('@main/utils', () => ({ getDataPath: vi.fn(() => '/tmp/data') }))
vi.mock('@main/services/OssUploadService', () => ({ ossUploadService: { uploadLocalFile: vi.fn() } }))
vi.mock('@main/services/WindowService', () => ({
  windowService: { getMainWindow: vi.fn(() => ({ isDestroyed: () => false, webContents: { send: vi.fn() } })) }
}))
vi.mock('@logger', () => ({
  loggerService: {
    withContext: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
  }
}))

import { describe, expect, it, vi } from 'vitest'
import { buildVideoModelPickerQuestions } from '../video-generate'

const models = [
  {
    model: 'happywan',
    display_name: 'HappyWan',
    description: '45秒长视频生成',
    real_person_reference: true,
    sample_video: '/samples/happywan.mp4',
    gen_durations: [5, 10, 45],
    generation_modes: [{ value: 'text_to_video', price_group: 'standard' }],
    resolutions: { '1080P': [{ ratio: '16:9' }], '720P': [{ ratio: '16:9' }], '480P': [{ ratio: '16:9' }] },
    price: {
      standard: {
        '1080P': { resource_points_per_unit: 120 },
        '720P': { resource_points_per_unit: 60 },
        '480P': { resource_points_per_unit: 30 }
      }
    }
  },
  {
    model: 'seedance-2.5',
    display_name: 'Seedance 2.5',
    real_person_reference: false,
    gen_durations: [5, 10],
    generation_modes: [
      { value: 'text_to_video', price_group: 'standard' },
      { value: 'reference', price_group: 'reference' }
    ],
    resolutions: { '1080p': [{ ratio: '16:9' }], '720p': [{ ratio: '16:9' }] },
    price: {
      standard: { '1080p': { resource_points_per_unit: 100 }, '720p': { resource_points_per_unit: 50 } },
      reference: { '1080p': { resource_points_per_unit: 140 }, '720p': { resource_points_per_unit: 70 } }
    }
  },
  {
    model: 'minimax-h3-max',
    display_name: 'MiniMax H3 Max',
    real_person_reference: true,
    gen_durations: [5, 15],
    generation_modes: [{ value: 'reference', price_group: 'reference' }],
    resolutions: { '1080P': [{ ratio: '16:9' }] },
    price: { reference: { '1080P': { resource_points_per_unit: 90 } } }
  }
]

describe('buildVideoModelPickerQuestions', () => {
  it('lists every eligible model with per-tier prices, resolutions, real-person flag and sample preview', () => {
    const questions = buildVideoModelPickerQuestions(models)
    expect(questions).toHaveLength(1)
    const question = questions[0]
    expect(question.type).toBe('single_select')
    expect(question.question).toBe('视频用哪个模型生成？（价格为每秒生成视频消耗的积分）')
    expect(question.header).toBe('视频模型')
    expect(question.options?.map((o) => o.label)).toEqual(['HappyWan', 'Seedance 2.5', 'MiniMax H3 Max'])
    const happywan = question.options?.[0]
    expect(happywan?.id).toBe('happywan')
    expect(happywan?.video).toBe('/samples/happywan.mp4')
    expect(happywan?.description).toBe('45秒长视频生成 | 1080P ~120 pts/s; 720P ~60 pts/s; 480P ~30 pts/s | 分辨率：1080P/720P/480P | 真人参考：支持')
    expect(question.options?.[1]?.description).toContain('真人参考：不支持')
    expect(question.options?.[1]?.description).toContain('1080P ~100 pts/s')
    expect(question.options?.[1]?.description).toContain('分辨率：1080P/720P')
    expect(question.options?.[1]?.video).toBeUndefined()
  })

  it('matches resolution tiers case-insensitively so lowercase-tier models are not dropped', () => {
    const questions = buildVideoModelPickerQuestions(models, { mode: 'text_to_video', duration: 5, resolution: '1080P' })
    expect(questions[0].options?.map((o) => o.id)).toEqual(['happywan', 'seedance-2.5'])
    expect(questions[0].options?.[1]?.description).toContain('1080P ~100 pts/s')
  })

  it('filters by generation mode and uses that mode price group', () => {
    const questions = buildVideoModelPickerQuestions(models, { mode: 'reference' })
    expect(questions[0].options?.map((o) => o.id)).toEqual(['seedance-2.5', 'minimax-h3-max'])
    expect(questions[0].options?.[0]?.description).toContain('1080P ~140 pts/s')
  })

  it('filters by duration, resolution tier and real-person requirement', () => {
    expect(buildVideoModelPickerQuestions(models, { duration: 45 })[0].options?.map((o) => o.id)).toEqual(['happywan'])
    expect(buildVideoModelPickerQuestions(models, { realPersonReference: true })[0].options?.map((o) => o.id)).toEqual([
      'happywan',
      'minimax-h3-max'
    ])
    const tiered = buildVideoModelPickerQuestions(models, { resolution: '720P' })[0]
    expect(tiered.options?.map((o) => o.id)).toEqual(['happywan', 'seedance-2.5'])
    expect(tiered.options?.[0]?.description).toContain('分辨率：720P')
    expect(tiered.options?.[0]?.description).not.toContain('1080P')
  })

  it('filters by aspect ratio within tiers', () => {
    const withRatio = [
      { ...models[0], resolutions: { '1080P': [{ ratio: '16:9' }, { ratio: '9:16' }], '720P': [{ ratio: '16:9' }] } }
    ]
    const questions = buildVideoModelPickerQuestions(withRatio, { ratio: '9:16' })
    expect(questions[0].options?.[0]?.description).toContain('分辨率：1080P')
  })

  it('accepts a custom question title and throws when no model is eligible', () => {
    expect(buildVideoModelPickerQuestions(models, { question: ' 老鹰飞翔视频用哪个模型生成？ ' })[0].question).toBe(
      '老鹰飞翔视频用哪个模型生成？'
    )
    expect(() => buildVideoModelPickerQuestions(models, { mode: 'first_last_frame' })).toThrow(/no eligible video model/)
    expect(() => buildVideoModelPickerQuestions([])).toThrow(/no eligible video model/)
  })
})