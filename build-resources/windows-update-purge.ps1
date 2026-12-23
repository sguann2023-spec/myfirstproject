param(
  [string]$InstallDirectory,
  [string]$RegisteredUninstallerPath,
  [Parameter(Mandatory = $true)][string]$ExecutableName,
  [Parameter(Mandatory = $true)][string]$UninstallerName,
  [Parameter(Mandatory = $true)][string]$LogPath,
  [Parameter(Mandatory = $true)][int]$InstallerProcessId,
  [int]$TotalTimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-update-diagnostic.ps1')
function Write-PurgeLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value "$([DateTime]::UtcNow.ToString('o')) $Message"
}

$deadline = [DateTime]::UtcNow.AddSeconds($TotalTimeoutSeconds)
function Assert-WithinBudget([string]$Stage) {
  if ([DateTime]::UtcNow -ge $deadline) {
    throw "Purge exceeded its $TotalTimeoutSeconds second budget during $Stage."
  }
}

function Resolve-InstallDirectory {
  if ($InstallDirectory) { return $InstallDirectory }
  if (!$RegisteredUninstallerPath) { return $null }
  return [IO.Path]::GetDirectoryName($RegisteredUninstallerPath)
}

function Stop-RootProcesses([string]$Root) {
  $stopped = 0
  foreach ($process in @(Get-CimInstance Win32_Process -OperationTimeoutSec 30)) {
    if ($process.ProcessId -eq $PID -or $process.ProcessId -eq $InstallerProcessId) { continue }
    $exe = $process.ExecutablePath
    if (!$exe -or !$exe.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) { continue }
    try {
      Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
      Write-PurgeLog "Terminated PID=$($process.ProcessId) exe=$exe"
      $stopped++
    } catch {
      Write-PurgeLog "Cannot terminate PID=$($process.ProcessId): $($_.Exception.Message)"
    }
  }
  return $stopped
}

$emptyDirectory = $null
try {
  $directory = Resolve-InstallDirectory
  if (!$directory) { throw 'Cannot resolve the old installation directory.' }
  Write-PurgeLog "BEGIN directory=$directory budget=${TotalTimeoutSeconds}s"
  if (![IO.Path]::IsPathRooted($directory)) { throw 'Installation directory must be absolute.' }
  $fullRoot = [IO.Path]::GetFullPath($directory).TrimEnd('\')
  if ($fullRoot -eq [IO.Path]::GetPathRoot($fullRoot).TrimEnd('\')) { throw 'Refusing a volume root as installation directory.' }
  $root = $fullRoot + '\'
  if (!(Test-Path -LiteralPath $root)) {
    Write-PurgeLog 'Nothing to purge; the directory no longer exists'
    Write-PurgeLog 'SUCCESS'
    exit 0
  }
  # Cleanup is destructive: require a direct match to the registered VectCut
  # uninstaller and reject junctions anywhere in the root's ancestry.
  foreach ($name in @($ExecutableName, $UninstallerName)) {
    if ([IO.Path]::GetFileName($name) -ne $name -or $name -notlike '*.exe') { throw 'Invalid installation file name.' }
  }
  $expectedUninstaller = Join-Path $fullRoot $UninstallerName
  if (!$RegisteredUninstallerPath -or ![IO.Path]::IsPathRooted($RegisteredUninstallerPath) -or
      ![string]::Equals([IO.Path]::GetFullPath($RegisteredUninstallerPath), $expectedUninstaller, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Registered uninstaller does not match the old installation directory.'
  }
  for ($parent = Get-Item -LiteralPath $fullRoot -Force; $parent; $parent = $parent.Parent) {
    if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Cannot safely purge reparse ancestor: $($parent.FullName)" }
  }
  if (!(Test-Path -LiteralPath $expectedUninstaller -PathType Leaf) -and
      !(Test-Path -LiteralPath (Join-Path $fullRoot $ExecutableName) -PathType Leaf)) {
    if (!(Get-ChildItem -LiteralPath $fullRoot -Force | Select-Object -First 1)) { exit 0 }
    throw 'No recognizable VectCut installation remains; manual repair is required.'
  }

  # The running installer may live inside the installation directory.
  $installerPath = $null
  try { $installerPath = (Get-Process -Id $InstallerProcessId -ErrorAction Stop).Path } catch { }
  if ($installerPath -and !$installerPath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { $installerPath = $null }

  # Reject reparse entries before terminating processes or deleting files.
  $reparse = Get-ChildItem -LiteralPath $root -Force -Recurse -ErrorAction Stop |
    Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1
  if ($reparse) { throw "Cannot safely purge reparse point: $($reparse.FullName)" }
  Assert-WithinBudget 'the reparse scan'

  $stopped = Stop-RootProcesses $root
  Write-PurgeLog "Root processes terminated=$stopped"
  Assert-WithinBudget 'the process scan'

  $emptyDirectory = Join-Path ([IO.Path]::GetTempPath()) ("vectcut-purge-" + [Guid]::NewGuid().ToString('N'))
  $null = New-Item -ItemType Directory -Path $emptyDirectory -Force
  $robocopy = Join-Path $env:SystemRoot 'System32\Robocopy.exe'
  $mirrored = $false
  if (Test-Path -LiteralPath $robocopy) {
    # Keep the root itself: removing it while Explorer holds a directory handle
    # leaves it delete-pending and breaks the file copy of the new version.
    $robocopyArguments = @($emptyDirectory, $root, '/MIR', '/R:2', '/W:1', '/NFL', '/NDL', '/NP', '/NJH')
    if ($installerPath) { $robocopyArguments += @('/XF', $installerPath) }
    & $robocopy @robocopyArguments | Out-Null
    $code = $LASTEXITCODE
    Write-PurgeLog "robocopy exit=$code"
    if ($code -lt 8) { $mirrored = $true }
  }

  if (!$mirrored) {
    Write-PurgeLog 'Falling back to per-entry removal'
    foreach ($item in @(Get-ChildItem -LiteralPath $root -Force -ErrorAction Stop)) {
      if ($installerPath -and [string]::Equals($item.FullName, $installerPath, [StringComparison]::OrdinalIgnoreCase)) { continue }
      try {
        Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
      } catch {
        throw "Cannot remove $($item.FullName): $($_.Exception.Message)"
      }
      Assert-WithinBudget 'the per-entry removal'
    }
  }

  $remaining = @(Get-ChildItem -LiteralPath $root -Force -ErrorAction Stop | Where-Object {
    !($installerPath -and [string]::Equals($_.FullName, $installerPath, [StringComparison]::OrdinalIgnoreCase))
  })
  if ($remaining.Count) {
    $detail = ($remaining | Select-Object -First 5 | ForEach-Object { $_.FullName }) -join ', '
    throw "Installation directory is not empty: $detail"
  }
  Write-PurgeLog 'SUCCESS'
  exit 0
} catch {
  $message = $_.Exception.Message
  try { Write-PurgeLog "FAILURE $message" } catch { }
  Write-UpdateDiagnostic 'VECTCUT_UPDATE_PURGE_FAILED' $message 'purge' $LogPath
  Write-Output "$message Log: $LogPath"
  exit 1
} finally {
  if ($emptyDirectory) { Remove-Item -LiteralPath $emptyDirectory -Recurse -Force -ErrorAction SilentlyContinue }
}
