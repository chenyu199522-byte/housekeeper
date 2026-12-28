# GitHub-hosted, disposable Windows runner only. Sign the payload before NSIS.
$ErrorActionPreference = 'Stop'
if ($env:HK_RUNNER_KIND -ne 'github-hosted' -or $env:HK_SIGNED_BUILD -ne '1') { throw 'Expected hosted signing job' }
$expected = $env:HK_WINDOWS_THUMBPRINT
if ($expected -cnotmatch '^[A-F0-9]{40}$') { throw 'Invalid signer' }
$tool = Get-ChildItem -Path 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (-not $tool) { throw 'Windows SDK missing' }
function Assert-HousekeeperSignature([string]$file) {
  & $tool.FullName verify /pa /tw $file
  if ($LASTEXITCODE -ne 0) { throw "Signature verification failed for $file" }
  $result=Get-AuthenticodeSignature -LiteralPath $file
  if ($result.Status -ne 'Valid' -or $result.SignerCertificate.Thumbprint -cne $expected -or -not $result.TimeStamperCertificate) {
    throw "Unexpected signer or timestamp for $file"
  }
}
if (Test-Path -LiteralPath "Cert:\CurrentUser\My\$expected") { throw 'Expected a clean certificate store' }
$pfx = Join-Path $env:RUNNER_TEMP ('hk-' + [guid]::NewGuid().ToString('N') + '.pfx')
try {
  [IO.File]::WriteAllBytes($pfx,[Convert]::FromBase64String($env:HK_WINDOWS_PFX))
  $password=ConvertTo-SecureString -String $env:HK_WINDOWS_PFX_PASSWORD -AsPlainText -Force
  $cert = Import-PfxCertificate -FilePath $pfx -CertStoreLocation Cert:\CurrentUser\My -Password $password
  if ($expected -cnotin $cert.Thumbprint) { throw 'Signing certificate mismatch' }
} finally {
  $env:HK_WINDOWS_PFX = $null
  $env:HK_WINDOWS_PFX_PASSWORD = $null
  if (Test-Path -LiteralPath $pfx) { Remove-Item -LiteralPath $pfx }
}
foreach ($file in @('release-windows/win-unpacked/Housekeeper.exe','release-windows/win-unpacked/resources/Housekeeper.Speech.exe')) {
  & $tool.FullName sign /sha1 $expected /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file
  if ($LASTEXITCODE -ne 0) { throw "Signing failed for $file" }
  Assert-HousekeeperSignature $file
}
node scripts/build-installer.cjs release-windows
if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
$version=(Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).version
Assert-HousekeeperSignature "release-windows/Housekeeper-$version-Windows-x64.exe"
# Runner teardown destroys the per-job certificate store and private keys.
