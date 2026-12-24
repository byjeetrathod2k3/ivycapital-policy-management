<#
.SYNOPSIS
  Ivy Capital IBOS — Single-File Auto Setup, PostgreSQL Startup, Migrations, Build & Launch
#>
param(
  [switch]$SkipBuild,
  [switch]$NoBrowser,
  [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$PgDir = Join-Path $env:LOCALAPPDATA "ivy-pg16"
$PgBin = Join-Path $PgDir "pgsql\bin"
$PgData = Join-Path $PgDir "data"
$LogDir = Join-Path $PgDir "logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Stop-AppServices {
  foreach ($p in 3000, 4000) {
    $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
      if ($c.OwningProcess -gt 0) {
        Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
      }
    }
  }
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*@ivy/worker*' -or $_.CommandLine -like '*apps\worker\dist\index.js*' -or $_.CommandLine -like '*apps/worker/dist/index.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Stop) {
  Write-Host "Stopping Ivy Capital IBOS services..." -ForegroundColor Yellow
  Stop-AppServices
  if (Test-Path (Join-Path $PgBin "pg_ctl.exe")) {
    & (Join-Path $PgBin "pg_ctl.exe") -D $PgData stop -m fast 2>$null | Out-Null
  }
  Write-Host "All services stopped." -ForegroundColor Green
  exit 0
}

Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host "  Ivy Capital IBOS — Auto Setup, Migration & Launcher" -ForegroundColor Cyan
Write-Host "============================================================`n" -ForegroundColor Cyan

# 1. Check Node.js & pnpm.cmd
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20+ is required. Install from https://nodejs.org/"
}
$pnpmObj = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpmObj) { $pnpmObj = Get-Command pnpm -ErrorAction SilentlyContinue }
if (-not $pnpmObj) {
  Write-Host "Installing pnpm@12.28.0..." -ForegroundColor Yellow
  npm.cmd install -g pnpm@12.28.0
  $pnpmObj = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
}
if (-not $pnpmObj) { throw "pnpm is required. Run: npm install -g pnpm@12.28.0" }
$pnpm = $pnpmObj.Source

# 2. Ensure .env, apps/api/.env, packages/database/.env exist and load into Process env
function New-RandomHex([int]$bytes = 32) {
  $buf = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  return -join ($buf | ForEach-Object { $_.ToString("x2") })
}

$envFile = Join-Path $Root ".env"
$envExample = Join-Path $Root ".env.example"
if (-not (Test-Path $envFile) -and (Test-Path $envExample)) {
  Copy-Item $envExample $envFile
}
if (-not (Test-Path $envFile)) {
  Set-Content -Path $envFile -Value "" -Encoding UTF8
}

$envLines = [System.Collections.Generic.List[string]](Get-Content $envFile)
$envMap = @{}
foreach ($line in $envLines) {
  if ($line -match '^\s*([^#=]+?)\s*=\s*(.*)\s*$') {
    $envMap[$matches[1]] = $matches[2].Trim('"').Trim("'")
  }
}

$defaults = [ordered]@{
  "NODE_ENV"                      = "production"
  "APP_NAME"                      = "Ivy Capital"
  "APP_TAGLINE"                   = "Investing in Values with You"
  "APP_TIMEZONE"                  = "Asia/Kolkata"
  "API_PORT"                      = "4000"
  "API_HOST"                      = "0.0.0.0"
  "API_PREFIX"                    = "/api/v1"
  "CORS_ORIGINS"                  = "http://localhost:3000"
  "NEXT_PUBLIC_API_URL"           = "http://localhost:4000/api/v1"
  "NEXT_PUBLIC_APP_NAME"          = "Ivy Capital"
  "ALLOW_LAN_ORIGINS"             = "true"
  "ENABLE_REAL_NOTIFICATIONS"     = "false"
  "DATABASE_URL"                  = "postgresql://postgres@127.0.0.1:5432/ivy_capital?schema=public&connection_limit=20&pool_timeout=10"
  "DATABASE_ADMIN_URL"            = "postgresql://postgres@127.0.0.1:5432/ivy_capital?schema=public"
  "JWT_ACCESS_SECRET"             = (New-RandomHex 32)
  "JWT_REFRESH_SECRET"            = (New-RandomHex 32)
  "SESSION_SECRET"                = (New-RandomHex 32)
  "CSRF_SECRET"                   = (New-RandomHex 32)
  "ENCRYPTION_MASTER_KEY_V1"      = (New-RandomHex 32)
  "ENCRYPTION_ACTIVE_KEY_VERSION" = "v1"
}

