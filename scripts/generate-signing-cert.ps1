<#
.SYNOPSIS
Creates a self-signed Authenticode code-signing certificate for local
CotEditor builds - no paid CA certificate required.

.DESCRIPTION
Generates an RSA-3072/SHA-256 code-signing certificate in the current user's
personal store (Cert:\CurrentUser\My) and exports it to build/signing/ as:
  - coteditor-selfsigned.pfx  (private key; consumed by `npm run package`)
  - coteditor-selfsigned.cer  (public certificate; consumed by `npm run signing:trust`)
Both files are git-ignored. The PFX password defaults to 'coteditor-local'
(the file never leaves this machine; the password only guards it at rest -
pass -Password and set COTEDITOR_SIGN_PASSWORD at build time to change it).

.NOTES
Run via: npm run signing:cert
Re-running is a no-op while the PFX exists; use -Force to mint a fresh
certificate (then re-run `npm run signing:trust` once).
#>
[CmdletBinding()]
param(
  [string]$Subject = 'CN=CotEditor Windows Port (local build)',
  [string]$Password = 'coteditor-local',
  [int]$ValidYears = 10,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$outDir = Join-Path $PSScriptRoot '..\build\signing'
$pfxPath = Join-Path $outDir 'coteditor-selfsigned.pfx'
$cerPath = Join-Path $outDir 'coteditor-selfsigned.cer'

if ((Test-Path $pfxPath) -and -not $Force) {
  Write-Host "Signing certificate already exists: $pfxPath"
  Write-Host "Re-run with -Force to replace it (then run 'npm run signing:trust' again)."
  exit 0
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject $Subject `
  -FriendlyName 'CotEditor local build signing' `
  -KeyAlgorithm RSA `
  -KeyLength 3072 `
  -HashAlgorithm SHA256 `
  -KeyExportPolicy Exportable `
  -KeyUsage DigitalSignature `
  -CertStoreLocation 'Cert:\CurrentUser\My' `
  -NotAfter (Get-Date).AddYears($ValidYears)

$secure = ConvertTo-SecureString -String $Password -AsPlainText -Force
Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath $cerPath | Out-Null

Write-Host ''
Write-Host "Subject    : $($cert.Subject)"
Write-Host "Thumbprint : $($cert.Thumbprint)"
Write-Host "Valid until: $($cert.NotAfter.ToString('yyyy-MM-dd'))"
Write-Host "PFX        : $pfxPath"
Write-Host "CER        : $cerPath"
Write-Host ''
Write-Host "'npm run package' now signs every binary automatically."
Write-Host "Next (one time): npm run signing:trust"
if ($Password -ne 'coteditor-local') {
  Write-Host "Custom password used - set COTEDITOR_SIGN_PASSWORD before 'npm run package'."
}
