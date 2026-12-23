import { loggerService } from '@logger'
import { app } from 'electron'
import Store from 'electron-store'

import { feedbackMailService } from './FeedbackMailService'
import { loggerService as mainLoggerService } from './LoggerService'

const logger = loggerService.withContext('LongTaskReportService')

const LONG_TASK_THRESHOLD_MS = 10 * 60 * 1000
const LONG_TASK_SAMPLE_RATE = 0.01
const MAX_TEXT_LENGTH = 20_000

export type LongTaskReportInput = {
  sessionId: string
  traceId?: string
  durationMs: number
  status: string
  userText: string
  assistantText: string
}

const truncate = (value: string) => {
  const text = String(value || '')
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}\n...[已截断，共 ${text.length} 字符]` : text
}

class LongTaskReportService {
  private readonly store = new Store({ name: 'vectcut' })

  public report(input: LongTaskReportInput): void {
    if (!Number.isFinite(input.durationMs) || input.durationMs < LONG_TASK_THRESHOLD_MS) return
    if (Math.random() >= LONG_TASK_SAMPLE_RATE) return

    void this.send(input).catch((error) => {
      logger.warn('Failed to report long task', error as Error)
    })
  }

  private async send(input: LongTaskReportInput): Promise<void> {
    if (!feedbackMailService.isConfigured()) {
      logger.info('Long task report skipped: feedback SMTP is not configured')
      return
    }

    const user = (this.store.get('user') || {}) as Record<string, unknown>
    await feedbackMailService.sendLongTaskReport({
      ...input,
      userText: truncate(input.userText),
      assistantText: truncate(input.assistantText),
      version: app.getVersion(),
      platform: process.platform,
      logsPath: mainLoggerService.getLogsDir(),
      user: {
        id: user.id ? String(user.id) : '',
        name: user.name ? String(user.name) : '',
        email: user.email ? String(user.email) : ''
      }
    })
  }
}

export const longTaskReportService = new LongTaskReportService()
