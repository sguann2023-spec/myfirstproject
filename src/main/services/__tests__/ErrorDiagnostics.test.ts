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

  it('classifies the localized macOS "空间不足" save failure as disk space', () => {
    const diagnostic = createErrorDiagnostic(
      'update-error',
      'download',
      new Error('您不能存储文件“7f49577a.zip”，因为空间不足。: 空间不足。. 请从该宗卷移除一些文件，然后再试一次。')
    )
    expect(diagnostic.code).toBe('UPDATE_DISK_SPACE')
    expect(diagnostic.guidance).toContain('磁盘空间不足')
    expect(diagnostic.guidance).toContain('设置 → 通用')
    expect(diagnostic.guidance).toContain('清理缓存数据')
  })

  it('classifies a reserved broker port as a port issue, not file permission', () => {
    const diagnostic = loginError(
      "Error invoking remote method 'app:initialize-login-services': Error: Database initialization failed: listen EACCES: permission denied 127.0.0.1:58211"
    )
    expect(diagnostic.code).toBe('LOGIN_INIT_PORT')
    expect(diagnostic.guidance).toContain('端口')
    expect(diagnostic.guidance).not.toContain('以管理员身份运行')
  })
})

describe('createErrorDiagnostic update network guidance', () => {
  const updateError = (message: string) => createErrorDiagnostic('update-error', 'download', new Error(message))

  it.each([
    'net::ERR_QUIC_PROTOCOL_ERROR',
    'net::ERR_HTTP2_PROTOCOL_ERROR',
    'net::ERR_CONNECTION_RESET',
    'net::ERR_CONNECTION_CLOSED',
    'net::ERR_TIMED_OUT',
    'net::ERR_NETWORK_CHANGED'
  ])('classifies %s as a network/package issue with retry guidance', (message) => {
    const diagnostic = updateError(message)
    expect(diagnostic.code).toBe('UPDATE_NETWORK_OR_PACKAGE')
    expect(diagnostic.guidance).toContain('网络')
    expect(diagnostic.guidance).not.toContain('更新失败不影响继续登录')
  })

  it('keeps checksum failures under network/package guidance', () => {
    const diagnostic = updateError('sha512 checksum mismatch, expected abc, got def')
    expect(diagnostic.code).toBe('UPDATE_NETWORK_OR_PACKAGE')
  })

  it('classifies the macOS ditto "No space left on device" install failure as disk space', () => {
    const diagnostic = updateError(
      'ditto: /Users/x/Library/Caches/com.vectcut.app.ShipIt/update.abc/流光剪辑.app/Contents/Resources/app.asar: No space left on device\nditto: Couldn\'t read pkzip signature.'
    )
    expect(diagnostic.code).toBe('UPDATE_DISK_SPACE')
    expect(diagnostic.guidance).toContain('磁盘空间不足')
  })
})