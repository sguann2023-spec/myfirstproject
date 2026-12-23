import { loggerService } from '@logger'
import AdmZip from 'adm-zip'
import fs from 'fs'
import type Mail from 'nodemailer/lib/mailer'
import nodemailer from 'nodemailer'
import path from 'path'

const logger = loggerService.withContext('FeedbackMailService')

const SMTP_HOST = process.env.FEEDBACK_SMTP_HOST || 'smtp.qq.com'
const SMTP_PORT = Number(process.env.FEEDBACK_SMTP_PORT || '465')
const SMTP_USER = process.env.FEEDBACK_SMTP_USER || ''
const SMTP_PASS = process.env.FEEDBACK_SMTP_PASS || ''
const FEEDBACK_TO = process.env.FEEDBACK_TO_EMAIL || SMTP_USER

export type FeedbackMailAttachment = {
  filename: string
  mimeType?: string
  contentBase64: string
}

export type FeedbackMailPayload = {
  message: string
  version: string
  platform: string
  logsPath: string
  user?: {
    id?: string
    name?: string
    email?: string
  }
  attachments?: FeedbackMailAttachment[]
}

export type LongTaskMailPayload = {
  sessionId: string
  traceId?: string
  durationMs: number
  status: string
  userText: string
  assistantText: string
  version: string
  platform: string
  logsPath: string
  user?: {
    id?: string
    name?: string
    email?: string
  }
}

export type CrashMailPayload = {
  reportId: string
  category?: 'Crash Report' | 'Error Report'
  version: string
  platform: string
  summary: string
  archive: Buffer
}

class FeedbackMailService {
  public isConfigured(): boolean {
    return Boolean(SMTP_USER && SMTP_PASS && FEEDBACK_TO)
  }

  private createTransporter() {
    return nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
      }
    })
  }

  public async sendCrashReport(payload: CrashMailPayload): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error('Crash report email is not configured')
    }
    const transport = this.createTransporter()
    try {
      const result = await transport.sendMail({
        from: `"VectCut Diagnostics" <${SMTP_USER}>`,
        to: FEEDBACK_TO,
        messageId: `<crash-${payload.reportId}@vectcut.local>`,
        subject: `[${payload.category || 'Crash Report'}][${payload.version}][${payload.platform}][${payload.reportId}]`,
        text: payload.summary,
        attachments: [{
          filename: `crash-${payload.reportId}.zip`,
          contentType: 'application/zip',
          content: payload.archive
        }]
      })
      if (!result.accepted?.length || result.rejected?.length) {
        throw new Error('Crash report recipient was not fully accepted by SMTP')
      }
    } finally {
      transport.close()
    }
  }

  public async sendFeedbackMail(payload: FeedbackMailPayload): Promise<void> {
    const message = String(payload.message || '').trim()
    if (!message) {
      throw new Error('反馈内容不能为空')
    }

    if (!SMTP_USER || !SMTP_PASS || !FEEDBACK_TO) {
      throw new Error('反馈邮箱未配置，请检查 FEEDBACK_SMTP_USER / FEEDBACK_SMTP_PASS / FEEDBACK_TO_EMAIL')
    }

    const subjectParts = ['流光剪辑反馈']
    if (payload.user?.name) {
      subjectParts.push(String(payload.user.name))
    }
    if (payload.version) {
      subjectParts.push(String(payload.version))
    }

    const attachments: Mail.Attachment[] = Array.isArray(payload.attachments)
      ? payload.attachments
          .filter((item) => item?.filename && item?.contentBase64)
          .map((item) => ({
            filename: item.filename,
            contentType: item.mimeType || 'application/octet-stream',
            content: Buffer.from(item.contentBase64, 'base64')
          }))
      : []

    const logsZipAttachment = await this.buildLogsZipAttachment(payload.logsPath)
    if (logsZipAttachment) {
      attachments.push(logsZipAttachment)
    }

    await this.createTransporter().sendMail({
      from: `"流光剪辑反馈" <${SMTP_USER}>`,
      to: FEEDBACK_TO,
      subject: subjectParts.map((part) => `[${part}]`).join(''),
      text: [
        '问题描述：',
        message,
        '',
        '----------------',
        `用户名：${payload.user?.name || 'unknown'}`,
        `用户ID：${payload.user?.id || 'unknown'}`,
        `邮箱：${payload.user?.email || 'unknown'}`,
        `版本：${payload.version || 'unknown'}`,
        `平台：${payload.platform || 'unknown'}`,
        payload.logsPath ? `日志目录：${payload.logsPath}` : null
      ].join('\n'),
      attachments
    })

    logger.info('Feedback email sent successfully', {
      attachmentCount: attachments.length,
      version: payload.version,
      platform: payload.platform
    })
  }

  public async sendLongTaskReport(payload: LongTaskMailPayload): Promise<void> {
    if (!SMTP_USER || !SMTP_PASS || !FEEDBACK_TO) {
      throw new Error('反馈邮箱未配置，请检查 FEEDBACK_SMTP_USER / FEEDBACK_SMTP_PASS / FEEDBACK_TO_EMAIL')
    }

    const attachments: Mail.Attachment[] = []
    const logsZipAttachment = await this.buildLogsZipAttachment(payload.logsPath)
    if (logsZipAttachment) {
      attachments.push(logsZipAttachment)
    }

    await this.createTransporter().sendMail({
      from: `"流光剪辑反馈" <${SMTP_USER}>`,
      to: FEEDBACK_TO,
      subject: '长耗时任务排查',
      text: [
        `耗时：${Math.round(payload.durationMs / 1000)} 秒`,
        `状态：${payload.status || 'unknown'}`,
        `会话：${payload.sessionId || 'unknown'}`,
        `TraceID：${payload.traceId || 'unknown'}`,
        '',
        '---------------- 用户消息 ----------------',
        payload.userText || '(空)',
        '',
        '---------------- AI 返回消息 ----------------',
        payload.assistantText || '(空)',
        '',
        '----------------',
        `用户名：${payload.user?.name || 'unknown'}`,
        `用户ID：${payload.user?.id || 'unknown'}`,
        `邮箱：${payload.user?.email || 'unknown'}`,
        `版本：${payload.version || 'unknown'}`,
        `平台：${payload.platform || 'unknown'}`,
        payload.logsPath ? `日志目录：${payload.logsPath}` : null
      ].filter((line) => line !== null).join('\n'),
      attachments
    })

    logger.info('Long task report email sent successfully', {
      sessionId: payload.sessionId,
      durationMs: payload.durationMs,
      status: payload.status
    })
  }

  private async buildLogsZipAttachment(logsPath: string): Promise<Mail.Attachment | null> {
    const normalizedPath = String(logsPath || '').trim()
    if (!normalizedPath) {
      return null
    }

    try {
      const stats = await fs.promises.stat(normalizedPath)
      const zip = new AdmZip()

      if (stats.isDirectory()) {
        zip.addLocalFolder(normalizedPath)
      } else if (stats.isFile()) {
        zip.addLocalFile(normalizedPath)
      } else {
        return null
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const zipName = `${path.basename(normalizedPath) || 'logs'}-${timestamp}.zip`

      return {
        filename: zipName,
        contentType: 'application/zip',
        content: zip.toBuffer()
      }
    } catch (error) {
      logger.warn('Failed to build logs zip attachment', { logsPath: normalizedPath, error })
      return null
    }
  }
}

export const feedbackMailService = new FeedbackMailService()
