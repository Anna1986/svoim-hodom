#requires -Version 5.1
[CmdletBinding()]
param([string]$Destination='DryRun',[int]$ApprovedRub=0)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$live=$Destination -cne 'DryRun'
if ($live -and ($Destination -cnotmatch '^sh-prod-[a-f0-9]{14}$' -or $ApprovedRub -ne 50 -or $env:OS -ne 'Windows_NT')) {throw 'TARGET_AND_COST_APPROVAL_REQUIRED'}
if ($env:NODE_OPTIONS -or $env:NODE_DEBUG -or $env:NODE_DEBUG_NATIVE -or $env:SSLKEYLOGFILE -or $env:NODE_TLS_REJECT_UNAUTHORIZED -eq '0') {throw 'UNSAFE_NODE_SETTINGS'}
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$cli='offline'
if ($live) {$cli=(Get-Command yc.exe -CommandType Application | Select-Object -First 1).Source}
$dir=Join-Path ([IO.Path]::GetTempPath()) ('SH43-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $dir
$runner=Join-Path $dir 'copy.cjs'
$proc=$null
$secret=$null
try {
  $stream=[IO.MemoryStream]::new([Convert]::FromBase64String('@PAYLOAD@'))
  $zip=[IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress)
  $outFile=[IO.File]::Create($runner)
  try {$zip.CopyTo($outFile)} finally {$outFile.Dispose();$zip.Dispose();$stream.Dispose()}
  if ((Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash -ne '@HASH@') {throw 'CHECKSUM_FAILED'}
  $info=[Diagnostics.ProcessStartInfo]::new()
  $info.FileName=$node
  $info.WorkingDirectory=$dir
  $info.Arguments='--no-warnings "'+$runner+'" '+$Destination+' '+$ApprovedRub+' "'+$cli+'"'
  $info.UseShellExecute=$false
  $info.RedirectStandardInput=$true
  $info.RedirectStandardError=$true
  foreach($k in @('DEBUG','NODE_PATH','SUPABASE_SECRET_KEY','NODE_V8_COVERAGE')) {$info.EnvironmentVariables.Remove($k)}
  if ($live) {
    Write-Host "Production copy to $Destination only. Estimate approved: 50 RUB, not a hard cap. No cutover."
    $secret=Read-Host 'Supabase migration_sh43 key' -AsSecureString
    if ($secret.Length -lt 15 -or $secret.Length -gt 1024) {throw 'KEY_LENGTH'}
  }
  $proc=[Diagnostics.Process]::Start($info)
  $errorText=$proc.StandardError.ReadToEndAsync()
  try {
    if ($live) {
      $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
      try {
        for ($i=0;$i -lt $secret.Length;$i++) {
          $n=[Runtime.InteropServices.Marshal]::ReadInt16($ptr,2*$i)
          if ($n -lt 33 -or $n -gt 126) {throw 'BAD_KEY_CHARACTER'}
          $proc.StandardInput.BaseStream.WriteByte([byte]$n)
        }
      } finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secret.Dispose();$secret=$null}
    }
  } finally {$proc.StandardInput.Close()}
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0) {
    foreach ($line in ($errorText.Result -split '\r?\n')) {if($line -cmatch '^STOP [A-Za-z_]+ [A-Z0-9_]+$'){Write-Host $line}}
    throw 'COPY_STOPPED. No site switch.'
  }
} finally {
  if ($secret) {$secret.Dispose()}
  if ($proc) {$proc.Dispose()}
  Remove-Item -LiteralPath $dir -Force -Recurse
}
