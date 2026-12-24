import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { EXCEL_33_FIELD_MAPPINGS } from '@ivy/contracts';
import { buildColumnLookup, normalizeExcelRow } from '@ivy/utilities';
import { importNormalizedRowsIntoOrg, wipeDummyBusinessData } from '../src/excel-importer.js';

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

async function main() {
  loadRootEnv();
  const prisma = new PrismaClient();

  const argFile = process.argv.find((a) => a.startsWith('--file='))?.slice(7);
  const excelPath =
    argFile ||
    'C:/Users/DELL/.gemini/antigravity/brain/c04656bc-2eeb-4f42-a94f-5530aa24bab3/.user_uploaded/media_1797418241546_c47a6ac5.xlsx';

  if (!fs.existsSync(excelPath)) {
    throw new Error(`Excel file not found: ${excelPath}`);
  }

  const org = await prisma.organization.findFirst({
    where: { code: 'IVY_CAPITAL' },
  });
  if (!org) {
    throw new Error('Organization IVY_CAPITAL not found. Run db:seed first.');
  }

  const adminUser = await prisma.user.findFirst({
    where: { organizationId: org.id },
    orderBy: { createdAt: 'asc' },
  });

  console.log('1. Wiping existing dummy customer/policy/invoice/lead data...');
  await wipeDummyBusinessData(prisma, org.id);
  console.log('   Dummy data wiped cleanly.');

  console.log(`2. Reading Excel workbook: ${excelPath}`);
  const wb = XLSX.readFile(excelPath, { cellDates: true });
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];

  if (Array.isArray(sheet['!merges'])) {
    for (const merge of sheet['!merges']) {
      const topLeftRef = XLSX.utils.encode_cell(merge.s);
      const topLeftCell = sheet[topLeftRef];
      if (!topLeftCell) continue;
      for (let r = merge.s.r; r <= merge.e.r; r++) {
        for (let c = merge.s.c; c <= merge.e.c; c++) {
          if (r === merge.s.r && c === merge.s.c) continue;
          const ref = XLSX.utils.encode_cell({ r, c });
          if (!sheet[ref]) sheet[ref] = { ...topLeftCell };
        }
      }
    }
  }

  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' }) as Array<Record<string, unknown>>;
  const detectedHeaders = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
  const columnMapping = buildColumnLookup(
    detectedHeaders,
    EXCEL_33_FIELD_MAPPINGS.map((m) => m.excelHeading),
  );

  const normalizedRows = [];
  for (let i = 0; i < rawRows.length; i++) {
    const n = normalizeExcelRow(rawRows[i], columnMapping, i + 2);
    if (!n.isBlankRow) {
      normalizedRows.push({ rowNumber: i + 2, normalized: n });
    }
  }

  console.log(`3. Importing ${normalizedRows.length} non-blank rows from "${sheetName}"...`);
  const batch = await prisma.importBatch.create({
    data: {
      organizationId: org.id,
      fileName: 'IVY_Customer_List_(1).xlsx',
      uploadedById: adminUser?.id || org.id,
      totalRows: normalizedRows.length,
      validRows: normalizedRows.length,
      errorRows: 0,
      dryRun: false,
      status: 'PREVIEWED',
      columnMapping: columnMapping as any,
    },
  });

  const result = await importNormalizedRowsIntoOrg({
    prisma,
    organizationId: org.id,
    actorUserId: adminUser?.id,
    rows: normalizedRows,
  });

  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      importedRows: result.importedRows,
      errorRows: result.errorRows,
      status: 'IMPORTED',
    },
  });

  console.log('4. Import completed! Summary:', {
    importedRows: result.importedRows,
    errorRows: result.errorRows,
    customersCreated: result.customersCreated,
    customersMatched: result.customersMatched,
    policiesCreated: result.policiesCreated,
    invoicesCreated: result.invoicesCreated,
    paymentsCreated: result.paymentsCreated,
    renewalCasesCreated: result.renewalCasesCreated,
    dispatchesCreated: result.dispatchesCreated,
  });

  const errors = result.outcomes.filter((o) => o.status === 'ERROR');
  if (errors.length > 0) {
    console.log('Sample errors (first 10):', errors.slice(0, 10));
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Import failed:', err);
  process.exit(1);
});
