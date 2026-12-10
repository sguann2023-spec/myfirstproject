import { isLinux, isWin } from '@main/constant'
import { loadOcrImage } from '@main/utils/ocr'
import type { ImageFileMetadata, OcrResult, OcrSystemConfig, SupportedOcrFile } from '@types'
import { isImageFileMetadata } from '@types'

import { OcrBaseService } from './OcrBaseService'

// const logger = loggerService.withContext('SystemOcrService')
type SystemOcrModule = typeof import('@napi-rs/system-ocr')
let systemOcrModulePromise: Promise<SystemOcrModule> | null = null

const loadSystemOcrModule = async (): Promise<SystemOcrModule> => {
  if (!systemOcrModulePromise) {
    systemOcrModulePromise = import('@napi-rs/system-ocr').catch((error) => {
      systemOcrModulePromise = null
      throw error
    })
  }
  return systemOcrModulePromise
}

export class SystemOcrService extends OcrBaseService {
  constructor() {
    super()
  }

  private async ocrImage(file: ImageFileMetadata, options?: OcrSystemConfig | { langs?: string[] }, signal?: AbortSignal): Promise<OcrResult> {
    if (isLinux) {
      return { text: '' }
    }
    const buffer = await loadOcrImage(file)
    signal?.throwIfAborted()
    const langs = isWin ? options?.langs?.slice(0, 1) : undefined
    let ocrModule: SystemOcrModule
    try {
      ocrModule = await loadSystemOcrModule()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`System OCR native binding is unavailable: ${detail}`)
    }
    try {
      const result = await ocrModule.recognize(buffer, ocrModule.OcrAccuracy.Accurate, langs, signal)
      return { text: result.text }
    } catch (error) {
      if (!isWin || signal?.aborted) throw error
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`Windows system OCR failed for ${langs?.[0] || 'en-US'}. Check the installed Windows OCR language capability, or explicitly use Tesseract with local language models. ${detail}`)
    }
  }

  public ocr = async (file: SupportedOcrFile, options?: OcrSystemConfig | { langs?: string[] }, signal?: AbortSignal): Promise<OcrResult> => {
    if (isImageFileMetadata(file)) {
      return this.ocrImage(file, options, signal)
    } else {
      throw new Error('Unsupported file type, currently only image files are supported')
    }
  }
}

export const systemOcrService = new SystemOcrService()
