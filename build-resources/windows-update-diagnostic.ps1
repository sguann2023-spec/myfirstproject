param(
  [Alias('Code')][string]$DiagnosticCode,
  [Alias('Message')][string]$DiagnosticMessage,
  [Alias('Stage')][string]$DiagnosticStage,
  [Alias('LogPath')][string]$DiagnosticLogPath,
  [Alias('Clear')][switch]$DiagnosticClear
)

# Dot-sourcing binds these parameters in the caller's scope. Keep entrypoint
# names separate so importing helpers cannot erase the preflight's LogPath.

function Get-PreflightLogTail([string]$LogPath) {
  if ([string]::IsNullOrWhiteSpace($LogPath)) { return '' }
  $stream = $null
  try {
    # Bound disk reads even if a repeated preflight has produced a huge log.
    $stream = [IO.File]::Open($LogPath, 'Open', 'Read', 'ReadWrite')
    $length = [int][Math]::Min(16384, $stream.Length)
    $offset = $stream.Length - $length
    $null = $stream.Seek($offset, 'Begin')
    $buffer = New-Object byte[] $length
    $read = $stream.Read($buffer, 0, $length)
    $text = [Text.Encoding]::UTF8.GetString($buffer, 0, $read)
    # Discard a possibly partial first line before redacting paths/secrets.
    if ($offset -gt 0) { $text = $text -replace '^[^\n]*(?:\n|$)', '' }
    $text = (($text -split '\r?\n' | Select-Object -Last 40) -join "`n")
    $text = $text -replace '(?i)(?:[a-z]:\\|\\\\)[^\r\n]*', '[REDACTED_PATH]'
    $text = $text -replace '(?i)https?://[^\s]+', '[REDACTED_URL]'
    $text = $text -replace '(?i)[\w.+-]+@[\w.-]+\.[a-z]{2,}', '[REDACTED_EMAIL]'
    $text = $text -replace '(?i)\b(?:authorization|bearer|password|passwd|token|secret|api[_-]?key)\b[^\r\n]*', '[REDACTED_SECRET]'
    if ($text.Length -gt 4096) { $text = $text.Substring($text.Length - 4096) }
    return $text
  } catch { return '' } finally { if ($stream) { $stream.Dispose() } }
}

function Clear-UpdateDiagnostic {
  $destination = $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE
  if ([string]::IsNullOrWhiteSpace($destination)) { return }
  try { [IO.File]::Delete($destination) } catch {
    Write-Warning "Cannot clear update diagnostic: $($_.Exception.Message)"
  }
}

function Write-UpdateDiagnostic([string]$Code, [string]$Message, [string]$Stage, [string]$LogPath) {
  $destination = $env:VECTCUT_UPDATE_DIAGNOSTIC_FILE
  if ([string]::IsNullOrWhiteSpace($destination)) { return }
  try {
    $json = [ordered]@{
      code = $Code
      message = $Message
      stage = $Stage
      timestamp = [DateTime]::UtcNow.ToString('o')
      preflightLogTail = Get-PreflightLogTail $LogPath
    } | ConvertTo-Json -Compress
    $parent = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($destination))
    $null = [IO.Directory]::CreateDirectory($parent)
    [IO.File]::WriteAllText($destination, $json, (New-Object System.Text.UTF8Encoding($false)))
  } catch {
    # Diagnostics must never hide the original installer failure.
    Write-Warning "Cannot write update diagnostic: $($_.Exception.Message)"
  }
}

if ($DiagnosticClear) { Clear-UpdateDiagnostic }
elseif ($DiagnosticCode) { Write-UpdateDiagnostic $DiagnosticCode $DiagnosticMessage $DiagnosticStage $DiagnosticLogPath }
