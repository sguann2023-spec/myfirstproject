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

import FlowerTextServer from '../flower-text'
import { FLOWER_TEXT_PRESETS, getFlowerTextPreset } from '../flower-text/model'
import { published } from '../reviewed-presets'
import VectCutProjectServer from '../vectcut-project'
import { insertFlowerTextPreset } from '../vectcut-project/mutations'
import { buildProps, captureProjectFrames, exportProjectVideo } from '../vectcut-project/render'
import { identityClip, ProjectStore, resolveTrack, us } from '../vectcut-project/store'
import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'

async function connect(server: FlowerTextServer['mcpServer']) {
  const client = new Client({ name: 'flower-text-test', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  await server.connect(st)
  await client.connect(ct)
  return client
}

const inline = (response: Awaited<ReturnType<Client['callTool']>>) => (response.content as { type: string; data?: string; mimeType?: string }[])
  .filter(item => item.type === 'image').map(item => Buffer.from(item.data ?? '', 'base64'))

const assertVisible = async (jpeg: Buffer) => {
  const crop = await sharp(jpeg).extract({ left: 30, top: 24, width: 228, height: 130 }).png().toBuffer()
  // The dark emboss preset is intentionally close to black; use contrast, not brightness.
  expect((await sharp(crop).stats()).channels.some(channel => channel.max - channel.min > 20 && channel.stdev > 1)).toBe(true)
}

const selectable = FLOWER_TEXT_PRESETS.filter(p => published.flower.has(p.id))
const animated = selectable.find(p => p.ornament === 'flame' && p.motion) ?? selectable.find(p => p.motion)
const live = process.env.FLOWER_TEXT_SMOKE === '1'

describe('flower-text MCP', () => {
  let workspace: string
  let client: Client
  beforeAll(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'flower-text-test-'))
    client = await connect(new FlowerTextServer(workspace).mcpServer)
  })
  afterAll(async () => {
    await client?.close()
    if (workspace) await fs.rm(workspace, { recursive: true, force: true })
  })

  it('maps all 75 cuts but only exposes reviewed presets by page, Chinese, English and tags', async () => {
    expect(FLOWER_TEXT_PRESETS.map(p => p.number)).toEqual(Array.from({ length: 75 }, (_, index) => index + 1))
    expect(FLOWER_TEXT_PRESETS.at(-1)?.reference_end_ms).toBe(225_000)
    expect(selectable.length).toBeGreaterThan(0)
    expect(selectable.map(p => p.id).sort()).toEqual([...published.flower].sort())
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(['search_flower_text_presets', 'preview_flower_text_preset', 'add_flower_text_preset'])
    const first = selectable[0]
    for (const args of [{ q: first.name }, { q: first.english }, { tags: first.tags.slice(0, 1) }]) {
      const result = await client.callTool({ name: 'search_flower_text_presets', arguments: args })
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toMatchObject({ presets: expect.arrayContaining([expect.objectContaining({ id: first.id })]) })
    }
    const total = published.flower.size
    for (let offset = 0; offset < total; offset += 3) {
      const page = await client.callTool({ name: 'search_flower_text_presets', arguments: { offset, limit: 3 } })
      expect(page.structuredContent).toMatchObject({
        total, offset, next_offset: offset + 3 < total ? offset + 3 : null,
        presets: selectable.slice(offset, offset + 3).map(({ id, number }) => ({ id, number }))
      })
    }
  })

  it('rejects a guessed unpublished ID without losing playback of saved flower layers', async () => {
    const hidden = FLOWER_TEXT_PRESETS.find(p => !published.flower.has(p.id))!
    const preset_id = hidden.id
    const store = new ProjectStore(workspace)
    const legacy = await store.create({ projectId: 'legacy', width: 320, height: 180 })
    const input = { project_id: legacy.id, preset_id, text: '旧版花字', start: 0, duration: 2 }
    const search = await client.callTool({ name: 'search_flower_text_presets', arguments: { q: preset_id } })
    expect(search.structuredContent).toMatchObject({ total: 0, presets: [] })
    for (const request of [
      { name: 'preview_flower_text_preset', arguments: { preset_id } },
      { name: 'preview_flower_text_preset', arguments: { preset_id, text: input.text } },
      { name: 'add_flower_text_preset', arguments: input }
    ]) {
      const res = await client.callTool(request)
      expect(res).toMatchObject({ isError: true, content: [{ text: expect.stringContaining(`Unavailable preset ID: ${preset_id}`) }] })
    }
    expect(() => insertFlowerTextPreset(legacy, input)).toThrow(/未上架/)
    expect(await store.load(legacy.id)).toEqual(legacy)

    // An old project can reference a now-hidden preset even if nothing is currently published.
    legacy.materials.codes.push({
      id: 'old', type: 'code', code: '', name: hidden.name, flower_text_preset_id: preset_id,
      props: { text: input.text, x: .5, y: .5, size: .16 }
    })
    const track = resolveTrack(legacy, 'code', 'code_main', 0)
    const range = { start: 0, duration: us(input.duration) }
    track.segments.push({
      id: 'old-segment', material_id: 'old', source_timerange: range, target_timerange: range, clip: identityClip(),
      volume: 1, speed: 1, render_index: track.render_index, track_render_index: 0, common_keyframes: [], extra_material_refs: []
    })
    await store.save(legacy)
    const saved = await store.load(legacy.id)
    const { props } = await buildProps(saved, { workspaceRoot: workspace })
    const [layer] = props.project.materials.codes
    expect(layer).toMatchObject({ code: '', flower_text_preset_id: preset_id, props: { text: input.text } })
    expect(getFlowerTextPreset(layer.flower_text_preset_id!)).toEqual(hidden)
    expect(props.codes).toEqual({})
    if (live) {
      const [frame] = await captureProjectFrames(saved, [1], workspace, new AbortController().signal)
      await assertVisible(frame.png)
    }
  })

  it('reads actual offline contact sheets for all selectable presets', async () => {
    expect(selectable.length).toBeGreaterThan(0)
    for (let i = 0; i < selectable.length; i += 8) {
      const ids = selectable.slice(i, i + 8).map(p => p.id)
      const result = await client.callTool({ name: 'preview_flower_text_preset', arguments: { preset_ids: ids } })
      expect(result.isError, ids.join(',')).not.toBe(true)
      expect(result.structuredContent).toMatchObject({ mode: 'bundled', previews: ids.map(preset_id => ({ preset_id })) })
      const images = inline(result)
      expect(images).toHaveLength(ids.length)
      for (const image of images) {
        expect(await sharp(image).metadata()).toMatchObject({ format: 'jpeg', width: 864, height: 588 })
        await assertVisible(image)
      }
    }
  })

  it('adds to an existing project, supports later edits and never creates a missing project', async () => {
    const input = { preset_id: selectable[0].id, text: '春天来了', start: 1.25, duration: 2.5, x: 0.55 }
    expect((await client.callTool({ name: 'add_flower_text_preset', arguments: input })).isError).toBe(true)
    const store = new ProjectStore(workspace)
    expect(await store.exists('default')).toBe(false)
    await store.create({ projectId: 'sample', width: 320, height: 180 })
    const added = await client.callTool({ name: 'add_flower_text_preset', arguments: { ...input, project_id: 'sample' } })
    expect(added.isError, JSON.stringify(added.content)).not.toBe(true)
    const { material_id: id } = added.structuredContent as { material_id: string }
    const project = await store.load('sample')
    expect(project.materials.codes[0]).toMatchObject({ id, code: '', flower_text_preset_id: input.preset_id, props: { text: '春天来了', x: 0.55 } })
    expect(project.materials.videos).toHaveLength(0)
    expect(project.tracks[0].segments[0].target_timerange).toEqual({ start: 1_250_000, duration: 2_500_000 })
    const edit = await connect(new VectCutProjectServer(workspace).mcpServer)
    try {
      const updated = await edit.callTool({ name: 'modify_code_layer', arguments: { project_id: 'sample', material_id: id, props: { text: '修改\n文案' } } })
      expect(updated.isError, JSON.stringify(updated.content)).not.toBe(true)
      expect((await store.load('sample')).materials.codes[0]).toMatchObject({ id, props: { text: '修改\n文案', x: 0.55 } })
      const removed = await edit.callTool({ name: 'remove_code_layer', arguments: { project_id: 'sample', material_id: id } })
      expect(removed.isError).not.toBe(true)
      expect((await store.load('sample')).materials.codes).toHaveLength(0)
    } finally { await edit.close() }
  })

  it.runIf(live)('keeps animated overlays editable with matching preview and export cut boundaries', async () => {
    const bg = path.join(workspace, 'green.png')
    await sharp({ create: { width: 180, height: 320, channels: 3, background: '#214e35' } }).png().toFile(bg)
    const store = new ProjectStore(workspace)
    await store.create({ projectId: 'portrait', width: 180, height: 320, fps: 30 })
    const projectClient = await connect(new VectCutProjectServer(workspace).mcpServer)
    try {
      expect((await projectClient.callTool({ name: 'add_image', arguments: { project_id: 'portrait', image_url: bg, end: 2.2 } })).isError).not.toBe(true)
      expect(animated, 'The overlay smoke test needs a published animated style').toBeDefined()
      const added = await client.callTool({ name: 'add_flower_text_preset', arguments: { project_id: 'portrait', preset_id: animated!.id, text: '试一下', start: 1.25, end: 1.75 } })
      expect(added.isError).not.toBe(true)
      const { material_id: id } = added.structuredContent as { material_id: string }
      expect((await projectClient.callTool({ name: 'modify_code_layer', arguments: { project_id: 'portrait', material_id: id, props: { text: '春风\n来了' } } })).isError).not.toBe(true)
      const project = await store.load('portrait')
      expect(project.materials.codes[0]?.props?.text).toBe('春风\n来了')
      const controller = new AbortController()
      const picks = [37, 38, 52, 53]
      const frames = await captureProjectFrames(project, picks.map(frame => (frame + .001) / 30), workspace, controller.signal)
      const preview = await Promise.all(frames.map(frame => sharp(frame.png).removeAlpha().raw().toBuffer()))
      const exported = await exportProjectVideo(project, workspace, 'flower-smoke.mp4', controller.signal)
      const decoded = execFileSync(resolveFfmpegPath(), ['-v', 'error', '-i', exported.file, '-vf', 'select=eq(n\\,37)+eq(n\\,38)+eq(n\\,52)+eq(n\\,53)', '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
      const length = 180 * 320 * 3
      expect(decoded.length).toBe(length * picks.length)
      const distance = (a: Buffer, b: Buffer) => a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length
      expect(distance(preview[0], preview[1])).toBeGreaterThan(2)
      expect(distance(preview[2], preview[3])).toBeGreaterThan(2)
      expect(distance(preview[0], preview[3])).toBeLessThan(.3)
      for (const [i, image] of preview.entries()) {
        // Background at the frame corner survives both preview and export.
        expect(image.subarray(0, 3)).toEqual(preview[0].subarray(0, 3))
        expect(distance(image, decoded.subarray(i * length, (i + 1) * length))).toBeLessThan(5)
      }
    } finally { await projectClient.close() }
  })

  it.runIf(live)('returns actual rendered custom copy with nine timestamps', async () => {
    const preset = selectable.find(p => p.ornament === 'snow') ?? selectable[0]
    const result = await client.callTool({ name: 'preview_flower_text_preset', arguments: { preset_id: preset.id, text: '你好\n初雪', width: 180, height: 320 } }, undefined, { timeout: 120_000 })
    expect(result.isError, JSON.stringify(result.content).slice(0, 1000)).not.toBe(true)
    expect(result.structuredContent).toMatchObject({ mode: 'live', previews: [{ preset_id: preset.id }] })
    const { previews } = result.structuredContent as { previews: { times_ms: number[]; preview_image_path: string }[] }
    expect(previews[0].times_ms).toHaveLength(9)
    const [image] = inline(result)
    await assertVisible(image)
    expect(await fs.readFile(previews[0].preview_image_path)).toEqual(image)
  })
})
