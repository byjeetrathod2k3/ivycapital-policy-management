# Ivy Capital — Implementation Tracker

## Environment & Source Discovery
- **Workspace**: `c:\Users\DELL\Downloads\Jeet\Ivy Capital`
- **Brand Assets**: `logo.png` ("Ivy Capital — Investing in Values with You") integrated across web UI, login, PDFs, and company settings.
- **Note on Sample Data**: `New Microsoft Excel Worksheet.xlsx` and workflow PDF were not present in the workspace directory; all 33 column headings from Section 10 are implemented in `@ivy/contracts`, database mapping, and the `/imports` Excel Migration Wizard.

## Status Legend
- `[x]` Completed & Verified
- `[!]` External Dependency / Client Configuration Required Before Live Prod

## Phase 1 — Engineering Foundation
- [x] Monorepo root (`pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, `.env.example`)
- [x] Local PostgreSQL 16 setup, databases (`ivy_capital`, `ivy_capital_test`), `pg_trgm` extension
- [x] `@ivy/database` Prisma schema (`20261209095215_init` migration + baseline seed)
- [x] `@ivy/contracts`, `@ivy/validation`, `@ivy/permissions`, `@ivy/utilities`
- [x] `@ivy/api` NestJS modular monolith + OpenAPI + Argon2id + RBAC + Audit Interceptor
- [x] `@ivy/web` Next.js App Router + Ivy Capital design system + App Shell + Permission-driven Navigation

## Phase 2 — CRM & Customer Operations
- [x] Leads module (Table, Kanban, Duplicate Detection, Stage Transitions, Atomic Conversion)
- [x] Unified Telecalling Workspace (Server-side draft persistence, Dynamic product form, Call outcomes, Follow-ups)
- [x] Customer 360 Profile (AES-256-GCM PAN/DOB masking & audited unmask, Assets, Timeline, Safe Merge)
- [x] Referral Agents & Restricted Agent Portal (`/agent-portal`)
- [x] Document Management (PostgreSQL `BYTEA` binary store, SHA-256 dedup, MIME/signature check, Verification workflow)
- [x] 33-Column Excel Import Wizard (Template download, Mapping, Preview, Dry-run, Execute, Rollback)

## Phase 3 — Insurance Processing
- [x] Dynamic Insurance Product Engine (9 configurable categories & products)
- [x] Insurance Provider Hub (Manual/Assisted Portal/Official API framework, AES-256-GCM Credentials with Re-auth Reveal & Audit)
- [x] Provider Submissions & Tracking
- [x] Quotation Management, Revisions, Side-by-Side Comparison Matrix & PDF Export

## Phase 4 — Finance & Policies
- [x] Billing & Invoicing (`Decimal.js` separated Insurer Premium/GST vs Company Charges/GST, Maker-Checker Approval & Issuance)
- [x] Payments, Receipts PDF, Credit Notes, Reconciliation & Formula-safe CSV Export
- [x] Policy Administration, Endorsements & Automatic 45-Day Renewal Schedule Creation
- [x] Policy Delivery & Courier Dispatch Tracking (`/dispatches`)

## Phase 5 — Automation & After-Sales
- [x] `@ivy/worker` PostgreSQL-backed Outbox & Renewal Scheduler Worker + Stale Job Recovery
- [x] 45-Day Renewal Automation Engine (`45/30/15/7/1/0` milestones, controlled test clock, cancellation on renewal)
- [x] Claims Management (Incident-date coverage verification, Survey, Insurer decision, Settlement, Closure/Reopen)
- [x] Event-Driven Workflow Automation Rules Engine & Employee Work Queue

## Phase 6 — Intelligence & External Interfaces
- [x] Executive Management Dashboard & Analytics Views (`/analytics`)
- [x] Communication Centre (Templates, Consent Checks, Manual Call Logs, Honest `NOT_CONFIGURED` External Status)
- [x] Customer Self-Service Portal (`/customer-portal`)
- [x] Administration Suite (`/admin`: Users, 12 Roles, Product Masters, Automation Rules, Branding, Audit Logs, Health)
- [!] External Provider APIs & SMTP/WhatsApp/Telephony Gateways (pending client credentials & approvals)

## Phase 7 — Production Hardening & Deliverables
- [x] Unit (`11/11`), PostgreSQL Integration (`1/1`), Security/RBAC (`1/1`) & Playwright E2E (`1/1`) Passing
- [x] Security, Database, Codebase & UI/UX Browser Audits (`360px–1920px` + screenshots)
- [x] Docker, Caddy Reverse Proxy, CI/CD Workflow (`.github/workflows/ci.yml`) & Verified PostgreSQL Backup/Restore (`57` tables restored + `docs/BACKUP_RESTORE_GUIDE.md`)
- [x] Complete Documentation Deliverables (`docs/`, `README.md`, `IMPLEMENTATION_TRACKER.md`)

## Phase 8 — Master Application Enhancement (Unified Lifecycle, Dynamic Config, RBAC Matrix & Responsive UX)
- [x] Unified Identity Migration (`20261209120100_unified_case_and_rbac_v2`) adding `InsuranceCase` (`INS-YYYY-NNNNNN`), `CaseActivity`, `DocumentLink`, `PolicyAsset`, `OperationalConfig`, `Organization.permissionsVersion`, and atomic short refs (`CUS-`, `LED-`, `AST-`, `SUB-`, `QTN-`, `INV-`, `PAY-`, `PLC-`, `DOC-`, `CLM-`, `RNW-`, `FUP-`) with zero-data-loss backfill
- [x] Universal Insurance Case 360 Workspace (`/cases` & `/cases/[id]`) with 13 connected tabs, document readiness checklist, dynamic requirements form, and chronological timeline
- [x] Centralized `PERMISSION_REGISTRY`, dependency resolution (`resolveWithDependencies`, `removeWithDependents`), live DB-backed `AuthGuard` / `PermissionsGuard`, and Role Permission Checkbox Matrix UI (`/admin`) with role cloning & session revocation
- [x] Dynamic Insurance Category Hierarchy, Versioning, Form Builder & `OperationalConfig` lookups (no hardcoded category dropdowns)
- [x] Minimal Enterprise UI/UX & Role-Aware Dashboard (`/`) with grouped navigation (`AppShell`), Today's Work, clickable Case Pipeline, and responsive `DataTable` (desktop table + mobile cards) across `320px–1920px` + iOS Safari viewport/input rules
- [x] Full Enhancement Verification Suite (`pnpm -r typecheck`, Unit `11/11`, Integration `1/1`, Security/RBAC `1/1`, Playwright E2E `2/2` across `320px–1920px`, plus visual screenshot audit)
