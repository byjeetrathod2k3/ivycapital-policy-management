'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Eye, FilterX, Plus, Search, Upload } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel, fetchAllPaginatedForExport } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  isValidEmail,
  isValidPan,
  isValidPhoneIN,
  lookupIndianPincodePrefix,
  normalizeEmail,
  normalizePan,
  normalizePhoneIN,
} from '@/lib/normalize';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
} from '@/components/ui/Primitives';

export default function CustomersPage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [portfolioFilter, setPortfolioFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [createOpen, setCreateOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [dupMatch, setDupMatch] = useState<{
    phoneMatch: { id: string; customerCode: string; fullName: string } | null;
    panMatch: { id: string; customerCode: string; fullName: string } | null;
  } | null>(null);
  const [form, setForm] = useState({
    customerType: 'INDIVIDUAL',
    fullName: '',
    phone: '',
    alternatePhone: '',
    email: '',
    pan: '',
    dobSelf: '',
    dobSpouse: '',
    addressLine1: '',
    city: '',
    state: '',
    pincode: '',
    consentMessaging: true,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filterParams = (() => {
    const p = new URLSearchParams();
    p.set('sortBy', sortBy);
    if (search) p.set('search', search);
    if (statusFilter) p.set('status', statusFilter);
    if (typeFilter) p.set('customerType', typeFilter);
    if (portfolioFilter) p.set('portfolio', portfolioFilter);
    if (agentFilter) p.set('referralAgentId', agentFilter);
    return p;
  })();

  const queryString = (() => {
    const p = new URLSearchParams(filterParams.toString());
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    return p.toString();
  })();

  const handleExportExcel = async () => {
    const rows = await fetchAllPaginatedForExport<any>('/customers', filterParams);
    const count = exportRowsToExcel({
      rows,
      fileName: 'ivy-customers',
      sheetName: 'Customers',
      columns: [
        { header: 'Customer Code', value: (c) => c.customerCode },
        { header: 'Full Name', value: (c) => c.fullName },
        { header: 'Type', value: (c) => c.customerType },
        { header: 'Status', value: (c) => c.status },
        { header: 'Primary Phone', value: (c) => c.contacts?.[0]?.phone },
        { header: 'Email', value: (c) => c.contacts?.[0]?.email },
        { header: 'PAN (Masked)', value: (c) => c.panMasked },
        { header: 'Referral Source', value: (c) => c.referralAgent?.fullName || 'Direct' },
        { header: 'Policies Count', value: (c) => c._count?.policies ?? 0 },
        { header: 'Active Policies', value: (c) => c.activePoliciesCount ?? 0 },
      ],
    });
    notch.success('Excel Exported', `Downloaded ${count.toLocaleString('en-IN')} filtered customers.`);
  };

  const { data: resp, isLoading, error } = useQuery({
    queryKey: ['customers', queryString],
    queryFn: () => apiRequestWithMeta<any[]>(`/customers?${queryString}`),
    placeholderData: (prev) => prev,
  });

  const meta: any = resp?.meta || {};
  const summary = meta.summary || {};
  const agentsFacet: any[] = meta.facets?.agents || [];
  const totalPages = meta.totalPages || 1;
  const total = meta.total || 0;

  const hasActiveFilters = Boolean(
    search || statusFilter || typeFilter || portfolioFilter || agentFilter || sortBy !== 'newest',
  );

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatusFilter('');
    setTypeFilter('');
    setPortfolioFilter('');
    setAgentFilter('');
    setSortBy('newest');
    setPage(1);
  };

  useEffect(() => {
    if (!createOpen) {
      setDupMatch(null);
      return;
    }
    const hasPhone = isValidPhoneIN(form.phone);
    const hasPan = form.pan.length === 10 && isValidPan(form.pan);
    if (!hasPhone && !hasPan) {
      setDupMatch(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (hasPhone) params.set('phone', normalizePhoneIN(form.phone));
        if (hasPan) params.set('pan', normalizePan(form.pan));
        const res = await apiRequest<{
          phoneMatch: { id: string; customerCode: string; fullName: string } | null;
          panMatch: { id: string; customerCode: string; fullName: string } | null;
        }>(`/customers/check-duplicate?${params.toString()}`, { signal: controller.signal });
        setDupMatch(res);
      } catch {
        // ignore aborted/transient errors
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [createOpen, form.phone, form.pan]);

  const createMut = useMutation({
    mutationFn: () => {
      if (form.fullName.trim().length < 2) throw new Error('Full name is required (min 2 chars)');
      if (!isValidPhoneIN(form.phone)) throw new Error('Enter a valid 10-digit Indian mobile number');
      if (form.alternatePhone && !isValidPhoneIN(form.alternatePhone)) {
        throw new Error('Enter a valid 10-digit alternate mobile number');
      }
      if (form.email && !isValidEmail(form.email)) throw new Error('Enter a valid email address');
      if (form.pan && !isValidPan(form.pan)) throw new Error('PAN must be 10 chars (e.g. ABCDE1234F)');
      if (form.pincode && !/^[1-9][0-9]{5}$/.test(form.pincode.trim())) {
        throw new Error('Pincode must be a valid 6-digit Indian PIN');
      }

      return apiRequest('/customers', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          fullName: form.fullName.trim(),
          phone: normalizePhoneIN(form.phone),
          alternatePhone: form.alternatePhone ? normalizePhoneIN(form.alternatePhone) : '',
          email: form.email ? normalizeEmail(form.email) : '',
          pan: form.pan ? normalizePan(form.pan) : '',
          pincode: form.pincode.trim(),
        }),
      });
    },
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      notch.success('Customer Created', `${res?.customerCode || 'Customer'} profile saved`);
      setCreateOpen(false);
      setErrorMsg('');
      setForm({
        customerType: 'INDIVIDUAL',
        fullName: '',
        phone: '',
        alternatePhone: '',
        email: '',
        pan: '',
        dobSelf: '',
        dobSpouse: '',
        addressLine1: '',
        city: '',
        state: '',
        pincode: '',
        consentMessaging: true,
      });
    },
    onError: (err: any) => setErrorMsg(err?.message || 'Failed to create customer'),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers 360"
        subtitle="Permanent customer profiles with encrypted PAN/DOB protection, assets, policies, and timelines"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton onExport={handleExportExcel} />
            <Link
              href="/imports"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Bulk Upload Excel
            </Link>
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              New Customer
            </button>
          </div>
        }
      />

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => {
            setPortfolioFilter('');
            setStatusFilter('');
            setPage(1);
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            !portfolioFilter && !statusFilter
              ? 'border-slate-400 bg-slate-50 ring-1 ring-slate-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Total Customers</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">
            {summary.totalCustomers ?? 0}
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setStatusFilter('ACTIVE');
            setPortfolioFilter('');
            setPage(1);
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            statusFilter === 'ACTIVE'
              ? 'border-teal-400 bg-teal-50/70 ring-1 ring-teal-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Active Profiles</div>
          <div className="text-lg font-semibold text-teal-700 mt-0.5">
            {summary.activeCustomers ?? 0}
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setPortfolioFilter('ACTIVE_POLICIES');
            setStatusFilter('');
            setPage(1);
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            portfolioFilter === 'ACTIVE_POLICIES'
              ? 'border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">With Active Policies</div>
          <div className="text-lg font-semibold text-emerald-700 mt-0.5">
            {summary.withActivePolicies ?? 0}
          </div>
        </button>
      </div>

      {/* Unified Filter Bar */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-4">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name, customer code, phone, email, vehicle #..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <Select
            aria-label="Filter by portfolio"
            value={portfolioFilter}
            onChange={(e) => {
              setPortfolioFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Portfolios</option>
            <option value="ACTIVE_POLICIES">Has Active Policy</option>
            <option value="WITH_POLICIES">Has Any Policy</option>
            <option value="EXPIRED_ONLY">Expired Policies Only</option>
            <option value="NO_POLICIES">No Policies Yet</option>
          </Select>

          <Select
            aria-label="Filter by customer type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Types</option>
            <option value="INDIVIDUAL">Individual</option>
            <option value="CORPORATE">Corporate</option>
          </Select>

          <Select
            aria-label="Filter by referral agent"
            value={agentFilter}
            onChange={(e) => {
              setAgentFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Referral Sources</option>
            {agentsFacet.map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.fullName}
              </option>
            ))}
          </Select>

          <div className="lg:col-span-2 flex items-center gap-1.5">
            <Select
              aria-label="Sort customers"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              size="sm"
              wrapperClassName="w-full"
            >
              <option value="newest">Newest First</option>
              <option value="nameAsc">Name (A–Z)</option>
              <option value="policiesDesc">Most Policies</option>
            </Select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                title="Reset filters"
                className="p-1.5 text-slate-500 hover:text-slate-800 border border-slate-300 rounded-lg bg-white shrink-0"
              >
                <FilterX className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {!isLoading && !error && (
        <DataTable
          data={resp?.data || []}
          emptyTitle="No customers found"
          columns={[
            { accessorKey: 'customerCode', header: 'Code' },
            {
              accessorKey: 'fullName',
              header: 'Customer',
              cell: ({ row }) => (
                <div>
                  <Link
                    href={`/customers/${row.original.id}`}
                    className="font-medium text-blue-700 hover:underline"
                  >
                    {row.original.fullName}
                  </Link>
                  <div className="text-xs text-slate-500">
                    {row.original.contacts?.[0]?.phone || '—'} •{' '}
                    {row.original.contacts?.[0]?.email || 'No email'}
                  </div>
                </div>
              ),
            },
            {
              accessorKey: 'panMasked',
              header: 'PAN (Masked)',
              cell: ({ row }) => (
                <span className="font-mono text-xs">{row.original.panMasked || '—'}</span>
              ),
            },
            {
              id: 'counts',
              header: 'Policies / Claims',
              cell: ({ row }) => (
                <span className="text-xs font-mono">
                  {row.original._count?.policies ?? 0} policies • {row.original._count?.claims ?? 0}{' '}
                  claims
                </span>
              ),
            },
            {
              accessorKey: 'status',
              header: 'Status',
              cell: ({ row }) => <StatusBadge status={row.original.status} />,
            },
            {
              id: 'open',
              header: '360°',
              cell: ({ row }) => (
                <Link
                  href={`/customers/${row.original.id}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Profile
                </Link>
              ),
            },
          ]}
        />
      )}

      {!isLoading && !error && total > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] text-xs text-slate-600">
          <div>
            Showing page <span className="font-semibold text-slate-900">{page}</span> of{' '}
            <span className="font-semibold text-slate-900">{totalPages}</span> ({total} matching
            customers)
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
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Customer Profile">
        {errorMsg && (
          <div className="mb-3 p-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {errorMsg}
          </div>
        )}
        {(dupMatch?.phoneMatch || dupMatch?.panMatch) && (
          <div className="mb-3 p-2.5 text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded flex flex-wrap items-center justify-between gap-2">
            <span>
              Existing customer detected:{' '}
              <strong>
                {(dupMatch.phoneMatch || dupMatch.panMatch)!.customerCode} —{' '}
                {(dupMatch.phoneMatch || dupMatch.panMatch)!.fullName}
              </strong>
            </span>
            <Link
              href={`/customers/${(dupMatch.phoneMatch || dupMatch.panMatch)!.id}`}
              className="font-semibold text-blue-700 hover:underline"
            >
              Open 360° Profile
            </Link>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
            <input
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Primary Phone *</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              onBlur={() => form.phone && setForm({ ...form, phone: normalizePhoneIN(form.phone) })}
              placeholder="9820012345"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer Type</label>
            <Select
              value={form.customerType}
              onChange={(e) => setForm({ ...form, customerType: e.target.value })}
              size="md"
            >
              <option value="INDIVIDUAL">Individual</option>
              <option value="CORPORATE">Corporate</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Phone</label>
            <input
              type="tel"
              value={form.alternatePhone}
              onChange={(e) => setForm({ ...form, alternatePhone: e.target.value })}
              onBlur={() =>
                form.alternatePhone &&
                setForm({ ...form, alternatePhone: normalizePhoneIN(form.alternatePhone) })
              }
              placeholder="Optional secondary #"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              onBlur={() => form.email && setForm({ ...form, email: normalizeEmail(form.email) })}
              placeholder="name@domain.com"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">PAN (Encrypted)</label>
            <input
              value={form.pan}
              onChange={(e) => {
                const nextPan = normalizePan(e.target.value);
                const inferredType =
                  nextPan.length >= 4 && ['C', 'H', 'F', 'A', 'B', 'G', 'J', 'L', 'T'].includes(nextPan[3])
                    ? 'CORPORATE'
                    : nextPan.length >= 4 && nextPan[3] === 'P'
                    ? 'INDIVIDUAL'
                    : form.customerType;
                setForm({ ...form, pan: nextPan, customerType: inferredType });
              }}
              placeholder="ABCDE1234F"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">DOB (Self)</label>
            <input
              type="date"
              value={form.dobSelf}
              onChange={(e) => setForm({ ...form, dobSelf: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">DOB (Spouse)</label>
            <input
              type="date"
              value={form.dobSpouse}
              onChange={(e) => setForm({ ...form, dobSpouse: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
            <input
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">State & PIN</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                placeholder="Maharashtra"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
              <input
                value={form.pincode}
                onChange={(e) => {
                  const nextPin = e.target.value.replace(/\D/g, '').slice(0, 6);
                  const geo = nextPin.length >= 3 ? lookupIndianPincodePrefix(nextPin) : null;
                  setForm({
                    ...form,
                    pincode: nextPin,
                    city: !form.city && geo?.city ? geo.city : form.city,
                    state: !form.state && geo?.state ? geo.state : form.state,
                  });
                }}
                placeholder="400018"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              value={form.addressLine1}
              onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2 flex items-center gap-2">
            <input
              id="consent"
              type="checkbox"
              checked={form.consentMessaging}
              onChange={(e) => setForm({ ...form, consentMessaging: e.target.checked })}
            />
            <label htmlFor="consent" className="text-xs text-slate-700">
              Customer consents to permitted renewal & policy notifications
            </label>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.fullName || !form.phone || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            {createMut.isPending ? 'Saving...' : 'Create Customer'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
