<#
.SYNOPSIS
Trusts the local CotEditor signing certificate for the current user account
so signed builds validate as fully trusted ("Verified publisher").

.DESCRIPTION
Imports build/signing/coteditor-selfsigned.cer into:
  - Cert:\CurrentUser\TrustedPublisher  (silent)
  - Cert:\CurrentUser\Root              (Windows shows ONE security dialog - click Yes)
This is a one-time step per user account (repeat only after regenerating the
certificate with -Force). It affects only YOUR user account - no admin rights
needed, nothing machine-wide.

.NOTES
Run via: npm run signing:trust
To undo later: certmgr.msc -> Trusted Root Certification Authorities /
Trusted Publishers -> delete "CotEditor Windows Port (local build)".
#>
[CmdletBinding()]
param(
  # Resolved in the body: $PSScriptRoot is not yet populated during param()
  # default evaluation when run via `powershell -File` on PowerShell 5.1.
  [string]$CerPath
)

$ErrorActionPreference = 'Stop'

if (-not $CerPath) {
  $CerPath = Join-Path $PSScriptRoot '..\build\signing\coteditor-selfsigned.cer'
}

if (-not (Test-Path $CerPath)) {
  Write-Error "Public certificate not found: $CerPath`nRun 'npm run signing:cert' first."
}

Write-Host 'Importing into CurrentUser\TrustedPublisher...'
Import-Certificate -FilePath $CerPath -CertStoreLocation 'Cert:\CurrentUser\TrustedPublisher' | Out-Null

Write-Host 'Importing into CurrentUser\Root - Windows will show a one-time security dialog. Click Yes.'
Import-Certificate -FilePath $CerPath -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null

Write-Host ''
Write-Host 'Done. CotEditor build signatures are now fully trusted for this user account.'
Write-Host "Verify with: Get-AuthenticodeSignature dist\CotEditor-Setup-*.exe"
