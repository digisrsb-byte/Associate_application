# One-shot remote migrate for associate_live (Particular free-text / 006).
# Usage: right-click → Run with PowerShell, or:
#   powershell -ExecutionPolicy Bypass -File .\scripts\run-remote-migrate-006.ps1

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

Write-Host ""
Write-Host "ASSOCIATE remote migrate (associate_live)" -ForegroundColor Cyan
Write-Host "Host: 35.234.210.31  |  DB: associate_live"
Write-Host ""

$secure = Read-Host "Postgres password" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) | Out-Null
}

if ([string]::IsNullOrWhiteSpace($plain)) {
  Write-Host "Password was empty. Stopped." -ForegroundColor Red
  exit 1
}

$enc = [uri]::EscapeDataString($plain)
$plain = $null

$env:DB_TARGET_MODE = "remote"
$env:DATABASE_URL = "postgresql://postgres:${enc}@35.234.210.31:5432/associate_live?sslmode=require"
$env:DB_APPROVED_REMOTE_HOST = "35.234.210.31"
$env:DB_APPROVED_REMOTE_DATABASE = "associate_live"
$env:DB_MIGRATE_CONFIRM = "associate_live"
$env:DB_REMOTE_MIGRATE_ACK = "I_UNDERSTAND_THIS_MODIFIES_REMOTE_SCHEMA"
$env:DB_REMOTE_MIGRATE_TOKEN = "MIGRATE_REMOTE_associate_live"
$env:DB_SSL_INSECURE_SKIP_VERIFY = "1"

Write-Host "Connecting to 35.234.210.31 / associate_live ..." -ForegroundColor Yellow
npm run db:migrate
$code = $LASTEXITCODE

$env:DATABASE_URL = $null
$enc = $null

if ($code -eq 0) {
  Write-Host ""
  Write-Host "Done. Look for Applied 006_others_work_particular_free_text." -ForegroundColor Green
} else {
  Write-Host ""
  Write-Host "Migrate failed (exit $code)." -ForegroundColor Red
}

exit $code
