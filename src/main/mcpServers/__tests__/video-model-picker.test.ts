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
    resolutions: {
      '1080P': [{ ratio: '16:9', size: '1920x1080' }],
      '720P': [{ ratio: '16:9', size: '1280x720' }],
      '480P': [{ ratio: '16:9', size: '854x480' }]
    },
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
    resolutions: {
      '1080p': [{ ratio: '16:9', size: '1920x1080' }],
      '720p': [{ ratio: '16:9', size: '1280x720' }]
    },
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
    resolutions: { '1080P': [{ ratio: '16:9', size: '1920x1080' }] },
    price: { reference: { '1080P': { resource_points_per_unit: 90 } } }
  }
]

describe('buildVideoModelPickerQuestions', () => {
  it('lists every eligible model with per-tier prices, resolutions, real-person flag and sample preview', () => {
    const questions = buildVideoModelPickerQuestions(models)
    expect(questions).toHaveLength(2)
    const question = questions[0]
    expect(question.type).toBe('single_select')
    expect(question.question).toBe(
      '视频用哪个模型生成？（价格为每秒生成视频消耗的积分；带参考视频时，参考视频时长也按单价计费，单价可能不同）'
    )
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

  it('narrows the resolution question to the picked model, highest tier first', () => {
    const resolution = buildVideoModelPickerQuestions(models)[1]
    expect(resolution.type).toBe('single_select')
    expect(resolution.header).toBe('分辨率')
    expect(resolution.optionsBy?.questionId).toBe('video-model')
    expect(resolution.optionsBy?.options.happywan.map((o) => o.id)).toEqual(['1080P', '720P', '480P'])
    expect(resolution.optionsBy?.options['seedance-2.5'].map((o) => o.id)).toEqual(['1080P', '720P'])
    expect(resolution.optionsBy?.options['minimax-h3-max'].map((o) => o.id)).toEqual(['1080P'])
    expect(resolution.optionsBy?.options.happywan[0]).toEqual({
      id: '1080P',
      label: '1080P',
      description: '~120 pts/s'
    })
    expect(resolution.optionsBy?.options['seedance-2.5'][0].description).toBe('~100 pts/s')
  })

  it('keeps every tier as a fallback when the model answer is free text', () => {
    const resolution = buildVideoModelPickerQuestions(models)[1]
    expect(resolution.options?.map((o) => o.id)).toEqual(['1080P', '720P', '480P'])
    expect(resolution.options?.[0].description).toBe(
      '支持模型：HappyWan ~120 pts/s、Seedance 2.5 ~100 pts/s、MiniMax H3 Max ~90 pts/s'
    )
    expect(resolution.options?.[2].description).toBe('支持模型：HappyWan ~30 pts/s')
  })

  it('prices the resolution tiers with the requested mode price group', () => {
    const resolution = buildVideoModelPickerQuestions(models, { mode: 'reference' })[1]
    expect(resolution.optionsBy?.options['seedance-2.5'].map((o) => o.id)).toEqual(['1080P', '720P'])
    expect(resolution.optionsBy?.options['seedance-2.5'][0].description).toContain('~140 pts/s')
    expect(resolution.optionsBy?.options['seedance-2.5'][1].description).toContain('~70 pts/s')
    expect(resolution.optionsBy?.options['minimax-h3-max'].map((o) => o.id)).toEqual(['1080P'])
  })

  it('states the billing rule that matches the requested mode on both pages', () => {
    const reference = buildVideoModelPickerQuestions(models, { mode: 'reference' })
    expect(reference[0].question).toBe(
      '视频用哪个模型生成？（总消耗 =（参考视频时长 + 生成视频时长）× 每秒单价）'
    )
    expect(reference[1].question).toBe('视频用哪个分辨率生成？（总消耗 =（参考视频时长 + 生成视频时长）× 每秒单价）')
    const plain = buildVideoModelPickerQuestions(models, { mode: 'text_to_video' })
    expect(plain[0].question).toBe('视频用哪个模型生成？（价格为每秒生成视频消耗的积分）')
    expect(plain[1].question).toBe('视频用哪个分辨率生成？（价格为每秒生成视频消耗的积分）')
  })

  it('skips the resolution question when the caller already pinned a tier', () => {
    const questions = buildVideoModelPickerQuestions(models, { mode: 'text_to_video', duration: 5, resolution: '1080P' })
    expect(questions).toHaveLength(1)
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
      {
        ...models[0],
        resolutions: {
          '1080P': [
            { ratio: '16:9', size: '1920x1080' },
            { ratio: '9:16', size: '1080x1920' }
          ],
          '720P': [{ ratio: '16:9', size: '1280x720' }]
        }
      }
    ]
    const questions = buildVideoModelPickerQuestions(withRatio, { ratio: '9:16' })
    expect(questions[0].options?.[0]?.description).toContain('分辨率：1080P')
    expect(questions[1].optionsBy?.options.happywan.map((o) => o.id)).toEqual(['1080P'])
    expect(questions[1].optionsBy?.options.happywan[0].description).toBe('~120 pts/s')
  })

  it('prefers a dedicated reference price group over a reference mode mapped to standard', () => {
    const prime = [
      {
        model: 'happywan-prime',
        display_name: 'HappyWan Prime',
        gen_durations: [5],
        generation_modes: [
          { value: 'text_to_video', price_group: 'standard' },
          { value: 'reference', price_group: 'standard' }
        ],
        resolutions: {
          '1080P': [{ ratio: '16:9', size: '1920x1080' }],
          '720P': [{ ratio: '16:9', size: '1280x720' }]
        },
        price: {
          standard: { '1080P': { resource_points_per_unit: 180 }, '720P': { resource_points_per_unit: 90 } },
          reference_video_input: { '1080P': { resource_points_per_unit: 108 }, '720P': { resource_points_per_unit: 54 } }
        }
      }
    ]
    const reference = buildVideoModelPickerQuestions(prime, { mode: 'reference' })
    expect(reference[0].options?.[0].description).toContain('1080P ~108 pts/s; 720P ~54 pts/s')
    expect(reference[1].optionsBy?.options['happywan-prime'].map((o) => o.description)).toEqual([
      '~108 pts/s',
      '~54 pts/s'
    ])
    const plain = buildVideoModelPickerQuestions(prime, { mode: 'text_to_video' })
    expect(plain[0].options?.[0].description).toContain('1080P ~180 pts/s; 720P ~90 pts/s')
  })

  it('accepts a custom question title and throws when no model is eligible', () => {
    expect(buildVideoModelPickerQuestions(models, { question: ' 老鹰飞翔视频用哪个模型生成？ ' })[0].question).toBe(
      '老鹰飞翔视频用哪个模型生成？（价格为每秒生成视频消耗的积分；带参考视频时，参考视频时长也按单价计费，单价可能不同）'
    )
    expect(() => buildVideoModelPickerQuestions(models, { mode: 'first_last_frame' })).toThrow(/no eligible video model/)
    expect(() => buildVideoModelPickerQuestions([])).toThrow(/no eligible video model/)
  })
})