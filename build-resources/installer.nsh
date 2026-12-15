!include LogicLib.nsh
!define WINDOWS_UPDATE_PREFLIGHT_SCRIPT "${PROJECT_DIR}\build-resources\windows-update-preflight.ps1"
!define WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT "${PROJECT_DIR}\build-resources\windows-update-diagnostic.ps1"
!define WINDOWS_UPDATE_PURGE_SCRIPT "${PROJECT_DIR}\build-resources\windows-update-purge.ps1"
!echo "Windows update preflight source: ${WINDOWS_UPDATE_PREFLIGHT_SCRIPT}"

!macro customInstallMode
  ${If} ${isUpdated}
    ${If} $installMode == "all"
      StrCpy $isForceMachineInstall "1"
    ${Else}
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customFinishPage
  Function StartApp
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function UpdateFinishPagePre
    ${If} ${isUpdated}
      Call StartApp
      Abort
    ${EndIf}
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE UpdateFinishPagePre
  !insertmacro MUI_PAGE_FINISH
!macroend

; Resolve exactly the registry roots/fallback used by uninstallOldVersion, not
; $INSTDIR (which can be a new /D destination or not yet machine-wide).
!macro PreflightOldInstallation ROOT
  ReadRegStr $3 ${ROOT} "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  !ifdef UNINSTALL_REGISTRY_KEY_2
    ${If} $3 == ""
      ReadRegStr $3 ${ROOT} "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    ${EndIf}
  !endif
  ${If} $3 != ""
    ReadRegStr $4 ${ROOT} "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $4 == ""
      Push $3
      Call GetInQuotes
      Pop $4
      ${If} $4 != ""
        Push $4
        Call GetFileParent
        Pop $4
      ${EndIf}
    ${EndIf}
    ${If} $4 != ""
      !insertmacro RunWindowsPreflight
    ${EndIf}
  ${EndIf}
!macroend

!macro RunWindowsPreflight
  InitPluginsDir
  File "/oname=$PLUGINSDIR\windows-update-preflight.ps1" "${WINDOWS_UPDATE_PREFLIGHT_SCRIPT}"
  File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  ${Do}
    ; The preflight bounds itself at 540 seconds; this only covers a PowerShell
    ; process that never reaches its own deadline.
    nsExec::ExecToStack /TIMEOUT=600000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-preflight.ps1" -InstallDirectory "$4" -ExecutableName "${APP_EXECUTABLE_FILENAME}" -UninstallerName "${UNINSTALL_FILENAME}" -InstallerProcessId $0 -LogPath "$TEMP\vectcut-update-preflight-$0.log" -TotalTimeoutSeconds 540`
    Pop $2
    Pop $1
    ${If} $2 == 0
      ${ExitDo}
    ${EndIf}
    DetailPrint "Update preflight failed ($2): $1"
    ; A killed PowerShell leaves no output, so state the timeout instead of an empty reason.
    ${If} $2 == "timeout"
      StrCpy $1 "更新前检查超时（10 分钟）：安装目录文件较多、磁盘较慢，或有进程/文件无法访问。请关闭流光剪辑及相关后台任务后重试。$\r$\n日志: $TEMP\vectcut-update-preflight-$0.log"
    ${EndIf}
    ; Also covers PowerShell startup errors and nsExec timeouts.
    ${If} $2 == "error"
    ${OrIf} $2 == "timeout"
      nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_PREFLIGHT_FAILED" -Stage "preflight" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} preflight failed (exit $2). See $TEMP\vectcut-update-preflight-$0.log"`
      Pop $2
      Pop $2
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONSTOP "[VECTCUT_UPDATE_PREFLIGHT_FAILED] 版本 ${VERSION} 更新前检查失败，尚未开始卸载。请关闭流光剪辑及相关后台任务，必要时以管理员身份运行安装包。$\r$\n$1" /SD IDCANCEL IDRETRY +2
    Quit
  ${Loop}
!macroend

!macro customFileCopyFailed
  Push $0
  Push $1
  InitPluginsDir
  File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_COPY_FAILED" -Stage "copy" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} file copy failed (exit $R0). Close VectCut and background tasks, then download and run the full ${VERSION} installer as administrator to repair the installation."`
  Pop $0
  Pop $1
  Pop $1
  Pop $0
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "[VECTCUT_UPDATE_COPY_FAILED] 版本 ${VERSION} 文件复制失败（错误: $R0）。$\r$\n请关闭流光剪辑及相关后台任务后重试。若仍失败，请下载版本 ${VERSION} 的完整安装包，以管理员身份运行并安装到原目录进行修复。取消后请先修复安装，再启动应用。" /SD IDCANCEL IDCANCEL AbortExtract7za IDRETRY RetryExtract7za
!macroend

