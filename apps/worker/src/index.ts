import os from 'node:os';
import { importNormalizedRowsIntoOrg, prisma, nextSequenceNumber } from '@ivy/database';
import { decryptSensitiveValue, type NormalizedExcelRow } from '@ivy/utilities';

const WORKER_ID = `ivy-worker-${os.hostname()}-${process.pid}`;
const POLL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS || 5000);
const STALE_LOCK_MS = 5 * 60 * 1000;

let running = true;
let isTicking = false;
let currentTick: Promise<void> | null = null;

/**
 * Recovers stale locked ScheduledJob rows and stuck OutboxEvent rows after an unclean worker restart.
 */
export async function recoverStaleJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_LOCK_MS);
  const [jobs, outbox] = await Promise.all([
    prisma.scheduledJob.updateMany({
      where: {
        status: 'RUNNING',
        lockedAt: { lt: cutoff },
      },
      data: {
        status: 'PENDING',
        lockedBy: null,
        lockedAt: null,
      },
    }),
    prisma.outboxEvent.updateMany({
      where: {
        status: 'PROCESSING',
        createdAt: { lt: cutoff },
      },
      data: {
        status: 'PENDING',
      },
    }),
  ]);
  return jobs.count + outbox.count;
}

/**
 * Processes transactional outbox events and executes declarative automation rules idempotently.
 */
