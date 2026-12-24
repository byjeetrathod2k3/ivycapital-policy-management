-- AlterTable
ALTER TABLE "CallLog" ADD COLUMN     "insuranceCaseId" UUID;

-- AlterTable
ALTER TABLE "Claim" ADD COLUMN     "insuranceCaseId" UUID;

-- AlterTable
ALTER TABLE "FollowUp" ADD COLUMN     "followUpNumber" TEXT,
ADD COLUMN     "followUpType" TEXT NOT NULL DEFAULT 'CALL',
ADD COLUMN     "insuranceCaseId" UUID;

-- AlterTable
ALTER TABLE "InsuranceCategory" ADD COLUMN     "claimDocTypes" JSONB,
ADD COLUMN     "claimTypes" JSONB,
ADD COLUMN     "displayOrder" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "icon" TEXT,
ADD COLUMN     "parentId" UUID,
ADD COLUMN     "supportedProviderCodes" JSONB,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "InsuranceRequest" ADD COLUMN     "insuranceCaseId" UUID;

-- AlterTable
ALTER TABLE "InsuredAsset" ADD COLUMN     "assetCode" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "insuranceCaseId" UUID;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "permissionsVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Permission" ADD COLUMN     "action" TEXT,
ADD COLUMN     "dependsOn" JSONB,
ADD COLUMN     "isProtected" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isSensitive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "label" TEXT;

-- AlterTable
ALTER TABLE "Policy" ADD COLUMN     "insuranceCaseId" UUID,
ADD COLUMN     "policyRefCode" TEXT;

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "isProtected" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recordScope" TEXT NOT NULL DEFAULT 'ORG';

-- AlterTable
ALTER TABLE "WorkTask" ADD COLUMN     "insuranceCaseId" UUID;

-- CreateTable
CREATE TABLE "OperationalConfig" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "configGroup" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OperationalConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsuranceCase" (
    "id" UUID NOT NULL,
    "caseNumber" TEXT NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "customerId" UUID,
    "originatingLeadId" UUID,
    "referralAgentId" UUID,
    "assignedToId" UUID,
    "categoryId" UUID NOT NULL,
    "categoryVersion" INTEGER NOT NULL DEFAULT 1,
    "primaryAssetId" UUID,
    "stage" TEXT NOT NULL DEFAULT 'ENQUIRY',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "nextAction" TEXT,
    "nextFollowUpAt" TIMESTAMPTZ(3),
    "remarks" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "InsuranceCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseActivity" (
    "id" UUID NOT NULL,
    "insuranceCaseId" UUID NOT NULL,
    "actorUserId" UUID,
    "eventType" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT,
    "relatedEntity" TEXT,
    "relatedId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyAsset" (
    "policyId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'INSURED',

    CONSTRAINT "PolicyAsset_pkey" PRIMARY KEY ("policyId","assetId")
);

-- CreateTable
CREATE TABLE "DocumentLink" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "customerId" UUID,
    "insuranceCaseId" UUID,
    "assetId" UUID,
    "providerSubmissionId" UUID,
    "quotationId" UUID,
    "invoiceId" UUID,
    "paymentId" UUID,
    "policyId" UUID,
    "claimId" UUID,
    "renewalCaseId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OperationalConfig_organizationId_configGroup_isActive_idx" ON "OperationalConfig"("organizationId", "configGroup", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "OperationalConfig_organizationId_configGroup_code_key" ON "OperationalConfig"("organizationId", "configGroup", "code");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceCase_caseNumber_key" ON "InsuranceCase"("caseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceCase_originatingLeadId_key" ON "InsuranceCase"("originatingLeadId");

-- CreateIndex
CREATE INDEX "InsuranceCase_organizationId_stage_assignedToId_idx" ON "InsuranceCase"("organizationId", "stage", "assignedToId");

-- CreateIndex
CREATE INDEX "InsuranceCase_customerId_idx" ON "InsuranceCase"("customerId");

-- CreateIndex
CREATE INDEX "CaseActivity_insuranceCaseId_createdAt_idx" ON "CaseActivity"("insuranceCaseId", "createdAt");

-- CreateIndex
CREATE INDEX "DocumentLink_documentId_idx" ON "DocumentLink"("documentId");

-- CreateIndex
CREATE INDEX "DocumentLink_customerId_idx" ON "DocumentLink"("customerId");

-- CreateIndex
CREATE INDEX "DocumentLink_insuranceCaseId_idx" ON "DocumentLink"("insuranceCaseId");

-- CreateIndex
CREATE INDEX "DocumentLink_policyId_idx" ON "DocumentLink"("policyId");

-- CreateIndex
CREATE INDEX "DocumentLink_claimId_idx" ON "DocumentLink"("claimId");

-- CreateIndex
CREATE INDEX "CallLog_insuranceCaseId_createdAt_idx" ON "CallLog"("insuranceCaseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_followUpNumber_key" ON "FollowUp"("followUpNumber");

-- CreateIndex
CREATE INDEX "InsuranceRequest_insuranceCaseId_idx" ON "InsuranceRequest"("insuranceCaseId");

-- CreateIndex
CREATE UNIQUE INDEX "InsuredAsset_assetCode_key" ON "InsuredAsset"("assetCode");

-- CreateIndex
CREATE UNIQUE INDEX "Policy_policyRefCode_key" ON "Policy"("policyRefCode");

-- CreateIndex
CREATE INDEX "Policy_insuranceCaseId_idx" ON "Policy"("insuranceCaseId");

-- AddForeignKey
ALTER TABLE "OperationalConfig" ADD CONSTRAINT "OperationalConfig_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_originatingLeadId_fkey" FOREIGN KEY ("originatingLeadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_referralAgentId_fkey" FOREIGN KEY ("referralAgentId") REFERENCES "ReferralAgent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "InsuranceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCase" ADD CONSTRAINT "InsuranceCase_primaryAssetId_fkey" FOREIGN KEY ("primaryAssetId") REFERENCES "InsuredAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseActivity" ADD CONSTRAINT "CaseActivity_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkTask" ADD CONSTRAINT "WorkTask_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceCategory" ADD CONSTRAINT "InsuranceCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "InsuranceCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceRequest" ADD CONSTRAINT "InsuranceRequest_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAsset" ADD CONSTRAINT "PolicyAsset_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAsset" ADD CONSTRAINT "PolicyAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "InsuredAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_insuranceCaseId_fkey" FOREIGN KEY ("insuranceCaseId") REFERENCES "InsuranceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "InsuredAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_providerSubmissionId_fkey" FOREIGN KEY ("providerSubmissionId") REFERENCES "ProviderSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_renewalCaseId_fkey" FOREIGN KEY ("renewalCaseId") REFERENCES "RenewalCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
