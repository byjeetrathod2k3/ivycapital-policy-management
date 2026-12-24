# Ivy Capital IBOS — Security Audit Report

## Controls Implemented & Verified

| Control Area | Implementation | Verification Status |
|---|---|---|
| **Password Hashing** | Argon2id (`argon2` v0.43.1) for all user credentials | Verified in seed & live login |
| **Account Lockout & Rate Limiting** | 5 failed attempts -> 15-minute `lockedUntil` lockout + `@nestjs/throttler` (180 req/min) | Implemented in `AuthService` & `AppModule` |
| **Session Management** | HTTP-only `ivy_access` JWT + SHA-256 hashed rotating `ivy_refresh` in PostgreSQL `UserSession` | Verified in `rbac-security.test.ts` |
| **Backend RBAC Enforcement** | Global `AuthGuard` + `PermissionsGuard` across 12 roles | Verified: `TELECALLER` & `REFERRAL_AGENT` receive `403 Forbidden` on admin/finance/PII/provider routes |
| **Field & Credential Encryption** | AES-256-GCM (`ENCRYPTION_MASTER_KEY_V1`, key-versioned) for Customer PAN, DOB, and Provider Credentials | Verified in `domain.test.ts` & `rbac-security.test.ts` |
| **Re-authentication & Audit Trail** | `POST /providers/credentials/:credId/reveal` requires `providers:credentials_reveal` + password re-auth + creates `AuditEvent` | Verified (`401` on wrong password, `201` + `AuditEvent` on valid password) |
| **Audit Redaction Fix** | `AuditService.redactObject()` redacts sensitive keys and cleanly serializes Prisma `Decimal`/`Date` objects | Fixed & verified after runtime E2E audit |
| **File Upload Security** | 15 MB limit, MIME allowlist, magic-byte header verification, SHA-256 hashing, non-public authorized download | Implemented in `DocumentsModule` |
| **Formula Injection Protection** | `sanitizeSpreadsheetCell` prefixes `=`, `+`, `-`, `@`, `\t`, `\r` in CSV/Excel exports | Verified in `domain.test.ts` |

## Findings & Pre-Production Notes
- **Finding (Medium) — MFA TOTP Enforcement for Privileged Roles:** `mfaEnabled` and `mfaSecretEncrypted` columns exist in PostgreSQL `User`, while full TOTP QR enrollment/verification flow should be enabled prior to exposing admin accounts on public internet.
- **Finding (Medium) — Local Dev PostgreSQL Trust Auth:** Local PostgreSQL 16 test instance uses localhost trust auth (`127.0.0.1`); production `docker-compose.yml` and `.env.example` enforce dedicated `scram-sha-256` passwords and least-privilege roles.
- **Regulatory Note:** Before live production launch in India, verify DPDP Act consent retention, GST invoice composition, and IRDAI intermediary record-keeping rules with qualified compliance counsel.
