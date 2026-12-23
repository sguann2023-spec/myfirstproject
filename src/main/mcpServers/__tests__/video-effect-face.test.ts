import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { resolveFfmpegPath } from '@main/utils/prepare-subtitle-audio'
import VideoEffectServer from '../video-effect'
import { analyzeFaceEffects, faceSamplePlan, projectFaceAnchors, resolveSource } from '../video-effects/face-analysis'
import { MAX_EFFECT_ANCHORS, normalizeVideoEffects, VIDEO_EFFECTS } from '../video-effects/model'
import { ProjectStore, identityClip, us, type Project } from '../vectcut-project/store'

const capture = vi.hoisted(() => vi.fn())
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {}, error() {}, info() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.resolve('resources'), toAsarUnpackedPath: (s: string) => s }))
vi.mock('@main/utils/process', () => ({ findBundledPython: () => process.platform === 'win32'
  ? path.resolve('resources/python/x64/python/python.exe') : path.resolve(`resources/python/darwin/${process.arch}/python/bin/python3`) }))
vi.mock('../vectcut-project/render', () => ({ captureProjectFrames: capture, PROJECT_PREVIEW_LIMITS: {} }))

const face = 'character-ref-003'
const manual = [{ time: 0, x: .2, y: .3 }]
const request = { id: face, auto_face: true }
const [effect] = normalizeVideoEffects([request], 'video', 3)
const timing = { source_timerange: { start: 0, duration: us(3) }, target_timerange: { start: us(7), duration: us(3) }, speed: 1 }
const canvas = { fps: 30, canvas_config: { width: 720, height: 1280, ratio: 'original' as const } }
const source = process.env.YUNET_TEST_VIDEO

it('keeps analysis opt-in, rejects incompatible presets and lets explicit anchors win', () => {
  for (const id of VIDEO_EFFECTS.filter(p => p.anchor !== 'face').map(p => p.id)) {
    expect(() => normalizeVideoEffects([{ id, auto_face: true }], 'video', 2)).toThrow(/face-anchored/)
  }
  expect(() => normalizeVideoEffects([request], 'image', 2)).toThrow(/video clip/)
  expect(normalizeVideoEffects([{ ...request, anchors: manual }], 'video', 2)[0]).toEqual({ ...normalizeVideoEffects([{ id: face }], 'video', 2)[0], anchors: manual })
  expect(normalizeVideoEffects([{ ...request, auto_face: false }], 'video', 2)[0]).not.toHaveProperty('auto_face')
})

it('uses source trim and speed, ignores project offset, respects half-open times and caps samples', () => {
  const fast = { ...timing, speed: 2, source_timerange: { start: us(4), duration: us(6) } }
  const plan = faceSamplePlan({ ...effect, start: .25, end: 1 }, fast, 30)
  expect(plan.count).toBe(22)
  expect(plan.start).toBeCloseTo(4 + 16 / 30)
  expect(plan.rate).toBeCloseTo(15)
  expect(plan.times[0]).toBeCloseTo(8 / 30 - .25)
  expect(plan.times.at(-1)).toBeCloseTo(29 / 30 - .25)
  const long = { start: 0, duration: us(90) }
  const capped = faceSamplePlan(effect, { speed: 1, source_timerange: long, target_timerange: long }, 60)
  expect(capped.count).toBe(MAX_EFFECT_ANCHORS)
  expect(capped.times.at(-1)).toBeCloseTo(90 - 1 / 60)
  expect(() => faceSamplePlan({ ...effect, start: .01, end: .02 }, timing, 30)).toThrow(/visible/)
})

it('maps contain letterboxing, scale multiplier and rotation without double-applying clip transforms', () => {
  const [point] = projectFaceAnchors([[180, 320, 1, 16]], [0], 720, 1280, { width: 1280, height: 720, ratio: 'original' }, 2)
  expect(point).toEqual({ time: 0, x: expect.closeTo(.5 - 180 * .5625 / 1280, 6), y: .25, scale: 1.125, rotation: 16 })
})

