import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { getTextAnimation, resolveSelection, TEXT_ANIMATIONS } from '../text-animations/catalog'
import { defaultSelection, previewSchema } from '../text-animations/model'
import { cueFrames, phaseAt, previewFrames } from '../text-animations/timing'
import { splitGlyphs } from '../text-animations/units'
import { TEXT_ANIMATION_OPTIONS } from '../../../shared/textAnimations.js'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
import TextAnimationServer from '../text-animation'

const previewsDirectory = path.join(process.cwd(), 'resources/text-animation/previews')

describe('text animation catalog', () => {
  it('maps every available effect to the correct native phase and effect ID', () => {
    const phases = { in: 'intro', out: 'outro', loop: 'loop' } as const
    expect(TEXT_ANIMATIONS).toHaveLength(333)
    expect(new Set(TEXT_ANIMATIONS.map(preset => preset.id)).size).toBe(TEXT_ANIMATIONS.length)
    expect(new Set(TEXT_ANIMATIONS.map(preset => preset.effect_id)).size).toBe(TEXT_ANIMATIONS.length)
    for (const preset of TEXT_ANIMATIONS) {
      expect(TEXT_ANIMATION_OPTIONS[phases[preset.category]].some(ref =>
        ref.effectId === preset.effect_id && ref.label === preset.name_zh)).toBe(true)
    }
    expect(() => getTextAnimation('in-char-rise')).toThrow(/逐字上升.*尚未实现/)
    expect(() => getTextAnimation('invented')).toThrow(/Unknown text animation/)
  })

  it('preserves single-ID calls, resolves cue overrides and checks slot categories', () => {
    expect(defaultSelection(previewSchema.parse({ animation_id: 'decor-heartbeat-moment' }))).toEqual({ in: 'decor-heartbeat-moment' })
    const defaults = defaultSelection({ animations: { in: 'in-ref3', out: 'out-ref122' } })
    expect(resolveSelection(defaults, { in: 'in-ref14', out: null })).toEqual({ in: 'in-ref14' })
    expect(defaults.out).toBe('out-ref122')
    expect(() => resolveSelection({}, { loop: 'in-ref3' })).toThrow(/loop/)
    expect(() => defaultSelection({ animation_id: 'in-ref3', animations: {} })).toThrow()
  })
})

describe('prebuilt contact sheets', () => {
  it('ships a 3×3 sheet for every animation', () => {
    const missing = TEXT_ANIMATIONS.filter((preset) => !fs.existsSync(path.join(previewsDirectory, `${preset.id}.jpg`)))
    expect(missing.map((preset) => preset.id)).toEqual([])
  })

  it('answers list and preview from the committed sheets without rendering', async () => {
    const server = new TextAnimationServer(process.cwd())
    const client = new Client({ name: 'text-animation-test', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
    try {
      const listed = await client.callTool({ name: 'list_text_animations', arguments: {} })
      expect(listed.isError).not.toBe(true)
      expect(listed.structuredContent!.animation_count).toBe(TEXT_ANIMATIONS.length)
      expect((listed.structuredContent!.inline_preview_ids as string[]).length).toBe(10)
      expect(listed.content!.filter((item: any) => item.type === 'image')).toHaveLength(10)

      const previewed = await client.callTool({ name: 'preview_text_animation', arguments: { animation_ids: ['in-ref14', 'loop-wave'] } })
      expect(previewed.isError).not.toBe(true)
      expect((previewed.structuredContent!.previews as unknown[]).length).toBe(2)
      expect(previewed.content!.filter((item: any) => item.type === 'image')).toHaveLength(2)

      // 组合相位没有预置图，必须显式要求现场渲染。
      const combined = await client.callTool({ name: 'preview_text_animation', arguments: { animations: { in: 'in-ref14', loop: 'loop-wave' } } })
      expect(combined.isError).toBe(true)
    } finally {
      await client.close()
      await server.mcpServer.close()
    }
  })
})

describe('subtitle timing', () => {
  const cue = { text: '字👩‍💻é', start_ms: 104, end_ms: 360, animations: { in: 'in-ref14', out: 'out-ref177', loop: 'loop-wave' } } as const
  it('keeps grapheme clusters intact and leaves a full-text frame in short cues', () => {
    expect(splitGlyphs(cue.text)).toEqual(['字', '👩‍💻', 'é'])
    const { first, frames, inFrames, outFrames } = cueFrames(cue, 30)
    expect(first).toBe(4)
    expect(inFrames + outFrames).toBeLessThan(frames)
    expect(phaseAt(cue, 30, first + inFrames).id).toBe('loop-wave')
    expect(phaseAt(cue, 30, first + frames - 1)).toEqual({ id: 'out-ref177', progress: 1 })
    expect(cueFrames({ ...cue, end_ms: 145 }, 30)).toMatchObject({ frames: 1, inFrames: 0, outFrames: 0 })
  })
  it('repeats a wave exactly one cycle later and samples early/late phases', () => {
    const loop = { ...cue, start_ms: 0, end_ms: 4000, animations: { loop: 'loop-wave' as const } }
    expect(phaseAt(loop, 30, 2)).toEqual(phaseAt(loop, 30, 20))
    const sheet = previewFrames({ ...cue, start_ms: 0, end_ms: 2000 }, 30)
    expect(sheet[0]).toBe(0)
    expect(sheet.at(-1)).toBe(59)
    expect(sheet.filter(n => n < 15).length).toBeGreaterThan(3)
  })
})
