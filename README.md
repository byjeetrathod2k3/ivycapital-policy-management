# Ivy Capital — Insurance Business Operating System (IBOS)

**Application & Company Name:** Ivy Capital  
**Tagline:** *Investing in Values with You*  
**Core Engine:** Insure360 Modular Monolith (Next.js + NestJS + PostgreSQL + Background Worker)

## Overview

Ivy Capital IBOS is a production-grade, PostgreSQL-backed Insurance Business Operating System built to replace Excel spreadsheets and manual phone tracking with connected digital workflows across:

- **CRM & Telecalling:** Leads (Table + Kanban), Unified Telecalling Desk with server-persisted drafts, Follow-ups, Customer 360° profiles, Referral Agents & Restricted Agent Portal.
- **Insurance Operations:** Dynamic multi-line product engine (Car, Two-Wheeler, Commercial Vehicle, Property, Fire, Health, Travel, Marine, Business), Insurance Provider Hub (Official API / Assisted Portal / Manual modes + AES-256-GCM encrypted credentials with password re-authentication), Provider Submissions, Side-by-side Quotation Comparison + PDF export, Policy Administration, Endorsements, and Courier Dispatch tracking.
- **After-Sales & Automation:** Durable PostgreSQL 45-Day Renewal Automation Engine (`45/30/15/7/1/0` milestones), Claims Management with incident-date coverage verification, Event-driven Transactional Outbox Automation Rules, and Employee Work Queue.
- **Finance:** Exact `Decimal.js` separated accounting (Insurer Net Premium + GST vs. Ivy Capital Proposal, Documentation & Risk Assessment Charges + Service GST), Maker-Checker Invoice Approval & Issuance, Branded PDF Invoices & Payment Receipts, Partial Payments, Credit Notes, Reconciliation, and Formula-Safe CSV exports.
- **Migration & Administration:** 33-Column Excel Migration Wizard (template download, validation, duplicate detection, dry-run, execute, rollback), Document Binary Storage in PostgreSQL `BYTEA` (SHA-256 deduplication, magic-byte MIME validation, authorized downloads), 12-Role Granular RBAC, Company Branding settings, and Immutable Audit Logs.

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and populate strong random hex secrets (`SESSION_SECRET`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_MASTER_KEY_V1`).
2. Install workspace dependencies:
   ```powershell
   pnpm install
   ```
3. Generate Prisma Client, deploy migrations, and seed baseline roles, categories, providers, templates, and bootstrap administrator:
   ```powershell
   pnpm db:generate
   pnpm db:migrate:deploy
   pnpm db:seed
   ```
4. Start Backend API (`:4000`), Background Worker, and Frontend (`:3000`):
   ```powershell
   pnpm dev:api
   pnpm dev:worker
   pnpm dev:web
   ```
5. Open `http://localhost:3000` (API Swagger docs at `http://localhost:4000/api/docs`).

## Documentation Index

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Database Schema & ERD](docs/DATABASE_SCHEMA.md)
- [Business Workflows](docs/BUSINESS_WORKFLOWS.md)
- [33-Column Excel Field Mapping](docs/EXCEL_FIELD_MAPPING.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Role & Permission Matrix](docs/ROLE_PERMISSION_MATRIX.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
- [Backup & Restore Guide](docs/BACKUP_RESTORE_GUIDE.md)
- [Implementation Tracker](IMPLEMENTATION_TRACKER.md)
