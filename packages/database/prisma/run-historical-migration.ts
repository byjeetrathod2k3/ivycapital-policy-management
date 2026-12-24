import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { runHistoricalMigration, type MigrationMode } from '../src/historical-migration.js';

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

function getArg(name: string, fallback?: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

async function main() {
  loadRootEnv();
  const prisma = new PrismaClient();
  try {
    const mode = (getArg('mode', 'profile') || 'profile') as MigrationMode;
    const asOfDate = getArg('asOf', '2026-12-24')!;
    const masterPath = getArg('master', 'D:/Ivy Capital/IVY Customer List - Copy_FInal.xlsx')!;
    const followupPath = getArg('followup', 'D:/Ivy Capital/Lead Followup Sheet.xlsx')!;
    const runCode = getArg('runCode');
    const wipe = process.argv.includes('--wipe');

    const org = await prisma.organization.findFirst({ where: { code: 'IVY_CAPITAL' } });
    if (!org) throw new Error('Organization IVY_CAPITAL not found. Run db:seed first.');

    const adminUser = await prisma.user.findFirst({
      where: { organizationId: org.id },
      orderBy: { createdAt: 'asc' },
    });

    const report = await runHistoricalMigration({
      prisma,
      organizationId: org.id,
      masterPath,
      followupPath,
      mode,
      asOfDate,
      actorUserId: adminUser?.id || null,
      runCode,
      wipeBeforeApply: wipe,
    });

    console.log(JSON.stringify(report, null, 2));

    const unbalanced = report.sheetAccounting.filter((s) => !s.controlBalanced);
    if (unbalanced.length > 0) {
      throw new Error(`Control equation failed on sheets: ${unbalanced.map((u) => u.sheetName).join(', ')}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
