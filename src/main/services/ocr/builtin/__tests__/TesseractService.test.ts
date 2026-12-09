import type { ImageFileMetadata, OcrTesseractConfig } from '@types'
import type { Worker, WorkerOptions } from 'tesseract.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createWorker: vi.fn(),
  country: vi.fn(),
  loadImage: vi.fn(),
  stat: vi.fn(),
  access: vi.fn(),
  mkdir: vi.fn(),
  getPath: vi.fn(),
  logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('@logger', () => ({ loggerService: { withContext: () => mocks.logger } }))
vi.mock('@main/utils/ipService', () => ({ getIpCountry: mocks.country }))
vi.mock('@main/utils/ocr', () => ({ loadOcrImage: mocks.loadImage }))
vi.mock('@types', () => ({ isImageFileMetadata: (file: ImageFileMetadata) => file.type === 'image' }))
vi.mock('electron', () => ({ app: { getPath: mocks.getPath } }))
vi.mock('fs', () => ({
  default: {
    constants: { F_OK: 0, R_OK: 4 },
    promises: { stat: mocks.stat, access: mocks.access, mkdir: mocks.mkdir }
  }
}))
vi.mock('tesseract.js', () => ({ createWorker: mocks.createWorker }))

import { TesseractService } from '../TesseractService'

