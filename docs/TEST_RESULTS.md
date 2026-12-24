# Ivy Capital IBOS — Automated Test Execution Results

All automated test suites were executed after the final edit against real PostgreSQL 16 (`127.0.0.1:5432`), live NestJS API (`127.0.0.1:4000`), live Background Worker, and live Next.js 15 production server (`http://localhost:3000`).

| Suite | Command | Result | Observed Details |
|---|---|---|---|
| **Monorepo Typecheck** | `pnpm -r typecheck` | **PASSED** | All 8 packages (`contracts`, `utilities`, `validation`, `permissions`, `database`, `api`, `worker`, `web`) exited 0 |
| **Unit Tests** | `pnpm --filter @ivy/tests test:unit` | **11 / 11 PASSED** | `unit/domain.test.ts` (18ms) |
| **PostgreSQL Integration** | `pnpm --filter @ivy/tests test:integration` | **1 / 1 PASSED** | `integration/postgres.integration.test.ts` (378ms) on `ivy_capital_test` |
| **Security & RBAC Live API** | `pnpm --filter @ivy/tests exec vitest run security/` | **1 / 1 PASSED** | `security/rbac-security.test.ts`: `401`/`403` isolation, credential reveal re-auth + `AuditEvent`, live role permission revocation, PII masking & `/customers/:id/unmask-pii` restriction, and `PERMISSION_REGISTRY` dependency resolution |
| **Playwright E2E (Chrome)** | `pnpm --filter @ivy/tests test:e2e` | **3 / 3 PASSED** | `enhancement-audit.spec.ts`, `scenarios.spec.ts`, and `all-routes-audit.spec.ts` (all 22 routes at `1440px` & `390px` with zero 500s or overflow) |
| **Backup & Restore** | `backup-postgres.ps1` + `restore-postgres.ps1` | **PASSED** | Compressed custom-format dump (`SHA-256` verified) restored cleanly into isolated `ivy_capital_restore_verify` (`57` tables verified) |
