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
import VideoEffectServer from '../video-effect'
import {
  getVideoEffect, normalizeVideoEffects, OFFICIAL_VIDEO_EFFECTS, sampleEffectAnchor, VIDEO_EFFECT_CANDIDATES, VIDEO_EFFECTS
} from '../video-effects/model'
import VideoTransitionServer from '../video-transition'
import {
  getVideoTransition, normalizeVideoTransition, OFFICIAL_VIDEO_TRANSITIONS, VIDEO_TRANSITION_CANDIDATES, VIDEO_TRANSITIONS
} from '../video-transitions/model'
import VectCutProjectServer from '../vectcut-project'
import { captureProjectFrames, exportProjectVideo } from '../vectcut-project/render'
import { ProjectStore } from '../vectcut-project/store'

async function connect(server: VideoEffectServer['mcpServer']) {
  const client = new Client({ name: 'video-effects-tests', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  await server.connect(st)
  await client.connect(ct)
  return client
}
type ToolResult = Awaited<ReturnType<Client['callTool']>>
const pict = (res: ToolResult) => (res.content as { type: string; data?: string }[]).filter(c => c.type === 'image').map(c => Buffer.from(c.data ?? '', 'base64'))
const jsonText = (res: ToolResult) => JSON.parse((res.content as { text: string }[])[0].text)
const live = process.env.VIDEO_EFFECT_SMOKE === '1'
const anchors = [
  { time: 0, x: .25, y: .375, scale: .75, rotation: -15 },
  { time: .5, x: .75, y: .625, scale: 1.25, rotation: 15 }
]
const dissolve = { id: 'transition-ref-001', duration: .8 }

async function checkSearch(client: Client, key: 'effects' | 'transitions', expected: { id: string }[], filters = {}) {
  const limit = 20
  const total = expected.length
  const implemented_total = key === 'effects' ? published.effect.size : published.transition.size
  for (let offset = 0; offset === 0 || offset < total; offset += limit) {
    const res = await client.callTool({ name: `search_video_${key}`, arguments: { ...filters, offset, limit } })
    expect(res.isError).not.toBe(true)
    expect(res.structuredContent).toMatchObject({
      total, implemented_total, offset, next_offset: offset + limit < total ? offset + limit : null,
      [key]: expected.slice(offset, offset + limit).map(({ id }) => ({ id, selectable: true }))
    })
  }
}

describe('video effect and transition MCPs', () => {
  let root: string
  let effects: Client
  let transitions: Client
  let project: Client
  let store: ProjectStore
  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'video-effect-test-'))
    effects = await connect(new VideoEffectServer(root).mcpServer)
    transitions = await connect(new VideoTransitionServer(root).mcpServer)
    project = await connect(new VectCutProjectServer(root).mcpServer)
    store = new ProjectStore(root)
  })
  afterAll(async () => {
    await Promise.all([effects?.close(), transitions?.close(), project?.close()])
    if (root) await fs.rm(root, { force: true, recursive: true })
  })

  async function adjacentClips(project_id: string) {
    await store.create({ projectId: project_id, width: 320, height: 180 })
    const video = await project.callTool({ name: 'add_video', arguments: {
      project_id, video_url: path.resolve('resources/video-effect/demo.mp4'), start: 0, end: 1, track_name: 'main'
    } })
    const image = await project.callTool({ name: 'add_image', arguments: {
      project_id, image_url: path.resolve('resources/video-transition/second.png'), start: 1, end: 2, track_name: 'main'
    } })
    for (const res of [video, image]) expect(res.isError, JSON.stringify(res.content)).not.toBe(true)
    return { project_id, from_material_id: jsonText(video).output.material_id as string, to_material_id: jsonText(image).output.material_id as string }
  }

  it('keeps the complete reference catalogs but only lists reviewed, selectable IDs on every page', async () => {
    expect(OFFICIAL_VIDEO_EFFECTS).toHaveLength(1139)
    expect(OFFICIAL_VIDEO_TRANSITIONS).toHaveLength(362)
    expect(OFFICIAL_VIDEO_TRANSITIONS.filter(p => p.cloud_render_supported)).toHaveLength(125)
    const effectIds = VIDEO_EFFECTS.map(p => p.id)
    const transitionIds = VIDEO_TRANSITIONS.map(p => p.id)
    expect(effectIds).toEqual(expect.arrayContaining(['scene-ref-010', 'scene-ref-039', 'character-ref-001', 'character-ref-003']))
    expect(transitionIds).toEqual(expect.arrayContaining(['001', '005', '011', '026', '056', '099'].map(n => `transition-ref-${n}`)))
    expect([...effectIds].sort()).toEqual([...published.effect].sort())
    expect([...transitionIds].sort()).toEqual([...published.transition].sort())
    for (const filters of [{}, { implemented_only: false }]) {
      await checkSearch(effects, 'effects', VIDEO_EFFECTS, filters)
      await checkSearch(transitions, 'transitions', VIDEO_TRANSITIONS, filters)
    }
    for (const category of ['scene', 'character']) {
      await checkSearch(effects, 'effects', VIDEO_EFFECTS.filter(p => p.category === category), { category })
    }
    await checkSearch(transitions, 'transitions', VIDEO_TRANSITIONS.filter(p => p.cloud_render_supported), { implemented_only: false, cloud_render_supported: true })
  })

  it('resolves old project IDs for playback but rejects guessed legacy and unreviewed IDs for preview and edits', async () => {
    const picks = await adjacentClips('legacy')
    const original = await store.load(picks.project_id)
    const [from, to] = original.tracks[0].segments
    from.video_effects = [{ id: 'character-halo', start: 0, x: .4, y: .3, intensity: 1, scale: 1 }]
    to.transition_in = { id: 'cross-dissolve', duration: .8, from_segment_id: from.id }
    await store.save(original)
    const hiddenEffect = VIDEO_EFFECT_CANDIDATES.find(p => !published.effect.has(p.id))!
    const hiddenTransition = VIDEO_TRANSITION_CANDIDATES.find(p => !published.transition.has(p.id))!
    for (const id of ['scene-mono', 'character-halo', hiddenEffect.id]) {
      expect(getVideoEffect(id)?.id).toBe(id)
      expect(() => normalizeVideoEffects([{ id }], 'video', 1)).toThrow(/unreviewed/)
      await checkSearch(effects, 'effects', [], { q: id, implemented_only: false })
      for (const request of [
        { name: 'preview_video_effect', arguments: { effect_id: id } },
        { name: 'preview_video_effect', arguments: { effect_id: id, duration: 1 } },
        { name: 'set_video_effects', arguments: { project_id: picks.project_id, material_id: picks.from_material_id, effects: [{ id }] } }
      ]) {
        const res = await effects.callTool(request)
        expect(res).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('search_video_effects') }] })
      }
    }
    for (const id of ['cross-dissolve', hiddenTransition.id]) {
      expect(getVideoTransition(id)?.id).toBe(id)
      expect(() => normalizeVideoTransition({ id }, from.id, 1)).toThrow(/unreviewed/)
      await checkSearch(transitions, 'transitions', [], { q: id, implemented_only: false })
      for (const request of [
        { name: 'preview_video_transition', arguments: { transition_id: id } },
        { name: 'preview_video_transition', arguments: { transition_id: id, duration: .8 } },
        { name: 'set_video_transition', arguments: { ...picks, transition: { id } } }
      ]) {
        const res = await transitions.callTool(request)
        expect(res).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('search_video_transitions') }] })
      }
    }
    expect(await store.load(picks.project_id)).toEqual(original)
    const query = await project.callTool({ name: 'query_project', arguments: { project_id: picks.project_id } })
    expect(jsonText(query).output.tracks[0].segments).toMatchObject([{ video_effects: from.video_effects }, { transition_in: to.transition_in }])
  })

  it('stores ordered subject anchors relative to the effect and binds transitions only to the correct cut', async () => {
    const picks = await adjacentClips('anchored')
    const original = await store.load(picks.project_id)
    const [from, to] = original.tracks[0].segments
    const setEffects = (material_id: string, stack: unknown[]) => effects.callTool({
      name: 'set_video_effects', arguments: { project_id: picks.project_id, material_id, effects: stack }
    })
    const subject = { id: 'character-ref-003', start: .25, end: .75, anchors }
    const scene = { id: 'scene-ref-039' }
    expect((await setEffects(to.material_id, [subject])).isError).toBe(true)
    expect((await setEffects(from.material_id, [{ ...scene, anchors }])).isError).toBe(true)
    expect((await setEffects(from.material_id, [{ ...subject, anchors: [...anchors].reverse() }])).isError).toBe(true)
    expect((await setEffects(from.material_id, [{ ...subject, end: .6 }])).isError).toBe(true)
    const reverse = { ...picks, from_material_id: picks.to_material_id, to_material_id: picks.from_material_id }
    expect((await transitions.callTool({ name: 'set_video_transition', arguments: { ...reverse, transition: dissolve } })).isError).toBe(true)
    expect(await store.load(picks.project_id)).toEqual(original)
    expect((await setEffects(to.material_id, [scene])).isError).not.toBe(true)
    const stack = [{ id: 'scene-ref-010' }, subject, { id: 'character-ref-001', x: .4, y: .3 }]
    expect((await setEffects(from.material_id, stack)).isError).not.toBe(true)
    const added = await transitions.callTool({ name: 'set_video_transition', arguments: { ...picks, transition: dissolve } })
    expect(added.isError, JSON.stringify(added.content)).not.toBe(true)
    const saved = await store.load(picks.project_id)
    const [outgoing, incoming] = saved.tracks[0].segments
    expect(outgoing.video_effects).toMatchObject(stack)
    expect(sampleEffectAnchor(outgoing.video_effects![1], .125)).toEqual({ x: .375, y: .4375, scale: .875, rotation: -7.5 })
    expect(sampleEffectAnchor(outgoing.video_effects![2], .125)).toEqual({ x: .4, y: .3, scale: 1, rotation: 0 })
    expect(incoming).toMatchObject({ video_effects: [scene], transition_in: { ...dissolve, from_segment_id: from.id } })
    expect(saved.tracks[0].segments.map(s => s.target_timerange)).toEqual([from.target_timerange, to.target_timerange])
    expect((await setEffects(from.material_id, [])).isError).not.toBe(true)
    expect((await store.load(picks.project_id)).tracks[0].segments[0].video_effects).toBeUndefined()
  })

  it('reads an actual nine-grid for every selectable effect and two-clip transition', async () => {
    expect(published.effect.size).toBeGreaterThan(0)
    expect(published.transition.size).toBeGreaterThan(0)
    for (const [client, name, idField, presets] of [
      [effects, 'preview_video_effect', 'effect_ids', [...published.effect]],
      [transitions, 'preview_video_transition', 'transition_ids', [...published.transition]]
    ] as const) for (let i = 0; i < presets.length; i += 8) {
      const ids = presets.slice(i, i + 8)
      const res = await client.callTool({ name, arguments: { [idField]: ids } })
      expect(res.isError, ids.join(',')).not.toBe(true)
      expect(res.structuredContent).toMatchObject({ mode: 'bundled', previews: ids.map(id => ({ [idField.slice(0, -1)]: id })) })
      const images = pict(res)
      expect(images).toHaveLength(ids.length)
      for (const image of images) expect(await sharp(image).metadata()).toMatchObject({ format: 'jpeg', width: 864, height: 552 })
    }
  })

  it.runIf(live)('really renders live effects and two different pictures through the MCP', async () => {
    const a = await effects.callTool({ name: 'preview_video_effect', arguments: { effect_id: 'character-ref-001', x: .4, y: .3, anchors, duration: 1 } }, undefined, { timeout: 90_000 })
    const b = await transitions.callTool({ name: 'preview_video_transition', arguments: { transition_id: dissolve.id, duration: dissolve.duration } }, undefined, { timeout: 90_000 })
    for (const res of [a, b]) {
      expect(res.isError, JSON.stringify(res.content).slice(0, 400)).not.toBe(true)
      expect(res.structuredContent).toMatchObject({ mode: 'live' })
      const [image] = pict(res)
      expect(await sharp(image).metadata()).toMatchObject({ format: 'jpeg', width: 864, height: 552 })
      const { previews: [item] } = res.structuredContent as { previews: { times_ms: number[]; preview_image_path: string }[] }
      expect(item.times_ms).toHaveLength(9)
      expect(await fs.readFile(item.preview_image_path)).toEqual(image)
    }
    const [image] = pict(b)
    const tiles = await Promise.all([[0, 0], [288, 184], [576, 368]].map(([left, top]) => sharp(image).extract({ left, top, width: 288, height: 164 }).raw().toBuffer()))
    expect(tiles[0].equals(tiles[1])).toBe(false)
    expect(tiles[1].equals(tiles[2])).toBe(false)
  })

  it.runIf(live)('uses fitted picture pixels for a time-bounded shader and a two-source transition', async () => {
    const picks = await adjacentClips('pixels')
    const fx = await effects.callTool({ name: 'set_video_effects', arguments: {
      project_id: picks.project_id, material_id: picks.to_material_id,
      effects: [{ id: 'scene-ref-045', start: .25, end: .75 }]
    } })
    expect(fx.isError).not.toBe(true)
    const signal = new AbortController().signal
    const projectWithGrid = await store.load(picks.project_id)
    const images = await captureProjectFrames(projectWithGrid, [1.1, 1.5, 1.8, 1.5], root, signal)
    const [before, grid, after, seek] = await Promise.all(images.map(({ png }) => sharp(png).removeAlpha().raw().toBuffer()))
    expect(before.equals(after)).toBe(true)
    expect(grid.equals(seek)).toBe(true)
    expect(grid.equals(before)).toBe(false)
    const reference = await sharp(images[0].png).resize(107, 60).removeAlpha().raw().toBuffer()
    const tile = await sharp(images[1].png).extract({ left: 0, top: 0, width: 107, height: 60 }).removeAlpha().raw().toBuffer()
    const mae = tile.reduce((sum, value, i) => sum + Math.abs(value - reference[i]), 0) / tile.length
    expect(mae).toBeLessThan(10)
    await effects.callTool({ name: 'set_video_effects', arguments: { project_id: picks.project_id, material_id: picks.to_material_id, effects: [] } })
    const cut = await transitions.callTool({ name: 'set_video_transition', arguments: { ...picks, transition: { id: 'transition-ref-023', duration: .8 } } })
    expect(cut.isError).not.toBe(true)
    const frames = await captureProjectFrames(await store.load(picks.project_id), [.4, 1, 1.6, 1], root, signal)
    const lum = await Promise.all(frames.map(async ({ png }) => (await sharp(png).removeAlpha().stats()).channels[0].mean))
    expect(lum[1]).toBeGreaterThan(220)
    expect(lum[1]).toBeCloseTo(lum[3], 1)
    expect(lum[0]).toBeLessThan(210)
    expect(lum[2]).toBeLessThan(210)
  })

  it.runIf(live)('feeds each active pixel effect the previous result in stack order without flipping on a seek', async () => {
    const picks = await adjacentClips('stack')
    const mosaic = 'scene-ref-021', grid = 'scene-ref-045'
    const result = await effects.callTool({ name: 'set_video_effects', arguments: {
      project_id: picks.project_id, material_id: picks.to_material_id,
      effects: [
        { id: mosaic, end: .6 }, { id: grid, start: .2, end: .6 },
        { id: grid, start: .3, end: .5 }, { id: grid, start: .4, end: .5 },
        { id: grid, start: .6 }, { id: mosaic, start: .6 }
      ]
    } })
    expect(result.isError).not.toBe(true)
    const frames = await captureProjectFrames(await store.load(picks.project_id), [1.1, 1.25, 1.35, 1.45, 1.65, 1.55, 1.25], root, new AbortController().signal)
    const [one, two, three, four, reversed, back, seek] = await Promise.all(frames.map(({ png }) => sharp(png).removeAlpha().raw().toBuffer()))
    // Nine screens samples fract(3 * uv) at pixel centers. Derive the expected
    // output from the previous rendered frame, not from a second GL implementation.
    for (const [input, output] of [[one, two], [two, three], [three, four]]) {
      let error = 0
      for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
        const src = ((3 * y + 1) % 180 * 320 + (3 * x + 1) % 320) * 3
        const dst = (y * 320 + x) * 3
        for (let c = 0; c < 3; c++) error += Math.abs(input[src + c] - output[dst + c])
      }
      expect(error / output.length).toBeLessThan(1)
    }
    expect(two.equals(reversed)).toBe(false)
    expect(two.equals(back)).toBe(true)
    expect(two.equals(seek)).toBe(true)
  })

  it.runIf(live)('keeps the bottom of a tall shader preview instead of repeating its top strip', async () => {
    const project_id = 'portrait'
    await store.create({ projectId: project_id, width: 720, height: 1280, fps: 30 })
    const file = path.join(root, 'portrait.png')
    const blue = { create: { width: 720, height: 640, channels: 3 as const, background: '#00f' } }
    await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#f00' } })
      .composite([{ input: blue, left: 0, top: 640 }]).png().toFile(file)
    const added = await project.callTool({ name: 'add_image', arguments: { project_id, image_url: file, start: 0, end: 3 } })
    expect(added.isError).not.toBe(true)
    const result = await effects.callTool({ name: 'set_video_effects', arguments: {
      project_id, material_id: jsonText(added).output.material_id, effects: [{ id: 'scene-ref-059' }]
    } })
    expect(result.isError).not.toBe(true)
    const frames = await captureProjectFrames(await store.load(project_id), [.1, .9, 1.5, 2.1, .1], root, new AbortController().signal, { preview: true })
    for (const { png } of frames) {
      const { data, info } = await sharp(png).resize(9, 16).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      for (let row = 0; row < 16; row++) {
        if (row === 7 || row === 8) continue
        const center = (row * 9 + 4) * info.channels
        expect(data[center + (row < 8 ? 0 : 2)], `Unexpected portrait strip at row ${row}`).toBeGreaterThan(220)
      }
    }
  })

  it.runIf(live)('keeps the radial, spin and circular split frames visible during concurrent export', async () => {
    const picks = await adjacentClips('shutter')
    const project = await store.load(picks.project_id)
    const track = project.tracks[0]
    const [video, photo] = track.segments
    // Two independent effect windows, then a clean photo → video cut. The
    // native samples use 3 seconds per scene and a 24-frame transition.
    const duration = 3_000_000
    const clips = ['scene-ref-058', 'scene-ref-059'].map((id, i) => ({
      ...photo, id: `still-${i}`, source_timerange: { start: 0, duration }, target_timerange: { start: i * duration, duration },
      video_effects: normalizeVideoEffects([{ id }], 'image', 3)
    }))
    photo.target_timerange.start = 2 * duration
    video.target_timerange.start = 2 * duration + photo.target_timerange.duration
    video.transition_in = normalizeVideoTransition({ id: 'transition-ref-072', duration: .8 }, photo.id, 1)
    track.segments = [...clips, photo, video]
    await store.save(project)
    const output = await exportProjectVideo(await store.load(project.id), root, 'shutter.mp4', new AbortController().signal)
    const pixels = execFileSync(resolveFfmpegPath(), ['-v', 'error', '-i', output.file, '-an', '-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
    const stride = 32 * 18
    expect(pixels.length).toBe(240 * stride)
    for (let i = 0; i < 240; i++) {
      const frame = pixels.subarray(i * stride, (i + 1) * stride)
      expect(frame.some(value => value > 70), `Unexpected black frame ${i}`).toBe(true)
    }
    const sample = (i: number) => pixels.subarray(i * stride, (i + 1) * stride)
    for (const i of [14, 140, 212]) expect(sample(i).equals(sample(180))).toBe(false)
  })

  it.runIf(live)('binds a cut instead of shifting clips and preserves decoded audio', async () => {
    await store.create({ projectId: 'cut', width: 180, height: 100, fps: 30 })
    const clip = async (name: string, color: string, hz: number, start: number, track = 'video_main') => {
      const file = path.join(root, `${name}.mp4`)
      execFileSync(resolveFfmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=180x100:r=30`, '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`, '-t', '1.3', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', file])
      const res = await project.callTool({ name: 'add_video', arguments: { project_id: 'cut', video_url: file, target_start: start, start: .1, end: 1.1, track_name: track } })
      expect(res.isError, JSON.stringify(res.content)).not.toBe(true)
      return jsonText(res).output.material_id as string
    }
    const from = await clip('red', 'red', 420, 0)
    const to = await clip('blue', 'blue', 660, 1)
    const gap = await clip('green', 'green', 520, 2.2)
    const picks = { project_id: 'cut', from_material_id: from, to_material_id: to }
    expect((await transitions.callTool({ name: 'set_video_transition', arguments: { ...picks, from_material_id: to, to_material_id: gap, transition: dissolve } })).isError).toBe(true)
    const original = await store.load('cut')
    const signal = new AbortController().signal
    const before = await exportProjectVideo(original, root, 'before.mp4', signal)
    const added = await transitions.callTool({ name: 'set_video_transition', arguments: { ...picks, transition: dissolve } })
    expect(added.isError, JSON.stringify(added.content)).not.toBe(true)
    const saved = await store.load('cut')
    expect(saved.duration).toBe(original.duration)
    expect(saved.tracks[0].segments.map(s => s.target_timerange)).toEqual(original.tracks[0].segments.map(s => s.target_timerange))
    const frames = await captureProjectFrames(saved, [.4, 1.001, 1.6], root, signal)
    const colors = await Promise.all(frames.map(async f => (await sharp(f.png).removeAlpha().raw().toBuffer()).subarray(0, 3)))
    expect(colors[0][0]).toBeGreaterThan(200)
    expect(colors[1][0]).toBeGreaterThan(60)
    expect(colors[1][2]).toBeGreaterThan(60)
    expect(colors[2][2]).toBeGreaterThan(200)
    const after = await exportProjectVideo(saved, root, 'after.mp4', signal)
    const decode = (file: string) => execFileSync(resolveFfmpegPath(), ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 's16le', '-'])
    expect(decode(before.file).equals(decode(after.file))).toBe(true)
    expect((await transitions.callTool({ name: 'set_video_transition', arguments: { ...picks, transition: null } })).isError).not.toBe(true)
    expect((await store.load('cut')).tracks[0].segments[1].transition_in).toBeUndefined()

    // A saved pre-review project must still paint the old monochrome filter and dissolve.
    const [outgoing, incoming] = original.tracks[0].segments
    outgoing.video_effects = [{ id: 'scene-mono', start: 0, intensity: 1, x: .5, y: .5, scale: 1 }]
    incoming.transition_in = { id: 'cross-dissolve', duration: .8, from_segment_id: outgoing.id }
    await store.save(original)
    const legacyFrames = await captureProjectFrames(await store.load('cut'), [.4, 1.001], root, signal)
    const [gray, blended] = await Promise.all(legacyFrames.map(async f => (await sharp(f.png).removeAlpha().raw().toBuffer()).subarray(0, 3)))
    expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(5)
    expect(gray[0]).toBeGreaterThan(20)
    expect(blended[0]).toBeGreaterThan(10)
    expect(blended[2]).toBeGreaterThan(blended[0] + 60)
  })
})