$updatedEnv = $false
foreach ($k in $defaults.Keys) {
  $val = $envMap[$k]
  if ([string]::IsNullOrWhiteSpace($val) -or $val -match 'replace[-_]with|change[-_]?me|example') {
    $newVal = $defaults[$k]
    $envMap[$k] = $newVal
    $replaced = $false
    for ($i = 0; $i -lt $envLines.Count; $i++) {
      if ($envLines[$i] -match "^\s*$k=") { $envLines[$i] = "$k=`"$newVal`""; $replaced = $true; break }
    }
    if (-not $replaced) { $envLines.Add("$k=`"$newVal`"") }
    $updatedEnv = $true
  }
}
if ($updatedEnv) { Set-Content -Path $envFile -Value $envLines -Encoding UTF8 }

$apiEnvPath = Join-Path $Root "apps\api\.env"
Copy-Item $envFile $apiEnvPath -Force
$dbEnvPath = Join-Path $Root "packages\database\.env"
"DATABASE_URL=`"$($envMap['DATABASE_URL'])`"" | Out-File -Encoding UTF8 $dbEnvPath

foreach ($k in $envMap.Keys) {
  [Environment]::SetEnvironmentVariable($k, $envMap[$k], 'Process')
}
[Environment]::SetEnvironmentVariable('NODE_ENV', 'production', 'Process')

# 3. Ensure PostgreSQL is running & target DB exists
Write-Host "[1/5] Checking PostgreSQL database..." -ForegroundColor Yellow
$dbUser = "postgres"
$dbPass = ""
$dbHost = "127.0.0.1"
$dbPort = 5432
$dbName = "ivy_capital"
if ($envMap['DATABASE_URL'] -match '^postgresql://([^:@]+)(?::([^@]*))?@([^:/]+):(\d+)/([^?]+)') {
  $dbUser = [Uri]::UnescapeDataString($matches[1])
  if ($matches[2]) { $dbPass = [Uri]::UnescapeDataString($matches[2]) }
  $dbHost = $matches[3]
  $dbPort = [int]$matches[4]
  $dbName = $matches[5]
}
if ($dbPass) { [Environment]::SetEnvironmentVariable('PGPASSWORD', $dbPass, 'Process') }

$pgListening = Get-NetTCPConnection -LocalPort $dbPort -State Listen -ErrorAction SilentlyContinue
if (-not $pgListening) {
  $svc = Get-Service -Name "*postgres*" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($svc) {
    if ($svc.Status -ne 'Running') { Start-Service $svc.Name }
  } elseif (Test-Path (Join-Path $PgBin "pg_ctl.exe")) {
    $pgCtl = Join-Path $PgBin "pg_ctl.exe"
    if (-not (Test-Path (Join-Path $PgData "PG_VERSION"))) {
      & (Join-Path $PgBin "initdb.exe") -D $PgData -U postgres -A trust -E UTF8 --locale=C | Out-Null
    }
    $pidFile = Join-Path $PgData "postmaster.pid"
    if (Test-Path $pidFile) {
      $oldPid = (Get-Content $pidFile -First 1 -ErrorAction SilentlyContinue)
      if ($oldPid -match '^\d+$' -and -not (Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue)) {
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
      }
    }
    Start-Process -FilePath $pgCtl -ArgumentList @("-D", $PgData, "-l", (Join-Path $LogDir "pg.log"), "-o", "`"-p $dbPort`"", "start") -WindowStyle Hidden
  } else {
    throw "PostgreSQL is not running on ${dbHost}:${dbPort}."
  }
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    if (Get-NetTCPConnection -LocalPort $dbPort -State Listen -ErrorAction SilentlyContinue) { break }
  }
}

$psqlExe = (Get-Command psql -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue)
if (-not $psqlExe) {
  $psqlExe = Get-ChildItem "C:\Program Files\PostgreSQL" -Filter "psql.exe" -Recurse -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $psqlExe -and (Test-Path (Join-Path $PgBin "psql.exe"))) {
  $psqlExe = Join-Path $PgBin "psql.exe"
}
if ($psqlExe -and (Test-Path $psqlExe)) {
  $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $dbExists = & $psqlExe -h $dbHost -p $dbPort -U $dbUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$dbName'" 2>$null
  if ($dbExists -ne '1') {
    & $psqlExe -h $dbHost -p $dbPort -U $dbUser -d postgres -c "CREATE DATABASE $dbName;" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { Write-Host "  Created database $dbName." -ForegroundColor Green }
  }
  $ErrorActionPreference = $prevEap
}
Write-Host "  PostgreSQL is ready on ${dbHost}:${dbPort} ($dbName)." -ForegroundColor Green

