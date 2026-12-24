# Ivy Capital IBOS — Database Schema & Entity-Relationship Diagram

## Entity-Relationship Overview

```mermaid
erDiagram
  Organization ||--o{ Branch : has
  Organization ||--o{ User : employs
  Organization ||--o{ Customer : owns
  Organization ||--o{ Lead : tracks
  Organization ||--o{ InsuranceCase : manages
  Organization ||--o{ InsuranceProvider : integrates
  Organization ||--o{ Policy : administers
  Organization ||--o{ Invoice : bills
  Organization ||--o{ Document : stores
  Organization ||--o{ OperationalConfig : configures
  Organization ||--o{ AuditEvent : audits

  User ||--o{ UserRole : assigned
  Role ||--o{ UserRole : grants
  Role ||--o{ RolePermission : includes
  Permission ||--o{ RolePermission : defines

  ReferralAgent ||--o{ Lead : refers
  ReferralAgent ||--o{ Customer : introduces
  ReferralAgent ||--o{ InsuranceCase : refers
  Customer ||--o{ CustomerContact : has
  Customer ||--o{ CustomerAddress : has
  Customer ||--o{ InsuredAsset : owns
  Customer ||--o{ InsuranceCase : opens
  Customer ||--o{ InsuranceRequest : requests
  InsuranceCategory ||--o{ InsuranceCase : classifies
  InsuranceCategory ||--o{ InsuranceCategory : parent_of
  InsuranceCategory ||--o{ InsuranceRequest : classifies

  InsuranceCase ||--o{ Lead : originates_from
  InsuranceCase ||--o{ CaseActivity : records
  InsuranceCase ||--o{ FollowUp : schedules
  InsuranceCase ||--o{ CallLog : logs
  InsuranceCase ||--o{ InsuranceRequest : links
  InsuranceCase ||--o{ ProviderSubmission : submits
  InsuranceCase ||--o{ Quotation : collects
  InsuranceCase ||--o{ Policy : issues
  InsuranceCase ||--o{ Invoice : bills
  InsuranceCase ||--o{ Claim : links
  InsuranceCase ||--o{ RenewalCase : renews

  InsuranceRequest ||--o{ ProviderSubmission : submits
  InsuranceRequest ||--o{ Quotation : receives
  InsuranceProvider ||--o{ ProviderCredential : secures
  InsuranceProvider ||--o{ Quotation : quotes

  Quotation ||--o{ Policy : converts_to
  Policy ||--o{ PolicyAsset : covers
  InsuredAsset ||--o{ PolicyAsset : covered_by
  Policy ||--o{ PolicyEndorsement : amends
  Policy ||--o{ PolicyDispatch : delivers
  Policy ||--|| RenewalCase : schedules
  RenewalCase ||--o{ RenewalScheduleMilestone : triggers
  Policy ||--o{ Claim : covers
  Claim ||--o{ ClaimStatusHistory : tracks

  Customer ||--o{ Invoice : billed_to
  Invoice ||--o{ InvoiceLineItem : itemizes
  Invoice ||--o{ Payment : settles
  Invoice ||--o{ CreditNote : adjusts
  Document ||--|| DocumentBinary : contains
  Document ||--o{ DocumentLink : linked_to
```

## Unified Identity & Enhancement Tables (`20261209120100_unified_case_and_rbac_v2`)
- **`InsuranceCase` (`INS-YYYY-NNNNNN`)**: Central operational anchor connecting Lead, Customer, Insurance Category, Assigned Employee, Provider Submissions, Quotations, Invoices, Policies, Claims, Renewals, Follow-ups, and Call Logs.
- **`CaseActivity`**: Append-only chronological timeline recording stage transitions, calls, follow-ups, submissions, quotations, invoices, payments, policies, claims, and renewals with actor and metadata.
- **`DocumentLink`**: Explicit relational linking table (`documentId`, `customerId`, `caseId`, `assetId`, `submissionId`, `quotationId`, `invoiceId`, `paymentId`, `policyId`, `claimId`, `renewalId`) replacing unvalidated polymorphic references without duplicating binary blobs.
- **`PolicyAsset`**: Many-to-many join between `Policy` and `InsuredAsset`, enabling one policy to cover multiple insured assets.
- **`OperationalConfig`**: Dynamic organization-scoped lookup entries (lead sources, call outcomes, task priorities, payment methods, etc.) configurable from Administration.
- **`Organization.permissionsVersion`**: Integer version incremented on role/permission mutations to invalidate stale authorization state.
- **`Permission` metadata**: Stores `moduleKey`, `actionKey`, `dependsOn` (`String[]`), `isProtected`, and `scopeDefault` alongside `Role.isSystem` and `RolePermission.scope` (`OWN`, `ASSIGNED`, `TEAM`, `BRANCH`, `ORG`, `PLATFORM`).
- **`InsuranceCategory` hierarchy & versioning**: Supports `parentId` self-relation, `configVersion`, `icon`, `displayOrder`, `assetType`, `quotationAttrs`, `renewalRules`, and `claimDocReqs`.

## Key Database Engineering Guarantees
- **Primary Keys & Unified Short References:** UUID (`@db.Uuid`) on all relational foreign keys + atomic sequence-backed short refs (`CUS-NNNNNN`, `INS-YYYY-NNNNNN`, `LED-NNNNNN`, `AST-NNNNNN`, `SUB-NNNNNN`, `QTN-NNNNNN`, `INV-NNNNNN`, `PAY-NNNNNN`, `PLC-NNNNNN`, `DOC-NNNNNN`, `CLM-NNNNNN`, `RNW-NNNNNN`, `FUP-NNNNNN`) via `nextShortRef` and `nextSequenceNumber`.
- **Monetary Precision:** All currency columns use `NUMERIC(14,2)`.
- **Timestamps & Dates:** Event timestamps use `TIMESTAMPTZ(3)` (UTC stored, `Asia/Kolkata` displayed); calendar policy dates use `DATE`.
- **Binary Isolation:** `DocumentBinary.content` (`BYTEA`) resides in its own 1:1 table so `Document` queries never scan binary blobs.
- **Documented Trade-off of PostgreSQL Binary Storage:** Storing attachments inside `DocumentBinary` guarantees transactional ACID consistency, unified backup/restore, and zero orphaned files, at the cost of larger `pg_dump` backup sizes and WAL volume as document counts grow. Retention policies and `MAX_UPLOAD_BYTES=15MB` bound database growth.