export async function processOutboxBatch(limit = 25): Promise<number> {
  const events = await prisma.outboxEvent.findMany({
    where: {
      status: 'PENDING',
      nextAttemptAt: { lte: new Date() },
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });

  let processed = 0;
  const rulesCache = new Map<string, Awaited<ReturnType<typeof prisma.automationRule.findMany>>>();

  for (const evt of events) {
    // Atomic claim
    const claimed = await prisma.outboxEvent.updateMany({
      where: { id: evt.id, status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count === 0) continue;

    try {
      let rules = rulesCache.get(evt.eventType);
      if (!rules) {
        rules = await prisma.automationRule.findMany({
          where: { triggerEvent: evt.eventType, isActive: true },
          orderBy: { priority: 'asc' },
        });
        rulesCache.set(evt.eventType, rules);
      }

      const payload = (evt.payload || {}) as Record<string, any>;
      const orgId = payload.organizationId as string | undefined;

      // Built-in lifecycle automations
      if (evt.eventType === 'INVOICE_PAID' && orgId && !payload.policyId) {
        const idempKey = `INVOICE_PAID_TASK:${evt.aggregateId}`;
        const existingTask = await prisma.workTask.findUnique({ where: { idempotencyKey: idempKey } });
        if (!existingTask) {
          const taskNumber = await nextSequenceNumber(prisma, orgId, 'IVY-TSK');
          await prisma.workTask.create({
            data: {
              taskNumber,
              assignedToId: (payload.assignedToId as string) || null,
              customerId: (payload.customerId as string) || null,
              insuranceCaseId: (payload.insuranceCaseId as string) || null,
              invoiceId: (payload.invoiceId as string) || null,
              title: `Issue Policy for Settled Invoice ${payload.invoiceNumber || evt.aggregateId}`,
              description: 'Invoice balance reached ₹0.00; proceed with insurer policy issuance & dispatch.',
              taskType: 'POLICY_ISSUANCE',
              priority: 'HIGH',
              dueAt: new Date(Date.now() + 12 * 3600 * 1000),
              idempotencyKey: idempKey,
            },
          });
        }
      } else if (evt.eventType === 'SEND_COMMUNICATION' && payload.communicationLogId) {
        const commId = String(payload.communicationLogId);
        const channel = String(payload.channel || '');
        let providerMsgId: string | null = null;
        let sent = false;
        let errText: string | null = null;

        try {
          if (channel === 'WHATSAPP' && process.env.WHATSAPP_API_URL && process.env.WHATSAPP_ACCESS_TOKEN) {
            const resp = await fetch(process.env.WHATSAPP_API_URL, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                to: payload.recipient,
                text: payload.bodyRendered,
              }),
            });
            if (!resp.ok) throw new Error(`WhatsApp API HTTP ${resp.status}`);
            const json: any = await resp.json().catch(() => ({}));
            providerMsgId = json?.messages?.[0]?.id || json?.id || null;
            sent = true;
          } else if (channel === 'EMAIL' && process.env.SMTP_WEBHOOK_URL) {
            const resp = await fetch(process.env.SMTP_WEBHOOK_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: payload.recipient,
                subject: payload.subject,
                text: payload.bodyRendered,
              }),
            });
            if (!resp.ok) throw new Error(`SMTP relay HTTP ${resp.status}`);
            sent = true;
          } else if (channel === 'SMS' && process.env.SMS_API_URL) {
            const resp = await fetch(process.env.SMS_API_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: payload.recipient,
                message: payload.bodyRendered,
              }),
            });
            if (!resp.ok) throw new Error(`SMS API HTTP ${resp.status}`);
            sent = true;
          } else {
            errText = `Channel ${channel} transport URL not configured in worker`;
          }
        } catch (sendErr: any) {
          errText = sendErr?.message || 'Dispatch failed';
        }

        await prisma.communicationLog.update({
          where: { id: commId },
          data: {
            status: sent ? 'SENT' : 'FAILED',
            providerMessageId: providerMsgId,
            errorMessage: errText,
          },
        });
      }

      for (const rule of rules) {
        const actions = Array.isArray(rule.actions) ? (rule.actions as Array<Record<string, any>>) : [];
        for (const action of actions) {
          const idempKey = `AUTO:${rule.id}:${evt.id}:${action.type}`;
          if (action.type === 'CREATE_TASK' && orgId) {
            const existingTask = await prisma.workTask.findUnique({ where: { idempotencyKey: idempKey } });
            if (!existingTask) {
              const taskNumber = await nextSequenceNumber(prisma, orgId, 'IVY-TSK');
              const dueHours = Number(action.dueHours || 24);
              await prisma.workTask.create({
                data: {
                  taskNumber,
                  assignedToId: (payload.assignedToId as string) || null,
                  title: `${rule.name} — ${payload.leadNumber || payload.prospectName || evt.aggregateId}`,
                  description: `Automated task triggered by ${evt.eventType}`,
                  taskType: String(action.taskType || 'AUTOMATED'),
                  priority: String(payload.priority || 'MEDIUM'),
                  dueAt: new Date(Date.now() + dueHours * 3600 * 1000),
                  leadId: (payload.leadId as string) || null,
                  idempotencyKey: idempKey,
                },
              });
            }
          } else if (action.type === 'CREATE_NOTIFICATION' && payload.assignedToId) {
            const existingNotif = await prisma.notification.findFirst({
              where: {
                userId: String(payload.assignedToId),
                title: rule.name,
                body: `Event ${evt.eventType} triggered for ${evt.aggregateType} ${evt.aggregateId}`,
              },
              select: { id: true },
            });
            if (!existingNotif) {
              await prisma.notification.create({
                data: {
                  userId: String(payload.assignedToId),
                  title: rule.name,
                  body: `Event ${evt.eventType} triggered for ${evt.aggregateType} ${evt.aggregateId}`,
                  category: String(action.category || 'AUTOMATION'),
                },
              });
            }
          }
        }

        await prisma.automationExecution.create({
          data: {
            ruleId: rule.id,
            outboxEventId: evt.id,
            status: 'SUCCESS',
            dryRun: false,
            result: { aggregateId: evt.aggregateId },
          },
        });
      }

      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: { status: 'PROCESSED', processedAt: new Date() },
      });
      processed++;
    } catch (err: any) {
      const nextRetry = evt.retryCount + 1;
      const deadLetter = nextRetry >= 5;
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          status: deadLetter ? 'DEAD_LETTER' : 'PENDING',
          retryCount: nextRetry,
          nextAttemptAt: new Date(Date.now() + Math.pow(2, nextRetry) * 10000),
          lastError: err?.message || 'Outbox processing error',
        },
      });
    }
  }

  return processed;
}

/**
 * Processes due renewal schedule milestones using controlled clock or current UTC date.
 */