# 4. Install dependencies (only if node_modules missing or lockfile changed)
Write-Host "`n[2/5] Installing workspace dependencies..." -ForegroundColor Yellow
& $pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) {
  & $pnpm install
  if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }
}

# 5. Build shared packages, generate Prisma client, migrate & seed
Write-Host "`n[3/5] Generating Prisma client, running migrations & seeding..." -ForegroundColor Yellow
& $pnpm --filter @ivy/contracts build
& $pnpm --filter @ivy/permissions build
& $pnpm --filter @ivy/utilities build
& $pnpm --filter @ivy/validation build
& $pnpm db:generate
if ($LASTEXITCODE -ne 0) { throw "prisma generate failed" }
& $pnpm db:migrate:deploy
if ($LASTEXITCODE -ne 0) { throw "prisma migrate deploy failed" }
& $pnpm --filter @ivy/database build
if ($LASTEXITCODE -ne 0) { throw "@ivy/database build failed" }
& $pnpm db:seed
if ($LASTEXITCODE -ne 0) { throw "db:seed failed" }

# 6. Production Build (API, Worker, Web)
if (-not $SkipBuild) {
  Write-Host "`n[4/5] Building API, Worker, and Web applications..." -ForegroundColor Yellow
  & $pnpm --filter @ivy/api build
  if ($LASTEXITCODE -ne 0) { throw "API build failed" }
  & $pnpm --filter @ivy/worker build
  if ($LASTEXITCODE -ne 0) { throw "Worker build failed" }
  & $pnpm --filter @ivy/web build
  if ($LASTEXITCODE -ne 0) { throw "Web build failed" }
} else {
  Write-Host "`n[4/5] Skipping build (-SkipBuild)." -ForegroundColor DarkGray
}

# 7. Restart API, Worker, and Web cleanly
Write-Host "`n[5/5] Starting Ivy Capital IBOS services..." -ForegroundColor Yellow
Stop-AppServices
Start-Sleep -Seconds 1

Start-Process -FilePath "node" -ArgumentList "apps/api/dist/main.js" -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $LogDir "api.out.log") `
  -RedirectStandardError (Join-Path $LogDir "api.err.log") -WindowStyle Hidden

Start-Process -FilePath "node" -ArgumentList "apps/worker/dist/index.js" -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $LogDir "worker.out.log") `
  -RedirectStandardError (Join-Path $LogDir "worker.err.log") -WindowStyle Hidden

Start-Process -FilePath $pnpm -ArgumentList "start:web" -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $LogDir "web.out.log") `
  -RedirectStandardError (Join-Path $LogDir "web.err.log") -WindowStyle Hidden

# Wait for API & Web readiness
$apiReady = $false
$webReady = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  if (-not $apiReady) {
    try {
      $r = Invoke-WebRequest -Uri "http://127.0.0.1:4000/api/v1/health" -UseBasicParsing -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $apiReady = $true }
    } catch {}
  }
  if (-not $webReady) {
    try {
      $w = Invoke-WebRequest -Uri "http://127.0.0.1:3000/login" -UseBasicParsing -TimeoutSec 2
      if ($w.StatusCode -eq 200) { $webReady = $true }
    } catch {}
  }
  if ($apiReady -and $webReady) { break }
}

if (-not $apiReady) { throw "API failed to respond on :4000. Check $LogDir\api.err.log" }
if (-not $webReady) { throw "Web failed to respond on :3000. Check $LogDir\web.err.log" }

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host "  Ivy Capital IBOS is RUNNING!" -ForegroundColor Green
Write-Host "  Website : http://localhost:3000" -ForegroundColor White
Write-Host "  API     : http://localhost:4000/api/v1 (Docs: /api/docs)" -ForegroundColor White
Write-Host "  Logs    : $LogDir" -ForegroundColor DarkGray
Write-Host "  Stop    : powershell -ExecutionPolicy Bypass -File .\setup-and-run.ps1 -Stop" -ForegroundColor DarkGray
Write-Host "============================================================`n" -ForegroundColor Green

if (-not $NoBrowser) {
  Start-Process "http://localhost:3000"
}
