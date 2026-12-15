<#
.SYNOPSIS
  Rebuild the app image from scratch and restart it with the latest code.

.DESCRIPTION
  Run it after a milestone, or whenever you want a fresh restart:

      powershell -ExecutionPolicy Bypass -File scripts\restart-docker.ps1

  (or double-click scripts\restart-docker.cmd, or from WSL / Git Bash run
  scripts/restart-docker.sh)

  1. Starts Docker Desktop if it isn't running.
  2. Clears Docker's build cache and rebuilds the image with no cache,
     pulling fresh base images. The running app keeps going meanwhile, so
     a failed build changes nothing.
  3. Stops the app and backs up data\spending.db to data\backups\
     (keeps the last 10 of these backups).
  4. Starts the app on the new image and waits until it answers.
  5. Removes the old, now unused images.

  On startup the app migrates the database if the new code needs it (for
  example the rules v2 switch-over, which makes its own backup too).

.PARAMETER KeepCache
  Skip clearing the build cache and rebuilding with no cache (faster).
#>
param([switch]$KeepCache)

# Docker writes progress to stderr; Windows PowerShell would treat that as an
# error under "Stop", so failures are caught by exit code instead.
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nFAILED: $text" -ForegroundColor Red; exit 1 }

# Run a native command and stop if it fails.
function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { Fail "docker $($args -join ' ')" }
}

# --- 1. Docker ---------------------------------------------------------------
Step "Checking Docker"
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    $candidates = @(
        "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin",
        "$env:ProgramFiles\Docker\Docker\resources\bin"
    )
    $bin = $candidates | Where-Object { Test-Path (Join-Path $_ "docker.exe") } | Select-Object -First 1
    if (-not $bin) { Fail "docker.exe not found. Is Docker Desktop installed?" }
    $env:Path = "$bin;$env:Path"
}

& docker info *> $null
if ($LASTEXITCODE -ne 0) {
    $desktop = @(
        "$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe",
        "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $desktop) { Fail "Docker isn't running and Docker Desktop wasn't found." }
    Write-Host "Starting Docker Desktop..."
    Start-Process $desktop
    $deadline = (Get-Date).AddMinutes(3)
    do {
        Start-Sleep -Seconds 5
        & docker info *> $null
    } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
    if ($LASTEXITCODE -ne 0) { Fail "Docker didn't start within 3 minutes." }
}
Write-Host "Docker is running."

# --- 2. Build ----------------------------------------------------------------
if ($KeepCache) {
    Step "Building the image (using the cache)"
    Invoke-Docker compose build
} else {
    Step "Clearing the build cache"
    Invoke-Docker builder prune --force
    Step "Building the image from scratch"
    Invoke-Docker compose build --no-cache --pull
}

# --- 3. Stop and back up -----------------------------------------------------
Step "Stopping the app"
Invoke-Docker compose down --remove-orphans

$db = Join-Path $root "data\spending.db"
if (Test-Path $db) {
    Step "Backing up the database"
    $backups = Join-Path $root "data\backups"
    New-Item -ItemType Directory -Force $backups | Out-Null
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $copy = Join-Path $backups "spending-before-restart-$stamp.db"
    try { Copy-Item $db $copy -ErrorAction Stop }
    catch { Fail "couldn't back up the database: $_. Start the app again with: docker compose up -d" }
    Write-Host "Saved $copy"
    # Keep the 10 newest restart backups (other backups are left alone).
    Get-ChildItem $backups -Filter "spending-before-restart-*.db" |
        Sort-Object Name -Descending | Select-Object -Skip 10 |
        ForEach-Object { Remove-Item $_.FullName -Confirm:$false }
} else {
    Write-Host "No data\spending.db yet: the app will create one."
}

# --- 4. Start ----------------------------------------------------------------
Step "Starting the app on the new image"
Invoke-Docker compose up --detach --force-recreate

Write-Host "Waiting for http://127.0.0.1:8000 ..."
$ok = $false
$deadline = (Get-Date).AddMinutes(2)
while (-not $ok -and (Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    try {
        $r = Invoke-WebRequest "http://127.0.0.1:8000/api/health" -UseBasicParsing -TimeoutSec 5
        $ok = $r.StatusCode -eq 200
    } catch { }
}
if (-not $ok) {
    Write-Host "`nThe app didn't answer. Recent logs:" -ForegroundColor Yellow
    & docker compose logs --tail 60
    Fail "the app didn't start. The backup above has your data as it was before."
}

# --- 5. Tidy up --------------------------------------------------------------
Step "Removing unused old images"
& docker image prune --force | Out-Null

Write-Host "`nDone. The app is running at http://127.0.0.1:8000" -ForegroundColor Green
& docker compose ps
