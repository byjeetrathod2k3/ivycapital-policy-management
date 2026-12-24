import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';
export * from './excel-importer.js';
export * from './historical-migration.js';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

/**
 * Generates year-scoped transactional human-readable business reference numbers in PostgreSQL
 * (e.g. INS-2026-000001).
 */
export async function nextSequenceNumber(
  tx: Pick<PrismaClient, 'sequenceCounter'>,
  organizationId: string,
  prefix: string,
  padDigits = 6,
): Promise<string> {
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const counter = await tx.sequenceCounter.upsert({
    where: {
      organizationId_prefix_fiscalYear: {
        organizationId,
        prefix,
        fiscalYear: year,
      },
    },
    create: {
      organizationId,
      prefix,
      fiscalYear: year,
      currentValue: 1,
    },
    update: {
      currentValue: { increment: 1 },
    },
  });
  return `${prefix}-${year}-${String(counter.currentValue).padStart(padDigits, '0')}`;
}

/**
 * Generates global organization-scoped short transaction references
 * (e.g. CUS-000001, LED-000001, QTN-000001, INV-000001, PAY-000001, PLC-000001, CLM-000001, REN-000001).
 */
export async function nextShortRef(
  tx: Pick<PrismaClient, 'sequenceCounter'>,
  organizationId: string,
  prefix: string,
  padDigits = 6,
): Promise<string> {
  const counter = await tx.sequenceCounter.upsert({
    where: {
      organizationId_prefix_fiscalYear: {
        organizationId,
        prefix,
        fiscalYear: 'ALL',
      },
    },
    create: {
      organizationId,
      prefix,
      fiscalYear: 'ALL',
      currentValue: 1,
    },
    update: {
      currentValue: { increment: 1 },
    },
  });
  return `${prefix}-${String(counter.currentValue).padStart(padDigits, '0')}`;
}
