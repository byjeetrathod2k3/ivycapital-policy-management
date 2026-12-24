import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const require = createRequire(import.meta.url);
const XLSX = require(path.resolve(process.cwd(), '../../apps/api/node_modules/xlsx'));

function loadRootEnv() {
  const rootEnvPath = path.resolve(process.cwd(), '../../.env');
  if (!fs.existsSync(rootEnvPath)) return;
  const content = fs.readFileSync(rootEnvPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function normalizeName(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[.,()\-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeName(name: string): string[] {
  const stop = new Set(['MR', 'MRS', 'MS', 'SHRI', 'SMT', 'DR', 'PVT', 'LTD', 'LLP', 'CO', 'THE', 'AND', 'OF']);
  return normalizeName(name)
    .split(' ')
    .filter((t) => t.length >= 2 && !stop.has(t));
}

function namesLikelySameEntity(a: string, b: string): boolean {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = tokenizeName(a);
  const tb = tokenizeName(b);
  if (ta.length === 0 || tb.length === 0) return false;
  const setB = new Set(tb);
  const overlap = ta.filter((t) => setB.has(t)).length;
  return overlap / Math.max(ta.length, tb.length) >= 0.5;
}

function extractMobiles(raw: unknown): string[] {
  const str = String(raw ?? '');
  const matches = str.match(/(?:\+?91[\s-]*)?([6-9]\d{9})\b/g) || [];
  const cleaned = matches
    .map((m) => m.replace(/\D/g, '').slice(-10))
    .filter((m) => m.length === 10);
  return Array.from(new Set(cleaned));
}

function parseExcelDate(val: unknown): Date | null {
  if (!val) return null;
  let d: Date | null = null;
  if (val instanceof Date) {
    d = val;
  } else if (typeof val === 'number' && val > 20000 && val < 80000) {
    // Excel serial date
    d = new Date(Math.round((val - 25569) * 86400 * 1000));
  } else {
    const s = String(val).trim();
    if (!s || s === '-' || s.toUpperCase() === 'NA') return null;
    // Try DD/MM/YYYY or DD-MM-YYYY
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (dmy) {
      const day = Number(dmy[1]);
      const mon = Number(dmy[2]) - 1;
      let yr = Number(dmy[3]);
      if (yr < 100) yr += 2000;
      d = new Date(Date.UTC(yr, mon, day));
    } else {
      const parsed = new Date(s);
      if (!isNaN(parsed.getTime())) d = parsed;
    }
  }
  if (!d || isNaN(d.getTime())) return null;
  const yr = d.getUTCFullYear();
  if (yr < 2015 || yr > 2035) return null;
  return d;
}

function formatDateIso(d: Date | null): string {
  return d ? d.toISOString().slice(0, 10) : '';
}

function classifyRow(rnSent: string, rawRemarks: unknown, followUpDate: Date | null) {
  let remarkDate: Date | null = null;
  let remarksText = '';
  if (rawRemarks instanceof Date) {
    remarkDate = parseExcelDate(rawRemarks);
    remarksText = remarkDate ? `Follow-up date recorded: ${formatDateIso(remarkDate)}` : '';
  } else {
    remarksText = String(rawRemarks ?? '').trim();
    const maybeDate = remarksText.match(/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/);
    if (maybeDate) {
      remarkDate = parseExcelDate(remarksText);
    }
  }

  const upperSent = rnSent.toUpperCase();
  const upperRem = remarksText.toUpperCase();
  const combined = `${upperSent} | ${upperRem}`;

  const quoteSent =
    (upperSent.includes('QUOTE SEND') ||
      upperSent.includes('QUOTE SENT') ||
      upperSent.includes('RN SENT') ||
      upperSent.includes('LINK SENT') ||
      (upperSent.includes('QUOTE') && !upperSent.includes('PENDING'))) ||
    upperRem.includes('LINK SEND') ||
    upperRem.includes('QUOTE');

  const sheetPaymentDone =
    upperSent.includes('PAYMENT DONE') ||
    upperRem.includes('PAYMENT DONE') ||
    upperRem.includes('POLICY DONE') ||
    upperRem === 'DONE';

  const sheetLost =
    combined.includes('LOST') ||
    combined.includes('SOLD OUT') ||
    combined.includes('UNIT CLOSE') ||
    combined.includes('NOT INTERSTED') ||
    combined.includes('NOT INTERESTED') ||
    combined.includes('NO RENEW') ||
    combined.includes('NOT RENEW') ||
    combined.includes('VEHICLE SELL') ||
    combined.includes('OUT OF WARRANTY') ||
    combined.includes('LEFT JOB') ||
    combined.includes('CANCEL');

  const followUpTaken =
    quoteSent ||
    sheetPaymentDone ||
    sheetLost ||
    Boolean(followUpDate) ||
    Boolean(remarkDate) ||
    (remarksText.length > 0 && remarksText !== '-');

  return {
    remarkDate,
    remarksText,
    quoteSent,
    sheetPaymentDone,
    sheetLost,
    followUpTaken,
  };
}

async function main() {
  loadRootEnv();
  const prisma = new PrismaClient();

  const argFile = process.argv.find((a) => a.startsWith('--file='))?.slice(7);
  const excelPath = argFile || 'd:/Back-Up MailBox - Downl/Lead Followup Sheet.xlsx';
  if (!fs.existsSync(excelPath)) {
    throw new Error(`Excel file not found: ${excelPath}`);
  }

  const org = await prisma.organization.findFirst({ where: { code: 'IVY_CAPITAL' } });
  if (!org) throw new Error('Organization IVY_CAPITAL not found.');

  const adminUser = await prisma.user.findFirst({
    where: { organizationId: org.id },
    orderBy: { createdAt: 'asc' },
  });
  if (!adminUser) throw new Error('No user found in organization.');

  console.log(`Reading workbook: ${excelPath}`);
  const wb = XLSX.readFile(excelPath, { cellDates: true });
  const sheet = wb.Sheets['Renewable cus.'];
  if (!sheet) throw new Error('Sheet "Renewable cus." not found.');
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  console.log(`Loaded ${rows.length} rows from "Renewable cus."`);

  // Preload DB policies, customers, contacts, followUps, commLogs for fast in-memory matching
  const dbPolicies = await prisma.policy.findMany({
    where: { organizationId: org.id },
    select: {
      id: true,
      policyNumber: true,
      status: true,
      startDate: true,
      expiryDate: true,
      customerId: true,
      categoryId: true,
      confirmationStatus: true,
      renewalCase: {
        select: { id: true, status: true, exclusionReason: true },
      },
    },
  });

  const policyByExact = new Map<string, (typeof dbPolicies)[number]>();
  const policyByNorm = new Map<string, (typeof dbPolicies)[number]>();
  const policiesByCustomer = new Map<string, (typeof dbPolicies)[number][]>();

  for (const p of dbPolicies) {
    if (p.policyNumber) {
      const exact = p.policyNumber.trim().toUpperCase();
      const norm = exact.replace(/[^A-Z0-9]/g, '');
      if (!policyByExact.has(exact)) policyByExact.set(exact, p);
      if (norm && !policyByNorm.has(norm)) policyByNorm.set(norm, p);
    }
    const list = policiesByCustomer.get(p.customerId) || [];
    list.push(p);
    policiesByCustomer.set(p.customerId, list);
  }

  const dbCustomers = await prisma.customer.findMany({
    where: { organizationId: org.id },
    select: {
      id: true,
      fullName: true,
      customerCode: true,
      contacts: { select: { phone: true, phoneNormalized: true } },
    },
  });

  const customersByNormName = new Map<string, (typeof dbCustomers)[number][]>();
  const customersByMobile = new Map<string, (typeof dbCustomers)[number][]>();

  for (const c of dbCustomers) {
    const nn = normalizeName(c.fullName);
    if (nn) {
      const list = customersByNormName.get(nn) || [];
      list.push(c);
      customersByNormName.set(nn, list);
    }
    for (const ct of c.contacts) {
      const mobs = extractMobiles(ct.phoneNormalized || ct.phone || '');
      for (const m of mobs) {
        const list = customersByMobile.get(m) || [];
        list.push(c);
        customersByMobile.set(m, list);
      }
    }
  }

  const existingFollowUps = await prisma.followUp.findMany({
    where: { followUpNumber: { startsWith: 'LFU-' } },
    select: { followUpNumber: true },
  });
  const existingFuSet = new Set(existingFollowUps.map((f) => f.followUpNumber!));

  const existingCommLogs = await prisma.communicationLog.findMany({
    where: { providerMessageId: { startsWith: 'LFU-COMM-' } },
    select: { providerMessageId: true },
  });
  const existingCommSet = new Set(existingCommLogs.map((c) => c.providerMessageId!));

  const now = new Date();
  let custCounter = dbCustomers.length + 1;

  const stats = {
    totalRows: rows.length,
    skippedBlank: 0,
    matchedByPolicy: 0,
    matchedByCustomerNameOrMobile: 0,
    createdNewCustomers: 0,
    alreadyRenewedInDb: 0,
    sheetPaymentDone: 0,
    sheetLost: 0,
    quoteSentFollowUpTaken: 0,
    noFollowUpTakenPending: 0,
    followUpsCreated: 0,
    followUpsSkippedExisting: 0,
    renewalCasesUpdatedToQuoted: 0,
    renewalCasesUpdatedToInProgress: 0,
    renewalCasesUpdatedToConverted: 0,
    renewalCasesUpdatedToCancelled: 0,
    commLogsCreated: 0,
  };

  const followUpsToCreate: Array<{
    followUpNumber: string;
    customerId: string;
    assignedToId: string;
    followUpType: string;
    scheduledAt: Date;
    status: string;
    notes: string;
    completedAt: Date | null;
  }> = [];

  const commLogsToCreate: Array<{
    customerId: string;
    policyId: string | null;
    channel: string;
    recipient: string;
    subject: string;
    bodyRendered: string;
    status: string;
    providerMessageId: string;
    sentById: string;
    createdAt: Date;
  }> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rawName = String(row['Name'] ?? '').trim();
    const rawPolicyNo = String(row['Policy No'] ?? '').trim();
    if (!rawName && !rawPolicyNo) {
      stats.skippedBlank++;
      continue;
    }

    const mobiles = extractMobiles(row['Mo No.']);
    const product = String(row['Product'] ?? '').trim();
    const companyName = String(row['Company Name'] ?? '').trim();
    const policyEndDate = parseExcelDate(row['Policy End Date']);
    const followUpDate = parseExcelDate(row['Follow-up Date']);
    const rnSent = String(row['Rn Sent Conformation'] ?? '').trim();

    const cls = classifyRow(rnSent, row['Remarks'], followUpDate);

    // 1. Match policy
    const pnoUpper = rawPolicyNo.toUpperCase();
    const pnoNorm = pnoUpper.replace(/[^A-Z0-9]/g, '');
    const matchedPolicy =
      (pnoUpper ? policyByExact.get(pnoUpper) : undefined) ||
      (pnoNorm ? policyByNorm.get(pnoNorm) : undefined) ||
      null;

    let customerId: string | null = null;
    if (matchedPolicy) {
      customerId = matchedPolicy.customerId;
      stats.matchedByPolicy++;
    } else {
      // 2. Match customer by canonical name or mobile + entity-name similarity
      const nn = normalizeName(rawName);
      const nameMatches = nn ? customersByNormName.get(nn) || [] : [];
      if (nameMatches.length === 1) {
        customerId = nameMatches[0].id;
      } else if (nameMatches.length > 1) {
        // Disambiguate by mobile if available
        const byMob = nameMatches.find((c) =>
          c.contacts.some((ct) => extractMobiles(ct.phoneNormalized || ct.phone || '').some((m) => mobiles.includes(m))),
        );
        customerId = (byMob || nameMatches[0]).id;
      } else if (mobiles.length > 0 && rawName) {
        for (const m of mobiles) {
          const mobMatches = customersByMobile.get(m) || [];
          const sim = mobMatches.find((c) => namesLikelySameEntity(c.fullName, rawName));
          if (sim) {
            customerId = sim.id;
            break;
          }
        }
      }

      if (customerId) {
        stats.matchedByCustomerNameOrMobile++;
      } else {
        // 3. Create missing historical customer
        const code = `IVY-LFU-${String(custCounter++).padStart(5, '0')}`;
        const created = await prisma.customer.create({
          data: {
            organizationId: org.id,
            customerCode: code,
            fullName: rawName || `Customer ${rawPolicyNo}`,
            customerType: /PVT|LTD|LLP|ENTERPRISE|SOLAR|INDUSTR|TRADING|OVERSEAS|TEXTILE|POLY/i.test(rawName)
              ? 'CORPORATE'
              : 'INDIVIDUAL',
            status: 'ACTIVE',
            remarks: 'Imported from Lead Followup Sheet',
            ...(mobiles.length > 0
              ? {
                  contacts: {
                    create: mobiles.map((m, idx) => ({
                      label: 'PRIMARY',
                      phone: m,
                      phoneNormalized: m,
                      isPrimary: idx === 0,
                    })),
                  },
                }
              : {}),
          },
          select: { id: true, fullName: true, customerCode: true, contacts: { select: { phone: true, phoneNormalized: true } } },
        });
        customerId = created.id;
        stats.createdNewCustomers++;
        if (nn) {
          const list = customersByNormName.get(nn) || [];
          list.push(created);
          customersByNormName.set(nn, list);
        }
        for (const m of mobiles) {
          const list = customersByMobile.get(m) || [];
          list.push(created);
          customersByMobile.set(m, list);
        }
      }
    }

    // Check if already renewed in DB
    const custPolicies = policiesByCustomer.get(customerId) || [];
    const hasNewerPolicyInDb = policyEndDate
      ? custPolicies.some(
          (cp) =>
            cp.id !== matchedPolicy?.id &&
            ((cp.startDate && cp.startDate > policyEndDate) || (cp.expiryDate && cp.expiryDate > policyEndDate)),
        )
      : false;

    const alreadyRenewedInDb =
      matchedPolicy?.status === 'RENEWED' ||
      matchedPolicy?.renewalCase?.status === 'CONVERTED' ||
      hasNewerPolicyInDb;

    if (alreadyRenewedInDb) stats.alreadyRenewedInDb++;
    if (cls.sheetPaymentDone) stats.sheetPaymentDone++;
    if (cls.sheetLost) stats.sheetLost++;
    if (cls.quoteSent || cls.followUpTaken) stats.quoteSentFollowUpTaken++;
    if (!cls.followUpTaken) stats.noFollowUpTakenPending++;

    // Determine FollowUp status & scheduled date
    const refDate = followUpDate || cls.remarkDate || policyEndDate || now;
    let fuStatus = 'PENDING';
    let completedAt: Date | null = null;
    let systemVerdict = 'Pending follow-up';

    if (alreadyRenewedInDb) {
      fuStatus = 'COMPLETED';
      completedAt = followUpDate || cls.remarkDate || policyEndDate || now;
      systemVerdict = 'Renewed in System';
    } else if (cls.sheetPaymentDone) {
      fuStatus = 'COMPLETED';
      completedAt = followUpDate || cls.remarkDate || now;
      systemVerdict = 'Payment Done (Sheet)';
    } else if (cls.sheetLost) {
      fuStatus = 'COMPLETED';
      completedAt = followUpDate || cls.remarkDate || now;
      systemVerdict = 'Lost / Closed (Sheet)';
    } else if (cls.followUpTaken) {
      if (followUpDate && followUpDate >= now) {
        fuStatus = 'PENDING';
        systemVerdict = 'Follow-up Scheduled';
      } else if (policyEndDate && policyEndDate >= now) {
        fuStatus = 'PENDING';
        systemVerdict = 'Quote Sent — Awaiting Conversion';
      } else {
        fuStatus = 'COMPLETED';
        completedAt = followUpDate || cls.remarkDate || policyEndDate || now;
        systemVerdict = 'Historical Follow-up Recorded (Policy Expired)';
      }
    } else {
      fuStatus = 'PENDING';
      systemVerdict = 'No Follow-up Taken Yet';
    }

    const noteParts = [
      `[Lead Followup Sheet] ${systemVerdict}`,
      rawPolicyNo ? `Policy: ${rawPolicyNo}` : null,
      product ? `Product: ${product}` : null,
      companyName ? `Insurer: ${companyName}` : null,
      rnSent ? `RnSent: ${rnSent}` : null,
      cls.remarksText ? `Remarks: ${cls.remarksText}` : null,
      policyEndDate ? `Expiry: ${formatDateIso(policyEndDate)}` : null,
    ].filter(Boolean);

    const fuNumber = `LFU-RN-${i + 1}`;
    if (!existingFuSet.has(fuNumber)) {
      followUpsToCreate.push({
        followUpNumber: fuNumber,
        customerId,
        assignedToId: adminUser.id,
        followUpType: cls.quoteSent ? 'WHATSAPP' : 'CALL',
        scheduledAt: refDate,
        status: fuStatus,
        notes: noteParts.join(' | ').slice(0, 1000),
        completedAt,
      });
      existingFuSet.add(fuNumber);
    } else {
      stats.followUpsSkippedExisting++;
    }

    // Update RenewalCase & Policy status if matched in DB
    if (matchedPolicy?.renewalCase) {
      const rc = matchedPolicy.renewalCase;
      if (alreadyRenewedInDb && rc.status !== 'CONVERTED') {
        await prisma.renewalCase.update({
          where: { id: rc.id },
          data: { status: 'CONVERTED', closedAt: completedAt || now },
        });
        stats.renewalCasesUpdatedToConverted++;
      } else if (cls.sheetPaymentDone && rc.status !== 'CONVERTED') {
        await prisma.renewalCase.update({
          where: { id: rc.id },
          data: {
            status: 'CONVERTED',
            closedAt: completedAt || now,
            exclusionReason: 'Payment Done in Lead Followup Sheet',
          },
        });
        await prisma.policy.update({
          where: { id: matchedPolicy.id },
          data: { confirmationStatus: 'CONFIRMED' },
        });
        stats.renewalCasesUpdatedToConverted++;
      } else if (cls.sheetLost && !['CONVERTED', 'CANCELLED'].includes(rc.status)) {
        await prisma.renewalCase.update({
          where: { id: rc.id },
          data: {
            status: 'CANCELLED',
            closedAt: completedAt || now,
            exclusionReason: (cls.remarksText || rnSent || 'Lost / Closed in Lead Followup Sheet').slice(0, 250),
          },
        });
        stats.renewalCasesUpdatedToCancelled++;
      } else if (cls.quoteSent && ['SCHEDULED', 'IN_PROGRESS'].includes(rc.status)) {
        await prisma.renewalCase.update({
          where: { id: rc.id },
          data: { status: 'QUOTED' },
        });
        if (matchedPolicy.confirmationStatus === 'PENDING') {
          await prisma.policy.update({
            where: { id: matchedPolicy.id },
            data: { confirmationStatus: 'QUOTE_SENT' },
          });
        }
        stats.renewalCasesUpdatedToQuoted++;
      } else if (cls.followUpTaken && rc.status === 'SCHEDULED') {
        await prisma.renewalCase.update({
          where: { id: rc.id },
          data: { status: 'IN_PROGRESS' },
        });
        stats.renewalCasesUpdatedToInProgress++;
      }
    }

    // Create CommunicationLog for quote-sent rows with valid mobile
    const commKey = `LFU-COMM-${i + 1}`;
    if (cls.quoteSent && mobiles.length > 0 && !existingCommSet.has(commKey)) {
      commLogsToCreate.push({
        customerId,
        policyId: matchedPolicy?.id || null,
        channel: 'WHATSAPP',
        recipient: mobiles[0],
        subject: `Renewal Quote Sent (${product || 'Insurance'})`,
        bodyRendered: `Renewal quote/notice sent for policy ${rawPolicyNo || 'N/A'} (${companyName || 'Insurer'}). ${cls.remarksText || ''}`.trim(),
        status: 'SENT',
        providerMessageId: commKey,
        sentById: adminUser.id,
        createdAt: followUpDate || cls.remarkDate || policyEndDate || now,
      });
      existingCommSet.add(commKey);
    }
  }

  // Batch insert FollowUps & CommunicationLogs in chunks of 500
  const CHUNK = 500;
  for (let i = 0; i < followUpsToCreate.length; i += CHUNK) {
    const slice = followUpsToCreate.slice(i, i + CHUNK);
    const res = await prisma.followUp.createMany({ data: slice, skipDuplicates: true });
    stats.followUpsCreated += res.count;
  }

  for (let i = 0; i < commLogsToCreate.length; i += CHUNK) {
    const slice = commLogsToCreate.slice(i, i + CHUNK);
    const res = await prisma.communicationLog.createMany({ data: slice, skipDuplicates: true });
    stats.commLogsCreated += res.count;
  }

  console.log('\n=== LEAD FOLLOWUP RECONCILIATION SUMMARY ===');
  console.log(JSON.stringify(stats, null, 2));

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Lead follow-up import failed:', err);
  process.exit(1);
});