describe('local YuNet integration (no Remotion)', () => {
  let root: string, store: ProjectStore, client: Client
  const set = (effects: unknown[]) => client.callTool({ name: 'set_video_effects', arguments: { material_id: 'm', effects } })
  beforeAll(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'face-effects-test-')))
    store = new ProjectStore(root)
    const project = await store.create({ ...canvas.canvas_config })
    project.materials.videos.push({ id: 'm', path: path.join(root, 'clip.mp4'), type: 'video', duration: us(3) })
    project.tracks.push({ id: 'video', type: 'video', name: 'video', flag: 0, attribute: 0, render_index: 0,
      segments: [{ id: 's', material_id: 'm', ...timing, clip: identityClip(), volume: 1, render_index: 0, track_render_index: 0, common_keyframes: [], extra_material_refs: [] }] })
    await store.save(project)
    const [ct, st] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'face-tests', version: '1' })
    await new VideoEffectServer(root).mcpServer.connect(st)
    await client.connect(ct)
  })
  afterAll(async () => {
    await client?.close()
    if (root) await fs.rm(root, { force: true, recursive: true })
  })

  it('rejects remote and unauthorized media and propagates cancellation before decoding', async () => {
    for (const file of ['https://invalid.test/video.mp4', '//host/share.mov', '../outside.mp4']) {
      await expect(resolveSource(file, root, [])).rejects.toThrow()
    }
    await expect(analyzeFaceEffects([effect], path.join(root, 'clip.mp4'), timing, canvas, AbortSignal.abort())).rejects.toThrow()
  })

  it('persists manual anchors without opening media; invalid media does not replace the stack', async () => {
    const result = await set([{ ...request, anchors: manual }])
    expect(result.structuredContent).toMatchObject({ video_effects: [{ anchors: manual }] })
    const file = store.projectPath('default'), before = await fs.readFile(file, 'utf8')
    expect(before).not.toContain('auto_face')
    await fs.writeFile(path.join(root, 'clip.mp4'), '#EXTM3U\nnot-video')
    expect((await set([request])).isError).toBe(true)
    expect(await fs.readFile(file, 'utf8')).toBe(before)
  })

  it.runIf(source)('runs set and preview against a supplied single-face video; stores only concrete anchors', async () => {
    await fs.copyFile(source!, path.join(root, 'clip.mp4'))
    const result = await set([request, { ...request, anchors: manual }])
    expect(result.isError, JSON.stringify(result.content).slice(0, 250)).not.toBe(true)
    const stack = (await store.load('default')).tracks[0].segments[0].video_effects!
    expect(stack[0]).not.toHaveProperty('auto_face')
    expect(stack[0].anchors).toHaveLength(90)
    expect(stack[1].anchors).toEqual(manual)
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#000' } }).png().toBuffer()
    capture.mockImplementation((_p: Project, times: number[]) => times.map(t => ({ frame: Math.floor(t * 30), png })))
    const preview = await client.callTool({ name: 'preview_video_effect', arguments: { effect_id: face, source_path: 'clip.mp4', auto_face: true, duration: 3 } })
    expect(preview.isError, JSON.stringify(preview.content).slice(0, 250)).not.toBe(true)
    expect(preview.structuredContent).toMatchObject({ previews: [{ anchors: stack[0].anchors }] })
    expect(capture.mock.calls[0][0].tracks[0].segments[0].video_effects[0].anchors).toEqual(stack[0].anchors)
  }, 120_000)

  it.runIf(source)('honors cancellation during analysis', async () => {
    const abort = new AbortController()
    const file = path.join(root, 'clip.mp4')
    await fs.copyFile(source!, file)
    const job = analyzeFaceEffects([effect], file, timing, canvas, abort.signal)
    const timer = setTimeout(() => abort.abort(new Error('user cancelled')), 200)
    try { await expect(job).rejects.toThrow('user cancelled') } finally { clearTimeout(timer) }
  })

  it.runIf(source)('fails clearly on a blank video and two faces, retaining the saved project', async () => {
    const before = await fs.readFile(store.projectPath('default'), 'utf8')
    for (const [filter, message] of [['drawbox=color=black:t=fill', /No face/], ['split[a][b];[a][b]hstack', /Multiple faces/]] as const) {
      execFileSync(resolveFfmpegPath(), ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', 'mov', '-i', source!, '-vf', filter, '-t', '0.5', '-an', '-y', path.join(root, 'clip.mp4')])
      const result = await set([{ ...request, end: .25 }])
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result.content)).toMatch(message)
      expect(await fs.readFile(store.projectPath('default'), 'utf8')).toBe(before)
    }
  })
})
