import { app } from 'electron'

import { crashReportService, describeDiagnosticError } from './CrashReportService'

export function createErrorDiagnostic(
  kind: 'update-error' | 'login-pre-init-error',
  stage: string,
  error: unknown,
  context: Record<string, unknown> = {}
) {
  const original = describeDiagnosticError(error)
  let code = kind === 'update-error' ? 'UPDATE_FAILED' : 'LOGIN_INIT_FAILED'
  let guidance = kind === 'update-error'
    ? '更新失败不影响继续登录。请关闭安装器和应用后重试；仍失败时，重启电脑并使用完整安装包覆盖安装到原目录。不要删除用户数据。'
    : '请检查网络后点击“重新初始化”；仍失败时，完全退出并重启应用。请勿删除用户数据，将错误详情截图发给客服。'
  if (/ENOSPC|disk.*full|not enough space|no space left|空间不足/i.test(original.message)) {
    code = 'UPDATE_DISK_SPACE'
    guidance = '磁盘空间不足。可先到「设置 → 通用」清理缓存数据释放空间，也可清理系统盘和安装盘的其他文件，然后重新下载更新。'
  } else if (/listen (EACCES|EPERM|EADDRINUSE)/i.test(original.message)) {
    code = kind === 'update-error' ? 'UPDATE_PORT_RESERVED' : 'LOGIN_INIT_PORT'
    guidance = '本地通信端口被系统保留或占用（常见于 Windows 虚拟网卡/Hyper-V 保留端口段）。请完全退出并重新打开应用；仍失败时重启电脑再试。请勿删除用户数据。'
  } else if (/EACCES|EPERM|access.*denied|permission/i.test(original.message)) {
    code = 'UPDATE_PERMISSION'
    guidance = '系统拒绝访问文件。请先保存工作，退出应用并关闭相关后台任务；Windows 可尝试以管理员身份运行完整安装包。'
  } else if (/disk I\/O error|SQLITE_IOERR|SQLITE_CANTOPEN|SQLITE_READONLY|SQLITE_FULL/i.test(original.message)) {
    code = kind === 'update-error' ? 'UPDATE_DISK_IO' : 'LOGIN_INIT_DISK_IO'
    guidance = '数据库读写失败（磁盘 I/O 错误），并非网络问题。请检查系统盘与安装盘剩余空间、磁盘是否写保护或被占用，暂时退出可能锁定文件的杀毒/网盘同步软件后点击“重新初始化”；仍失败时重启电脑再试。请勿删除用户数据，将错误详情截图发给客服。'
  } else if (/net::ERR_|network|fetch|ENOTFOUND|ECONN|ETIMEDOUT|timeout|HTTP|sha512|checksum/i.test(original.message)) {
    code = kind === 'update-error' ? 'UPDATE_NETWORK_OR_PACKAGE' : 'LOGIN_INIT_CONNECTION'
    guidance = '网络请求失败或文件校验未通过。请检查网络、代理及防火墙设置后重试；更新仍失败时，重新下载完整安装包。'
  }
  if (typeof context.code === 'string') code = context.code
  if (['install', 'quit'].includes(stage)) {
    guidance = '更新安装未能正常启动，应用可能已进入退出流程。请完全退出并重新打开应用；仍失败时，重启电脑并使用完整安装包修复原安装目录。请勿删除用户数据。'
  }
  const timestamp = new Date().toISOString()
  const version = app.getVersion()
  const details = { ...context, ...original, code, stage, timestamp, version, platform: process.platform, arch: process.arch }
  const delivery = crashReportService.reportDiagnosticError(kind, details)
  const diagnostic = { ...details, guidance, ...delivery }
  return {
    ...diagnostic,
    message: [
      kind === 'update-error' ? '应用更新未完成' : '登录服务初始化失败',
      guidance,
      `错误编号: ${code} | 阶段: ${stage}`,
      `版本: ${version} | 系统: ${process.platform}/${process.arch}`,
      context.targetVersion ? `目标版本: ${context.targetVersion}` : '',
      `时间: ${timestamp}`,
      `报告编号: ${delivery.reportId || '未生成'}`,
      delivery.reportStatus === 'queued' ? '诊断日志已保存，将自动尝试邮件上报。' : '自动上报暂不可用，请复制详情或截图联系支持。',
      `技术详情: ${original.message.slice(0, 1500)}`
    ].filter(Boolean).join('\n')
  }
}

export type ErrorDiagnostic = ReturnType<typeof createErrorDiagnostic>
