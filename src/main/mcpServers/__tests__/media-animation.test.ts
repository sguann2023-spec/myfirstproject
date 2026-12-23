import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import MediaAnimationServer from '../media-animation'
import { MEDIA_ANIMATIONS, OFFICIAL_MEDIA_ANIMATIONS, resolveMediaAnimations } from '../media-animations/model'
import { animationPreviewWindow, animationWindow, sampleMediaAnimation } from '../media-animations/timing'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))

const resources = fileURLToPath(new URL('../../../../resources', import.meta.url))
const ffmpeg = path.join(resources, 'ffmpeg', process.platform, process.arch, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
const runLive = process.env.MEDIA_ANIMATION_SMOKE === '1'

describe('media-animation', () => {
  let workspace: string
  let client: Client
  let server: MediaAnimationServer

  beforeAll(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vectcut-media-animation-test-'))
    server = new MediaAnimationServer(workspace)
    client = new Client({ name: 'media-animation-test', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(st)
    await client.connect(ct)
  })

  afterAll(async () => {
    await client?.close()
    await server?.mcpServer.close()
    if (workspace && !process.env.MEDIA_ANIMATION_KEEP_SMOKE) await fs.rm(workspace, { recursive: true, force: true })
    else if (workspace) console.log('Rendered media samples:', workspace)
  })

  it('preserves the full official catalog separately from rough local recreations', () => {
    expect(OFFICIAL_MEDIA_ANIMATIONS).toHaveLength(290)
    expect(OFFICIAL_MEDIA_ANIMATIONS.filter(effect => effect.cloud_render_supported)).toHaveLength(161)
    expect(new Set(OFFICIAL_MEDIA_ANIMATIONS.map(effect => effect.id)).size).toBe(290)
    expect(MEDIA_ANIMATIONS.length).toBeGreaterThan(40)
    expect(MEDIA_ANIMATIONS.every(effect => effect.fidelity === 'approximation' && effect.media.includes('video'))).toBe(true)
    expect(() => resolveMediaAnimations({ in: { id: '快速翻页' } }, 'image')).toThrow(/list_media_animations/)
  })

  it('fits short phases, respects a requested period and never repeats one-shot combos', () => {
    const short = resolveMediaAnimations({ in: { id: '渐显' }, out: { id: '渐隐' } }, 'image')
    expect(animationWindow(short, 2, 30, 'in')).toEqual({ start: 0, count: 1 })
    expect(animationWindow(short, 2, 30, 'out')).toEqual({ start: 1, count: 1 })
    const repeat = resolveMediaAnimations({ combo: { id: '荡秋千', duration_ms: 1000 } }, 'video')
    expect(animationPreviewWindow(repeat, 80, 30, 'combo')).toEqual({ start: 0, count: 30 })
    expect(sampleMediaAnimation(repeat, 80, 30, 12)?.progress).toBe(sampleMediaAnimation(repeat, 80, 30, 42)?.progress)
    const once = resolveMediaAnimations({ combo: { id: '三分割', duration_ms: 1000 } }, 'video')
    expect(sampleMediaAnimation(once, 80, 30, 30)).toBeUndefined()
  })

  it('advertises the native-calibrated zoom separately and preserves its measured timing', async () => {
    const list = await client.callTool({ name: 'list_media_animations', arguments: { q: 'in:缩小' } })
    expect(list.structuredContent?.animations).toEqual([expect.objectContaining({
      id: 'in:缩小', reference_calibration: { source: 'vectcut_cloud', media: ['image', 'video'], duration_ms: 1000, fps: 30 },
      motion: expect.objectContaining({ from: 1.5, to: 1, easing: 'linear', fadeFraction: 0.2 })
    })])
    const selection = resolveMediaAnimations({ in: { id: '缩小' } }, 'video')
    expect(sampleMediaAnimation(selection, 90, 30, 6)?.boundaryProgress).toBeCloseTo(0.2)
    expect(sampleMediaAnimation(selection, 90, 30, 29)?.boundaryProgress).toBeCloseTo(29 / 30)
    expect(sampleMediaAnimation(selection, 90, 30, 30)).toBeUndefined()
  })

  it('distinguishes close and partial same-source entrance comparisons in the catalog', async () => {
    const cloudEntrances = MEDIA_ANIMATIONS.filter(effect => effect.category === 'in' && effect.cloud_render_supported)
    expect(cloudEntrances).toHaveLength(37)
    expect(cloudEntrances.every(effect => effect.reference_calibration?.media.includes('image') && effect.reference_calibration?.media.includes('video'))).toBe(true)
    expect(cloudEntrances.filter(effect => effect.reference_calibration?.sample_match === 'close')).toHaveLength(15)
    expect(cloudEntrances.filter(effect => effect.reference_calibration?.sample_match === 'partial')).toHaveLength(21)
    const list = await client.callTool({ name: 'list_media_animations', arguments: { q: 'in:放大' } })
    expect(list.structuredContent?.animations).toEqual([expect.objectContaining({
      id: 'in:放大', motion: { kind: 'reference' }, reference_calibration: expect.objectContaining({ sample_match: 'close' })
    })])
  })

  it('advertises list, preview and render and returns bundled rendered frames as a real JPEG', async () => {
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['list_media_animations', 'preview_media_animation', 'render_media_animation']))
    const list = await client.callTool({ name: 'list_media_animations', arguments: { category: 'in', q: '渐显' } })
    expect(list.isError).not.toBe(true)
    expect(JSON.stringify(list.structuredContent)).toContain('in:渐显')
    const preview = await client.callTool({ name: 'preview_media_animation', arguments: { animation_id: 'in:渐显' } })
    expect(preview.isError, JSON.stringify(preview.content).slice(0, 800)).not.toBe(true)
    const image = (preview.content as { type: string; data?: string; mimeType?: string }[]).find(item => item.type === 'image')
    expect(image?.mimeType).toBe('image/jpeg')
    const jpeg = Buffer.from(image!.data!, 'base64')
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 720, height: 405 })
    const tile = async (left: number, top: number) => sharp(await sharp(jpeg).extract({ left: left + 30, top: top + 25, width: 150, height: 85 }).toBuffer()).stats()
    const [start, end] = await Promise.all([tile(0, 0), tile(480, 270)])
    expect(end.channels[2].mean - start.channels[2].mean).toBeGreaterThan(30)
  })

  it('ships one real nine-frame preview for every selectable preset', async () => {
    const previews = path.join(resources, 'media-animation', 'previews')
    for (const effect of MEDIA_ANIMATIONS) {
      const file = path.join(previews, `${encodeURIComponent(effect.id)}.jpg`)
      expect(await sharp(file).metadata(), effect.id).toMatchObject({ width: 720, height: 405 })
    }
  })

  it.runIf(runLive)('renders a real video with an animated split, retains source audio and returns nine ordered frames', async () => {
    const source = path.join(workspace, 'tone.mp4')
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=420', '-t', '1.6', '-pix_fmt', 'yuv420p', source])
    const response = await client.callTool({ name: 'preview_media_animation', arguments: { animation_id: 'combo:三分割', source_path: source } }, undefined, { timeout: 180_000 })
    expect(response.isError, JSON.stringify(response.content).slice(0, 1200)).not.toBe(true)
    const result = response.structuredContent as { output_path: string; preview_image_path: string; keyframe_frames: number[]; source_has_audio: boolean }
    expect(result.source_has_audio).toBe(true)
    expect(result.keyframe_frames).toHaveLength(9)
    expect(result.keyframe_frames.every((frame, index, all) => index === 0 || frame > all[index - 1])).toBe(true)
    expect(await sharp(result.preview_image_path).metadata()).toMatchObject({ width: 888, height: 582 })
    const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', result.output_path, '-map', '0:a:0', '-ac', '1', '-f', 's16le', '-'])
    expect(pcm.length).toBeGreaterThan(10000)
    expect(pcm.some((byte) => byte !== 0)).toBe(true)
  })
})
