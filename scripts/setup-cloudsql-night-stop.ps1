<#
.SYNOPSIS
  Cloud SQL only: stop at 7:05 PM IST, start at 8:00 AM IST.
  Website (Cloud Run) stays up — only the database stops to save money.

  Prerequisites: Google Cloud SDK (gcloud) installed + logged in.

  Run once:
    powershell -ExecutionPolicy Bypass -File .\scripts\setup-cloudsql-night-stop.ps1
#>

param(
  [string]$Project = 'associate-it-gst-management',
  [string]$Location = 'asia-south1',
  [string]$SqlInstance = 'associate-pg'
)

$ErrorActionPreference = 'Stop'

function Get-Gcloud {
  $cmd = Get-Command gcloud -ErrorAction SilentlyContinue
  if ($cmd) { return 'gcloud' }
  $fallback = Join-Path $env:LOCALAPPDATA 'Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd'
  if (Test-Path $fallback) { return $fallback }
  throw @'
gcloud not found.

1) Install: https://cloud.google.com/sdk/docs/install
2) Open a NEW PowerShell and run:
     gcloud auth login
     gcloud config set project associate-it-gst-management
3) Re-run this script.
'@
}

$gc = Get-Gcloud
Write-Host "Using: $gc" -ForegroundColor Cyan
Write-Host "Project=$Project  SQL=$SqlInstance  Timezone=Asia/Kolkata" -ForegroundColor Cyan

& $gc config set project $Project | Out-Null
& $gc services enable cloudscheduler.googleapis.com sqladmin.googleapis.com --project $Project

$projectNumber = (& $gc projects describe $Project --format='value(projectNumber)').Trim()
$saEmail = "$projectNumber-compute@developer.gserviceaccount.com"
Write-Host "Scheduler service account: $saEmail" -ForegroundColor Yellow

& $gc projects add-iam-policy-binding $Project `
  --member="serviceAccount:$saEmail" `
  --role='roles/cloudsql.admin' `
  --condition=None | Out-Null

& $gc projects add-iam-policy-binding $Project `
  --member="serviceAccount:$saEmail" `
  --role='roles/iam.serviceAccountUser' `
  --condition=None | Out-Null

$sqlUri = "https://sqladmin.googleapis.com/sql/v1beta4/projects/$Project/instances/$SqlInstance"

function Upsert-SqlJob {
  param(
    [string]$Name,
    [string]$Schedule,
    [string]$BodyJson
  )

  $describe = & $gc scheduler jobs describe $Name --location=$Location --project=$Project 2>$null
  $action = if ($LASTEXITCODE -eq 0 -and $describe) { 'update' } else { 'create' }

  if ($action -eq 'create') {
    & $gc scheduler jobs create http $Name `
      --location=$Location `
      --project=$Project `
      --schedule=$Schedule `
      --time-zone='Asia/Kolkata' `
      --uri=$sqlUri `
      --http-method=PATCH `
      --headers='Content-Type=application/json' `
      --message-body=$BodyJson `
      --oauth-service-account-email=$saEmail
  } else {
    & $gc scheduler jobs update http $Name `
      --location=$Location `
      --project=$Project `
      --schedule=$Schedule `
      --time-zone='Asia/Kolkata' `
      --uri=$sqlUri `
      --http-method=PATCH `
      --headers='Content-Type=application/json' `
      --message-body=$BodyJson `
      --oauth-service-account-email=$saEmail
  }

  if ($LASTEXITCODE -ne 0) {
    throw "Failed to $action scheduler job: $Name"
  }
  Write-Host "OK: $Name  schedule='$Schedule' (Asia/Kolkata)" -ForegroundColor Green
}

# 7:05 PM IST → stop DB (activationPolicy NEVER)
Upsert-SqlJob `
  -Name 'associate-sql-night-stop' `
  -Schedule '5 19 * * *' `
  -BodyJson '{"settings":{"activationPolicy":"NEVER"}}'

# 8:00 AM IST → start DB (activationPolicy ALWAYS)
Upsert-SqlJob `
  -Name 'associate-sql-morning-start' `
  -Schedule '0 8 * * *' `
  -BodyJson '{"settings":{"activationPolicy":"ALWAYS"}}'

Write-Host ""
Write-Host "Done. Cloud Run website stays deployed." -ForegroundColor Cyan
Write-Host "  19:05 IST  → Cloud SQL STOP (save money)"
Write-Host "  08:00 IST  → Cloud SQL START"
Write-Host ""
Write-Host "Night window: login/data APIs will fail until DB is up again; static UI may still open."
Write-Host "Manual test:"
Write-Host "  gcloud scheduler jobs run associate-sql-night-stop --location=$Location --project=$Project"
Write-Host "  gcloud scheduler jobs run associate-sql-morning-start --location=$Location --project=$Project"
