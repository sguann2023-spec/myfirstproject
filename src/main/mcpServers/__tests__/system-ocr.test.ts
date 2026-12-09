import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ windows: true, recognize: vi.fn(), loadImage: vi.fn() }))
vi.mock('@main/constant', () => ({ isLinux: false, get isWin() { return state.windows } }))
vi.mock('@types', () => ({ isImageFileMetadata: (file: any) => file.type === 'image' }))
vi.mock('@main/utils/ocr', () => ({ loadOcrImage: state.loadImage }))
vi.mock('@napi-rs/system-ocr', () => ({ recognize: state.recognize, OcrAccuracy: { Accurate: 1 } }))
import { SystemOcrService } from '../../services/ocr/builtin/SystemOcrService'
const file = { type: 'image', path: 'frame.png' } as any
beforeEach(() => {
  state.windows = true
  state.loadImage.mockReset().mockResolvedValue(Buffer.from('image'))
  state.recognize.mockReset().mockResolvedValue({ text: 'text', confidence: 1 })
})
describe('Windows system OCR service', () => {
  it('passes only the first preferred language and the native abort signal', async () => {
    const signal = new AbortController().signal
    expect(await new SystemOcrService().ocr(file, { langs: ['zh-Hans', 'en-US'] }, signal)).toEqual({ text: 'text' })
    expect(state.recognize).toHaveBeenCalledWith(expect.any(Buffer), 1, ['zh-Hans'], signal)
  })
  it('gives actionable Windows language capability errors', async () => {
    state.recognize.mockRejectedValue(new Error('language unavailable'))
    await expect(new SystemOcrService().ocr(file, { langs: ['zh-Hans'] })).rejects.toThrow('Windows OCR language capability')
  })
  it('does not relabel cancellation as a missing language', async () => {
    const controller = new AbortController()
    state.recognize.mockImplementation(async () => { controller.abort(); throw new Error('cancelled') })
    await expect(new SystemOcrService().ocr(file, undefined, controller.signal)).rejects.toThrow('cancelled')
  })
  it('does not force the Windows language on macOS', async () => {
    state.windows = false
    await new SystemOcrService().ocr(file, { langs: ['zh-Hans'] })
    expect(state.recognize.mock.calls[0][2]).toBeUndefined()
  })
})
