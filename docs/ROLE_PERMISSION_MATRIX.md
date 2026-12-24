# Ivy Capital IBOS — Role & Permission Matrix

## Centralized Permission Registry & Live Enforcement
- **Single Source of Truth:** `@ivy/permissions` (`packages/permissions/src/index.ts`) defines `PERMISSION_REGISTRY` (covering module, action, description, `dependsOn`, and `isProtected` flags) shared across frontend, backend, and database seed/sync.
- **Dependency & Escalation Helpers:** `resolveWithDependencies` automatically includes prerequisite permissions (e.g., `update` requires `view`), while `removeWithDependents` clears dependent permissions when a prerequisite is deselected.
- **Live PostgreSQL Authorization (`apps/api/src/common/auth.guards.ts`):** `AuthGuard` and `PermissionsGuard` validate active `UserSession`, `User.isActive`, and live `RolePermission` records from PostgreSQL on every request (and sync `Organization.permissionsVersion`), so revoking or modifying permissions takes effect immediately with `403 Forbidden` even for active sessions.
- **Record Access Scopes:** `OWN`, `ASSIGNED`, `TEAM`, `BRANCH`, `ORG`, and `PLATFORM`.
- **Role Permission Checkbox Matrix UI (`/admin`):** Supports per-module indeterminate select-all, global select/clear, permission search, automatic dependency resolution, protected permission locks, role cloning, unsaved-change detection, effective user permissions viewer, and transactional persistence (`POST /admin/roles`, `PATCH /admin/roles/:id`).

12 system roles are enforced at the NestJS backend via `PermissionsGuard` (`apps/api/src/common/auth.guards.ts`) and seeded in PostgreSQL (`Role`, `Permission`, `RolePermission`):

| Role Code | Primary Responsibility | Sensitive Access Highlights |
|---|---|---|
| `SUPER_ADMIN` | Platform administration | Full operational + user/role/settings/health/audit access |
| `COMPANY_OWNER` | Business oversight | Full operational + financial approvals + credential reveal + analytics |
| `BRANCH_MANAGER` | Branch operations | Leads, customers, PII unmask, finance approvals, claims, renewals, audit |
| `SALES_MANAGER` | Lead & sales supervision | Lead assignment, telecalling, quotations, policies, analytics |
| `TELECALLER` | Assigned customers & enquiries | Telecalling desk, drafts, lead updates, document uploads |
| `INSURANCE_EXECUTIVE` | Provider submissions & quotations | Submissions, quotation comparison, document verification, policies, dispatch |
| `ACCOUNTS_EXECUTIVE` | Billing & payments | Draft/issue invoices, record payments, commissions, formula-safe CSV export |
| `CLAIMS_EXECUTIVE` | Claims processing | Register claims, incident-date coverage check, insurer status & settlement |
| `RENEWAL_EXECUTIVE` | Policy renewals | 45-day renewal cases, milestone execution, renewal quotations |
| `REFERRAL_AGENT` | Authorized partner portal | Restricted `/agent-portal` (own referrals only; zero PAN, credentials, or internal pricing) |
| `CUSTOMER` | Customer self-service portal | Restricted `/customer-portal` (own policies, claims, invoices) |
| `AUDITOR` | Read-only compliance audit | Read-only operational views + `admin:audit_read` + `admin:health` |
