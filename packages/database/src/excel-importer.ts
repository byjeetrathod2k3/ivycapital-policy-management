import { PrismaClient } from '@prisma/client';
import {
  buildCustomerDedupeKey,
  buildRenewalMilestoneDates,
  encryptSensitiveValue,
  formatMaskedPanAndDob,
  type NormalizedExcelRow,
} from '@ivy/utilities';

export interface ImportRowOutcome {
  rowNumber: number;
  status: 'IMPORTED' | 'ERROR';
  errorMessage: string | null;
  createdEntityIds: Record<string, string | undefined> | null;
}

export interface ImportBatchExecutionResult {
  importedRows: number;
  errorRows: number;
  customersCreated: number;
  customersMatched: number;
  policiesCreated: number;
  invoicesCreated: number;
  paymentsCreated: number;
  renewalCasesCreated: number;
  dispatchesCreated: number;
  outcomes: ImportRowOutcome[];
}

const TRANSACTIONAL_SEQUENCE_PREFIXES = [
  'IVY-CUST',
  'IVY-LEAD',
  'IVY-LD',
  'INS',
  'POL',
  'INV',
  'RCPT',
  'REN',
  'AST',
  'AGT',
  'CUS',
  'LED',
  'PLC',
  'PAY',
];

/**
 * Wipes all dummy/transactional customer, lead, policy, invoice, payment,
 * claim, renewal, dispatch, and import data for an organization while preserving
 * system users, roles, permissions, branches, categories, products, templates, and rules.
 */
export async function wipeDummyBusinessData(
  prisma: PrismaClient,
  organizationId?: string,
): Promise<void> {
  const orgWhere = organizationId ? { organizationId } : {};

  await prisma.$transaction(async (tx) => {
    await tx.claimStatusHistory.deleteMany({});
    await tx.claim.deleteMany({ where: organizationId ? { customer: { organizationId } } : {} });
    await tx.renewalScheduleMilestone.deleteMany({});
    await tx.renewalCase.deleteMany({});
    await tx.payment.deleteMany({});
    await tx.creditNote.deleteMany({});
    await tx.commissionRecord.deleteMany({});
    await tx.invoiceLineItem.deleteMany({});
    await tx.invoice.deleteMany({ where: orgWhere });
    await tx.policyDispatch.deleteMany({});
    await tx.policyEndorsement.deleteMany({});
    await tx.policyAsset.deleteMany({});
    await tx.policy.deleteMany({ where: orgWhere });
    await tx.quotation.deleteMany({});
    await tx.providerSubmission.deleteMany({});
    await tx.insuranceRequest.deleteMany({ where: organizationId ? { customer: { organizationId } } : {} });
    await tx.followUp.deleteMany({});
    await tx.callLog.deleteMany({ where: organizationId ? { customer: { organizationId } } : {} });
    await tx.caseActivity.deleteMany({});
    await tx.insuranceCase.deleteMany({ where: orgWhere });
    await tx.leadActivity.deleteMany({});
    await tx.telecallingDraft.deleteMany({});
    await tx.lead.deleteMany({ where: orgWhere });
    await tx.workTask.deleteMany({ where: organizationId ? { customer: { organizationId } } : {} });
    await tx.communicationLog.deleteMany({});
    await tx.documentAccessLog.deleteMany({});
    await tx.documentLink.deleteMany({});
    await tx.documentBinary.deleteMany({});
    await tx.document.deleteMany({ where: orgWhere });
    await tx.insuredAsset.deleteMany({});
    await tx.customerRelatedPerson.deleteMany({});
    await tx.customerAddress.deleteMany({});
    await tx.customerContact.deleteMany({});
    await tx.customer.deleteMany({ where: orgWhere });
    await tx.referralAgent.deleteMany({ where: orgWhere });
    await tx.importRow.deleteMany({});
    await tx.importBatch.deleteMany({ where: orgWhere });

    await tx.sequenceCounter.deleteMany({
      where: {
        ...orgWhere,
        prefix: { in: TRANSACTIONAL_SEQUENCE_PREFIXES },
      },
    });
  }, { timeout: 60000 });
}

class LocalSequenceAllocator {
  private readonly counters = new Map<string, number>();
  private readonly year = String(new Date().getUTCFullYear());

