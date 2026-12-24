-- AlterTable
ALTER TABLE "Claim" ADD COLUMN     "approvalDate" DATE,
ADD COLUMN     "closureStage" TEXT,
ADD COLUMN     "deductionAmount" DECIMAL(14,2),
ADD COLUMN     "financialYear" TEXT,
ADD COLUMN     "isPartiallySettled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "memberIdentifier" TEXT,
ADD COLUMN     "rawStatus" TEXT,
ADD COLUMN     "submissionDate" DATE;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "financialDiagnostic" JSONB;

-- AlterTable
ALTER TABLE "Policy" ADD COLUMN     "cancellationReason" TEXT,
ADD COLUMN     "cancelledAt" DATE,
ADD COLUMN     "isEligibleForRenewal" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "renewalOutcome" TEXT NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "successorLinkBasis" TEXT,
ADD COLUMN     "successorLinkConfidence" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "termType" TEXT NOT NULL DEFAULT 'NEW';

-- AlterTable
ALTER TABLE "RenewalCase" ADD COLUMN     "evidenceSummary" JSONB,
ADD COLUMN     "lastInteractionAt" TIMESTAMPTZ(3),
ADD COLUMN     "lastInteractionSummary" TEXT,
ADD COLUMN     "nextReminderDate" DATE,
ADD COLUMN     "pendingVerificationType" TEXT,
ADD COLUMN     "quoteOptions" JSONB,
ADD COLUMN     "reminderSource" TEXT;

-- CreateTable
CREATE TABLE "MigrationRun" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "runCode" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'DRY_RUN',
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "asOfDate" DATE NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "parserVersion" TEXT NOT NULL,
    "schemaVersion" TEXT NOT NULL,
    "configDigest" TEXT NOT NULL,
    "sourceManifest" JSONB NOT NULL,
    "controlSummary" JSONB,
    "checkpointLog" JSONB,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "rolledBackAt" TIMESTAMPTZ(3),

    CONSTRAINT "MigrationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceRecord" (
    "id" UUID NOT NULL,
    "migrationRunId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourceFile" TEXT NOT NULL,
    "sourceSha256" TEXT NOT NULL,
    "sheetName" TEXT NOT NULL,
    "sectionName" TEXT,
    "rowNumber" INTEGER NOT NULL,
    "columnRef" TEXT,
    "isHiddenRow" BOOLEAN NOT NULL DEFAULT false,
    "isHiddenCol" BOOLEAN NOT NULL DEFAULT false,
    "rawPayload" JSONB NOT NULL,
    "normalizedPayload" JSONB,
    "disposition" TEXT NOT NULL,
    "dispositionReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceEvidenceLink" (
    "id" UUID NOT NULL,
    "sourceRecordId" UUID NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "factType" TEXT NOT NULL,
    "ruleApplied" TEXT,
    "confidence" TEXT NOT NULL DEFAULT 'HIGH',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceEvidenceLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewQueueItem" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "migrationRunId" UUID,
    "sourceRecordId" UUID,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "maskedSummary" TEXT NOT NULL,
    "sourceLocator" TEXT NOT NULL,
    "candidates" JSONB,
    "affectedModules" JSONB,
    "recommendedAction" TEXT,
    "resolutionAction" TEXT,
    "resolutionNote" TEXT,
    "resolvedById" UUID,
    "resolvedAt" TIMESTAMPTZ(3),
    "decisionHistory" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ReviewQueueItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerMergeLog" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourceCustomerId" UUID NOT NULL,
    "targetCustomerId" UUID NOT NULL,
    "ruleApplied" TEXT NOT NULL,
    "supportingFields" JSONB,
    "reassignedEntities" JSONB,
    "mergedById" UUID,
    "mergedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMPTZ(3),
    "reversedById" UUID,

    CONSTRAINT "CustomerMergeLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentPayoutVoucher" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "referralAgentId" UUID,
    "financialYear" TEXT NOT NULL,
    "serialNo" TEXT,
    "transactionDate" DATE,
    "epcName" TEXT NOT NULL,
    "policyTillDate" DATE,
    "remarks" TEXT,
    "grossAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tdsAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payableAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "unallocatedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paymentDate" DATE,
    "beneficiaryName" TEXT,
    "panMasked" TEXT,
    "panHash" TEXT,
    "formulaError" TEXT,
    "financialVariance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentPayoutVoucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentPayoutAllocation" (
    "id" UUID NOT NULL,
    "voucherId" UUID NOT NULL,
    "policyId" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentPayoutAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MigrationRun_runCode_key" ON "MigrationRun"("runCode");

-- CreateIndex
CREATE INDEX "MigrationRun_organizationId_startedAt_idx" ON "MigrationRun"("organizationId", "startedAt");

-- CreateIndex
CREATE INDEX "SourceRecord_organizationId_sheetName_rowNumber_idx" ON "SourceRecord"("organizationId", "sheetName", "rowNumber");

-- CreateIndex
CREATE INDEX "SourceRecord_disposition_idx" ON "SourceRecord"("disposition");

-- CreateIndex
CREATE UNIQUE INDEX "SourceRecord_migrationRunId_sourceFile_sheetName_rowNumber_key" ON "SourceRecord"("migrationRunId", "sourceFile", "sheetName", "rowNumber");

-- CreateIndex
CREATE INDEX "SourceEvidenceLink_entityType_entityId_idx" ON "SourceEvidenceLink"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "SourceEvidenceLink_sourceRecordId_idx" ON "SourceEvidenceLink"("sourceRecordId");

-- CreateIndex
CREATE INDEX "ReviewQueueItem_organizationId_status_category_idx" ON "ReviewQueueItem"("organizationId", "status", "category");

-- CreateIndex
CREATE INDEX "ReviewQueueItem_severity_status_idx" ON "ReviewQueueItem"("severity", "status");

-- CreateIndex
CREATE INDEX "CustomerMergeLog_organizationId_targetCustomerId_idx" ON "CustomerMergeLog"("organizationId", "targetCustomerId");

-- CreateIndex
CREATE INDEX "CustomerMergeLog_sourceCustomerId_idx" ON "CustomerMergeLog"("sourceCustomerId");

-- CreateIndex
CREATE INDEX "AgentPayoutVoucher_organizationId_financialYear_idx" ON "AgentPayoutVoucher"("organizationId", "financialYear");

-- CreateIndex
CREATE INDEX "AgentPayoutVoucher_referralAgentId_idx" ON "AgentPayoutVoucher"("referralAgentId");

-- CreateIndex
CREATE INDEX "AgentPayoutAllocation_voucherId_idx" ON "AgentPayoutAllocation"("voucherId");

-- CreateIndex
CREATE INDEX "AgentPayoutAllocation_policyId_idx" ON "AgentPayoutAllocation"("policyId");

-- AddForeignKey
ALTER TABLE "SourceRecord" ADD CONSTRAINT "SourceRecord_migrationRunId_fkey" FOREIGN KEY ("migrationRunId") REFERENCES "MigrationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceEvidenceLink" ADD CONSTRAINT "SourceEvidenceLink_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "SourceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewQueueItem" ADD CONSTRAINT "ReviewQueueItem_migrationRunId_fkey" FOREIGN KEY ("migrationRunId") REFERENCES "MigrationRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewQueueItem" ADD CONSTRAINT "ReviewQueueItem_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "SourceRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentPayoutAllocation" ADD CONSTRAINT "AgentPayoutAllocation_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "AgentPayoutVoucher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
