#requires -Version 5.1
[CmdletBinding()]
param(
  [ValidateSet('DryRun','Plan','Postbox','Verify','Prepare','Apply','Start','Inventory')]
  [string]$Mode='DryRun',
  [int]$ApprovedRub=0,
  [switch]$BillingChecked,
  [switch]$TrustTemporaryLeaf
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach($file in $manifest.files.PSObject.Properties) {
  if ($file.Name -notmatch '^[a-zA-Z0-9_.-]+$') { throw 'BAD_MANIFEST' }
  $path=Join-Path $PSScriptRoot $file.Name
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $file.Value) { throw 'CHECKSUM_FAILED' }
}
foreach($asset in $manifest.assets.PSObject.Properties) {
  if ($asset.Name -notmatch '^[a-zA-Z0-9_./-]+$' -or $asset.Name.Contains('..') -or $asset.Name.StartsWith('/')) { throw 'BAD_ASSET' }
  $path=Join-Path (Join-Path $PSScriptRoot 'dist-yandex') $asset.Name
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $asset.Value) { throw 'STATIC_CHECKSUM_FAILED' }
}
$api=Get-Item -LiteralPath (Join-Path $PSScriptRoot 'api.zip')
if ($api.Length -ge 3500000 -or (4*[Math]::Ceiling($api.Length/3)) -ge 3400000) { throw 'API_TOO_LARGE' }
Write-Host "SHA256 OK. API $($api.Length) bytes. Site $($manifest.siteBytes) bytes."
if ($Mode -eq 'DryRun') {
  Write-Host 'OFFLINE. No login, cloud requests, certificates or resources.'
  Write-Host 'Plan: new folder, service account, serverless YDB, private bucket and private Node.js function. No public gateway.'
  Write-Host 'Requires Node.js 22+ and signed-in YC CLI for the next step.'
  return
}
if ($Mode -in @('Postbox','Prepare','Apply','Start') -and (!$BillingChecked -or $ApprovedRub -le 0)) {
  throw 'STOP: agree a budget and verify billing first. No automatic spending cap.'
}
if (($Mode -eq 'Start' -or ($Mode -eq 'Apply' -and $TrustTemporaryLeaf)) -and $env:OS -ne 'Windows_NT') {throw 'Start requires Windows.'}
if ($Mode -eq 'Start' -and !$TrustTemporaryLeaf) {throw 'Explicit consent required for a temporary user TLS leaf.'}
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$env:SH_YC_PATH=(Get-Command yc -CommandType Application | Select-Object -First 1).Source
$runner=Join-Path $PSScriptRoot 'run.mjs'
function Invoke-TestKit([string]$Action) {
  & $node $runner $Action $ApprovedRub
  if ($LASTEXITCODE -ne 0) { throw 'STOP. Inspect the code above. Preserve the local deployment ledger.' }
}
if ($Mode -ne 'Start') {
  Invoke-TestKit $Mode
  if ($Mode -ne 'Apply' -or !$TrustTemporaryLeaf) { return }
}
$hostName=Invoke-TestKit 'Host'
if ($hostName -cnotmatch '^sh-test-261228-[a-f0-9]{14}\.localhost$') {throw 'BAD_HOST'}
# Trust only the public portion of a short-lived, non-CA, serverAuth leaf.
# Never install a CA or put a private key in the Windows certificate store.
$rsa=[Security.Cryptography.RSA]::Create()
$rsa.KeySize=2048
$certRequest=[Security.Cryptography.X509Certificates.CertificateRequest]::new(
 "CN=$hostName",$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddDnsName($hostName)
$certRequest.CertificateExtensions.Add($san.Build())
$certRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
$oids=[Security.Cryptography.OidCollection]::new()
[void]$oids.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
$certRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids,$true))
$cert=$certRequest.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1),[DateTimeOffset]::UtcNow.AddHours(2))
$leaf=[Security.Cryptography.X509Certificates.X509Certificate2]::new($cert.RawData)
$store=[Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
$store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
$installed=$false
try {
  Write-Host "Temporary leaf for $hostName only. Thumbprint $($leaf.Thumbprint)"
  $store.Add($leaf)
  $installed=$true
  $env:SH_LOCAL_PFX=[Convert]::ToBase64String($cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,''))
  Invoke-TestKit 'Start'
} finally {
  $env:SH_LOCAL_PFX=$null
  if ($installed) { $store.Remove($leaf) }
  $store.Close()
  $rsa.Dispose()
  $cert.Dispose()
  $leaf.Dispose()
}
