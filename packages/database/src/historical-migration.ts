import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { nextSequenceNumber } from './index.js';
import {
  buildRenewalMilestoneDates,
  cleanExcelText,
  computeNextReminderDate,
  encryptSensitiveValue,
  evaluateTermStatus,
  formatMaskedPanAndDob,
  getBusinessDateUtc,
  isPolicyCoveringIncidentDate,
  normalizeProviderNameAndCode,
  mapLegacyProductToCategoryCode,
  normalizeIndianPhone,
  normalizeVehicleNumber,
  parseExcelDate,
  parseExcelMoney,
  type ReminderRuleConfig,
} from '@ivy/utilities';

const require = createRequire(import.meta.url);

function loadXlsx() {
  const candidates = [
    path.resolve(process.cwd(), 'apps/api/node_modules/xlsx'),
    path.resolve(process.cwd(), '../../apps/api/node_modules/xlsx'),
    'xlsx',
  ];
  for (const p of candidates) {
    try {
      return require(p);
    } catch {
      // try next
    }
  }
  throw new Error('xlsx package not found in workspace');
}

export type MigrationMode = 'profile' | 'dry-run' | 'apply' | 'verify' | 'rollback';

export interface HistoricalMigrationOptions {
  prisma: PrismaClient;
  organizationId: string;
  masterPath: string;
  followupPath: string;
  mode: MigrationMode;
  asOfDate?: string; // YYYY-MM-DD, defaults to 2026-12-24
  timezone?: string; // defaults to Asia/Kolkata
  actorUserId?: string | null;
  runCode?: string;
  wipeBeforeApply?: boolean;
}

export interface SheetControlCounts {
  sheetName: string;
  sourceFile: string;
  totalPopulatedRows: number;
  accountedBusiness: number;
  partial: number;
  held: number;
  structural: number;
  controlBalanced: boolean;
}

export interface HistoricalMigrationReport {
  runCode: string;
  mode: MigrationMode;
  asOfDate: string;
  timezone: string;
  sourceManifest: Array<{ fileName: string; sizeBytes: number; sha256: string; sheets: string[] }>;
  sheetAccounting: SheetControlCounts[];
  totals: {
    allPopulatedRows: number;
    accountedBusiness: number;
    partial: number;
    held: number;
    structural: number;
    customersCreated: number;
    customersMatched: number;
    policiesCreated: number;
    endorsementsCreated: number;
    invoicesCreated: number;
    paymentsCreated: number;
    renewalCasesCreated: number;
    confirmedSuccessorsLinked: number;
    possibleSuccessorsFlagged: number;
    pendingVerificationCases: number;
    claimsImported: number;
    payoutVouchersImported: number;
    followUpsRecorded: number;
    reviewQueueItemsCreated: number;
    historicalExpiredAlertsSuppressed: number;
    liveExpiredAlertsRetained: number;
  };
  financialReconciliation: {
    masterNetPremiumTotal: number;
    masterGstTotal: number;
    masterPolicyAmountTotal: number;
    masterDocChargesTotal: number;
    masterRiskChargesTotal: number;
    masterInvoiceTotal: number;
    opMinusQVariancesOver1Rs: number;
    qrsMinusTVariancesOver1Rs: number;
    zeroInvoiceDirectPaymentRows: number;
    claimAmountTotal: number;
    claimCreditedTotal: number;
    payoutGrossTotal: number;
    payoutTdsTotal: number;
    payoutPaidTotal: number;
  };
  durationMs: number;
}

function sha256File(filePath: string): { sizeBytes: number; sha256: string } {
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { sizeBytes: buf.length, sha256 };
}

function maskName(name: string): string {
  const s = name.trim();
  if (!s) return '***';
  const parts = s.split(/\s+/);
  return parts.map((p) => (p.length <= 2 ? `${p[0]}*` : `${p.slice(0, 2)}${'*'.repeat(Math.min(4, p.length - 2))}`)).join(' ');
}

function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.length < 4) return '******';
  return `******${d.slice(-4)}`;
}

function maskPolicyNo(pol: string): string {
  const s = pol.trim();
  if (s.length <= 4) return '****';
  return `****${s.slice(-4)}`;
}

function normalizeCustomerNameStrict(name: string): string {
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

function extractPhonesFromCell(raw: unknown): string[] {
  const str = cleanExcelText(raw);
  if (!str) return [];
  const matches = str.match(/(?:\+?91[\s-]*)?([6-9]\d{9})\b/g) || [];
  const out: string[] = [];
  for (const m of matches) {
    const norm = normalizeIndianPhone(m);
    if (norm && !out.includes(norm)) out.push(norm);
  }
  if (out.length === 0) {
    const digits = str.replace(/\D/g, '');
    if (digits.length === 10 && /^[6-9]/.test(digits)) {
      out.push(normalizeIndianPhone(digits));
    }
  }
  return out;
}

function parseSafeClaimMoney(raw: unknown): { amount: number; multiValueWarning: string | null } {
  if (typeof raw === 'number') {
    return { amount: Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0, multiValueWarning: null };
  }
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '--' || s.toUpperCase() === 'NA') return { amount: 0, multiValueWarning: null };
  if (/[\r\n]/.test(s) || /\d\s+\d/.test(s)) {
    return { amount: 0, multiValueWarning: `Multi-value/newline money cell held for review: ${s.slice(0, 60)}` };
  }
  return { amount: parseExcelMoney(s), multiValueWarning: null };
}

function isPrecisionLostNumericPolicy(rawVal: unknown, formattedText?: string): boolean {
  if (typeof rawVal === 'number') {
    if (rawVal >= 1e14 && rawVal % 10 === 0) return true;
    const s = String(Math.trunc(rawVal));
    if (s.length >= 10 && /0{5,}$/.test(s)) return true;
  }
  if (formattedText && /e\+\d+/i.test(formattedText)) return true;
  return false;
}

function parseMasterDateSafe(cell: { v?: unknown; w?: string; t?: string } | undefined): {
  iso: string | null;
  raw: string | null;
  invalidReason: string | null;
} {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') {
    return { iso: null, raw: null, invalidReason: null };
  }
  const rawStr = cell.w ? String(cell.w).trim() : String(cell.v).trim();
  if (!rawStr || rawStr === '-' || rawStr === '--' || rawStr.toUpperCase() === 'NA') {
    return { iso: null, raw: rawStr || null, invalidReason: null };
  }
  if (cell.t === 'e' || rawStr.startsWith('#')) {
    return { iso: null, raw: rawStr, invalidReason: `Formula/date error: ${rawStr}` };
  }
  if (typeof cell.v === 'number' && (cell.v < 1000 || cell.v > 100000)) {
    return { iso: null, raw: rawStr, invalidReason: `Numeric value out of Excel date serial range: ${cell.v}` };
  }
  const parsed = parseExcelDate(cell.v);
  if (!parsed) {
    return { iso: null, raw: rawStr, invalidReason: `Unparseable or impossible date: ${rawStr}` };
  }
  const yr = Number(parsed.slice(0, 4));
  if (yr < 1920 || yr > 2040) {
    return { iso: null, raw: rawStr, invalidReason: `Year out of valid range: ${parsed}` };
  }
  return { iso: parsed, raw: rawStr, invalidReason: null };
}

function classifyMasterTermType(productName: string, netPremium: number, colAF: string): string {
  const up = productName.toUpperCase();
  const af = colAF.toUpperCase();
  if (up.includes('ENDORSEMENT') || af.includes('ENDORSEMENT')) return 'ENDORSEMENT';
  if (up.includes('CANCEL') || af.includes('CANCEL')) return 'CANCELLATION';
  if (up.includes('EXTEN') || af.includes('EXTEN')) return 'EXTENSION';
  if (netPremium < 0) return 'ENDORSEMENT';
  if (af === 'RENEWAL') return 'RENEWAL';
  return 'NEW';
}

function isProductEligibleForRenewal(productName: string, categoryCode: string): { eligible: boolean; reason?: string } {
  const up = productName.toUpperCase();
  const isMotorCar = categoryCode === 'CAR' || /\b(PVT|PRIVATE)\s*-?\s*CAR\b/.test(up);
  if (
    /\bEAR\b/.test(up) ||
    up.includes('ERECTION ALL RISK') ||
    up.includes('CONTRACTOR') ||
    (!isMotorCar && /\bCAR\b/.test(up))
  ) {
    return { eligible: false, reason: 'Project/erection policy (EAR/CAR) — review renewal eligibility' };
  }
  if (/\bWC\b/.test(up) || up.includes('WORKMEN') || up.includes('WORKMAN')) {
    return { eligible: false, reason: 'Workmen Compensation (WC) — verify project/annual renewal eligibility' };
  }
  if (categoryCode === 'TRAVEL' || /\bTRAVEL\b/.test(up)) {
    return { eligible: false, reason: 'Trip/Travel cover — non-auto-renewing unless annual multi-trip' };
  }
  return { eligible: true };
}

function buildWorksheetRows(sheet: any, sheetName: string) {
  const XLSX = loadXlsx();
  const ref = sheet['!ref'];
  if (!ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const rowsMeta = sheet['!rows'] || [];
  const colsMeta = sheet['!cols'] || [];
  const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = sheet['!merges'] || [];

  // Map merged non-anchor cells to their anchor coordinates without multiplying amounts
  const mergedNonAnchor = new Set<string>();
  const mergeAnchorValue = new Map<string, any>();
  for (const m of merges) {
    const anchorCell = sheet[XLSX.utils.encode_cell(m.s)];
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        if (r === m.s.r && c === m.s.c) continue;
        const addr = XLSX.utils.encode_cell({ r, c });
        mergedNonAnchor.add(addr);
        if (anchorCell) mergeAnchorValue.set(addr, anchorCell);
      }
    }
  }

  const out: Array<{
    rowNumber: number;
    isHiddenRow: boolean;
    cells: Record<string, { v: unknown; w?: string; f?: string; t?: string; isHiddenCol: boolean; mergedFromAnchor?: boolean }>;
  }> = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: Record<string, any> = {};
    let hasPopulated = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const rawCell = sheet[addr];
      const colLetter = XLSX.utils.encode_col(c);
      const isHiddenCol = Boolean(colsMeta[c]?.hidden);
      if (rawCell && rawCell.v !== undefined && rawCell.v !== null && String(rawCell.v).trim() !== '') {
        hasPopulated = true;
        cells[colLetter] = {
          v: rawCell.v,
          w: rawCell.w,
          f: rawCell.f,
          t: rawCell.t,
          isHiddenCol,
        };
      } else if (mergedNonAnchor.has(addr)) {
        const anchor = mergeAnchorValue.get(addr);
        if (anchor && anchor.v !== undefined && anchor.v !== null && String(anchor.v).trim() !== '') {
          cells[colLetter] = {
            v: anchor.v,
            w: anchor.w,
            t: anchor.t,
            isHiddenCol,
            mergedFromAnchor: true,
          };
        }
      }
    }
    if (hasPopulated) {
      out.push({
        rowNumber: r + 1,
        isHiddenRow: Boolean(rowsMeta[r]?.hidden),
        cells,
      });
    }
  }
  return out;
}