const MB = 1024 * 1024
const defaults = ['chi_sim', 'chi_tra', 'eng']
const file: ImageFileMetadata = {
  id: 'image', name: 'image.png', origin_name: 'image.png', path: '/images/image.png',
  size: 1, ext: '.png', type: 'image', created_at: '2026-01-01T00:00:00Z', count: 1
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeWorker(text = 'recognized text') {
  return {
    recognize: vi.fn().mockResolvedValue({ data: { text } }),
    terminate: vi.fn().mockResolvedValue(undefined)
  }
}

describe('TesseractService', () => {
  let service: TesseractService
  let worker: ReturnType<typeof makeWorker>

  beforeEach(() => {
    vi.resetAllMocks()
    service = new TesseractService()
    worker = makeWorker()
    mocks.createWorker.mockResolvedValue(worker)
    mocks.country.mockResolvedValue('US')
    mocks.getPath.mockReturnValue('/user-data')
    mocks.stat.mockResolvedValue({ size: 1 })
    mocks.access.mockImplementation(async (filePath: string) => {
      if (filePath !== '/user-data/tesseract') throw new Error('ENOENT')
    })
    mocks.mkdir.mockResolvedValue(undefined)
    mocks.loadImage.mockResolvedValue(Buffer.from('image'))
  })

  it('filters disabled and undefined languages', async () => {
    await service.getWorker({ langs: { eng: true, chi_sim: false, chi_tra: undefined } })
    expect(mocks.createWorker.mock.calls[0][0]).toEqual(['eng'])
  })

  it.each([undefined, {}, { langs: {} }, { langs: { eng: false } }])(
    'falls back to defaults for %j', async (options) => {
      await service.getWorker(options)
      expect(mocks.createWorker.mock.calls[0][0]).toEqual(defaults)
    }
  )

  it('reuses equivalent language sets regardless of key order or disabled entries', async () => {
    const first = await service.getWorker({ langs: { eng: true, chi_sim: true } })
    const second = await service.getWorker({ langs: { chi_sim: true, chi_tra: false, eng: true } })
    expect(second).toBe(first)
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
    expect(worker.terminate).not.toHaveBeenCalled()
  })

  it('reuses defaults when explicitly selected', async () => {
    await service.getWorker()
    await service.getWorker({ langs: { eng: true, chi_tra: true, chi_sim: true } })
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
  })

  it('shares a pending initialization for concurrent requests', async () => {
    const initialization = deferred<Worker>()
    mocks.createWorker.mockReturnValueOnce(initialization.promise)
    const first = service.getWorker({ langs: { eng: true } })
    const second = service.getWorker({ langs: { eng: true } })
    await vi.waitFor(() => expect(mocks.createWorker).toHaveBeenCalledTimes(1))
    initialization.resolve(worker as unknown as Worker)
    expect(await first).toBe(worker)
    expect(await second).toBe(worker)
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
  })

  it('snapshots language options before queued execution', async () => {
    const options: OcrTesseractConfig = { langs: { eng: true } }
    const pending = service.ocr(file, options)
    options.langs = { chi_sim: true }
    await pending
    expect(mocks.createWorker.mock.calls[0][0]).toEqual(['eng'])
  })

  it('serializes recognition, language switches, disposal, and subsequent OCR', async () => {
    const recognition = deferred<{ data: { text: string } }>()
    const started = deferred<void>()
    worker.recognize.mockImplementationOnce(() => { started.resolve(); return recognition.promise })
    const secondWorker = makeWorker('second')
    const thirdWorker = makeWorker('third')
    mocks.createWorker.mockResolvedValueOnce(worker).mockResolvedValueOnce(secondWorker)
      .mockResolvedValueOnce(thirdWorker)
    const first = service.ocr(file, { langs: { eng: true } })
    await started.promise
    const second = service.ocr(file, { langs: { chi_sim: true } })
    const disposal = service.dispose()
    const third = service.ocr(file, { langs: { eng: true } })
    await Promise.resolve()
    expect(worker.terminate).not.toHaveBeenCalled()
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
    recognition.resolve({ data: { text: 'first' } })
    expect(await first).toEqual({ text: 'first' })
    expect(await second).toEqual({ text: 'second' })
    await disposal
    expect(await third).toEqual({ text: 'third' })
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(secondWorker.terminate).toHaveBeenCalledTimes(1)
    expect(worker.terminate.mock.invocationCallOrder[0])
      .toBeLessThan(secondWorker.recognize.mock.invocationCallOrder[0])
    expect(secondWorker.terminate.mock.invocationCallOrder[0])
      .toBeLessThan(thirdWorker.recognize.mock.invocationCallOrder[0])
  })

  it('does not overlap OCR with the same languages', async () => {
    const recognition = deferred<{ data: { text: string } }>()
    const started = deferred<void>()
    worker.recognize.mockImplementationOnce(() => { started.resolve(); return recognition.promise })
    const first = service.ocr(file)
    await started.promise
    const second = service.ocr(file)
    await Promise.resolve()
    expect(worker.recognize).toHaveBeenCalledTimes(1)
    recognition.resolve({ data: { text: 'first' } })
    await Promise.all([first, second])
    expect(worker.recognize).toHaveBeenCalledTimes(2)
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
  })

  it('queues direct language changes behind active recognition', async () => {
    const recognition = deferred<{ data: { text: string } }>()
    const started = deferred<void>()
    worker.recognize.mockImplementationOnce(() => { started.resolve(); return recognition.promise })
    const first = service.ocr(file, { langs: { eng: true } })
    await started.promise
    const replacement = makeWorker()
    mocks.createWorker.mockResolvedValueOnce(replacement)
    const switchWorker = service.getWorker({ langs: { chi_sim: true } })
    await Promise.resolve()
    expect(worker.terminate).not.toHaveBeenCalled()
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
    recognition.resolve({ data: { text: 'first' } })
    await first
    expect(await switchWorker).toBe(replacement)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('waits for initialization before disposing and disposes idempotently', async () => {
    const initialization = deferred<Worker>()
    mocks.createWorker.mockReturnValueOnce(initialization.promise)
    const pending = service.getWorker()
    const disposal = service.dispose()
    await vi.waitFor(() => expect(mocks.createWorker).toHaveBeenCalledTimes(1))
    expect(worker.terminate).not.toHaveBeenCalled()
    initialization.resolve(worker as unknown as Worker)
    await pending
    await disposal
    await service.dispose()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    await service.getWorker()
    expect(mocks.createWorker).toHaveBeenCalledTimes(2)
  })

  it('waits for termination before creating a replacement', async () => {
    await service.getWorker({ langs: { eng: true } })
    const termination = deferred<void>()
    worker.terminate.mockReturnValueOnce(termination.promise)
    const replacement = service.getWorker({ langs: { chi_sim: true } })
    await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledTimes(1))
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
    termination.resolve()
    await replacement
    expect(mocks.createWorker).toHaveBeenCalledTimes(2)
  })

  it('recovers after initialization rejection', async () => {
    mocks.createWorker.mockRejectedValueOnce(new Error('initialization failed'))
    const failed = service.getWorker({ langs: { eng: true } })
    const retry = service.getWorker({ langs: { eng: true } })
    await expect(failed).rejects.toThrow('initialization failed')
    expect(await retry).toBe(worker)
    await service.getWorker({ langs: { eng: true } })
    expect(mocks.createWorker).toHaveBeenCalledTimes(2)
  })

  it('recovers from an error callback even if initialization never settles', async () => {
    mocks.createWorker.mockImplementationOnce((_langs, _oem, options: WorkerOptions) => {
      options.errorHandler(new Error('callback failure'))
      return new Promise(() => {})
    })
    await expect(service.getWorker()).rejects.toThrow('callback failure')
    expect(await service.getWorker()).toBe(worker)
    await service.dispose()
  })

  it('cleans a late worker after callback failure without replacing the retry worker', async () => {
    const initialization = deferred<Worker>()
    const lateWorker = makeWorker()
    mocks.createWorker.mockImplementationOnce((_langs, _oem, options: WorkerOptions) => {
      options.errorHandler(new Error('callback failure'))
      return initialization.promise
    })
    await expect(service.getWorker()).rejects.toThrow('callback failure')
    expect(await service.getWorker()).toBe(worker)
    initialization.resolve(lateWorker as unknown as Worker)
    await vi.waitFor(() => expect(lateWorker.terminate).toHaveBeenCalledTimes(1))
    expect(await service.getWorker()).toBe(worker)
    expect(worker.terminate).not.toHaveBeenCalled()
  })

  it('recovers after synchronous creation failure', async () => {
    mocks.createWorker.mockImplementationOnce(() => { throw new Error('sync failure') })
    await expect(service.getWorker()).rejects.toThrow('sync failure')
    expect(await service.getWorker()).toBe(worker)
  })

  it('logs late cleanup failure without poisoning the recovered service', async () => {
    const initialization = deferred<Worker>()
    const lateWorker = makeWorker()
    const cleanupError = new Error('cleanup failed')
    lateWorker.terminate.mockRejectedValueOnce(cleanupError)
    mocks.createWorker.mockImplementationOnce((_langs, _oem, options: WorkerOptions) => {
      options.errorHandler(new Error('callback failure'))
      return initialization.promise
    })
    await expect(service.getWorker()).rejects.toThrow('callback failure')
    await service.getWorker()
    initialization.resolve(lateWorker as unknown as Worker)
    await vi.waitFor(() => expect(mocks.logger.error).toHaveBeenCalledWith(
      'Failed to terminate initialization worker', cleanupError
    ))
    await expect(service.ocr(file)).resolves.toEqual({ text: 'recognized text' })
  })

  it('recovers after a failed language switch', async () => {
    await service.getWorker({ langs: { eng: true } })
    mocks.createWorker.mockRejectedValueOnce(new Error('switch failed'))
    await expect(service.getWorker({ langs: { chi_sim: true } })).rejects.toThrow('switch failed')
    await service.getWorker({ langs: { eng: true } })
    expect(mocks.createWorker).toHaveBeenCalledTimes(3)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it.each(['stat', 'country', 'access/mkdir', 'loadImage', 'recognize', 'terminate'])(
    'keeps the queue usable after %s failure', async (stage) => {
      const error = new Error(`${stage} failed`)
      if (stage === 'stat') mocks.stat.mockRejectedValueOnce(error)
      if (stage === 'country') mocks.country.mockRejectedValueOnce(error)
      if (stage === 'access/mkdir') {
        mocks.access.mockRejectedValueOnce(new Error('missing directory'))
        mocks.mkdir.mockRejectedValueOnce(error)
      }
      if (stage === 'loadImage') mocks.loadImage.mockRejectedValueOnce(error)
      if (stage === 'recognize') worker.recognize.mockRejectedValueOnce(error)
      if (stage === 'terminate') {
        await service.getWorker()
        worker.terminate.mockRejectedValueOnce(error)
        await expect(service.dispose()).rejects.toThrow(error.message)
      } else {
        await expect(service.ocr(file)).rejects.toThrow(error.message)
      }
      await expect(service.ocr(file)).resolves.toEqual({ text: 'recognized text' })
      await service.dispose()
    }
  )

  it('rejects oversized files before model lookup, worker creation, or image loading', async () => {
    mocks.stat.mockResolvedValueOnce({ size: 50 * MB + 1 })
    await expect(service.ocr(file)).rejects.toThrow('This image is too large (max 50MB)')
    expect(mocks.country).not.toHaveBeenCalled()
    expect(mocks.createWorker).not.toHaveBeenCalled()
    expect(mocks.loadImage).not.toHaveBeenCalled()
  })

  it('does not switch an existing worker for an oversized image', async () => {
    await service.getWorker({ langs: { eng: true } })
    mocks.stat.mockResolvedValueOnce({ size: 50 * MB + 1 })
    await expect(service.ocr(file, { langs: { chi_sim: true } })).rejects.toThrow('too large')
    expect(worker.terminate).not.toHaveBeenCalled()
    expect(mocks.createWorker).toHaveBeenCalledTimes(1)
  })

  it('accepts the exact size limit and returns recognized text', async () => {
    mocks.stat.mockResolvedValueOnce({ size: 50 * MB })
    await expect(service.ocr(file)).resolves.toEqual({ text: 'recognized text' })
    expect(worker.recognize).toHaveBeenCalledWith(Buffer.from('image'))
    expect(mocks.stat.mock.invocationCallOrder[0]).toBeLessThan(mocks.createWorker.mock.invocationCallOrder[0])
  })

  it('rejects non-images without touching the filesystem or worker', async () => {
    await expect(service.ocr({ ...file, type: 'document', ext: '.pdf' })).rejects.toThrow('Only image files')
    expect(mocks.stat).not.toHaveBeenCalled()
    expect(mocks.createWorker).not.toHaveBeenCalled()
  })

  it.each([
    ['CN', 'https://gitcode.com/beyondkmp/tessdata-best/releases/download/1.0.0/'],
    ['cn', 'https://gitcode.com/beyondkmp/tessdata-best/releases/download/1.0.0/'],
    ['US', '']
  ])('preserves model download options for %s', async (country, langPath) => {
    mocks.country.mockResolvedValueOnce(country)
    await service.getWorker()
    expect(mocks.createWorker).toHaveBeenCalledWith(defaults, undefined, expect.objectContaining({
      langPath, cachePath: '/user-data/tesseract', logger: expect.any(Function), errorHandler: expect.any(Function)
    }))
    expect(mocks.getPath).toHaveBeenCalledWith('userData')
    expect(mocks.access).toHaveBeenCalledWith('/user-data/tesseract', 0)
    expect(mocks.mkdir).not.toHaveBeenCalled()
    expect(mocks.country).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, { langs: { eng: true, chi_sim: true } }, { langs: { eng: false } }])(
    'skips country lookup when all effective models are cached for %j', async (options) => {
      mocks.access.mockResolvedValue(undefined)
      mocks.country.mockRejectedValue(new Error('offline'))
      await expect(service.ocr(file, options)).resolves.toEqual({ text: 'recognized text' })
      const langs = options?.langs?.eng ? ['chi_sim', 'eng'] : defaults
      for (const lang of langs) {
        expect(mocks.access).toHaveBeenCalledWith(`/user-data/tesseract/${lang}.traineddata`, 4)
      }
      expect(mocks.country).not.toHaveBeenCalled()
      expect(mocks.createWorker).toHaveBeenCalledWith(langs, undefined, expect.objectContaining({
        langPath: '', cachePath: '/user-data/tesseract'
      }))
    }
  )

  it('ignores disabled and undefined languages when checking the model cache', async () => {
    mocks.access.mockImplementation(async (filePath: string) => {
      if (!['/user-data/tesseract', '/user-data/tesseract/eng.traineddata'].includes(filePath)) {
        throw new Error('ENOENT')
      }
    })
    await service.getWorker({ langs: { eng: true, chi_sim: false, chi_tra: undefined } })
    expect(mocks.access).toHaveBeenCalledTimes(2)
    expect(mocks.country).not.toHaveBeenCalled()
  })

  it.each(['CN', 'US'])('retains download behavior for a partially cached selection in %s', async (country) => {
    mocks.country.mockResolvedValue(country)
    mocks.access.mockImplementation(async (filePath: string) => {
      if (filePath === '/user-data/tesseract/chi_sim.traineddata') throw new Error('ENOENT')
    })
    await service.getWorker({ langs: { eng: true, chi_sim: true } })
    expect(mocks.country).toHaveBeenCalledTimes(1)
    expect(mocks.createWorker).toHaveBeenCalledWith(['chi_sim', 'eng'], undefined, expect.objectContaining({
      langPath: country === 'CN' ? 'https://gitcode.com/beyondkmp/tessdata-best/releases/download/1.0.0/' : '',
      cachePath: '/user-data/tesseract'
    }))
  })

  it('treats an unreadable model as a cache miss', async () => {
    mocks.access.mockImplementation(async (_filePath: string, mode: number) => {
      if (mode === 4) throw new Error('EACCES')
    })
    await service.getWorker({ langs: { eng: true } })
    expect(mocks.country).toHaveBeenCalledTimes(1)
    expect(mocks.access).toHaveBeenCalledWith('/user-data/tesseract/eng.traineddata', 4)
  })

  it('does not count a compressed download as a cached model', async () => {
    mocks.access.mockImplementation(async (filePath: string) => {
      if (filePath.endsWith('.traineddata')) throw new Error('ENOENT')
    })
    await service.getWorker({ langs: { eng: true } })
    expect(mocks.country).toHaveBeenCalledTimes(1)
    expect(mocks.access).not.toHaveBeenCalledWith('/user-data/tesseract/eng.traineddata.gz', expect.anything())
  })

  it('rechecks the cache after a language switch without rechecking reused workers', async () => {
    mocks.access.mockResolvedValue(undefined)
    await service.getWorker({ langs: { eng: true } })
    mocks.access.mockClear()
    await service.getWorker({ langs: { eng: true } })
    expect(mocks.access).not.toHaveBeenCalled()
    mocks.access.mockImplementation(async (filePath: string) => {
      if (filePath.endsWith('chi_sim.traineddata')) throw new Error('ENOENT')
    })
    await service.getWorker({ langs: { chi_sim: true } })
    expect(mocks.country).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(mocks.createWorker).toHaveBeenCalledTimes(2)
  })

  it('creates a missing model cache directory recursively', async () => {
    mocks.access.mockRejectedValueOnce(new Error('ENOENT'))
    await service.getWorker()
    expect(mocks.mkdir).toHaveBeenCalledWith('/user-data/tesseract', { recursive: true })
  })
})
