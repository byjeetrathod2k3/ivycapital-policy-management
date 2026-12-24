# Ivy Capital IBOS — REST API Documentation

**Base URL:** `/api/v1`  
**OpenAPI / Swagger UI:** `http://localhost:4000/api/docs`  
**Authentication:** HTTP-only `ivy_access` cookie (JWT) + rotating `ivy_refresh` cookie backed by `UserSession` in PostgreSQL.

## Endpoints Summary

| Domain | Endpoints |
|---|---|
| **Auth** | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/reauth` |
| **Dashboard & MIS** | `GET /dashboard/summary`, `GET /dashboard/search`, `GET /analytics`, `GET /customer-portal/summary` |
| **Leads** | `GET /leads`, `GET /leads/:id`, `POST /leads`, `PATCH /leads/:id/stage`, `PATCH /leads/:id/assign`, `POST /leads/:id/convert` |
| **Telecalling** | `GET /telecalling/queue`, `GET /telecalling/draft`, `PUT /telecalling/draft`, `POST /telecalling/call-logs` |
| **Customers & Assets** | `GET /customers`, `GET /customers/:id`, `POST /customers`, `PATCH /customers/:id`, `POST /customers/:id/unmask-pii`, `POST /customers/merge`, `POST /customers/:id/assets`, `GET /assets` |
| **Agents & Commissions** | `GET /agents`, `POST /agents`, `PATCH /agents/:id`, `GET /agent-portal/summary`, `GET /commissions`, `POST /commissions/:id/approve`, `POST /commissions/:id/payout` |
| **Documents** | `GET /documents`, `POST /documents/upload`, `GET /documents/:id/download`, `PATCH /documents/:id/status` |
| **Providers & Submissions** | `GET /providers`, `POST /providers`, `PATCH /providers/:id`, `POST /providers/:id/credentials`, `POST /providers/credentials/:credId/reveal`, `GET /submissions`, `POST /submissions`, `PATCH /submissions/:id` |
| **Quotations** | `GET /insurance-categories`, `PATCH /insurance-categories/:id`, `GET /insurance-requests`, `POST /insurance-requests`, `GET /quotations`, `POST /quotations`, `POST /quotations/:id/revise`, `GET /quotations/compare`, `GET /quotations/compare-pdf`, `POST /quotations/:id/decision` |
| **Finance** | `GET /invoices`, `GET /invoices/:id`, `POST /invoices`, `POST /invoices/:id/approve`, `POST /invoices/:id/issue`, `GET /invoices/:id/pdf`, `GET /payments`, `POST /payments`, `GET /payments/:id/receipt-pdf`, `POST /credit-notes`, `GET /finance/reconciliation`, `GET /finance/export` |
| **Policies & Dispatch** | `GET /policies`, `GET /policies/:id`, `POST /policies`, `PATCH /policies/:id`, `POST /policies/:id/endorsements`, `GET /dispatches`, `POST /policies/:id/dispatches`, `PATCH /dispatches/:dispatchId` |
| **Renewals** | `GET /renewals`, `GET /renewals/:id`, `POST /renewals/process-due`, `POST /renewals/:id/complete` |
| **Claims** | `GET /claims`, `GET /claims/:id`, `POST /claims`, `PATCH /claims/:id/status` |
| **Communications & Tasks** | `GET /communications/integrations`, `GET /communications/templates`, `POST /communications/templates`, `GET /communications/logs`, `POST /communications/send`, `GET /notifications`, `PATCH /notifications/:id/read`, `GET /tasks`, `POST /tasks`, `PATCH /tasks/:id` |
| **Excel Imports** | `GET /imports/field-map`, `GET /imports/template`, `GET /imports/batches`, `GET /imports/batches/:id`, `POST /imports/preview`, `POST /imports/:batchId/execute`, `POST /imports/:batchId/rollback` |
| **Administration & Health** | `GET /health`, `GET /admin/users`, `POST /admin/users`, `PATCH /admin/users/:id`, `GET /admin/roles`, `GET /admin/audit-logs`, `GET /admin/organization`, `PATCH /admin/organization`, `GET /admin/automation-rules`, `POST /admin/automation-rules`, `PATCH /admin/automation-rules/:id` |
