#requires -Version 5.1
param([ValidateSet('Offline','PrepareApi','EnableApi')][string]$Mode='Offline')
$ErrorActionPreference='Stop'
if ($env:NODE_OPTIONS -or $env:NODE_DEBUG -or $env:NODE_DEBUG_NATIVE -or $env:SSLKEYLOGFILE -or $env:NODE_TLS_REJECT_UNAUTHORIZED -eq '0' -or $env:DEBUG) {throw 'UNSAFE_ENVIRONMENT'}
$runner=Join-Path $PSScriptRoot 'connect.cjs'
if ((Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash -ne '@RUNNER@') {throw 'CHECKSUM'}
$cli='offline'
if ($Mode -ne 'Offline') {$cli=(Get-Command yc.exe -CommandType Application | Select-Object -First 1).Source}
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
& $node --no-warnings $runner $Mode $cli
if ($LASTEXITCODE -ne 0) {throw 'STOP. Site has not been published.'}
