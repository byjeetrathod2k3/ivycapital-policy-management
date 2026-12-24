# Ivy Capital IBOS — Database & Performance Report

## Query Plan & Operational Observations
- **Sample `EXPLAIN ANALYZE` (`Policy` expiry sort on `ivy_capital`):** Planning Time `11.252 ms`, Execution Time `0.486 ms`.
- **Database Extensions & Indexing:** `pg_trgm` enabled; composite indexes on `Lead(organizationId, stage, assignedToId)`, `Policy(organizationId, expiryDate, status)`, `RenewalScheduleMilestone(status, scheduledFor)`, `OutboxEvent(status, nextAttemptAt)`, `AuditEvent(organizationId, createdAt)`, and `Document(entityType, entityId)`.
- **N+1 & Payload Isolation:**
  - Server-side pagination (`page`, `pageSize` bounded to `<= 100`) on Leads and Customers.
  - `DocumentBinary` (`BYTEA`) isolated into its own 1:1 table so metadata listings never load binary buffers.
  - Background worker polls in bounded batches (`25` outbox events / `50` renewal milestones per tick) with atomic status claiming.
- **Scale Caveat:** Under sustained multi-year growth with large PDF attachments in `DocumentBinary`, backup/restore duration and PostgreSQL table bloat should be monitored using the `retention` / archival controls and `pg_dump` timing benchmarks.
