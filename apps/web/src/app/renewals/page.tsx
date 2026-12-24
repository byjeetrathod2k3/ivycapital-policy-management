'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  FilterX,
  HelpCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { getMonthBounds, getRollingBounds } from '@/lib/date-presets';
import { buildExportFileName, exportRowsToExcel, fetchAllPaginatedForExport } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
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
} from '@/components/ui/Primitives';

type WindowKey =
  | 'UPCOMING'
  | 'OVERDUE'
  | 'PENDING_VERIFICATION'
  | 'DUE_7'
  | 'DUE_30'
  | 'DUE_90'
  | 'LOST'
  | 'HISTORICAL'
  | 'CUSTOM'
  | 'ALL';

const WINDOW_LABELS: Record<WindowKey, string> = {
  UPCOMING: 'All Upcoming',
  OVERDUE: 'Overdue',
  PENDING_VERIFICATION: 'Pending Verification',
  DUE_7: 'Next 7 Days',
  DUE_30: 'Next 30 Days',
  DUE_90: 'Next 90 Days',
  LOST: 'Lost',
  HISTORICAL: 'Historical',
  CUSTOM: 'Custom Range',
  ALL: 'All History',
};

export default function RenewalsPage() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <RenewalsContent />
    </Suspense>
  );
}

