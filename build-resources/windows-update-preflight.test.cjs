const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const nsis = fs.readFileSync(path.join(__dirname, 'installer.nsh'), 'utf8').replace(/\r\n/g, '\n')
const ps = fs.readFileSync(path.join(__dirname, 'windows-update-preflight.ps1'), 'utf8')
const diagnostic = fs.readFileSync(path.join(__dirname, 'windows-update-diagnostic.ps1'), 'utf8')
const purge = fs.readFileSync(path.join(__dirname, 'windows-update-purge.ps1'), 'utf8')
const integration = fs.readFileSync(path.join(__dirname, 'windows-update-preflight.integration.ps1'), 'utf8')
const patch = fs.readFileSync(path.join(__dirname, '../patches/app-builder-lib@26.8.1.patch'), 'utf8')
// pnpm applies patchedDependencies into a *_patch_hash=* directory; require it
// so the contract below fails loudly when the patch stops being applied.
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const builder = fs.realpathSync(path.dirname(builderRequire.resolve('app-builder-lib/package.json')))
// pnpm shortens long store paths on Windows, so check the installed macro,
// not the store directory name.
if (!fs.readFileSync(path.join(builder, 'templates/nsis/include/extractAppPackage.nsh'), 'utf8').includes('!insertmacro customVerifyInstalledPayload')) {
  throw new Error('VectCut app-builder-lib installer patch is not applied')
}
const readTemplate = name => fs.readFileSync(path.join(builder, 'templates/nsis', name), 'utf8')

test('preflight matches installed builder registry resolution and uninstall scopes', () => {
  const util = readTemplate('include/installUtil.nsh')
  assert.match(util, /UNINSTALL_REGISTRY_KEY_2/)
  assert.match(util, /readReg \$installationDir.*INSTALL_REGISTRY_KEY.*InstallLocation/)
  assert.match(nsis, /ReadRegStr \$3 \$\{ROOT\}.*UNINSTALL_REGISTRY_KEY.*UninstallString/)
  assert.match(nsis, /UNINSTALL_REGISTRY_KEY_2/)
  assert.match(nsis, /ReadRegStr \$4 \$\{ROOT\}.*INSTALL_REGISTRY_KEY.*InstallLocation/)
  assert.match(nsis, /Call GetInQuotes[\s\S]*Call GetFileParent/)
  assert.match(nsis, /PreflightOldInstallation SHELL_CONTEXT[\s\S]*\$installMode == "all"[\s\S]*PreflightOldInstallation HKCU/)
  assert.match(nsis, /-InstallDirectory "\$4"/)
  assert.doesNotMatch(nsis, /-InstallDirectory "\$INSTDIR"/)
  const section = readTemplate('installSection.nsh')
  assert.ok(section.indexOf('CHECK_APP_RUNNING') < section.indexOf('!insertmacro uninstallOldVersion SHELL_CONTEXT'))
  assert.match(section, /\$installMode == "all"[\s\S]*uninstallOldVersion HKEY_CURRENT_USER/)
})
test('elevated inner hook establishes machine scope before preflight', () => {
  const init = nsis.slice(nsis.indexOf('!macro customInit'), nsis.indexOf('!macro customInstall\n'))
  assert.match(init, /UAC_IsInnerInstance[\s\S]*setInstallModePerAllUsers[\s\S]*customCheckAppRunning/)
  assert.match(readTemplate('installSection.nsh'), /ifNot.*UAC_IsInnerInstance[\s\S]*CHECK_APP_RUNNING/)
  const installer = readTemplate('installer.nsi')
  assert.ok(installer.indexOf('!insertmacro initMultiUser') < installer.indexOf('!insertmacro customInit'))
})
test('termination is handle-bound, identity checked, scoped and never tree-wide', () => {
  assert.match(ps, /\$null = \$live.Handle[\s\S]*\$live.StartTime[\s\S]*\$process.ExecutablePath[\s\S]*\$live.Kill\(\)/)
  assert.match(ps, /\$root = \$fullRoot \+ '\\'/)
  assert.match(ps, /\$live.Id -eq \$InstallerProcessId/)
  assert.doesNotMatch(ps, /Stop-Process|taskkill|\.Kill\(\$true\)/i)
  assert.doesNotMatch(ps, /GetFileName\(\$exe\).*UninstallerName/)
})
test('termination identity is compared against a same-source start time snapshot', () => {
  assert.match(ps, /function New-BlockingProcess[\s\S]*Get-Process -Id \$process\.ProcessId[\s\S]*\$startTime = \$inspected\.StartTime[\s\S]*StartTime = \$startTime/)
  assert.match(ps, /\$blocked \+= New-BlockingProcess \$process \$exe/)
  assert.match(ps, /\$liveStarted = \$live\.StartTime[\s\S]*\$process\.StartTime[\s\S]*TotalSeconds\) -ge 2/)
  // CIM CreationDate has different precision and time zone semantics than
  // Process.StartTime; comparing them rejected every live process.
  assert.doesNotMatch(ps, /CreationDate/)
  // A skipped process must explain itself to the user, not only in the log.
  assert.match(ps, /Skipped: \$why/)
})