class SeqAlloc {
  private readonly map = new Map<string, number>();
  private readonly year = '2026';
  constructor(private readonly prisma: PrismaClient, private readonly orgId: string) {}
  async preload(prefixes: string[]) {
    const existing = await this.prisma.sequenceCounter.findMany({
      where: { organizationId: this.orgId, prefix: { in: prefixes }, fiscalYear: this.year },
    });
    for (const r of existing) this.map.set(r.prefix, r.currentValue);
  }
  next(prefix: string, pad = 6): string {
    const v = (this.map.get(prefix) ?? 0) + 1;
    this.map.set(prefix, v);
    return `${prefix}-${this.year}-${String(v).padStart(pad, '0')}`;
  }
  async flush() {
    for (const [prefix, currentValue] of this.map.entries()) {
      await this.prisma.sequenceCounter.upsert({
        where: { organizationId_prefix_fiscalYear: { organizationId: this.orgId, prefix, fiscalYear: this.year } },
        create: { organizationId: this.orgId, prefix, fiscalYear: this.year, currentValue },
        update: { currentValue },
      });
    }
  }
}

export async function rollbackHistoricalMigrationRun(
  prisma: PrismaClient,
  organizationId: string,
  runCode: string,
): Promise<{ rolledBack: boolean; deletedLinks: number }> {
  const run = await prisma.migrationRun.findFirst({
    where: { organizationId, runCode },
  });
  if (!run) throw new Error(`MigrationRun not found: ${runCode}`);
  if (run.status === 'ROLLED_BACK') return { rolledBack: true, deletedLinks: 0 };

  const links = await prisma.sourceEvidenceLink.findMany({
    where: { sourceRecord: { migrationRunId: run.id } },
    select: { entityType: true, entityId: true },
  });

  const idsByType = new Map<string, string[]>();
  for (const l of links) {
    const arr = idsByType.get(l.entityType) || [];
    arr.push(l.entityId);
    idsByType.set(l.entityType, arr);
  }

  await prisma.$transaction(async (tx) => {
    const del = async (type: string, fn: (ids: string[]) => Promise<any>) => {
      const ids = Array.from(new Set(idsByType.get(type) || []));
      if (ids.length > 0) await fn(ids);
    };

    await del('WorkTask', (ids) => tx.workTask.deleteMany({ where: { id: { in: ids } } }));
    await del('FollowUp', (ids) => tx.followUp.deleteMany({ where: { id: { in: ids } } }));
    await del('Claim', (ids) => tx.claim.deleteMany({ where: { id: { in: ids } } }));
    await del('AgentPayoutVoucher', (ids) => tx.agentPayoutVoucher.deleteMany({ where: { id: { in: ids } } }));
    await del('Payment', (ids) => tx.payment.deleteMany({ where: { id: { in: ids } } }));
    await del('Invoice', (ids) => tx.invoice.deleteMany({ where: { id: { in: ids } } }));
    await del('RenewalCase', (ids) => tx.renewalCase.deleteMany({ where: { id: { in: ids } } }));
    await del('PolicyEndorsement', (ids) => tx.policyEndorsement.deleteMany({ where: { id: { in: ids } } }));
    await del('Policy', (ids) => tx.policy.deleteMany({ where: { id: { in: ids } } }));
    await del('InsuredAsset', (ids) => tx.insuredAsset.deleteMany({ where: { id: { in: ids } } }));
    await del('Customer', (ids) => tx.customer.deleteMany({ where: { id: { in: ids } } }));
    await del('ReferralAgent', (ids) => tx.referralAgent.deleteMany({ where: { id: { in: ids } } }));

    await tx.reviewQueueItem.deleteMany({ where: { migrationRunId: run.id } });
    await tx.migrationRun.update({
      where: { id: run.id },
      data: { status: 'ROLLED_BACK', rolledBackAt: new Date() },
    });
  }, { timeout: 120000 });

  return { rolledBack: true, deletedLinks: links.length };
}

