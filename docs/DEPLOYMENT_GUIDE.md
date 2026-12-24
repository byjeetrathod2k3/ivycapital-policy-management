# Ivy Capital IBOS — Deployment & Backup/Restore Guide

## 1. Docker Compose Production Deployment
1. Configure `.env` from `.env.example` with unique 64-character hex secrets for `SESSION_SECRET`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `ENCRYPTION_MASTER_KEY_V1`.
2. Set `APP_DOMAIN` for Caddy automatic TLS and `CORS_ORIGINS` to your HTTPS origin.
3. Start services:
   ```bash
   docker compose up -d --build
   ```
4. Apply Prisma migrations & initial bootstrap seed:
   ```bash
   docker compose exec api pnpm --filter @ivy/database prisma:migrate:deploy
   docker compose exec api pnpm --filter @ivy/database seed
   ```

## 2. Backup & Restore (PostgreSQL + BYTEA Documents)
- **Backup:** Run `infrastructure/backup/backup-postgres.ps1` (creates compressed custom-format `.dump` + `.sha256` checksum and prunes backups older than retention window).
- **Restore Verification:** Run `infrastructure/backup/restore-postgres.ps1 -DumpFile <path>` to restore into an isolated verification database (`ivy_capital_restore_verify`) and verify table counts.
- **Recommended RPO/RTO:** RPO ≤ 15 minutes with WAL archiving / PITR enabled in production; RTO ≤ 30 minutes.
