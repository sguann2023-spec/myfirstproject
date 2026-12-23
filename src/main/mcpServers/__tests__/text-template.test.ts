import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {}, error() {}, info() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.resolve('resources'), toAsarUnpackedPath: (value: string) => value }))

import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'
import { published } from '../reviewed-presets'
import TextTemplateServer from '../text-template'
import { getTitleTemplatePreset, TITLE_TEMPLATE_PRESETS, TITLE_TEMPLATE_FONT_PATHS, titlePreviewFrames } from '../title-templates/model'
import { glyphPose, slotPose } from '../title-templates/animation'
import VectCutProjectServer from '../vectcut-project'
import { insertTitleTemplatePreset } from '../vectcut-project/mutations'
import { buildProps, captureProjectFrames, exportProjectVideo } from '../vectcut-project/render'
import { identityClip, ProjectStore, resolveTrack, us } from '../vectcut-project/store'

async function connect(server: TextTemplateServer['mcpServer']) {
  const client = new Client({ name: 'text-template-test', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  await server.connect(st)
  await client.connect(ct)
  return client
}
const inline = (res: Awaited<ReturnType<Client['callTool']>>) => (res.content as { type: string; data?: string }[]).filter(item => item.type === 'image').map(item => Buffer.from(item.data ?? '', 'base64'))

const selectable = TITLE_TEMPLATE_PRESETS.filter(p => published.title.has(p.id))
const live = process.env.TEXT_TEMPLATE_SMOKE === '1'

function multiSlotPreset() {
  const preset = selectable.find(p => p.id === 'title-v1-098') ?? selectable.find(p => p.slots.length === 3)
    ?? selectable.find(p => p.slots.length > 1)
  expect(preset, 'Text replacement needs a reviewed multi-slot template').toBeDefined()
  return preset!
}

describe('text-template MCP', () => {
  let root: string
  let client: Client
  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'title-template-test-'))
    client = await connect(new TextTemplateServer(root).mcpServer)
  })
  afterAll(async () => {
    await client?.close()
    if (root) await fs.rm(root, { recursive: true, force: true })
  })

  it('keeps the complete source numbering and black slot gap but only lists reviewed templates', async () => {
    const source = TITLE_TEMPLATE_PRESETS.filter(p => p.source === 'video')
    expect(source).toHaveLength(101)
    expect(source.find(p => p.number === 100)).toBeUndefined()
    expect(source.find(p => p.number === 102)?.reference_start_ms).toBe(303_000)
    expect(TITLE_TEMPLATE_PRESETS.filter(p => p.source === 'vectcut')).toHaveLength(52)
    expect(new Set(TITLE_TEMPLATE_PRESETS.map(p => p.id)).size).toBe(153)
    expect(getTitleTemplatePreset('title-v1-098')).toMatchObject({ name: '今日速递', slots: ['AM7:00', '今日', '速递'] })
    expect(selectable.length).toBeGreaterThan(0)
    expect(selectable.map(p => p.id).sort()).toEqual([...published.title].sort())
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(['search_text_templates', 'preview_text_template', 'add_text_template_preset'])
    const total = published.title.size
    for (let offset = 0; offset < total; offset += 20) {
      const page = await client.callTool({ name: 'search_text_templates', arguments: { offset, limit: 20 } })
      expect(page.structuredContent).toMatchObject({
        total, offset, next_offset: offset + 20 < total ? offset + 20 : null,
        presets: selectable.slice(offset, offset + 20).map(({ id, source, slots }) => ({ id, source, slots }))
      })
    }
    for (const source of ['video', 'vectcut']) {
      const matches = selectable.filter(p => p.source === source)
      const page = await client.callTool({ name: 'search_text_templates', arguments: { source, limit: 2 } })
      expect(page.structuredContent).toMatchObject({
        total: matches.length, next_offset: matches.length > 2 ? 2 : null,
        presets: matches.slice(0, 2).map(({ id }) => ({ id, source }))
      })
    }
    const { id, name, slots } = multiSlotPreset()
    const found = await client.callTool({ name: 'search_text_templates', arguments: { q: name } })
    expect(found.structuredContent).toMatchObject({ presets: expect.arrayContaining([expect.objectContaining({ id, slots })]) })
  })

  it('replaces every slot, loads just the used font files and animates variable length copy', async () => {
    const store = new ProjectStore(root)
    const project = await store.create({ projectId: 'all-titles', width: 640, height: 360 })
    const expectedFonts = new Set<string>()
    for (const [i, preset] of selectable.entries()) {
      const texts = preset.slots.map((_, j) => `替换${i + 1}号${j + 1}`)
      const added = insertTitleTemplatePreset(project, { preset_id: preset.id, texts, start: i * 2, duration: 2 })
      expect(project.materials.codes.find(c => c.id === added.material_id)?.props).toMatchObject({ texts })
      for (const [index, slot] of preset.layout.entries()) {
        if (slot.font) expectedFonts.add(slot.font)
        for (const length of [1, 3, 11]) {
          const edited = { ...slot, text: '新'.repeat(length) }
          for (const f of [0, 3, 5.5, 12, 42, 89]) {
            const poses = [slotPose(preset, edited, index, f), ...Array.from({ length }, (_, k) =>
              glyphPose(preset.number, edited, f, k, length, slot.duration ?? preset.duration ?? .44))]
            expect(poses.every(pose => Object.values(pose).every(Number.isFinite)), `${preset.id}, slot ${index}, frame ${f}`).toBe(true)
          }
        }
      }
    }
    await store.save(project)
    const { files, props } = await buildProps(await store.load(project.id), { workspaceRoot: root })
    expect(Object.keys(props.titleTemplateFonts!).sort()).toEqual([...expectedFonts].sort())
    for (const [font, key] of Object.entries(props.titleTemplateFonts!)) {
      const relative = TITLE_TEMPLATE_FONT_PATHS[font as keyof typeof TITLE_TEMPLATE_FONT_PATHS]
      expect(files[key!]).toBe(path.resolve('resources/fonts', relative))
      expect((await fs.stat(files[key!])).isFile()).toBe(true)
    }
  })

  it('rejects an unpublished template by ID but resolves its original slots when reopening a project', async ({ onTestFinished }) => {
    // Simulate retiring one design even if the whole current batch passed.
    const hidden = TITLE_TEMPLATE_PRESETS.find(p => !published.title.has(p.id)) ?? selectable[0]
    const wasVisible = published.title.delete(hidden.id)
    onTestFinished(() => { if (wasVisible) published.title.add(hidden.id) })
    const preset_id = hidden.id
    const store = new ProjectStore(root)
    const legacy = await store.create({ projectId: 'legacy', width: 480, height: 270 })
    const input = { project_id: legacy.id, preset_id, texts: hidden.slots, start: 0, duration: 3 }
    const search = await client.callTool({ name: 'search_text_templates', arguments: { q: preset_id } })
    expect(search.structuredContent).toMatchObject({ total: 0, presets: [] })
    for (const request of [
      { name: 'preview_text_template', arguments: { preset_id } },
      { name: 'preview_text_template', arguments: { preset_id, texts: hidden.slots } },
      { name: 'add_text_template_preset', arguments: input }
    ]) {
      const res = await client.callTool(request)
      expect(res).toMatchObject({ isError: true, content: [{ text: expect.stringContaining(`Unavailable preset ID: ${preset_id}`) }] })
    }
    expect(() => insertTitleTemplatePreset(legacy, input)).toThrow(/未上架/)
    expect(await store.load(legacy.id)).toEqual(legacy)

    // An old project can reference a now-hidden preset even if nothing is currently published.
    legacy.materials.codes.push({
      id: 'old', type: 'code', code: '', name: hidden.name, title_template_preset_id: preset_id,
      props: { texts: hidden.slots, x: .5, y: .5, size: 1 }
    })
    const track = resolveTrack(legacy, 'code', 'code_main', 0)
    const range = { start: 0, duration: us(input.duration) }
    track.segments.push({
      id: 'old-segment', material_id: 'old', source_timerange: range, target_timerange: range, clip: identityClip(),
      volume: 1, speed: 1, render_index: track.render_index, track_render_index: 0, common_keyframes: [], extra_material_refs: []
    })
    await store.save(legacy)
    const saved = await store.load(legacy.id)
    const { props } = await buildProps(saved, { workspaceRoot: root })
    const [layer] = props.project.materials.codes
    expect(layer).toMatchObject({ code: '', title_template_preset_id: preset_id, props: { texts: hidden.slots } })
    expect(getTitleTemplatePreset(layer.title_template_preset_id!)).toEqual(hidden)
    expect(props.codes).toEqual({})
    if (live) {
      const [frame] = await captureProjectFrames(saved, [1.5], root, new AbortController().signal)
      expect((await sharp(frame.png).removeAlpha().stats()).channels.slice(0, 3).some(ch => ch.stdev > 1)).toBe(true)
    }
  })

  it('publishes every reviewed preset as a bounded nine-grid image', async () => {
    expect(selectable.length).toBeGreaterThan(0)
    for (let offset = 0; offset < selectable.length; offset += 8) {
      const preset_ids = selectable.slice(offset, offset + 8).map(p => p.id)
      const res = await client.callTool({ name: 'preview_text_template', arguments: { preset_ids } })
      expect(res.isError, preset_ids.join(',')).not.toBe(true)
      expect(res.structuredContent).toMatchObject({ mode: 'bundled', previews: preset_ids.map(preset_id => ({ preset_id })) })
      const images = inline(res)
      expect(images).toHaveLength(preset_ids.length)
      for (const image of images) expect(await sharp(image).metadata()).toMatchObject({ format: 'jpeg', width: 864, height: 588 })
    }
  })

  it('adds and edits all independent slots without creating a project or compiling code', async () => {
    const store = new ProjectStore(root)
    const preset = multiSlotPreset()
    const texts = preset.slots.map((_, i) => ['AM8:30', '现场', '快报'][i] ?? `原文${i}`)
    const replacements = preset.slots.map((_, i) => ['PM2:00', '今日', '精选'][i] ?? `新文${i}`)
    const args = { preset_id: preset.id, texts, start: 1.25, duration: 3, size: 1.05 }
    expect((await client.callTool({ name: 'add_text_template_preset', arguments: args })).isError).toBe(true)
    expect(await store.exists('default')).toBe(false)
    await store.create({ projectId: 'sample', width: 480, height: 270 })
    expect((await client.callTool({ name: 'add_text_template_preset', arguments: { ...args, project_id: 'sample', texts: ['文案数不对'] } })).isError).toBe(true)
    const added = await client.callTool({ name: 'add_text_template_preset', arguments: { ...args, project_id: 'sample' } })
    expect(added.isError, JSON.stringify(added.content)).not.toBe(true)
    const { material_id } = added.structuredContent as { material_id: string }
    expect((await store.load('sample')).materials.codes[0]).toMatchObject({ id: material_id, code: '', title_template_preset_id: args.preset_id, props: { texts: args.texts } })
    const project = await connect(new VectCutProjectServer(root).mcpServer)
    try {
      const modified = await project.callTool({ name: 'modify_code_layer', arguments: { project_id: 'sample', material_id, props: { texts: replacements } } })
      expect(modified.isError, JSON.stringify(modified.content)).not.toBe(true)
      const saved = await store.load('sample')
      expect(saved.materials.codes[0]).toMatchObject({ id: material_id, code: '', title_template_preset_id: preset.id, props: { texts: replacements, size: args.size } })
      if (live) {
        const video = await exportProjectVideo(saved, root, 'news.mp4', new AbortController().signal)
        expect(video).toMatchObject({ width: 480, height: 270, fps: 30 })
        expect(video.bytes).toBeGreaterThan(1_000)
        expect(video.duration).toBeCloseTo(4.25, 1)
      }
    } finally { await project.close() }
  })

  it('samples short-lived decorations before the resting title, including on short edits', () => {
    expect(titlePreviewFrames(90, 30).slice(0, 4)).toEqual([0, 4, 8, 14])
    expect(titlePreviewFrames(180, 60).slice(0, 4)).toEqual([0, 8, 16, 28])
    for (const count of [1, 4, 8, 9, 12, 30, 90, 150, 450]) {
      const frames = titlePreviewFrames(count, 30)
      expect(frames).toHaveLength(9)
      expect(frames[0]).toBe(0)
      expect(frames[8]).toBe(count - 1)
      expect([...frames].sort((a, b) => a - b)).toEqual(frames)
      if (count >= 9) expect(new Set(frames).size).toBe(9)
    }
  })

  it.runIf(live)('animates the perimeter of replacement copy on the local clock and reproduces a seek', async () => {
    const project = await new ProjectStore(root).create({ projectId: 'motion', width: 480, height: 270, fps: 30 })
    const found = await client.callTool({ name: 'search_text_templates', arguments: { q: '粒子' } })
    expect(found.structuredContent?.presets).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'title-v1-004' })]))
    insertTitleTemplatePreset(project, { preset_id: 'title-v1-004', texts: ['热力开场'], start: 1, duration: 3 })
    const frames = await captureProjectFrames(project, [0, 30, 39, 60, 39].map(f => (f + .001) / 30), root, new AbortController().signal)
    const strips = await Promise.all(frames.map(frame => sharp(frame.png).removeAlpha().extract({ left: 0, top: 0, width: 480, height: 82 }).raw().toBuffer()))
    expect(strips[0].every(value => value === 0)).toBe(true)
    expect(strips[1].filter(value => value > 85).length).toBeGreaterThan(100)
    expect(strips[1].filter((value, i) => Math.abs(value - strips[2][i]) > 25).length).toBeGreaterThan(500)
    expect(strips[1].equals(strips[3])).toBe(true)
    expect(strips[2].equals(strips[4])).toBe(true)
  })

  it.runIf(live)('leaves visible gaps inside dense replacement glyphs on the bakery sticker', async () => {
    const project = await new ProjectStore(root).create({ projectId: 'dense-copy', width: 960, height: 540, fps: 30 })
    insertTitleTemplatePreset(project, { preset_id: 'title-v1-071', texts: ['真香'], start: 0, duration: 3 })
    const [frame] = await captureProjectFrames(project, [44.001 / 30], root, new AbortController().signal)
    // Scan through the interior of 真, excluding the outside outline and moving bread.
    const pixels = await sharp(frame.png).extract({ left: 334, top: 224, width: 60, height: 89 }).removeAlpha().raw().toBuffer()
    const green = pixels.filter((_, i) => i % 3 === 1)
    expect(green.filter(v => v < 160).length).toBeGreaterThan(300)
    expect(green.filter(v => v > 220).length).toBeGreaterThan(2000)
  })

  it.runIf(live)('keeps every frame of the ring and impact titles visible in a concurrent export', async () => {
    const project = await new ProjectStore(root).create({ projectId: 'impact', width: 960, height: 540, fps: 30 })
    const ids = ['title-v1-012', 'title-v1-021', 'title-v1-026', 'title-v1-032']
    for (const [i, preset_id] of ids.entries()) {
      const preset = getTitleTemplatePreset(preset_id)!
      insertTitleTemplatePreset(project, { preset_id, texts: preset.slots, start: i * 2, duration: 2 })
    }
    const video = await exportProjectVideo(project, root, 'impact.mp4', new AbortController().signal)
    // A contact sheet misses single dropped frames between the zoom and hold.
    const pixels = execFileSync(resolveFfmpegPath(), ['-v', 'error', '-i', video.file, '-an', '-vf', 'scale=64:36', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
    const stride = 64 * 36
    expect(pixels.length).toBe(ids.length * 60 * stride)
    for (let i = 0; i < ids.length * 60; i++) {
      if (i % 60 < 2) continue
      const frame = pixels.subarray(i * stride, (i + 1) * stride)
      expect(frame.some(value => value > 40), `Unexpected blank frame ${i}`).toBe(true)
    }
  })

  it.runIf(live)('renders a custom portrait nine-grid through the same project composition', async () => {
    const preset = multiSlotPreset()
    const texts = preset.slots.map((_, i) => ['PM8:00', '明日', '首发'][i] ?? `预览${i}`)
    const res = await client.callTool({ name: 'preview_text_template', arguments: { preset_id: preset.id, texts, width: 180, height: 320 } }, undefined, { timeout: 120_000 })
    expect(res.isError, JSON.stringify(res.content).slice(0, 1000)).not.toBe(true)
    const [jpeg] = inline(res)
    const middle = await sharp(jpeg).extract({ left: 288, top: 196 + 20, width: 288, height: 130 }).png().toBuffer()
    expect((await sharp(middle).stats()).channels.some(ch => ch.max > 100)).toBe(true)
    expect(res.structuredContent).toMatchObject({ mode: 'live', previews: [{ preset_id: preset.id }] })
    const { previews } = res.structuredContent as { previews: { times_ms: number[]; preview_image_path: string }[] }
    expect(previews[0].times_ms).toHaveLength(9)
    expect(await fs.readFile(previews[0].preview_image_path)).toEqual(jpeg)
  })
})
