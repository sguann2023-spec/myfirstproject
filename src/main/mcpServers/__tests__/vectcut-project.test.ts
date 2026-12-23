import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ handlers: new Map<string, any>(), resources: '', sent: [] as [string, any][], instructions: '' }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }) } }))
vi.mock('@main/services/artifactIndex', () => ({ registerArtifact: (input: any) => ({ id: 'artifact-1', createdAt: 1, ...input }) }))
vi.mock('@main/services/WindowService', () => ({
  windowService: { getMainWindow: () => ({ webContents: { send: (channel: string, payload: any) => state.sent.push([channel, payload]) } }) }
}))
vi.mock('../vectcut-project/previewTab', () => ({
  isPreviewOpen: () => false,
  showPreviewTab: vi.fn(async () => ({ width: 960, height: 540 })),
  openProjectPreview: vi.fn(async () => ({ width: 960, height: 540 })),
  captureForegroundPreviewFrames: vi.fn(async () => undefined),
  recordForegroundPreview: vi.fn(async () => undefined)
}))
vi.mock('@main/utils', () => ({
  getResourcePath: () => state.resources,
  toAsarUnpackedPath: (value: string) => value
}))
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: class {
    server = { setRequestHandler: (schema: any, handler: any) => state.handlers.set(schema.shape.method.value, handler) }
    constructor(_info: any, options?: { instructions?: string }) { state.instructions = options?.instructions ?? '' }
  }
}))

import VectCutProjectServer from '../vectcut-project'
import { compileCodeLayer } from '../vectcut-project/codeLayer'
import { captureForegroundPreviewFrames, openProjectPreview, recordForegroundPreview, showPreviewTab } from '../vectcut-project/previewTab'
import * as render from '../vectcut-project/render'
import { ProjectStore } from '../vectcut-project/store'