; The old uninstaller runs silent and can fail with nothing holding the
; installation directory: it moves files into its own $PLUGINSDIR by rename and
; aborts on the first failure, or its app-running check matches any process
; whose path starts with the install root. A plain delete of the directory
; succeeds in those cases, so purge the old installation ourselves (keeping the
; root) and let the file copy write the new version into an empty directory.
!macro ReportOldUninstallFailure
  ${If} $R0 != 0
    DetailPrint "Old uninstaller failed (exit $R0); purging the old installation in place."
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    InitPluginsDir
    File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
    File "/oname=$PLUGINSDIR\windows-update-purge.ps1" "${WINDOWS_UPDATE_PURGE_SCRIPT}"
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_UNINSTALL_FAILED" -Stage "uninstall" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} old uninstaller failed (exit $R0); purging the old installation in place. Uninstaller detail: $TEMP\vectcut-update-uninstall.log"`
    Pop $2
    Pop $3
    ${If} $rootKey_uninstallResult == "SHELL_CONTEXT"
      ReadRegStr $4 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $5 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      !ifdef UNINSTALL_REGISTRY_KEY_2
        ${If} $5 == ""
          ReadRegStr $5 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
        ${EndIf}
      !endif
    ${Else}
      ReadRegStr $4 HKEY_CURRENT_USER "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $5 HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY}" UninstallString
      !ifdef UNINSTALL_REGISTRY_KEY_2
        ${If} $5 == ""
          ReadRegStr $5 HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
        ${EndIf}
      !endif
    ${EndIf}
    nsExec::ExecToStack /TIMEOUT=330000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-purge.ps1" -InstallDirectory "$4" -UninstallString "$5" -LogPath "$TEMP\vectcut-update-purge-$0.log" -InstallerProcessId $0 -TotalTimeoutSeconds 300`
    Pop $2
    Pop $3
    ${If} $2 != 0
      DetailPrint "Old installation purge failed ($2): $3"
    ${EndIf}
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${EndIf}
!macroend

!macro customUnInstallCheck
  !insertmacro ReportOldUninstallFailure
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro ReportOldUninstallFailure
!macroend

!ifndef BUILD_UNINSTALLER
!macro customCheckAppRunning
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  !insertmacro PreflightOldInstallation SHELL_CONTEXT
  ${If} $installMode == "all"
    !insertmacro PreflightOldInstallation HKCU
  ${EndIf}
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

!endif ; BUILD_UNINSTALLER uses the standard app-running check.

!macro customInit
  ; Assisted installers skip CHECK_APP_RUNNING in the elevated inner instance.
  ${If} ${UAC_IsInnerInstance}
    ; Inner instances are always machine-wide. The page (or silent section)
    ; normally sets this later, after customInit; establish it before resolving
    ; SHELL_CONTEXT. The normal outer path remains unchanged.
    !insertmacro setInstallModePerAllUsers
    !insertmacro customCheckAppRunning
  ${EndIf}
!macroend

!macro customInstall
  SetRegView 64
  ClearErrors
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"

  ${If} $0 == 1
    DetailPrint "Microsoft Visual C++ 2015-2022 Redistributable (x64) already installed."
    Goto VCRedistDone
  ${EndIf}

  IfFileExists "$INSTDIR\resources\redist\vc_redist.x64.exe" 0 VCRedistMissing

  DetailPrint "Installing Microsoft Visual C++ 2015-2022 Redistributable (x64)..."
  ExecWait '"$INSTDIR\resources\redist\vc_redist.x64.exe" /install /quiet /norestart' $1

  ${If} $1 == 0
  ${OrIf} $1 == 1638
  ${OrIf} $1 == 3010
    DetailPrint "Visual C++ Redistributable install completed with code $1."
    Goto VCRedistDone
  ${EndIf}

  Push $0
  Push $1
  InitPluginsDir
  File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_VCREDIST_FAILED" -Stage "vcredist" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} Visual C++ Redistributable install failed (code $1). Run the full ${VERSION} installer as administrator or install the redistributable manually, then retry."`
  Pop $0
  Pop $1
  Pop $1
  Pop $0
  MessageBox MB_ICONSTOP|MB_OK "Microsoft Visual C++ 2015-2022 Redistributable (x64) 安装失败，错误代码: $1。请以管理员身份重新运行安装包，或手动安装后再试。"
  Abort

VCRedistMissing:
  Push $0
  Push $1
  InitPluginsDir
  File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_VCREDIST_MISSING" -Stage "vcredist" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} bundled Visual C++ Redistributable installer is missing. Re-download the full ${VERSION} installer and run it as administrator."`
  Pop $0
  Pop $1
  Pop $1
  Pop $0
  MessageBox MB_ICONSTOP|MB_OK "未找到随安装包附带的 Microsoft Visual C++ 2015-2022 Redistributable (x64) 安装程序。请重新下载安装包后再试。"
  Abort

VCRedistDone:
  ; All installation work has succeeded. Clear before builder can relaunch
  ; the app, including silent updates; never clear on preflight success.
  Push $0
  Push $1
  InitPluginsDir
  File "/oname=$PLUGINSDIR\windows-update-diagnostic.ps1" "${WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT}"
  nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Clear`
  Pop $0
  Pop $1
  Pop $1
  Pop $0
!macroend