test('every blocking stage is bounded and the probe reports its cost', () => {
  assert.match(ps, /\[int\]\$TotalTimeoutSeconds = 540/)
  assert.match(ps, /\[int\]\$CimTimeoutSeconds = 30/)
  assert.match(ps, /Get-CimInstance Win32_Process -OperationTimeoutSec \$CimTimeoutSeconds/)
  assert.match(ps, /Assert-WithinBudget 'the graceful quit wait'/)
  assert.match(ps, /Assert-WithinBudget 'process termination'/)
  assert.match(ps, /Assert-WithinBudget "the exclusive file probe/)
  assert.match(ps, /Probe completed files=\$script:probedFiles/)
})

test('installer keeps the deadline above the probe cost and explains timeouts', () => {
  assert.match(nsis, /\/TIMEOUT=600000/)
  assert.match(nsis, /-TotalTimeoutSeconds 540/)
  // A killed PowerShell returns no output, so the dialog must state the timeout.
  assert.match(nsis, /\$\{If\} \$2 == "timeout"\s+StrCpy \$1 "更新前检查超时/)
})

test('persistent diagnostics and exclusive probes fail closed', () => {
  assert.match(nsis, /-LogPath "\$TEMP\\vectcut-update-preflight-\$0.log"/)
  assert.match(ps, /Add-Content -LiteralPath \$LogPath/)
  assert.match(ps, /Exclusive probe failed/)
  assert.match(ps, /ReparsePoint/)
  assert.match(ps, /\[IO.File\]::Open\(\$item.FullName, 'Open', 'Read', 'None'\)/)
  assert.match(ps, /Get-BlockingProcesses\)\.Count/)
  assert.match(ps, /exit 1/)
})

test('original Windows app handoff is independently checked with PID, path and creation identity', () => {
  assert.match(ps, /\$env:VECTCUT_UPDATE_APP_PID/)
  assert.match(ps, /\$env:VECTCUT_UPDATE_APP_PATH/)
  assert.match(ps, /\$env:VECTCUT_UPDATE_APP_CREATED/)
  assert.match(ps, /Get-Process -Id \$expectedPid/)
  assert.match(ps, /\$created - \$expectedCreated/)
  assert.match(ps, /\$expectedPath.StartsWith\(\$root/)
  assert.match(ps, /\$exe = \$inspected.Path/)
  assert.match(ps, /already exited; no main-process kill needed/)
  assert.doesNotMatch(nsis, /SetEnv|SetEnvironmentVariable|SetOutPath.*TEMP/i)
})

test('a failing old uninstaller delegates recovery, and a failed recovery blocks install', () => {
  assert.match(nsis, /!macro customUnInstallCheck\s+!insertmacro ReportOldUninstallFailure\s+!macroend/)
  assert.match(nsis, /!macro customUnInstallCheckCurrentUser\s+!insertmacro ReportOldUninstallFailure\s+!macroend/)
  const hook = nsis.slice(nsis.indexOf('!macro ReportOldUninstallFailure'), nsis.indexOf('!macro customUnInstallCheck\n'))
  assert.match(hook, /\$\{If\} \$R0 != 0/)
  assert.match(hook, /-Code "VECTCUT_UPDATE_UNINSTALL_FAILED" -Stage "uninstall"/)
  const util = readTemplate('include/installUtil.nsh')
  assert.match(util, /\$R5 > 5[\s\S]*customUnInstallCheck[\s\S]*Return[\s\S]*customUnInstallCheckCurrentUser[\s\S]*Return[\s\S]*MessageBox/)
  assert.match(util, /DoesNotExist:\s+StrCpy \$R0 2/)
  assert.match(hook, /\$2 == 0\s+\$\{ExitDo\}[\s\S]*\[VECTCUT_UPDATE_PURGE_FAILED\][\s\S]*\/SD IDCANCEL IDRETRY \+3\s+SetErrorLevel 2\s+Quit/)
  // The purge must resolve the same registry roots the uninstaller used and run
  // before the file copy writes the new version.
  assert.match(hook, /ReadRegStr \$4 SHELL_CONTEXT "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/)
  assert.match(hook, /ReadRegStr \$4 HKEY_CURRENT_USER "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/)
  assert.match(hook, /File "\/oname=\$PLUGINSDIR\\windows-update-purge.ps1" "\$\{WINDOWS_UPDATE_PURGE_SCRIPT\}"/)
  assert.match(hook, /Push \$5\s+Call GetInQuotes\s+Pop \$5/)
  assert.match(hook, /windows-update-purge.ps1" -InstallDirectory "\$4" -RegisteredUninstallerPath "\$5"/)
  assert.match(nsis, /!define WINDOWS_UPDATE_PURGE_SCRIPT/)
  // The silent uninstaller must leave the reason where the installer can report it.
  assert.match(patch, /FileWrite \$R8 "busy: \$R9/)
  assert.match(patch, /still running: /)
})

test('the purge empties the installation directory without removing its root', () => {
  assert.match(purge, /\[int\]\$TotalTimeoutSeconds = 300/)
  assert.match(purge, /Assert-WithinBudget 'the reparse scan'/)
  assert.match(purge, /Assert-WithinBudget 'the per-entry removal'/)
  assert.match(purge, /Refusing a volume root as installation directory/)
  assert.match(purge, /Cannot safely purge reparse point/)
  assert.match(purge, /Registered uninstaller does not match the old installation directory/)
  assert.match(purge, /Cannot safely purge reparse ancestor/)
  assert.match(purge, /No recognizable VectCut installation remains/)
  assert.match(purge, /'\/MIR', '\/R:2', '\/W:1'/)
  assert.match(purge, /Remove-Item -LiteralPath \$item\.FullName -Recurse -Force -ErrorAction Stop/)
  // Removing the root itself leaves it delete-pending while Explorer holds it.
  assert.doesNotMatch(purge, /Remove-Item[^\n]*-LiteralPath \$root/)
  assert.match(purge, /Installation directory is not empty/)
  assert.match(purge, /Write-UpdateDiagnostic 'VECTCUT_UPDATE_PURGE_FAILED' \$message 'purge' \$LogPath/)
  assert.match(purge, /exit 1/)
})

test('standalone uninstaller keeps standard builder check', () => {
  const installerOnly = nsis.slice(nsis.indexOf('!ifndef BUILD_UNINSTALLER'), nsis.indexOf('!endif ; BUILD_UNINSTALLER'))
  assert.equal((nsis.match(/!macro customCheckAppRunning/g) || []).length, 1)
  assert.match(installerOnly, /!macro customCheckAppRunning/)
})

test('file copy uses per-file robocopy and update uninstall keeps install root', () => {
  const extract = readTemplate('include/extractAppPackage.nsh')
  // Shell CopyFiles must no longer be the primary copy path.
  assert.match(extract, /nsExec::ExecToLog `"\$SYSDIR\\Robocopy.exe" "\$PLUGINSDIR\\7z-out" "\$OUTDIR" \/E \/IS \/IT \/COPY:DAT \/DCOPY:DAT \/R:1 \/W:1 \/NFL \/NDL \/NP \/NJH`/)
  // Exit codes 0-7 are success (1 = files copied); >= 8 falls into the retry loop.
  assert.match(extract, /\$\{elseif\} \$R0 < 8\s+Goto DoneExtract7za/)
  // Degrade to stock behavior when robocopy itself cannot be launched.
  assert.match(extract, /robocopy unavailable, falling back to CopyFiles[\s\S]*CopyFiles \/SILENT "\$PLUGINSDIR\\7z-out\\\*" \$OUTDIR/)
  // Custom failure handling is opt-in; other builder consumers keep stock UI.
  assert.match(extract, /LoopExtract7za:[\s\S]*!ifmacrodef customFileCopyFailed\s+!insertmacro customFileCopyFailed\s+!else\s+MessageBox MB_RETRYCANCEL\|MB_ICONEXCLAMATION "\$\(appCannotBeClosed\)"[\s\S]*RetryExtract7za:/)
  assert.match(extract, /\$\{orif\} \$R0 == "error"\s+\$\{orif\} \$R0 == "timeout"/)
  assert.match(patch, /\+\s+!insertmacro customFileCopyFailed/)

  const uninstaller = readTemplate('uninstaller.nsh')
  // Updates purge the contents via robocopy /MIR but must keep the install root.
  assert.match(uninstaller, /\$\{if\} \$\{isUpdated\}[\s\S]*empty-for-purge[\s\S]*\/MIR \/R:1 \/W:1/)
  // Robocopy unavailable/failed degrades to stock full removal.
  assert.match(uninstaller, /\$\{orif\} \$R0 >= 8[\s\S]*?RMDir \/r \$INSTDIR/)
  // Regular uninstall still removes the whole installation directory.
  assert.match(uninstaller, /\$\{else\}\s+# Remove all files[\s\S]*RMDir \/r \$INSTDIR/)
  // The stock root removal must not run unconditionally anymore.
  assert.doesNotMatch(uninstaller, /SetOutPath \$TEMP\s+RMDir \/r \$INSTDIR/)
})

test('space check uses the install and staging volumes before uninstall', () => {
  const check = nsis.slice(nsis.indexOf('!macro CheckWindowsInstallSpace'), nsis.indexOf('!macro customCheckAppRunning'))
  assert.match(check, /APP_64_UNPACKED_SIZE[\s\S]*\$\{GetRoot\} "\$TEMP" \$0[\s\S]*\$\{GetRoot\} "\$INSTDIR" \$1/)
  assert.match(check, /\$0 == \$1\s+IntOp \$3 \$3 \+ \$2[\s\S]*VECTCUT_UPDATE_SPACE_LOW[\s\S]*SetErrorLevel 2\s+Quit/)
  assert.match(nsis, /!macro customCheckAppRunning\s+!insertmacro CheckWindowsInstallSpace[\s\S]*PreflightOldInstallation SHELL_CONTEXT/)
})

test('copy failure shows a numbered version-specific repair guide and retries safely', () => {
  const copy = nsis.slice(nsis.indexOf('!macro customFileCopyFailed'), nsis.indexOf('!ifndef BUILD_UNINSTALLER'))
  assert.match(copy, /\[VECTCUT_UPDATE_COPY_FAILED\].*\$\{VERSION\}/)
  for (const instruction of ['完整安装包', '管理员', '原目录', '修复']) assert.ok(copy.includes(instruction))
  assert.match(copy, /-Code "VECTCUT_UPDATE_COPY_FAILED" -Stage "copy" -LogPath "\$TEMP\\vectcut-update-preflight-\$0.log" -Message "Update \$\{VERSION\}/)
  assert.match(copy, /\/SD IDCANCEL IDCANCEL AbortExtract7za IDRETRY RetryExtract7za/)
  // Preserve the caller's registers and leave both ExecToStack values balanced.
  assert.match(copy, /Push \$0\s+Push \$1[\s\S]*Pop \$0\s+Pop \$1\s+Pop \$1\s+Pop \$0/)
})

test('copy retries never bypass verification and cancel returns failure before registration', () => {
  const extract = readTemplate('include/extractAppPackage.nsh')
  assert.match(extract, /!ifmacrodef customFileCopyFailed\s+# An unverified[^\n]*\n\s+Goto AbortExtract7za\s+!else[\s\S]*AbortExtract7za:\s+SetErrorLevel 2\s+Quit/)
  assert.match(extract, /DoneExtract7za:\s+!ifmacrodef customVerifyInstalledPayload\s+!insertmacro customVerifyInstalledPayload "\$PLUGINSDIR\\7z-out"/)
  const verify = nsis.slice(nsis.indexOf('!macro customVerifyInstalledPayload'), nsis.indexOf('; The old uninstaller'))
  assert.match(verify, /\$\{STAGING\}\\\$\{APP_EXECUTABLE_FILENAME\}[\s\S]*\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}/)
  assert.match(verify, /\$\{STAGING\}\\resources\\app\.asar[\s\S]*\$INSTDIR\\resources\\app\.asar/)
  assert.match(verify, /\$R0 == 128[\s\S]*\$R2 == 128[\s\S]*\$0 == \$1[\s\S]*\$2 == \$3/)
  assert.match(verify, /\/SD IDCANCEL IDRETRY RetryExtract7za\s+Goto AbortExtract7za/)
  assert.match(readTemplate('installSection.nsh'), /!insertmacro installApplicationFiles\s+!insertmacro registryAddInstallInfo/)
})

test('Visual C++ Redistributable failures record diagnostics before aborting', () => {
  const install = nsis.slice(nsis.indexOf('!macro customInstall\n'))
  assert.match(install, /-Code "VECTCUT_UPDATE_VCREDIST_FAILED" -Stage "vcredist"[\s\S]*MessageBox[\s\S]*Abort/)
  assert.match(install, /VCRedistMissing:[\s\S]*-Code "VECTCUT_UPDATE_VCREDIST_MISSING" -Stage "vcredist"[\s\S]*MessageBox[\s\S]*Abort/)
})

test('diagnostic JSON uses the environment destination, escaped fields and UTC timestamp', () => {
  assert.match(diagnostic, /\$destination = \$env:VECTCUT_UPDATE_DIAGNOSTIC_FILE/)
  assert.match(diagnostic, /IsNullOrWhiteSpace\(\$destination\)\) \{ return \}/)
  assert.match(diagnostic, /code = \$Code\s+message = \$Message\s+stage = \$Stage\s+timestamp = \[DateTime\]::UtcNow.ToString\('o'\)/)
  assert.match(diagnostic, /ConvertTo-Json -Compress/)
  assert.match(diagnostic, /CreateDirectory\(\$parent\)/)
  assert.match(diagnostic, /WriteAllText\(\$destination, \$json, \(New-Object System.Text.UTF8Encoding\(\$false\)\)\)/)
  assert.match(diagnostic, /catch \{[\s\S]*Write-Warning/)
  assert.doesNotMatch(diagnostic, /\bthrow\b|\bexit 1\b/)
  assert.match(nsis, /File "\/oname=\$PLUGINSDIR\\windows-update-diagnostic.ps1" "\$\{WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT\}"/)
})

test('diagnostic import preserves preflight parameters while keeping installer CLI compatible', () => {
  const entrypoint = diagnostic.slice(0, diagnostic.indexOf('function Get-PreflightLogTail'))
  for (const name of ['Code', 'Message', 'Stage', 'LogPath', 'Clear']) {
    assert.ok(entrypoint.includes(`[Alias('${name}')]`))
    assert.match(entrypoint, new RegExp(`\\$Diagnostic${name}\\b`))
    assert.doesNotMatch(entrypoint, new RegExp(`\\$(?:${name})\\b`))
  }
  assert.match(diagnostic, /Write-UpdateDiagnostic \$DiagnosticCode \$DiagnosticMessage \$DiagnosticStage \$DiagnosticLogPath/)
  assert.match(integration, /Diagnostic import overwrote caller parameters/)
  assert.match(integration, /Add-Content -LiteralPath \$LogPath.*BEGIN import regression/)
  assert.match(integration, /Diagnostic import executed standalone writer/)
})

test('preflight exceptions and execution failures both record diagnostics before cancellation', () => {
  assert.match(ps, /\. \(Join-Path \$PSScriptRoot 'windows-update-diagnostic.ps1'\)/)
  assert.match(ps, /catch \{\s+\$message = \$_\.Exception.Message\s+try \{ Write-PreflightLog "FAILURE \$message" \} catch \{ \}\s+Write-UpdateDiagnostic 'VECTCUT_UPDATE_PREFLIGHT_FAILED' \$message 'preflight' \$LogPath[\s\S]*exit 1/)
  assert.match(nsis, /\$\{If\} \$2 == "error"\s+\$\{OrIf\} \$2 == "timeout"[\s\S]*-Code "VECTCUT_UPDATE_PREFLIGHT_FAILED" -Stage "preflight"/)
  assert.match(nsis, /\[VECTCUT_UPDATE_PREFLIGHT_FAILED\].*\$\{VERSION\}.*IDRETRY \+3\s+SetErrorLevel 2\s+Quit/)
  assert.match(integration, /ConvertFrom-Json/)
  assert.match(integration, /Missing locked-file diagnostic detail/)
  assert.match(integration, /Diagnostic write failure was not best-effort/)
})

test('only final installation success clears diagnostics before builder relaunch', () => {
  const install = nsis.slice(nsis.indexOf('!macro customInstall\n'))
  assert.match(install, /VCRedistMissing:[\s\S]*Abort\s+VCRedistDone:[\s\S]*-Clear`/)
  assert.equal((nsis.match(/-Clear`/g) || []).length, 1)
  assert.doesNotMatch(nsis.slice(0, nsis.indexOf('!macro customInstall\n')), /-Clear/)
  assert.doesNotMatch(ps, /Clear-UpdateDiagnostic|\[IO.File\]::Delete|-Clear/)
  const section = readTemplate('installSection.nsh')
  assert.ok(section.indexOf('!insertmacro installApplicationFiles') < section.indexOf('!insertmacro customInstall'))
  assert.ok(section.indexOf('!insertmacro customInstall') < section.indexOf('!macro doStartApp'))
  assert.match(diagnostic, /function Clear-UpdateDiagnostic[\s\S]*\[IO.File\]::Delete\(\$destination\)[\s\S]*Cannot clear update diagnostic/)
  assert.match(diagnostic, /if \(\$DiagnosticClear\) \{ Clear-UpdateDiagnostic \}\s+elseif \(\$DiagnosticCode\)/)
  assert.match(integration, /Preflight success cleared copy failure/)
  assert.match(integration, /Final success did not clear diagnostic/)
})

test('preflight log tail has bounded reads and output and redacts before final truncation', () => {
  assert.match(diagnostic, /preflightLogTail = Get-PreflightLogTail \$LogPath/)
  assert.match(diagnostic, /Min\(16384, \$stream.Length\)/)
  assert.match(diagnostic, /Seek\(\$offset, 'Begin'\)/)
  assert.match(diagnostic, /if \(\$offset -gt 0\).*\$text -replace/)
  assert.match(diagnostic, /Select-Object -Last 40/)
  for (const marker of ['PATH', 'URL', 'EMAIL', 'SECRET']) {
    assert.ok(diagnostic.includes(`[REDACTED_${marker}]`))
    assert.ok(diagnostic.indexOf(`[REDACTED_${marker}]`) < diagnostic.indexOf('$text.Substring'))
  }
  assert.match(diagnostic, /if \(\$text.Length -gt 4096\).*Substring\(\$text.Length - 4096\)/)
  assert.match(diagnostic, /catch \{ return '' \} finally.*\$stream.Dispose\(\)/)
  assert.match(integration, /Log tail was not bounded and redacted/)
})
