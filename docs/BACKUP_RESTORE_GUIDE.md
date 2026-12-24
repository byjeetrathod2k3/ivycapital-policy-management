# Ivy Capital IBOS — PostgreSQL Backup & Disaster Recovery Guide

Because **PostgreSQL** is the single persistent source of truth for all business records, financial ledgers, audit logs, job queues, and `BYTEA` document binaries, backup and restore verification is mission-critical.

## 1. Recovery Objectives (Recommended Targets)
- **RPO (Recovery Point Objective):**
  - Daily automated full dumps: up to 24 hours.
  - With PostgreSQL WAL archiving + Point-in-Time Recovery (PITR) enabled in production: ≤ 5 minutes.
- **RTO (Recovery Time Objective):** ≤ 30 minutes for isolated restore + application cutover.

## 2. Automated Backup Procedure
Use [backup-postgres.ps1](file:///c:/Users/DELL/Downloads/Jeet/Ivy%20Capital/infrastructure/backup/backup-postgres.ps1):

```powershell
.\infrastructure\backup\backup-postgres.ps1 `
  -DbHost localhost `
  -DbPort 5432 `
  -DbUser postgres `
  -DbName ivy_capital `
  -BackupDir .\backups `
  -RetentionDays 30
```

What it performs:
1. Executes `pg_dump.exe -F c -Z 9` (compressed custom-format archive) into `.\backups\ivy_capital-YYYYMMDD-HHmmss.dump`.
2. Computes and writes a `.sha256` checksum sidecar file (`<dump>.sha256`).
3. Prunes backup artifacts older than `RetentionDays` (default 30 days).

## 3. Verification & Isolated Restore Procedure
A backup is **not** considered verified until it has been restored into an isolated database and inspected.

Use [restore-postgres.ps1](file:///c:/Users/DELL/Downloads/Jeet/Ivy%20Capital/infrastructure/backup/restore-postgres.ps1):

```powershell
.\infrastructure\backup\restore-postgres.ps1 `
  -DumpFile .\backups\ivy_capital-20261209-172912.dump `
  -TargetDb ivy_capital_restore_verify
```

What it performs:
1. Verifies the `.sha256` checksum against the dump file before touching any database.
2. Drops and recreates the isolated target database (`ivy_capital_restore_verify`).
3. Restores schema, data, indexes, and `BYTEA` document binaries using `pg_restore --no-owner --no-privileges`.
4. Queries `information_schema.tables` to confirm all 57 public tables are present.

## 4. Production Hardening Recommendations
- **Off-site Encrypted Storage:** Encrypt `.dump` files at rest (e.g., age/GPG or KMS-managed cloud bucket encryption) before syncing off-host. Never store `ENCRYPTION_MASTER_KEY_V1` inside the database backup itself.
- **WAL Archiving / PITR:** Configure `archive_mode = on`, `wal_level = replica`, and `archive_command` in `postgresql.conf` for continuous point-in-time recovery.
- **Least-Privilege Access:** Restrict backup directory permissions to the database administrator and backup service account only.
- **Failure Alerting:** Schedule `backup-postgres.ps1` via Windows Task Scheduler or cron and alert operations immediately on non-zero exit codes.
