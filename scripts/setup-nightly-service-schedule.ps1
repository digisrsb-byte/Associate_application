<#
.SYNOPSIS
  Schedule ASSOCIATE Cloud Run (+ optional Cloud SQL) night shutdown.

  Band:  7:00 PM IST  → max-instances=0  (service unavailable)
  Chalu: 8:00 AM IST  → max-instances restored

  Prerequisites:
    1. Install Google Cloud SDK (gcloud) and sign in
    2. Project: associate-it-gst-management
    3. Run this once from PowerShell

  Example:
    powershell -ExecutionPolicy Bypass -File .\scripts\setup-nightly-service-schedule.ps1
    powershell -ExecutionPolicy Bypass -File .\scripts\setup-nightly-service-schedule.ps1 -IncludeCloudSql
#>

param(
  [string]$Project = 'associate-it-gst-management',
  [string]$Region = 'asia-south1',
  [string]$Service = 'associate-web',
  [string]$SqlInstance = 'associate-pg',
  [int]$DayMaxInstances = 20,
  [switch]$IncludeCloudSql
)

$ErrorActionPreference = 'Stop'

function Require-Gcloud {
  $gcloud = Get-Command gcloud -ErrorAction SilentlyContinue
  if (-not $gcloud) {
    $fallback = Join-Path $env:LOCALAPPDATA 'Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd'
    if (Test-Path $fallback) { return $fallback }
    throw 'gcloud not found. Install Google Cloud SDK, then re-run this script.'
  }
  return 'gcloud'
}

$gc = Require-Gcloud
Write-Host "Using: $gc" -ForegroundColor Cyan
Write-Host "Project=$Project Region=$Region Service=$Service" -ForegroundColor Cyan

& $gc config set project $Project | Out-Null
& $gc services enable cloudscheduler.googleapis.com run.googleapis.com sqladmin.googleapis.com --project $Project

# Cloud Scheduler needs an App Engine app in some projects for the location;
# asia-south1 Scheduler is fine for HTTP targets once API is enabled.
$schedLocation = 'asia-south1'

$saEmail = & $gc iam service-accounts list --project $Project --filter='displayName:Compute Engine default service account' --format='value(email)' 2>$null
if (-not $saEmail) {
  $projectNumber = & $gc projects describe $Project --format='value(projectNumber)'
  $saEmail = "$projectNumber-compute@developer.gserviceaccount.com"
}
Write-Host "Scheduler invoker SA: $saEmail" -ForegroundColor Yellow

# Allow Scheduler's SA to update Cloud Run
& $gc projects add-iam-policy-binding $Project `
  --member="serviceAccount:$saEmail" `
  --role='roles/run.admin' `
  --condition=None | Out-Null

& $gc projects add-iam-policy-binding $Project `
  --member="serviceAccount:$saEmail" `
  --role='roles/iam.serviceAccountUser' `
  --condition=None | Out-Null

if ($IncludeCloudSql) {
  & $gc projects add-iam-policy-binding $Project `
    --member="serviceAccount:$saEmail" `
    --role='roles/cloudsql.admin' `
    --condition=None | Out-Null
}

function Upsert-Job {
  param(
    [string]$Name,
    [string]$Schedule,
    [string]$Uri,
    [string]$Body
  )
  $exists = & $gc scheduler jobs describe $Name --location=$schedLocation --project=$Project 2>$null
  $common = @(
    'scheduler', 'jobs', 'update', 'http', $Name,
    "--location=$schedLocation",
    "--project=$Project",
    "--schedule=$Schedule",
    '--time-zone=Asia/Kolkata',
    "--uri=$Uri",
    '--http-method=PATCH',
    '--headers=Content-Type=application/json',
    "--message-body=$Body",
    "--oauth-service-account-email=$saEmail"
  )
  if ($LASTEXITCODE -ne 0 -or -not $exists) {
    $common[2] = 'create'
  }
  & $gc @common
  if ($LASTEXITCODE -ne 0) { throw "Failed to upsert job $Name" }
  Write-Host "OK job: $Name ($Schedule Asia/Kolkata)" -ForegroundColor Green
}

$runUri = "https://run.googleapis.com/v2/projects/$Project/locations/$Region/services/$Service`?updateMask=template.scaling.max_instance_count"

# 19:00 IST → scale to zero (band)
$stopBody = '{"template":{"scaling":{"maxInstanceCount":0}}}'
Upsert-Job -Name 'associate-web-night-stop' -Schedule '0 19 * * *' -Uri $runUri -Body $stopBody

# 08:00 IST → restore capacity (chalu)
$startBody = "{`"template`":{`"scaling`":{`"maxInstanceCount`":$DayMaxInstances}}}"
Upsert-Job -Name 'associate-web-morning-start' -Schedule '0 8 * * *' -Uri $runUri -Body $startBody

if ($IncludeCloudSql) {
  # Cloud SQL stop/start (saves DB cost; start a few minutes before web)
  $sqlUri = "https://sqladmin.googleapis.com/sql/v1beta4/projects/$Project/instances/$SqlInstance"
  Upsert-Job -Name 'associate-sql-night-stop' -Schedule '5 19 * * *' -Uri $sqlUri -Body '{"settings":{"activationPolicy":"NEVER"}}'
  Upsert-Job -Name 'associate-sql-morning-start' -Schedule '55 7 * * *' -Uri $sqlUri -Body '{"settings":{"activationPolicy":"ALWAYS"}}'
  Write-Host "Cloud SQL also scheduled (stop 19:05, start 07:55 IST)." -ForegroundColor Green
}

Write-Host ""
Write-Host "Done." -ForegroundColor Cyan
Write-Host "Night band: 7:00 PM IST  |  Morning start: 8:00 AM IST"
Write-Host "Test now (optional):"
Write-Host "  gcloud scheduler jobs run associate-web-night-stop --location=$schedLocation --project=$Project"
Write-Host "  gcloud scheduler jobs run associate-web-morning-start --location=$schedLocation --project=$Project"
