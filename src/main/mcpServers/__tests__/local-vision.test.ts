import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ python: '' }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }))
vi.mock('@main/utils', () => ({ getResourcePath: () => path.resolve('resources') }))
vi.mock('@main/utils/process', () => ({ findBundledPython: () => mocks.python || null }))
vi.mock('@main/constant', () => ({ isWin: process.platform === 'win32' }))
import LocalVisionServer from '../local-vision'

const python = process.platform === 'win32' ? path.resolve('resources/python/x64/python/python.exe')
  : path.resolve(`resources/python/darwin/${process.arch}/python/bin/python3`)
const prepared = existsSync(python)
let root: string
let workspace: string
let server: LocalVisionServer
const controllers: AbortController[] = []

async function call(name: string, args: Record<string, unknown>, signal = new AbortController().signal) {
  const handler = (server.mcpServer.server as any)._requestHandlers.get('tools/call')
  const result = await handler({ method: 'tools/call', params: { name, arguments: args } }, { signal })
  return { ...result, value: JSON.parse(result.content[0].text) }
}

async function pixels(file: string) {
  return sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
}

beforeEach(async () => {
  mocks.python = python
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'local-vision-test-')))
  workspace = path.join(root, 'workspace')
  await fs.mkdir(workspace)
  await sharp({ create: { width: 20, height: 10, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } })
    .png().toFile(path.join(workspace, 'image.png'))
  await sharp(Buffer.alloc(200, 128), { raw: { width: 20, height: 10, channels: 1 } }).png().toFile(path.join(workspace, 'mask.png'))
  server = new LocalVisionServer(workspace)
})
afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.abort()
  await server.mcpServer.close()
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