export async function processDueRenewals(asOfDate?: Date): Promise<number> {
  const ref = asOfDate || new Date();
  const dueDateOnly = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));

  const dueMilestones = await prisma.renewalScheduleMilestone.findMany({
    where: {
      status: 'PENDING',
      scheduledFor: { lte: dueDateOnly },
      renewalCase: {
        status: { in: ['SCHEDULED', 'IN_PROGRESS', 'QUOTED'] },
        pendingVerificationType: null,
        policy: {
          isEligibleForRenewal: true,
          renewalOutcome: {
            notIn: ['RENEWED', 'REPLACED', 'LOST', 'DECLINED', 'NON_RENEWABLE', 'PENDING_VERIFICATION'],
          },
        },
      },
    },
    include: {
      renewalCase: {
        include: {
          policy: { include: { provider: true } },
          customer: true,
        },
      },
    },
    orderBy: { scheduledFor: 'asc' },
    take: 50,
  });

  let count = 0;

  for (const m of dueMilestones) {
    const claimed = await prisma.renewalScheduleMilestone.updateMany({
      where: { id: m.id, status: 'PENDING' },
      data: { status: 'EXECUTED', executedAt: new Date() },
    });
    if (claimed.count === 0) continue;

    const orgId = m.renewalCase.policy.organizationId;
    const taskKey = `TASK:${m.idempotencyKey}`;

    const existing = await prisma.workTask.findUnique({ where: { idempotencyKey: taskKey } });
    if (!existing) {
      const taskNumber = await nextSequenceNumber(prisma, orgId, 'IVY-TSK');
      const task = await prisma.workTask.create({
        data: {
          taskNumber,
          assignedToId: m.renewalCase.assignedToId ?? null,
          title: `Renewal D-${m.daysBeforeExpiry}: ${m.renewalCase.policy.policyNumber}`,
          description: `${m.renewalCase.customer.fullName} expires ${m.renewalCase.expiryDate.toISOString().slice(0, 10)}.`,
          taskType: m.daysBeforeExpiry === 45 ? 'RENEWAL_45_DAY' : 'RENEWAL_FOLLOWUP',
          priority: m.daysBeforeExpiry <= 7 ? 'URGENT' : m.daysBeforeExpiry <= 15 ? 'HIGH' : 'MEDIUM',
          dueAt: dueDateOnly,
          customerId: m.renewalCase.customerId,
          policyId: m.renewalCase.policyId,
          renewalCaseId: m.renewalCase.id,
          idempotencyKey: taskKey,
        },
      });
      await prisma.renewalScheduleMilestone.update({
        where: { id: m.id },
        data: { workTaskId: task.id },
      });
    }

    await prisma.renewalCase.update({
      where: { id: m.renewalCase.id },
      data: {
        status: m.renewalCase.status === 'SCHEDULED' ? 'IN_PROGRESS' : m.renewalCase.status,
      },
    });
    count++;
  }

  return count;
}

export async function processCelebrationSweep(asOfDate?: Date): Promise<number> {
  const masterKey = process.env.ENCRYPTION_MASTER_KEY_V1?.trim();
  if (!masterKey || !/^[0-9a-fA-F]{64}$/.test(masterKey)) return 0;

  const ref = asOfDate || new Date();
  const istParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    month: '2-digit',
    day: '2-digit',
  }).format(ref); // MM-DD
  const [, monthDay] = istParts.match(/(\d{2}-\d{2})/) || [];
  if (!monthDay) return 0;

  const customers = await prisma.customer.findMany({
    where: {
      consentMessaging: true,
      status: 'ACTIVE',
      mergedIntoId: null,
      dobSelfEncrypted: { not: undefined },
    },
    select: {
      id: true,
      fullName: true,
      dobSelfEncrypted: true,
      contacts: { where: { isPrimary: true }, take: 1 },
    },
    take: 500,
  });

  let sentCount = 0;
  for (const c of customers) {
    if (!c.dobSelfEncrypted) continue;
    try {
      const dob = decryptSensitiveValue(c.dobSelfEncrypted as any, masterKey);
      if (dob.slice(5, 10) !== monthDay) continue;
      const recipient = c.contacts[0]?.phoneNormalized || c.contacts[0]?.email;
      if (!recipient) continue;
      const todayKey = ref.toISOString().slice(0, 10);
      const existing = await prisma.communicationLog.findFirst({
        where: {
          customerId: c.id,
          subject: `Birthday Wishes (${todayKey})`,
        },
        select: { id: true },
      });
      if (existing) continue;
      await prisma.communicationLog.create({
        data: {
          customerId: c.id,
          channel: c.contacts[0]?.phoneNormalized ? 'WHATSAPP' : 'EMAIL',
          recipient,
          subject: `Birthday Wishes (${todayKey})`,
          bodyRendered: `Warm birthday wishes from Ivy Capital, ${c.fullName}!`,
          status: 'QUEUED',
        },
      });
      sentCount++;
    } catch {
      // skip malformed encrypted payloads
    }
  }
  return sentCount;
}

