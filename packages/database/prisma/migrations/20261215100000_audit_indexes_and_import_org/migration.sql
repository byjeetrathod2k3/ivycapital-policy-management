-- Add organizationId tenant scoping to ImportBatch
ALTER TABLE "ImportBatch" ADD COLUMN IF NOT EXISTS "organizationId" UUID;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ImportBatch_organizationId_fkey'
  ) THEN
    ALTER TABLE "ImportBatch"
      ADD CONSTRAINT "ImportBatch_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "ImportBatch_organizationId_createdAt_idx" ON "ImportBatch"("organizationId", "createdAt");

-- Add missing performance indexes across high-volume tables
CREATE INDEX IF NOT EXISTS "CustomerContact_email_idx" ON "CustomerContact"("email");
CREATE INDEX IF NOT EXISTS "Lead_organizationId_createdAt_idx" ON "Lead"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "Lead_customerId_idx" ON "Lead"("customerId");
CREATE INDEX IF NOT EXISTS "Lead_referralAgentId_idx" ON "Lead"("referralAgentId");
CREATE INDEX IF NOT EXISTS "FollowUp_leadId_idx" ON "FollowUp"("leadId");
CREATE INDEX IF NOT EXISTS "FollowUp_insuranceCaseId_idx" ON "FollowUp"("insuranceCaseId");
CREATE INDEX IF NOT EXISTS "FollowUp_customerId_idx" ON "FollowUp"("customerId");
CREATE INDEX IF NOT EXISTS "WorkTask_leadId_idx" ON "WorkTask"("leadId");
CREATE INDEX IF NOT EXISTS "WorkTask_insuranceCaseId_idx" ON "WorkTask"("insuranceCaseId");
CREATE INDEX IF NOT EXISTS "WorkTask_customerId_idx" ON "WorkTask"("customerId");
CREATE INDEX IF NOT EXISTS "WorkTask_policyId_idx" ON "WorkTask"("policyId");
CREATE INDEX IF NOT EXISTS "WorkTask_renewalCaseId_idx" ON "WorkTask"("renewalCaseId");
CREATE INDEX IF NOT EXISTS "WorkTask_claimId_idx" ON "WorkTask"("claimId");
CREATE INDEX IF NOT EXISTS "Invoice_policyId_idx" ON "Invoice"("policyId");
CREATE INDEX IF NOT EXISTS "Invoice_insuranceCaseId_idx" ON "Invoice"("insuranceCaseId");
CREATE INDEX IF NOT EXISTS "Invoice_quotationId_idx" ON "Invoice"("quotationId");
CREATE INDEX IF NOT EXISTS "Claim_insuranceCaseId_idx" ON "Claim"("insuranceCaseId");
CREATE INDEX IF NOT EXISTS "Document_organizationId_status_createdAt_idx" ON "Document"("organizationId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "DocumentLink_assetId_idx" ON "DocumentLink"("assetId");
CREATE INDEX IF NOT EXISTS "DocumentLink_providerSubmissionId_idx" ON "DocumentLink"("providerSubmissionId");
CREATE INDEX IF NOT EXISTS "DocumentLink_quotationId_idx" ON "DocumentLink"("quotationId");
CREATE INDEX IF NOT EXISTS "DocumentLink_invoiceId_idx" ON "DocumentLink"("invoiceId");
CREATE INDEX IF NOT EXISTS "DocumentLink_paymentId_idx" ON "DocumentLink"("paymentId");
CREATE INDEX IF NOT EXISTS "DocumentLink_renewalCaseId_idx" ON "DocumentLink"("renewalCaseId");
