# Ivy Capital IBOS — Production Readiness & Outstanding Dependencies Register

## Implemented & Verified Core Capabilities
- Full `pnpm` monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/database`, `packages/contracts`, `packages/utilities`, `packages/validation`, `packages/permissions`, `tests`).
- Single PostgreSQL 16 source of truth with Prisma migrations, 57 tables, transactional numbering, `NUMERIC(14,2)` monetary columns, and `BYTEA` document storage.
- All 27 Next.js routes compiled cleanly and verified via Playwright E2E, Vitest unit/integration/security tests, and PostgreSQL backup/restore verification.

## External Dependencies & Pre-Production Gates (Honest Status)
1. **Original Sample Workbook (`New Microsoft Excel Worksheet.xlsx`) & Workflow PDF:** Not present in the project directory (`c:\Users\DELL\Downloads\Jeet\Ivy Capital`); all 33 column headings from Specification Section 10 are mapped and verifiable via downloadable `.xlsx` template in `/imports`.
2. **Insurer Official APIs (Mode A):** Providers default to `MANUAL` / `ASSISTED_PORTAL` mode; live insurer API integrations require official insurer API documentation, partner onboarding, and production credentials.
3. **External Communication Gateways (SMTP / WhatsApp Business / SMS / Telephony):** Intentionally unconfigured (`NOT_CONFIGURED`) until client supplies production API keys; manual logging and consent checks work end-to-end without fabricating deliveries.
4. **Regulatory & Legal Sign-off:** India DPDP Act retention policies, IRDAI intermediary compliance, and GST invoice composition rules require client business/legal confirmation before go-live.
5. **Production Infrastructure:** Deploy using `docker-compose.yml` + `Caddyfile` HTTPS with non-trust PostgreSQL `scram-sha-256` authentication, dedicated least-privilege `ivy_app` database role, and MFA enrollment enabled for privileged roles.
