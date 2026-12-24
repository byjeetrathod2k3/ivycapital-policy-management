'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileDown, Plus, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
  formatINR,
  preventNegativeKey,
  sanitizeNonNegative,
} from '@/components/ui/Primitives';

export default function QuotationsPage() {
  const qc = useQueryClient();
  const [selectedRequestId, setSelectedRequestId] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    insuranceRequestId: '',
    providerId: '',
    quotationRef: '',
    productName: '',
    netPremium: '',
    taxAmount: '',
    totalPolicyAmount: '',
    idvAmount: '',
    sumInsured: '',
    deductibleAmount: '',
    addOnsText: '',
    exclusionsText: '',
    validUntil: '',
    remarks: '',
  });

  const { data: requests } = useQuery({
    queryKey: ['insurance-requests'],
    queryFn: () => apiRequest<any[]>('/insurance-requests'),
  });
  const { data: providers } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<any[]>('/providers'),
  });
  const { data: quotations, isLoading, error } = useQuery({
    queryKey: ['quotations', selectedRequestId],
    queryFn: () =>
      apiRequest<any[]>(
        `/quotations${selectedRequestId ? `?requestId=${selectedRequestId}` : ''}`,
      ),
  });
  const { data: comparison } = useQuery({
    queryKey: ['quotation-compare', selectedRequestId],
    queryFn: () => apiRequest<any>(`/quotations/compare?requestId=${selectedRequestId}`),
    enabled: Boolean(selectedRequestId),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/quotations', {
        method: 'POST',
        body: JSON.stringify({
          insuranceRequestId: form.insuranceRequestId,
          providerId: form.providerId,
          quotationRef: form.quotationRef || undefined,
          productName: form.productName,
          netPremium: form.netPremium,
          taxAmount: form.taxAmount,
          totalPolicyAmount: form.totalPolicyAmount,
          idvAmount: form.idvAmount || null,
          sumInsured: form.sumInsured || null,
          deductibleAmount: form.deductibleAmount || null,
          validUntil: form.validUntil || null,
          addOns: form.addOnsText
            ? form.addOnsText.split(',').map((s) => s.trim()).filter(Boolean)
            : [],
          exclusions: form.exclusionsText
            ? form.exclusionsText.split(',').map((s) => s.trim()).filter(Boolean)
            : [],
          remarks: form.remarks || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotations'] });
      qc.invalidateQueries({ queryKey: ['quotation-compare'] });
      setCreateOpen(false);
    },
  });

  const decisionMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'ACCEPTED' | 'REJECTED' }) =>
      apiRequest(`/quotations/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: decision === 'ACCEPTED' ? 'Customer accepted quotation' : 'Customer declined',
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotations'] });
      qc.invalidateQueries({ queryKey: ['quotation-compare'] });
      qc.invalidateQueries({ queryKey: ['insurance-requests'] });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotations & Side-by-Side Comparison"
        subtitle="Record insurer quotes, preserve version history, compare coverage & terms side by side, and export customer PDFs"
        actions={
          <>
            <ExportExcelButton
              disabled={!quotations || quotations.length === 0}
              onExport={() => {
                const filtered = selectedRequestId
                  ? (quotations || []).filter((q: any) => q.insuranceRequestId === selectedRequestId)
                  : (quotations || []);
                exportRowsToExcel({
                  rows: filtered,
                  fileName: 'ivy-quotations',
                  sheetName: 'Quotations',
                  columns: [
                    { header: 'Quotation Ref', value: (q) => q.quotationRef },
                    { header: 'Request #', value: (q) => q.insuranceRequest?.requestNumber },
                    { header: 'Provider', value: (q) => q.provider?.name },
                    { header: 'Product Plan', value: (q) => q.productName },
                    { header: 'Version', value: (q) => q.version },
                    { header: 'Net Premium (INR)', value: (q) => Number(q.netPremium ?? 0) },
                    { header: 'Tax (INR)', value: (q) => Number(q.taxAmount ?? 0) },
                    { header: 'Total Premium (INR)', value: (q) => Number(q.totalPremium ?? 0) },
                    { header: 'Status', value: (q) => q.status },
                  ],
                });
              }}
            />
            {selectedRequestId && (
              <a
                href={`/api/v1/quotations/compare-pdf?requestId=${selectedRequestId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
              >
                <FileDown className="w-3.5 h-3.5" />
                Comparison PDF
              </a>
            )}
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Quotation
            </button>
          </>
        }
      />

      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5 flex flex-col sm:flex-row sm:items-center gap-2.5">
        <label className="text-xs font-medium text-slate-700 shrink-0">
          Compare Quotations for Request:
        </label>
        <Select
          value={selectedRequestId}
          onChange={(e) => setSelectedRequestId(e.target.value)}
          size="sm"
          wrapperClassName="w-full sm:max-w-md"
        >
          <option value="">All Requests (List View)</option>
          {(requests || []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.requestNumber} — {r.customer?.fullName} ({r.category?.name})
            </option>
          ))}
        </Select>
      </div>

      {/* Side-by-side comparison matrix when request selected */}
      {selectedRequestId && comparison && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Comparison Matrix — {comparison.requestNumber} ({comparison.customer?.fullName})
              </h2>
              <p className="text-xs text-slate-500">
                Review IDV, deductibles, add-ons, exclusions, and premium side-by-side before customer confirmation.
              </p>
            </div>
          </div>
          {comparison.quotations?.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">
              No quotations recorded for this request yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {comparison.quotations.map((q: any) => (
                <div
                  key={q.id}
                  className={`border rounded-md p-4 flex flex-col justify-between gap-3 ${
                    q.isSelected ? 'border-emerald-500 bg-emerald-50/30' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{q.provider?.name}</div>
                        <div className="text-slate-500 font-mono">
                          {q.quotationNumber} (v{q.versionNo})
                        </div>
                      </div>
                      <StatusBadge status={q.status} />
                    </div>
                    <div className="font-medium text-slate-800">{q.productName}</div>
                    <div className="pt-2 border-t border-slate-200 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Net Premium:</span>
                        <span className="tabular-nums">{formatINR(q.netPremium)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Insurer GST/Tax:</span>
                        <span className="tabular-nums">{formatINR(q.taxAmount)}</span>
                      </div>
                      <div className="flex justify-between font-semibold text-slate-900 text-sm">
                        <span>Total Policy Amount:</span>
                        <span className="tabular-nums">{formatINR(q.totalPolicyAmount)}</span>
                      </div>
                      {q.idvAmount && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">IDV:</span>
                          <span className="tabular-nums">{formatINR(q.idvAmount)}</span>
                        </div>
                      )}
                      {q.sumInsured && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">Sum Insured:</span>
                          <span className="tabular-nums">{formatINR(q.sumInsured)}</span>
                        </div>
                      )}
                      {q.deductibleAmount && (
                        <div className="flex justify-between">
                          <span className="text-slate-500">Deductible:</span>
                          <span className="tabular-nums">{formatINR(q.deductibleAmount)}</span>
                        </div>
                      )}
                    </div>
                    {Array.isArray(q.addOns) && q.addOns.length > 0 && (
                      <div>
                        <span className="text-slate-500 font-medium">Add-ons:</span>{' '}
                        {q.addOns.join(', ')}
                      </div>
                    )}
                    {Array.isArray(q.exclusions) && q.exclusions.length > 0 && (
                      <div className="text-rose-700">
                        <span className="font-medium">Exclusions:</span> {q.exclusions.join(', ')}
                      </div>
                    )}
                  </div>

                  {q.status !== 'ACCEPTED' && q.status !== 'SUPERSEDED' && (
                    <div className="flex gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => decisionMut.mutate({ id: q.id, decision: 'ACCEPTED' })}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Accept Quote
                      </button>
                      <button
                        type="button"
                        onClick={() => decisionMut.mutate({ id: q.id, decision: 'REJECTED' })}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-rose-300 text-rose-700 rounded hover:bg-rose-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {quotations && (
        <DataTable
          data={quotations}
          emptyTitle="No quotations recorded"
          columns={[
            { accessorKey: 'quotationNumber', header: 'Quote #' },
            {
              id: 'customer',
              header: 'Customer / Request',
              cell: ({ row }) => (
                <div>
                  <div className="font-medium text-slate-900">
                    {row.original.insuranceRequest?.customer?.fullName}
                  </div>
                  <div className="text-xs font-mono text-slate-500">
                    {row.original.insuranceRequest?.requestNumber}
                  </div>
                </div>
              ),
            },
            {
              id: 'provider',
              header: 'Insurer',
              cell: ({ row }) => row.original.provider?.name,
            },
            { accessorKey: 'productName', header: 'Product' },
            {
              accessorKey: 'totalPolicyAmount',
              header: 'Total Policy Amount',
              cell: ({ row }) => (
                <span className="font-mono font-medium">
                  {formatINR(row.original.totalPolicyAmount)}
                </span>
              ),
            },
            {
              accessorKey: 'status',
              header: 'Status',
              cell: ({ row }) => <StatusBadge status={row.original.status} />,
            },
            {
              accessorKey: 'validUntil',
              header: 'Valid Until',
              cell: ({ row }) => formatDateIST(row.original.validUntil),
            },
          ]}
        />
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Record Insurer Quotation">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Request *</label>
            <Select
              value={form.insuranceRequestId}
              onChange={(e) => setForm({ ...form, insuranceRequestId: e.target.value })}
              size="md"
            >
              <option value="">Select Request...</option>
              {(requests || []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.requestNumber} — {r.customer?.fullName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Provider *</label>
            <Select
              value={form.providerId}
              onChange={(e) => setForm({ ...form, providerId: e.target.value })}
              size="md"
            >
              <option value="">Select Provider...</option>
              {(providers || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Product Plan Name *</label>
            <input
              value={form.productName}
              onChange={(e) => setForm({ ...form, productName: e.target.value })}
              placeholder="Comprehensive Zero-Dep"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurer Quote Ref #</label>
            <input
              value={form.quotationRef}
              onChange={(e) => setForm({ ...form, quotationRef: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Net Premium (INR) *</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.netPremium}
              onKeyDown={preventNegativeKey}
              onChange={(e) => {
                const clean = sanitizeNonNegative(e.target.value);
                const net = Number(clean || 0);
                const tax = Number((net * 0.18).toFixed(2));
                setForm({
                  ...form,
                  netPremium: clean,
                  taxAmount: String(tax),
                  totalPolicyAmount: String((net + tax).toFixed(2)),
                });
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">GST / Tax (INR) *</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.taxAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setForm({ ...form, taxAmount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Total Policy Amount *</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.totalPolicyAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setForm({ ...form, totalPolicyAmount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">IDV / Sum Insured (INR)</label>
            <input
              type="number"
              min={0}
              value={form.idvAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setForm({ ...form, idvAmount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Add-ons (comma-separated)</label>
            <input
              value={form.addOnsText}
              onChange={(e) => setForm({ ...form, addOnsText: e.target.value })}
              placeholder="Zero Depreciation, Roadside Assistance, Engine Protect"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Key Exclusions (comma-separated)</label>
            <input
              value={form.exclusionsText}
              onChange={(e) => setForm({ ...form, exclusionsText: e.target.value })}
              placeholder="Consumables excluded, Electrical breakdown"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.insuranceRequestId || !form.providerId || !form.productName || !form.netPremium || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Save Quotation
          </button>
        </div>
      </Modal>
    </div>
  );
}