describe('local vision MCP', () => {
  it('discovers all five closed schemas over a real MCP transport', async () => {
    const client = new Client({ name: 'local-vision-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
    const result = await client.listTools()
    expect(result.tools.map(tool => tool.name)).toEqual([
      'segment_image_local', 'refine_image_mask', 'apply_image_mask', 'transform_image_local', 'match_image_template'
    ])
    for (const tool of result.tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false)
      expect(tool.outputSchema?.properties).toHaveProperty('ok')
    }
    const failure = await client.callTool({ name: 'transform_image_local', arguments: { image_path: 'image.png', output_path: '../escape.png' } })
    expect(failure.isError).toBe(true)
    expect(failure.structuredContent).toMatchObject({ ok: false, tool: 'transform_image_local' })
    await client.close()
  })

  it.each([
    ['unknown', {}], ['segment_image_local', { image_path: 'image.png', mask_path: 'out.png' }],
    ['transform_image_local', { image_path: 'image.png', output_path: 'out.png', script: 'print(1)' }],
    ['transform_image_local', { image_path: 'https://example.com/image.png', output_path: 'out.png' }],
    ['transform_image_local', { image_path: 'image.png', output_path: '../outside.png' }],
    ['transform_image_local', { image_path: 'image.png', output_path: 'out.jpg' }],
    ['transform_image_local', { image_path: 'image.png', output_path: 'image.png' }],
    ['transform_image_local', { image_path: 'image.png', output_path: 'out.png', width: 0 }],
    ['apply_image_mask', { image_path: 'image.png', mask_path: 'mask.png', output_path: 'out.png', background_path: 'image.png', background_color: '#ffffff' }]
  ])('rejects unsafe or invalid %s input without writes', async (name, args) => {
    expect((await call(name, args)).isError).toBe(true)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it('rejects existing outputs and output/input symlink escapes', async () => {
    await fs.writeFile(path.join(root, 'outside.png'), 'unchanged')
    await fs.symlink(root, path.join(workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    for (const args of [
      { image_path: 'image.png', output_path: 'mask.png' },
      { image_path: 'image.png', output_path: 'escape/new.png' },
      { image_path: 'escape/outside.png', output_path: 'new.png' }
    ]) expect((await call('transform_image_local', args)).isError).toBe(true)
    expect(await fs.readFile(path.join(root, 'outside.png'), 'utf8')).toBe('unchanged')
  })

  it('fails clearly without a bundled interpreter', async () => {
    mocks.python = ''
    const result = await call('transform_image_local', { image_path: 'image.png', output_path: 'out.png' })
    expect(result.value.error).toContain('Bundled Python unavailable')
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it('does not overwrite a concurrently created output', async () => {
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (String(args[0]).endsWith('/race.png') && args[1] === 'wx') await fs.writeFile(args[0], 'other writer')
      return open(...args)
    })
    expect((await call('transform_image_local', { image_path: 'image.png', output_path: 'race.png' })).isError).toBe(true)
    expect(await fs.readFile(path.join(workspace, 'race.png'), 'utf8')).toBe('other writer')
  })

  it('rolls back both reserved SAM outputs when the worker fails', async () => {
    vi.spyOn(server as any, 'run').mockRejectedValue(new Error('Missing SlimSAM model'))
    const result = await call('segment_image_local', { image_path: 'image.png', mask_path: 'out.png', cutout_path: 'cutout.png', points: [[1, 1, 1]] })
    expect(result.isError).toBe(true)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it('cancels before starting work', async () => {
    const controller = new AbortController()
    controller.abort()
    expect((await call('transform_image_local', { image_path: 'image.png', output_path: 'out.png' }, controller.signal)).isError).toBe(true)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it.skipIf(!prepared)('runs real crop/rotate/resize and returns structured paths', async () => {
    const result = await call('transform_image_local', { image_path: pathToFileURL(path.join(workspace, 'image.png')).href,
      output_path: 'out.png', crop: [0, 0, 10, 10], rotate: 90, width: 8, height: 12 })
    expect(result.value).toMatchObject({ ok: true, width: 8, height: 12, output_path: path.join(workspace, 'out.png') })
    expect(result.structuredContent).toEqual(result.value)
    expect((await pixels(result.value.output_path)).info).toMatchObject({ width: 8, height: 12 })
  })

  it.skipIf(!prepared)('calls the real worker through MCP transport and validates structured output', async () => {
    const client = new Client({ name: 'vision-call-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.mcpServer.connect(serverTransport)
    await client.connect(clientTransport)
    const result = await client.callTool({ name: 'transform_image_local', arguments: {
      image_path: 'image.png', output_path: 'transport.png', width: 16
    } })
    expect(result.isError).not.toBe(true)
    expect(result.structuredContent).toMatchObject({ ok: true, width: 16, height: 8, output_path: path.join(workspace, 'transport.png') })
    await client.close()
  })

  it.skipIf(!prepared)('terminates an active worker on cancellation and removes reserved outputs', async () => {
    const slow = path.join(root, 'slow.py')
    await fs.writeFile(slow, 'import time\ntime.sleep(60)\n')
    const run = (server as any).run.bind(server)
    const controller = new AbortController()
    controllers.push(controller)
    vi.spyOn(server as any, 'run').mockImplementation((...args: any[]) => {
      setTimeout(() => controller.abort(), 100)
      return run(args[0], slow, args[2], args[3], args[4])
    })
    const result = await call('transform_image_local', { image_path: 'image.png', output_path: 'cancelled.png' }, controller.signal)
    expect(result.value.error).toContain('cancelled')
    expect((server as any).children.size).toBe(0)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it.skipIf(!prepared)('terminates an active worker at its deadline', async () => {
    const slow = path.join(root, 'slow.py')
    await fs.writeFile(slow, 'import time\ntime.sleep(60)\n')
    const run = (server as any).run.bind(server)
    vi.spyOn(server as any, 'run').mockImplementation((...args: any[]) => run(args[0], slow, args[2], args[3], Date.now() + 100))
    const result = await call('transform_image_local', { image_path: 'image.png', output_path: 'timeout.png' })
    expect(result.value.error).toContain('deadline exceeded')
    expect((server as any).children.size).toBe(0)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it.skipIf(!prepared)('terminates an active worker when the server closes', async () => {
    const slow = path.join(root, 'slow.py')
    await fs.writeFile(slow, 'import time\ntime.sleep(60)\n')
    const run = (server as any).run.bind(server)
    vi.spyOn(server as any, 'run').mockImplementation((...args: any[]) => {
      setTimeout(() => void server.mcpServer.close(), 100)
      return run(args[0], slow, args[2], args[3], args[4])
    })
    const result = await call('transform_image_local', { image_path: 'image.png', output_path: 'closed.png' })
    expect(result.value.error).toContain('closed')
    expect((server as any).children.size).toBe(0)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it('bounds the shared queue and rejects queued work after cancellation', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(server as any, 'run').mockImplementation(async () => { await gate; throw new Error('Stopped fixture') })
    const calls = Array.from({ length: 8 }, (_, index) => {
      const controller = new AbortController()
      controllers.push(controller)
      return call('transform_image_local', { image_path: 'image.png', output_path: `queued-${index}.png` }, controller.signal)
    })
    const overflow = await call('transform_image_local', { image_path: 'image.png', output_path: 'overflow.png' })
    expect(overflow.value.error).toContain('queue is full')
    for (const controller of controllers) controller.abort()
    release()
    expect((await Promise.all(calls)).every(result => result.isError)).toBe(true)
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it.skipIf(!prepared)('multiplies existing alpha by the mask and composites an opaque background', async () => {
    const cutout = await call('apply_image_mask', { image_path: 'image.png', mask_path: 'mask.png', output_path: 'cutout.png' })
    expect(cutout.value.ok).toBe(true)
    expect([...((await pixels(cutout.value.output_path)).data.subarray(0, 4))]).toEqual([255, 0, 0, 64])
    const composite = await call('apply_image_mask', { image_path: 'image.png', mask_path: 'mask.png', output_path: 'composite.png', background_color: '#0000ff' })
    expect([...((await pixels(composite.value.output_path)).data.subarray(0, 4))]).toEqual([64, 0, 191, 255])
  })

  it.skipIf(!prepared)('refines masks with growth and feathering', async () => {
    const result = await call('refine_image_mask', { mask_path: 'mask.png', output_path: 'refined.png', threshold: 200, invert: true, grow_pixels: 2, feather_pixels: 2 })
    expect(result.value.ok).toBe(true)
    const { data } = await pixels(result.value.output_path)
    expect([...data.subarray(0, 4)]).toEqual([255, 255, 255, 255])
  })

  it.skipIf(!prepared)('removes small mask components, closes a hole and feathers the retained object', async () => {
    const mask = Buffer.alloc(225)
    for (let y = 4; y <= 10; y++) for (let x = 4; x <= 10; x++) mask[y * 15 + x] = 255
    mask[7 * 15 + 7] = 0
    mask[0] = 255
    await sharp(mask, { raw: { width: 15, height: 15, channels: 1 } }).png().toFile(path.join(workspace, 'regions.png'))
    const result = await call('refine_image_mask', { mask_path: 'regions.png', output_path: 'regions-refined.png', keep_largest: true, close_pixels: 1 })
    const { data } = await pixels(result.value.output_path)
    expect(data[0]).toBe(0)
    expect(data[(7 * 15 + 7) * 4]).toBe(255)
    const feathered = await call('refine_image_mask', { mask_path: 'regions-refined.png', output_path: 'regions-soft.png', feather_pixels: 2 })
    const alpha = (await pixels(feathered.value.output_path)).data.filter((_, index) => index % 4 === 0)
    expect([...alpha].some(value => value > 0 && value < 255)).toBe(true)
  })

  it.skipIf(!prepared)('rotates real pixel positions clockwise', async () => {
    await sharp(Buffer.from([255, 0, 0, 0, 0, 255]), { raw: { width: 2, height: 1, channels: 3 } }).png().toFile(path.join(workspace, 'two.png'))
    const result = await call('transform_image_local', { image_path: 'two.png', output_path: 'rotated.png', rotate: 90 })
    const { data, info } = await pixels(result.value.output_path)
    expect(info).toMatchObject({ width: 1, height: 2 })
    expect([...data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255])
  })

  it.skipIf(!prepared)('rejects an uninformative uniform template instead of returning false matches', async () => {
    const result = await call('match_image_template', { image_path: 'image.png', template_path: 'mask.png' })
    expect(result.value.error).toContain('Uniform templates')
  })

  it.skipIf(!prepared)('locates a nonuniform same-scale template with real OpenCV', async () => {
    const template = Buffer.from([0, 32, 255, 160, 16, 64, 80, 240, 128])
    await sharp(template, { raw: { width: 3, height: 3, channels: 1 } }).png().toFile(path.join(workspace, 'template.png'))
    const scene = Buffer.alloc(100)
    for (let row = 0; row < 3; row++) template.copy(scene, (row + 4) * 10 + 2, row * 3, row * 3 + 3)
    await sharp(scene, { raw: { width: 10, height: 10, channels: 1 } }).png().toFile(path.join(workspace, 'scene.png'))
    const result = await call('match_image_template', { image_path: 'scene.png', template_path: 'template.png', threshold: 0.99 })
    expect(result.value.matches).toHaveLength(1)
    expect(result.value.matches[0]).toMatchObject({ x: 2, y: 4, width: 3, height: 3 })
  })

  it.skipIf(!prepared)('cleans reserved outputs after a real worker error', async () => {
    const result = await call('transform_image_local', { image_path: 'image.png', output_path: 'out.png', crop: [0, 0, 50, 50] })
    expect(result.value.error).toContain('Crop is outside')
    expect(await fs.readdir(workspace)).toEqual(['image.png', 'mask.png'])
  })

  it.skipIf(!prepared || !existsSync('resources/slimsam/models/vision_encoder.onnx'))('runs real SlimSAM through the MCP without caller code', async () => {
    const result = await call('segment_image_local', { image_path: 'image.png', mask_path: 'sam.png', cutout_path: 'sam-cutout.png', box: [1, 1, 19, 9] })
    expect(result.value).toMatchObject({ ok: true, width: 20, height: 10, mask_path: path.join(workspace, 'sam.png') })
    expect(Number.isFinite(result.value.score)).toBe(true)
    expect((await sharp(result.value.cutout_path).metadata()).hasAlpha).toBe(true)
  })
})
