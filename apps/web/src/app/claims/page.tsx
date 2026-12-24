'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import { ApiError, apiRequest, apiRequestWithMeta } from '@/lib/api';
import { buildExportFileName, exportRowsToExcel, fetchAllPaginatedForExport } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  EmptyState,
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
import { CLAIM_STATUS_TRANSITIONS, ClaimStatus } from '@ivy/contracts';
import { ClaimDetailDrawer } from './ClaimDetailDrawer';

type SortField =
  | 'incidentDate'
  | 'claimNumber'
  | 'customer'
  | 'claimType'
  | 'claimedAmount'
  | 'settlementAmount'
  | 'status';

function getAllowedTransitions(claim: any): ClaimStatus[] {
  const st = (claim?.status || '') as string;
  if (st === 'CLOSED') return [];
  const claimedAmt = Number(claim?.claimedAmount ?? 0);
  const settledAmt = Number(claim?.settlementAmount ?? 0);
  const isFullySettled =
    st === 'SETTLED' &&
    !claim?.isPartiallySettled &&
    (claimedAmt === 0 || settledAmt >= claimedAmt);
  if (isFullySettled) return [];

  return (
    CLAIM_STATUS_TRANSITIONS[st as ClaimStatus] ||
    (st === 'IN_PROGRESS'
      ? ['SETTLEMENT_IN_PROGRESS', 'SETTLED', 'REJECTED_BY_INSURER', 'CLOSED']
      : [])
  );
}

function isClaimActionable(claim: any): boolean {
  return getAllowedTransitions(claim).length > 0;
}

function formatClaimTypeLabel(raw: string | null | undefined): string {
  if (!raw) return 'General';
  if (raw === 'HEALTH_GHI') return 'Health (GHI)';
  if (raw === 'GENERAL') return 'General';
  return raw;
}

