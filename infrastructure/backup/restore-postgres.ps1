param(
  [Parameter(Mandatory=$true)]
  [string]$DumpFile,
  [string]$PgBin = "C:\Users\DELL\tools\pg16\pgsql\bin",
  [string]$DbHost = "localhost",
  [int]$DbPort = 5432,
  [string]$DbUser = "postgres",
  [string]$TargetDb = "ivy_capital_restore_verify"
)

if (!(Test-Path $DumpFile)) {
  throw "Dump file not found: $DumpFile"
}

if (Test-Path "$DumpFile.sha256") {
  $expected = (Get-Content "$DumpFile.sha256").Split(" ")[0].Trim()
  $actual = (Get-FileHash -Path $DumpFile -Algorithm SHA256).Hash
  if ($expected -ne $actual) {
    throw "Backup checksum mismatch! Expected $expected, got $actual"
  }
  Write-Host "SHA-256 checksum verified."
}

Write-Host "Recreating isolated verification database: $TargetDb"
& "$PgBin\psql.exe" -h $DbHost -p $DbPort -U $DbUser -d postgres -c "DROP DATABASE IF EXISTS $TargetDb;"
& "$PgBin\psql.exe" -h $DbHost -p $DbPort -U $DbUser -d postgres -c "CREATE DATABASE $TargetDb;"

Write-Host "Restoring $DumpFile into $TargetDb..."
& "$PgBin\pg_restore.exe" -h $DbHost -p $DbPort -U $DbUser -d $TargetDb --no-owner --no-privileges $DumpFile
if ($LASTEXITCODE -ne 0) {
  throw "pg_restore exited with code $LASTEXITCODE"
}

Write-Host "Verifying restored table count..."
& "$PgBin\psql.exe" -h $DbHost -p $DbPort -U $DbUser -d $TargetDb -c "SELECT count(*) AS restored_tables FROM information_schema.tables WHERE table_schema = 'public';"
