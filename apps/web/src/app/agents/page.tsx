'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Eye,
  FilterX,
  Plus,
  Receipt,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useAuth } from '@/lib/auth-context';
import { useNotch } from '@/components/ui/NotchNotification';
import { DocumentPreviewModal } from '@/components/ui/DocumentPreviewModal';
import { ALLOWED_DOC_ACCEPT, validateDocumentFile } from '@/components/ui/DocumentUploadModal';
import { Permissions } from '@ivy/permissions';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  FilterBar,
  KpiCard,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
  formatINR,
  preventNegativeKey,
} from '@/components/ui/Primitives';

export default function AgentsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const notch = useNotch();

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    city: '',
    panNumber: '',
    commissionEligible: false,
    commissionRatePercent: '0',
    notes: '',
  });

  // Payouts filters & modal
  const [fyFilter, setFyFilter] = useState('');
  const [payoutSearchInput, setPayoutSearchInput] = useState('');
  const [payoutSearch, setPayoutSearch] = useState('');
  const [payoutStatus, setPayoutStatus] = useState('');
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherErr, setVoucherErr] = useState('');
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [epcDropdownOpen, setEpcDropdownOpen] = useState(false);
  const [selectedEpcMeta, setSelectedEpcMeta] = useState<{
    agentCode?: string;
    lastPanMasked?: string;
    lastGross?: number;
  } | null>(null);
  const [voucherForm, setVoucherForm] = useState({
    financialYear: 'FY 2026-27',
    serialNo: '',
    transactionDate: new Date().toISOString().slice(0, 10),
    epcName: '',
    policyTillDate: '',
    grossAmount: '',
    tdsAmount: '0',
    paidAmount: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    beneficiaryName: '',
    remarks: '',
    referralAgentId: '',
  });

  useEffect(() => {
    const t = setTimeout(() => setPayoutSearch(payoutSearchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [payoutSearchInput]);

  const payoutQueryString = (() => {
    const p = new URLSearchParams();
    if (fyFilter) p.set('financialYear', fyFilter);
    if (payoutSearch) p.set('search', payoutSearch);
    if (payoutStatus) p.set('status', payoutStatus);
    return p.toString();
  })();

  const { data: agentsResp } = useQuery({
    queryKey: ['agents', 'for-payout-dropdown'],
    queryFn: () => apiRequestWithMeta<any[]>('/agents?sortBy=nameAsc'),
  });

  const {
    data: payoutsResp,
    isLoading: lPayouts,
    error: ePayouts,
  } = useQuery({
    queryKey: ['agent-payout-vouchers', payoutQueryString],
    queryFn: () => apiRequestWithMeta<any[]>(`/agents/payout-vouchers?${payoutQueryString}`),
  });

  const agents = agentsResp?.data || [];
  const payouts = payoutsResp?.data || [];
  const payoutMeta: any = payoutsResp?.meta || {};
  const payoutSummary = payoutMeta.summary || {};
  const financialYears: string[] = payoutMeta.financialYears || [];

  const nextSerialNo = useMemo(() => {
    let maxNo = 0;
    for (const p of payouts) {
      const n = Number.parseInt(String(p.serialNo || ''), 10);
      if (!Number.isNaN(n) && n > maxNo) maxNo = n;
    }
    return String(maxNo + 1);
  }, [payouts]);

  const epcOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        epcName: string;
        referralAgentId?: string;
        agentCode?: string;
        beneficiaryName?: string;
        panMasked?: string;
        lastGross?: number;
      }
    >();

    for (const a of agents) {
      const key = String(a.fullName || '').trim().toUpperCase();
      if (!key) continue;
      map.set(key, {
        epcName: a.fullName.trim(),
        referralAgentId: a.id,
        agentCode: a.agentCode,
      });
    }

    for (const p of payouts) {
      const rawName = String(p.epcName || '').trim();
      const key = rawName.toUpperCase();
      if (!key) continue;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          epcName: rawName,
          referralAgentId: p.referralAgentId || undefined,
          beneficiaryName: p.beneficiaryName || undefined,
          panMasked: p.panMasked || undefined,
          lastGross: Number(p.grossAmount || 0) || undefined,
        });
      } else {
        if (!existing.beneficiaryName && p.beneficiaryName) existing.beneficiaryName = p.beneficiaryName;
        if (!existing.panMasked && p.panMasked) existing.panMasked = p.panMasked;
        if (!existing.lastGross && p.grossAmount) existing.lastGross = Number(p.grossAmount || 0);
      }
    }

    return Array.from(map.values()).sort((a, b) => a.epcName.localeCompare(b.epcName));
  }, [agents, payouts]);

  const filteredEpcOptions = useMemo(() => {
    const q = voucherForm.epcName.trim().toLowerCase();
    if (!q) return epcOptions.slice(0, 30);
    return epcOptions
      .filter(
        (o) =>
          o.epcName.toLowerCase().includes(q) ||
          (o.beneficiaryName && o.beneficiaryName.toLowerCase().includes(q)) ||
          (o.agentCode && o.agentCode.toLowerCase().includes(q)),
      )
      .slice(0, 30);
  }, [epcOptions, voucherForm.epcName]);

  const openVoucherModal = () => {
    setVoucherErr('');
    setSlipFile(null);
    setSelectedEpcMeta(null);
    setEpcDropdownOpen(false);
    setVoucherForm({
      financialYear: 'FY 2026-27',
      serialNo: nextSerialNo,
      transactionDate: new Date().toISOString().slice(0, 10),
      epcName: '',
      policyTillDate: '',
      grossAmount: '',
      tdsAmount: '0',
      paidAmount: '',
      paymentDate: new Date().toISOString().slice(0, 10),
      beneficiaryName: '',
      remarks: '',
      referralAgentId: '',
    });
    setVoucherOpen(true);
  };

  const handleExportPayouts = () => {
    exportRowsToExcel({
      rows: payouts,
      fileName: `ivy-agent-payouts${fyFilter ? `-${fyFilter.replace(/\s+/g, '-')}` : ''}`,
      sheetName: 'Agent Payouts',
      columns: [
        { header: 'FY', value: (v) => v.financialYear },
        { header: 'No', value: (v) => v.serialNo },
        { header: 'Date', value: (v) => formatDateIST(v.transactionDate) },
        { header: 'EPC Name', value: (v) => v.epcName },
        { header: 'Policy Till Date', value: (v) => formatDateIST(v.policyTillDate) },
        { header: 'Remarks', value: (v) => v.remarks },
        { header: 'Gross (INR)', value: (v) => Number(v.grossAmount ?? 0) },
        { header: 'TDS (INR)', value: (v) => Number(v.tdsAmount ?? 0) },
        { header: 'Net Payable (INR)', value: (v) => Number(v.payableAmount ?? 0) },
        { header: 'Paid (INR)', value: (v) => Number(v.paidAmount ?? 0) },
        { header: 'Pending (INR)', value: (v) => Number(v.unallocatedAmount ?? 0) },
        { header: 'Paid Date', value: (v) => formatDateIST(v.paymentDate) },
        { header: 'Payout Person', value: (v) => v.beneficiaryName },
        { header: 'PAN (Masked)', value: (v) => v.panMasked },
      ],
    });
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/agents', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          commissionRatePercent: Number(form.commissionRatePercent || 0),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agents'] });
      notch.success('Agent Registered', `${form.fullName} added to Referral Agents`);
      setOpen(false);
      setForm({
        fullName: '',
        phone: '',
        email: '',
        city: '',
        panNumber: '',
        commissionEligible: false,
        commissionRatePercent: '0',
        notes: '',
      });
    },
  });

  const createVoucherMut = useMutation({
    mutationFn: async () => {
      const voucher = await apiRequest<any>('/agents/payout-vouchers', {
        method: 'POST',
        body: JSON.stringify(voucherForm),
      });
      if (slipFile && voucher?.id) {
        const fd = new FormData();
        fd.append('file', slipFile);
        fd.append('category', 'PAYMENT_PROOF');
        fd.append('entityType', 'AGENT_PAYOUT');
        fd.append('entityId', voucher.id);
        fd.append(
          'title',
          `Pay Slip — ${voucherForm.epcName}${voucherForm.serialNo ? ` (#${voucherForm.serialNo})` : ''}`,
        );
        await apiRequest('/documents/upload', { method: 'POST', body: fd });
      }
      return voucher;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agent-payout-vouchers'] });
      notch.success(
        'Payout Voucher Added',
        slipFile
          ? `Recorded payout & uploaded pay slip for ${voucherForm.epcName}`
          : `Recorded payout for ${voucherForm.epcName}`,
      );
      setVoucherOpen(false);
      setVoucherErr('');
      setSlipFile(null);
    },
    onError: (err: any) => setVoucherErr(err?.message || 'Unable to save payout voucher'),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Referral Agents & Commission Payouts"
        subtitle="Track referral partners, EPC commission payouts, TDS deductions, and settlement history across financial years"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton
              onExport={handleExportPayouts}
              disabled={payouts.length === 0}
            />
            {can(Permissions.AGENTS_COMMISSIONS) && (
              <button
                type="button"
                onClick={openVoucherModal}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors"
              >
                <Receipt className="w-3.5 h-3.5" />
                Add Payout Voucher
              </button>
            )}
            {can(Permissions.AGENTS_MANAGE) && (
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Agent
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Total Gross Payout"
          value={formatINR(payoutSummary.totalGross ?? 0)}
          hint={`${payouts.length} vouchers`}
          accent="slate"
        />
        <KpiCard
          label="TDS Deducted"
          value={formatINR(payoutSummary.totalTds ?? 0)}
          accent="blue"
        />
        <KpiCard
          label="Net Payable"
          value={formatINR(payoutSummary.totalPayable ?? 0)}
          accent="teal"
        />
        <KpiCard
          label="Total Paid"
          value={formatINR(payoutSummary.totalPaid ?? 0)}
          accent="emerald"
        />
        <KpiCard
          label="Pending Payment"
          value={formatINR(payoutSummary.totalPending ?? 0)}
          accent="rose"
          active={payoutStatus === 'PENDING'}
          onClick={() => setPayoutStatus(payoutStatus === 'PENDING' ? '' : 'PENDING')}
        />
      </div>

      <FilterBar>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-5">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={payoutSearchInput}
              onChange={(e) => setPayoutSearchInput(e.target.value)}
              placeholder="Search EPC name, beneficiary, PAN, remarks, #..."
              className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <Select
            aria-label="Filter by financial year"
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            size="md"
            wrapperClassName="lg:col-span-3"
          >
            <option value="">All Financial Years</option>
            {financialYears.map((fy) => (
              <option key={fy} value={fy}>
                {fy}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by payout status"
            value={payoutStatus}
            onChange={(e) => setPayoutStatus(e.target.value)}
            size="md"
            wrapperClassName="lg:col-span-3"
          >
            <option value="">All Payouts</option>
            <option value="PAID">Paid in Full</option>
            <option value="PENDING">Pending Balance</option>
            <option value="VARIANCE">Formula / Variance</option>
          </Select>

          <div className="lg:col-span-1 flex justify-end">
            {(fyFilter || payoutSearch || payoutStatus) && (
              <button
                type="button"
                onClick={() => {
                  setFyFilter('');
                  setPayoutSearchInput('');
                  setPayoutSearch('');
                  setPayoutStatus('');
                }}
                title="Reset payout filters"
                className="h-9 px-2.5 text-slate-500 hover:text-slate-800 border border-slate-300 rounded-lg bg-white"
              >
                <FilterX className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </FilterBar>

      {lPayouts && <LoadingSkeleton />}
      {ePayouts && <ErrorState message={(ePayouts as Error).message} />}
      {!lPayouts && !ePayouts && (
        <DataTable
          data={payouts}
          pageSize={25}
          emptyTitle="No payout vouchers found"
          columns={[
            {
              id: 'serial',
              header: 'No / FY',
              cell: ({ row }) => (
                <div>
                  <div className="font-mono font-semibold text-slate-900">
                    #{row.original.serialNo || '—'}
                  </div>
                  <div className="text-[11px] text-slate-500">{row.original.financialYear}</div>
                </div>
              ),
            },
            {
              id: 'date',
              header: 'Date',
              cell: ({ row }) => (
                <span className="tabular-nums text-xs whitespace-nowrap">
                  {formatDateIST(row.original.transactionDate)}
                </span>
              ),
            },
            {
              id: 'epcName',
              header: 'EPC / Partner Name',
              cell: ({ row }) => (
                <div className="min-w-[180px]">
                  <div className="font-medium text-slate-900">{row.original.epcName}</div>
                  {row.original.beneficiaryName && (
                    <div className="text-[11px] text-slate-500">
                      Payee: {row.original.beneficiaryName}
                    </div>
                  )}
                </div>
              ),
            },
            {
              id: 'policyTill',
              header: 'Policy Till',
              cell: ({ row }) => (
                <span className="tabular-nums text-xs whitespace-nowrap">
                  {formatDateIST(row.original.policyTillDate)}
                </span>
              ),
            },
            {
              id: 'gross',
              header: 'Gross',
              cell: ({ row }) => (
                <span className="tabular-nums font-medium">
                  {formatINR(row.original.grossAmount)}
                </span>
              ),
            },
            {
              id: 'tds',
              header: 'TDS',
              cell: ({ row }) => (
                <span className="tabular-nums text-slate-600">
                  {Number(row.original.tdsAmount) > 0 ? formatINR(row.original.tdsAmount) : '—'}
                </span>
              ),
            },
            {
              id: 'payable',
              header: 'Net Payable',
              cell: ({ row }) => (
                <span className="tabular-nums font-semibold text-slate-900">
                  {formatINR(row.original.payableAmount)}
                </span>
              ),
            },
            {
              id: 'paid',
              header: 'Paid',
              cell: ({ row }) => {
                const pending = Number(row.original.unallocatedAmount || 0);
                return (
                  <div>
                    <div className="tabular-nums font-semibold text-emerald-700">
                      {formatINR(row.original.paidAmount)}
                    </div>
                    {pending > 0 && (
                      <div className="text-[11px] text-rose-700 font-medium tabular-nums">
                        Due: {formatINR(pending)}
                      </div>
                    )}
                  </div>
                );
              },
            },
            {
              id: 'paidDate',
              header: 'Paid Date',
              cell: ({ row }) => (
                <span className="tabular-nums text-xs whitespace-nowrap">
                  {formatDateIST(row.original.paymentDate)}
                </span>
              ),
            },
            {
              id: 'pan',
              header: 'PAN',
              cell: ({ row }) => (
                <span className="font-mono text-xs text-slate-600">
                  {row.original.panMasked || '—'}
                </span>
              ),
            },
            {
              id: 'remarks',
              header: 'Remarks / Pay Slip',
              cell: ({ row }) => (
                <div className="space-y-1">
                  {row.original.formulaError && (
                    <StatusBadge status={row.original.formulaError} />
                  )}
                  {Number(row.original.unallocatedAmount || 0) > 0 && (
                    <StatusBadge status="PENDING" />
                  )}
                  {row.original.paySlipDocument && (
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(row.original.paySlipDocument)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
                    >
                      <Eye className="w-3 h-3" />
                      View Slip
                    </button>
                  )}
                  {row.original.remarks && (
                    <div className="text-[11px] text-slate-600 max-w-[180px]">
                      {row.original.remarks}
                    </div>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {/* Register Agent Modal */}
      <Modal open={open} onClose={() => setOpen(false)} title="Register Referral Agent">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
            <input
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone *</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
            <input
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">PAN Number</label>
            <input
              maxLength={10}
              value={form.panNumber}
              onChange={(e) =>
                setForm({
                  ...form,
                  panNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                })
              }
              placeholder="ABCDE1234F"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg font-mono uppercase"
            />
            {form.panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(form.panNumber) && (
              <div className="text-[10px] text-amber-700 mt-0.5">
                Standard PAN format: 5 letters + 4 digits + 1 letter
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 pt-2">
            <input
              id="commElig"
              type="checkbox"
              checked={form.commissionEligible}
              onChange={(e) => setForm({ ...form, commissionEligible: e.target.checked })}
            />
            <label htmlFor="commElig" className="text-xs text-slate-700">
              Commission Eligible
            </label>
          </div>
          {form.commissionEligible && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Commission Rate (%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                onKeyDown={preventNegativeKey}
                value={form.commissionRatePercent}
                onChange={(e) => setForm({ ...form, commissionRatePercent: e.target.value })}
                className="w-full h-9 px-3 border border-slate-300 rounded-lg"
              />
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Remarks / Notes
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Bank/payout preferences, referral arrangement, or any remarks..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-9 px-3.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.fullName || !form.phone || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="h-9 px-4 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Register Agent
          </button>
        </div>
      </Modal>

      {/* Add Payout Voucher Modal */}
      <Modal
        open={voucherOpen}
        onClose={() => setVoucherOpen(false)}
        title="Add Agent Payout Voucher"
      >
        {voucherErr && (
          <div className="mb-3 p-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">
            {voucherErr}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year *</label>
            <Select
              value={voucherForm.financialYear}
              onChange={(e) => setVoucherForm({ ...voucherForm, financialYear: e.target.value })}
              size="md"
            >
              <option value="FY 2026-27">FY 2026-27</option>
              <option value="FY 2025-26">FY 2025-26</option>
              <option value="FY 2024-25">FY 2024-25</option>
              <option value="FY 2023-24">FY 2023-24</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Voucher No.</label>
            <input
              value={voucherForm.serialNo}
              onChange={(e) => setVoucherForm({ ...voucherForm, serialNo: e.target.value })}
              placeholder="e.g. 150"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2 relative">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              EPC / Partner Name * <span className="text-slate-400 font-normal">(Search & auto-fetch details)</span>
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={voucherForm.epcName}
                onFocus={() => setEpcDropdownOpen(true)}
                onBlur={() => setTimeout(() => setEpcDropdownOpen(false), 160)}
                onChange={(e) => {
                  setVoucherForm({ ...voucherForm, epcName: e.target.value, referralAgentId: '' });
                  setSelectedEpcMeta(null);
                  setEpcDropdownOpen(true);
                }}
                placeholder="Type to search EPC / Agent (e.g. VRAJ DHRUV, VASIM DOI)..."
                className="w-full h-9 pl-8 pr-8 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
              />
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setEpcDropdownOpen((v) => !v);
                }}
                aria-label="Toggle EPC dropdown"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {epcDropdownOpen && filteredEpcOptions.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-[var(--ivy-shadow-popover)] z-50 max-h-52 overflow-y-auto divide-y divide-slate-100">
                {filteredEpcOptions.map((opt) => (
                  <button
                    key={opt.epcName}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setVoucherForm((prev) => ({
                        ...prev,
                        epcName: opt.epcName,
                        referralAgentId: opt.referralAgentId || '',
                        beneficiaryName: opt.beneficiaryName || prev.beneficiaryName,
                      }));
                      setSelectedEpcMeta({
                        agentCode: opt.agentCode,
                        lastPanMasked: opt.panMasked,
                        lastGross: opt.lastGross,
                      });
                      setEpcDropdownOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50/70 transition-colors flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{opt.epcName}</div>
                      {opt.beneficiaryName && (
                        <div className="text-[11px] text-slate-500 truncate">
                          Payee: {opt.beneficiaryName}
                          {opt.panMasked ? ` · PAN: ${opt.panMasked}` : ''}
                        </div>
                      )}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded shrink-0 ${
                        opt.agentCode
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {opt.agentCode ? opt.agentCode : 'History'}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {selectedEpcMeta && (
              <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-600">
                {selectedEpcMeta.agentCode && (
                  <span className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded-md font-medium">
                    Linked Agent: {selectedEpcMeta.agentCode}
                  </span>
                )}
                {selectedEpcMeta.lastPanMasked && (
                  <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md font-mono">
                    PAN on file: {selectedEpcMeta.lastPanMasked}
                  </span>
                )}
                {selectedEpcMeta.lastGross !== undefined && (
                  <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md tabular-nums">
                    Last Gross: {formatINR(selectedEpcMeta.lastGross)}
                  </span>
                )}
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Transaction Date</label>
            <input
              type="date"
              value={voucherForm.transactionDate}
              onChange={(e) => setVoucherForm({ ...voucherForm, transactionDate: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Policy Till Date</label>
            <input
              type="date"
              value={voucherForm.policyTillDate}
              onChange={(e) => setVoucherForm({ ...voucherForm, policyTillDate: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Gross Amount (₹) *</label>
            <input
              type="number"
              min="0"
              step="0.01"
              onKeyDown={preventNegativeKey}
              value={voucherForm.grossAmount}
              onChange={(e) => setVoucherForm({ ...voucherForm, grossAmount: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700">TDS Amount (₹)</label>
              <div className="flex items-center gap-1">
                {[0, 2, 5].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      const g = Number(voucherForm.grossAmount || 0);
                      const tdsVal = pct === 0 ? 0 : Math.round((g * pct) / 100);
                      setVoucherForm({ ...voucherForm, tdsAmount: String(tdsVal) });
                    }}
                    className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 rounded transition-colors"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              onKeyDown={preventNegativeKey}
              value={voucherForm.tdsAmount}
              onChange={(e) => setVoucherForm({ ...voucherForm, tdsAmount: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Paid Amount (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              onKeyDown={preventNegativeKey}
              value={voucherForm.paidAmount}
              onChange={(e) => setVoucherForm({ ...voucherForm, paidAmount: e.target.value })}
              placeholder="Defaults to Net Payable"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Paid Date</label>
            <input
              type="date"
              value={voucherForm.paymentDate}
              onChange={(e) => setVoucherForm({ ...voucherForm, paymentDate: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Payout Person / Payee</label>
            <input
              value={voucherForm.beneficiaryName}
              onChange={(e) => setVoucherForm({ ...voucherForm, beneficiaryName: e.target.value })}
              placeholder="Auto-filled when EPC is selected, or enter payee name"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Pay Slip Attachment <span className="text-slate-400 font-normal">(PDF, PNG, JPG — max 15 MB)</span>
            </label>
            {slipFile ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs">
                <span className="truncate font-medium text-emerald-900">
                  {slipFile.name} ({(slipFile.size / 1024).toFixed(1)} KB)
                </span>
                <button
                  type="button"
                  onClick={() => setSlipFile(null)}
                  aria-label="Remove pay slip"
                  className="text-slate-500 hover:text-rose-700 p-0.5 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 h-10 px-3 border border-dashed border-slate-300 rounded-lg bg-slate-50/60 hover:bg-slate-100/70 text-xs text-slate-600 cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                <span>Click to attach pay slip / bank receipt</span>
                <input
                  type="file"
                  accept={ALLOWED_DOC_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (!picked) return;
                    const err = validateDocumentFile(picked);
                    if (err) {
                      setVoucherErr(err);
                      return;
                    }
                    setVoucherErr('');
                    setSlipFile(picked);
                  }}
                />
              </label>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input
              value={voucherForm.remarks}
              onChange={(e) => setVoucherForm({ ...voucherForm, remarks: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          {(() => {
            const g = Number(voucherForm.grossAmount || 0);
            const t = Number(voucherForm.tdsAmount || 0);
            const net = g - t;
            const p =
              voucherForm.paidAmount !== '' ? Number(voucherForm.paidAmount) : net;
            const due = Math.max(0, net - p);
            return (
              <div className="sm:col-span-2 grid grid-cols-3 gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div>
                  <div className="text-[10px] text-slate-500">Net Payable</div>
                  <div className="font-semibold text-slate-900 tabular-nums">{formatINR(net)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Paid Now</div>
                  <div className="font-semibold text-emerald-700 tabular-nums">{formatINR(p)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Pending Balance</div>
                  <div
                    className={`font-semibold tabular-nums ${
                      due > 0 ? 'text-rose-700' : 'text-slate-600'
                    }`}
                  >
                    {formatINR(due)}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setVoucherOpen(false)}
            className="h-9 px-3.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!voucherForm.epcName || !voucherForm.grossAmount || createVoucherMut.isPending}
            onClick={() => createVoucherMut.mutate()}
            className="h-9 px-4 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50"
          >
            {createVoucherMut.isPending ? 'Saving...' : 'Save Payout Voucher'}
          </button>
        </div>
      </Modal>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
}