export async function processImportBatchJob(batchId: string, organizationId: string, actorUserId?: string): Promise<void> {
  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, organizationId },
    include: { rows: { orderBy: { rowNumber: 'asc' } } },
  });
  if (!batch || batch.status === 'IMPORTED') return;

  const validRows = batch.rows.filter((r) => r.status !== 'ERROR');
  const preErrors = batch.rows.length - validRows.length;

  const execResult = await importNormalizedRowsIntoOrg({
    prisma,
    organizationId,
    actorUserId,
    rows: validRows.map((r) => ({
      rowId: r.id,
      rowNumber: r.rowNumber,
      normalized: r.normalizedData as unknown as NormalizedExcelRow,
    })),
  });

  const rowByNumber = new Map(validRows.map((r) => [r.rowNumber, r.id]));
  for (const outcome of execResult.outcomes) {
    const rowId = rowByNumber.get(outcome.rowNumber);
    if (!rowId) continue;
    await prisma.importRow.update({
      where: { id: rowId },
      data: {
        status: outcome.status,
        errorMessage: outcome.errorMessage,
        createdEntityIds: outcome.createdEntityIds as any,
      },
    });
  }
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      status: 'IMPORTED',
      importedRows: execResult.importedRows,
      errorRows: preErrors + execResult.errorRows,
    },
  });
}

export async function processScheduledJobs(limit = 10): Promise<number> {
  const jobs = await prisma.scheduledJob.findMany({
    where: {
      status: 'PENDING',
      runAt: { lte: new Date() },
    },
    orderBy: { runAt: 'asc' },
    take: limit,
  });

  let executed = 0;
  for (const job of jobs) {
    const claimed = await prisma.scheduledJob.updateMany({
      where: { id: job.id, status: 'PENDING' },
      data: { status: 'RUNNING', lockedBy: WORKER_ID, lockedAt: new Date() },
    });
    if (claimed.count === 0) continue;

    try {
      const payload = (job.payload || {}) as Record<string, any>;
      if (job.jobType === 'RENEWAL_SWEEP') {
        await processDueRenewals();
      } else if (job.jobType === 'CELEBRATION_SWEEP') {
        await processCelebrationSweep();
      } else if (job.jobType === 'IMPORT_BATCH_EXECUTE' && payload.batchId && payload.organizationId) {
        await processImportBatchJob(String(payload.batchId), String(payload.organizationId), payload.actorUserId);
      }
      await prisma.scheduledJob.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', lockedBy: null, lockedAt: null },
      });
      executed++;
    } catch (err: any) {
      const nextAttempts = job.attempts + 1;
      const deadLetter = nextAttempts >= job.maxAttempts;
      await prisma.scheduledJob.update({
        where: { id: job.id },
        data: {
          status: deadLetter ? 'DEAD_LETTER' : 'PENDING',
          attempts: nextAttempts,
          runAt: new Date(Date.now() + Math.pow(2, nextAttempts) * 10000),
          lockedBy: null,
          lockedAt: null,
          lastError: err?.message || 'Scheduled job error',
        },
      });
    }
  }
  return executed;
}

async function tick() {
  try {
    const recovered = await recoverStaleJobs();
    if (recovered > 0) console.log(`[${WORKER_ID}] Recovered ${recovered} stale jobs`);
    const outboxCount = await processOutboxBatch();
    const jobCount = await processScheduledJobs();
    const renewalCount = await processDueRenewals();
    if (outboxCount > 0 || jobCount > 0 || renewalCount > 0) {
      console.log(`[${WORKER_ID}] Processed outbox=${outboxCount}, jobs=${jobCount}, renewals=${renewalCount}`);
    }
  } catch (err) {
    console.error(`[${WORKER_ID}] Worker tick error:`, err);
  }
}

async function main() {
  console.log(`[${WORKER_ID}] Starting Ivy Capital PostgreSQL Background Worker (poll=${POLL_MS}ms)`);
  await prisma.$connect();
  isTicking = true;
  currentTick = tick().finally(() => {
    isTicking = false;
  });
  await currentTick;

  const timer = setInterval(() => {
    if (running && !isTicking) {
      isTicking = true;
      currentTick = tick().finally(() => {
        isTicking = false;
      });
    }
  }, POLL_MS);

  const shutdown = async () => {
    running = false;
    clearInterval(timer);
    if (currentTick) {
      await currentTick.catch(() => undefined);
    }
    await prisma.$disconnect();
    console.log(`[${WORKER_ID}] Shutdown complete.`);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1]?.includes('index')) {
  void main();
}
