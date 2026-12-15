# Run on Windows with Windows PowerShell 5.1. Uses only disposable temp files
# and test executables; never points preflight at the real installed app.
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'windows-update-preflight.ps1'
$workspace = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
$root = Join-Path $workspace 'App'
$sibling = Join-Path $workspace 'AppOther'
$children = @()
try {
  $null = New-Item -ItemType Directory -Path $root, $sibling
  $source = 'public class PreflightSleeper { public static void Main() { System.Threading.Thread.Sleep(600000); } }'
  $exe = Join-Path $root 'helper.exe'
  Add-Type -TypeDefinition $source -OutputAssembly $exe -OutputType ConsoleApplication
  Copy-Item $exe (Join-Path $sibling 'helper.exe')
  $owned = Start-Process $exe -PassThru
  $outside = Start-Process (Join-Path $sibling 'helper.exe') -PassThru
  $children = @($owned, $outside)
  $savedHandoff = @{}
  foreach ($key in @('VECTCUT_UPDATE_APP_PID', 'VECTCUT_UPDATE_APP_PATH', 'VECTCUT_UPDATE_APP_CREATED', 'VECTCUT_UPDATE_DIAGNOSTIC_FILE')) {
    $savedHandoff[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
  }
  $env:VECTCUT_UPDATE_APP_PID = [string]$owned.Id
  $env:VECTCUT_UPDATE_APP_PATH = $exe
  $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE = Join-Path $workspace 'diagnostics\update.json'
  # Import exactly as preflight does, with no arguments and a live caller LogPath.
  & {
    $LogPath = Join-Path $workspace 'import.log'
    $Code = 'caller-code'
    $Message = 'caller-message'
    $Stage = 'caller-stage'
    $Clear = $true
    . (Join-Path $PSScriptRoot 'windows-update-diagnostic.ps1')
    if ($LogPath -ne (Join-Path $workspace 'import.log') -or $Code -ne 'caller-code' -or
        $Message -ne 'caller-message' -or $Stage -ne 'caller-stage' -or !$Clear) {
      throw 'Diagnostic import overwrote caller parameters'
    }
    Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value 'BEGIN import regression'
    if ([IO.File]::ReadAllText($LogPath) -notmatch 'BEGIN import regression') { throw 'Imported preflight logging failed' }
    if (Test-Path -LiteralPath $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE) { throw 'Diagnostic import executed standalone writer' }
    if (!(Get-Command Write-UpdateDiagnostic -CommandType Function -ErrorAction Stop)) { throw 'Diagnostic helpers not imported' }
  }
  $createdMilliseconds = ([DateTimeOffset]$owned.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()
  # A reused PID / wrong creation identity must fail before any termination.
  $env:VECTCUT_UPDATE_APP_CREATED = [string]($createdMilliseconds - 10000)
  function Invoke-TestPreflight([int]$Expected, [string]$ExtraArgs = '') {
    $preflightArgs = @(
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $script,
      '-InstallDirectory', $root, '-ExecutableName', 'helper.exe', '-UninstallerName', 'uninstall.exe',
      '-InstallerProcessId', $PID, '-LogPath', (Join-Path $workspace 'preflight.log')
    )
    if ($ExtraArgs) { $preflightArgs += $ExtraArgs.Split(' ') }
    & "$PSHOME\powershell.exe" @preflightArgs
    if ($LASTEXITCODE -ne $Expected) { throw "Expected $Expected, got $LASTEXITCODE" }
    if ($Expected -ne 0) {
      $diagnostic = Get-Content -Raw -Encoding UTF8 $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE | ConvertFrom-Json
      if ($diagnostic.code -ne 'VECTCUT_UPDATE_PREFLIGHT_FAILED' -or $diagnostic.stage -ne 'preflight' -or
          !$diagnostic.message -or ![DateTimeOffset]::Parse($diagnostic.timestamp)) { throw 'Invalid preflight diagnostic JSON' }
      if (!$diagnostic.preflightLogTail -or $diagnostic.preflightLogTail.Length -gt 4096) { throw 'Missing bounded preflight log tail' }
    }
  }
  Invoke-TestPreflight 1
  if ($owned.HasExited -or $outside.HasExited) { throw 'Identity mismatch killed a process' }
  $env:VECTCUT_UPDATE_APP_CREATED = [string]$createdMilliseconds
  Invoke-TestPreflight 0
  if (!$owned.WaitForExit(3000)) { throw 'Owned helper survived' }
  if ($outside.HasExited) { throw 'Sibling path helper was killed' }
  $locked = Join-Path $root 'locked.dat'
  [IO.File]::WriteAllText($locked, 'test')
  $handle = [IO.File]::Open($locked, 'Open', 'ReadWrite', 'None')
  try { Invoke-TestPreflight 1 } finally { $handle.Dispose() }
  $diagnostic = Get-Content -Raw -Encoding UTF8 $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE | ConvertFrom-Json
  if ($diagnostic.message -notmatch 'Exclusive probe failed') { throw 'Missing locked-file diagnostic detail' }
  Invoke-TestPreflight 0
  $log = Get-Content -Raw (Join-Path $workspace 'preflight.log')
  if ($log -notmatch 'Terminate PID=' -or $log -notmatch 'Exclusive probe failed' -or $log -notmatch 'SUCCESS') { throw 'Missing diagnostic records' }
  # A handoff offset inside the tolerance must still terminate the app, and the
  # installer must be able to pass its own deadline explicitly.
  $owned2 = Start-Process $exe -PassThru
  $children += $owned2
  $env:VECTCUT_UPDATE_APP_PID = [string]$owned2.Id
  $env:VECTCUT_UPDATE_APP_PATH = $exe
  $env:VECTCUT_UPDATE_APP_CREATED = [string](([DateTimeOffset]$owned2.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds() - 1000)
  Invoke-TestPreflight 0 '-TotalTimeoutSeconds 600'
  if (!$owned2.WaitForExit(3000)) { throw 'Helper with a sub-tolerance handoff offset survived' }
  $log = Get-Content -Raw (Join-Path $workspace 'preflight.log')
  if ($log -notmatch 'Probe completed files=') { throw 'Missing probe instrumentation' }
  $diagnosticScript = Join-Path $PSScriptRoot 'windows-update-diagnostic.ps1'
  $message = 'Copy "failed" at C:\App; repair version 1.2.3.' + "`r`nRetry."
  # Invoke in-process so Windows PowerShell native argument quoting cannot
  # strip the embedded quotes used to verify JSON escaping.
  & $diagnosticScript -Code VECTCUT_UPDATE_COPY_FAILED -Stage copy -Message $message
  $diagnostic = Get-Content -Raw -Encoding UTF8 $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE | ConvertFrom-Json
  if ($diagnostic.code -ne 'VECTCUT_UPDATE_COPY_FAILED' -or $diagnostic.stage -ne 'copy' -or
      $diagnostic.message -ne $message -or ![DateTimeOffset]::Parse($diagnostic.timestamp)) { throw 'Invalid copy diagnostic JSON' }
  $before = [IO.File]::ReadAllText($env:VECTCUT_UPDATE_DIAGNOSTIC_FILE)
  Invoke-TestPreflight 0
  if ([IO.File]::ReadAllText($env:VECTCUT_UPDATE_DIAGNOSTIC_FILE) -ne $before) { throw 'Preflight success cleared copy failure' }
  $tailLog = Join-Path $workspace 'tail.log'
  $lines = @('OLD_SENTINEL') + @(1..1000 | ForEach-Object { "line $_ " + ('x' * 100) }) + @(
    'Exclusive probe failed: C:\Users\PrivateName\App\locked.dat',
    'request https://example.test/?token=private-url',
    'email private@example.test',
    'Authorization: Bearer private-token',
    'password=private-password',
    'UNC \\private-server\private-share\locked.dat',
    'FAILURE tail marker'
  )
  [IO.File]::WriteAllLines($tailLog, $lines, [Text.Encoding]::UTF8)
  & $diagnosticScript -Code VECTCUT_UPDATE_COPY_FAILED -Stage copy -Message $message -LogPath $tailLog
  $diagnostic = Get-Content -Raw -Encoding UTF8 $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE | ConvertFrom-Json
  $tail = $diagnostic.preflightLogTail
  if (!$tail -or $tail.Length -gt 4096 -or ($tail -split "`n").Count -gt 40 -or
      $tail -match 'OLD_SENTINEL|PrivateName|private-|private@|C:\\Users|https://' -or
      $tail -notmatch 'FAILURE tail marker' -or $tail -notmatch '\[REDACTED_PATH\]') { throw 'Log tail was not bounded and redacted' }
  & $diagnosticScript -Clear
  if (Test-Path -LiteralPath $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE) { throw 'Final success did not clear diagnostic' }
  & $diagnosticScript -Clear
  & $diagnosticScript -Code VECTCUT_UPDATE_COPY_FAILED -Stage copy -Message $message -LogPath (Join-Path $workspace 'missing.log')
  $diagnostic = Get-Content -Raw -Encoding UTF8 $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE | ConvertFrom-Json
  if ($diagnostic.preflightLogTail -ne '') { throw 'Missing log should produce an empty tail' }
  # An unwritable destination must not replace the original failure with a writer error.
  $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE = $root
  & "$PSHOME\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $diagnosticScript -Code VECTCUT_UPDATE_COPY_FAILED -Stage copy -Message $message
  if ($LASTEXITCODE -ne 0) { throw 'Diagnostic write failure was not best-effort' }
  Write-Output 'PASS: owned helper termination, sibling exclusion, locked-file refusal, tolerance, probe instrumentation, retry and JSON diagnostics'
} finally {
  if ($savedHandoff) {
    foreach ($key in $savedHandoff.Keys) {
      [Environment]::SetEnvironmentVariable($key, $savedHandoff[$key], 'Process')
    }
  }
  foreach ($child in $children) {
    if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
    $child.Dispose()
  }
  Remove-Item -LiteralPath $workspace -Recurse -Force
}
