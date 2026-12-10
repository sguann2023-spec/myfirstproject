param([Parameter(Mandatory = $true)][string]$Directory)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Directory).Path
$unsignedCount = 0
$invalidCount = 0
$verifiedCount = 0
$rows = @(foreach ($file in (Get-ChildItem -LiteralPath $root -Recurse -File)) {
  if ($file.Extension -notin @('.exe', '.dll', '.node', '.pyd')) { continue }
  $stream = [System.IO.File]::OpenRead($file.FullName)
  try { $isWindowsBinary = $stream.ReadByte() -eq 0x4D -and $stream.ReadByte() -eq 0x5A }
  finally { $stream.Dispose() }
  if (-not $isWindowsBinary) { continue }
  $relative = $file.FullName.Substring($root.Length + 1)
  $sig = Get-AuthenticodeSignature -LiteralPath $file.FullName
  if ($sig.Status -eq 'Valid') { $verifiedCount++ }
  elseif ($sig.Status -eq 'NotSigned') { $unsignedCount++ }
  else { $invalidCount++ }
  [PSCustomObject]@{
    Path = $relative
    Status = "$($sig.Status)"
    Signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
    SHA256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    Message = $sig.StatusMessage
  }
})
New-Item -ItemType Directory -Force -Path '.ci-logs' | Out-Null
$rows | Export-Csv -LiteralPath '.ci-logs/windows-signatures.csv' -NoTypeInformation -Encoding UTF8
Write-Host "Windows signature inventory: $verifiedCount valid, $unsignedCount unsigned, $invalidCount invalid."
if ($unsignedCount -gt 0) {
  Write-Warning 'Unsigned bundled binaries remain. See windows-signatures.csv; Smart App Control compatibility is NOT verified.'
}
if ($invalidCount -gt 0) {
  $rows | Where-Object { $_.Status -notin @('Valid', 'NotSigned') } | Format-Table Path, Status, Message -Wrap
  throw 'Bundled binaries contain invalid signatures; refusing to publish.'
}
