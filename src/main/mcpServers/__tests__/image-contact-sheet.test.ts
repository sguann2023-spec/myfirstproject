import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }))
vi.mock('@main/constant', () => ({ isWin: false }))
import ImageContactSheetServer from '../image-contact-sheet'

let root: string
let workspace: string
let server: ImageContactSheetServer
async function call(args: Record<string, unknown> = {}, signal = new AbortController().signal, name = 'create_image_contact_sheet') {
  const handler = (server.mcpServer.server as any)._requestHandlers.get('tools/call')
  const result = await handler({ method: 'tools/call', params: { name, arguments: { file_paths: ['red.png', 'blue.png'], output_path: 'sheet.png', ...args } } }, { signal })
  return { ...result, value: JSON.parse(result.content[0].text) }
}
async function image(destination: string, background = 'red') {
  await sharp({ create: { width: 20, height: 10, channels: 3, background } }).png().toFile(destination)
}
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'contact-sheet-test-')))
  workspace = path.join(root, 'workspace')
  await fs.mkdir(workspace)
  await image(path.join(workspace, 'red.png'))
  await image(path.join(workspace, 'blue.png'), 'blue')
  server = new ImageContactSheetServer(workspace)
})
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }) })

describe('local image contact sheet MCP', () => {
  it('lists the standalone tool with a closed argument schema', async () => {
    const handler = (server.mcpServer.server as any)._requestHandlers.get('tools/list')
    const result = await handler({ method: 'tools/list' }, {})
    expect(result.tools).toHaveLength(1)
    expect(result.tools[0]).toMatchObject({ name: 'create_image_contact_sheet', inputSchema: { additionalProperties: false } })
  })
  it('creates real pixels in input order, with aspect-preserving padding and tile coordinates', async () => {
    const result = await call({ columns: 2, thumbnail_width: 20, thumbnail_height: 20, gap: 2 })
    expect(result.value).toMatchObject({ ok: true, width: 46, height: 24, columns: 2, rows: 1, image_count: 2, format: 'png' })
    expect(result.value.tiles).toEqual([
      { file_path: path.join(workspace, 'red.png'), left: 2, top: 2, width: 20, height: 20 },
      { file_path: path.join(workspace, 'blue.png'), left: 24, top: 2, width: 20, height: 20 }
    ])
    const { data, info } = await sharp(result.value.output_path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)]
    expect(pixel(10, 12)).toEqual([255, 0, 0])
    expect(pixel(30, 12)).toEqual([0, 0, 255])
    expect(pixel(10, 3)).toEqual([255, 255, 255])
  })
  it.each(['jpg', 'jpeg', 'webp'])('supports %s output and file URLs', async extension => {
    const result = await call({ file_paths: [pathToFileURL(path.join(workspace, 'red.png')).href], output_path: pathToFileURL(path.join(workspace, `sheet.${extension}`)).href })
    expect(result.value.ok).toBe(true)
    expect((await sharp(result.value.output_path).metadata()).format).toBe(extension === 'webp' ? 'webp' : 'jpeg')
  })
  it.each([
    { file_paths: [] }, { file_paths: Array(65).fill('red.png') }, { file_paths: [''] }, { file_paths: [null] },
    { file_paths: ['red.png\0'] }, { file_paths: ['https://example.com/red.png'] }, { file_paths: ['data:image/png;base64,abc'] },
    { output_path: '../outside.png' }, { output_path: 'https://example.com/sheet.png' }, { output_path: 'sheet.gif' },
    { output_path: '' }, { columns: 0 }, { columns: 1.5 }, { thumbnail_width: 1025 }, { thumbnail_height: null },
    { gap: -1 }, { background: 'url(http://example.com)' }, { script: 'anything' },
    { file_paths: Array(64).fill('red.png'), columns: 8, thumbnail_width: 1024, thumbnail_height: 1024 }
  ])('rejects invalid or unsafe arguments %j without output', async args => {
    expect((await call(args)).isError).toBe(true)
    expect(await fs.readdir(workspace)).toEqual(['blue.png', 'red.png'])
  })
  it('rejects unknown tools', async () => { expect((await call({}, undefined, 'unknown')).isError).toBe(true) })
  it('rejects corrupt, empty, directory, oversized and multi-page images', async () => {
    await fs.writeFile(path.join(workspace, 'bad.png'), 'not an image')
    await fs.writeFile(path.join(workspace, 'empty.png'), '')
    const large = await fs.open(path.join(workspace, 'large.png'), 'w')
    await large.truncate(50 * 1024 * 1024 + 1)
    await large.close()
    await fs.writeFile(path.join(workspace, 'pixels.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="6000" height="6000"/>')
    const frames = Buffer.from([...Array(4).fill([255, 0, 0]).flat(), ...Array(4).fill([0, 0, 255]).flat()])
    const animated = path.join(workspace, 'animated.gif')
    await sharp(frames, { raw: { width: 2, height: 4, channels: 3, pageHeight: 2 } }).gif().toFile(animated)
    expect((await sharp(animated).metadata()).pages).toBe(2)
    for (const input of ['bad.png', 'empty.png', '.', 'large.png', 'pixels.svg', 'animated.gif']) {
      expect((await call({ file_paths: [input] })).isError, input).toBe(true)
    }
    await expect(fs.stat(path.join(workspace, 'sheet.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('bounds aggregate input bytes before rendering', async () => {
    const stat = fs.stat.bind(fs)
    vi.spyOn(fs, 'stat').mockImplementation(async (...args: Parameters<typeof fs.stat>) => {
      const result = await stat(...args)
      if (String(args[0]).endsWith('/red.png')) result.size = 50 * 1024 * 1024
      return result
    })
    const result = await call({ file_paths: Array(5).fill('red.png') })
    expect(result.value.error).toContain('200 MB total')
    await expect(fs.lstat(path.join(workspace, 'sheet.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('refuses source aliases, hard links, existing files, directories and dangling symlinks', async () => {
    const original = await fs.readFile(path.join(workspace, 'red.png'))
    await fs.symlink('red.png', path.join(workspace, 'alias.png'))
    await fs.link(path.join(workspace, 'red.png'), path.join(workspace, 'hard.png'))
    await fs.symlink('missing.png', path.join(workspace, 'dangling.png'))
    await fs.mkdir(path.join(workspace, 'directory.png'))
    await fs.writeFile(path.join(workspace, 'existing.png'), 'keep')
    for (const output_path of ['red.png', 'alias.png', 'hard.png', 'dangling.png', 'directory.png', 'existing.png']) {
      expect((await call({ output_path })).isError).toBe(true)
    }
    expect(await fs.readFile(path.join(workspace, 'red.png'))).toEqual(original)
    expect(await fs.readFile(path.join(workspace, 'existing.png'), 'utf8')).toBe('keep')
  })
  it('rejects symlink escapes for inputs and output parents and allows explicit accessible roots', async () => {
    await fs.mkdir(path.join(root, 'outside'))
    const outside = path.join(root, 'outside', 'red.png')
    await image(outside)
    await fs.symlink(path.join(root, 'outside'), path.join(workspace, 'escape'))
    expect((await call({ file_paths: ['escape/red.png'] })).isError).toBe(true)
    expect((await call({ output_path: 'escape/sheet.png' })).isError).toBe(true)
    server = new ImageContactSheetServer(workspace, [path.join(root, 'outside')])
    expect((await call({ file_paths: [outside], output_path: path.join(root, 'outside', 'sheet.png') })).value.ok).toBe(true)
    // Accessible roots must not reinterpret a workspace-relative input.
    expect((await call({ file_paths: ['missing.png'] })).isError).toBe(true)
  })
  it('does not overwrite an output created between validation and the exclusive open', async () => {
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (args[1] === 'wx') await fs.writeFile(args[0], 'race winner')
      return open(...args)
    })
    expect((await call()).isError).toBe(true)
    expect(await fs.readFile(path.join(workspace, 'sheet.png'), 'utf8')).toBe('race winner')
  })
  it('checks cancellation before starting and after Sharp work, leaving no output', async () => {
    const controller = new AbortController()
    controller.abort()
    expect((await call({}, controller.signal)).isError).toBe(true)
    const during = new AbortController()
    const metadata = sharp.prototype.metadata
    vi.spyOn(sharp.prototype, 'metadata').mockImplementation(function (this: sharp.Sharp) {
      during.abort()
      return metadata.call(this)
    })
    expect((await call({}, during.signal)).isError).toBe(true)
    await expect(fs.stat(path.join(workspace, 'sheet.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('removes only its newly created output on cancellation before writing', async () => {
    const controller = new AbortController()
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args)
      if (args[1] === 'wx') controller.abort()
      return handle
    })
    expect((await call({}, controller.signal)).isError).toBe(true)
    await expect(fs.stat(path.join(workspace, 'sheet.png'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await call()).value.ok).toBe(true)
  })
})
