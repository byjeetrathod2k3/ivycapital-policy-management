'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, Eye, FileDown, IndianRupee, Plus, Upload } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import { DocumentPreviewModal } from '@/components/ui/DocumentPreviewModal';
import { ALLOWED_DOC_ACCEPT, validateDocumentFile } from '@/components/ui/DocumentUploadModal';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  KpiCard,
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

export default function FinancePage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const [invOpen, setInvOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<any>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [attachTarget, setAttachTarget] = useState<any>(null);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [formErr, setFormErr] = useState('');

  const [invForm, setInvForm] = useState({
    customerId: '',
    policyId: '',
    insurerNetPremium: '10000',
    insurerTaxRatePercent: '18',
    proposalDocCharges: '500',
    riskAssessmentCharges: '250',
    otherServiceCharges: '0',
    companyServiceTaxRatePercent: '0',
    includeInsurerTotalInCompanyInvoice: true,
    notes: '',
  });

  const [payForm, setPayForm] = useState({
    amount: '',
    paymentMode: 'NEFT_RTGS',
    paymentInputSource: 'Bank Statement',
    referenceNumber: '',
    remarks: '',
  });

  const { data: invoices, isLoading, error } = useQuery({
    queryKey: ['invoices'],
    queryFn: () => apiRequest<any[]>('/invoices'),
  });
  const { data: recon } = useQuery({
    queryKey: ['finance-reconciliation'],
    queryFn: () => apiRequest<any>('/finance/reconciliation'),
  });
  const { data: payments } = useQuery({
    queryKey: ['payments'],
    queryFn: () => apiRequest<any[]>('/payments'),
  });
  const { data: customersResp } = useQuery({
    queryKey: ['customers', 'fin-dd'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
    enabled: invOpen,
  });
  const { data: policies } = useQuery({
    queryKey: ['policies'],
    queryFn: () => apiRequest<any[]>('/policies'),
    enabled: invOpen,
  });

  const createInvMut = useMutation({
    mutationFn: () =>
      apiRequest('/invoices', {
        method: 'POST',
        body: JSON.stringify({
          ...invForm,
          policyId: invForm.policyId || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['finance-reconciliation'] });
      setInvOpen(false);
    },
    onError: (err: any) => setFormErr(err?.message || 'Invoice creation failed'),
  });

  const approveMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/invoices/${id}/approve`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });

  const issueMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/invoices/${id}/issue`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });

  const DIGITAL_OR_BANK_MODES = ['UPI', 'NEFT_RTGS', 'IMPS', 'CHEQUE', 'CARD', 'DIRECT_TO_INSURER'];

  async function uploadPaymentProof(payment: any, invoice: any, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', 'PAYMENT_RECEIPT');
    fd.append('entityType', 'PAYMENT');
    fd.append('entityId', payment.id);
    fd.append('paymentId', payment.id);
    fd.append('invoiceId', invoice.id);
    fd.append('customerId', invoice.customerId);
    if (invoice.policyId) fd.append('policyId', invoice.policyId);
    fd.append('title', `Payment Proof — ${payment.receiptNumber} (${payment.paymentMode})`);
    return apiRequest('/documents/upload', { method: 'POST', body: fd });
  }

  const payMut = useMutation({
    mutationFn: async () => {
      if (
        DIGITAL_OR_BANK_MODES.includes(payForm.paymentMode) &&
        !proofFile &&
        !payForm.referenceNumber.trim()
      ) {
        throw new Error(
          `For ${payForm.paymentMode.replace('_', '/')}, please enter a UTR / Reference # or upload a Payment Proof screenshot/PDF.`,
        );
      }
      const res = await apiRequest<{ payment: any; invoice: any }>('/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: payTarget.id,
          ...payForm,
        }),
      });
      if (proofFile && res?.payment?.id) {
        await uploadPaymentProof(res.payment, payTarget, proofFile);
      }
      return res;
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['finance-reconciliation'] });
      notch.success(
        'Payment Recorded',
        proofFile
          ? `Receipt ${res?.payment?.receiptNumber} & proof document saved`
          : `Receipt ${res?.payment?.receiptNumber} issued`,
      );
      setPayTarget(null);
      setProofFile(null);
      setFormErr('');
    },
    onError: (err: any) => setFormErr(err?.message || 'Payment failed'),
  });

  const attachProofMut = useMutation({
    mutationFn: async () => {
      if (!attachTarget || !attachFile) throw new Error('Select a proof screenshot or PDF');
      return uploadPaymentProof(attachTarget, attachTarget.invoice, attachFile);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      notch.success('Proof Attached', `Linked payment proof to ${attachTarget?.receiptNumber}`);
      setAttachTarget(null);
      setAttachFile(null);
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Billing, Invoicing & Payments"
        subtitle="Separated Insurer Premium/GST vs. Ivy Capital Proposal & Risk Assessment Charges with exact decimal accounting"
        actions={
          <>
            <ExportExcelButton
              disabled={!invoices || invoices.length === 0}
              onExport={() => {
                exportRowsToExcel({
                  rows: invoices || [],
                  fileName: 'ivy-invoices',
                  sheetName: 'Invoices',
                  columns: [
                    { header: 'Invoice #', value: (inv) => inv.invoiceNumber },
                    { header: 'Customer', value: (inv) => inv.customer?.fullName },
                    { header: 'Policy #', value: (inv) => inv.policy?.policyNumber },
                    { header: 'Insurer Net (INR)', value: (inv) => Number(inv.insurerNetPremium ?? 0) },
                    { header: 'Insurer GST (INR)', value: (inv) => Number(inv.insurerTaxAmount ?? 0) },
                    { header: 'Service Charge (INR)', value: (inv) => Number(inv.companyServiceCharge ?? 0) },
                    { header: 'Grand Total (INR)', value: (inv) => Number(inv.grandTotalAmount ?? 0) },
                    { header: 'Paid (INR)', value: (inv) => Number(inv.paidAmount ?? 0) },
                    { header: 'Status', value: (inv) => inv.status },
                    { header: 'Issued Date', value: (inv) => formatDateIST(inv.createdAt) },
                  ],
                });
              }}
            />
            <a
              href="/api/v1/finance/export"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV (Formula-Safe)
            </a>
            <button
              type="button"
              onClick={() => {
                setFormErr('');
                setInvOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Invoice
            </button>
          </>
        }
      />

      {recon && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Total Invoiced"
            value={formatINR(recon.totalInvoiced)}
            hint={`${recon.invoiceCount} active invoices`}
            accent="blue"
          />
          <KpiCard
            label="Payments Collected"
            value={formatINR(recon.totalCollected)}
            accent="teal"
          />
          <KpiCard
            label="Outstanding Receivables"
            value={formatINR(recon.totalOutstanding)}
            accent="amber"
          />
          <KpiCard
            label="Company Service Revenue"
            value={formatINR(recon.recognizedCompanyServiceRevenue)}
            hint={`Insurer Volume: ${formatINR(recon.totalInsurerPremiumVolume)}`}
            accent="slate"
          />
        </div>
      )}

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {invoices && (
        <DataTable
          data={invoices}
          emptyTitle="No invoices created yet"
          columns={[
            {
              accessorKey: 'invoiceNumber',
              header: 'Invoice #',
              cell: ({ row }) => (
                <span className="font-mono font-semibold">{row.original.invoiceNumber}</span>
              ),
            },
            {
              id: 'customer',
              header: 'Customer',
              cell: ({ row }) => row.original.customer?.fullName,
            },
            {
              id: 'breakdown',
              header: 'Insurer vs. Service',
              cell: ({ row }) => (
                <div className="text-xs font-mono">
                  <div>Policy: {formatINR(row.original.totalInsurerPolicyAmount)}</div>
                  <div className="text-teal-700">
                    Service: {formatINR(row.original.companyServiceSubtotal)} + GST{' '}
                    {formatINR(row.original.companyServiceTaxAmount)}
                  </div>
                </div>
              ),
            },
            {
              accessorKey: 'totalAmount',
              header: 'Total / Outstanding',
              cell: ({ row }) => (
                <div className="text-xs font-mono">
                  <div className="font-semibold">{formatINR(row.original.totalAmount)}</div>
                  <div className="text-amber-700">
                    Due: {formatINR(row.original.outstandingAmount)}
                  </div>
                </div>
              ),
            },
            {
              accessorKey: 'status',
              header: 'Status',
              cell: ({ row }) => <StatusBadge status={row.original.status} />,
            },
            {
              id: 'actions',
              header: 'Actions',
              cell: ({ row }) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  {row.original.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => approveMut.mutate(row.original.id)}
                      className="px-2 py-1 text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded"
                    >
                      Approve
                    </button>
                  )}
                  {row.original.status === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => issueMut.mutate(row.original.id)}
                      className="px-2 py-1 text-xs bg-teal-50 text-teal-800 border border-teal-200 rounded"
                    >
                      Issue
                    </button>
                  )}
                  {['APPROVED', 'ISSUED', 'PARTIALLY_PAID'].includes(row.original.status) &&
                    Number(row.original.outstandingAmount) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFormErr('');
                          setPayTarget(row.original);
                          setPayForm((p) => ({ ...p, amount: String(row.original.outstandingAmount) }));
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-emerald-700 text-white rounded"
                      >
                        <IndianRupee className="w-3 h-3" />
                        Pay
                      </button>
                    )}
                  <a
                    href={`/api/v1/invoices/${row.original.id}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <FileDown className="w-3 h-3" />
                    PDF
                  </a>
                </div>
              ),
            },
          ]}
        />
      )}

      {/* Recent Payments */}
      {payments && payments.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-slate-900 mb-2">Recent Payment Receipts</h2>
          <DataTable
            data={payments}
            columns={[
              { accessorKey: 'receiptNumber', header: 'Receipt #' },
              {
                id: 'invoice',
                header: 'Invoice #',
                cell: ({ row }) => row.original.invoice?.invoiceNumber,
              },
              {
                id: 'customer',
                header: 'Customer',
                cell: ({ row }) => row.original.customer?.fullName,
              },
              {
                accessorKey: 'amount',
                header: 'Amount',
                cell: ({ row }) => <span className="tabular-nums font-medium">{formatINR(row.original.amount)}</span>,
              },
              { accessorKey: 'paymentMode', header: 'Mode' },
              {
                accessorKey: 'referenceNumber',
                header: 'UTR / Ref #',
                cell: ({ row }) => (
                  <span className="font-mono text-xs">{row.original.referenceNumber || '—'}</span>
                ),
              },
              {
                accessorKey: 'receivedDate',
                header: 'Received Date',
                cell: ({ row }) => formatDateIST(row.original.receivedDate),
              },
              {
                id: 'proof',
                header: 'Payment Proof',
                cell: ({ row }) => {
                  const linkedDocs = (row.original.documentLinks || [])
                    .map((dl: any) => dl.document)
                    .filter(Boolean);
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {linkedDocs.map((doc: any) => (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded hover:bg-blue-100"
                        >
                          <Eye className="w-3 h-3" />
                          View Proof
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setAttachFile(null);
                          setAttachTarget(row.original);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <Upload className="w-3 h-3" />
                        {linkedDocs.length > 0 ? 'Add' : 'Upload Proof'}
                      </button>
                    </div>
                  );
                },
              },
              {
                id: 'receiptPdf',
                header: 'Receipt',
                cell: ({ row }) => (
                  <a
                    href={`/api/v1/payments/${row.original.id}/receipt-pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 rounded-lg"
                  >
                    <FileDown className="w-3 h-3" />
                    PDF
                  </a>
                ),
              },
            ]}
          />
        </div>
      )}

      <Modal open={invOpen} onClose={() => setInvOpen(false)} title="Create Separated Insurance & Service Invoice">
        {formErr && (
          <div className="mb-3 p-2 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {formErr}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer *</label>
            <Select
              value={invForm.customerId}
              onChange={(e) => setInvForm({ ...invForm, customerId: e.target.value })}
              size="md"
            >
              <option value="">Select Customer...</option>
              {(customersResp?.data || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerCode} — {c.fullName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Linked Policy (Optional)</label>
            <Select
              value={invForm.policyId}
              onChange={(e) => {
                const pid = e.target.value;
                const pol = (policies || []).find((p) => p.id === pid);
                if (pol) {
                  const net = Number(pol.netPremium || 0);
                  const tax = Number(pol.insurerTaxAmount || 0);
                  const gstPct = net > 0 ? String(Math.round((tax / net) * 10000) / 100) : invForm.insurerTaxRatePercent;
                  setInvForm({
                    ...invForm,
                    policyId: pid,
                    customerId: pol.customerId || invForm.customerId,
                    insurerNetPremium: net > 0 ? String(net) : invForm.insurerNetPremium,
                    insurerTaxRatePercent: gstPct,
                  });
                } else {
                  setInvForm({ ...invForm, policyId: pid });
                }
              }}
              size="md"
            >
              <option value="">None</option>
              {(policies || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.policyNumber}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurer Net Premium</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={invForm.insurerNetPremium}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setInvForm({ ...invForm, insurerNetPremium: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurer GST (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={invForm.insurerTaxRatePercent}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setInvForm({ ...invForm, insurerTaxRatePercent: sanitizeNonNegative(e.target.value, 100) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Proposal & Documentation Charges
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={invForm.proposalDocCharges}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setInvForm({ ...invForm, proposalDocCharges: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Risk Assessment Charges
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={invForm.riskAssessmentCharges}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setInvForm({ ...invForm, riskAssessmentCharges: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2 flex items-center gap-2">
            <input
              id="incIns"
              type="checkbox"
              checked={invForm.includeInsurerTotalInCompanyInvoice}
              onChange={(e) =>
                setInvForm({ ...invForm, includeInsurerTotalInCompanyInvoice: e.target.checked })
              }
            />
            <label htmlFor="incIns" className="text-xs text-slate-700">
              Include insurer pass-through premium + tax in total invoice amount
            </label>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setInvOpen(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!invForm.customerId || createInvMut.isPending}
            onClick={() => createInvMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Create Draft Invoice
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={`Record Payment for ${payTarget?.invoiceNumber || ''}`}
      >
        {formErr && (
          <div className="mb-3 p-2 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {formErr}
          </div>
        )}
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Amount (Outstanding: {formatINR(payTarget?.outstandingAmount)})
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={payForm.amount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setPayForm({ ...payForm, amount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Payment Mode</label>
            <Select
              value={payForm.paymentMode}
              onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })}
              size="md"
            >
              <option value="NEFT_RTGS">NEFT / RTGS</option>
              <option value="UPI">UPI</option>
              <option value="IMPS">IMPS</option>
              <option value="CHEQUE">Cheque</option>
              <option value="CARD">Card</option>
              <option value="DIRECT_TO_INSURER">Direct to Insurer</option>
              <option value="CASH">Cash</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              UTR / Cheque / Transaction Reference
              {DIGITAL_OR_BANK_MODES.includes(payForm.paymentMode) ? ' *' : ''}
            </label>
            <input
              value={payForm.referenceNumber}
              onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })}
              placeholder={payForm.paymentMode === 'UPI' ? 'UPI Ref / 12-digit UTR' : 'NEFT / UTR / Cheque #'}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Payment Proof / Screenshot / UTR Slip (PNG, JPG, JPEG, PDF — Max 15 MB)
            </label>
            <input
              type="file"
              accept={ALLOWED_DOC_ACCEPT}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                const err = picked ? validateDocumentFile(picked) : null;
                if (err) {
                  notch.error('Invalid File', err);
                  e.target.value = '';
                  setProofFile(null);
                  return;
                }
                setProofFile(picked || null);
              }}
              className="w-full text-xs"
            />
            <p className="text-[11px] text-slate-500">
              Securely saved & linked to Payment, Invoice, Customer, and Policy records.
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setPayTarget(null)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!payForm.amount || payMut.isPending}
            onClick={() => payMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded"
          >
            Record Payment & Issue Receipt
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(attachTarget)}
        onClose={() => setAttachTarget(null)}
        title={`Upload Payment Proof — ${attachTarget?.receiptNumber || ''}`}
      >
        <div className="space-y-3 text-sm">
          <div className="text-xs text-slate-600">
            Invoice <span className="font-mono font-semibold">{attachTarget?.invoice?.invoiceNumber}</span> •{' '}
            {attachTarget?.paymentMode} • {formatINR(attachTarget?.amount)}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Screenshot / Bank Receipt (PNG, JPG, JPEG, PDF) *
            </label>
            <input
              type="file"
              accept={ALLOWED_DOC_ACCEPT}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                const err = picked ? validateDocumentFile(picked) : null;
                if (err) {
                  notch.error('Invalid File', err);
                  e.target.value = '';
                  setAttachFile(null);
                  return;
                }
                setAttachFile(picked || null);
              }}
              className="w-full text-xs"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setAttachTarget(null)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!attachFile || attachProofMut.isPending}
            onClick={() => attachProofMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            {attachProofMut.isPending ? 'Uploading...' : 'Upload & Link Proof'}
          </button>
        </div>
      </Modal>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
}