export async function runHistoricalMigration(
  opts: HistoricalMigrationOptions,
): Promise<HistoricalMigrationReport> {
  const startedMs = Date.now();
  const {
    prisma,
    organizationId,
    masterPath,
    followupPath,
    mode,
    asOfDate: asOfStr = '2026-12-24',
    timezone = 'Asia/Kolkata',
    actorUserId = null,
    wipeBeforeApply = false,
  } = opts;

  if (mode === 'rollback') {
    if (!opts.runCode) throw new Error('runCode is required for rollback');
    await rollbackHistoricalMigrationRun(prisma, organizationId, opts.runCode);
  }

  if (!fs.existsSync(masterPath)) throw new Error(`Master workbook not found: ${masterPath}`);
  if (!fs.existsSync(followupPath)) throw new Error(`Followup workbook not found: ${followupPath}`);

  const XLSX = loadXlsx();
  const asOfDate = getBusinessDateUtc(asOfStr, timezone);
  const runCode = opts.runCode || `MIG-${asOfStr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const masterDigest = sha256File(masterPath);
  const followupDigest = sha256File(followupPath);

  const wbMaster = XLSX.readFile(masterPath, { cellFormula: true, cellNF: true, cellDates: false });
  const wbFollowup = XLSX.readFile(followupPath, { cellFormula: true, cellNF: true, cellDates: false });

  const sourceManifest = [
    { fileName: path.basename(masterPath), ...masterDigest, sheets: wbMaster.SheetNames },
    { fileName: path.basename(followupPath), ...followupDigest, sheets: wbFollowup.SheetNames },
  ];

  // Read existing reminder rule configuration (Org setting -> Category rules)
  const orgReminderSetting = await prisma.organizationSetting.findUnique({
    where: { organizationId_key: { organizationId, key: 'RENEWAL_REMINDER_DAYS' } },
  });
  let orgConfiguredRule: ReminderRuleConfig | null = null;
  if (orgReminderSetting && orgReminderSetting.value && typeof orgReminderSetting.value === 'object') {
    const v = orgReminderSetting.value as any;
    orgConfiguredRule = {
      enabled: v.enabled !== false,
      daysBeforeExpiry: v.daysBeforeExpiry ?? null,
      sourceLabel: 'OrganizationSetting(RENEWAL_REMINDER_DAYS)',
    };
  }

  const masterRowsBySheet = new Map<string, ReturnType<typeof buildWorksheetRows>>();
  for (const s of wbMaster.SheetNames) {
    masterRowsBySheet.set(s, buildWorksheetRows(wbMaster.Sheets[s], s));
  }
  const followupRowsBySheet = new Map<string, ReturnType<typeof buildWorksheetRows>>();
  for (const s of wbFollowup.SheetNames) {
    followupRowsBySheet.set(s, buildWorksheetRows(wbFollowup.Sheets[s], s));
  }

  const isWriteMode = mode === 'apply';
  if (isWriteMode && wipeBeforeApply) {
    const { wipeDummyBusinessData } = await import('./excel-importer.js');
    await wipeDummyBusinessData(prisma, organizationId);
    await prisma.workTask.deleteMany({
      where: {
        OR: [
          { idempotencyKey: { startsWith: 'TASK:REN:' } },
          { idempotencyKey: { startsWith: 'VERIFY:' } },
        ],
      },
    });
    await prisma.sequenceCounter.deleteMany({ where: { organizationId } });
    await prisma.agentPayoutAllocation.deleteMany({});
    await prisma.agentPayoutVoucher.deleteMany({ where: { organizationId } });
    await prisma.reviewQueueItem.deleteMany({ where: { organizationId } });
    await prisma.sourceEvidenceLink.deleteMany({});
    await prisma.sourceRecord.deleteMany({ where: { organizationId } });
    await prisma.migrationRun.deleteMany({ where: { organizationId } });
  }

  const configDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ asOfStr, timezone, orgConfiguredRule }))
    .digest('hex')
    .slice(0, 16);

  let migrationRunId = 'DRY-RUN';
  if (mode === 'dry-run' || mode === 'apply') {
    const run = await prisma.migrationRun.create({
      data: {
        organizationId,
        runCode,
        mode: mode.toUpperCase(),
        status: 'RUNNING',
        asOfDate,
        timezone,
        parserVersion: '2.0.0',
        schemaVersion: '20261224064345',
        configDigest,
        sourceManifest: sourceManifest as any,
      },
    });
    migrationRunId = run.id;
  }

  const totals: HistoricalMigrationReport['totals'] = {
    allPopulatedRows: 0,
    accountedBusiness: 0,
    partial: 0,
    held: 0,
    structural: 0,
    customersCreated: 0,
    customersMatched: 0,
    policiesCreated: 0,
    endorsementsCreated: 0,
    invoicesCreated: 0,
    paymentsCreated: 0,
    renewalCasesCreated: 0,
    confirmedSuccessorsLinked: 0,
    possibleSuccessorsFlagged: 0,
    pendingVerificationCases: 0,
    claimsImported: 0,
    payoutVouchersImported: 0,
    followUpsRecorded: 0,
    reviewQueueItemsCreated: 0,
    historicalExpiredAlertsSuppressed: 0,
    liveExpiredAlertsRetained: 0,
  };

  const financialReconciliation: HistoricalMigrationReport['financialReconciliation'] = {
    masterNetPremiumTotal: 0,
    masterGstTotal: 0,
    masterPolicyAmountTotal: 0,
    masterDocChargesTotal: 0,
    masterRiskChargesTotal: 0,
    masterInvoiceTotal: 0,
    opMinusQVariancesOver1Rs: 0,
    qrsMinusTVariancesOver1Rs: 0,
    zeroInvoiceDirectPaymentRows: 0,
    claimAmountTotal: 0,
    claimCreditedTotal: 0,
    payoutGrossTotal: 0,
    payoutTdsTotal: 0,
    payoutPaidTotal: 0,
  };

  const sheetAccounting: SheetControlCounts[] = [];
  const pendingSourceRecords: Array<any> = [];
  const pendingEvidenceLinks: Array<{ sourceKey: string; entityType: string; entityId: string; factType: string; ruleApplied?: string; confidence?: string }> = [];
  const pendingReviewItems: Array<any> = [];

  const queueSourceRecord = (rec: {
    sourceFile: string;
    sourceSha256: string;
    sheetName: string;
    sectionName?: string | null;
    rowNumber: number;
    isHiddenRow: boolean;
    rawPayload: any;
    normalizedPayload?: any;
    disposition: 'ACCOUNTED_BUSINESS' | 'PARTIAL' | 'HELD' | 'STRUCTURAL';
    dispositionReason: string;
  }) => {
    const key = `${rec.sourceFile}:${rec.sheetName}:${rec.rowNumber}`;
    if (mode === 'dry-run' || mode === 'apply') {
      pendingSourceRecords.push({ ...rec, _key: key });
    }
    return key;
  };

  const queueReview = (item: {
    sourceKey?: string;
    category: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    maskedSummary: string;
    sourceLocator: string;
    candidates?: any;
    affectedModules: string[];
    recommendedAction: string;
  }) => {
    totals.reviewQueueItemsCreated++;
    if (mode === 'dry-run' || mode === 'apply') {
      pendingReviewItems.push(item);
    }
  };

  // Preload DB caches
  const [categories, providers, agents, existingCustomers, existingPolicies] = await Promise.all([
    prisma.insuranceCategory.findMany(),
    prisma.insuranceProvider.findMany({ where: { organizationId } }),
    prisma.referralAgent.findMany({ where: { organizationId } }),
    prisma.customer.findMany({
      where: { organizationId, mergedIntoId: null },
      include: { contacts: true },
    }),
    prisma.policy.findMany({
      where: { organizationId },
      include: { renewalCase: true, asset: true },
    }),
  ]);

  const categoryByCode = new Map(categories.map((c) => [c.code.toUpperCase(), c]));
  const providerByCode = new Map(providers.map((p) => [p.providerCode.toUpperCase(), p.id]));
  const agentByName = new Map(agents.map((a) => [a.fullName.trim().toUpperCase(), a.id]));

  const customerByPanHash = new Map<string, { id: string; canonicalName: string }>();
  const customersByNormName = new Map<string, Array<{ id: string; panHash: string | null; phones: Set<string>; emails: Set<string> }>>();
  for (const c of existingCustomers) {
    const cn = normalizeCustomerNameStrict(c.fullName);
    if (c.panHash) customerByPanHash.set(c.panHash, { id: c.id, canonicalName: cn });
    const phones = new Set<string>(c.contacts.map((ct) => ct.phoneNormalized).filter(Boolean));
    const emails = new Set<string>(c.contacts.map((ct) => (ct.email || '').toLowerCase()).filter(Boolean));
    const arr = customersByNormName.get(cn) || [];
    arr.push({ id: c.id, panHash: c.panHash, phones, emails });
    customersByNormName.set(cn, arr);
  }

  const usedPolicyNumbers = new Set(existingPolicies.map((p) => p.policyNumber));
  const usedInvoiceNumbers = new Set<string>();
  const assetByCustomerAndReg = new Map<string, string>();
  const seq = new SeqAlloc(prisma, organizationId);
  if (isWriteMode) {
    await seq.preload(['IVY-CUST', 'IVY-LEAD', 'AST', 'AGT', 'POL', 'INV', 'RCPT', 'REN', 'IVY-CLM', 'END']);
  }

  const encKey = (process.env.ENCRYPTION_MASTER_KEY_V1 || '').trim();
  const encVer = process.env.ENCRYPTION_ACTIVE_KEY_VERSION || 'v1';
  const canEncrypt = /^[0-9a-fA-F]{64}$/.test(encKey);
  const maybeEncrypt = (val: string | null) =>
    val && canEncrypt ? (encryptSensitiveValue(val, encKey, encVer) as any) : undefined;

  let fallbackUserId = actorUserId;
  if (!fallbackUserId) {
    const u = await prisma.user.findFirst({ where: { organizationId }, select: { id: true } });
    fallbackUserId = u?.id || null;
  }
  let defaultProviderId = providers[0]?.id;
  if (!defaultProviderId && isWriteMode) {
    const p = await prisma.insuranceProvider.upsert({
      where: { providerCode: 'GENERAL_INSURER' },
      create: {
        organizationId,
        providerCode: 'GENERAL_INSURER',
        name: 'General Insurance Provider',
        integrationMode: 'MANUAL',
        supportedCategories: ['CAR', 'FIRE', 'HEALTH', 'BUSINESS'],
      },
      update: {},
    });
    defaultProviderId = p.id;
  }

  // Track imported policies in memory for global renewal chain reconstruction
  interface PolicyNode {
    id: string;
    sourceKey: string;
    rowNumber: number;
    customerId: string;
    customerCanonical: string;
    providerId: string;
    categoryCode: string;
    productName: string;
    vehicleNorm: string | null;
    policyNumberRaw: string | null;
    policyNumberStored: string;
    termType: string;
    startDate: Date | null;
    expiryDate: Date | null;
    isEligibleForRenewal: boolean;
    renewalCaseId: string | null;
    recordedNextFollowUp: Date | null;
    previousPolicyId: string | null;
    renewalOutcome: string;
    successorLinkConfidence: string;
  }
  const importedPolicyNodes: PolicyNode[] = [];

  // =========================================================================
  // 1. PROCESS MASTER: "Customer Sheet "
  // =========================================================================
  const masterCustomerSheetName = wbMaster.SheetNames.find((s: string) => s.trim().toLowerCase() === 'customer sheet') || wbMaster.SheetNames[0];
  const masterRows = masterRowsBySheet.get(masterCustomerSheetName) || [];
  const csCounts: SheetControlCounts = {
    sheetName: masterCustomerSheetName,
    sourceFile: path.basename(masterPath),
    totalPopulatedRows: masterRows.length,
    accountedBusiness: 0,
    partial: 0,
    held: 0,
    structural: 0,
    controlBalanced: false,
  };

  for (const row of masterRows) {
    const c = row.cells;
    const rawName = cleanExcelText(c['F']?.v);
    const rawPolNo = cleanExcelText(c['N']?.v);
    const rawNet = parseExcelMoney(c['O']?.v);
    const rawGst = parseExcelMoney(c['P']?.v);
    const rawQ = parseExcelMoney(c['Q']?.v);
    const rawR = parseExcelMoney(c['R']?.v);
    const rawS = parseExcelMoney(c['S']?.v);
    const rawT = parseExcelMoney(c['T']?.v);

    // Detect header or stray template rows (e.g. row 1, row 10646, row 11647)
    const isHeader = row.rowNumber === 1 || (cleanExcelText(c['A']?.v).toLowerCase() === 'no' && rawName.toLowerCase().includes('insured'));
    const isStrayTemplate = !rawName && !rawPolNo && rawNet === 0 && rawQ === 0 && rawT === 0;
    if (isHeader || isStrayTemplate) {
      csCounts.structural++;
      queueSourceRecord({
        sourceFile: path.basename(masterPath),
        sourceSha256: masterDigest.sha256,
        sheetName: masterCustomerSheetName,
        sectionName: isHeader ? 'HEADER' : 'TEMPLATE_OR_EMPTY',
        rowNumber: row.rowNumber,
        isHiddenRow: row.isHiddenRow,
        rawPayload: c,
        disposition: 'STRUCTURAL',
        dispositionReason: isHeader ? 'Header row' : 'Stray template/formatting row without insured or policy',
      });
      continue;
    }

    if (!rawName) {
      csCounts.held++;
      const sKey = queueSourceRecord({
        sourceFile: path.basename(masterPath),
        sourceSha256: masterDigest.sha256,
        sheetName: masterCustomerSheetName,
        rowNumber: row.rowNumber,
        isHiddenRow: row.isHiddenRow,
        rawPayload: c,
        disposition: 'HELD',
        dispositionReason: 'Missing insured name',
      });
      queueReview({
        sourceKey: sKey,
        category: 'IDENTITY_CONFLICT',
        severity: 'MEDIUM',
        maskedSummary: `Row ${row.rowNumber} missing insured name`,
        sourceLocator: `${masterCustomerSheetName}!R${row.rowNumber}`,
        affectedModules: ['CUSTOMERS', 'POLICIES'],
        recommendedAction: 'Verify insured name in source sheet before creating customer',
      });
      continue;
    }

    // Parse dates with full error preservation
    const startDtRes = parseMasterDateSafe(c['X']);
    const endDtRes = parseMasterDateSafe(c['Y']);
    const issueDtRes = parseMasterDateSafe(c['AG']);
    const invDtRes = parseMasterDateSafe(c['D']);
    const payDtRes = parseMasterDateSafe(c['V']);
    const fuDtRes = parseMasterDateSafe(c['Z']);
    const dispDtRes = parseMasterDateSafe(c['AF']);
    const dobSelfRes = parseMasterDateSafe(c['AC']);
    const dobSpouseRes = parseMasterDateSafe(c['AD']);

    const dateErrors = [startDtRes, endDtRes, issueDtRes, fuDtRes].filter((d) => d.invalidReason);
    const precisionLost = isPrecisionLostNumericPolicy(c['N']?.v, c['N']?.w);

    // Financial diagnostics (reproduce ₹1 comparison)
    financialReconciliation.masterNetPremiumTotal += rawNet;
    financialReconciliation.masterGstTotal += rawGst;
    financialReconciliation.masterPolicyAmountTotal += rawQ;
    financialReconciliation.masterDocChargesTotal += rawR;
    financialReconciliation.masterRiskChargesTotal += rawS;
    financialReconciliation.masterInvoiceTotal += rawT;

    const opDiff = Math.round((rawNet + rawGst - rawQ) * 100) / 100;
    const qrsDiff = Math.round((rawQ + rawR + rawS - rawT) * 100) / 100;
    if (Math.abs(opDiff) > 1 && (rawNet !== 0 || rawQ !== 0)) {
      financialReconciliation.opMinusQVariancesOver1Rs++;
    }
    if (Math.abs(qrsDiff) > 1 && rawT !== 0) {
      financialReconciliation.qrsMinusTVariancesOver1Rs++;
    }
    if (rawT === 0 && rawQ > 0 && cleanExcelText(c['W']?.v).toUpperCase().includes('DIRECT')) {
      financialReconciliation.zeroInvoiceDirectPaymentRows++;
    }

    const productName = cleanExcelText(c['J']?.v) || 'General Insurance';
    const categoryCode = mapLegacyProductToCategoryCode(productName);
    const providerRaw = cleanExcelText(c['M']?.v);
    const mappedProv = providerRaw ? normalizeProviderNameAndCode(providerRaw) : null;
    const colAF = cleanExcelText(c['AF']?.v);
    const termType = classifyMasterTermType(productName, rawNet, colAF);
    const elig = isProductEligibleForRenewal(productName, categoryCode);

    const hasPartialIssue = dateErrors.length > 0 || precisionLost;
    const disposition = hasPartialIssue ? 'PARTIAL' : 'ACCOUNTED_BUSINESS';
    if (hasPartialIssue) csCounts.partial++;
    else csCounts.accountedBusiness++;

    const sKey = queueSourceRecord({
      sourceFile: path.basename(masterPath),
      sourceSha256: masterDigest.sha256,
      sheetName: masterCustomerSheetName,
      sectionName: termType,
      rowNumber: row.rowNumber,
      isHiddenRow: row.isHiddenRow,
      rawPayload: c,
      normalizedPayload: {
        insuredName: maskName(rawName),
        productName,
        categoryCode,
        termType,
        startDate: startDtRes.iso,
        endDate: endDtRes.iso,
        netPremium: rawNet,
        totalPolicyAmount: rawQ,
        totalInvoiceAmount: rawT,
      },
      disposition,
      dispositionReason: hasPartialIssue
        ? `Imported with review flags: ${[...dateErrors.map((d) => d.invalidReason), precisionLost ? 'Precision-lost numeric policy number' : ''].filter(Boolean).join('; ')}`
        : 'Accounted policy/transaction row',
    });

    if (dateErrors.length > 0) {
      queueReview({
        sourceKey: sKey,
        category: 'INVALID_DATE',
        severity: 'MEDIUM',
        maskedSummary: `${maskName(rawName)}: ${dateErrors.map((d) => d.invalidReason).join('; ')}`,
        sourceLocator: `${masterCustomerSheetName}!R${row.rowNumber}`,
        affectedModules: ['POLICIES', 'RENEWALS'],
        recommendedAction: 'Verify date in original insurer policy PDF',
      });
    }
    if (precisionLost) {
      queueReview({
        sourceKey: sKey,
        category: 'CORRUPTED_ID',
        severity: 'HIGH',
        maskedSummary: `${maskName(rawName)}: Policy number ${maskPolicyNo(rawPolNo)} shows trailing-zero float precision loss`,
        sourceLocator: `${masterCustomerSheetName}!N${row.rowNumber}`,
        affectedModules: ['POLICIES'],
        recommendedAction: 'Restore full policy number from insurer PDF',
      });
    }

    if (!isWriteMode) {
      // Simulate in-memory policy node for profile/dry-run chain reconstruction & matching
      const simStart = startDtRes.iso ? new Date(`${startDtRes.iso}T00:00:00.000Z`) : null;
      const simEnd = endDtRes.iso ? new Date(`${endDtRes.iso}T00:00:00.000Z`) : null;
      const simIssue = issueDtRes.iso ? new Date(`${issueDtRes.iso}T00:00:00.000Z`) : null;
      const effS = simStart || simIssue || (invDtRes.iso ? new Date(`${invDtRes.iso}T00:00:00.000Z`) : asOfDate);
      const effE = simEnd || effS;
      const vehRawSim = cleanExcelText(c['K']?.v) || null;
      importedPolicyNodes.push({
        id: `SIM-POL-${row.rowNumber}`,
        sourceKey: sKey,
        rowNumber: row.rowNumber,
        customerId: `SIM-CUST-${normalizeCustomerNameStrict(rawName)}`,
        customerCanonical: normalizeCustomerNameStrict(rawName),
        providerId: mappedProv?.code || 'GENERAL',
        categoryCode,
        productName,
        vehicleNorm: vehRawSim ? normalizeVehicleNumber(vehRawSim) : null,
        policyNumberRaw: rawPolNo || null,
        policyNumberStored: rawPolNo || `LEGACY-${row.rowNumber}`,
        termType,
        startDate: effS,
        expiryDate: effE,
        isEligibleForRenewal: elig.eligible,
        renewalCaseId: `SIM-REN-${row.rowNumber}`,
        recordedNextFollowUp: fuDtRes.iso ? new Date(`${fuDtRes.iso}T00:00:00.000Z`) : null,
        previousPolicyId: null,
        renewalOutcome: elig.eligible ? 'UNKNOWN' : 'NON_RENEWABLE',
        successorLinkConfidence: 'NONE',
      });
      continue;
    }

    // Resolve Referral Agent
    const refName = cleanExcelText(c['B']?.v);
    let referralAgentId: string | undefined;
    if (refName) {
      const aKey = refName.toUpperCase();
      referralAgentId = agentByName.get(aKey);
      if (!referralAgentId) {
        const createdAgent = await prisma.referralAgent.create({
          data: {
            organizationId,
            agentCode: seq.next('AGT', 5),
            fullName: refName,
            phone: '',
            status: 'ACTIVE',
            notes: 'Imported from Master Customer Sheet',
          },
        });
        referralAgentId = createdAgent.id;
        agentByName.set(aKey, referralAgentId);
      }
    }

    // Resolve Provider
    let providerId = defaultProviderId!;
    if (mappedProv) {
      const pKey = mappedProv.code.toUpperCase();
      if (providerByCode.has(pKey)) {
        providerId = providerByCode.get(pKey)!;
      } else {
        const prov = await prisma.insuranceProvider.upsert({
          where: { providerCode: mappedProv.code },
          create: {
            organizationId,
            providerCode: mappedProv.code,
            name: mappedProv.name,
            integrationMode: 'MANUAL',
            supportedCategories: [categoryCode],
          },
          update: {},
        });
        providerId = prov.id;
        providerByCode.set(pKey, providerId);
      }
    }

    // Strict Customer Identity Resolution (PAN -> exact canonical name with no PAN conflict)
    const rawPan = cleanExcelText(c['E']?.v).toUpperCase().replace(/\s+/g, '');
    const panValid = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(rawPan);
    const { panMasked, panHash, dobSelfMasked } = formatMaskedPanAndDob(panValid ? rawPan : null, dobSelfRes.iso);
    const canonicalName = normalizeCustomerNameStrict(rawName);
    const phones = extractPhonesFromCell(c['H']?.v);
    const primaryPhone = phones[0] || '';
    const email = cleanExcelText(c['I']?.v) || null;
    const address = cleanExcelText(c['G']?.v) || null;

    let customerId: string | undefined;
    if (panHash && customerByPanHash.has(panHash)) {
      const match = customerByPanHash.get(panHash)!;
      customerId = match.id;
    } else {
      const nameCandidates = customersByNormName.get(canonicalName) || [];
      if (nameCandidates.length === 1) {
        const cand = nameCandidates[0];
        if (panHash && cand.panHash && panHash !== cand.panHash) {
          queueReview({
            sourceKey: sKey,
            category: 'IDENTITY_CONFLICT',
            severity: 'HIGH',
            maskedSummary: `${maskName(rawName)} matched name but PAN differs — kept separate`,
            sourceLocator: `${masterCustomerSheetName}!R${row.rowNumber}`,
            affectedModules: ['CUSTOMERS'],
            recommendedAction: 'Confirm if separate legal entity or PAN correction',
          });
        } else {
          customerId = cand.id;
        }
      } else if (nameCandidates.length > 1) {
        const phoneMatch = nameCandidates.find((cand) => phones.some((ph) => cand.phones.has(ph)));
        if (phoneMatch) customerId = phoneMatch.id;
      }
    }

    if (customerId) {
      totals.customersMatched++;
    } else {
      const createdCust = await prisma.customer.create({
        data: {
          organizationId,
          referralAgentId,
          customerCode: seq.next('IVY-CUST'),
          fullName: rawName,
          panEncrypted: maybeEncrypt(panValid ? rawPan : null),
          panMasked,
          panHash,
          dobSelfEncrypted: maybeEncrypt(dobSelfRes.iso),
          dobSelfMasked,
          consentMessaging: false, // No imported field establishes consent to send messages
          remarks: cleanExcelText(c['AB']?.v) || null,
          contacts: primaryPhone || email
            ? {
                create: [
                  {
                    label: 'PRIMARY',
                    phone: primaryPhone,
                    phoneNormalized: primaryPhone,
                    email,
                    isPrimary: true,
                  },
                  ...phones.slice(1).map((alt) => ({
                    label: 'ALTERNATE',
                    phone: alt,
                    phoneNormalized: alt,
                    email: null,
                    isPrimary: false,
                  })),
                ],
              }
            : undefined,
          addresses: address ? { create: { label: 'PRIMARY', line1: address, isPrimary: true } } : undefined,
        },
      });
      customerId = createdCust.id;
      totals.customersCreated++;
      if (panHash) customerByPanHash.set(panHash, { id: customerId, canonicalName });
      const arr = customersByNormName.get(canonicalName) || [];
      arr.push({ id: customerId, panHash: panHash || null, phones: new Set(phones), emails: new Set(email ? [email.toLowerCase()] : []) });
      customersByNormName.set(canonicalName, arr);
      pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'Customer', entityId: customerId, factType: 'CUSTOMER_PROFILE', ruleApplied: panHash ? 'PAN_KEY' : 'NAME_CREATE' });
    }

    // Insured Asset (Vehicle)
    const vehRaw = cleanExcelText(c['K']?.v) || null;
    const vehNorm = vehRaw ? normalizeVehicleNumber(vehRaw) : null;
    let assetId: string | undefined;
    if (vehNorm) {
      const aKey = `${customerId}:${vehNorm}`;
      assetId = assetByCustomerAndReg.get(aKey);
      if (!assetId) {
        const createdAsset = await prisma.insuredAsset.create({
          data: {
            assetCode: seq.next('AST'),
            customerId,
            assetType: 'VEHICLE',
            displayName: vehRaw!,
            registrationNumber: vehRaw,
            registrationNumberNorm: vehNorm,
          },
        });
        assetId = createdAsset.id;
        assetByCustomerAndReg.set(aKey, assetId);
        pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'InsuredAsset', entityId: assetId, factType: 'INSURED_RISK' });
      }
    }

    // Policy / Endorsement
    const startDate = startDtRes.iso ? new Date(`${startDtRes.iso}T00:00:00.000Z`) : null;
    const expiryDate = endDtRes.iso ? new Date(`${endDtRes.iso}T00:00:00.000Z`) : null;
    const issueDate = issueDtRes.iso ? new Date(`${issueDtRes.iso}T00:00:00.000Z`) : null;
    const cat = categoryByCode.get(categoryCode.toUpperCase());

    let storedPolicyNo = rawPolNo || `LEGACY-${row.rowNumber}`;
    if (usedPolicyNumbers.has(storedPolicyNo)) {
      storedPolicyNo = `${storedPolicyNo}-R${row.rowNumber}`;
    }
    usedPolicyNumbers.add(storedPolicyNo);

    const effStart = startDate || issueDate || (invDtRes.iso ? new Date(`${invDtRes.iso}T00:00:00.000Z`) : asOfDate);
    const effEnd = expiryDate || effStart;
    const initialEval = evaluateTermStatus(
      {
        status: termType === 'CANCELLATION' ? 'CANCELLED' : 'ISSUED',
        startDate: effStart,
        expiryDate: effEnd,
        isEligibleForRenewal: elig.eligible,
      },
      asOfDate,
      timezone,
    );

    const createdPolicy = await prisma.policy.create({
      data: {
        policyRefCode: seq.next('POL'),
        organizationId,
        customerId,
        providerId,
        categoryId: cat?.id,
        assetId,
        policyNumber: storedPolicyNo,
        status: initialEval.coverageStatus === 'CANCELLED' ? 'CANCELLED' : initialEval.coverageStatus === 'ENDED' ? 'EXPIRED' : 'ACTIVE',
        termType,
        renewalOutcome: elig.eligible ? 'UNKNOWN' : 'NON_RENEWABLE',
        isEligibleForRenewal: elig.eligible,
        issueDate,
        startDate: effStart,
        expiryDate: effEnd,
        legacyPolicyDate: startDtRes.raw,
        netPremium: rawNet,
        insurerTaxAmount: rawGst,
        totalPolicyAmount: rawQ,
        confirmationStatus: cleanExcelText(c['AA']?.v) || null,
        paymentReconciliationStatus: payDtRes.iso || cleanExcelText(c['W']?.v) ? 'RECONCILED' : 'PENDING',
        remarks: [productName, cleanExcelText(c['AB']?.v)].filter(Boolean).join(' | ') || null,
      },
    });
    totals.policiesCreated++;
    pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'Policy', entityId: createdPolicy.id, factType: 'POLICY_TERM' });

    // RenewalCase only for eligible non-endorsement terms
    let renewalCaseId: string | null = null;
    if (termType !== 'ENDORSEMENT' && termType !== 'CANCELLATION') {
      const fuDate = fuDtRes.iso ? new Date(`${fuDtRes.iso}T00:00:00.000Z`) : null;
      const catRuleRaw = cat?.renewalRules as any;
      const catRule: ReminderRuleConfig | null =
        orgConfiguredRule ||
        (catRuleRaw?.mandatory45DayReminder === false ? { enabled: false, sourceLabel: `Category(${categoryCode})` } : null);
      const rem = computeNextReminderDate({
        expiryDate: effEnd,
        recordedNextDate: fuDate,
        isEndDateUnreliable: !expiryDate,
        configuredRule: catRule,
        asOfDate,
        timezone,
      });

      const rc = await prisma.renewalCase.create({
        data: {
          renewalNumber: seq.next('REN'),
          policyId: createdPolicy.id,
          customerId,
          assignedToId: fallbackUserId,
          expiryDate: effEnd,
          status: elig.eligible ? 'SCHEDULED' : 'NON_RENEWABLE',
          exclusionReason: elig.eligible ? null : elig.reason,
          reminderSource: rem.reminderSource,
          nextReminderDate: rem.nextReminderDate,
        },
      });
      renewalCaseId = rc.id;
      totals.renewalCasesCreated++;
      pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'RenewalCase', entityId: rc.id, factType: 'RENEWAL_OPPORTUNITY' });
    }

    importedPolicyNodes.push({
      id: createdPolicy.id,
      sourceKey: sKey,
      rowNumber: row.rowNumber,
      customerId,
      customerCanonical: canonicalName,
      providerId,
      categoryCode,
      productName,
      vehicleNorm: vehNorm,
      policyNumberRaw: rawPolNo || null,
      policyNumberStored: storedPolicyNo,
      termType,
      startDate: effStart,
      expiryDate: effEnd,
      isEligibleForRenewal: elig.eligible,
      renewalCaseId,
      recordedNextFollowUp: fuDtRes.iso ? new Date(`${fuDtRes.iso}T00:00:00.000Z`) : null,
      previousPolicyId: null,
      renewalOutcome: elig.eligible ? 'UNKNOWN' : 'NON_RENEWABLE',
      successorLinkConfidence: 'NONE',
    });

    // Invoice & Payment (preserve zero-invoice direct payment diagnostics without inventing ledger entries)
    if (rawT > 0 || rawQ !== 0) {
      let invNo = cleanExcelText(c['C']?.v) || seq.next('INV');
      if (usedInvoiceNumbers.has(invNo)) invNo = `${invNo}-R${row.rowNumber}`;
      usedInvoiceNumbers.add(invNo);
      const invDate = invDtRes.iso ? new Date(`${invDtRes.iso}T00:00:00.000Z`) : effStart;
      const isDirectZeroInv = rawT === 0 && rawQ > 0;
      const inv = await prisma.invoice.create({
        data: {
          organizationId,
          customerId,
          policyId: createdPolicy.id,
          invoiceNumber: invNo,
          status: isDirectZeroInv ? 'DIRECT_TO_INSURER' : payDtRes.iso ? 'PAID' : 'ISSUED',
          invoiceDate: invDate,
          insurerNetPremium: rawNet,
          insurerTaxAmount: rawGst,
          totalInsurerPolicyAmount: rawQ,
          proposalDocCharges: rawR,
          riskAssessmentCharges: rawS,
          companyServiceSubtotal: rawR + rawS,
          totalAmount: rawT,
          paidAmount: payDtRes.iso ? rawT : 0,
          outstandingAmount: payDtRes.iso ? 0 : rawT,
          financialDiagnostic: { opDiff, qrsDiff, isDirectZeroInv },
        },
      });
      totals.invoicesCreated++;
      pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'Invoice', entityId: inv.id, factType: 'INVOICE' });

      if (rawT > 0 && payDtRes.iso) {
        const pay = await prisma.payment.create({
          data: {
            receiptNumber: seq.next('RCPT'),
            invoiceId: inv.id,
            customerId,
            amount: rawT,
            paymentMode: cleanExcelText(c['U']?.v).toUpperCase() || 'ONLINE',
            paymentInputSource: cleanExcelText(c['W']?.v) || null,
            receivedDate: new Date(`${payDtRes.iso}T00:00:00.000Z`),
            status: 'RECONCILED',
          },
        });
        totals.paymentsCreated++;
        pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'Payment', entityId: pay.id, factType: 'PAYMENT' });
      }
    }
  }
  csCounts.controlBalanced =
    csCounts.totalPopulatedRows === csCounts.accountedBusiness + csCounts.partial + csCounts.held + csCounts.structural;
  sheetAccounting.push(csCounts);

  // =========================================================================
  // 2. RECONSTRUCT GLOBAL POLICY CHAINS (STEP 2 & STEP 3)
  // =========================================================================
  // Group by customerId + riskKey (vehicleNorm OR categoryCode+productName)
  const nodesByRisk = new Map<string, PolicyNode[]>();
  for (const node of importedPolicyNodes) {
    if (node.termType === 'ENDORSEMENT' || node.termType === 'CANCELLATION') continue;
    const riskKey = node.vehicleNorm
      ? `${node.customerId}:VEH:${node.vehicleNorm}`
      : `${node.customerId}:CAT:${node.categoryCode}:${node.productName.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    const arr = nodesByRisk.get(riskKey) || [];
    arr.push(node);
    nodesByRisk.set(riskKey, arr);
  }

  for (const [, chain] of nodesByRisk.entries()) {
    chain.sort((a, b) => (a.startDate?.getTime() || 0) - (b.startDate?.getTime() || 0));
    for (let i = 0; i < chain.length - 1; i++) {
      const prev = chain[i];
      const next = chain[i + 1];
      if (!prev.expiryDate || !next.startDate) continue;
      // Same term duplicate check
      if (prev.startDate && next.expiryDate && prev.startDate.getTime() === next.startDate.getTime() && prev.expiryDate.getTime() === next.expiryDate.getTime()) {
        continue;
      }
      const gapDays = Math.round((next.startDate.getTime() - prev.expiryDate.getTime()) / 86400000);
      if (gapDays >= -30 && gapDays <= 45) {
        // CONFIRMED SUCCESSOR
        const isReplaced = prev.providerId !== next.providerId || prev.categoryCode !== next.categoryCode;
        const outcome = isReplaced ? 'REPLACED' : 'RENEWED';
        prev.renewalOutcome = outcome;
        prev.successorLinkConfidence = 'CONFIRMED';
        next.previousPolicyId = prev.id;
        totals.confirmedSuccessorsLinked++;
        if (prev.expiryDate.getTime() < asOfDate.getTime()) {
          totals.historicalExpiredAlertsSuppressed++;
        }

        if (isWriteMode) {
          await prisma.policy.update({
            where: { id: prev.id },
            data: {
              status: outcome,
              renewalOutcome: outcome,
              successorLinkConfidence: 'CONFIRMED',
              successorLinkBasis: `Reconstructed same-risk successor (gap=${gapDays}d)`,
            },
          });
          await prisma.policy.update({
            where: { id: next.id },
            data: { previousPolicyId: prev.id, termType: 'RENEWAL' },
          });
          if (prev.renewalCaseId) {
            await prisma.renewalCase.update({
              where: { id: prev.renewalCaseId },
              data: { status: 'CONVERTED', renewedPolicyId: next.id, closedAt: next.startDate },
            });
            await prisma.renewalScheduleMilestone.updateMany({
              where: { renewalCaseId: prev.renewalCaseId, status: 'PENDING' },
              data: { status: 'CANCELLED', cancelledAt: next.startDate },
            });
          }
        }
      } else if (gapDays > 45 && gapDays <= 180) {
        // POSSIBLE SUCCESSOR (unexplained gap)
        prev.successorLinkConfidence = 'POSSIBLE';
        totals.possibleSuccessorsFlagged++;
        if (isWriteMode) {
          await prisma.policy.update({
            where: { id: prev.id },
            data: {
              successorLinkConfidence: 'POSSIBLE',
              successorLinkBasis: `Possible successor with ${gapDays}d gap`,
            },
          });
        }
        queueReview({
          sourceKey: prev.sourceKey,
          category: 'POSSIBLE_SUCCESSOR',
          severity: 'MEDIUM',
          maskedSummary: `${maskName(prev.customerCanonical)} (${prev.categoryCode}): ${gapDays}d gap between ${maskPolicyNo(prev.policyNumberStored)} and ${maskPolicyNo(next.policyNumberStored)}`,
          sourceLocator: `${masterCustomerSheetName}!R${prev.rowNumber}->R${next.rowNumber}`,
          affectedModules: ['POLICIES', 'RENEWALS'],
          recommendedAction: 'Confirm whether later policy is a renewal or fresh purchase after break',
        });
      }
    }
  }

  // Count live expired alerts retained
  for (const node of importedPolicyNodes) {
    if (node.termType === 'ENDORSEMENT' || node.termType === 'CANCELLATION') continue;
    const ev = evaluateTermStatus(
      {
        status: node.renewalOutcome === 'RENEWED' || node.renewalOutcome === 'REPLACED' ? node.renewalOutcome : 'ACTIVE',
        startDate: node.startDate,
        expiryDate: node.expiryDate,
        isEligibleForRenewal: node.isEligibleForRenewal,
        renewalOutcome: node.renewalOutcome,
        successorLinkConfidence: node.successorLinkConfidence,
        hasConfirmedSuccessor: node.successorLinkConfidence === 'CONFIRMED',
      },
      asOfDate,
      timezone,
    );
    if (ev.isLiveExpiredAlertEligible) totals.liveExpiredAlertsRetained++;
  }

  // =========================================================================
  // 3. PROCESS FOLLOWUP: "Renewable cus." (including hidden rows & beyond filter)
  // =========================================================================
  const rcSheetName = wbFollowup.SheetNames.find((s: string) => s.toLowerCase().includes('renewable')) || wbFollowup.SheetNames[0];
  const rcRows = followupRowsBySheet.get(rcSheetName) || [];
  const rcCounts: SheetControlCounts = {
    sheetName: rcSheetName,
    sourceFile: path.basename(followupPath),
    totalPopulatedRows: rcRows.length,
    accountedBusiness: 0,
    partial: 0,
    held: 0,
    structural: 0,
    controlBalanced: false,
  };

  const policyByRawNorm = new Map<string, PolicyNode>();
  for (const node of importedPolicyNodes) {
    if (node.policyNumberRaw) {
      const norm = node.policyNumberRaw.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (norm && !policyByRawNorm.has(norm)) policyByRawNorm.set(norm, node);
    }
  }
  const seenTrackerDedup = new Set<string>();

  for (const row of rcRows) {
    const c = row.cells;
    const name = cleanExcelText(c['A']?.v);
    const polRaw = cleanExcelText(c['H']?.v);
    if (row.rowNumber === 1 || (!name && !polRaw)) {
      rcCounts.structural++;
      queueSourceRecord({
        sourceFile: path.basename(followupPath),
        sourceSha256: followupDigest.sha256,
        sheetName: rcSheetName,
        sectionName: row.rowNumber === 1 ? 'HEADER' : 'TRAILING_NOTE',
        rowNumber: row.rowNumber,
        isHiddenRow: row.isHiddenRow,
        rawPayload: c,
        disposition: 'STRUCTURAL',
        dispositionReason: row.rowNumber === 1 ? 'Header row' : 'Trailing note without insured/policy',
      });
      continue;
    }

    const polNorm = polRaw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const startRes = parseMasterDateSafe(c['E']);
    const endRes = parseMasterDateSafe(c['F']);
    const fuRes = parseMasterDateSafe(c['N']);
    const remDateRes = parseMasterDateSafe(c['M']);
    const kErr = c['K']?.t === 'e' || (typeof c['K']?.v === 'string' && String(c['K']?.v).startsWith('#'));

    const matchedPolicy = polNorm ? policyByRawNorm.get(polNorm) : undefined;
    const lText = cleanExcelText(c['L']?.v).toUpperCase();
    const mText = cleanExcelText(c['M']?.v).toUpperCase();
    const nText = cleanExcelText(c['N']?.v).toUpperCase();

    const isPaymentDone = lText.includes('PAYMENT DONE') || mText.includes('PAYMENT DONE');
    const isPolicyDone = lText.includes('POLICY DONE') || mText.includes('POLICY DONE') || mText === 'DONE';
    const isLost = lText.includes('LOST') || mText.includes('LOST') || mText.includes('NOT INTERESTED') || mText.includes('SOLD OUT');

    // Deduplicate identical tracker rows (e.g. 921/922, 3988/3991)
    const dedupSig = `${normalizeCustomerNameStrict(name)}|${polNorm}|${startRes.iso || ''}|${endRes.iso || ''}|${lText}|${mText}`;
    const isDupRow = seenTrackerDedup.has(dedupSig);
    seenTrackerDedup.add(dedupSig);

    const disposition = kErr || !matchedPolicy ? 'PARTIAL' : 'ACCOUNTED_BUSINESS';
    if (disposition === 'PARTIAL') rcCounts.partial++;
    else rcCounts.accountedBusiness++;

    const sKey = queueSourceRecord({
      sourceFile: path.basename(followupPath),
      sourceSha256: followupDigest.sha256,
      sheetName: rcSheetName,
      sectionName: row.isHiddenRow ? 'HIDDEN_TRACKER' : 'VISIBLE_TRACKER',
      rowNumber: row.rowNumber,
      isHiddenRow: row.isHiddenRow,
      rawPayload: c,
      disposition,
      dispositionReason: isDupRow
        ? 'Duplicate tracker snapshot linked to canonical opportunity'
        : !matchedPolicy
          ? 'Tracker row without matching master policy term'
          : 'Matched tracker renewal opportunity',
    });

    if (kErr) {
      queueReview({
        sourceKey: sKey,
        category: 'FINANCIAL_VARIANCE',
        severity: 'LOW',
        maskedSummary: `Tracker row ${row.rowNumber} (${maskName(name)}): Formula error in Without GST column (${c['K']?.v})`,
        sourceLocator: `${rcSheetName}!K${row.rowNumber}`,
        affectedModules: ['RENEWALS'],
        recommendedAction: 'Formula error preserved without propagating as zero',
      });
    }

    if (!isWriteMode || isDupRow) continue;

    if (matchedPolicy && matchedPolicy.renewalCaseId) {
      totals.followUpsRecorded++;
      const hasConfirmedSuccessor = matchedPolicy.successorLinkConfidence === 'CONFIRMED';

      // USER DECISION 1: Payment Done / Policy Done without confirmed successor stays PENDING_VERIFICATION
      if ((isPaymentDone || isPolicyDone) && !hasConfirmedSuccessor) {
        const pvType = isPolicyDone ? 'POLICY_DONE' : 'PAYMENT_DONE';
        totals.pendingVerificationCases++;
        matchedPolicy.renewalOutcome = 'PENDING_VERIFICATION';
        await prisma.policy.update({
          where: { id: matchedPolicy.id },
          data: { renewalOutcome: 'PENDING_VERIFICATION' },
        });
        await prisma.renewalCase.update({
          where: { id: matchedPolicy.renewalCaseId },
          data: {
            status: 'IN_PROGRESS',
            pendingVerificationType: pvType,
            lastInteractionSummary: `${pvType}: ${cleanExcelText(c['L']?.v)} / ${cleanExcelText(c['M']?.v)}`,
          },
        });
        const idempKey = `VERIFY:${matchedPolicy.renewalCaseId}`;
        const existingTask = await prisma.workTask.findUnique({ where: { idempotencyKey: idempKey } });
        if (!existingTask) {
          const taskNumber = await nextSequenceNumber(prisma, organizationId, 'IVY-TSK');
          await prisma.workTask.create({
            data: {
              taskNumber,
              assignedToId: fallbackUserId,
              title: pvType === 'POLICY_DONE' ? 'Policy reported — verify new policy' : 'Payment reported — verify new policy',
              description: `Tracker row ${row.rowNumber} reports ${pvType} for ${matchedPolicy.policyNumberStored}, but no verified successor policy exists.`,
              taskType: 'RENEWAL_VERIFICATION',
              priority: 'HIGH',
              dueAt: asOfDate,
              customerId: matchedPolicy.customerId,
              policyId: matchedPolicy.id,
              renewalCaseId: matchedPolicy.renewalCaseId,
              idempotencyKey: idempKey,
            },
          });
        }
      } else if (isLost && !hasConfirmedSuccessor) {
        matchedPolicy.renewalOutcome = 'LOST';
        await prisma.policy.update({
          where: { id: matchedPolicy.id },
          data: { renewalOutcome: 'LOST' },
        });
        await prisma.renewalCase.update({
          where: { id: matchedPolicy.renewalCaseId },
          data: { status: 'LOST', exclusionReason: cleanExcelText(c['M']?.v) || 'Marked lost in tracker' },
        });
      }

      // Record FollowUp if valid next date in N or M
      const nextDateIso = fuRes.iso || remDateRes.iso;
      if (nextDateIso && fallbackUserId) {
        await prisma.followUp.create({
          data: {
            followUpNumber: `LFU-${row.rowNumber}`,
            customerId: matchedPolicy.customerId,
            assignedToId: fallbackUserId,
            followUpType: 'RENEWAL_CALL',
            scheduledAt: new Date(`${nextDateIso}T00:00:00.000Z`),
            status: hasConfirmedSuccessor ? 'COMPLETED' : 'PENDING',
            notes: [cleanExcelText(c['L']?.v), cleanExcelText(c['M']?.v), cleanExcelText(c['N']?.v)].filter(Boolean).join(' | '),
          },
        }).catch(() => {});
      }
    }
  }
  rcCounts.controlBalanced =
    rcCounts.totalPopulatedRows === rcCounts.accountedBusiness + rcCounts.partial + rcCounts.held + rcCounts.structural;
  sheetAccounting.push(rcCounts);

  // Create renewal schedule milestones ONLY after successor reconstruction & tracker outcome updates,
  // and only for live/upcoming eligible opportunities (never historical backlog).
  if (isWriteMode) {
    const milestoneBatch: Array<{
      renewalCaseId: string;
      daysBeforeExpiry: number;
      scheduledFor: Date;
      status: string;
      idempotencyKey: string;
    }> = [];
    for (const node of importedPolicyNodes) {
      if (!node.renewalCaseId || !node.isEligibleForRenewal) continue;
      if (['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'].includes(node.renewalOutcome)) {
        continue;
      }
      if (!node.expiryDate || node.expiryDate.getTime() < asOfDate.getTime()) continue;
      const milestones = buildRenewalMilestoneDates(node.expiryDate);
      const pastDue = milestones.filter((m) => m.scheduledFor.getTime() <= asOfDate.getTime());
      const latestPastDue = pastDue.length > 0 ? pastDue[pastDue.length - 1] : null;
      for (const m of milestones) {
        const isFuture = m.scheduledFor.getTime() > asOfDate.getTime();
        const isSingleDue = latestPastDue !== null && m.daysBeforeExpiry === latestPastDue.daysBeforeExpiry;
        if (isFuture || isSingleDue) {
          milestoneBatch.push({
            renewalCaseId: node.renewalCaseId,
            daysBeforeExpiry: m.daysBeforeExpiry,
            scheduledFor: m.scheduledFor,
            status: 'PENDING',
            idempotencyKey: `REN:${node.renewalCaseId}:D${m.daysBeforeExpiry}`,
          });
        }
      }
    }
    for (let i = 0; i < milestoneBatch.length; i += 500) {
      await prisma.renewalScheduleMilestone.createMany({
        data: milestoneBatch.slice(i, i + 500),
        skipDuplicates: true,
      });
    }
  }

  // =========================================================================
  // 4. PROCESS "Claim Status", "Agent Payout", "Portal Links", "Sheet11"
  // =========================================================================
  // 4a. Portal Links (HELD — never expose credentials)
  const portalSheetName = wbMaster.SheetNames.find((s: string) => s.toLowerCase().includes('portal'));
  if (portalSheetName) {
    const pRows = masterRowsBySheet.get(portalSheetName) || [];
    const pCounts: SheetControlCounts = {
      sheetName: portalSheetName,
      sourceFile: path.basename(masterPath),
      totalPopulatedRows: pRows.length,
      accountedBusiness: 0,
      partial: 0,
      held: pRows.length > 0 ? pRows.length - 1 : 0,
      structural: pRows.length > 0 ? 1 : 0,
      controlBalanced: true,
    };
    for (const r of pRows) {
      queueSourceRecord({
        sourceFile: path.basename(masterPath),
        sourceSha256: masterDigest.sha256,
        sheetName: portalSheetName,
        rowNumber: r.rowNumber,
        isHiddenRow: r.isHiddenRow,
        rawPayload: { company: cleanExcelText(r.cells['A']?.v), redacted: true },
        disposition: r.rowNumber === 1 ? 'STRUCTURAL' : 'HELD',
        dispositionReason: r.rowNumber === 1 ? 'Header row' : 'Portal credential/reference row held in restricted store',
      });
    }
    sheetAccounting.push(pCounts);
  }

  // 4b. Claim Status
  const claimSheetName = wbMaster.SheetNames.find((s: string) => s.toLowerCase().includes('claim'));
  if (claimSheetName) {
    const clRows = masterRowsBySheet.get(claimSheetName) || [];
    const clCounts: SheetControlCounts = {
      sheetName: claimSheetName,
      sourceFile: path.basename(masterPath),
      totalPopulatedRows: clRows.length,
      accountedBusiness: 0,
      partial: 0,
      held: 0,
      structural: 0,
      controlBalanced: false,
    };
    let currentFy = '20-21';
    let isGhiSection = false;
    for (const r of clRows) {
      const c = r.cells;
      const colA = cleanExcelText(c['A']?.v);
      const insured = cleanExcelText(c['H']?.v);
      if (r.rowNumber === 1 || colA.toLowerCase() === 'no' || /^\d{2}-\d{2}$/.test(colA) || colA.startsWith('CLAIM - GHI')) {
        if (/^\d{2}-\d{2}$/.test(colA)) currentFy = colA;
        if (colA.startsWith('CLAIM - GHI') || (colA.toLowerCase() === 'no' && cleanExcelText(c['F']?.v).toUpperCase() === 'UHID')) {
          isGhiSection = true;
        }
        clCounts.structural++;
        queueSourceRecord({
          sourceFile: path.basename(masterPath),
          sourceSha256: masterDigest.sha256,
          sheetName: claimSheetName,
          sectionName: currentFy,
          rowNumber: r.rowNumber,
          isHiddenRow: r.isHiddenRow,
          rawPayload: c,
          disposition: 'STRUCTURAL',
          dispositionReason: 'Header or FY/GHI section divider',
        });
        continue;
      }

      const claimedRes = parseSafeClaimMoney(c['L']?.v);
      const creditedRes = parseSafeClaimMoney(c['M']?.v);
      const claimed = claimedRes.amount;
      const credited = creditedRes.amount;
      const deduction = isGhiSection ? parseSafeClaimMoney(c['N']?.v).amount : 0;
      financialReconciliation.claimAmountTotal += claimed;
      financialReconciliation.claimCreditedTotal += credited;

      const polNo = cleanExcelText(c['I']?.v);
      const polNorm = polNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const matchedPol = polNorm ? policyByRawNorm.get(polNorm) : undefined;

      if (!matchedPol) {
        clCounts.held++;
        const sKey = queueSourceRecord({
          sourceFile: path.basename(masterPath),
          sourceSha256: masterDigest.sha256,
          sheetName: claimSheetName,
          sectionName: currentFy,
          rowNumber: r.rowNumber,
          isHiddenRow: r.isHiddenRow,
          rawPayload: c,
          disposition: 'HELD',
          dispositionReason: 'Claim has no matching policy in master sheet',
        });
        queueReview({
          sourceKey: sKey,
          category: 'UNLINKED_CLAIM',
          severity: 'MEDIUM',
          maskedSummary: `Claim row ${r.rowNumber} (${maskName(insured || 'Unknown')}): No matching policy for ${maskPolicyNo(polNo || 'MISSING')}`,
          sourceLocator: `${claimSheetName}!R${r.rowNumber}`,
          affectedModules: ['CLAIMS'],
          recommendedAction: 'Link to historical policy term or verify policy number',
        });
        continue;
      }

      clCounts.accountedBusiness++;
      const sKey = queueSourceRecord({
        sourceFile: path.basename(masterPath),
        sourceSha256: masterDigest.sha256,
        sheetName: claimSheetName,
        sectionName: currentFy,
        rowNumber: r.rowNumber,
        isHiddenRow: r.isHiddenRow,
        rawPayload: c,
        disposition: 'ACCOUNTED_BUSINESS',
        dispositionReason: 'Claim linked to historical policy term',
      });

      if (isWriteMode) {
        const regDt = parseMasterDateSafe(c['B']).iso;
        const subDt = parseMasterDateSafe(c['C']).iso;
        const appDt = parseMasterDateSafe(c['D']).iso;
        const rawStat = cleanExcelText(c['K']?.v).toUpperCase();
        const closure = isGhiSection ? cleanExcelText(c['P']?.v) : cleanExcelText(c['N']?.v);
        const closureUp = closure.toUpperCase();
        const isPartial = claimed > 0 && credited > 0 && credited < claimed;
        const incidentDate = regDt ? new Date(`${regDt}T00:00:00.000Z`) : matchedPol.startDate || asOfDate;
        const covCheck = isPolicyCoveringIncidentDate({
          startDate: matchedPol.startDate,
          expiryDate: matchedPol.expiryDate,
          incidentDate,
          status: matchedPol.termType === 'CANCELLATION' ? 'CANCELLED' : 'ACTIVE',
        });
        const claimStatus = rawStat.includes('REJECT')
          ? 'REJECTED_BY_INSURER'
          : (closureUp === 'DONE' || closureUp === 'CLOSE' || closureUp === 'CLOSED' || rawStat.includes('SETTLED')) && !isPartial && credited > 0
            ? 'SETTLED'
            : isPartial || rawStat.includes('APPROV')
              ? 'SETTLEMENT_IN_PROGRESS'
              : subDt
                ? 'SUBMITTED_TO_INSURER'
                : 'REGISTERED';
        const clm = await prisma.claim.create({
          data: {
            claimNumber: seq.next('IVY-CLM'),
            policyId: matchedPol.id,
            customerId: matchedPol.customerId,
            incidentDate,
            coverageVerifiedOnIncident: covCheck.covered,
            coverageVerificationNote: covCheck.reason,
            submissionDate: subDt ? new Date(`${subDt}T00:00:00.000Z`) : null,
            approvalDate: appDt ? new Date(`${appDt}T00:00:00.000Z`) : null,
            financialYear: currentFy,
            memberIdentifier: isGhiSection ? cleanExcelText(c['F']?.v) || null : null,
            claimType: isGhiSection ? 'HEALTH_GHI' : 'GENERAL',
            incidentDetails: `Imported claim (${currentFy}) — ${insured || 'Insured'}`,
            insurerClaimRef: cleanExcelText(c['J']?.v) || null,
            rawStatus: rawStat || null,
            closureStage: closure || null,
            status: claimStatus,
            claimedAmount: claimed,
            approvedAmount: appDt || credited > 0 ? (credited > 0 ? credited : claimed) : null,
            settlementAmount: credited,
            deductionAmount: deduction,
            isPartiallySettled: isPartial,
          },
        });
        totals.claimsImported++;
        pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'Claim', entityId: clm.id, factType: 'CLAIM' });
      }
    }
    clCounts.controlBalanced =
      clCounts.totalPopulatedRows === clCounts.accountedBusiness + clCounts.partial + clCounts.held + clCounts.structural;
    sheetAccounting.push(clCounts);
  }

  // 4c. Agent Payout
  const payoutSheetName = wbMaster.SheetNames.find((s: string) => s.toLowerCase().includes('payout'));
  if (payoutSheetName) {
    const apRows = masterRowsBySheet.get(payoutSheetName) || [];
    const apCounts: SheetControlCounts = {
      sheetName: payoutSheetName,
      sourceFile: path.basename(masterPath),
      totalPopulatedRows: apRows.length,
      accountedBusiness: 0,
      partial: 0,
      held: 0,
      structural: 0,
      controlBalanced: false,
    };
    let currentFy = 'FY 2023-24';
    for (const r of apRows) {
      const c = r.cells;
      const colA = cleanExcelText(c['A']?.v);
      const colC = cleanExcelText(c['C']?.v);
      if (r.rowNumber === 1 || colA.startsWith('FY ') || colC.toUpperCase().includes('TOTAL COMMISSION')) {
        if (colA.startsWith('FY ')) currentFy = colA;
        apCounts.structural++;
        queueSourceRecord({
          sourceFile: path.basename(masterPath),
          sourceSha256: masterDigest.sha256,
          sheetName: payoutSheetName,
          sectionName: currentFy,
          rowNumber: r.rowNumber,
          isHiddenRow: r.isHiddenRow,
          rawPayload: c,
          disposition: 'STRUCTURAL',
          dispositionReason: colC.toUpperCase().includes('TOTAL') ? 'Summary total row excluded from detail sum' : 'Header or FY block label',
        });
        continue;
      }

      const gross = parseExcelMoney(c['F']?.v);
      const tds = parseExcelMoney(c['G']?.v);
      const hErr = c['H']?.t === 'e' || (typeof c['H']?.v === 'string' && String(c['H']?.v).startsWith('#'));
      const payable = hErr ? 0 : parseExcelMoney(c['H']?.v);
      const paid = parseExcelMoney(c['I']?.v);
      financialReconciliation.payoutGrossTotal += gross;
      financialReconciliation.payoutTdsTotal += tds;
      financialReconciliation.payoutPaidTotal += paid;

      if (hErr) apCounts.partial++;
      else apCounts.accountedBusiness++;

      const sKey = queueSourceRecord({
        sourceFile: path.basename(masterPath),
        sourceSha256: masterDigest.sha256,
        sheetName: payoutSheetName,
        sectionName: currentFy,
        rowNumber: r.rowNumber,
        isHiddenRow: r.isHiddenRow,
        rawPayload: c,
        disposition: hErr ? 'PARTIAL' : 'ACCOUNTED_BUSINESS',
        dispositionReason: hErr ? `Formula error in payable column: ${c['H']?.v}` : 'Agent payout voucher',
      });

      if (hErr) {
        queueReview({
          sourceKey: sKey,
          category: 'FINANCIAL_VARIANCE',
          severity: 'MEDIUM',
          maskedSummary: `Agent Payout row ${r.rowNumber} (${maskName(colC)}): Formula error ${c['H']?.v} in Payable column`,
          sourceLocator: `${payoutSheetName}!H${r.rowNumber}`,
          affectedModules: ['AGENTS', 'FINANCE'],
          recommendedAction: 'Check whitespace operand in source formula',
        });
      }

      if (isWriteMode) {
        const txDt = parseMasterDateSafe(c['B']).iso;
        const tillDt = parseMasterDateSafe(c['D']).iso;
        const paidDt = parseMasterDateSafe(c['J']).iso;
        const panRaw = cleanExcelText(c['L']?.v).toUpperCase();
        const { panMasked, panHash } = formatMaskedPanAndDob(/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panRaw) ? panRaw : null, null);
        const v = await prisma.agentPayoutVoucher.create({
          data: {
            organizationId,
            referralAgentId: agentByName.get(colC.toUpperCase()) || null,
            financialYear: currentFy,
            serialNo: colA || null,
            transactionDate: txDt ? new Date(`${txDt}T00:00:00.000Z`) : null,
            epcName: colC || 'Unknown EPC',
            policyTillDate: tillDt ? new Date(`${tillDt}T00:00:00.000Z`) : null,
            remarks: cleanExcelText(c['E']?.v) || null,
            grossAmount: gross,
            tdsAmount: tds,
            payableAmount: payable,
            paidAmount: paid,
            unallocatedAmount: paid,
            paymentDate: paidDt ? new Date(`${paidDt}T00:00:00.000Z`) : null,
            beneficiaryName: cleanExcelText(c['K']?.v) || null,
            panMasked,
            panHash,
            formulaError: hErr ? String(c['H']?.v) : null,
            financialVariance: Math.round((gross - tds - payable) * 100) / 100,
          },
        });
        totals.payoutVouchersImported++;
        pendingEvidenceLinks.push({ sourceKey: sKey, entityType: 'AgentPayoutVoucher', entityId: v.id, factType: 'PAYOUT' });
      }
    }
    apCounts.controlBalanced =
      apCounts.totalPopulatedRows === apCounts.accountedBusiness + apCounts.partial + apCounts.held + apCounts.structural;
    sheetAccounting.push(apCounts);
  }

  // 4d. Sheet11 (11 headerless LIC rows — HELD for review)
  const licSheetName = wbFollowup.SheetNames.find((s: string) => s.toLowerCase().includes('sheet11'));
  if (licSheetName) {
    const licRows = followupRowsBySheet.get(licSheetName) || [];
    const licCounts: SheetControlCounts = {
      sheetName: licSheetName,
      sourceFile: path.basename(followupPath),
      totalPopulatedRows: licRows.length,
      accountedBusiness: 0,
      partial: 0,
      held: licRows.length,
      structural: 0,
      controlBalanced: true,
    };
    for (const r of licRows) {
      const sKey = queueSourceRecord({
        sourceFile: path.basename(followupPath),
        sourceSha256: followupDigest.sha256,
        sheetName: licSheetName,
        sectionName: 'HEADERLESS_LIC',
        rowNumber: r.rowNumber,
        isHiddenRow: r.isHiddenRow,
        rawPayload: r.cells,
        disposition: 'HELD',
        dispositionReason: 'Headerless LIC row held for confirmation of date/period meaning',
      });
      if (r.rowNumber === 1) {
        queueReview({
          sourceKey: sKey,
          category: 'UNSUPPORTED_COLUMN',
          severity: 'MEDIUM',
          maskedSummary: `Sheet11 contains ${licRows.length} headerless LIC entries (label "11 POLICY") pending date-period confirmation`,
          sourceLocator: `${licSheetName}!R1:R${licRows.length}`,
          affectedModules: ['POLICIES', 'RENEWALS'],
          recommendedAction: 'Confirm whether D-E dates represent coverage, billing period, or schedule',
        });
      }
    }
    sheetAccounting.push(licCounts);
  }

  // Aggregate totals across sheets
  for (const s of sheetAccounting) {
    totals.allPopulatedRows += s.totalPopulatedRows;
    totals.accountedBusiness += s.accountedBusiness;
    totals.partial += s.partial;
    totals.held += s.held;
    totals.structural += s.structural;
  }

  // Persist SourceRecords, SourceEvidenceLinks, ReviewQueueItems & MigrationRun completion
  if (mode === 'dry-run' || mode === 'apply') {
    const sourceIdByKey = new Map<string, string>();
    const chunkSize = 500;
    for (let i = 0; i < pendingSourceRecords.length; i += chunkSize) {
      const chunk = pendingSourceRecords.slice(i, i + chunkSize);
      const created = await Promise.all(
        chunk.map((rec) =>
          prisma.sourceRecord.create({
            data: {
              migrationRunId,
              organizationId,
              sourceFile: rec.sourceFile,
              sourceSha256: rec.sourceSha256,
              sheetName: rec.sheetName,
              sectionName: rec.sectionName || null,
              rowNumber: rec.rowNumber,
              isHiddenRow: rec.isHiddenRow,
              rawPayload: rec.rawPayload as any,
              normalizedPayload: rec.normalizedPayload as any,
              disposition: rec.disposition,
              dispositionReason: rec.dispositionReason,
            },
            select: { id: true },
          }),
        ),
      );
      chunk.forEach((rec, idx) => sourceIdByKey.set(rec._key, created[idx].id));
    }

    if (pendingEvidenceLinks.length > 0) {
      const linkRows = pendingEvidenceLinks
        .map((l) => {
          const srId = sourceIdByKey.get(l.sourceKey);
          return srId
            ? {
                sourceRecordId: srId,
                entityType: l.entityType,
                entityId: l.entityId,
                factType: l.factType,
                ruleApplied: l.ruleApplied || null,
                confidence: l.confidence || 'HIGH',
              }
            : null;
        })
        .filter(Boolean) as any[];
      for (let i = 0; i < linkRows.length; i += chunkSize) {
        await prisma.sourceEvidenceLink.createMany({ data: linkRows.slice(i, i + chunkSize) });
      }
    }

    if (pendingReviewItems.length > 0) {
      const revRows = pendingReviewItems.map((rv) => ({
        organizationId,
        migrationRunId,
        sourceRecordId: rv.sourceKey ? sourceIdByKey.get(rv.sourceKey) || null : null,
        category: rv.category,
        severity: rv.severity,
        status: 'OPEN',
        maskedSummary: rv.maskedSummary,
        sourceLocator: rv.sourceLocator,
        candidates: rv.candidates || null,
        affectedModules: rv.affectedModules,
        recommendedAction: rv.recommendedAction,
      }));
      for (let i = 0; i < revRows.length; i += chunkSize) {
        await prisma.reviewQueueItem.createMany({ data: revRows.slice(i, i + chunkSize) });
      }
    }

    if (isWriteMode) {
      await seq.flush();
    }

    await prisma.migrationRun.update({
      where: { id: migrationRunId },
      data: {
        status: 'COMPLETED',
        controlSummary: { sheetAccounting, totals, financialReconciliation } as any,
        completedAt: new Date(),
      },
    });
  }

  return {
    runCode,
    mode,
    asOfDate: asOfStr,
    timezone,
    sourceManifest,
    sheetAccounting,
    totals,
    financialReconciliation,
    durationMs: Date.now() - startedMs,
  };
}
