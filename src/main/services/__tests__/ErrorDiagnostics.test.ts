import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getVersion: () => '1.7.49' } }))
vi.mock('../CrashReportService', () => ({
  describeDiagnosticError: (error: any) => ({ message: error?.message || String(error), stack: error?.stack }),
  crashReportService: { reportDiagnosticError: () => ({ reportId: 'test-report', reportStatus: 'queued' }) }
}))

import { createErrorDiagnostic } from '../ErrorDiagnostics'

const loginError = (message: string) =>
  createErrorDiagnostic('login-pre-init-error', 'login-services', new Error(message))

describe('createErrorDiagnostic disk I/O guidance', () => {
  it('gives disk-specific recovery for a SQLite disk I/O error instead of "check network"', () => {
    const diagnostic = loginError(
      "Error invoking remote method 'app:initialize-login-services': Error: Database initialization failed: disk I/O error"
    )
    expect(diagnostic.code).toBe('LOGIN_INIT_DISK_IO')
    expect(diagnostic.guidance).toContain('磁盘 I/O 错误')
    expect(diagnostic.guidance).not.toContain('请检查网络')
    expect(diagnostic.message).toContain('磁盘 I/O 错误')
  })

  it('still classifies network failures as connection issues', () => {
    const diagnostic = loginError('Login services failed: fetch ETIMEDOUT')
    expect(diagnostic.code).toBe('LOGIN_INIT_CONNECTION')
  })

  it('still classifies a full disk as disk space', () => {
    const diagnostic = loginError('ENOSPC: no space left on device')
    expect(diagnostic.code).toBe('UPDATE_DISK_SPACE')
  })
})