param(
  [Parameter(Mandatory = $true)][string]$InstallDirectory,
  [Parameter(Mandatory = $true)][string]$ExecutableName,
  [Parameter(Mandatory = $true)][string]$UninstallerName,
  [Parameter(Mandatory = $true)][int]$InstallerProcessId,
  [Parameter(Mandatory = $true)][string]$LogPath,
  [int]$TotalTimeoutSeconds = 540,
  [int]$CimTimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-update-diagnostic.ps1')
function Write-PreflightLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value "$([DateTime]::UtcNow.ToString('o')) $Message"
}

# The installer kills this script at its own nsExec timeout; a silent hang there
# would be reported as an unexplained preflight failure. Bound every stage.
$deadline = [DateTime]::UtcNow.AddSeconds($TotalTimeoutSeconds)
function Assert-WithinBudget([string]$Stage) {
  if ([DateTime]::UtcNow -ge $deadline) {
    throw "Preflight exceeded its $TotalTimeoutSeconds second budget during $Stage."
  }
}

# Snapshot identity from the same source the termination loop reads. The CIM
# process creation timestamp has different precision and time zone semantics
# than Process.StartTime, so comparing the two rejects processes that never changed.
function New-BlockingProcess($process, [string]$ExecutablePath) {
  $startTime = $null
  $inspected = $null
  try {
    $inspected = Get-Process -Id $process.ProcessId -ErrorAction Stop
    $startTime = $inspected.StartTime
  } catch {
    # Identity stays unverifiable; the termination loop reports it explicitly.
  } finally {
    if ($inspected) { $inspected.Dispose() }
  }
  [PSCustomObject]@{
    ProcessId = $process.ProcessId
    Name = $process.Name
    ExecutablePath = $ExecutablePath
    StartTime = $startTime
  }
}

function Get-BlockingProcesses {
  $blocked = @()
  foreach ($process in @(Get-CimInstance Win32_Process -OperationTimeoutSec $CimTimeoutSeconds)) {
    if ($process.ProcessId -eq $PID -or $process.ProcessId -eq $InstallerProcessId) { continue }
    $exe = $process.ExecutablePath
    if (!$exe) {
      # CIM can omit ExecutablePath even when Get-Process can resolve it.
      $inspected = $null
      try {
        $inspected = Get-Process -Id $process.ProcessId -ErrorAction Stop
        $exe = $inspected.Path
      } catch { } finally { if ($inspected) { $inspected.Dispose() } }
    }
    if ($expectedPid -and $process.ProcessId -eq $expectedPid) {
      if (!$exe) { throw "Cannot inspect original app PID=$expectedPid; run as administrator." }
      $handoff = $null
      try {
        $handoff = Get-Process -Id $expectedPid -ErrorAction SilentlyContinue
        if ($handoff) {
          $created = $handoff.StartTime.ToUniversalTime()
          if (![string]::Equals($exe, $expectedPath, [StringComparison]::OrdinalIgnoreCase) -or
              [Math]::Abs(($created - $expectedCreated).TotalSeconds) -ge 2) {
            throw "Original app PID=$expectedPid identity changed; refusing to terminate it."
          }
          Write-PreflightLog "Original app identified PID=$expectedPid exe=$exe created=$created"
        } else {
          Write-PreflightLog "Original app PID=$expectedPid exited during the process scan"
        }
      } finally {
        if ($handoff) { $handoff.Dispose() }
      }
    }
    # Separator boundary prevents C:\App matching C:\AppOther.
    if ($exe -and $exe.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
      if ([string]::Equals($exe, $installerPath, [StringComparison]::OrdinalIgnoreCase)) { continue }
      $blocked += New-BlockingProcess $process $exe
    } elseif (!$exe -and $process.Name -eq $ExecutableName) {
      throw "Cannot inspect $ExecutableName (PID $($process.ProcessId)); run the installer as administrator."
    }
  }
  # Do not trust a successful CIM directory scan alone: explicitly inspect the
  # handed-off main PID as well (it can be absent from that snapshot).
  if ($expectedPid -and !@($blocked | Where-Object { $_.ProcessId -eq $expectedPid }).Count) {
    $main = Get-Process -Id $expectedPid -ErrorAction SilentlyContinue
    if ($main) {
      try {
        if (!$main.HasExited) {
          $path = $main.Path
          $created = $main.StartTime.ToUniversalTime()
          if (!$path -or ![string]::Equals($path, $expectedPath, [StringComparison]::OrdinalIgnoreCase) -or
              [Math]::Abs(($created - $expectedCreated).TotalSeconds) -ge 2) {
            throw "Original app PID=$expectedPid cannot be safely identified."
          }
          $blocked += [PSCustomObject]@{ ProcessId = $main.Id; Name = $main.ProcessName; ExecutablePath = $path; StartTime = $main.StartTime }
        }
      } finally { $main.Dispose() }
    } else { Write-PreflightLog "Original app PID=$expectedPid already exited; no main-process kill needed" }
  }
  return $blocked
}

