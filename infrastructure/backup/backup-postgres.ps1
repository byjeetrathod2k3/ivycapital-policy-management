param(
  [string]$PgBin = "C:\Users\DELL\tools\pg16\pgsql\bin",
  [string]$DbHost = "localhost",
  [int]$DbPort = 5432,
  [string]$DbUser = "postgres",
  [string]$DbName = "ivy_capital",
  [string]$BackupDir = ".\backups",
  [int]$RetentionDays = 30
)

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpFile = Join-Path $BackupDir "$DbName-$timestamp.dump"

Write-Host "Creating PostgreSQL custom-format backup: $dumpFile"
& "$PgBin\pg_dump.exe" -h $DbHost -p $DbPort -U $DbUser -F c -Z 9 -f $dumpFile $DbName
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

$hash = (Get-FileHash -Path $dumpFile -Algorithm SHA256).Hash
Set-Content -Path "$dumpFile.sha256" -Value "$hash  $(Split-Path $dumpFile -Leaf)"
Write-Host "Backup complete. SHA-256: $hash"

# Prune old backups
Get-ChildItem -Path $BackupDir -Filter "*.dump*" |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$RetentionDays) } |
  Remove-Item -Force
