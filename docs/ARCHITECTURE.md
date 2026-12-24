# Ivy Capital IBOS — System Architecture

## 1. Architectural Style
- **Modular Monolith** inside a `pnpm` monorepo (`apps/web`, `apps/api`, `apps/worker`, plus shared `packages/*`).
- **Single Persistent Source of Truth:** PostgreSQL 16 exclusively. No Redis, MongoDB, Elasticsearch, SQLite, or local file-system business storage.
- **Document Binary Storage:** Stored in PostgreSQL `DocumentBinary` (`BYTEA`) isolated from operational `Document` metadata queries.

## 2. Logical Topology

```text
+-------------------------------------------------------------------+
|  Browser (Next.js 15 App Router + React 19 + Tailwind + TanStack) |
+---------------------------------+---------------------------------+
                                  | Same-origin /api/v1 proxy + HTTP-only cookies
+---------------------------------v---------------------------------+
|  NestJS 11 API (apps/api)                                         |
|  - Helmet, CORS, Throttler, Correlation ID, Swagger (/api/docs)   |
|  - AuthGuard + PermissionsGuard (12-role backend RBAC)            |
|  - Domain Modules: Leads, Telecalling, Customers, Agents, Docs,   |
|    Providers, Quotations, Finance, Policies, Renewals, Claims,    |
|    Imports, Communications, Dashboard/Analytics, Admin            |
+----------------+--------------------------------+-----------------+
                 | Prisma ORM                     | Transactional Outbox
                 v                                v
+-------------------------------------------------------------------+
|  PostgreSQL 16 (Normalized Tables + NUMERIC(14,2) + BYTEA + FTS)  |
+---------------------------------^---------------------------------+
                                  | Atomic Poll / Conditional Claim
+---------------------------------+---------------------------------+
|  Background Worker (apps/worker)                                  |
|  - OutboxEvent Automation Rules Processor (idempotent)            |
|  - 45-Day Renewal Milestone Scheduler (D-45/30/15/7/1/0)          |
|  - Stale ScheduledJob Recovery on Restart                         |
+-------------------------------------------------------------------+
```

## 3. Security Architecture
- **Authentication:** Argon2id password hashing, rotating refresh tokens hashed (SHA-256) in `UserSession`, HTTP-only `ivy_access` and `ivy_refresh` cookies, account lockout after 5 failed attempts.
- **Field & Credential Encryption:** AES-256-GCM via `EncryptionService` with versioned master keys (`ENCRYPTION_MASTER_KEY_V1`) outside the database. Customer PAN and DOB are masked by default; unmasking and provider credential reveals require dedicated permissions, password re-authentication (for credentials), and append-only `AuditEvent` logging.
- **Exact Monetary Arithmetic:** `Decimal.js` in `@ivy/utilities` paired with PostgreSQL `NUMERIC(14,2)`.
