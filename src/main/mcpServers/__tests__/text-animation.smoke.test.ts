import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { TEXT_ANIMATIONS } from '../text-animations/catalog'
import type { TextAnimationRenderResult } from '../text-animations/runtime'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn() {} }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.join(process.cwd(), 'resources'), toAsarUnpackedPath: (value: string) => value }))
import TextAnimationServer from '../text-animation'

describe.runIf(process.env.TEXT_ANIMATION_SMOKE === '1')('Real MCP rendering', () => {
  let workspace: string
  let client: Client
  let server: TextAnimationServer
  beforeAll(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'text-animation-review-'))
    console.log('Render workspace', workspace)
    server = new TextAnimationServer(workspace)
    client = new Client({ name: 'text-animation-test', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(st)
    await client.connect(ct)
  })
  afterAll(async () => {
    await client?.close()
    await server?.mcpServer.close()
    if (workspace && !process.env.TEXT_ANIMATION_KEEP_SMOKE) await fs.rm(workspace, { recursive: true, force: true })
  })

  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 })
    expect(result.isError, JSON.stringify(result.content).slice(0, 3000)).not.toBe(true)
    return result.structuredContent!
  }
  it('lists searchable implemented effects and rejects retired IDs through MCP', async () => {
    const data = await call('list_text_animations', { q: '复古打字机' })
    expect(data.animation_count).toBe(2)
    expect((await call('list_text_animations', {})).animation_count).toBe(TEXT_ANIMATIONS.length)
    const retired = await client.callTool({ name: 'preview_text_animation', arguments: { animation_id: 'in-char-rise' } })
    expect(retired.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('尚未实现') })]))
  })
  it.concurrent.each(TEXT_ANIMATIONS)('renders $id and samples visible motion from the exported MP4', async preset => {
    const directional = preset.id === 'in-ref3' || preset.id === 'out-ref122'
    const duration = preset.category === 'loop'
      ? Math.max(1200, preset.duration_ms + 225)
      : Math.max(preset.category === 'out' ? 700 : 1200, preset.duration_ms + 300)
    const data = await call('preview_text_animation', {
      animation_id: preset.id, live_render: true, text: directional ? '周末出去玩开心' : preset.name_zh, width: directional ? 640 : 360,
      height: directional ? 360 : 640, fps: preset.id === 'decor-heartbeat-moment' ? 60 : 30, duration_ms: directional ? 3000 : duration,
      style: { font_size: directional ? 32 : 68, position_y: directional ? .80 : .5 }
    }) as TextAnimationRenderResult
    expect(data.keyframe_times_ms!.length).toBeGreaterThan(4)
    const { channels } = await sharp(data.poster_path!).metadata()
    expect(channels).toBeGreaterThanOrEqual(3)
    const tiles = await Promise.all(data.keyframe_times_ms!.map((_, i) =>
      sharp(data.poster_path!).extract({ left: i % 3 * 320, top: Math.floor(i / 3) * 240, width: 320, height: 240 }).raw().toBuffer()))
    expect(new Set(tiles.map(b => b.toString('base64'))).size).toBeGreaterThan(3)
    if (preset.id === 'in-ref97') {
      const hold = tiles.at(-1)!
      let whitePixels = 0
      for (let i = 0; i < hold.length; i += channels) if (hold[i] > 240) whitePixels += 1
      expect(whitePixels).toBeGreaterThan(2000)
    }
    await fs.copyFile(data.output_path, path.join(workspace, preset.id + '.mp4'))
  })

  it('keeps the loop-ref242 glyphs white and the colored flames above them', async () => {
    const data = await call('preview_text_animation', {
      animation_id: 'loop-ref242', text: '刚刚下雪了', width: 720, height: 1280,
      fps: 30, duration_ms: 2000, style: { font_size: 41.5, position_y: .4825 }
    }) as TextAnimationRenderResult
    const frameWidth = 256
    const frameHeight = 112
    const frameBytes = frameWidth * frameHeight * 3
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', data.output_path, '-vf',
      `crop=${frameWidth}:${frameHeight}:232:548,fps=5`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 2 * frameBytes * 10 })
    const flameFrames = new Set<string>()
    expect(pixels.length).toBe(frameBytes * 10)
    for (let from = 0; from < pixels.length; from += frameBytes) {
      let whiteGlyphPixels = 0
      let coloredFlamePixels = 0
      const flameEnd = from + 49 * frameWidth * 3
      for (let p = from; p < from + frameBytes; p += 3) {
        const low = Math.min(pixels[p], pixels[p + 1], pixels[p + 2])
        const high = Math.max(pixels[p], pixels[p + 1], pixels[p + 2])
        if (low > 235) whiteGlyphPixels += 1
        if (p < flameEnd && high > 100 && high - low > 65) coloredFlamePixels += 1
      }
      expect(whiteGlyphPixels).toBeGreaterThan(700)
      expect(coloredFlamePixels).toBeGreaterThan(100)
      flameFrames.add(pixels.subarray(from, flameEnd).toString('base64'))
    }
    expect(flameFrames.size).toBe(10)
    await fs.copyFile(data.output_path, path.join(workspace, 'colored-flame-reference.mp4'))
  })

  it.each([
    { in: 'in-ref14', loop: 'loop-wave', out: 'out-ref122' },
    { in: 'in-wipe-right', loop: 'loop-ref221', out: 'out-ref129' },
    { in: 'in-fly', loop: 'loop-ref250', out: 'out-ref123' },
    { in: 'in-ref120', loop: 'loop-ref230', out: 'out-ref173' },
    { in: 'in-ref18', loop: 'loop-rainbow-new-year', out: 'out-circle-scan' },
    { in: 'in-ref16', loop: 'loop-ref225', out: 'out-ref138' },
    { in: 'in-ref83', loop: 'loop-ref227', out: 'out-ghost-letters' },
    { in: 'in-ref64', loop: 'loop-ref226', out: 'out-shatter-ii' },
    { in: 'in-electric-ii', loop: 'loop-ref242', out: 'out-ref151' }
  ])('exports the same picture frames as preview for $in, $loop and $out', async animations => {
    const common = {
      text: '字幕预览\n验证导出', animations,
      width: 360, height: 240, fps: 24, duration_ms: 1800, style: { font_size: 48 }
    }
    const preview = await call('preview_text_animation', { ...common, live_render: true }) as TextAnimationRenderResult
    const output = await call('render_text_animation', { ...common, output_path: `parity-${animations.in}.mp4` }) as TextAnimationRenderResult
    const pixels = (file: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'])
    expect(pixels(preview.output_path).equals(pixels(output.output_path))).toBe(true)
  })

  it('composes short and multiline cues with overrides and preserves audible source audio', async () => {
    const source = path.join(workspace, 'source.mp4')
    if (process.env.TEXT_ANIMATION_TEST_VIDEO) await fs.copyFile(process.env.TEXT_ANIMATION_TEST_VIDEO, source)
    else execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=360x640:rate=30', '-f', 'lavfi', '-i',
      'sine=frequency=550', '-t', '6', '-c:v', 'libx264', '-c:a', 'aac', source])
    const data = await call('render_text_animation', {
      video_path: source, output_path: 'subtitle-demo.mp4', animations: { in: 'in-ref14', out: 'out-ref122' },
      style: { font_size: 40, position_y: .74, stroke_width: 2 },
      cues: [
        { text: '开剪', start_ms: 0, end_ms: 300 },
        { text: '剪开虾壳\n沿着背部慢慢剪', start_ms: 330, end_ms: 2670, animations: { out: 'out-ref177' } },
        { text: '把龙虾对半展开', start_ms: 2750, end_ms: 4850, animations: { in: 'decor-heartbeat-moment', loop: 'loop-wave', out: null } },
        { text: '准备上锅', start_ms: 4950, end_ms: 5950, animations: { in: 'in-ref3' } }
      ]
    }) as TextAnimationRenderResult
    expect(data.segments).toBe(4)
    const pcm = (file: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'])
    const sourceAudio = pcm(source), outputAudio = pcm(data.output_path)
    const count = Math.min(sourceAudio.length, outputAudio.length)
    let cross = 0, powerA = 0, powerB = 0
    for (let i = 0; i < count - 1; i += 2) {
      const a = sourceAudio.readInt16LE(i), b = outputAudio.readInt16LE(i)
      cross += a * b
      powerA += a * a
      powerB += b * b
    }
    expect(cross / Math.sqrt(powerA * powerB)).toBeGreaterThan(.95)
    expect(Math.abs(sourceAudio.length - outputAudio.length)).toBeLessThan(1600)
  })
})
