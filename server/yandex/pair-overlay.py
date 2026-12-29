"""Build a single-file, Start-only patch. No deployment, credentials or ledger input."""
from pathlib import Path
from hashlib import sha256
import base64, gzip, json, sys, zipfile

original = '036b111fcdd3b26c105fa5101ae7b0f5f945cc79c2223fe9ae1baa02970472a8'
manifest_hash = '46429db33e2eada1cf05ee9ed54602b28b76c553adc96da2fd22d7f2ce9828a1'
def digest(data):
    return sha256(data).hexdigest()

archive = Path(sys.argv[1])
if digest(archive.read_bytes()) != original:
    raise SystemExit('WRONG_KIT')
source = Path(__file__).parent / 'windows'
with zipfile.ZipFile(archive) as z:
    manifest = z.read('manifest.json')
    if digest(manifest) != manifest_hash:
        raise SystemExit('WRONG_MANIFEST')
    files = json.loads(manifest)['files']
    if files['Deploy.ps1'] != 'f7997c0fc9e689207c2e3c5e3c09e3e285bf4ee64e744d2aab661252ad936141':
        raise SystemExit('WRONG_DEPLOY')
    for name, expected in files.items():
        if digest(z.read(name)) != expected:
            raise SystemExit('CORRUPT_INPUT')

script = r"""#requires -Version 5.1
[CmdletBinding()]
param(
  [string]$Kit=(Join-Path $PSScriptRoot 'SH43-Final-8ee3fb3'),
  [switch]$Start,
  [switch]$BillingChecked,
  [switch]$TrustTemporaryLeaf
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($Start -and (!$BillingChecked -or !$TrustTemporaryLeaf)) {throw 'CONSENT_REQUIRED'}
function Assert-Bytes([string]$PathName,[string]$Expected) {
  if ((Get-FileHash -LiteralPath $PathName -Algorithm SHA256).Hash -ne $Expected) {throw 'PAIR_CHECKSUM_FAILED'}
}
function Write-PairFile([string]$Name,[string]$Encoded,[string]$Expected) {
  $path=Join-Path $stage $Name
  $inputBytes=[IO.MemoryStream]::new([Convert]::FromBase64String($Encoded))
  $gzip=[IO.Compression.GZipStream]::new($inputBytes,[IO.Compression.CompressionMode]::Decompress)
  $outFile=[IO.File]::Create($path)
  try {$gzip.CopyTo($outFile)} finally {$outFile.Dispose(); $gzip.Dispose(); $inputBytes.Dispose()}
  Assert-Bytes $path $Expected
}
$Kit=(Get-Item -LiteralPath $Kit).FullName
$stage=Join-Path ([IO.Path]::GetTempPath()) ('SH43-Pair-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $stage
try {
  $manifestFile=Join-Path $stage 'manifest.json'
  [IO.File]::Copy((Join-Path $Kit 'manifest.json'),$manifestFile)
  Assert-Bytes $manifestFile '@OLD@'
  $raw=[IO.File]::ReadAllText($manifestFile)
  $catalog=$raw | ConvertFrom-Json
  foreach($section in @('files','assets')) {
    foreach($entry in $catalog.$section.PSObject.Properties) {
      $name=$entry.Name
      if ($section -eq 'assets') {$name='dist-yandex/'+$name}
      $dest=Join-Path $stage $name
      $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
      [IO.File]::Copy((Join-Path $Kit $name),$dest)
      Assert-Bytes $dest $entry.Value
    }
  }
""".replace('@OLD@',manifest_hash)
for name in ['Deploy.ps1','bridge.mjs','run.mjs']:
    new = (source/name).read_bytes().replace(b'\r\n',b'\n')
    encoded = base64.b64encode(gzip.compress(new,mtime=0)).decode()
    target = digest(new)
    script += f"  Write-PairFile '{name}' '{encoded}' '{target}'\n"
    script += f"  $raw=$raw.Replace('{files[name]}','{target}')\n"
    manifest = manifest.replace(files[name].encode(),target.encode())
script += r"""  [IO.File]::WriteAllText($manifestFile,$raw,[Text.UTF8Encoding]::new($false))
  Assert-Bytes $manifestFile '@NEW@'
  $deploy=Join-Path $stage 'Deploy.ps1'
  if ($Start) {
    & $deploy -Mode Start -ApprovedRub 200 -BillingChecked -TrustTemporaryLeaf
  } else {
    & $deploy -Mode DryRun
  }
} finally {
  Remove-Item -LiteralPath $stage -Recurse -Force
}
""".replace('@NEW@',digest(manifest))
out = Path(sys.argv[2])
with out.open('xb') as f:
    f.write(script.encode('ascii'))
print(digest(out.read_bytes()),out.name)
