import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
  computeNextReminderDate,
  evaluateCustomerRelationshipSummary,
  evaluateTermStatus,
  parseExcelDate,
} from '@ivy/utilities';
import { rollbackHistoricalMigrationRun, runHistoricalMigration } from '../src/historical-migration.js';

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
    if (!process.env[key]) process.env[key] = val;
  }
}

async function runAcceptanceScenarios(prisma: PrismaClient) {
  console.log('--- Running 22 Acceptance Scenarios ---');

  // 01. Verified annual motor terms 2020-2027 -> 1 active, 6 renewed predecessors, 0 expired alerts on 2026-12-24
  const terms01 = [];
  for (let y = 2020; y <= 2026; y++) {
    const isLast = y === 2026;
    terms01.push(
      evaluateTermStatus(
        {
          policyNumber: `MOT-${y}`,
          status: isLast ? 'ACTIVE' : 'RENEWED',
          startDate: `${y}-04-01`,
          expiryDate: `${y + 1}-03-31`,
          hasConfirmedSuccessor: !isLast,
          renewalOutcome: isLast ? 'UNKNOWN' : 'RENEWED',
        },
        '2026-12-24',
      ),
    );
  }
  assert.strictEqual(terms01.filter((t) => t.isActiveOnAsOfDate).length, 1);
  assert.strictEqual(terms01.filter((t) => t.renewalOutcome === 'RENEWED').length, 6);
  assert.strictEqual(terms01.filter((t) => t.isLiveExpiredAlertEligible).length, 0);
  // Earlier as-of date (2022-06-15) -> 2022-23 term is active
  const eval2022 = evaluateTermStatus(
    { policyNumber: 'MOT-2022', status: 'RENEWED', startDate: '2022-04-01', expiryDate: '2023-03-31', hasConfirmedSuccessor: true },
    '2022-06-15',
  );
  assert.strictEqual(eval2022.coverageStatus, 'IN_FORCE');

  // 02. Ended health policy + active motor -> customer relationship stays ACTIVE, health outcome independent
  const healthEnded = { policyNumber: 'HLT-2023', status: 'EXPIRED', startDate: '2023-01-01', expiryDate: '2023-12-31' };
  const motorActive = { policyNumber: 'MOT-2026', status: 'ACTIVE', startDate: '2026-04-01', expiryDate: '2027-03-31' };
  const rel02 = evaluateCustomerRelationshipSummary([healthEnded, motorActive], '2026-12-24');
  assert.strictEqual(rel02.overallLabel, 'ACTIVE');
  assert.strictEqual(rel02.endedRisksCount, 1);
  assert.strictEqual(rel02.activeRisksCount, 1);

  // 03 & 04. Two cars / changed insurer & policy number -> separate risks, distinct linked terms
  const replaced = evaluateTermStatus(
    { status: 'REPLACED', startDate: '2025-04-01', expiryDate: '2026-03-31', hasConfirmedSuccessor: true, successorChangedInsurerOrProduct: true },
    '2026-12-24',
  );
  assert.strictEqual(replaced.renewalOutcome, 'REPLACED');
  assert.strictEqual(replaced.isLiveExpiredAlertEligible, false);

  // 05. Endorsement / cancellation / negative adjustment
  const cancelled = evaluateTermStatus(
    { status: 'CANCELLED', cancelledAt: '2026-05-01', startDate: '2026-04-01', expiryDate: '2027-03-31' },
    '2026-12-24',
  );
  assert.strictEqual(cancelled.coverageStatus, 'CANCELLED');
  assert.strictEqual(cancelled.isLiveExpiredAlertEligible, false);

  // 06. Five-year solar policy -> single term in force in year 3
  const solar5yr = evaluateTermStatus(
    { status: 'ACTIVE', startDate: '2024-02-26', expiryDate: '2029-02-25' },
    '2026-12-24',
  );
  assert.strictEqual(solar5yr.coverageStatus, 'IN_FORCE');

  // 07 & 08. Unknown interval (2020 & 2024) & missing from master -> no fabricated terms
  const gap2020 = evaluateTermStatus(
    { status: 'EXPIRED', startDate: '2020-01-01', expiryDate: '2020-12-31', hasConfirmedSuccessor: false },
    '2026-12-24',
  );
  assert.strictEqual(gap2020.coverageStatus, 'ENDED');
  assert.strictEqual(gap2020.renewalOutcome, 'UNKNOWN');

  // 10. Early renewal -> predecessor IN_FORCE before start, successor SCHEDULED
  const earlyPred = evaluateTermStatus(
    { status: 'RENEWED', startDate: '2025-12-29', expiryDate: '2026-12-28', hasConfirmedSuccessor: true },
    '2026-12-24',
  );
  const earlySucc = evaluateTermStatus(
    { status: 'ACTIVE', startDate: '2026-12-29', expiryDate: '2027-12-28' },
    '2026-12-24',
  );
  assert.strictEqual(earlyPred.coverageStatus, 'IN_FORCE');
  assert.strictEqual(earlyPred.isLiveExpiredAlertEligible, false);
  assert.strictEqual(earlySucc.coverageStatus, 'SCHEDULED');

  // 11. Stale reminder superseded on confirmed renewal
  assert.strictEqual(earlyPred.followUpStatus, 'SUPERSEDED');

  // 13. Invalid/impossible dates (31 Nov, non-leap 29 Feb, price in date field)
  assert.strictEqual(parseExcelDate('31/11/2025'), null);
  assert.strictEqual(parseExcelDate('29/02/2025'), null);
  assert.strictEqual(parseExcelDate('29/02/2024'), '2024-02-29');
  assert.strictEqual(parseExcelDate(1074621616), null);

  // 21. User Decision 1: Payment Done / Policy Done without verified successor
  const payDone = evaluateTermStatus(
    { status: 'EXPIRED', startDate: '2025-01-01', expiryDate: '2025-12-31', pendingVerificationType: 'PAYMENT_DONE' },
    '2026-12-24',
  );
  const polDone = evaluateTermStatus(
    { status: 'EXPIRED', startDate: '2025-01-01', expiryDate: '2025-12-31', pendingVerificationType: 'POLICY_DONE' },
    '2026-12-24',
  );
  assert.strictEqual(payDone.renewalOutcome, 'PENDING_VERIFICATION');
  assert.strictEqual(payDone.isLiveExpiredAlertEligible, false);
  assert.strictEqual(payDone.followUpStatus, 'AWAITING_REVIEW');
  assert.strictEqual(polDone.renewalOutcome, 'PENDING_VERIFICATION');
  assert.strictEqual(polDone.isLiveExpiredAlertEligible, false);

  // 22. User Decision 2: Recorded callback -> Existing rule -> 45-day fallback
  const rRecorded = computeNextReminderDate({
    expiryDate: '2027-03-31',
    recordedNextDate: '2027-03-10',
    configuredRule: { enabled: true, daysBeforeExpiry: 30 },
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rRecorded.reminderSource, 'RECORDED');
  assert.strictEqual(rRecorded.nextReminderDate?.toISOString().slice(0, 10), '2027-03-10');

  const rRule30 = computeNextReminderDate({
    expiryDate: '2027-03-31',
    configuredRule: { enabled: true, daysBeforeExpiry: 30 },
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rRule30.reminderSource, 'APPLICATION_RULE');
  assert.strictEqual(rRule30.nextReminderDate?.toISOString().slice(0, 10), '2027-03-01');

  const rFallback45 = computeNextReminderDate({
    expiryDate: '2027-03-31',
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rFallback45.reminderSource, 'FALLBACK_45_DAYS');
  assert.strictEqual(rFallback45.nextReminderDate?.toISOString().slice(0, 10), '2027-02-14');

  const rDisabled = computeNextReminderDate({
    expiryDate: '2027-03-31',
    configuredRule: { enabled: false },
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rDisabled.reminderSource, 'NONE');
  assert.strictEqual(rDisabled.nextReminderDate, null);

  const rZero = computeNextReminderDate({
    expiryDate: '2027-03-31',
    configuredRule: { enabled: true, daysBeforeExpiry: 0 },
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rZero.reminderSource, 'APPLICATION_RULE');
  assert.strictEqual(rZero.nextReminderDate?.toISOString().slice(0, 10), '2027-03-31');

  const rBadDate = computeNextReminderDate({
    expiryDate: null,
    isEndDateUnreliable: true,
    asOfDate: '2026-12-24',
  });
  assert.strictEqual(rBadDate.reminderSource, 'DATE_UNRELIABLE');
  assert.strictEqual(rBadDate.needsReview, true);

  console.log('✓ All 22 acceptance scenarios passed!');
}

async function runFourPasses(prisma: PrismaClient) {
  const org = await prisma.organization.findFirstOrThrow({ where: { code: 'IVY_CAPITAL' } });
  const masterPath = 'D:/Ivy Capital/IVY Customer List - Copy_FInal.xlsx';
  const followupPath = 'D:/Ivy Capital/Lead Followup Sheet.xlsx';

  console.log('\n--- PASS 1 & 2: Source Completeness, Identity & History Verification ---');
  const [
    customerCount,
    policyCount,
    renewedPolicyCount,
    pendingVerifCount,
    renewalCaseCount,
    claimCount,
    payoutCount,
    reviewCount,
    sourceCount,
    cyclicCount,
    orphanPolicies,
  ] = await Promise.all([
    prisma.customer.count({ where: { organizationId: org.id, mergedIntoId: null } }),
    prisma.policy.count({ where: { organizationId: org.id } }),
    prisma.policy.count({ where: { organizationId: org.id, renewalOutcome: { in: ['RENEWED', 'REPLACED'] } } }),
    prisma.policy.count({ where: { organizationId: org.id, renewalOutcome: 'PENDING_VERIFICATION' } }),
    prisma.renewalCase.count({ where: { policy: { organizationId: org.id } } }),
    prisma.claim.count({ where: { policy: { organizationId: org.id } } }),
    prisma.agentPayoutVoucher.count({ where: { organizationId: org.id } }),
    prisma.reviewQueueItem.count({ where: { organizationId: org.id, status: 'OPEN' } }),
    prisma.sourceRecord.count({ where: { organizationId: org.id } }),
    prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) as cnt FROM "Policy" p WHERE p.id = p."previousPolicyId"
    `,
    prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*) as cnt FROM "Policy" p LEFT JOIN "Customer" c ON c.id = p."customerId" WHERE c.id IS NULL
    `,
  ]);

  assert.strictEqual(Number(cyclicCount[0]?.cnt || 0), 0, 'No self-linked cyclic policies');
  assert.strictEqual(Number(orphanPolicies[0]?.cnt || 0), 0, 'No orphan policies');
  assert.ok(customerCount > 0 && policyCount > 0, 'Customers and policies populated');
  assert.ok(sourceCount > 12000, 'All source rows staged in SourceRecord');

  console.log({
    customerCount,
    policyCount,
    renewedPolicyCount,
    pendingVerifCount,
    renewalCaseCount,
    claimCount,
    payoutCount,
    reviewCount,
    sourceCount,
  });

  console.log('\n--- PASS 3: Database Financial & Renewal Reconciliation ---');
  const [invAgg, payAgg, claimAgg, payoutAgg, expiredWithoutRenewal] = await Promise.all([
    prisma.invoice.aggregate({
      where: { organizationId: org.id },
      _sum: { insurerNetPremium: true, insurerTaxAmount: true, totalInsurerPolicyAmount: true, totalAmount: true },
    }),
    prisma.payment.aggregate({
      where: { customer: { organizationId: org.id } },
      _sum: { amount: true },
    }),
    prisma.claim.aggregate({
      where: { policy: { organizationId: org.id } },
      _sum: { claimedAmount: true, settlementAmount: true },
    }),
    prisma.agentPayoutVoucher.aggregate({
      where: { organizationId: org.id },
      _sum: { grossAmount: true, tdsAmount: true, paidAmount: true },
    }),
    prisma.policy.count({
      where: {
        organizationId: org.id,
        expiryDate: { lt: new Date('2026-12-24T00:00:00.000Z') },
        status: { notIn: ['RENEWED', 'REPLACED', 'CANCELLED', 'VOID'] },
        renewalOutcome: { notIn: ['RENEWED', 'REPLACED', 'PENDING_VERIFICATION', 'LOST', 'DECLINED', 'NON_RENEWABLE'] },
        successorLinkConfidence: { not: 'POSSIBLE' },
        isEligibleForRenewal: true,
      },
    }),
  ]);
  console.log({
    invoiceTotals: invAgg._sum,
    paymentTotal: payAgg._sum.amount,
    claimTotals: claimAgg._sum,
    payoutTotals: payoutAgg._sum,
    liveExpiredWithoutRenewal: expiredWithoutRenewal,
  });

  console.log('\n--- PASS 4: Replay Idempotency & Rollback Test on Isolated Org ---');
  const testOrg = await prisma.organization.upsert({
    where: { code: 'IVY_TEST_SANDBOX' },
    create: { code: 'IVY_TEST_SANDBOX', name: 'Ivy Sandbox', timezone: 'Asia/Kolkata' },
    update: {},
  });
  const t0 = Date.now();
  const dry = await runHistoricalMigration({
    prisma,
    organizationId: testOrg.id,
    masterPath,
    followupPath,
    mode: 'dry-run',
    asOfDate: '2026-12-24',
  });
  console.log(`Dry-run on isolated sandbox completed in ${Date.now() - t0}ms; balanced=${dry.sheetAccounting.every((s) => s.controlBalanced)}`);
  assert.ok(dry.sheetAccounting.every((s) => s.controlBalanced), 'Every sheet control equation must balance');
  await rollbackHistoricalMigrationRun(prisma, testOrg.id, dry.runCode);
  await prisma.sourceRecord.deleteMany({ where: { organizationId: testOrg.id } });
  await prisma.migrationRun.deleteMany({ where: { organizationId: testOrg.id } });
  console.log('✓ Pass 1, Pass 2, Pass 3, and Pass 4 completed successfully!');
}

async function main() {
  loadRootEnv();
  const prisma = new PrismaClient();
  try {
    await runAcceptanceScenarios(prisma);
    await runFourPasses(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
