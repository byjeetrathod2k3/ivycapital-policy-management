import * as XLSX from 'xlsx';
import { apiRequestWithMeta } from './api';

export interface ExcelColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined;
}

function toTitleSlug(raw: string): string {
  return raw
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('_');
}

/**
 * Builds a clean, professional, filter-aware Excel filename (without extension/date):
 * e.g. "Ivy_Capital_Renewals_Expiring_Health_Insurance"
 */
export function buildExportFileName(
  moduleTitle: string,
  filterParts: Array<string | null | undefined> = [],
): string {
  const parts = [toTitleSlug(moduleTitle)];
  for (const part of filterParts) {
    if (!part) continue;
    const slug = toTitleSlug(part);
    if (slug && !parts.includes(slug)) {
      parts.push(slug);
    }
  }
  const combined = `Ivy_Capital_${parts.join('_')}`.replace(/_+/g, '_').replace(/^_|_$/g, '');
  return combined.slice(0, 96).replace(/_$/g, '') || 'Ivy_Capital_Export';
}

export function exportRowsToExcel<T>({
  rows,
  columns,
  fileName,
  sheetName = 'Export',
}: {
  rows: T[];
  columns: ExcelColumn<T>[];
  fileName: string;
  sheetName?: string;
}): number {
  const formatted = rows.map((row) => {
    const obj: Record<string, string | number | boolean> = {};
    for (const col of columns) {
      const v = col.value(row);
      if (v === null || v === undefined) {
        obj[col.header] = '';
      } else if (typeof v === 'boolean') {
        obj[col.header] = v ? 'Yes' : 'No';
      } else {
        obj[col.header] = v;
      }
    }
    return obj;
  });

  const ws = XLSX.utils.json_to_sheet(
    formatted.length > 0
      ? formatted
      : [Object.fromEntries(columns.map((c) => [c.header, '']))],
  );

  // Auto-fit column widths based on headers and sampled rows
  const sample = formatted.slice(0, 200);
  ws['!cols'] = columns.map((col) => {
    let maxLen = col.header.length;
    for (const r of sample) {
      const cellStr = String(r[col.header] ?? '');
      if (cellStr.length > maxLen) maxLen = cellStr.length;
    }
    return { wch: Math.min(Math.max(maxLen + 3, 12), 48) };
  });

  const wb = XLSX.utils.book_new();
  const safeSheet = sheetName.replace(/[\\/?*\[\]:]/g, '').slice(0, 31) || 'Data';
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);

  const dateTag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const safeFile = fileName.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '');
  XLSX.writeFile(wb, `${safeFile}_${dateTag}.xlsx`);
  return rows.length;
}

export async function fetchAllPaginatedForExport<T>(
  endpointPath: string,
  baseParams: URLSearchParams,
  pageSize = 500,
): Promise<T[]> {
  const all: T[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && page <= 100) {
    const p = new URLSearchParams(baseParams.toString());
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    const res = await apiRequestWithMeta<T[]>(`${endpointPath}?${p.toString()}`);
    const batch = Array.isArray(res?.data) ? res.data : [];
    all.push(...batch);
    totalPages = Number(res?.meta?.totalPages || 1);
    if (batch.length === 0) break;
    page += 1;
  }

  return all;
}
