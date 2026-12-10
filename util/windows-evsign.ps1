$ErrorActionPreference = 'Stop'
$file = $env:EVSIGN_FILE_PATH
if (-not $file -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
  throw 'Missing signing target'
}
if (-not $env:EVSIGN_LICENSE -or -not (Test-Path -LiteralPath $env:EVSIGN_CLIENT_PATH -PathType Leaf)) {
  throw 'Missing EVSign license or client'
}

# Cross-platform optional dependencies may include Mach-O .node files.
$stream = [System.IO.File]::OpenRead($file)
try { $isWindowsBinary = $stream.ReadByte() -eq 0x4D -and $stream.ReadByte() -eq 0x5A }
finally { $stream.Dispose() }
if (-not $isWindowsBinary) {
  Write-Host "[evsign-detail] Skipping non-Windows binary: $file"
  exit 0
}

$sig = Get-AuthenticodeSignature -LiteralPath $file
if ($sig.Status -eq 'Valid') {
  if ($env:EVSIGN_REQUIRE_TIMESTAMP -eq '1' -and -not $sig.TimeStamperCertificate) {
    throw "Missing timestamp on required application signature: $file"
  }
  Write-Host "[evsign-detail] Preserving valid signature: $file ($($sig.SignerCertificate.Subject))"
  exit 0
}
if ($sig.Status -ne 'NotSigned') {
  throw "Refusing to overwrite an invalid signature: $file ($($sig.Status): $($sig.StatusMessage))"
}

Write-Host "EVSign signing: $file"
$clientOutput = New-Object 'System.Collections.Generic.List[string]'
$signExit = $null
$previousErrorActionPreference = $ErrorActionPreference
try {
  # Windows PowerShell wraps native stderr in ErrorRecords. Capture it without
  # aborting before the explicit exit-code and Authenticode checks below.
  $ErrorActionPreference = 'Continue'
  & $env:EVSIGN_CLIENT_PATH $file -key $env:EVSIGN_LICENSE -sha256 2>&1 | ForEach-Object {
    $line = "$_".Replace($env:EVSIGN_LICENSE, '***')
    $clientOutput.Add($line)
    Write-Host "[evsign-detail] $line"
  }
  $signExit = $LASTEXITCODE
} finally {
  $ErrorActionPreference = $previousErrorActionPreference
}
$sig = Get-AuthenticodeSignature -LiteralPath $file
Write-Host "[evsign-detail] Signature status: $($sig.Status); EVSign exit code: $signExit"
if ($sig.Status -ne 'Valid' -or -not $sig.TimeStamperCertificate) {
  Write-Host "[evsign-error] Target: $file; client exit code: $signExit; Authenticode status: $($sig.Status)"
  if ($clientOutput.Count -eq 0) {
    Write-Host '[evsign-error] The signing client produced no output.'
  } else {
    # Failure diagnostics must not be hidden by the CI noise filter.
    $clientOutput | Select-Object -Last 30 | ForEach-Object { Write-Host "[evsign-error] $_" }
  }
  throw "EVSign did not produce a valid timestamped signature: $file (client exit: $signExit; status: $($sig.Status)). See [evsign-error] client output above."
}
Write-Host "[evsign-detail] Signer: $($sig.SignerCertificate.Subject)"
Write-Host "[evsign-detail] Certificate validity: $($sig.SignerCertificate.NotBefore) - $($sig.SignerCertificate.NotAfter)"
Write-Host "[evsign-detail] Timestamp authority: $($sig.TimeStamperCertificate.Subject)"
if ($signExit -ne 0) {
  Write-Warning "EVSign returned $signExit, but the timestamped signature verifies successfully."
}