export default function ClaimsPage() {
  const qc = useQueryClient();
  const notch = useNotch();

  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [coverageFilter, setCoverageFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortField>('incidentDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [transitionTarget, setTransitionTarget] = useState<any>(null);
  const [nextStatus, setNextStatus] = useState<string>('');
  const [decisionNote, setDecisionNote] = useState('');
  const [insurerClaimRef, setInsurerClaimRef] = useState('');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [settlementAmount, setSettlementAmount] = useState('');

  const [form, setForm] = useState({
    policyId: '',
    incidentDate: new Date().toISOString().slice(0, 10),
    claimType: 'Accident / Own Damage',
    incidentDetails: '',
    damageDescription: '',
    claimedAmount: '',
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const queryParams = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sortBy,
    sortDir,
  });
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  if (statusFilter) queryParams.set('status', statusFilter);
  if (coverageFilter) queryParams.set('coverage', coverageFilter);

  const {
    data: claimsResp,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['claims', debouncedSearch, statusFilter, coverageFilter, sortBy, sortDir, page, pageSize],
    queryFn: () => apiRequestWithMeta<any[]>(`/claims?${queryParams.toString()}`),
  });

  const { data: policies } = useQuery({
    queryKey: ['policies-for-claim-select'],
    queryFn: () => apiRequest<any[]>('/policies?pageSize=100'),
    enabled: open,
  });

  const claims = claimsResp?.data || [];
  const meta = claimsResp?.meta || { page: 1, pageSize, total: claims.length, totalPages: 1 };
  const summary = claimsResp?.summary || {};

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/claims', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          claimedAmount: form.claimedAmount || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['claims'] });
      setOpen(false);
      setForm({
        policyId: '',
        incidentDate: new Date().toISOString().slice(0, 10),
        claimType: 'Accident / Own Damage',
        incidentDetails: '',
        damageDescription: '',
        claimedAmount: '',
      });
      notch.success('Claim Registered', 'Claim created & incident-date coverage verified');
    },
    onError: (err: Error) => {
      notch.error('Failed to register claim', err.message);
    },
  });

  const transitionMut = useMutation({
    mutationFn: () =>
      apiRequest(`/claims/${transitionTarget.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          note: decisionNote || undefined,
          insurerDecisionNote: decisionNote || undefined,
          insurerClaimRef: insurerClaimRef || undefined,
          approvedAmount: approvedAmount !== '' ? approvedAmount : undefined,
          settlementAmount: settlementAmount !== '' ? settlementAmount : undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['claims'] });
      qc.invalidateQueries({ queryKey: ['claim-detail', transitionTarget?.id] });
      setTransitionTarget(null);
      setDecisionNote('');
      notch.success('Claim Updated', `Status updated to ${nextStatus.replace(/_/g, ' ')}`);
    },
    onError: (err: Error) => {
      notch.error('Status update failed', err.message);
    },
  });

  const openTransitionModal = (claim: any) => {
    const allowed = getAllowedTransitions(claim);
    if (allowed.length === 0) return;
    setTransitionTarget(claim);
    setNextStatus(allowed[0]);
    setInsurerClaimRef(claim.insurerClaimRef || '');
    setApprovedAmount(claim.approvedAmount != null ? String(claim.approvedAmount) : '');
    setSettlementAmount(claim.settlementAmount != null ? String(claim.settlementAmount) : '');
    setDecisionNote('');
  };

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'claimNumber' || field === 'customer' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortBy !== field) return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-700" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-700" />
    );
  };

  const hasActiveFilters = Boolean(debouncedSearch || statusFilter || coverageFilter);
  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setStatusFilter('');
    setCoverageFilter('');
    setPage(1);
  };

  const isPermissionDenied = error instanceof ApiError && error.status === 403;
  const startRow = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const endRow = Math.min(meta.total, meta.page * meta.pageSize);

  const handleExportExcel = async () => {
    const exportParams = new URLSearchParams({ sortBy, sortDir });
    if (debouncedSearch) exportParams.set('search', debouncedSearch);
    if (statusFilter) exportParams.set('status', statusFilter);
    if (coverageFilter) exportParams.set('coverage', coverageFilter);

    const rows = await fetchAllPaginatedForExport<any>('/claims', exportParams);
    const statusLabel =
      statusFilter === 'IN_PROGRESS_GROUP'
        ? 'Active In Progress'
        : statusFilter
          ? statusFilter.replace(/_/g, ' ')
          : 'All';
    const coverageLabel =
      coverageFilter === 'COVERED'
        ? 'Covered On Date'
        : coverageFilter === 'UNVERIFIED'
          ? 'Out Of Term'
          : undefined;
    const fileName = buildExportFileName('Claims', [
      statusLabel,
      coverageLabel,
      debouncedSearch ? `Search ${debouncedSearch}` : undefined,
    ]);
    const count = exportRowsToExcel({
      rows,
      fileName,
      sheetName: 'Claims',
      columns: [
        { header: 'Claim #', value: (c) => c.claimNumber },
        { header: 'Customer', value: (c) => c.customer?.fullName },
        { header: 'Policy #', value: (c) => c.policy?.policyNumber },
        { header: 'Claim Type', value: (c) => c.claimType },
        { header: 'Incident Date', value: (c) => formatDateIST(c.incidentDate) },
        {
          header: 'Coverage Verified',
          value: (c) => (c.coverageVerifiedOnIncident ? 'Covered' : 'Unverified / Out of Term'),
        },
        { header: 'Claimed Amount (INR)', value: (c) => Number(c.claimedAmount ?? 0) },
        { header: 'Settled Amount (INR)', value: (c) => Number(c.settlementAmount ?? 0) },
        {
          header: 'Outstanding (INR)',
          value: (c) => Math.max(0, Number(c.claimedAmount ?? 0) - Number(c.settlementAmount ?? 0)),
        },
        { header: 'Status', value: (c) => c.status },
        { header: 'Insurer Claim Ref', value: (c) => c.insurerClaimRef },
      ],
    });
    notch.success('Excel Exported', `Downloaded ${count.toLocaleString('en-IN')} filtered claim records.`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Claims Assistance & Tracking"
        subtitle="Incident-date policy coverage verification, insurer claim tracking, settlement reconciliation, and audit timeline"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton
              disabled={claims.length === 0}
              onExport={handleExportExcel}
            />
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium bg-blue-700 text-white rounded-lg-lg hover:bg-blue-800 transition-colors shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Claim
            </button>
          </div>
        }
      />

      {/* Summary KPI Bar */}
      {!isPermissionDenied && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setStatusFilter('');
              setCoverageFilter('');
              setPage(1);
            }}
            className={`text-left rounded-xl border p-3.5 shadow-[var(--ivy-shadow-card)] transition-colors ${
              !statusFilter && !coverageFilter
                ? 'bg-blue-50/70 border-blue-400 ring-1 ring-blue-200'
                : 'bg-white border-slate-200/90 hover:bg-slate-50/60'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">All Claims</div>
            <div className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
              {summary.totalCount ?? 0}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('IN_PROGRESS_GROUP');
              setCoverageFilter('');
              setPage(1);
            }}
            className={`text-left rounded-xl border p-3.5 shadow-[var(--ivy-shadow-card)] transition-colors ${
              statusFilter === 'IN_PROGRESS_GROUP'
                ? 'bg-amber-50/80 border-amber-400 ring-1 ring-amber-200'
                : 'bg-white border-slate-200/90 hover:bg-slate-50/60'
            }`}
          >
            <div className="text-[11px] font-medium text-amber-700">In Progress</div>
            <div className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
              {summary.inProgressCount ?? 0}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('SETTLED');
              setCoverageFilter('');
              setPage(1);
            }}
            className={`text-left rounded-xl border p-3.5 shadow-[var(--ivy-shadow-card)] transition-colors ${
              statusFilter === 'SETTLED'
                ? 'bg-emerald-50/80 border-emerald-400 ring-1 ring-emerald-200'
                : 'bg-white border-slate-200/90 hover:bg-slate-50/60'
            }`}
          >
            <div className="text-[11px] font-medium text-emerald-700">Settled / Done</div>
            <div className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
              {summary.settledCount ?? 0}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setCoverageFilter(coverageFilter === 'UNVERIFIED' ? '' : 'UNVERIFIED');
              setStatusFilter('');
              setPage(1);
            }}
            className={`text-left rounded-xl border p-3.5 shadow-[var(--ivy-shadow-card)] transition-colors ${
              coverageFilter === 'UNVERIFIED'
                ? 'bg-rose-50/80 border-rose-400 ring-1 ring-rose-200'
                : 'bg-white border-slate-200/90 hover:bg-slate-50/60'
            }`}
          >
            <div className="text-[11px] font-medium text-rose-700">Unverified Term</div>
            <div className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
              {summary.unverifiedCount ?? 0}
            </div>
          </button>

          <div className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-[var(--ivy-shadow-card)]">
            <div className="text-[11px] font-medium text-slate-500">Filtered Claimed</div>
            <div className="text-base font-semibold text-slate-900 tabular-nums mt-1 truncate">
              {formatINR(summary.totalClaimedAmount ?? 0)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-[var(--ivy-shadow-card)]">
            <div className="text-[11px] font-medium text-emerald-700">Filtered Settled</div>
            <div className="text-base font-semibold text-emerald-800 tabular-nums mt-1 truncate">
              {formatINR(summary.totalSettledAmount ?? 0)}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-3 sm:p-3.5 flex flex-col md:flex-row md:items-center gap-2.5 shadow-[var(--ivy-shadow-card)]">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            aria-label="Search claims"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by claim #, customer name, policy #, or insurer ref..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50/60 border border-slate-300 rounded-lg-lg focus:outline-none focus:ring-2 focus:ring-blue-500/15 focus:border-blue-600 focus:bg-white transition-colors"
          />
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
          <Select
            aria-label="Filter by claim status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="sm:w-48"
          >
            <option value="">All Statuses</option>
            <option value="IN_PROGRESS_GROUP">All Active / In Progress</option>
            <option value="REPORTED">Reported</option>
            <option value="POLICY_VERIFIED">Policy Verified</option>
            <option value="REGISTERED">Registered</option>
            <option value="DOCUMENTS_PENDING">Documents Pending</option>
            <option value="SUBMITTED_TO_INSURER">Submitted to Insurer</option>
            <option value="SURVEY_IN_PROGRESS">Survey in Progress</option>
            <option value="DECISION_PENDING">Decision Pending</option>
            <option value="APPROVED_BY_INSURER">Approved by Insurer</option>
            <option value="SETTLEMENT_IN_PROGRESS">Settlement in Progress</option>
            <option value="SETTLED">Settled</option>
            <option value="REJECTED_BY_INSURER">Rejected by Insurer</option>
            <option value="CLOSED">Closed</option>
            <option value="REOPENED">Reopened</option>
          </Select>

          <Select
            aria-label="Filter by coverage verification"
            value={coverageFilter}
            onChange={(e) => {
              setCoverageFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="sm:w-40"
          >
            <option value="">All Coverage</option>
            <option value="COVERED">Covered on Date</option>
            <option value="UNVERIFIED">Out of Term</option>
          </Select>

          <Select
            aria-label="Rows per page"
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            size="sm"
            wrapperClassName="col-span-2 sm:w-28"
          >
            <option value="10">10 / page</option>
            <option value="25">25 / page</option>
            <option value="50">50 / page</option>
            <option value="100">100 / page</option>
          </Select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="col-span-2 sm:col-span-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg-md hover:bg-slate-50 transition-colors"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* States: Loading / Permission Denied / Error / Empty / Data */}
      {isLoading && <LoadingSkeleton rows={6} />}

      {!isLoading && isPermissionDenied && (
        <div className="bg-white border border-amber-200 rounded-lg p-8 text-center space-y-2">
          <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900">Access Restricted</h3>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            You do not have permission to view insurance claims. Contact your administrator if you need{' '}
            <code>CLAIMS_READ</code> access.
          </p>
        </div>
      )}

      {!isLoading && error && !isPermissionDenied && (
        <ErrorState message={(error as Error).message} />
      )}

      {!isLoading && !error && claims.length === 0 && (
        <EmptyState
          title={hasActiveFilters ? 'No claims match your filters' : 'No claims recorded yet'}
          description={
            hasActiveFilters
              ? 'Try adjusting your search query, status filter, or coverage filter.'
              : 'Register a claim to verify incident-date coverage and track insurer settlement.'
          }
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg-md hover:bg-slate-50"
              >
                Clear Filters
              </button>
            ) : undefined
          }
        />
      )}

      {!isLoading && !error && claims.length > 0 && (
        <>
          {/* Desktop Structured Table (xl+, zero horizontal overflow) */}
          <div className="hidden xl:block bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[var(--ivy-shadow-card)]">
            <div className="w-full">
              <table className="w-full table-fixed text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3 w-auto">
                      <button
                        type="button"
                        onClick={() => toggleSort('customer')}
                        className="inline-flex items-center gap-1 hover:text-slate-800"
                      >
                        Customer & Policy <SortIcon field="customer" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[108px] whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('claimType')}
                        className="inline-flex items-center gap-1 hover:text-slate-800"
                      >
                        Type <SortIcon field="claimType" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[124px] whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('incidentDate')}
                        className="inline-flex items-center gap-1 hover:text-slate-800"
                      >
                        Incident <SortIcon field="incidentDate" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[112px] text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('claimedAmount')}
                        className="inline-flex items-center gap-1 justify-end hover:text-slate-800 ml-auto"
                      >
                        Claimed <SortIcon field="claimedAmount" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[118px] text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('settlementAmount')}
                        className="inline-flex items-center gap-1 justify-end hover:text-slate-800 ml-auto"
                      >
                        Settled <SortIcon field="settlementAmount" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[188px] whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-slate-800"
                      >
                        Status <SortIcon field="status" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-[96px] text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {claims.map((c) => {
                    const claimedAmt = Number(c.claimedAmount ?? 0);
                    const settledAmt = Number(c.settlementAmount ?? 0);
                    const outstandingAmt = Math.max(0, claimedAmt - settledAmt);
                    const showOutstanding =
                      settledAmt > 0 && outstandingAmt > 0 && (c.isPartiallySettled || c.status !== 'SETTLED');
                    const actionable = isClaimActionable(c);

                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelectedClaimId(c.id)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
                      >
                        <td className="py-3 px-3 align-top min-w-0">
                          <div
                            title={c.customer?.fullName || undefined}
                            className="font-semibold text-slate-900 leading-snug truncate"
                          >
                            {c.customer?.fullName || 'Unknown Customer'}
                          </div>
                          <div
                            title={c.policy?.policyNumber || undefined}
                            className="text-[11px] text-slate-500 mt-0.5 truncate"
                          >
                            {c.policy?.policyNumber || '—'}
                            {c.policy?.provider?.name ? ` · ${c.policy.provider.name}` : ''}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200/80">
                            {formatClaimTypeLabel(c.claimType)}
                          </span>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className="font-medium text-slate-800">
                            {formatDateIST(c.incidentDate)}
                          </div>
                          <div
                            title={c.coverageVerificationNote || undefined}
                            className={`inline-flex items-center gap-1 text-[11px] font-medium mt-1 ${
                              c.coverageVerifiedOnIncident ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {c.coverageVerifiedOnIncident ? (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                <span>Covered</span>
                              </>
                            ) : (
                              <>
                                <ShieldX className="w-3.5 h-3.5 shrink-0" />
                                <span>Out of Term</span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top text-right whitespace-nowrap tabular-nums">
                          <span className="font-medium text-slate-900">
                            {formatINR(claimedAmt)}
                          </span>
                        </td>

                        <td className="py-3 px-3 align-top text-right whitespace-nowrap tabular-nums">
                          <div
                            className={`font-semibold ${
                              settledAmt > 0 ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {formatINR(settledAmt)}
                          </div>
                          {showOutstanding && (
                            <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                              Bal: {formatINR(outstandingAmt)}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <StatusBadge status={c.status} />
                        </td>

                        <td
                          className="py-3 px-3 align-top text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end">
                            {actionable ? (
                              <button
                                type="button"
                                onClick={() => openTransitionModal(c)}
                                className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-lg-md hover:bg-slate-50 hover:border-slate-400 transition-colors"
                              >
                                Advance
                              </button>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium ${
                                  c.status === 'CLOSED' ? 'text-slate-600' : 'text-emerald-700'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {c.status === 'CLOSED' ? 'Closed' : 'Done'}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile & Tablet Card Layout (< xl) */}
          <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
            {claims.map((c) => {
              const claimedAmt = Number(c.claimedAmount ?? 0);
              const settledAmt = Number(c.settlementAmount ?? 0);
              const outstandingAmt = Math.max(0, claimedAmt - settledAmt);
              const showOutstanding =
                settledAmt > 0 && outstandingAmt > 0 && (c.isPartiallySettled || c.status !== 'SETTLED');
              const actionable = isClaimActionable(c);

              return (
                <div
                  key={c.id}
                  onClick={() => setSelectedClaimId(c.id)}
                  className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[var(--ivy-shadow-card)] active:bg-slate-50 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {c.claimNumber}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5 leading-snug">
                        {c.customer?.fullName || 'Unknown Customer'}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 break-all">
                        {c.policy?.policyNumber || '—'}
                      </div>
                    </div>
                    <StatusBadge status={c.status} />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100">
                    <div>
                      <span className="text-slate-500">Incident: </span>
                      <span className="font-medium text-slate-800">{formatDateIST(c.incidentDate)}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium">
                      {formatClaimTypeLabel(c.claimType)}
                    </span>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      c.coverageVerifiedOnIncident ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {c.coverageVerifiedOnIncident ? (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Covered on Incident Date</span>
                      </>
                    ) : (
                      <>
                        <ShieldX className="w-3.5 h-3.5 shrink-0" />
                        <span>Unverified / Out of Term</span>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">Claimed</div>
                      <div className="font-semibold text-slate-900 tabular-nums mt-0.5">
                        {formatINR(claimedAmt)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">Settled</div>
                      <div
                        className={`font-semibold tabular-nums mt-0.5 ${
                          settledAmt > 0 ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {formatINR(settledAmt)}
                      </div>
                      {showOutstanding && (
                        <div className="text-[11px] text-amber-700 font-medium mt-0.5 tabular-nums">
                          Balance: {formatINR(outstandingAmt)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedClaimId(c.id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg-md hover:bg-slate-50"
                    >
                      View Details
                    </button>
                    {actionable ? (
                      <button
                        type="button"
                        onClick={() => openTransitionModal(c)}
                        className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg-md hover:bg-blue-800"
                      >
                        Advance
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {c.status === 'CLOSED' ? 'Closed' : 'Done'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Backend Pagination Bar */}
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)]-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
            <div>
              Showing <span className="font-semibold text-slate-900 tabular-nums">{startRow}</span>–
              <span className="font-semibold text-slate-900 tabular-nums">{endRow}</span> of{' '}
              <span className="font-semibold text-slate-900 tabular-nums">{meta.total}</span> claims
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg-md hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2.5 py-1 text-slate-700 font-medium tabular-nums">
                Page {meta.page} of {meta.totalPages}
              </span>
              <button
                type="button"
                disabled={meta.page >= meta.totalPages}
                onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg-md hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Claim Detail Slide-Over Drawer */}
      <ClaimDetailDrawer
        claimId={selectedClaimId}
        onClose={() => setSelectedClaimId(null)}
        canAdvance={isClaimActionable}
        onAdvance={(c) => openTransitionModal(c)}
      />

      {/* Register Claim Modal */}
      <Modal open={open} onClose={() => setOpen(false)} title="Register Insurance Claim">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Policy *</label>
            <Select
              value={form.policyId}
              onChange={(e) => setForm({ ...form, policyId: e.target.value })}
              size="md"
            >
              <option value="">Select Policy...</option>
              {(policies || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.policyNumber} — {p.customer?.fullName} ({formatDateIST(p.startDate)} to{' '}
                  {formatDateIST(p.expiryDate)})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Incident Date *</label>
            <input
              type="date"
              value={form.incidentDate}
              onChange={(e) => setForm({ ...form, incidentDate: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Claim Type *</label>
            <input
              value={form.claimType}
              onChange={(e) => setForm({ ...form, claimType: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Claimed Amount (INR)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.claimedAmount}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setForm({ ...form, claimedAmount: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Incident Details *</label>
            <textarea
              value={form.incidentDetails}
              onChange={(e) => setForm({ ...form, incidentDetails: e.target.value })}
              rows={3}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg-md hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.policyId || form.incidentDetails.length < 5 || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg-md hover:bg-blue-800 disabled:opacity-50"
          >
            Register & Verify Coverage
          </button>
        </div>
      </Modal>

      {/* Update Claim Status Modal */}
      <Modal
        open={Boolean(transitionTarget)}
        onClose={() => setTransitionTarget(null)}
        title={`Update Claim ${transitionTarget?.claimNumber || ''}`}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Next Stage</label>
            <Select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value)}
              size="md"
            >
              {getAllowedTransitions(transitionTarget).map((st) => (
                <option key={st} value={st}>
                  {st.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurer Claim Ref #</label>
            <input
              value={insurerClaimRef}
              onChange={(e) => setInsurerClaimRef(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Approved Amount (INR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={approvedAmount}
                onKeyDown={preventNegativeKey}
                onChange={(e) => setApprovedAmount(sanitizeNonNegative(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Settlement Amount (INR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={settlementAmount}
                onKeyDown={preventNegativeKey}
                onChange={(e) => setSettlementAmount(sanitizeNonNegative(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg-md tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Insurer Decision / Activity Note
            </label>
            <textarea
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg-md"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setTransitionTarget(null)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg-md hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={transitionMut.isPending}
            onClick={() => transitionMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg-md hover:bg-blue-800 disabled:opacity-50"
          >
            Update Claim
          </button>
        </div>
      </Modal>
    </div>
  );
}