  constructor(
    private readonly prisma: PrismaClient,
    private readonly organizationId: string,
  ) {}

  async preload(prefixes: string[]): Promise<void> {
    const existing = await this.prisma.sequenceCounter.findMany({
      where: {
        organizationId: this.organizationId,
        prefix: { in: prefixes },
        fiscalYear: this.year,
      },
    });
    for (const row of existing) {
      this.counters.set(row.prefix, row.currentValue);
    }
  }

  next(prefix: string, padDigits = 6): string {
    const nextVal = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, nextVal);
    return `${prefix}-${this.year}-${String(nextVal).padStart(padDigits, '0')}`;
  }

  async flush(): Promise<void> {
    for (const [prefix, currentValue] of this.counters.entries()) {
      await this.prisma.sequenceCounter.upsert({
        where: {
          organizationId_prefix_fiscalYear: {
            organizationId: this.organizationId,
            prefix,
            fiscalYear: this.year,
          },
        },
        create: {
          organizationId: this.organizationId,
          prefix,
          fiscalYear: this.year,
          currentValue,
        },
        update: { currentValue },
      });
    }
  }
}

function toUtcDate(isoDateOnly: string | null): Date | null {
  if (!isoDateOnly) return null;
  const d = new Date(`${isoDateOnly}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function addOneYearMinusOneDay(start: Date): Date {
  const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()));
  end.setUTCDate(end.getUTCDate() - 1);
  return end;
}

function normalizeCustomerNameForMatch(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/\bPVT\.?\s*LTD\.?\b/g, 'PRIVATE LIMITED')
    .replace(/\bPVT\.?\b/g, 'PRIVATE')
    .replace(/\bLTD\.?\b/g, 'LIMITED')
    .replace(/&/g, ' AND ')
    .replace(/^(MR|MRS|MS|SHRI|SMT|DR)\.?\s+/g, '')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSortedName(canonicalName: string): string {
  return canonicalName.split(' ').filter(Boolean).sort().join(' ');
}

function namesLikelySameEntity(aCanonical: string, bCanonical: string): boolean {
  if (!aCanonical || !bCanonical) return false;
  if (aCanonical === bCanonical) return true;
  if (tokenSortedName(aCanonical) === tokenSortedName(bCanonical)) return true;
  const aTokens = new Set(aCanonical.split(' ').filter((t) => t.length > 1));
  const bTokens = new Set(bCanonical.split(' ').filter((t) => t.length > 1));
  if (aTokens.size < 2 || bTokens.size < 2) return false;
  let overlap = 0;
  for (const t of aTokens) {
    if (bTokens.has(t)) overlap++;
  }
  const minSize = Math.min(aTokens.size, bTokens.size);
  return overlap >= 2 && overlap / minSize >= 0.7;
}

function normalizeProductKey(productName: string): string {
  return productName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function getRowChronoTime(n: NormalizedExcelRow, fallbackIndex: number): number {
  const dateStr =
    n.policyStartDate ||
    n.policyIssueDate ||
    n.invoiceDate ||
    n.paymentReceivedDate ||
    n.policyEndDate;
  if (dateStr) {
    const t = Date.parse(`${dateStr}T00:00:00.000Z`);
    if (!Number.isNaN(t)) return t;
  }
  return Number.MAX_SAFE_INTEGER - 1000000 + fallbackIndex;
}

export async function importNormalizedRowsIntoOrg(params: {
  prisma: PrismaClient;
  organizationId: string;
  actorUserId?: string | null;
  rows: Array<{ rowId?: string; rowNumber: number; normalized: NormalizedExcelRow }>;
  encryptionMasterKeyHex?: string;
  encryptionKeyVersion?: string;
}): Promise<ImportBatchExecutionResult> {
  const {
    prisma,
    organizationId,
    actorUserId,
    rows,
    encryptionMasterKeyHex = process.env.ENCRYPTION_MASTER_KEY_V1 || '',
    encryptionKeyVersion = process.env.ENCRYPTION_ACTIVE_KEY_VERSION || 'v1',
  } = params;

  const canEncrypt = /^[0-9a-fA-F]{64}$/.test(encryptionMasterKeyHex.trim());
  const maybeEncrypt = (val: string | null) => {
    if (!val || !canEncrypt) return undefined;
    return encryptSensitiveValue(val, encryptionMasterKeyHex, encryptionKeyVersion) as any;
  };

  const seq = new LocalSequenceAllocator(prisma, organizationId);
  await seq.preload(['IVY-CUST', 'IVY-LEAD', 'AST', 'AGT', 'POL', 'INV', 'RCPT', 'REN']);

  // Resolve fallback assignee for FollowUp records if actorUserId isn't provided
  let fallbackAssigneeId = actorUserId || null;
  if (!fallbackAssigneeId) {
    const firstUser = await prisma.user.findFirst({
      where: { organizationId },
      select: { id: true },
    });
    fallbackAssigneeId = firstUser?.id || null;
  }

  // Preload lookup caches
  const [categories, providers, agents, existingCustomers, existingPolicies, existingInvoices] =
    await Promise.all([
      prisma.insuranceCategory.findMany({ select: { id: true, code: true } }),
      prisma.insuranceProvider.findMany({
        where: { organizationId },
        select: { id: true, providerCode: true, name: true },
      }),
      prisma.referralAgent.findMany({
        where: { organizationId },
        select: { id: true, fullName: true, agentCode: true },
      }),
      prisma.customer.findMany({
        where: { organizationId, mergedIntoId: null },
        select: {
          id: true,
          panHash: true,
          dobSelfMasked: true,
          fullName: true,
          contacts: { select: { phoneNormalized: true, email: true } },
          addresses: { select: { line1: true }, take: 1 },
        },
      }),
      prisma.policy.findMany({
        where: { organizationId },
        select: { policyNumber: true },
      }),
      prisma.invoice.findMany({
        where: { organizationId },
        select: { invoiceNumber: true },
      }),
    ]);

  const categoryByCode = new Map(categories.map((c) => [c.code.toUpperCase(), c.id]));
  const providerByCode = new Map(providers.map((p) => [p.providerCode.toUpperCase(), p.id]));
  const agentByName = new Map(agents.map((a) => [a.fullName.trim().toUpperCase(), a.id]));

  const customerByPanHash = new Map<string, string>();
  const customerByCanonicalName = new Map<string, string>();
  const customersByPhone = new Map<string, Array<{ id: string; canonicalName: string }>>();
  const customersByEmail = new Map<string, Array<{ id: string; canonicalName: string }>>();
  const customerByDedupeKey = new Map<string, string>();
  const customerMetaById = new Map<
    string,
    {
      canonicalName: string;
      hasPan: boolean;
      hasDob: boolean;
      phones: Set<string>;
      emails: Set<string>;
    }
  >();

  for (const c of existingCustomers) {
    const canonicalName = normalizeCustomerNameForMatch(c.fullName);
    if (c.panHash) customerByPanHash.set(c.panHash, c.id);
    if (canonicalName && !customerByCanonicalName.has(canonicalName)) {
      customerByCanonicalName.set(canonicalName, c.id);
    }
    const phones = new Set<string>();
    const emails = new Set<string>();
    for (const ct of c.contacts) {
      if (ct.phoneNormalized) {
        phones.add(ct.phoneNormalized);
        const list = customersByPhone.get(ct.phoneNormalized) || [];
        list.push({ id: c.id, canonicalName });
        customersByPhone.set(ct.phoneNormalized, list);
      }
      if (ct.email) {
        const em = ct.email.trim().toLowerCase();
        emails.add(em);
        const list = customersByEmail.get(em) || [];
        list.push({ id: c.id, canonicalName });
        customersByEmail.set(em, list);
      }
    }
    customerMetaById.set(c.id, {
      canonicalName,
      hasPan: Boolean(c.panHash),
      hasDob: Boolean(c.dobSelfMasked),
      phones,
      emails,
    });
    const key = buildCustomerDedupeKey({
      pan: null,
      phoneNormalized: '',
      insuredName: c.fullName,
      address: c.addresses[0]?.line1 || null,
    });
    customerByDedupeKey.set(key, c.id);
  }

  const usedPolicyNumbers = new Set(existingPolicies.map((p) => p.policyNumber));
  const usedInvoiceNumbers = new Set(existingInvoices.map((i) => i.invoiceNumber));
  const assetByCustomerAndReg = new Map<string, string>();
  const lastPolicyByChainKey = new Map<
    string,
    { policyId: string; renewalCaseId: string | null; startDate: Date; expiryDate: Date }
  >();
  const todayUtcStart = new Date();
  todayUtcStart.setUTCHours(0, 0, 0, 0);

  let defaultProviderId = providers[0]?.id;
  if (!defaultProviderId) {
    const fallbackProv = await prisma.insuranceProvider.upsert({
      where: { providerCode: 'GENERAL_INSURER' },
      create: {
        organizationId,
        providerCode: 'GENERAL_INSURER',
        name: 'General Insurance Provider',
        integrationMode: 'MANUAL',
        supportedCategories: ['CAR', 'FIRE', 'HEALTH', 'BUSINESS'],
        healthStatus: 'MANUAL_READY',
      },
      update: {},
    });
    defaultProviderId = fallbackProv.id;
    providerByCode.set('GENERAL_INSURER', defaultProviderId);
  }

  const result: ImportBatchExecutionResult = {
    importedRows: 0,
    errorRows: 0,
    customersCreated: 0,
    customersMatched: 0,
    policiesCreated: 0,
    invoicesCreated: 0,
    paymentsCreated: 0,
    renewalCasesCreated: 0,
    dispatchesCreated: 0,
    outcomes: [],
  };

  // Sort chronologically so historical policies are imported before their renewals
  const orderedRows = rows
    .map((item, idx) => ({ item, idx, chrono: getRowChronoTime(item.normalized, idx) }))
    .sort((a, b) => (a.chrono !== b.chrono ? a.chrono - b.chrono : a.idx - b.idx))
    .map((x) => x.item);

  for (const item of orderedRows) {
    const n = item.normalized;
    if (n.isBlankRow) {
      result.outcomes.push({
        rowNumber: item.rowNumber,
        status: 'ERROR',
        errorMessage: 'Blank row skipped',
        createdEntityIds: null,
      });
      result.errorRows++;
      continue;
    }

    try {
      // 1. Referral Agent
      let referralAgentId: string | undefined;
      if (n.referralAgentName) {
        const agentKey = n.referralAgentName.trim().toUpperCase();
        referralAgentId = agentByName.get(agentKey);
        if (!referralAgentId) {
          const agentCode = seq.next('AGT', 5);
          const createdAgent = await prisma.referralAgent.create({
            data: {
              organizationId,
              agentCode,
              fullName: n.referralAgentName.trim(),
              phone: '',
              status: 'ACTIVE',
              notes: 'Auto-created from Excel import',
            },
          });
          referralAgentId = createdAgent.id;
          agentByName.set(agentKey, referralAgentId);
        }
      }

      // 2. Insurance Provider
      let providerId = defaultProviderId;
      if (n.providerCode && n.providerName) {
        const pKey = n.providerCode.toUpperCase();
        const cached = providerByCode.get(pKey);
        if (cached) {
          providerId = cached;
        } else {
          const upserted = await prisma.insuranceProvider.upsert({
            where: { providerCode: n.providerCode },
            create: {
              organizationId,
              providerCode: n.providerCode,
              name: n.providerName,
              integrationMode: 'MANUAL',
              supportedCategories: [n.productCategoryCode],
              healthStatus: 'MANUAL_READY',
            },
            update: {},
          });
          providerId = upserted.id;
          providerByCode.set(pKey, providerId);
        }
      }

      // 3. Customer (accurate entity matching: PAN -> Canonical Name -> Phone/Email with name similarity -> DedupeKey)
      const { panMasked, panHash, dobSelfMasked } = formatMaskedPanAndDob(n.pan, n.dobSelf);
      const canonicalName = normalizeCustomerNameForMatch(n.insuredName);
      const dedupeKey = buildCustomerDedupeKey(n);

      let customerId =
        (panHash ? customerByPanHash.get(panHash) : undefined) ||
        (canonicalName ? customerByCanonicalName.get(canonicalName) : undefined);

      if (!customerId && n.phoneNormalized) {
        const candidates = customersByPhone.get(n.phoneNormalized) || [];
        const matched = candidates.find((c) => namesLikelySameEntity(canonicalName, c.canonicalName));
        if (matched) customerId = matched.id;
      }

      if (!customerId && n.email) {
        const candidates = customersByEmail.get(n.email.trim().toLowerCase()) || [];
        const matched = candidates.find((c) => namesLikelySameEntity(canonicalName, c.canonicalName));
        if (matched) customerId = matched.id;
      }

      if (!customerId) {
        customerId = customerByDedupeKey.get(dedupeKey);
      }

      if (customerId) {
        result.customersMatched++;
        const meta = customerMetaById.get(customerId);
        if (meta) {
          const patchData: Record<string, any> = {};
          if (panHash && !meta.hasPan) {
            patchData.panEncrypted = maybeEncrypt(n.pan);
            patchData.panMasked = panMasked;
            patchData.panHash = panHash;
            meta.hasPan = true;
            customerByPanHash.set(panHash, customerId);
          }
          if (dobSelfMasked && !meta.hasDob) {
            patchData.dobSelfEncrypted = maybeEncrypt(n.dobSelf);
            patchData.dobSelfMasked = dobSelfMasked;
            meta.hasDob = true;
          }
          if (Object.keys(patchData).length > 0) {
            await prisma.customer.update({ where: { id: customerId }, data: patchData });
          }

          const hasNewPhone = Boolean(n.phoneNormalized && !meta.phones.has(n.phoneNormalized));
          const hasNewEmail = Boolean(n.email && !meta.emails.has(n.email.trim().toLowerCase()));
          if (hasNewPhone || hasNewEmail) {
            await prisma.customerContact.create({
              data: {
                customerId,
                label: 'ALTERNATE',
                phone: n.phone || '',
                phoneNormalized: n.phoneNormalized || '',
                email: hasNewEmail ? n.email : null,
                isPrimary: false,
              },
            });
            if (hasNewPhone && n.phoneNormalized) {
              meta.phones.add(n.phoneNormalized);
              const list = customersByPhone.get(n.phoneNormalized) || [];
              list.push({ id: customerId, canonicalName: meta.canonicalName });
              customersByPhone.set(n.phoneNormalized, list);
            }
            if (hasNewEmail && n.email) {
              const em = n.email.trim().toLowerCase();
              meta.emails.add(em);
              const list = customersByEmail.get(em) || [];
              list.push({ id: customerId, canonicalName: meta.canonicalName });
              customersByEmail.set(em, list);
            }
          }
        }
      } else {
        const customerCode = seq.next('IVY-CUST');
        const contactCreates: Array<{
          label: string;
          phone: string;
          phoneNormalized: string;
          email: string | null;
          isPrimary: boolean;
        }> = [];

        if (n.phone || n.phoneNormalized || n.email) {
          contactCreates.push({
            label: 'PRIMARY',
            phone: n.phone || '',
            phoneNormalized: n.phoneNormalized || '',
            email: n.email,
            isPrimary: true,
          });
        }
        for (const alt of n.alternatePhones) {
          contactCreates.push({
            label: 'ALTERNATE',
            phone: alt,
            phoneNormalized: alt,
            email: null,
            isPrimary: false,
          });
        }

        const spouseDobMasked = n.dobSpouse ? formatMaskedPanAndDob(null, n.dobSpouse).dobSelfMasked : null;

        const createdCustomer = await prisma.customer.create({
          data: {
            organizationId,
            referralAgentId,
            customerCode,
            fullName: n.insuredName,
            panEncrypted: maybeEncrypt(n.pan),
            panMasked,
            panHash,
            dobSelfEncrypted: maybeEncrypt(n.dobSelf),
            dobSelfMasked,
            remarks: n.customerRemark,
            contacts: contactCreates.length ? { create: contactCreates } : undefined,
            addresses: n.address
              ? { create: { label: 'PRIMARY', line1: n.address, isPrimary: true } }
              : undefined,
            relatedPersons: n.dobSpouse
              ? {
                  create: {
                    relationship: 'SPOUSE',
                    dobEncrypted: maybeEncrypt(n.dobSpouse),
                    dobMasked: spouseDobMasked,
                  },
                }
              : undefined,
          },
        });
        customerId = createdCustomer.id;
        result.customersCreated++;

        if (panHash) customerByPanHash.set(panHash, customerId);
        if (canonicalName && !customerByCanonicalName.has(canonicalName)) {
          customerByCanonicalName.set(canonicalName, customerId);
        }
        const phones = new Set<string>();
        const emails = new Set<string>();
        if (n.phoneNormalized) {
          phones.add(n.phoneNormalized);
          const list = customersByPhone.get(n.phoneNormalized) || [];
          list.push({ id: customerId, canonicalName });
          customersByPhone.set(n.phoneNormalized, list);
        }
        if (n.email) {
          const em = n.email.trim().toLowerCase();
          emails.add(em);
          const list = customersByEmail.get(em) || [];
          list.push({ id: customerId, canonicalName });
          customersByEmail.set(em, list);
        }
        customerMetaById.set(customerId, {
          canonicalName,
          hasPan: Boolean(panHash),
          hasDob: Boolean(dobSelfMasked),
          phones,
          emails,
        });
        customerByDedupeKey.set(dedupeKey, customerId);
      }

      // 4. Insured Asset (Vehicle)
      let assetId: string | undefined;
      if (n.vehicleNumberNormalized) {
        const assetCacheKey = `${customerId}:${n.vehicleNumberNormalized}`;
        assetId = assetByCustomerAndReg.get(assetCacheKey);
        if (!assetId) {
          const assetCode = seq.next('AST');
          const createdAsset = await prisma.insuredAsset.create({
            data: {
              assetCode,
              customerId,
              assetType: 'VEHICLE',
              displayName: n.vehicleNumber || n.vehicleNumberNormalized,
              registrationNumber: n.vehicleNumber,
              registrationNumberNorm: n.vehicleNumberNormalized,
            },
          });
          assetId = createdAsset.id;
          assetByCustomerAndReg.set(assetCacheKey, assetId);
        }
      }

      // 5. Lead
      const leadNumber = seq.next('IVY-LEAD');
      const followUpDt = toUtcDate(n.nextFollowUpDate);
      const lead = await prisma.lead.create({
        data: {
          organizationId,
          customerId,
          referralAgentId,
          assignedToId: actorUserId || undefined,
          leadNumber,
          source: 'EXCEL_IMPORT',
          stage: n.policyNumber ? 'CONVERTED' : 'NEW',
          legacyStatus: n.legacyStatus,
          prospectName: n.insuredName,
          prospectPhone: n.phone || '',
          prospectPhoneNorm: n.phoneNormalized || '',
          prospectEmail: n.email,
          productCategoryCode: n.productCategoryCode,
          requirementSummary: `Ref ${n.legacyRefNo || item.rowNumber} — ${n.productName}`,
          nextFollowUpAt: followUpDt,
        },
      });

      // 6. Policy
      let policyId: string | undefined;
      const hasPolicyData = Boolean(
        n.policyNumber ||
          n.totalPolicyAmount > 0 ||
          n.netPremium > 0 ||
          n.policyStartDate ||
          n.policyEndDate ||
          n.policyIssueDate,
      );
      if (hasPolicyData) {
        let policyNumber = n.policyNumber || `LEGACY-${item.rowNumber}`;
        if (usedPolicyNumbers.has(policyNumber)) {
          policyNumber = `${policyNumber}-R${item.rowNumber}`;
        }
        usedPolicyNumbers.add(policyNumber);

        const issueDate = toUtcDate(n.policyIssueDate);
        const startDate =
          toUtcDate(n.policyStartDate) ||
          issueDate ||
          toUtcDate(n.invoiceDate) ||
          new Date();
        const expiryDate = toUtcDate(n.policyEndDate) || addOneYearMinusOneDay(startDate);
        const categoryId = categoryByCode.get(n.productCategoryCode.toUpperCase());

        const policyRefCode = seq.next('POL');
        const chainKey = n.vehicleNumberNormalized
          ? `${customerId}:VEH:${n.vehicleNumberNormalized}`
          : `${customerId}:PROD:${n.productCategoryCode.toUpperCase()}:${normalizeProductKey(n.productName || 'GENERAL')}`;

        const prevChain = lastPolicyByChainKey.get(chainKey);
        const isRenewalOfPrev = Boolean(
          prevChain &&
            startDate.getTime() >= prevChain.startDate.getTime() &&
            !(
              startDate.getTime() === prevChain.startDate.getTime() &&
              expiryDate.getTime() === prevChain.expiryDate.getTime()
            ),
        );
        const isAlreadyExpired = expiryDate.getTime() < todayUtcStart.getTime();

        const createdPolicy = await prisma.policy.create({
          data: {
            policyRefCode,
            organizationId,
            customerId,
            providerId,
            categoryId,
            assetId,
            previousPolicyId: isRenewalOfPrev ? prevChain!.policyId : null,
            policyNumber,
            status: isAlreadyExpired ? 'EXPIRED' : 'ACTIVE',
            issueDate,
            startDate,
            expiryDate,
            legacyPolicyDate: n.legacyPolicyDate,
            netPremium: n.netPremium,
            insurerTaxAmount: n.insurerTax,
            totalPolicyAmount: n.totalPolicyAmount,
            confirmationStatus: n.policyConfirmation,
            paymentReconciliationStatus:
              n.paymentReceivedDate || n.paymentInputSource ? 'RECONCILED' : 'PENDING',
            remarks: [n.productName, n.customerRemark].filter(Boolean).join(' | ') || null,
          },
        });
        policyId = createdPolicy.id;
        result.policiesCreated++;

        if (isRenewalOfPrev && prevChain) {
          await prisma.policy.update({
            where: { id: prevChain.policyId },
            data: { status: 'RENEWED' },
          });
          if (prevChain.renewalCaseId) {
            await prisma.renewalCase.update({
              where: { id: prevChain.renewalCaseId },
              data: {
                status: 'CONVERTED',
                renewedPolicyId: policyId,
                closedAt: startDate,
              },
            });
            await prisma.renewalScheduleMilestone.updateMany({
              where: { renewalCaseId: prevChain.renewalCaseId, status: 'PENDING' },
              data: { status: 'CANCELLED', cancelledAt: startDate },
            });
          }
        }

        // 6a. Policy Dispatch (Courier)
        if (n.courierNumber || n.legacyCourierDate) {
          await prisma.policyDispatch.create({
            data: {
              policyId,
              deliveryChannel: n.courierNumber ? 'COURIER' : 'DIGITAL',
              trackingNumber: n.courierNumber,
              dispatchDate: toUtcDate(n.courierDispatchDate),
              legacyDispatchDate: n.legacyCourierDate,
              deliveryStatus: n.courierNumber ? 'DISPATCHED' : 'PENDING',
            },
          });
          result.dispatchesCreated++;
        }

        // 6b. Renewal Case
        let createdRenewalCaseId: string | null = null;
        if (n.policyEndDate || expiryDate) {
          const renewalNumber = seq.next('REN');
          const milestones = buildRenewalMilestoneDates(expiryDate);
          const createdRc = await prisma.renewalCase.create({
            data: {
              renewalNumber,
              policyId,
              customerId,
              assignedToId: actorUserId || undefined,
              expiryDate,
              status: isAlreadyExpired ? 'EXPIRED' : 'SCHEDULED',
              milestones: {
                create: milestones.map((m) => ({
                  daysBeforeExpiry: m.daysBeforeExpiry,
                  scheduledFor: m.scheduledFor,
                  status: m.scheduledFor.getTime() < todayUtcStart.getTime() ? 'SKIPPED' : 'PENDING',
                  idempotencyKey: `${renewalNumber}:D${m.daysBeforeExpiry}`,
                })),
              },
            },
          });
          createdRenewalCaseId = createdRc.id;
          result.renewalCasesCreated++;
        }

        lastPolicyByChainKey.set(chainKey, {
          policyId,
          renewalCaseId: createdRenewalCaseId,
          startDate,
          expiryDate,
        });
      }

      // 7. Invoice & Payment
      let invoiceId: string | undefined;
      let paymentId: string | undefined;
      const hasInvoiceData = Boolean(n.invoiceNo || n.totalInvoiceAmount > 0 || n.totalPolicyAmount > 0);
      if (hasInvoiceData) {
        let invoiceNumber = n.invoiceNo || seq.next('INV');
        if (usedInvoiceNumbers.has(invoiceNumber)) {
          invoiceNumber = `${invoiceNumber}-R${item.rowNumber}`;
        }
        usedInvoiceNumbers.add(invoiceNumber);

        const invoiceDate =
          toUtcDate(n.invoiceDate) ||
          toUtcDate(n.paymentReceivedDate) ||
          toUtcDate(n.policyStartDate) ||
          new Date();

        const hasPayment = Boolean(
          n.paymentReceivedDate || (n.totalInvoiceAmount > 0 && n.paymentModeRaw),
        );
        const paidAmount = hasPayment ? n.totalInvoiceAmount : 0;
        const outstandingAmount = Math.max(0, Math.round((n.totalInvoiceAmount - paidAmount) * 100) / 100);

        const lineItems: Array<{
          category: string;
          description: string;
          unitAmount: number;
          taxAmount: number;
          lineTotal: number;
        }> = [];
        if (n.netPremium > 0 || n.totalPolicyAmount > 0) {
          lineItems.push({
            category: 'INSURER_PREMIUM',
            description: `Insurance Premium (${n.productName})`,
            unitAmount: n.netPremium || n.totalPolicyAmount,
            taxAmount: n.insurerTax,
            lineTotal: n.totalPolicyAmount,
          });
        }
        if (n.proposalDocCharges > 0) {
          lineItems.push({
            category: 'PROPOSAL_DOC_CHARGE',
            description: 'Proposal & Documentation Charges',
            unitAmount: n.proposalDocCharges,
            taxAmount: 0,
            lineTotal: n.proposalDocCharges,
          });
        }
        if (n.riskAssessmentCharges > 0) {
          lineItems.push({
            category: 'RISK_ASSESSMENT_CHARGE',
            description: 'Risk Assessment Charges',
            unitAmount: n.riskAssessmentCharges,
            taxAmount: 0,
            lineTotal: n.riskAssessmentCharges,
          });
        }

        const createdInvoice = await prisma.invoice.create({
          data: {
            organizationId,
            customerId,
            policyId,
            invoiceNumber,
            status: paidAmount >= n.totalInvoiceAmount && n.totalInvoiceAmount > 0 ? 'PAID' : 'ISSUED',
            invoiceDate,
            insurerNetPremium: n.netPremium,
            insurerTaxAmount: n.insurerTax,
            totalInsurerPolicyAmount: n.totalPolicyAmount,
            proposalDocCharges: n.proposalDocCharges,
            riskAssessmentCharges: n.riskAssessmentCharges,
            companyServiceSubtotal: n.proposalDocCharges + n.riskAssessmentCharges,
            totalAmount: n.totalInvoiceAmount,
            paidAmount,
            outstandingAmount,
            issuedAt: invoiceDate,
            lineItems: lineItems.length ? { create: lineItems } : undefined,
          },
        });
        invoiceId = createdInvoice.id;
        result.invoicesCreated++;

        if (hasPayment && n.totalInvoiceAmount > 0) {
          const receiptNumber = seq.next('RCPT');
          const receivedDate = toUtcDate(n.paymentReceivedDate) || invoiceDate;
          const createdPayment = await prisma.payment.create({
            data: {
              receiptNumber,
              invoiceId,
              customerId,
              amount: paidAmount,
              paymentMode: n.paymentMode,
              paymentInputSource: n.paymentInputSource,
              receivedDate,
              status: 'RECORDED',
              recordedById: actorUserId || undefined,
            },
          });
          paymentId = createdPayment.id;
          result.paymentsCreated++;
        }
      }

      // 8. Follow-Up
      if (followUpDt && fallbackAssigneeId) {
        await prisma.followUp.create({
          data: {
            customerId,
            leadId: lead.id,
            assignedToId: fallbackAssigneeId,
            scheduledAt: followUpDt,
            followUpType: 'CALL',
            notes: n.customerRemark || `Policy renewal / follow-up (${n.productName})`,
            status: followUpDt.getTime() < Date.now() ? 'COMPLETED' : 'PENDING',
          },
        });
      }

      result.outcomes.push({
        rowNumber: item.rowNumber,
        status: 'IMPORTED',
        errorMessage: n.warnings.length ? n.warnings.join('; ') : null,
        createdEntityIds: {
          customerId,
          leadId: lead.id,
          policyId,
          invoiceId,
          paymentId,
          assetId,
        },
      });
      result.importedRows++;
    } catch (err: any) {
      result.errorRows++;
      result.outcomes.push({
        rowNumber: item.rowNumber,
        status: 'ERROR',
        errorMessage: err?.message || 'Import execution error',
        createdEntityIds: null,
      });
    }
  }

  await seq.flush();
  return result;
}