try {
  Write-PreflightLog "BEGIN installer=$InstallerProcessId directory=$InstallDirectory budget=${TotalTimeoutSeconds}s"
  if (![IO.Path]::IsPathRooted($InstallDirectory)) { throw 'Installation directory must be absolute.' }
  $fullRoot = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
  if ($fullRoot -eq [IO.Path]::GetPathRoot($fullRoot).TrimEnd('\')) { throw 'Refusing a volume root as installation directory.' }
  $root = $fullRoot + '\'
  $installerPath = (Get-Process -Id $InstallerProcessId -ErrorAction Stop).Path
  if (!$installerPath) { throw 'Cannot identify installer executable.' }
  Write-PreflightLog "Resolved root=$root installer=$installerPath"
  $expectedPid = 0
  $expectedPath = $env:VECTCUT_UPDATE_APP_PATH
  if ($env:VECTCUT_UPDATE_APP_PID) {
    if (![int]::TryParse($env:VECTCUT_UPDATE_APP_PID, [ref]$expectedPid) -or $expectedPid -le 0) {
      throw 'Invalid original app PID handoff.'
    }
    $expectedCreated = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$env:VECTCUT_UPDATE_APP_CREATED).UtcDateTime
    if (!$expectedPath -or !$expectedPath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
      # A machine/current-user uninstall can check more than one old root.
      Write-PreflightLog "Original app belongs to another installation; directory scan only for $root"
      $expectedPid = 0
    } elseif ($expectedPid -eq $PID -or $expectedPid -eq $InstallerProcessId -or
        [string]::Equals($expectedPath, $installerPath, [StringComparison]::OrdinalIgnoreCase)) {
      throw 'Original app handoff identifies the installer or preflight.'
    }
    Write-PreflightLog "Handoff PID=$expectedPid exe=$expectedPath created=$expectedCreated"
  }

  # Give Electron time to quit normally before terminating bundled services.
  $graceDeadline = [DateTime]::UtcNow.AddSeconds(5)
  do {
    $blocked = @(Get-BlockingProcesses)
    if (!$blocked.Count) { break }
    Start-Sleep -Milliseconds 500
    Assert-WithinBudget 'the graceful quit wait'
  } while ([DateTime]::UtcNow -lt $graceDeadline)

  $reasons = @{}
  for ($attempt = 0; $attempt -lt 5 -and $blocked.Count; $attempt++) {
    foreach ($process in $blocked) {
      # Bind to an opened process handle BEFORE inspecting identity. Kill via
      # that same handle, never a newly resolved PID and never the process tree.
      $live = $null
      try {
        $live = Get-Process -Id $process.ProcessId -ErrorAction Stop
        $null = $live.Handle
        if ($live.HasExited) { continue }
        $path = $live.MainModule.FileName
        $liveStarted = $live.StartTime
        $reason = $null
        if (!$process.StartTime) {
          $reason = 'cannot verify identity (run the installer as administrator)'
        } elseif ([Math]::Abs(($liveStarted - $process.StartTime).TotalSeconds) -ge 2) {
          $reason = "start time changed (live=$liveStarted snapshot=$($process.StartTime))"
        } elseif (![string]::Equals($path, $process.ExecutablePath, [StringComparison]::OrdinalIgnoreCase)) {
          $reason = "executable path changed (live=$path snapshot=$($process.ExecutablePath))"
        }
        if ($reason) {
          Write-PreflightLog "Identity changed; skip PID=$($process.ProcessId) $reason"
          $reasons["PID=$($process.ProcessId)"] = $reason
          continue
        }
        if (!$path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or
            $live.Id -eq $PID -or $live.Id -eq $InstallerProcessId -or
            [string]::Equals($path, $installerPath, [StringComparison]::OrdinalIgnoreCase)) { continue }
        Write-PreflightLog "Terminate PID=$($live.Id) exe=$path created=$liveStarted"
        $live.Kill()
      } catch {
        Write-PreflightLog "Terminate/recheck PID=$($process.ProcessId): $($_.Exception.Message)"
        $reasons["PID=$($process.ProcessId)"] = "terminate failed: $($_.Exception.Message)"
      } finally {
        if ($live) { $live.Dispose() }
      }
    }
    Start-Sleep -Milliseconds 1000
    Assert-WithinBudget 'process termination'
    $blocked = @(Get-BlockingProcesses)
  }
  if ($blocked.Count) {
    $detail = ($blocked | ForEach-Object { "$($_.Name) ($($_.ProcessId))" }) -join ', '
    $why = @($blocked | ForEach-Object {
      $key = "PID=$($_.ProcessId)"
      if ($reasons.ContainsKey($key)) { "$key $($reasons[$key])" }
    } | Select-Object -First 5) -join '; '
    $suffix = ''
    if ($why) { $suffix = " Skipped: $why" }
    throw "Processes still running: $detail.$suffix"
  }

  # Probe every file before old uninstall starts. Do not follow junctions or
  # symlinks outside the installation boundary.
  $script:probedFiles = 0
  function Test-DirectoryFiles([string]$Directory) {
    foreach ($item in Get-ChildItem -LiteralPath $Directory -Force -ErrorAction Stop) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot safely probe reparse point: $($item.FullName)"
      }
      if ($item.PSIsContainer) { Test-DirectoryFiles $item.FullName; continue }
      if ([string]::Equals($item.FullName, $installerPath, [StringComparison]::OrdinalIgnoreCase)) { continue }
      $handle = $null
      try {
        $handle = [IO.File]::Open($item.FullName, 'Open', 'Read', 'None')
      } catch {
        throw "Exclusive probe failed: $($item.FullName): $($_.Exception.Message)"
      } finally {
        if ($handle) { $handle.Dispose() }
      }
      $script:probedFiles++
      if (($script:probedFiles % 2000) -eq 0) {
        Assert-WithinBudget "the exclusive file probe ($script:probedFiles files)"
        Write-PreflightLog "Probe progress files=$script:probedFiles"
      }
    }
  }
  if (Test-Path -LiteralPath $root) {
    if ((Get-Item -LiteralPath $root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
      throw "Cannot safely probe reparse root: $root"
    }
    $probeStarted = [DateTime]::UtcNow
    Test-DirectoryFiles $root
    Write-PreflightLog "Probe completed files=$script:probedFiles elapsed=$([Math]::Round(([DateTime]::UtcNow - $probeStarted).TotalSeconds, 1))s"
  }
  # A process may have restarted during the file scan.
  if (@(Get-BlockingProcesses).Count) { throw 'Installation processes restarted during file probes.' }
  Write-PreflightLog 'SUCCESS'
  exit 0
} catch {
  $message = $_.Exception.Message
  try { Write-PreflightLog "FAILURE $message" } catch { }
  Write-UpdateDiagnostic 'VECTCUT_UPDATE_PREFLIGHT_FAILED' $message 'preflight' $LogPath
  Write-Output "$message Log: $LogPath"
  exit 1
}
