import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ root: '', system: vi.fn(), tesseract: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => state.root } }))
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }))
vi.mock('@main/constant', () => ({ isWin: false }))
vi.mock('@main/services/ocr/builtin/SystemOcrService', () => ({ systemOcrService: { ocr: state.system } }))
vi.mock('@main/services/ocr/builtin/TesseractService', () => ({ tesseractService: { ocr: state.tesseract } }))
import ImageOcrServer from '../image-ocr'

let server: ImageOcrServer
async function call(args: Record<string, unknown>, signal = new AbortController().signal, name = 'recognize_image') {
  const handler = (server.mcpServer.server as any)._requestHandlers.get('tools/call')
  const result = await handler({ method: 'tools/call', params: { name, arguments: args } }, { signal })
  return { ...result, value: JSON.parse(result.content[0].text) }
}
beforeEach(async () => {
  state.root = await mkdtemp(path.join(os.tmpdir(), 'vectcut-ocr-test-'))
  await mkdir(path.join(state.root, 'workspace'))
  await sharp({ create: { width: 16, height: 12, channels: 3, background: 'white' } }).png().toFile(path.join(state.root, 'workspace', 'frame.png'))
  server = new ImageOcrServer(path.join(state.root, 'workspace'))
  state.system.mockReset().mockResolvedValue({ text: 'recognized' })
  state.tesseract.mockReset().mockResolvedValue({ text: 'recognized' })
})
afterEach(async () => { vi.unstubAllGlobals(); await rm(state.root, { recursive: true, force: true }) })
const platform = (name: string) => vi.stubGlobal('process', new Proxy(process, { get(target, key) { return key === 'platform' ? name : Reflect.get(target, key) } }))

describe('local OCR MCP', () => {
  it('uses system OCR on Windows with an explicit Chinese language and cancellation signal', async () => {
    platform('win32')
    const signal = new AbortController().signal
    const result = await call({ file_path: 'frame.png' }, signal)
    expect(result.value).toMatchObject({ ok: true, provider: 'system', system_language: 'zh-Hans', text: 'recognized', width: 16, height: 12 })
    expect(state.system).toHaveBeenCalledWith(expect.objectContaining({ type: 'image' }), { langs: ['zh-Hans'] }, signal)
    expect(state.tesseract).not.toHaveBeenCalled()
  })
  it('allows selecting English Windows OCR', async () => {
    platform('win32')
    await call({ file_path: 'frame.png', system_language: 'en-US' })
    expect(state.system.mock.calls[0][1]).toEqual({ langs: ['en-US'] })
  })
  it('does not silently fall back when Windows native OCR is unavailable', async () => {
    platform('win32')
    state.system.mockRejectedValue(new Error('native binding unavailable'))
    expect((await call({ file_path: 'frame.png' })).isError).toBe(true)
    expect(state.tesseract).not.toHaveBeenCalled()
  })
  it('uses system OCR on macOS without a Windows language override', async () => {
    platform('darwin')
    expect((await call({ file_path: pathToFileURL(path.join(state.root, 'workspace', 'frame.png')).href })).value.provider).toBe('system')
    expect(state.system.mock.calls[0][1]).toBeUndefined()
  })
  it('requires cached models before offline Tesseract and reuses the existing backend', async () => {
    const args = { file_path: 'frame.png', provider: 'tesseract', languages: ['eng'] }
    expect((await call(args)).value.error).toContain('Missing cached')
    expect(state.tesseract).not.toHaveBeenCalled()
    await mkdir(path.join(state.root, 'tesseract'))
    await writeFile(path.join(state.root, 'tesseract', 'eng.traineddata'), 'mock model')
    expect((await call(args)).value.provider).toBe('tesseract')
    expect(state.tesseract.mock.calls[0][1]).toEqual({ langs: { eng: true } })
  })
  it('permits first-use model downloads only when explicitly enabled', async () => {
    expect((await call({ file_path: 'frame.png', provider: 'tesseract', allow_model_download: true })).value.ok).toBe(true)
  })
  it('bounds text without saving copies or adding cloud fallback', async () => {
    platform('darwin')
    expect((await call({ file_path: 'frame.png', max_characters: 3 })).value).toMatchObject({ text: 'rec', text_length: 10, truncated: true })
  })
  it.each([
    { file_path: 'https://example.com/image.png' }, { file_path: '../outside.png' },
    { file_path: 'frame.png', provider: 'cloud' }, { file_path: 'frame.png', max_characters: 0 },
    { file_path: 'frame.png', languages: [] }, { file_path: 'frame.png', allow_model_download: 'yes' },
    { file_path: 'frame.png', script: 'anything' }, { file_path: 'frame.png', system_language: 'bad' }
  ])('rejects invalid or unsafe input %j', async args => {
    expect((await call(args)).isError).toBe(true)
    expect(state.system).not.toHaveBeenCalled()
    expect(state.tesseract).not.toHaveBeenCalled()
  })
  it('rejects symlinks escaping the workspace, but supports explicitly accessible directories', async () => {
    const outside = path.join(state.root, 'outside.png')
    await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toFile(outside)
    await symlink(outside, path.join(state.root, 'workspace', 'link.png'))
    expect((await call({ file_path: 'link.png' })).isError).toBe(true)
    platform('darwin')
    server = new ImageOcrServer(path.join(state.root, 'workspace'), [state.root])
    expect((await call({ file_path: outside })).value.ok).toBe(true)
  })
  it('rejects corrupt image data before invoking the OCR backend', async () => {
    await writeFile(path.join(state.root, 'workspace', 'fake.png'), 'not an image')
    expect((await call({ file_path: 'fake.png' })).isError).toBe(true)
    expect(state.system).not.toHaveBeenCalled()
  })
  it('does not start a cancelled OCR operation', async () => {
    const controller = new AbortController(); controller.abort()
    expect((await call({ file_path: 'frame.png' }, controller.signal)).isError).toBe(true)
    expect(state.system).not.toHaveBeenCalled()
    expect(state.tesseract).not.toHaveBeenCalled()
  })
})