const { buildProps, captureProjectFrames } = render
const resources = fileURLToPath(new URL('../../../../resources', import.meta.url))
const ffmpeg = path.join(resources, 'ffmpeg', process.platform, process.arch, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
const RED_CODE = `import { AbsoluteFill, useCurrentFrame, interpolate } from 'remotion';
export default function Red() {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{ backgroundColor: 'rgb(255,0,0)', opacity: interpolate(frame, [0, 30], [0, 1]) }} />;
}`
let root: string
let store: ProjectStore

const FONT_PROBE = `import { AbsoluteFill, continueRender, delayRender } from 'remotion';
import { useEffect, useState } from 'react';
import { loadFont } from '@remotion/google-fonts/Manrope';
const { fontFamily, waitUntilDone } = loadFont('normal', { weights: ['600'], subsets: ['latin'] });
export default function FontProbe() {
  const [handle] = useState(() => delayRender('font probe'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    waitUntilDone().then(async () => {
      setReady(true);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      continueRender(handle);
    });
  }, [handle]);
  const loaded = ready && [...document.fonts].some((face) => face.family.replace(/["']/g, '') === 'VectCutGoogleFont-Manrope' && face.status === 'loaded');
  return <AbsoluteFill style={{ backgroundColor: loaded ? 'rgb(0,255,0)' : 'rgb(255,0,0)', fontFamily }} />;
}`

const FONTSOURCE_PROBE = `import { AbsoluteFill, continueRender, delayRender } from 'remotion';
import { useEffect, useState } from 'react';
import '@fontsource/manrope/latin-800.css';
export default function FontsourceProbe() {
  const [handle] = useState(() => delayRender('fontsource probe'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const started = Date.now();
    const check = () => {
      const loaded = [...document.fonts].some((face) => face.family.replace(/["']/g, '') === 'Manrope' && face.status === 'loaded');
      if (loaded || Date.now() - started > 15000) {
        setReady(loaded);
        requestAnimationFrame(() => requestAnimationFrame(() => continueRender(handle)));
        return;
      }
      requestAnimationFrame(check);
    };
    check();
  }, [handle]);
  return <AbsoluteFill style={{ backgroundColor: ready ? 'rgb(0,255,0)' : 'rgb(255,0,0)' }} />;
}`

const call = async (name: string, args: Record<string, unknown> = {}) =>
  state.handlers.get('tools/call')({ params: { name, arguments: args } }, { signal: new AbortController().signal })
const data = (result: any) => JSON.parse(result.content[0].text)
const ok = async (name: string, args: Record<string, unknown> = {}) => {
  const result = await call(name, args)
  const payload = data(result)
  if (!payload.success) throw new Error(`${name} failed: ${payload.error}`)
  return payload.output
}
const expectNoPreviewOpen = () => {
  expect(showPreviewTab).not.toHaveBeenCalled()
  expect(openProjectPreview).not.toHaveBeenCalled()
}

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vectcut-project-')))
  state.resources = resources
  state.handlers.clear()
  state.sent.length = 0
  vi.mocked(showPreviewTab).mockClear()
  vi.mocked(openProjectPreview).mockClear()
  vi.mocked(captureForegroundPreviewFrames).mockReset()
  vi.mocked(recordForegroundPreview).mockReset()
  store = new ProjectStore(root)
  new VectCutProjectServer(root)
  await sharp({ create: { width: 320, height: 240, channels: 3, background: '#2244aa' } }).png().toFile(path.join(root, 'photo.png'))
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30:duration=2', '-pix_fmt', 'yuv420p', '-y', path.join(root, 'clip.mp4')])
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('vectcut-project 本地剪辑工程', () => {
  it('工具表覆盖核心编辑与预览', async () => {
    const { tools } = await state.handlers.get('tools/list')({ params: {} })
    const names = tools.map((tool: any) => tool.name)
    for (const name of ['create_project', 'query_project', 'capture_project_preview', 'list_project_fonts',
      'add_video', 'add_image', 'add_text', 'add_audio', 'add_subtitle', 'add_video_keyframe',
      'modify_text', 'remove_video', 'add_batch_text', 'add_code_layer', 'modify_code_layer', 'remove_code_layer',
      'add_caption_layer', 'modify_caption_layer', 'remove_caption_layer', 'set_media_animation',
      'add_text_animation_layer', 'modify_text_animation_layer', 'remove_text_animation_layer']) {
      expect(names).toContain(name)
    }
    expect(names).not.toContain('add_sticker')
  })

  it('有会话时创建和编辑也不开预览标签页，但可显式打开', async () => {
    new VectCutProjectServer(root, 'runtime-preview-owner')
    const project_id = 'manual-open'
    const projectPath = path.join(root, 'projects', project_id, 'project.json')
    const created = await ok('create_project', { project_id, width: 640, height: 360 })
    expect(created).not.toHaveProperty('preview')
    await ok('add_text', { project_id, text: '你好', start: 0, end: 1 })
    expectNoPreviewOpen()

    expect(await ok('open_project_preview', { project_id })).toMatchObject({
      project_id, path: projectPath, preview: { width: 960, height: 540 }, duration: 1
    })
    expect(openProjectPreview).toHaveBeenCalledExactlyOnceWith(projectPath, root, 'runtime-preview-owner')
  })

  it('编辑隐式默认工程也不开预览标签页', async () => {
    new VectCutProjectServer(root, 'runtime-preview-owner')
    await ok('add_text', { text: '你好', start: 0, end: 1 })
    expect((await store.load('default')).materials.texts).toHaveLength(1)
    expectNoPreviewOpen()
  })

  it('没有会话时不能显式打开预览标签页', async () => {
    await ok('create_project', { project_id: 'nosession', width: 640, height: 360 })
    const result = await call('open_project_preview', { project_id: 'nosession' })
    expect(result.isError).toBe(true)
    expect(data(result)).toMatchObject({ success: false, error: expect.stringContaining('需要会话上下文') })
    expectNoPreviewOpen()
  })

  it('有会话时把工程登记成产物，供产物面板打开预览', async () => {
    new VectCutProjectServer(root, 'runtime-project-owner')
    await ok('create_project', { project_id: 'artifacted', width: 640, height: 360, name: '产物工程' })
    await ok('add_text', { project_id: 'artifacted', text: '你好', start: 0, end: 1 })
    expect(state.sent.length).toBe(2)
    for (const [channel, payload] of state.sent) {
      expect(channel).toBe('app:artifact-registered')
      expect(payload).toMatchObject({
        type: 'project',
        runtimeSessionId: 'runtime-project-owner',
        projectId: 'artifacted',
        name: '产物工程',
        filePath: path.join(root, 'projects/artifacted/project.json'),
        workspaceRoot: root
      })
    }
  })

  it('没有会话时不登记产物', async () => {
    await ok('create_project', { project_id: 'anonymous', width: 640, height: 360 })
    expect(state.sent).toHaveLength(0)
  })

  it('媒体动画挂在原有图片片段上，支持局部更新和清除，并在非零起点实时绘制', async () => {
    await ok('create_project', { width: 320, height: 240, fps: 30 })
    const { material_id } = await ok('add_image', { image_url: 'photo.png', start: 1, end: 3 })
    const before = (await ok('query_project')).tracks[0].segments[0]
    await ok('set_media_animation', { material_id, animations: { in: { id: '渐显', duration_ms: 800 } } })
    await ok('set_media_animation', { material_id, animations: { out: { id: 'out:渐隐', duration_ms: 500 } } })
    const after = (await ok('query_project')).tracks[0].segments[0]
    expect(after).toEqual({ ...before, media_animations: { in: { id: 'in:渐显', duration_ms: 800 }, out: { id: 'out:渐隐', duration_ms: 500 } } })
    const [start, middle, exit] = await captureProjectFrames(await store.load('default'), [1, 2, 89 / 30 + 0.000001], root, new AbortController().signal)
    const maxBlue = async (png: Buffer) => (await sharp(png).stats()).channels[2].max
    expect(await maxBlue(start.png)).toBeLessThan(8)
    expect(await maxBlue(middle.png)).toBeGreaterThan(160)
    expect(await maxBlue(exit.png)).toBeLessThan(8)
    expect(data(await call('set_media_animation', { material_id, animations: { in: { id: 'out:渐隐' } } })).success).toBe(false)
    await ok('set_media_animation', { material_id, animations: null })
    expect((await ok('query_project')).tracks[0].segments[0]).toEqual(before)
  })

  it('媒体动画不改裁切、倍速、音量和关键帧，视频副本不叠加音轨', async () => {
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=500', '-t', '2', '-pix_fmt', 'yuv420p', path.join(root, 'tone.mp4')])
    await ok('create_project', { width: 320, height: 240, fps: 30 })
    const { material_id } = await ok('add_video', { video_url: 'tone.mp4', start: 0.3, end: 1.8, target_start: 0.3, speed: 1.25, volume: 0.4 })
    await ok('add_video_keyframe', { material_id, property_type: 'uniform_scale', time: 0.1, value: 1.1 })
    const before = (await ok('query_project')).tracks[0].segments[0]
    const plain = await ok('export_project_video', { output_path: 'plain.mp4' })
    await ok('set_media_animation', { material_id, animations: { combo: { id: 'combo:叠叠乐' } } })
    const after = (await ok('query_project')).tracks[0].segments[0]
    expect(after).toEqual({ ...before, media_animations: { combo: { id: 'combo:叠叠乐' } } })
    const animated = await ok('export_project_video', { output_path: 'animated.mp4' })
    const decode = (source: string, kind: string, format: string) => execFileSync(ffmpeg, ['-v', 'error', '-i', source, '-map', kind, '-f', format, '-'])
    expect(decode(plain.file, '0:v:0', 'framemd5').equals(decode(animated.file, '0:v:0', 'framemd5'))).toBe(false)
    expect(decode(plain.file, '0:a:0', 's16le').equals(decode(animated.file, '0:a:0', 's16le'))).toBe(true)
  })

  it('编辑只改写本地 project.json 并持久化', async () => {
    const created = await ok('create_project', { project_id: 'demo', width: 640, height: 360 })
    expect(created.path).toBe(path.join(root, 'projects/demo/project.json'))
    expect(fs.existsSync(created.path)).toBe(true)

    const video = await ok('add_video', { project_id: 'demo', video_url: 'clip.mp4', start: 0, end: 1 })
    const text = await ok('add_text', { project_id: 'demo', text: '你好，剪辑工程', start: 0, end: 1, font_size: 12 })
    const project = await store.load('demo')
    expect(project.duration).toBe(1_000_000)
    expect(project.materials.videos[0].id).toBe(video.material_id)
    expect(project.materials.texts[0].id).toBe(text.material_id)
    expect(JSON.parse(project.materials.texts[0].content).text).toBe('你好，剪辑工程')

    const queried = await ok('query_project', { project_id: 'demo' })
    expect(queried.duration).toBe(1)
    expect(queried.tracks.flatMap((track: any) => track.segments).map((segment: any) => segment.material_id))
      .toEqual(expect.arrayContaining([video.material_id, text.material_id]))
  })

  it('modify_text 保留未指定的样式，remove 回收素材', async () => {
    const text = await ok('add_text', { text: '原文', start: 0, end: 2, font_color: '#FF0000', font_size: 10 })
    await ok('modify_text', { material_id: text.material_id, text: '改后' })
    let project = await store.load('default')
    let material = project.materials.texts[0]
    expect(JSON.parse(material.content).text).toBe('改后')
    expect(JSON.parse(material.content).styles[0].fill.content.solid.color).toEqual([1, 0, 0])
    expect(material.font_size).toBe(10)

    await ok('remove_text', { material_id: text.material_id })
    project = await store.load('default')
    expect(project.materials.texts).toHaveLength(0)
    expect(project.tracks).toHaveLength(0)
    expect(project.duration).toBe(0)
  })

  it('关键帧按时间排序写入，px 位移换算成半画布比例', async () => {
    const video = await ok('add_video', { video_url: 'clip.mp4', start: 0, end: 2 })
    await ok('add_video_keyframe', {
      material_id: video.material_id,
      property_types: ['position_x_px', 'uniform_scale', 'uniform_scale'],
      times: [1, 0, 1],
      values: [108, 1, 1.5]
    })
    const project = await store.load('default')
    const segment = project.tracks[0].segments[0]
    for (const type of ['scale_x', 'scale_y']) {
      const scale = segment.common_keyframes.find((group) => group.property_type === type)!
      expect(scale.keyframe_list.map((frame) => frame.time_offset)).toEqual([0, 1_000_000])
      expect(scale.keyframe_list.map((frame) => frame.values[0])).toEqual([1, 1.5])
    }
    const position = segment.common_keyframes.find((group) => group.property_type === 'position_x')!
    expect(position.keyframe_list[0].values[0]).toBeCloseTo(108 / 540, 6)
  })

  it('同轨时间重叠自动换轨：后加的文字压在新轨道上', async () => {
    const first = await ok('add_text', { text: '你好vectcut', start: 0, end: 3 })
    const second = await ok('add_text', { text: 'hello,', start: 2, end: 2.5 })
    expect(second.track_name).not.toBe(first.track_name)
    const project = await store.load('default')
    const textTracks = project.tracks.filter((track) => track.type === 'text')
    expect(textTracks).toHaveLength(2)
    expect(textTracks[0].segments).toHaveLength(1)
    expect(textTracks[1].segments).toHaveLength(1)
    expect(textTracks[1].render_index).toBeGreaterThan(textTracks[0].render_index)
  })

  it('首尾相接的片段留在同一条轨道', async () => {
    await ok('add_video', { video_url: 'clip.mp4', start: 0, end: 1 })
    const second = await ok('add_video', { video_url: 'clip.mp4', start: 0, end: 1, target_start: 1 })
    expect(second.track_name).toBe('video_main')
    const project = await store.load('default')
    expect(project.tracks.filter((track) => track.type === 'video')).toHaveLength(1)
    expect(project.tracks[0].segments).toHaveLength(2)
  })

  it('显式指定的轨道重叠时报错，不静默叠在一起', async () => {
    await ok('add_text', { text: '甲', start: 0, end: 3 })
    const payload = data(await call('add_text', { text: '乙', start: 2, end: 2.5, track_name: 'text_main' }))
    expect(payload.success).toBe(false)
    expect(payload.error).toContain('重叠')
  })

  it('modify_text 改时间改出重叠时自动换轨', async () => {
    const first = await ok('add_text', { text: '甲', start: 0, end: 1 })
    const second = await ok('add_text', { text: '乙', start: 2, end: 3 })
    const moved = await ok('modify_text', { material_id: second.material_id, start: 0.5, end: 0.8 })
    expect(moved.track_name).not.toBe(first.track_name)
    const project = await store.load('default')
    for (const track of project.tracks) {
      const ranges = track.segments.map((segment) => [segment.target_timerange.start, segment.target_timerange.start + segment.target_timerange.duration])
      for (let index = 1; index < ranges.length; index++) expect(ranges[index][0]).toBeGreaterThanOrEqual(ranges[index - 1][1])
    }
  })

  it('代码图层live渲染：预览帧里是代码画出来的画面，不是先合成的视频', async () => {
    await ok('create_project', { project_id: 'code', width: 320, height: 240 })
    const layer = await ok('add_code_layer', {
      project_id: 'code',
      name: '红色动效',
      code: RED_CODE,
      start: 0,
      end: 2
    })
    expect(layer.track_name).toBe('code_main')
    const project = await store.load('code')
    expect(project.materials.codes).toHaveLength(1)
    expect(project.tracks.find((track) => track.type === 'code')!.render_index).toBeGreaterThan(15000)
    const [frame] = await captureProjectFrames(project, [1], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let red = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 200 && pixels[index + 1] < 60 && pixels[index + 2] < 60) red++
    }
    expect(red).toBeGreaterThan(320 * 240 * 0.9)
  }, 180_000)

  it('代码图层编译失败直接报错，不留下坏工程', async () => {
    const payload = data(await call('add_code_layer', { code: 'export default function ( {', start: 0, end: 1 }))
    expect(payload.success).toBe(false)
    expect(payload.error).toContain('编译失败')
    const project = await store.load('default')
    expect(project.materials.codes).toHaveLength(0)
    expect(project.tracks).toHaveLength(0)
  })

  it('代码图层只允许桥接内的 import，外部依赖报错', async () => {
    const payload = data(await call('add_code_layer', { code: "import lodash from 'lodash'; export default () => lodash.camelCase('a b');", start: 0, end: 1 }))
    expect(payload.success).toBe(false)
    expect(payload.error).toContain('lodash')
  })

  it('代码图层写死素材路径直接编译失败，不等导出时才 404', async () => {
    const payload = data(await call('add_code_layer', {
      code: "import { OffthreadVideo } from 'remotion';\nexport default function () { return <OffthreadVideo src=\"assets/cutout.webm\" /> }",
      start: 0,
      end: 1
    }))
    expect(payload.success).toBe(false)
    expect(payload.error).toContain('asset(')
    expect((await store.load('default')).materials.codes).toHaveLength(0)
  })

  it('code_file 与 assets：不用内联源码，素材登记后用 asset() 取 URL', async () => {
    fs.mkdirSync(path.join(root, 'layers'))
    fs.writeFileSync(path.join(root, 'layers', 'Sticker.tsx'), `import { AbsoluteFill, Img } from 'remotion';
import { asset } from 'vectcut';
export default function Sticker() { return <AbsoluteFill><Img src={asset('photo.png')} /></AbsoluteFill> }`)
    await ok('add_code_layer', { code_file: 'layers/Sticker.tsx', assets: ['photo.png'], start: 0, end: 1 })
    const project = await store.load('default')
    expect(project.materials.codes[0].code).toContain("asset('photo.png')")
    expect(project.materials.codes[0].assets).toEqual(['photo.png'])
    const { props, files } = await buildProps(project, { workspaceRoot: root })
    expect(files[props.layerAssets['photo.png']]).toBe(path.join(root, 'photo.png'))
    const both = data(await call('add_code_layer', { code: RED_CODE, code_file: 'layers/Sticker.tsx', start: 0, end: 1 }))
    expect(both.success).toBe(false)
    const missing = data(await call('add_code_layer', { code: RED_CODE, assets: ['nope.png'], start: 0, end: 1 }))
    expect(missing.success).toBe(false)
    expect(missing.error).toContain('不存在')
  })

  it('同一段代码挂到不同图层各自编译，缓存不串全局名', async () => {
    const code = `import { AbsoluteFill } from 'remotion';
export default function Sticker() { return <AbsoluteFill /> }`
    const first = await compileCodeLayer(code, 'code-aaa', root)
    const second = await compileCodeLayer(code, 'code-bbb', root)
    expect(first).not.toBe(second)
    expect(fs.readFileSync(first, 'utf8')).toContain('__vectcutCode_code_aaa')
    expect(fs.readFileSync(second, 'utf8')).toContain('__vectcutCode_code_bbb')
    expect(await compileCodeLayer(code, 'code-aaa', root)).toBe(first)
  })

  it('直接引用工作区外的原始素材，拒绝远程 URL', async () => {
    const outside = path.join(os.tmpdir(), 'vectcut-project-outside.png')
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000000' } }).png().toFile(outside)
    try {
      await ok('add_image', { image_url: outside, end: 1 })
      expect(fs.readFileSync(outside).length).toBeGreaterThan(0)
      expect(data(await call('add_video', { video_url: 'https://example.com/a.mp4' })).success).toBe(false)
    } finally {
      fs.rmSync(outside, { force: true })
    }
  })

  it('srt 字幕按时间轴落成多个文本片段', async () => {
    fs.writeFileSync(path.join(root, 'lines.srt'), '1\n00:00:00,000 --> 00:00:01,000\n第一句\n\n2\n00:00:01,000 --> 00:00:02,500\n第二句\n')
    await ok('add_video', { video_url: 'clip.mp4', start: 0, end: 2 })
    const output = await ok('add_subtitle', { srt: 'lines.srt' })
    expect(output.material_ids).toHaveLength(2)
    const project = await store.load('default')
    const texts = project.tracks.find((track) => track.type === 'text')!.segments
    expect(texts.map((segment) => segment.target_timerange.start)).toEqual([0, 1_000_000])
    expect(texts[1].target_timerange.duration).toBe(1_500_000)
  })

  it('后加的同类轨道压在上方，文字永远在画面之上', async () => {
    await ok('create_project', { project_id: 'layer', width: 64, height: 64 })
    await ok('add_video', { project_id: 'layer', video_url: 'clip.mp4', start: 0, end: 1 })
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ff0000' } }).png().toFile(path.join(root, 'red.png'))
    await ok('add_image', { project_id: 'layer', image_url: 'red.png', start: 0, end: 1 })
    const project = await store.load('layer')
    const [videoTrack, imageTrack] = project.tracks
    expect(videoTrack.name).toBe('video_main')
    expect(imageTrack.name).toBe('image_main')
    expect(imageTrack.render_index).toBe(videoTrack.render_index)
    expect(project.materials.videos.find((item) => item.type === 'photo')).toMatchObject({ width: 64, height: 64 })

    const [frame] = await captureProjectFrames(project, [0.5], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let red = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 200 && pixels[index + 1] < 60 && pixels[index + 2] < 60) red++
    }
    expect(red).toBeGreaterThan(64 * 64 * 0.9)
  }, 180_000)

  it('截图没有可用的前台标签页时返回真实离屏 JPEG 画面', async () => {
    await ok('create_project', { project_id: 'shot', width: 320, height: 240 })
    await ok('add_video', { project_id: 'shot', video_url: 'clip.mp4', start: 0, end: 2 })
    await ok('add_text', { project_id: 'shot', text: '预览验证', start: 0, end: 2, font_size: 14, font_color: '#FFDD00' })
    const result = await call('capture_project_preview', { project_id: 'shot', times: [0.5, 1.5] })
    expect(captureForegroundPreviewFrames).toHaveBeenCalledExactlyOnceWith(store.projectPath('shot'), [0.5, 1.5], expect.any(AbortSignal))
    expect(data(result)).toMatchObject({ success: true, output: { project_id: 'shot', source: 'offscreen' } })
    const frames = data(result).output.frames
    expect(frames.map((frame: { time: number }) => frame.time)).toEqual([0.5, 1.5])
    const images = result.content.slice(1)
    expect(images).toHaveLength(2)
    for (const [index, image] of images.entries()) {
      expect(image).toMatchObject({ type: 'image', mimeType: 'image/jpeg' })
      const jpeg = Buffer.from(image.data, 'base64')
      expect(jpeg.length).toBe(frames[index].bytes)
      expect(await sharp(jpeg).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 240 })
      const { data: pixels, info } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      let lit = 0
      for (let index = 0; index < pixels.length; index += info.channels) {
        if (pixels[index] > 200 && pixels[index + 1] > 150 && pixels[index + 2] < 120) lit++
      }
      expect(lit).toBeGreaterThan(200)
    }
    expectNoPreviewOpen()
    expect(fs.readdirSync(root).filter((name) => name.startsWith('.vectcut-project-'))).toHaveLength(0)
  }, 180_000)

  it('相接片段的切点不黑屏也不重叠：帧窗口按绝对边界取整', async () => {
    for (const [name, color] of [['red.mp4', '0xFF0000'], ['green.mp4', '0x00FF00']] as const) {
      execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=30:d=2`, '-pix_fmt', 'yuv420p', '-y', path.join(root, name)])
    }
    await ok('create_project', { project_id: 'join', width: 320, height: 240 })
    // 两段各 10.401 帧：起点和时长单独取整都是 10 帧，按绝对边界取整则是 10..21 和 21..31。
    await ok('add_batch_video', {
      project_id: 'join',
      video_urls: ['red.mp4', 'green.mp4'],
      starts: [0, 0], ends: [0.3467, 0.3467], durations: [0.3467, 0.3467],
      target_starts: [0.3467, 0.6934], target_ends: [0.6934, 1.0401]
    })
    const project = await store.load('join')
    const frames = await captureProjectFrames(project, [19.5 / 30, 20.5 / 30, 21.5 / 30], root, new AbortController().signal)
    const dominant = async (png: Buffer) => {
      const { data: pixels, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      let red = 0, green = 0, black = 0
      for (let index = 0; index < pixels.length; index += info.channels) {
        const [r, g, b] = [pixels[index], pixels[index + 1], pixels[index + 2]]
        if (r > 180 && g < 90 && b < 90) red++
        else if (g > 180 && r < 90 && b < 90) green++
        else if (r < 40 && g < 40 && b < 40) black++
      }
      return { red, green, black, total: pixels.length / info.channels }
    }
    const [last, join, first] = await Promise.all(frames.map((frame) => dominant(frame.png)))
    // 第 20 帧旧算法下没人画，只剩黑底；现在必须由前一段接着画。
    expect(join.black / join.total).toBeLessThan(0.02)
    expect(join.red / join.total).toBeGreaterThan(0.9)
    expect(last.red / last.total).toBeGreaterThan(0.9)
    expect(first.green / first.total).toBeGreaterThan(0.9)
  }, 180_000)

  it('预览标签页工具已声明：打开、截图、录屏、操控、导出', async () => {
    const { tools } = await state.handlers.get('tools/list')({ params: {} })
    const byName = new Map(tools.map((tool: any) => [tool.name, tool]))
    for (const name of ['open_project_preview', 'capture_project_preview', 'record_project_preview', 'control_project_preview', 'export_project_video']) {
      expect(byName.has(name)).toBe(true)
    }
    expect(byName.get('record_project_preview').inputSchema.properties.output_path).toBeTruthy()
    expect(byName.get('export_project_video').inputSchema.properties.output_path).toBeTruthy()
    expect(byName.get('capture_project_preview').description).toContain('preview tab')
    expect(byName.get('record_project_preview').description).toContain('export_project_video')
    expect(byName.get('export_project_video').description).toContain('never substitute a recording')
    expect(byName.get('export_project_video').description).toContain('runs once at the very end')
    expect(byName.get('control_project_preview').inputSchema.properties.action.enum).toEqual(['play', 'pause', 'seek', 'rate', 'volume', 'state'])
    expect(byName.get('capture_project_preview').description).toContain('record_project_preview')
  })

  it('截图优先返回前台标签页画面，默认采样时间线中点', async () => {
    await ok('add_image', { image_url: 'photo.png', end: 2 })
    const jpeg = await sharp(path.join(root, 'photo.png')).jpeg().toBuffer()
    vi.mocked(captureForegroundPreviewFrames).mockResolvedValueOnce([{ time: 1, jpeg }])
    const offscreen = vi.spyOn(render, 'captureProjectFrames')

    const result = await call('capture_project_preview')
    expect(captureForegroundPreviewFrames).toHaveBeenCalledExactlyOnceWith(store.projectPath('default'), [1], expect.any(AbortSignal))
    expect(data(result)).toMatchObject({ success: true, output: { source: 'window', frames: [{ time: 1, bytes: jpeg.length }] } })
    expect(result.content.slice(1)).toEqual([{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }])
    expect(offscreen).not.toHaveBeenCalled()
    expectNoPreviewOpen()
  })

  it('截图在选取来源前拒绝空时间线、越界时间和过多帧', async () => {
    let result = await call('capture_project_preview')
    expect(data(result)).toMatchObject({ success: false, error: expect.stringContaining('时间线为空') })
    await ok('add_image', { image_url: 'photo.png', end: 2 })
    for (const time of [-0.1, 2, Infinity]) {
      result = await call('capture_project_preview', { time })
      expect(data(result)).toMatchObject({ success: false, error: expect.stringContaining('采样时间必须在') })
    }
    result = await call('capture_project_preview', { times: Array(13).fill(0) })
    expect(data(result)).toMatchObject({ success: false, error: expect.stringContaining('最多采样 12 帧') })
    expect(captureForegroundPreviewFrames).not.toHaveBeenCalled()
    expectNoPreviewOpen()
  })

  it('录制优先使用前台标签页，默认只取三秒且不超过时间线结尾', async () => {
    await ok('create_project', { fps: 24 })
    await ok('add_image', { image_url: 'photo.png', end: 12 })
    const offscreen = vi.spyOn(render, 'renderProjectPreviewClip')
    const output_path = 'previews/window.mp4'
    const file = path.join(root, output_path)
    const projectPath = store.projectPath('default')
    for (const [args, from, to, fps, rate] of [
      [{}, 0, 3, 24, 1],
      [{ from: 11 }, 11, 12, 24, 1],
      [{ from: 0.5, to: 11.5, fps: 15, rate: 2 }, 0.5, 11.5, 15, 2]
    ] as const) {
      const recording = { file, bytes: 123, from, to, rate }
      vi.mocked(recordForegroundPreview).mockResolvedValueOnce(recording)
      expect(await ok('record_project_preview', { ...args, output_path })).toMatchObject({ ...recording, fps, source: 'window' })
      expect(recordForegroundPreview).toHaveBeenLastCalledWith(projectPath, root, { from, to, fps, rate, outputPath: file }, expect.any(AbortSignal))
    }
    expect(recordForegroundPreview).toHaveBeenCalledTimes(3)
    expect(offscreen).not.toHaveBeenCalled()
    expectNoPreviewOpen()
  })

  it('录制在选取来源前校验范围、帧率、速度和输出路径', async () => {
    const empty = await call('record_project_preview')
    expect(data(empty)).toMatchObject({ success: false, error: expect.stringContaining('时间线为空') })
    await ok('add_image', { image_url: 'photo.png', end: 12 })
    for (const [args, message] of [
      [{ from: -1 }, '录屏区间'],
      [{ from: 3, to: 3 }, '录屏区间'],
      [{ to: 13 }, '录屏区间'],
      [{ to: Infinity }, '录屏区间'],
      [{ fps: 1.5 }, 'fps'],
      [{ rate: 0 }, 'rate'],
      [{ output_path: '../outside.mp4' }, /工作区|workspace/i],
      [{ output_path: 'preview.mov' }, '.mp4'],
      [{ output_path: 'clip.mp4' }, '已存在']
    ] as const) {
      const result = await call('record_project_preview', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(data(result).error).toMatch(message)
    }
    expect(recordForegroundPreview).not.toHaveBeenCalled()
    expectNoPreviewOpen()
  })

  it('离屏录制拒绝超过十秒的有效时间线区间', async () => {
    await ok('add_image', { image_url: 'photo.png', end: 12 })
    const output_path = 'previews/long.mp4'
    const result = await call('record_project_preview', { from: 0, to: 11, output_path })
    expect(result.isError).toBe(true)
    expect(data(result)).toMatchObject({ success: false, error: expect.stringContaining('离屏预览最多 10 秒') })
    expect(recordForegroundPreview).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(path.join(root, output_path))).toBe(false)
    expectNoPreviewOpen()
  })

  it('前台截图或录制抛错时直接报告错误，不回退到离屏渲染', async () => {
    await ok('add_image', { image_url: 'photo.png', end: 2 })
    const offscreenCapture = vi.spyOn(render, 'captureProjectFrames')
    const offscreenRecord = vi.spyOn(render, 'renderProjectPreviewClip')
    vi.mocked(captureForegroundPreviewFrames).mockRejectedValueOnce(new Error('foreground capture failed'))
    vi.mocked(recordForegroundPreview).mockRejectedValueOnce(new Error('foreground recording failed'))

    const capture = await call('capture_project_preview')
    const record = await call('record_project_preview', { output_path: 'previews/failed.mp4' })
    expect(capture.isError).toBe(true)
    expect(record.isError).toBe(true)
    expect(data(capture)).toMatchObject({ success: false, error: 'foreground capture failed' })
    expect(data(record)).toMatchObject({ success: false, error: 'foreground recording failed' })
    expect(offscreenCapture).not.toHaveBeenCalled()
    expect(offscreenRecord).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(root, 'previews/failed.mp4'))).toBe(false)
    expectNoPreviewOpen()
  })

  it('离屏录制只输出所选区间，画面切点与项目音频同步', async () => {
    const width = 64, height = 48, fps = 10
    await ok('create_project', { width, height, fps })
    await ok('add_image', { image_url: 'photo.png', end: 0.5 })
    for (const [filename, background, start, end] of [
      ['red.png', '#ff0000', 0.5, 1],
      ['green.png', '#00ff00', 1, 1.5]
    ] as const) {
      await sharp({ create: { width, height, channels: 3, background } }).png().toFile(path.join(root, filename))
      await ok('add_image', { image_url: filename, start, end })
    }
    await ok('add_image', { image_url: 'photo.png', start: 1.5, end: 2 })
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', path.join(root, 'tone.wav')])
    await ok('add_audio', { audio_url: 'tone.wav', target_start: 1 })

    const output_path = 'previews/slice.mp4'
    const file = path.join(root, output_path)
    const recorded = await ok('record_project_preview', { from: 0.5, to: 1.5, output_path })
    expect(recorded).toMatchObject({ file, source: 'offscreen', from: 0.5, to: 1.5, fps, rate: 1, width, height, duration: 1 })
    expect(recorded.bytes).toBe(fs.statSync(file).size)
    expect(recordForegroundPreview).toHaveBeenCalledExactlyOnceWith(store.projectPath('default'), root,
      { from: 0.5, to: 1.5, fps, rate: 1, outputPath: file }, expect.any(AbortSignal))
    expectNoPreviewOpen()

    const decode = (...options: string[]) => execFileSync(ffmpeg, ['-v', 'error', '-i', file, ...options, '-'])
    const rgb = decode('-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo')
    const frameBytes = width * height * 3
    expect(rgb.length).toBe(fps * frameBytes)
    for (let i = 0; i < fps; i++) {
      const center = i * frameBytes + (width * (height / 2) + width / 2) * 3
      const [red, green, blue] = rgb.subarray(center, center + 3)
      const [dominant, other] = i < fps / 2 ? [red, green] : [green, red]
      expect(dominant, `frame ${i}`).toBeGreaterThan(200)
      expect(Math.max(other, blue), `frame ${i}`).toBeLessThan(32)
    }

    const sampleRate = 8000
    const pcm = decode('-map', '0:a:0', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le')
    const peak = (from: number, to: number) => {
      let max = 0
      for (let i = from * sampleRate; i < to * sampleRate; i++) max = Math.max(max, Math.abs(pcm.readInt16LE(i * 2)))
      return max
    }
    // Stay clear of the cut itself to allow for AAC encoder padding.
    expect(peak(0.1, 0.4)).toBeLessThan(256)
    expect(peak(0.6, 0.9)).toBeGreaterThan(500)
  }, 180_000)

  it('服务器总纲只声明一次，不在每个工具描述里重复', async () => {
    const { tools } = await state.handlers.get('tools/list')({ params: {} })
    expect(state.instructions).toContain('never an MP4 first')
    for (const tool of tools) expect(tool.description).not.toContain('never an MP4 first')
  })

  it('工具目录纯英文：描述与总纲都不含中文，BM25 搜索才只匹配一种语言', async () => {
    const { tools } = await state.handlers.get('tools/list')({ params: {} })
    const cjk = /[\u4e00-\u9fff]/
    expect(cjk.test(state.instructions)).toBe(false)
    for (const tool of tools) expect(cjk.test(String(tool.description)), tool.name).toBe(false)
  })

  it('导出成片：离屏渲染整条时间线，拒绝覆盖已有文件', async () => {
    await ok('create_project', { project_id: 'export', width: 320, height: 240 })
    await ok('add_video', { project_id: 'export', video_url: 'clip.mp4', start: 0, end: 2 })
    const exported = await ok('export_project_video', { project_id: 'export', output_path: 'exports/final.mp4' })
    expect(exported.file).toBe(path.join(root, 'exports/final.mp4'))
    expect(exported.width).toBe(320)
    expect(exported.height).toBe(240)
    expect(exported.duration).toBeCloseTo(2, 1)
    expect(fs.statSync(exported.file).size).toBe(exported.bytes)
    expect(exported.bytes).toBeGreaterThan(1000)
    expect(fs.readdirSync(root).filter((name) => name.startsWith('.vectcut-export-'))).toHaveLength(0)
    const again = data(await call('export_project_video', { project_id: 'export', output_path: 'exports/final.mp4' }))
    expect(again.success).toBe(false)
    expect(again.error).toContain('已存在')
  }, 180_000)

  it('字幕动画图层：模板、样式和逐句时间都留在工程里，改起来只动这一条素材', async () => {
    await ok('create_project', { project_id: 'caption', width: 320, height: 240 })
    const layer = await ok('add_caption_layer', {
      project_id: 'caption',
      template_id: 'word-highlight',
      captions: [
        { text: '第一句', start_ms: 0, end_ms: 1000 },
        { text: '第二句', start_ms: 1000, end_ms: 2000 }
      ],
      style: { color: '#FFFF00', font_size: 48 }
    })
    expect(layer.track_name).toBe('caption_main')
    let project = await store.load('caption')
    const material = project.materials.captions[0]
    expect(material.id).toBe(layer.material_id)
    expect(material.template_id).toBe('word-highlight')
    expect(material.style.color).toBe('#FFFF00')
    expect(material.cues.map((cue) => cue.text)).toEqual(['第一句', '第二句'])
    expect(project.tracks.find((track) => track.type === 'caption')!.render_index).toBeGreaterThan(15000)
    expect(project.duration).toBe(2_000_000)

    const { props, files } = await buildProps(project, { workspaceRoot: root })
    expect(props.captions[layer.material_id].pages.length).toBeGreaterThan(0)
    expect(files[props.captionFonts['noto-sans-cjk-sc']]).toContain('NotoSansCJKsc-Regular.otf')

    // 快速修改：换模板、改样式、改时间都只重写这条素材，material_id 不变。
    const modified = await ok('modify_caption_layer', {
      project_id: 'caption',
      material_id: layer.material_id,
      template_id: 'karaoke',
      style: { color: '#00FF00' },
      end: 3
    })
    expect(modified.material_id).toBe(layer.material_id)
    project = await store.load('caption')
    expect(project.materials.captions[0].template_id).toBe('karaoke')
    expect(project.materials.captions[0].style.color).toBe('#00FF00')
    // 换模板按新模板默认样式重算，只保留这次显式传入的覆盖项。
    expect(project.materials.captions[0].style.font_size).toBe(64)
    expect(project.duration).toBe(3_000_000)

    await ok('remove_caption_layer', { project_id: 'caption', material_id: layer.material_id })
    project = await store.load('caption')
    expect(project.materials.captions).toHaveLength(0)
    expect(project.tracks).toHaveLength(0)
  })

  it('字幕动画图层：非零起点改时间、换文案、挪起点都按秒换算，不把毫秒当微秒', async () => {
    await ok('create_project', { project_id: 'caption-shift', width: 320, height: 240 })
    const layer = await ok('add_caption_layer', {
      project_id: 'caption-shift',
      template_id: 'word-highlight',
      start: 2,
      captions: [{ text: '第一句', start_ms: 2000, end_ms: 4000 }]
    })
    let project = await store.load('caption-shift')
    const segment = () => project.tracks[0].segments[0].target_timerange
    expect(segment()).toEqual({ start: 2_000_000, duration: 2_000_000 })

    // 只改 end：起点保持 2 秒，时长按秒算。
    await ok('modify_caption_layer', { project_id: 'caption-shift', material_id: layer.material_id, end: 5 })
    project = await store.load('caption-shift')
    expect(segment()).toEqual({ start: 2_000_000, duration: 3_000_000 })
    expect(project.duration).toBe(5_000_000)

    // 只换文案：时间线上的绝对时间换算成相对图层起点，不该报「早于图层起点」。
    await ok('modify_caption_layer', {
      project_id: 'caption-shift',
      material_id: layer.material_id,
      captions: [{ text: '换一句', start_ms: 2500, end_ms: 4500 }]
    })
    project = await store.load('caption-shift')
    expect(project.materials.captions[0].cues).toEqual([{ text: '换一句', start_ms: 500, end_ms: 2500 }])
    expect(segment()).toEqual({ start: 2_000_000, duration: 2_500_000 })

    // 挪起点：整层平移，字幕相对时间不动。
    await ok('modify_caption_layer', { project_id: 'caption-shift', material_id: layer.material_id, start: 1 })
    project = await store.load('caption-shift')
    expect(segment()).toEqual({ start: 1_000_000, duration: 2_500_000 })
    expect(project.materials.captions[0].cues).toEqual([{ text: '换一句', start_ms: 500, end_ms: 2500 }])
  })

  it('字幕动画图层：非法模板、越界样式和缺来源直接报错', async () => {
    const badTemplate = data(await call('add_caption_layer', { template_id: 'nope', text: '你好', end_ms: 1000 }))
    expect(badTemplate.success).toBe(false)
    expect(badTemplate.error).toContain('template_id')
    const badStyle = data(await call('add_caption_layer', { template_id: 'word-highlight', text: '你好', end_ms: 1000, style: { color: 'red' } }))
    expect(badStyle.success).toBe(false)
    const noSource = data(await call('add_caption_layer', { template_id: 'word-highlight' }))
    expect(noSource.success).toBe(false)
    expect(noSource.error).toContain('captions')
    expect((await store.load('default')).materials.captions ?? []).toHaveLength(0)
  })

  it('字幕动画图层：识别 transcript 直接当来源，逐词时间原样落库', async () => {
    await ok('create_project', { project_id: 'caption-transcript', width: 320, height: 240 })
    const transcript = {
      words: [
        { i: 0, text: '你好', start: 0, end: 300, punct_after: '，', space_before: false },
        { i: 1, text: '世界', start: 320, end: 700, punct_after: '。', space_before: false }
      ],
      utterances: [{ i: 0, start: 0, end: 700, text: '你好，世界。', word_from: 0, word_to: 1 }]
    }
    const layer = await ok('add_caption_layer', { project_id: 'caption-transcript', template_id: 'word-highlight', transcript })
    expect(layer.warnings ?? []).toEqual([])
    let project = await store.load('caption-transcript')
    expect(project.materials.captions[0].cues).toEqual([{
      text: '你好，世界。', start_ms: 0, end_ms: 700,
      words: [{ text: '你好，', start_ms: 0, end_ms: 300 }, { text: '世界。', start_ms: 320, end_ms: 700 }]
    }])

    // sre_*.json 工件路径同样直接吃，transcript 在顶层。
    fs.writeFileSync(path.join(root, 'sre_demo.json'), JSON.stringify({ success: true, transcript }))
    await ok('modify_caption_layer', { project_id: 'caption-transcript', material_id: layer.material_id, transcript: 'sre_demo.json' })
    project = await store.load('caption-transcript')
    expect(project.materials.captions[0].cues[0].words).toHaveLength(2)

    const bad = data(await call('add_caption_layer', { project_id: 'caption-transcript', template_id: 'word-highlight', transcript: { words: [] } }))
    expect(bad.success).toBe(false)
  })

  it('字幕动画图层：无标点识别词直接生成字幕，保留英文词间空格和高亮时间', async () => {
    const words = [
      { text: "Don't", start: 0, end: 300, punct_after: '', space_before: false },
      { text: 'stop', start: 320, end: 700, punct_after: '', space_before: true }
    ]
    await ok('add_caption_layer', {
      template_id: 'word-highlight',
      transcript: { words, utterances: [{ word_from: 0, word_to: 1 }] }
    })
    expect((await store.load('default')).materials.captions[0].cues).toEqual([{
      text: "Don't stop", start_ms: 0, end_ms: 700,
      words: [{ text: "Don't", start_ms: 0, end_ms: 300 }, { text: ' stop', start_ms: 320, end_ms: 700 }]
    }])
  })

  it('字幕动画图层live渲染：预览帧里是模板直接画的字，不是先烧好的视频', async () => {
    await ok('create_project', { project_id: 'caption-live', width: 320, height: 240 })
    const layer = await ok('add_caption_layer', {
      project_id: 'caption-live',
      template_id: 'word-highlight',
      captions: [{ text: 'HELLO', start_ms: 0, end_ms: 2000 }],
      style: { color: '#FFFF00', highlight_color: '#FFFF00', font_size: 64, position: 'center' }
    })
    const project = await store.load('caption-live')
    expect(project.materials.videos).toHaveLength(0)
    const [frame] = await captureProjectFrames(project, [1], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let yellow = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 200 && pixels[index + 1] > 200 && pixels[index + 2] < 120) yellow++
    }
    expect(yellow).toBeGreaterThan(100)
    // 改样式后同一 material_id 重新出图，颜色跟着变，证明是现场绘制。
    await ok('modify_caption_layer', { project_id: 'caption-live', material_id: layer.material_id, style: { color: '#FF0000', highlight_color: '#FF0000' } })
    const [changed] = await captureProjectFrames(await store.load('caption-live'), [1], root, new AbortController().signal)
    const next = await sharp(changed.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let red = 0
    for (let index = 0; index < next.data.length; index += next.info.channels) {
      if (next.data[index] > 200 && next.data[index + 1] < 80 && next.data[index + 2] < 80) red++
    }
    expect(red).toBeGreaterThan(100)
  }, 180_000)

  it('文字动画图层：动画、样式和逐句时间都留在工程里，改起来只动这一条素材', async () => {
    await ok('create_project', { project_id: 'text-animation', width: 320, height: 240 })
    const layer = await ok('add_text_animation_layer', {
      project_id: 'text-animation',
      animations: { in: 'in-ref14', loop: 'loop-wave' },
      cues: [
        { text: '第一句', start_ms: 0, end_ms: 1000 },
        { text: '第二句', start_ms: 1000, end_ms: 2000, animations: { out: 'out-ref122' } }
      ],
      style: { color: '#FFFF00', font_size: 48 }
    })
    expect(layer.track_name).toBe('text_animation_main')
    let project = await store.load('text-animation')
    const material = project.materials.textAnimations[0]
    expect(material.id).toBe(layer.material_id)
    expect(material.animations).toEqual({ in: 'in-ref14', loop: 'loop-wave' })
    expect(material.style.color).toBe('#FFFF00')
    expect(material.cues.map((cue) => cue.text)).toEqual(['第一句', '第二句'])
    expect(material.cues[1].animations).toEqual({ in: 'in-ref14', loop: 'loop-wave', out: 'out-ref122' })
    expect(project.tracks.find((track) => track.type === 'text-animation')!.render_index).toBeGreaterThan(15500)
    expect(project.duration).toBe(2_000_000)

    const { props, files } = await buildProps(project, { workspaceRoot: root })
    expect(props.textAnimations[layer.material_id].segments).toHaveLength(2)
    expect(files[props.textAnimationFonts['noto-sans-cjk-sc']]).toContain('NotoSansCJKsc-Regular.otf')

    // 快速修改：换动画、改样式、改时间都只重写这条素材，material_id 不变。
    const modified = await ok('modify_text_animation_layer', {
      project_id: 'text-animation',
      material_id: layer.material_id,
      animation_id: 'in-ref3',
      style: { color: '#00FF00' },
      end: 3
    })
    expect(modified.material_id).toBe(layer.material_id)
    project = await store.load('text-animation')
    expect(project.materials.textAnimations[0].animations).toEqual({ in: 'in-ref3', loop: 'loop-wave' })
    expect(project.materials.textAnimations[0].style.color).toBe('#00FF00')
    // 没传的样式保持原值；换动画时整层跟着换，逐句覆盖要连 cues 一起传。
    expect(project.materials.textAnimations[0].style.font_size).toBe(48)
    expect(project.materials.textAnimations[0].cues[1].animations).toEqual({ in: 'in-ref3', loop: 'loop-wave' })
    expect(project.duration).toBe(3_000_000)

    await ok('remove_text_animation_layer', { project_id: 'text-animation', material_id: layer.material_id })
    project = await store.load('text-animation')
    expect(project.materials.textAnimations).toHaveLength(0)
    expect(project.tracks).toHaveLength(0)
  })

  it('文字动画图层：非法动画、错相位、越界样式、重叠时间与缺来源直接报错', async () => {
    const badAnimation = data(await call('add_text_animation_layer', { animation_id: 'nope', text: '你好', end_ms: 1000 }))
    expect(badAnimation.success).toBe(false)
    const badSlot = data(await call('add_text_animation_layer', { animations: { loop: 'in-ref3' }, text: '你好', end_ms: 1000 }))
    expect(badSlot.success).toBe(false)
    const badStyle = data(await call('add_text_animation_layer', { animation_id: 'in-ref14', text: '你好', end_ms: 1000, style: { color: 'red' } }))
    expect(badStyle.success).toBe(false)
    const noAnimation = data(await call('add_text_animation_layer', { text: '你好', end_ms: 1000 }))
    expect(noAnimation.success).toBe(false)
    const noSource = data(await call('add_text_animation_layer', { animation_id: 'in-ref14' }))
    expect(noSource.success).toBe(false)
    const overlap = data(await call('add_text_animation_layer', {
      animation_id: 'in-ref14',
      cues: [{ text: '甲', start_ms: 0, end_ms: 1000 }, { text: '乙', start_ms: 500, end_ms: 1500 }]
    }))
    expect(overlap.success).toBe(false)
    expect((await store.load('default')).materials.textAnimations ?? []).toHaveLength(0)
  })

  it('文字动画图层live渲染：预览帧里是动画直接画的字，不是先烧好的视频', async () => {
    await ok('create_project', { project_id: 'text-animation-live', width: 320, height: 240 })
    const layer = await ok('add_text_animation_layer', {
      project_id: 'text-animation-live',
      animations: { in: 'in-ref14' },
      cues: [{ text: 'HELLO', start_ms: 0, end_ms: 2000 }],
      style: { color: '#FFFF00', font_size: 64, position_y: 0.5 }
    })
    const project = await store.load('text-animation-live')
    expect(project.materials.videos).toHaveLength(0)
    const [frame] = await captureProjectFrames(project, [1], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let yellow = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 200 && pixels[index + 1] > 200 && pixels[index + 2] < 120) yellow++
    }
    expect(yellow).toBeGreaterThan(100)
    // 改样式后同一 material_id 重新出图，颜色跟着变，证明是现场绘制。
    await ok('modify_text_animation_layer', { project_id: 'text-animation-live', material_id: layer.material_id, style: { color: '#FF0000' } })
    const [changed] = await captureProjectFrames(await store.load('text-animation-live'), [1], root, new AbortController().signal)
    const next = await sharp(changed.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let red = 0
    for (let index = 0; index < next.data.length; index += next.info.channels) {
      if (next.data[index] > 200 && next.data[index + 1] < 80 && next.data[index + 2] < 80) red++
    }
    expect(red).toBeGreaterThan(100)
  }, 180_000)

  it('remocn 组件直接装进工程：编译器解析离线注册表源码，不往工作区落文件', async () => {
    const layer = await ok('add_code_layer', { component: 'abacus-count', props: { value: 48216 }, start: 0, end: 2 })
    const project = await store.load('default')
    const material = project.materials.codes[0]
    expect(material.component).toBe('abacus-count')
    expect(material.code).toBe("export { AbacusCount as default } from '@remocn/abacus-count'")
    expect(material.props).toEqual({ value: 48216 })
    expect(material.name).toBe('remocn · abacus-count')
    expect(layer.track_name).toBe('code_main')
    // 注册表源码、@/lib 依赖和 npm 依赖都在编译期解析，工作区里只多出编译缓存。
    const entries = fs.readdirSync(root)
    expect(entries).toContain('.vectcut-code-cache')
    expect(entries.some((entry) => entry.startsWith('registry'))).toBe(false)
    expect(fs.readdirSync(path.join(root, '.vectcut-code-cache'))).toHaveLength(1)
  })

  it('remocn 组件的模板图随离线包提供，未知组件、库依赖和互斥参数直接报错', async () => {
    const bundled = data(await call('add_code_layer', { component: 'peek-shut', start: 0, end: 2 }))
    expect(bundled.success).toBe(true)
    const project = await store.load('default')
    const { props, files } = await buildProps(project, { workspaceRoot: root })
    expect(files[props.layerAssets['hero.png']]).toBe(path.join(resources, 'remocn', 'assets', 'hero.png'))
    expect(props.registryFonts.length).toBeGreaterThan(0)
    const unknown = data(await call('add_code_layer', { component: 'nope-not-real', start: 0, end: 2 }))
    expect(unknown.success).toBe(false)
    expect(unknown.error).toContain('nope-not-real')
    const lib = data(await call('add_code_layer', { component: 'timeline', start: 0, end: 2 }))
    expect(lib.success).toBe(false)
    expect(lib.error).toContain('库依赖')
    const both = data(await call('add_code_layer', { component: 'abacus-count', code: RED_CODE, start: 0, end: 2 }))
    expect(both.success).toBe(false)
    expect((await store.load('default')).materials.codes).toHaveLength(1)
  })

  it('modify_code_layer 原地改 props、名字和时间，不用重建图层', async () => {
    const layer = await ok('add_code_layer', { component: 'abacus-count', props: { value: 1, label: '旧' }, start: 0, end: 2 })
    const modified = await ok('modify_code_layer', { material_id: layer.material_id, props: { value: 2 }, name: '算盘', start: 1, end: 4 })
    expect(modified.material_id).toBe(layer.material_id)
    const project = await store.load('default')
    const material = project.materials.codes[0]
    expect(material.props).toEqual({ value: 2, label: '旧' })
    expect(material.name).toBe('算盘')
    const segment = project.tracks.find((track) => track.type === 'code')!.segments[0]
    expect(segment.target_timerange.start).toBe(1_000_000)
    expect(segment.target_timerange.duration).toBe(3_000_000)
    expect(project.materials.codes).toHaveLength(1)
    expect(data(await call('modify_code_layer', { material_id: 'nope' })).success).toBe(false)
  })

  it('modify_code_layer 原地换源码：改完文件重新编译，不用删图层重建', async () => {
    fs.mkdirSync(path.join(root, 'layers'))
    const file = path.join(root, 'layers', 'Pill.tsx')
    fs.writeFileSync(file, RED_CODE)
    const layer = await ok('add_code_layer', { code_file: 'layers/Pill.tsx', props: { text: '旧' }, start: 0, end: 2 })
    fs.writeFileSync(file, RED_CODE.replace('rgb(255,0,0)', 'rgb(0,255,0)'))
    const modified = await ok('modify_code_layer', { material_id: layer.material_id, code_file: 'layers/Pill.tsx', props: { text: '新' } })
    expect(modified.material_id).toBe(layer.material_id)
    const project = await store.load('default')
    expect(project.materials.codes).toHaveLength(1)
    expect(project.materials.codes[0].code).toContain('rgb(0,255,0)')
    expect(project.materials.codes[0].props).toEqual({ text: '新' })
    const [frame] = await captureProjectFrames(project, [1], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let green = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] < 60 && pixels[index + 1] > 200 && pixels[index + 2] < 60) green++
    }
    expect(green).toBeGreaterThan(320 * 240 * 0.9)
    // 编译失败时旧代码留在工程里，图层不会变成坏工程。
    const broken = data(await call('modify_code_layer', { material_id: layer.material_id, code: 'export default function ( {' }))
    expect(broken.success).toBe(false)
    expect((await store.load('default')).materials.codes[0].code).toContain('rgb(0,255,0)')
    const both = data(await call('modify_code_layer', { material_id: layer.material_id, code: RED_CODE, code_file: 'layers/Pill.tsx' }))
    expect(both.success).toBe(false)
  }, 180_000)

  it('remocn 组件live渲染：预览帧里是组件现场画的画面', async () => {
    await ok('create_project', { project_id: 'remocn-live', width: 640, height: 360 })
    await ok('add_code_layer', { project_id: 'remocn-live', component: 'abacus-count', props: { value: 48216 }, start: 0, end: 3 })
    const project = await store.load('remocn-live')
    const [frame] = await captureProjectFrames(project, [2], root, new AbortController().signal)
    const { data: pixels, info } = await sharp(frame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let lit = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 40 || pixels[index + 1] > 40 || pixels[index + 2] > 40) lit++
    }
    expect(lit).toBeGreaterThan(500)
  }, 180_000)

  it('离线包里的模板图与 Google 字体真的画进预览帧', async () => {
    await ok('create_project', { project_id: 'remocn-offline', width: 640, height: 360 })
    await ok('add_code_layer', { project_id: 'remocn-offline', code: FONT_PROBE, start: 0, end: 2 })
    await ok('add_code_layer', { project_id: 'remocn-offline', component: 'peek-shut', start: 2, end: 4 })
    const project = await store.load('remocn-offline')
    const [fontFrame, assetFrame] = await captureProjectFrames(project, [0.5, 3], root, new AbortController().signal)
    // 探针用底色报告字体是否真的注册成功：绿=已加载，红=只有兜底字体。
    const { data: fontPixels, info: fontInfo } = await sharp(fontFrame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let green = 0
    for (let index = 0; index < fontPixels.length; index += fontInfo.channels) {
      if (fontPixels[index] < 80 && fontPixels[index + 1] > 200 && fontPixels[index + 2] < 80) green++
    }
    expect(green).toBeGreaterThan(1000)
    // 组件自带的模板图走本地服务，404 会让图层报错（洋红占位）。
    const { data: assetPixels, info: assetInfo } = await sharp(assetFrame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let lit = 0
    let magenta = 0
    for (let index = 0; index < assetPixels.length; index += assetInfo.channels) {
      if (assetPixels[index] > 40 || assetPixels[index + 1] > 40 || assetPixels[index + 2] > 40) lit++
      if (assetPixels[index] > 240 && assetPixels[index + 1] < 20 && assetPixels[index + 2] > 240) magenta++
    }
    expect(magenta).toBe(0)
    expect(lit).toBeGreaterThan(1000)
  }, 180_000)

  it('@fontsource 组件的字体按组件 CSS 里的族名注册进浏览器', async () => {
    await ok('create_project', { project_id: 'fontsource-offline', width: 640, height: 360 })
    await ok('add_code_layer', { project_id: 'fontsource-offline', code: FONTSOURCE_PROBE, start: 0, end: 2 })
    await ok('add_code_layer', { project_id: 'fontsource-offline', component: 'fomo-limit-orders', start: 2, end: 4 })
    const project = await store.load('fontsource-offline')
    const [probeFrame, componentFrame] = await captureProjectFrames(project, [0.5, 3], root, new AbortController().signal)
    const { data: probePixels, info: probeInfo } = await sharp(probeFrame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let green = 0
    for (let index = 0; index < probePixels.length; index += probeInfo.channels) {
      if (probePixels[index] < 80 && probePixels[index + 1] > 200 && probePixels[index + 2] < 80) green++
    }
    expect(green).toBeGreaterThan(1000)
    // 真组件里的 @fontsource 导入同样编译通过并画出画面。
    const { data: pixels, info } = await sharp(componentFrame.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let lit = 0
    for (let index = 0; index < pixels.length; index += info.channels) {
      if (pixels[index] > 40 || pixels[index + 1] > 40 || pixels[index + 2] > 40) lit++
    }
    expect(lit).toBeGreaterThan(1000)
  }, 180_000)

  it('关键帧可按属性和时间删除，删不中时报错并列出现有关键帧', async () => {
    const video = await ok('add_video', { video_url: 'clip.mp4', start: 0, end: 2 })
    await ok('add_video_keyframe', {
      material_id: video.material_id,
      property_types: ['position_x_px', 'alpha', 'alpha'],
      times: [0, 1, 2],
      values: [108, 1, 0]
    })
    let project = await store.load('default')
    expect(project.tracks[0].segments[0].common_keyframes.map((group: any) => group.property_type).sort()).toEqual(['alpha', 'position_x'])

    const removed = await ok('remove_video_keyframe', { material_id: video.material_id, property_types: ['alpha'], times: [2] })
    expect(removed.removed).toBe(1)
    project = await store.load('default')
    const alpha = project.tracks[0].segments[0].common_keyframes.find((group: any) => group.property_type === 'alpha')!
    expect(alpha.keyframe_list.map((frame: any) => frame.time_offset)).toEqual([1_000_000])

    const miss = data(await call('remove_video_keyframe', { material_id: video.material_id, times: [9] }))
    expect(miss.success).toBe(false)
    expect(miss.error).toContain('position_x')

    await ok('remove_video_keyframe', { material_id: video.material_id })
    project = await store.load('default')
    expect(project.tracks[0].segments[0].common_keyframes).toHaveLength(0)
  })
})