!include LogicLib.nsh
!define WINDOWS_UPDATE_PREFLIGHT_SCRIPT "${PROJECT_DIR}\build-resources\windows-update-preflight.ps1"
!define WINDOWS_UPDATE_DIAGNOSTIC_SCRIPT "${PROJECT_DIR}\build-resources\windows-update-diagnostic.ps1"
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
    nsExec::ExecToStack /TIMEOUT=120000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-preflight.ps1" -InstallDirectory "$4" -ExecutableName "${APP_EXECUTABLE_FILENAME}" -UninstallerName "${UNINSTALL_FILENAME}" -InstallerProcessId $0 -LogPath "$TEMP\vectcut-update-preflight-$0.log"`
    Pop $2
    Pop $1
    ${If} $2 == 0
      ${ExitDo}
    ${EndIf}
    DetailPrint "Update preflight failed ($2): $1"
    ; Also covers PowerShell startup errors and nsExec timeouts.
    ${If} $2 == "error"
    ${OrIf} $2 == "timeout"
      nsExec::ExecToStack /TIMEOUT=10000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows-update-diagnostic.ps1" -Code "VECTCUT_UPDATE_PREFLIGHT_FAILED" -Stage "preflight" -LogPath "$TEMP\vectcut-update-preflight-$0.log" -Message "Update ${VERSION} preflight failed (exit $2). See $TEMP\vectcut-update-preflight-$0.log"`
      Pop $2
      Pop $2
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONSTOP "[VECTCUT_UPDATE_PREFLIGHT_FAILED] 版本 ${VERSION} 更新前检查失败，尚未开始卸载。请关闭流光剪辑及相关后台任务，必要时以管理员身份运行安装包。$\r$\n日志: $TEMP\vectcut-update-preflight-$0.log$\r$\n$1" /SD IDCANCEL IDRETRY +2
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

  MessageBox MB_ICONSTOP|MB_OK "Microsoft Visual C++ 2015-2022 Redistributable (x64) 安装失败，错误代码: $1。请以管理员身份重新运行安装包，或手动安装后再试。"
  Abort

VCRedistMissing:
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
