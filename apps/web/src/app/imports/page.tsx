'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Play, RotateCcw, Upload } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import {
  DataTable,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

export default function ImportsPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [previewResult, setPreviewResult] = useState<any>(null);
  const [importSummary, setImportSummary] = useState<any>(null);
  const [dryRun, setDryRun] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const { data: fieldMap } = useQuery({
    queryKey: ['import-field-map'],
    queryFn: () => apiRequest<any[]>('/imports/field-map'),
  });
  const { data: batches, isLoading, error } = useQuery({
    queryKey: ['import-batches'],
    queryFn: () => apiRequest<any[]>('/imports/batches'),
  });

  const previewMut = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Select an Excel (.xlsx) or CSV file');
      const fd = new FormData();
      fd.append('file', file);
      return apiRequest<any>('/imports/preview', { method: 'POST', body: fd });
    },
    onSuccess: (res) => {
      setErrMsg('');
      setImportSummary(null);
      setPreviewResult(res);
      qc.invalidateQueries({ queryKey: ['import-batches'] });
    },
    onError: (err: any) => setErrMsg(err?.message || 'Preview failed'),
  });

  const executeMut = useMutation({
    mutationFn: (batchId: string) =>
      apiRequest<any>(`/imports/${batchId}/execute`, {
        method: 'POST',
        body: JSON.stringify({ dryRun }),
      }),
    onSuccess: (res) => {
      setErrMsg('');
      setPreviewResult((prev: any) => ({ ...prev, batch: res.batch }));
      if (res.summary) setImportSummary(res.summary);
      qc.invalidateQueries({ queryKey: ['import-batches'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['policies'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['renewals'] });
    },
    onError: (err: any) => setErrMsg(err?.message || 'Import execution failed'),
  });

  const rollbackMut = useMutation({
    mutationFn: (batchId: string) =>
      apiRequest(`/imports/${batchId}/rollback`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['import-batches'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="33-Column Excel Migration Wizard"
        subtitle="Upload legacy Excel sheets, preview & validate all 33 headings, detect duplicates, dry-run, execute, or rollback"
        actions={
          <a
            href="/api/v1/imports/template"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Download 33-Column Template (.xlsx)
          </a>
        }
      />

      {errMsg && (
        <div className="p-3 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
          {errMsg}
        </div>
      )}

      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="text-xs"
          />
          <button
            type="button"
            disabled={!file || previewMut.isPending}
            onClick={() => previewMut.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
          >
            <Upload className="w-3.5 h-3.5" />
            {previewMut.isPending ? 'Validating...' : 'Upload & Preview Mapping'}
          </button>
        </div>

        {previewResult?.batch && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs space-x-3">
                <span className="font-semibold">Batch: {previewResult.batch.fileName}</span>
                <span>Total: {previewResult.batch.totalRows}</span>
                <span className="text-emerald-700">Valid: {previewResult.batch.validRows}</span>
                <span className="text-rose-700">Errors: {previewResult.batch.errorRows}</span>
                <StatusBadge status={previewResult.batch.status} />
              </div>
              {previewResult.batch.status === 'PREVIEWED' && (
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={dryRun}
                      onChange={(e) => setDryRun(e.target.checked)}
                    />
                    Dry-run only
                  </label>
                  <button
                    type="button"
                    disabled={executeMut.isPending}
                    onClick={() => executeMut.mutate(previewResult.batch.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {executeMut.isPending ? 'Importing...' : 'Execute Import'}
                  </button>
                </div>
              )}
            </div>

            {importSummary && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 flex flex-wrap gap-4">
                <span><strong>Imported Rows:</strong> {importSummary.importedRows}</span>
                <span><strong>New Customers:</strong> {importSummary.customersCreated}</span>
                <span><strong>Matched Existing:</strong> {importSummary.customersMatched}</span>
                <span><strong>Policies:</strong> {importSummary.policiesCreated}</span>
                <span><strong>Invoices:</strong> {importSummary.invoicesCreated}</span>
                <span><strong>Payments:</strong> {importSummary.paymentsCreated}</span>
                <span><strong>Renewals:</strong> {importSummary.renewalCasesCreated}</span>
                <span><strong>Dispatches:</strong> {importSummary.dispatchesCreated}</span>
              </div>
            )}

            <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Row</th>
                    <th className="px-3 py-2.5">Ref No</th>
                    <th className="px-3 py-2.5">Insured Name</th>
                    <th className="px-3 py-2.5">Phone</th>
                    <th className="px-3 py-2.5">Policy No.</th>
                    <th className="px-3 py-2.5 text-right">Total Invoice</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Notes / Warnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(previewResult.batch.rows || []).map((r: any) => (
                    <tr key={r.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2.5 font-mono">{r.rowNumber}</td>
                      <td className="px-3 py-2.5 font-mono">{r.legacyRefNo || '—'}</td>
                      <td className="px-3 py-2.5">{r.normalizedData?.insuredName || '—'}</td>
                      <td className="px-3 py-2.5 font-mono">{r.normalizedData?.phone || '—'}</td>
                      <td className="px-3 py-2.5 font-mono">{r.normalizedData?.policyNumber || '—'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.normalizedData?.totalInvoiceAmount ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.errorMessage || 'OK'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Import History */}
      <div>
        <h2 className="text-sm font-semibold text-slate-900 mb-2">Import Batch History</h2>
        {isLoading && <LoadingSkeleton />}
        {error && <ErrorState message={(error as Error).message} />}
        {batches && (
          <DataTable
            data={batches}
            emptyTitle="No import batches yet"
            columns={[
              { accessorKey: 'fileName', header: 'File Name' },
              { accessorKey: 'totalRows', header: 'Total' },
              { accessorKey: 'importedRows', header: 'Imported' },
              { accessorKey: 'errorRows', header: 'Errors' },
              {
                accessorKey: 'status',
                header: 'Status',
                cell: ({ row }) => <StatusBadge status={row.original.status} />,
              },
              {
                accessorKey: 'createdAt',
                header: 'Created',
                cell: ({ row }) => formatDateIST(row.original.createdAt),
              },
              {
                id: 'rollback',
                header: 'Rollback',
                cell: ({ row }) =>
                  row.original.status === 'IMPORTED' && (
                    <button
                      type="button"
                      onClick={() => rollbackMut.mutate(row.original.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-rose-300 text-rose-700 rounded hover:bg-rose-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rollback
                    </button>
                  ),
              },
            ]}
          />
        )}
      </div>

      {/* 33-Column Field Mapping Reference */}
      {fieldMap && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80">
            <h2 className="text-sm font-semibold text-slate-900">
              Configured 33-Column Excel Mapping Reference
            </h2>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Original Excel Heading</th>
                  <th className="px-4 py-2.5">Target Entity</th>
                  <th className="px-4 py-2.5">Target Field</th>
                  <th className="px-4 py-2.5">Mapping Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fieldMap.map((m) => (
                  <tr key={m.excelHeading} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{m.excelHeading}</td>
                    <td className="px-4 py-2.5 text-slate-700">{m.targetEntity}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-700">{m.targetField}</td>
                    <td className="px-4 py-2.5 text-slate-600">{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