function RenewalsContent() {
  const qc = useQueryClient();
  const notch = useNotch();
  const searchParams = useSearchParams();
  const initialSearch = searchParams.get('search') || '';

  const [windowFilter, setWindowFilter] = useState<WindowKey>(initialSearch ? 'ALL' : 'UPCOMING');
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('expiryAsc');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [showGuide, setShowGuide] = useState(false);
  const [completeTarget, setCompleteTarget] = useState<any>(null);
  const [renewedPolicyId, setRenewedPolicyId] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filterParams = (() => {
    const p = new URLSearchParams();
    p.set('window', windowFilter);
    p.set('sortBy', sortBy);
    if (debouncedSearch) p.set('search', debouncedSearch);
    if (statusFilter) p.set('status', statusFilter);
    if (categoryFilter) p.set('categoryId', categoryFilter);
    if (providerFilter) p.set('providerId', providerFilter);
    if (windowFilter === 'CUSTOM') {
      if (fromDate) p.set('fromDate', fromDate);
      if (toDate) p.set('toDate', toDate);
    }
    return p;
  })();

  const queryString = (() => {
    const p = new URLSearchParams(filterParams.toString());
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    return p.toString();
  })();

  const handleExportExcel = async () => {
    const rows = await fetchAllPaginatedForExport<any>('/renewals', filterParams);
    const windowLabels: Record<string, string> = {
      UPCOMING: 'Upcoming',
      OVERDUE: 'Overdue',
      DUE_7: 'Due 7 Days',
      DUE_15: 'Due 15 Days',
      DUE_30: 'Due 30 Days',
      DUE_60: 'Due 60 Days',
      DUE_90: 'Due 90 Days',
      PENDING_VERIFICATION: 'Pending Verification',
      LOST: 'Lost',
      HISTORICAL: 'Historical',
      CUSTOM: fromDate || toDate ? `${fromDate || 'Start'} to ${toDate || 'End'}` : 'Custom Range',
      ALL: 'All History',
    };
    const statusLabels: Record<string, string> = {
      EXPIRING: 'Expiring',
      SCHEDULED: 'Scheduled',
      IN_PROGRESS: 'In Progress',
      QUOTED: 'Quoted',
      CONVERTED: 'Converted',
      EXPIRED: 'Expired',
      CANCELLED: 'Cancelled',
    };
    const catName = categoryFilter
      ? summary?.categories?.find((c: any) => c.id === categoryFilter)?.name
      : undefined;
    const provName = providerFilter
      ? summary?.providers?.find((p: any) => p.id === providerFilter)?.name
      : undefined;
    const fileName = buildExportFileName('Renewals', [
      windowLabels[windowFilter] || windowFilter,
      statusFilter ? statusLabels[statusFilter] || statusFilter : undefined,
      catName,
      provName,
      debouncedSearch ? `Search ${debouncedSearch}` : undefined,
    ]);
    const count = exportRowsToExcel({
      rows,
      fileName,
      sheetName: 'Renewals',
      columns: [
        { header: 'Renewal #', value: (r) => r.renewalNumber },
        { header: 'Customer Name', value: (r) => r.customer?.fullName },
        { header: 'Customer Code', value: (r) => r.customer?.customerCode },
        { header: 'Mobile', value: (r) => r.customer?.contacts?.[0]?.phone },
        { header: 'Policy #', value: (r) => r.policy?.policyNumber },
        { header: 'Policy Category', value: (r) => r.policy?.category?.name },
        { header: 'Insurer', value: (r) => r.policy?.provider?.name },
        { header: 'Expiry Date', value: (r) => formatDateIST(r.expiryDate) },
        { header: 'Urgency', value: (r) => formatRelativeExpiry(r.expiryDate, { mode: 'overdue' })?.label },
        { header: 'Premium (INR)', value: (r) => Number(r.policy?.totalPolicyAmount ?? 0) },
        { header: 'Stage', value: (r) => r.status },
        { header: 'Exclusion / Note', value: (r) => r.exclusionReason },
      ],
    });
    notch.success('Excel Exported', `Downloaded ${count.toLocaleString('en-IN')} filtered renewal records.`);
  };

  const { data: renewalsResp, isLoading, error } = useQuery({
    queryKey: ['renewals', queryString],
    queryFn: () => apiRequestWithMeta<any[]>(`/renewals?${queryString}`),
    placeholderData: (prev) => prev,
  });

  const { data: policies } = useQuery({
    queryKey: ['policies', 'renewal-linker'],
    queryFn: () => apiRequest<any[]>('/policies?page=1&pageSize=100'),
    enabled: Boolean(completeTarget),
  });

  const renewals = renewalsResp?.data || [];
  const meta: any = renewalsResp?.meta || {};
  const summary = meta.summary || {};
  const facets = meta.facets || { categories: [], providers: [] };
  const totalPages = meta.totalPages || 1;
  const total = meta.total || 0;

  const completeMut = useMutation({
    mutationFn: () =>
      apiRequest(`/renewals/${completeTarget.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ renewedPolicyId }),
      }),
    onSuccess: () => {
      notch.success('Renewal Completed', 'Policy marked as renewed and case converted');
      qc.invalidateQueries({ queryKey: ['renewals'] });
      qc.invalidateQueries({ queryKey: ['policies'] });
      setCompleteTarget(null);
      setRenewedPolicyId('');
    },
  });

  const resetFilters = () => {
    setWindowFilter('UPCOMING');
    setSearchInput('');
    setDebouncedSearch('');
    setStatusFilter('');
    setCategoryFilter('');
    setProviderFilter('');
    setFromDate('');
    setToDate('');
    setSortBy('expiryAsc');
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    debouncedSearch ||
      statusFilter ||
      categoryFilter ||
      providerFilter ||
      fromDate ||
      toDate ||
      windowFilter !== 'UPCOMING' ||
      sortBy !== 'expiryAsc',
  );

  if (isLoading && !renewalsResp) return <LoadingSkeleton />;
  if (error) return <ErrorState message={(error as Error).message} />;

  const nowMs = Date.now();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Policy Renewals & Retention Pipeline"
        subtitle="Flexible renewal tracking across upcoming due windows, overdue policies, line of business, and insurers"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton onExport={handleExportExcel} />
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
            >
              <HelpCircle className="w-3.5 h-3.5 text-teal-700" />
              {showGuide ? 'Hide Status Guide' : 'Status & Action Guide'}
            </button>
          </div>
        }
      />

      {showGuide && (
        <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div>
            <span className="font-semibold text-indigo-800">QUOTED:</span> Renewal quote has been prepared and shared with the customer.
          </div>
          <div>
            <span className="font-semibold text-emerald-800">CONVERTED:</span> Renewed policy issued and linked; old policy is marked Renewed.
          </div>
          <div>
            <span className="font-semibold text-rose-800">EXPIRED:</span> Policy expiry date passed without a linked renewal (needs win-back outreach).
          </div>
          <div>
            <span className="font-semibold text-blue-800">Link Renewal:</span> Connect a newly issued policy for the same customer to mark this case Converted and stop remaining alerts.
          </div>
        </div>
      )}

      {/* Interactive KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Overdue"
          value={summary.overdueCount ?? 0}
          hint="Needs win-back"
          accent="rose"
          active={windowFilter === 'OVERDUE'}
          onClick={() => {
            setWindowFilter('OVERDUE');
            setStatusFilter('');
            setPage(1);
          }}
        />
        <KpiCard
          label="Pending Verification"
          value={summary.pendingVerificationCount ?? 0}
          hint="Payment/Policy reported"
          accent="blue"
          active={windowFilter === 'PENDING_VERIFICATION'}
          onClick={() => {
            setWindowFilter('PENDING_VERIFICATION');
            setStatusFilter('');
            setPage(1);
          }}
        />
        <KpiCard
          label="Due in 90 Days"
          value={summary.due90Count ?? 0}
          hint="Quarter pipeline"
          accent="blue"
          active={windowFilter === 'DUE_90'}
          onClick={() => {
            setWindowFilter('DUE_90');
            setStatusFilter('');
            setPage(1);
          }}
        />
        <KpiCard
          label="Renewed"
          value={summary.convertedCount ?? 0}
          hint="Converted terms"
          accent="emerald"
          active={windowFilter === 'ALL' && statusFilter === 'CONVERTED'}
          onClick={() => {
            setWindowFilter('ALL');
            setStatusFilter('CONVERTED');
            setPage(1);
          }}
        />
        <KpiCard
          label="Total Tracked"
          value={summary.totalAll ?? 0}
          hint="All policy terms"
          accent="slate"
          active={windowFilter === 'ALL' && !statusFilter}
          onClick={() => {
            setWindowFilter('ALL');
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {/* Tabs + Date Presets + Multi-Filter Grid (Policies Standard) */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3">
          {/* Status / Window Pill Tabs */}
          <div className="flex flex-wrap items-center gap-1.5" role="tablist">
            {[
              {
                key: 'UPCOMING' as WindowKey,
                label: 'All Upcoming',
                count: summary.upcomingCount ?? 0,
                badgeTone: 'bg-slate-200 text-slate-800',
                active: windowFilter === 'UPCOMING' && !statusFilter,
                onSelect: () => {
                  setWindowFilter('UPCOMING');
                  setStatusFilter('');
                  setPage(1);
                },
              },
              {
                key: 'OVERDUE' as WindowKey,
                label: 'Overdue',
                count: summary.overdueCount ?? 0,
                badgeTone: 'bg-rose-100 text-rose-800',
                active: windowFilter === 'OVERDUE',
                onSelect: () => {
                  setWindowFilter('OVERDUE');
                  setStatusFilter('');
                  setPage(1);
                },
              },
              {
                key: 'DUE_30' as WindowKey,
                label: 'Due 30d',
                count: summary.due30Count ?? 0,
                badgeTone: 'bg-amber-100 text-amber-800',
                active: windowFilter === 'DUE_30',
                onSelect: () => {
                  setWindowFilter('DUE_30');
                  setStatusFilter('');
                  setPage(1);
                },
              },
              {
                key: 'CONVERTED',
                label: 'Renewed',
                count: summary.convertedCount ?? 0,
                badgeTone: 'bg-emerald-100 text-emerald-800',
                active: windowFilter === 'ALL' && statusFilter === 'CONVERTED',
                onSelect: () => {
                  setWindowFilter('ALL');
                  setStatusFilter('CONVERTED');
                  setPage(1);
                },
              },
              {
                key: 'ALL' as WindowKey,
                label: 'All History',
                count: summary.totalAll ?? 0,
                badgeTone: 'bg-slate-100 text-slate-700',
                active: windowFilter === 'ALL' && !statusFilter,
                onSelect: () => {
                  setWindowFilter('ALL');
                  setStatusFilter('');
                  setPage(1);
                },
              },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={t.active}
                onClick={t.onSelect}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  t.active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.5 text-[11px] font-mono rounded-full ${
                    t.active ? 'bg-white/20 text-white' : t.badgeTone
                  }`}
                >
                  {Number(t.count).toLocaleString('en-IN')}
                </span>
              </button>
            ))}
          </div>

          {/* Quick Dynamic Date Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 mr-1">
              <Calendar className="w-3.5 h-3.5" />
              Presets:
            </span>
            {(() => {
              const currentMonth = getMonthBounds(0);
              const nextMonth = getMonthBounds(1);
              const next30Bounds = getRollingBounds(30);
              return [
                { id: 'THIS_MONTH', label: currentMonth.label, from: currentMonth.from, to: currentMonth.to, win: 'CUSTOM' as WindowKey },
                { id: 'NEXT_MONTH', label: nextMonth.label, from: nextMonth.from, to: nextMonth.to, win: 'CUSTOM' as WindowKey },
                { id: 'NEXT_30', label: 'Next 30d', from: next30Bounds.from, to: next30Bounds.to, win: 'CUSTOM' as WindowKey },
                { id: 'ALL', label: 'All Dates', from: '', to: '', win: 'ALL' as WindowKey },
              ].map((preset) => {
                const isActive =
                  preset.win === 'ALL'
                    ? windowFilter === 'ALL' && !fromDate && !toDate
                    : windowFilter === 'CUSTOM' && fromDate === preset.from && toDate === preset.to;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setWindowFilter(preset.win);
                      setFromDate(preset.from);
                      setToDate(preset.to);
                      setPage(1);
                    }}
                    className={`h-7 px-2.5 text-xs rounded-lg border transition-colors ${
                      isActive
                        ? 'bg-blue-50 border-blue-300 text-blue-800 font-medium shadow-2xs'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              });
            })()}
          </div>
        </div>

        {/* Aligned Responsive Multi-Filter Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-2 md:col-span-4 lg:col-span-4">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Search Customer / Policy / Vehicle
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search customer, policy #, renewal #, phone, vehicle..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-lg-lg focus:outline-none focus:ring-2 focus:ring-blue-500/15 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Expiry From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                const v = e.target.value;
                setFromDate(v);
                setWindowFilter(v || toDate ? 'CUSTOM' : 'UPCOMING');
                setPage(1);
              }}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Expiry To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                const v = e.target.value;
                setToDate(v);
                setWindowFilter(v || fromDate ? 'CUSTOM' : 'UPCOMING');
                setPage(1);
              }}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Policy Type</label>
            <Select
              aria-label="Filter by policy category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All Policy Types</option>
              {(facets.categories || []).map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Insurer</label>
            <Select
              aria-label="Filter by insurer"
              value={providerFilter}
              onChange={(e) => {
                setProviderFilter(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All Insurers</option>
              {(facets.providers || []).map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
            <Select
              aria-label="Filter by renewal status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="">All Statuses</option>
              <option value="EXPIRING">Expiring</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="QUOTED">Quoted</option>
              <option value="CONVERTED">Converted</option>
              <option value="EXPIRED">Expired</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Sort By</label>
            <Select
              aria-label="Sort renewals"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              size="md"
              className="text-xs"
            >
              <option value="expiryAsc">Soonest Expiry</option>
              <option value="expiryDesc">Latest Expiry</option>
              <option value="premiumDesc">Highest Premium</option>
            </Select>
          </div>

          <div className="sm:col-span-2 md:col-span-4 lg:col-span-6 flex items-center justify-between sm:justify-end gap-3">
            <span className="text-[11px] text-slate-500 truncate">
              {windowFilter === 'CUSTOM' && (fromDate || toDate)
                ? `Window: ${fromDate || 'Start'} → ${toDate || 'End'}`
                : `Showing: ${WINDOW_LABELS[windowFilter] || 'All'}`}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium border border-slate-300 text-slate-700 bg-white rounded-lg hover:bg-slate-50 transition-colors shrink-0"
            >
              <FilterX className="w-3.5 h-3.5" />
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {/* Results Table */}
      {renewals.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-md p-10 text-center text-xs text-slate-500 space-y-2">
          <div>No renewal records match the current filters.</div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <>
        <div className="hidden md:block bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[var(--ivy-shadow-card)]">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px] font-semibold">
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Policy &amp; LOB</th>
                  <th className="py-2.5 px-3">Insurer</th>
                  <th className="py-2.5 px-3">Expiry &amp; Urgency</th>
                  <th className="py-2.5 px-3 text-right">Premium</th>
                  <th className="py-2.5 px-3">Stage &amp; Milestones</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {renewals.map((rc: any) => {
                  const rel = formatRelativeExpiry(rc.expiryDate, { mode: 'overdue' });
                  const primaryContact = rc.customer?.contacts?.[0];

                  return (
                    <tr key={rc.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-2.5 px-3">
                        <Link
                          href={`/customers/${rc.customer?.id}`}
                          className="font-semibold text-slate-900 hover:text-teal-700 hover:underline block"
                        >
                          {rc.customer?.fullName}
                        </Link>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {rc.customer?.customerCode}
                          {primaryContact?.phone ? ` · ${primaryContact.phone}` : ''}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="font-mono font-medium text-slate-900">
                          {rc.policy?.policyNumber}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {rc.policy?.category?.name || rc.policy?.category?.code || 'General'}
                          {rc.policy?.asset?.registrationNumber
                            ? ` · ${rc.policy.asset.registrationNumber}`
                            : ''}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">{rc.renewalNumber}</div>
                      </td>

                      <td className="py-2.5 px-3 text-slate-700">
                        {rc.policy?.provider?.name || '—'}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {formatDateIST(rc.expiryDate)}
                        </div>
                        {rel && rc.status !== 'CONVERTED' && rc.status !== 'CANCELLED' && (
                          <div
                            className={`text-[11px] font-medium ${
                              rel.diffDays < 0
                                ? 'text-rose-600'
                                : rel.diffDays <= 7
                                  ? 'text-amber-700'
                                  : rel.diffDays <= 30
                                    ? 'text-teal-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {rel.label}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(rc.policy?.totalPolicyAmount || 0)}
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="flex flex-col gap-1.5 items-start">
                          {rc.status !== 'SCHEDULED' && rc.status !== 'IN_PROGRESS' && (
                            <StatusBadge status={rc.status} />
                          )}
                          <div className="flex flex-wrap gap-1">
                            {(rc.milestones || []).map((m: any) => (
                              <span
                                key={m.id}
                                title={`D-${m.daysBeforeExpiry}: ${formatDateIST(m.scheduledFor)} (${m.status})`}
                                className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                                  m.status === 'EXECUTED'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : m.status === 'PENDING'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : 'bg-slate-50 text-slate-400 border-slate-200'
                                }`}
                              >
                                D-{m.daysBeforeExpiry}
                              </span>
                            ))}
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {rc.status !== 'CONVERTED' && rc.status !== 'CANCELLED' ? (
                          <button
                            type="button"
                            onClick={() => setCompleteTarget(rc)}
                            className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium bg-blue-700 text-white rounded-lg-lg hover:bg-blue-800 transition-colors"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Link Renewal
                          </button>
                        ) : (
                          <Link
                            href={`/customers/${rc.customer?.id}`}
                            className="text-xs text-teal-700 hover:underline font-medium"
                          >
                            View Profile
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
            <div>
              Showing page <span className="font-semibold text-slate-900">{page}</span> of{' '}
              <span className="font-semibold text-slate-900">{totalPages}</span> ({total} matching
              records)
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Renewal Cards */}
        <div className="md:hidden space-y-2.5">
          {renewals.map((rc: any) => {
            const rel = formatRelativeExpiry(rc.expiryDate, { mode: 'overdue' });
            const primaryContact = rc.customer?.contacts?.[0];
            return (
              <div key={rc.id} className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)]-lg p-3.5 space-y-2.5 text-xs shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/customers/${rc.customer?.id}`}
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline block truncate"
                    >
                      {rc.customer?.fullName}
                    </Link>
                    <div className="text-[11px] text-slate-500">
                      {rc.policy?.policyNumber}
                      {primaryContact?.phone ? ` · ${primaryContact.phone}` : ''}
                    </div>
                  </div>
                  <StatusBadge status={rc.status} />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                  <div>
                    <div className="font-medium text-slate-900">{formatDateIST(rc.expiryDate)}</div>
                    {rel && rc.status !== 'CONVERTED' && rc.status !== 'CANCELLED' && (
                      <div className={`text-[11px] font-medium ${rel.diffDays < 0 ? 'text-rose-600' : 'text-amber-700'}`}>
                        {rel.label}
                      </div>
                    )}
                  </div>
                  <div className="text-right tabular-nums font-semibold text-slate-900">
                    {formatINR(rc.policy?.totalPolicyAmount || 0)}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                  <span className="text-[11px] text-slate-500 truncate">{rc.policy?.provider?.name || '—'}</span>
                  {rc.status !== 'CONVERTED' && rc.status !== 'CANCELLED' ? (
                    <button
                      type="button"
                      onClick={() => setCompleteTarget(rc)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-blue-700 text-white rounded-lg-md hover:bg-blue-800 shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Link Renewal
                    </button>
                  ) : (
                    <Link
                      href={`/customers/${rc.customer?.id}`}
                      className="text-xs text-teal-700 hover:underline font-medium shrink-0"
                    >
                      View Profile
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        </>
      )}

      <Modal
        open={Boolean(completeTarget)}
        onClose={() => setCompleteTarget(null)}
        title={`Complete Renewal ${completeTarget?.renewalNumber || ''}`}
      >
        <div className="space-y-3 text-sm">
          <div className="text-xs text-slate-600">
            Link the newly issued renewal policy to close{' '}
            <span className="font-mono font-semibold">{completeTarget?.policy?.policyNumber}</span>{' '}
            and cancel remaining reminders.
          </div>
          <Select
            value={renewedPolicyId}
            onChange={(e) => setRenewedPolicyId(e.target.value)}
            size="md"
          >
            <option value="">Select newly issued policy...</option>
            {(policies || [])
              .filter(
                (p) =>
                  p.id !== completeTarget?.policyId &&
                  p.customerId === completeTarget?.customerId,
              )
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.policyNumber} ({p.provider?.name}) — {formatDateIST(p.startDate)}
                </option>
              ))}
          </Select>
          <button
            type="button"
            disabled={!renewedPolicyId || completeMut.isPending}
            onClick={() => completeMut.mutate()}
            className="w-full py-2 bg-blue-700 text-white text-xs font-medium rounded hover:bg-blue-800 disabled:opacity-50"
          >
            {completeMut.isPending ? 'Saving...' : 'Mark Renewal Converted'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
