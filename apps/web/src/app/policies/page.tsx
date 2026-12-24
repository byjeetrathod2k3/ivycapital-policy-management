'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Calendar,
  FilterX,
  Plus,
  Search,
} from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { getMonthBounds, getRollingBounds, toIstDateString } from '@/lib/date-presets';
import { buildExportFileName, exportRowsToExcel, fetchAllPaginatedForExport } from '@/lib/excel-export';
import {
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
  formatRelativeExpiry,
  preventNegativeKey,
  sanitizeNonNegative,
} from '@/components/ui/Primitives';

type PolicyTab = 'ALL' | 'EXPIRING' | 'EXPIRED' | 'ACTIVE';

function getExpiryCountdown(
  expiryDateStr: string,
  referenceDateIst?: string,
  policyStatus?: string,
) {
  if (policyStatus === 'RENEWED') {
    return { label: 'Renewed', tone: 'bg-blue-50 text-blue-700 border-blue-200' };
  }
  if (policyStatus === 'CANCELLED') {
    return { label: 'Cancelled', tone: 'bg-slate-100 text-slate-600 border-slate-300' };
  }
  const rel = formatRelativeExpiry(expiryDateStr, {
    mode: 'expired',
    referenceDateIso: referenceDateIst || toIstDateString(new Date()),
  });
  if (!rel) {
    return { label: '—', tone: 'bg-slate-50 text-slate-600 border-slate-200' };
  }
  if (rel.diffDays < 0) {
    return { label: rel.label, tone: 'bg-rose-50 text-rose-700 border-rose-200' };
  }
  if (rel.diffDays === 0) {
    return { label: 'Expires Today', tone: 'bg-amber-50 text-amber-800 border-amber-300' };
  }
  if (rel.diffDays <= 15) {
    return { label: rel.label, tone: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (rel.diffDays <= 30) {
    return { label: rel.label, tone: 'bg-blue-50 text-blue-700 border-blue-200' };
  }
  return { label: rel.label, tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
}

export default function PoliciesPage() {
  const qc = useQueryClient();
  const currentMonth = useMemo(() => getMonthBounds(0), []);
  const nextMonth = useMemo(() => getMonthBounds(1), []);
  const next30Bounds = useMemo(() => getRollingBounds(30), []);
  const last30Bounds = useMemo(() => getRollingBounds(-30), []);

  const [tab, setTab] = useState<PolicyTab>('ALL');
  const [expiryFrom, setExpiryFrom] = useState<string>('');
  const [expiryTo, setExpiryTo] = useState<string>('');
  const [search, setSearch] = useState('');
  const [providerId, setProviderId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [reconciliation, setReconciliation] = useState('');
  const [sortBy, setSortBy] = useState('expiry_asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    customerId: '',
    providerId: '',
    quotationId: '',
    policyNumber: '',
    startDate: new Date().toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    netPremium: '',
    insurerTaxAmount: '',
    totalPolicyAmount: '',
    confirmationEvidence: 'Insurer policy PDF received',
  });

  const filterParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('tab', tab);
    p.set('sortBy', sortBy);
    if (expiryFrom) p.set('expiryFrom', expiryFrom);
    if (expiryTo) p.set('expiryTo', expiryTo);
    if (providerId) p.set('providerId', providerId);
    if (categoryId) p.set('categoryId', categoryId);
    if (reconciliation) p.set('reconciliation', reconciliation);
    if (search.trim()) p.set('search', search.trim());
    return p;
  }, [tab, sortBy, expiryFrom, expiryTo, providerId, categoryId, reconciliation, search]);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams(filterParams.toString());
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    return p.toString();
  }, [filterParams, page, pageSize]);

  const handleExportExcel = async () => {
    const rows = await fetchAllPaginatedForExport<any>('/policies', filterParams);
    const catName = categoryId ? categories?.find((c: any) => c.id === categoryId)?.name : undefined;
    const provName = providerId ? providers?.find((p: any) => p.id === providerId)?.name : undefined;
    const fileName = buildExportFileName('Policies', [
      tab.replace(/_/g, ' '),
      catName,
      provName,
      reconciliation ? reconciliation.replace(/_/g, ' ') : undefined,
      search.trim() ? `Search ${search.trim()}` : undefined,
    ]);
    exportRowsToExcel({
      rows,
      fileName,
      sheetName: 'Policies',
      columns: [
        { header: 'Policy #', value: (p) => p.policyNumber },
        { header: 'Customer Name', value: (p) => p.customer?.fullName },
        { header: 'Customer Code', value: (p) => p.customer?.customerCode },
        { header: 'Insurer', value: (p) => p.provider?.name },
        { header: 'Category', value: (p) => p.category?.name },
        { header: 'Start Date', value: (p) => formatDateIST(p.startDate) },
        { header: 'Expiry Date', value: (p) => formatDateIST(p.expiryDate) },
        { header: 'Expiry Status', value: (p) => formatRelativeExpiry(p.expiryDate)?.label },
        { header: 'Net Premium (INR)', value: (p) => Number(p.netPremium ?? 0) },
        { header: 'GST / Tax (INR)', value: (p) => Number(p.insurerTaxAmount ?? 0) },
        { header: 'Total Amount (INR)', value: (p) => Number(p.totalPolicyAmount ?? 0) },
        { header: 'Policy Status', value: (p) => p.status },
        { header: 'Payment Recon', value: (p) => p.paymentReconciliationStatus },
      ],
    });
  };

  const { data: policiesResp, isLoading, error } = useQuery({
    queryKey: ['policies', queryParams],
    queryFn: () => apiRequestWithMeta<any[]>(`/policies?${queryParams}`),
    placeholderData: (prev) => prev,
  });

  const { data: providers } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<any[]>('/providers'),
  });
  const { data: categories } = useQuery({
    queryKey: ['insurance-categories'],
    queryFn: () => apiRequest<any[]>('/insurance-categories'),
  });
  const { data: customersResp } = useQuery({
    queryKey: ['customers', 'pol-dd'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
    enabled: createOpen,
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/policies', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          quotationId: form.quotationId || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['policies'] });
      setCreateOpen(false);
      setFormError('');
    },
    onError: (err: any) => setFormError(err?.message || 'Failed to record policy'),
  });

  const policies = policiesResp?.data || [];
  const meta = policiesResp?.meta || { page: 1, pageSize: 25, total: 0, totalPages: 1 };
  const summary = (policiesResp?.summary || {
    allCount: 0,
    expiringCount: 0,
    expiredCount: 0,
    activeCount: 0,
    totalPolicyAmount: '0.00',
  }) as {
    allCount: number;
    expiringCount: number;
    expiredCount: number;
    activeCount: number;
    totalPolicyAmount: string;
    referenceDateIst?: string;
  };

  const applyPreset = (preset: 'THIS_MONTH' | 'NEXT_MONTH' | 'NEXT_30' | 'LAST_30' | 'ALL') => {
    setPage(1);
    if (preset === 'THIS_MONTH') {
      setExpiryFrom(currentMonth.from);
      setExpiryTo(currentMonth.to);
    } else if (preset === 'NEXT_MONTH') {
      setExpiryFrom(nextMonth.from);
      setExpiryTo(nextMonth.to);
      setTab('EXPIRING');
    } else if (preset === 'NEXT_30') {
      setExpiryFrom(next30Bounds.from);
      setExpiryTo(next30Bounds.to);
      setTab('EXPIRING');
    } else if (preset === 'LAST_30') {
      setExpiryFrom(last30Bounds.from);
      setExpiryTo(last30Bounds.to);
      setTab('EXPIRED');
    } else {
      setExpiryFrom('');
      setExpiryTo('');
    }
  };

  const resetAllFilters = () => {
    setTab('ALL');
    setExpiryFrom('');
    setExpiryTo('');
    setSearch('');
    setProviderId('');
    setCategoryId('');
    setReconciliation('');
    setSortBy('expiry_asc');
    setPage(1);
  };

  const tabItems: Array<{ key: PolicyTab; label: string; count: number; badgeTone: string }> = [
    { key: 'ALL', label: 'All Policies', count: summary.allCount, badgeTone: 'bg-slate-200 text-slate-800' },
    { key: 'EXPIRING', label: 'Expiring', count: summary.expiringCount, badgeTone: 'bg-amber-100 text-amber-800' },
    { key: 'EXPIRED', label: 'Expired', count: summary.expiredCount, badgeTone: 'bg-rose-100 text-rose-800' },
    { key: 'ACTIVE', label: 'Active', count: summary.activeCount, badgeTone: 'bg-emerald-100 text-emerald-800' },
  ];

  const startItem = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const endItem = Math.min(meta.total, meta.page * meta.pageSize);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Policy Portfolio & Expiry Tracker"
        subtitle="Monitor expiring and expired policies across custom date ranges, insurers, categories, and payment status"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton onExport={handleExportExcel} />
            <button
              type="button"
              onClick={() => {
                setFormError('');
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Issued Policy
            </button>
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard
          label="Expiring in Selected Range"
          value={summary.expiringCount.toLocaleString('en-IN')}
          hint={expiryFrom || expiryTo ? `${expiryFrom || '...'} to ${expiryTo || '...'}` : 'All upcoming'}
          accent="amber"
          active={tab === 'EXPIRING'}
          onClick={() => {
            setTab('EXPIRING');
            setPage(1);
          }}
        />
        <KpiCard
          label="Expired in Selected Range"
          value={summary.expiredCount.toLocaleString('en-IN')}
          hint={expiryFrom || expiryTo ? `${expiryFrom || '...'} to ${expiryTo || '...'}` : 'All past due'}
          accent="rose"
          active={tab === 'EXPIRED'}
          onClick={() => {
            setTab('EXPIRED');
            setPage(1);
          }}
        />
        <KpiCard
          label="Active Policies in Range"
          value={summary.activeCount.toLocaleString('en-IN')}
          hint={`Total matching filters: ${summary.allCount.toLocaleString('en-IN')}`}
          accent="emerald"
          active={tab === 'ACTIVE'}
          onClick={() => {
            setTab('ACTIVE');
            setPage(1);
          }}
        />
        <KpiCard
          label="Total Policy Value (Tab)"
          value={formatINR(summary.totalPolicyAmount)}
          hint={`${meta.total.toLocaleString('en-IN')} policies in current view`}
          accent="blue"
          active={tab === 'ALL'}
          onClick={() => {
            setTab('ALL');
            setPage(1);
          }}
        />
      </div>

      {/* Tabs + Date Presets */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3">
          {/* Status Tabs */}
          <div className="flex flex-wrap items-center gap-1.5" role="tablist">
            {tabItems.map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(t.key);
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-mono rounded-full ${
                      active ? 'bg-white/20 text-white' : t.badgeTone
                    }`}
                  >
                    {t.count.toLocaleString('en-IN')}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Dynamic Quick Date Range Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 mr-1">
              <Calendar className="w-3.5 h-3.5" />
              Presets:
            </span>
            {[
              { id: 'THIS_MONTH' as const, label: currentMonth.label, from: currentMonth.from, to: currentMonth.to },
              { id: 'NEXT_MONTH' as const, label: nextMonth.label, from: nextMonth.from, to: nextMonth.to },
              { id: 'NEXT_30' as const, label: 'Next 30d', from: next30Bounds.from, to: next30Bounds.to },
              { id: 'LAST_30' as const, label: 'Last 30d', from: last30Bounds.from, to: last30Bounds.to },
              { id: 'ALL' as const, label: 'All Dates', from: '', to: '' },
            ].map((preset) => {
              const isActive = expiryFrom === preset.from && expiryTo === preset.to;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className={`h-7 px-2.5 text-xs rounded-lg border transition-colors ${
                    isActive
                      ? 'bg-blue-50 border-blue-300 text-blue-800 font-medium shadow-2xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Aligned Responsive Multi-Filter Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-2 md:col-span-4 lg:col-span-4">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Search Policy / Customer / Vehicle
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search policy #, customer, phone, vehicle #..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-lg-lg focus:outline-none focus:ring-2 focus:ring-blue-500/15 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Expiry From</label>
            <input
              type="date"
              value={expiryFrom}
              onChange={(e) => {
                setExpiryFrom(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Expiry To</label>
            <input
              type="date"
              value={expiryTo}
              onChange={(e) => {
                setExpiryTo(e.target.value);
                setPage(1);
              }}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Insurer</label>
            <Select
              value={providerId}
              onChange={(e) => {
                setProviderId(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All Insurers</option>
              {(providers || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Category</label>
            <Select
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All Categories</option>
              {(categories || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment Recon</label>
            <Select
              value={reconciliation}
              onChange={(e) => {
                setReconciliation(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All</option>
              <option value="RECONCILED">RECONCILED</option>
              <option value="PENDING">PENDING</option>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Sort By</label>
            <Select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="expiry_asc">Expiry: Soonest First</option>
              <option value="expiry_desc">Expiry: Latest First</option>
              <option value="amount_desc">Amount: High to Low</option>
              <option value="newest">Recently Added</option>
            </Select>
          </div>

          <div className="sm:col-span-2 md:col-span-4 lg:col-span-6 flex items-center justify-between sm:justify-end gap-3">
            <span className="text-[11px] text-slate-500 truncate">
              {expiryFrom || expiryTo
                ? `Window: ${expiryFrom || 'Start'} → ${expiryTo || 'End'}`
                : 'Showing all expiry dates'}
            </span>
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition-colors shrink-0"
            >
              <FilterX className="w-3.5 h-3.5" />
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {/* Results Table (Desktop) + Responsive Cards (Mobile) */}
      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}

      {!isLoading && !error && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[var(--ivy-shadow-card)]">
          {policies.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No policies match the selected tab and filters. Try adjusting the expiry date range or resetting filters.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50/90 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px] font-semibold">
                    <tr>
                      <th className="px-3 py-2.5">Policy & Insurer</th>
                      <th className="px-3 py-2.5">Customer</th>
                      <th className="px-3 py-2.5">Asset / Vehicle</th>
                      <th className="px-3 py-2.5">Policy Period</th>
                      <th className="px-3 py-2.5">Expiry Window</th>
                      <th className="px-3 py-2.5 text-right">Policy Amount</th>
                      <th className="px-3 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policies.map((p) => {
                      const countdown = getExpiryCountdown(p.expiryDate, summary.referenceDateIst, p.status);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-semibold text-slate-900">{p.policyNumber}</div>
                            <div className="text-[11px] text-slate-500">
                              {p.provider?.name || '—'}
                              {p.category?.name ? ` • ${p.category.name}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            {p.customer ? (
                              <div>
                                <Link
                                  href={`/customers/${p.customer.id}`}
                                  className="font-medium text-blue-700 hover:underline"
                                >
                                  {p.customer.fullName}
                                </Link>
                                <div className="text-[11px] text-slate-500 font-mono">
                                  {p.customer.customerCode}
                                  {p.customer.contacts?.[0]?.phone ? ` • ${p.customer.contacts[0].phone}` : ''}
                                </div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700">
                            {p.asset?.registrationNumber || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
                            <div>{formatDateIST(p.startDate)}</div>
                            <div className="text-slate-900 font-semibold">→ {formatDateIST(p.expiryDate)}</div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-md ${countdown.tone}`}>
                              {countdown.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                            <div className="font-semibold text-slate-900">
                              {formatINR(p.totalPolicyAmount)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Net {formatINR(p.netPremium)} + GST {formatINR(p.insurerTaxAmount)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-col items-start gap-1">
                              <StatusBadge status={p.status} />
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                                  p.paymentReconciliationStatus === 'RECONCILED'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {p.paymentReconciliationStatus}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card View */}
              <div className="md:hidden divide-y divide-slate-200">
                {policies.map((p) => {
                  const countdown = getExpiryCountdown(p.expiryDate, summary.referenceDateIst, p.status);
                  return (
                    <div key={p.id} className="p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono font-semibold text-slate-900">{p.policyNumber}</div>
                          <div className="text-[11px] text-slate-500">{p.provider?.name}</div>
                        </div>
                        <span className={`px-2 py-0.5 text-[10px] font-medium border rounded-md ${countdown.tone}`}>
                          {countdown.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        {p.customer ? (
                          <Link href={`/customers/${p.customer.id}`} className="font-medium text-blue-700 hover:underline">
                            {p.customer.fullName}
                          </Link>
                        ) : (
                          <span>—</span>
                        )}
                        <span className="tabular-nums font-semibold">{formatINR(p.totalPolicyAmount)}</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span className="tabular-nums">
                          {formatDateIST(p.startDate)} → {formatDateIST(p.expiryDate)}
                        </span>
                        <StatusBadge status={p.status} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Footer */}
              <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600">
                <div>
                  Showing <span className="font-mono font-semibold">{startItem}</span>–
                  <span className="font-mono font-semibold">{endItem}</span> of{' '}
                  <span className="font-mono font-semibold">{meta.total.toLocaleString('en-IN')}</span> policies
                </div>
                <div className="flex items-center gap-2">
                  <Select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    size="sm"
                    wrapperClassName="w-[105px]"
                  >
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                  </Select>
                  <button
                    type="button"
                    disabled={meta.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 h-8 px-2.5 border border-slate-300 bg-white rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <span className="font-mono">
                    {meta.page} / {meta.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={meta.page >= meta.totalPages}
                    onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
                    className="inline-flex items-center gap-1 h-8 px-2.5 border border-slate-300 bg-white rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Record Issued Policy Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Record Insurer-Issued Policy" maxWidth="max-w-2xl">
        {formError && (
          <div className="mb-3 p-2 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {formError}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer *</label>
            <Select
              value={form.customerId}
              onChange={(e) => setForm({ ...form, customerId: e.target.value })}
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Provider *</label>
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Policy Number *</label>
            <input
              value={form.policyNumber}
              onChange={(e) => setForm({ ...form, policyNumber: e.target.value })}
              placeholder="ICICI/MOT/2026/9901"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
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
                const net = sanitizeNonNegative(e.target.value);
                const tax = net ? (Number(net) * 0.18).toFixed(2) : '';
                const total = net ? (Number(net) * 1.18).toFixed(2) : '';
                setForm({ ...form, netPremium: net, insurerTaxAmount: tax, totalPolicyAmount: total });
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurer GST (INR)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.insurerTaxAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => {
                const tax = sanitizeNonNegative(e.target.value);
                const total = (Number(form.netPremium || 0) + Number(tax || 0)).toFixed(2);
                setForm({ ...form, insurerTaxAmount: tax, totalPolicyAmount: total });
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Total Policy Amount</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.totalPolicyAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setForm({ ...form, totalPolicyAmount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Start Date *</label>
            <input
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date *</label>
            <input
              type="date"
              value={form.expiryDate}
              onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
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
            disabled={!form.customerId || !form.providerId || !form.policyNumber || !form.netPremium || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Save Policy
          </button>
        </div>
      </Modal>
    </div>
  );
}
