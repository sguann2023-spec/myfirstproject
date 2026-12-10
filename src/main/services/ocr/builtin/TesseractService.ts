import { loggerService } from '@logger'
import { getIpCountry } from '@main/utils/ipService'
import { loadOcrImage } from '@main/utils/ocr'
import { MB } from '@shared/config/constant'
import type { ImageFileMetadata, OcrResult, OcrTesseractConfig, SupportedOcrFile } from '@types'
import { isImageFileMetadata } from '@types'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type Tesseract from 'tesseract.js'
import { createWorker } from 'tesseract.js'

import { OcrBaseService } from './OcrBaseService'

const logger = loggerService.withContext('TesseractService')
type LanguageCode = keyof NonNullable<OcrTesseractConfig['langs']>

// config
const MB_SIZE_THRESHOLD = 50
const defaultLangs = ['chi_sim', 'chi_tra', 'eng'] satisfies LanguageCode[]
enum TesseractLangsDownloadUrl {
  CN = 'https://gitcode.com/beyondkmp/tessdata-best/releases/download/1.0.0/'
}

export class TesseractService extends OcrBaseService {
  private worker: Tesseract.Worker | null = null
  private previousLangs: LanguageCode[] = []
  private operationQueue: Promise<void> = Promise.resolve()

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation)
    // A failed operation must not block subsequent OCR or cleanup.
    this.operationQueue = result.then(() => undefined, () => undefined)
    return result
  }

  private getLanguages(options?: OcrTesseractConfig): LanguageCode[] {
    const langs = options?.langs
    const selected = langs
      ? (Object.keys(langs) as LanguageCode[]).filter((lang) => langs[lang] === true)
      : []
    if (langs && selected.length === 0) {
      logger.warn('Empty langs option. Fallback to defaultLangs.')
    }
    return (selected.length > 0 ? selected : [...defaultLangs]).sort()
  }

  async getWorker(options?: OcrTesseractConfig): Promise<Tesseract.Worker> {
    const langsArray = this.getLanguages(options)
    return this.enqueue(() => this.getWorkerInternal(langsArray))
  }

  private async getWorkerInternal(langsArray: LanguageCode[]): Promise<Tesseract.Worker> {
    logger.debug('langsArray', langsArray)
    if (!this.worker || this.previousLangs.join('+') !== langsArray.join('+')) {
      await this.disposeWorker()
      logger.debug('use langsArray to create worker', langsArray)
      const cachePath = await this._getCacheDir()
      const langPath = await this._getLangPath(langsArray, cachePath)
      const promise = new Promise<Tesseract.Worker>((resolve, reject) => {
        let initializationFailed = false
        const rejectInitialization = (error: unknown) => {
          initializationFailed = true
          reject(error)
        }
        createWorker(langsArray, undefined, {
          langPath,
          cachePath,
          logger: (m) => logger.debug('From worker', m),
          errorHandler: (e) => {
            logger.error('Worker Error', e)
            rejectInitialization(e)
          }
        })
          .then(async (worker) => {
            // An error callback can reject before createWorker settles.
            if (initializationFailed) {
              await worker.terminate().catch((error) => logger.error('Failed to terminate initialization worker', error))
              return
            }
            resolve(worker)
          })
          .catch(rejectInitialization)
      })
      this.worker = await promise
      this.previousLangs = [...langsArray]
    }
    return this.worker
  }

  private async imageOcr(file: ImageFileMetadata, langsArray: LanguageCode[]): Promise<OcrResult> {
    const stat = await fs.promises.stat(file.path)
    if (stat.size > MB_SIZE_THRESHOLD * MB) {
      throw new Error(`This image is too large (max ${MB_SIZE_THRESHOLD}MB)`)
    }
    const worker = await this.getWorkerInternal(langsArray)
    const buffer = await loadOcrImage(file)
    const result = await worker.recognize(buffer)
    return { text: result.data.text }
  }

  public ocr = async (file: SupportedOcrFile, options?: OcrTesseractConfig): Promise<OcrResult> => {
    if (!isImageFileMetadata(file)) {
      throw new Error('Only image files are supported currently')
    }
    const langsArray = this.getLanguages(options)
    return this.enqueue(() => this.imageOcr(file, langsArray))
  }

  private async _getLangPath(langs: LanguageCode[], cachePath: string): Promise<string> {
    const cached = await Promise.all(
      langs.map((lang) =>
        fs.promises
          .access(path.join(cachePath, `${lang}.traineddata`), fs.constants.R_OK)
          .then(() => true)
          .catch(() => false)
      )
    )
    if (cached.every(Boolean)) {
      return ''
    }
    const country = await getIpCountry()
    return country.toLowerCase() === 'cn' ? TesseractLangsDownloadUrl.CN : ''
  }

  private async _getCacheDir(): Promise<string> {
    const cacheDir = path.join(app.getPath('userData'), 'tesseract')
    // use access to check if the directory exists
    if (
      !(await fs.promises
        .access(cacheDir, fs.constants.F_OK)
        .then(() => true)
        .catch(() => false))
    ) {
      await fs.promises.mkdir(cacheDir, { recursive: true })
    }
    return cacheDir
  }

  private async disposeWorker(): Promise<void> {
    const worker = this.worker
    this.worker = null
    this.previousLangs = []
    if (worker) {
      await worker.terminate()
    }
  }

  async dispose(): Promise<void> {
    return this.enqueue(() => this.disposeWorker())
  }
}

export const tesseractService = new TesseractService()
