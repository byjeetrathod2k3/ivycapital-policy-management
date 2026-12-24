'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, ChevronLeft, ChevronRight, FilterX, Kanban, List, Plus, Search } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel, fetchAllPaginatedForExport } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  isValidEmail,
  isValidPhoneIN,
  normalizeEmail,
  normalizePhoneIN,
  normalizeVehicleReg,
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
  formatDateIST,
  preventNegativeKey,
  sanitizeNonNegative,
} from '@/components/ui/Primitives';
import { LEAD_STAGE_TRANSITIONS, LeadStage } from '@ivy/contracts';

export default function LeadsPage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const [view, setView] = useState<'table' | 'kanban'>('table');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [createOpen, setCreateOpen] = useState(false);
  const [convertTarget, setConvertTarget] = useState<any>(null);
  const [dupWarning, setDupWarning] = useState<any[]>([]);
  const [leadErrors, setLeadErrors] = useState<Record<string, string>>({});
  const [draggingLead, setDraggingLead] = useState<any>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<{ lead: any; targetStage: string } | null>(null);

  const [form, setForm] = useState({
    prospectName: '',
    prospectPhone: '',
    prospectEmail: '',
    source: 'TELEPHONE',
    priority: 'MEDIUM',
    productCategoryCode: 'CAR',
    referralAgentId: '',
    requirementSummary: '',
  });

  const [convertForm, setConvertForm] = useState({
    assetType: 'VEHICLE',
    displayName: '',
    registrationNumber: '',
    make: '',
    model: '',
    manufacturingYear: '2022',
    fuelType: 'Petrol',
    previousInsurer: '',
    previousPolicyNo: '',
    requestedIdv: '',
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
    if (stageFilter) p.set('stage', stageFilter);
    if (sourceFilter) p.set('source', sourceFilter);
    if (priorityFilter) p.set('priority', priorityFilter);
    if (categoryFilter) p.set('productCategoryCode', categoryFilter);
    if (agentFilter) p.set('referralAgentId', agentFilter);
    return p;
  })();

  const leadsQueryString = (() => {
    const p = new URLSearchParams(filterParams.toString());
    p.set('page', String(page));
    p.set('pageSize', String(pageSize));
    return p.toString();
  })();

  const handleExportExcel = async () => {
    const rows = await fetchAllPaginatedForExport<any>('/leads', filterParams);
    const count = exportRowsToExcel({
      rows,
      fileName: 'ivy-leads',
      sheetName: 'Leads',
      columns: [
        { header: 'Lead #', value: (l) => l.leadNumber },
        { header: 'Prospect Name', value: (l) => l.prospectName },
        { header: 'Phone', value: (l) => l.prospectPhone },
        { header: 'Email', value: (l) => l.prospectEmail },
        { header: 'Category', value: (l) => l.productCategoryCode },
        { header: 'Source', value: (l) => l.source },
        { header: 'Priority', value: (l) => l.priority },
        { header: 'Stage', value: (l) => l.stage },
        { header: 'Referral Agent', value: (l) => l.referralAgent?.fullName || 'Direct' },
        { header: 'Next Follow-up', value: (l) => formatDateIST(l.nextFollowUpAt) },
        { header: 'Requirement Summary', value: (l) => l.requirementSummary },
      ],
    });
    notch.success('Excel Exported', `Downloaded ${count.toLocaleString('en-IN')} filtered leads.`);
  };

  const { data: leadsResp, isLoading, error } = useQuery({
    queryKey: ['leads', leadsQueryString],
    queryFn: () => apiRequestWithMeta<any[]>(`/leads?${leadsQueryString}`),
    placeholderData: (prev) => prev,
  });

  const leadsMeta: any = leadsResp?.meta || {};
  const leadsSummary = leadsMeta.summary || {};
  const leadsTotalPages = leadsMeta.totalPages || 1;
  const leadsTotal = leadsMeta.total || 0;

  const hasActiveFilters = Boolean(
    search ||
      stageFilter ||
      sourceFilter ||
      priorityFilter ||
      categoryFilter ||
      agentFilter ||
      sortBy !== 'newest',
  );

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStageFilter('');
    setSourceFilter('');
    setPriorityFilter('');
    setCategoryFilter('');
    setAgentFilter('');
    setSortBy('newest');
    setPage(1);
  };

  const { data: categories } = useQuery({
    queryKey: ['insurance-categories'],
    queryFn: () => apiRequest<any[]>('/insurance-categories'),
  });

  const { data: agents } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<any[]>('/agents'),
  });

  const createMut = useMutation({
    mutationFn: () => {
      const errs: Record<string, string> = {};
      if (form.prospectName.trim().length < 2) {
        errs.prospectName = 'Prospect name is required (min 2 characters)';
      }
      if (!isValidPhoneIN(form.prospectPhone)) {
        errs.prospectPhone = 'Enter a valid 10-digit Indian mobile number';
      }
      if (form.prospectEmail && !isValidEmail(form.prospectEmail)) {
        errs.prospectEmail = 'Enter a valid email address';
      }
      if (!form.productCategoryCode) {
        errs.productCategoryCode = 'Select an insurance category';
      }
      if (Object.keys(errs).length > 0) {
        setLeadErrors(errs);
        throw new Error(Object.values(errs)[0]);
      }
      setLeadErrors({});

      return apiRequest<{ lead: any; duplicateWarnings: any[] }>('/leads', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          prospectName: form.prospectName.trim(),
          prospectPhone: normalizePhoneIN(form.prospectPhone),
          prospectEmail: form.prospectEmail ? normalizeEmail(form.prospectEmail) : '',
          referralAgentId: form.referralAgentId || null,
        }),
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      if (res.duplicateWarnings?.length > 0) {
        setDupWarning(res.duplicateWarnings);
        notch.warning('Duplicate Phone Detected', `Lead ${res.lead?.leadNumber} created with duplicate warning`);
      } else {
        setCreateOpen(false);
        notch.success('Lead Created', `${res.lead?.leadNumber} registered`);
      }
      setForm({
        prospectName: '',
        prospectPhone: '',
        prospectEmail: '',
        source: 'TELEPHONE',
        priority: 'MEDIUM',
        productCategoryCode: 'CAR',
        referralAgentId: '',
        requirementSummary: '',
      });
    },
  });

  const stageMut = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) =>
      apiRequest(`/leads/${id}/stage`, { method: 'PATCH', body: JSON.stringify({ stage }) }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      notch.success('Lead Stage Updated', `Moved to ${vars.stage.replace(/_/g, ' ')}`);
      setPendingMove(null);
    },
  });

  const convertMut = useMutation({
    mutationFn: () =>
      apiRequest(`/leads/${convertTarget.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({
          asset: convertForm.displayName || convertForm.registrationNumber
            ? {
                assetType: convertForm.assetType,
                displayName: convertForm.displayName || convertForm.registrationNumber,
                registrationNumber: convertForm.registrationNumber || undefined,
                make: convertForm.make || undefined,
                model: convertForm.model || undefined,
                manufacturingYear: convertForm.manufacturingYear
                  ? Number(convertForm.manufacturingYear)
                  : undefined,
                fuelType: convertForm.fuelType || undefined,
              }
            : undefined,
          previousInsurer: convertForm.previousInsurer || undefined,
          previousPolicyNo: convertForm.previousPolicyNo || undefined,
          requestedIdv: convertForm.requestedIdv || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['insurance-requests'] });
      setConvertTarget(null);
    },
  });

  const leads = leadsResp?.data || [];
  const kanbanStages: LeadStage[] = [
    'NEW',
    'ASSIGNED',
    'CONTACTED',
    'QUALIFIED',
    'DOCUMENTS_PENDING',
    'QUOTATION_IN_PROGRESS',
    'QUOTATION_SHARED',
    'ACCEPTED',
    'CONVERTED',
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leads & Sales Pipeline"
        subtitle="Manage enquiries from referrals, telecalling, renewals, and Excel imports"
        actions={
          <>
            <ExportExcelButton onExport={handleExportExcel} />
            <div className="inline-flex border border-slate-300 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setView('table')}
                className={`px-2.5 py-1.5 text-xs flex items-center gap-1 ${
                  view === 'table' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setView('kanban')}
                className={`px-2.5 py-1.5 text-xs flex items-center gap-1 ${
                  view === 'kanban' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                Kanban
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setDupWarning([]);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              New Lead
            </button>
          </>
        }
      />

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            resetFilters();
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            !stageFilter && !priorityFilter
              ? 'border-slate-400 bg-slate-50 ring-1 ring-slate-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Total Leads</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">
            {leadsSummary.totalAll ?? 0}
          </div>
        </button>
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="text-[11px] font-medium text-slate-500">Open Pipeline</div>
          <div className="text-lg font-semibold text-blue-700 mt-0.5">
            {leadsSummary.openCount ?? 0}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setPriorityFilter('HIGH');
            setStageFilter('');
            setPage(1);
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            priorityFilter === 'HIGH'
              ? 'border-amber-400 bg-amber-50/70 ring-1 ring-amber-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">High / Urgent Open</div>
          <div className="text-lg font-semibold text-amber-700 mt-0.5">
            {leadsSummary.highPriorityCount ?? 0}
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setStageFilter('CONVERTED');
            setPriorityFilter('');
            setPage(1);
          }}
          className={`text-left rounded-md border p-3 transition-colors ${
            stageFilter === 'CONVERTED'
              ? 'border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-300'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Converted</div>
          <div className="text-lg font-semibold text-emerald-700 mt-0.5">
            {leadsSummary.convertedCount ?? 0}
          </div>
        </button>
      </div>

      {/* Unified Filter Bar */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-3">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search lead #, prospect, phone, email..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <Select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => {
              setStageFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Stages</option>
            {Object.keys(LEAD_STAGE_TRANSITIONS).map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Sources</option>
            <option value="TELEPHONE">Telephone</option>
            <option value="WALK_IN">Walk-in</option>
            <option value="REFERRAL">Referral</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="WEBSITE">Website</option>
            <option value="RENEWAL">Renewal</option>
            <option value="EXCEL_IMPORT">Excel Import</option>
          </Select>

          <Select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-1"
          >
            <option value="">Priority</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </Select>

          <Select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            size="sm"
            wrapperClassName="lg:col-span-2"
          >
            <option value="">All Categories</option>
            {(categories || []).map((c: any) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </Select>

          <div className="lg:col-span-2 flex items-center gap-1.5">
            <Select
              aria-label="Sort leads"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              size="sm"
              wrapperClassName="w-full"
            >
              <option value="newest">Newest First</option>
              <option value="followUpAsc">Next Follow-up</option>
              <option value="oldest">Oldest First</option>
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

      {!isLoading && !error && view === 'table' && (
        <DataTable
          data={leads}
          emptyTitle="No leads found"
          emptyDescription="Create a new enquiry or import leads from Excel."
          columns={[
            { accessorKey: 'leadNumber', header: 'Lead #' },
            {
              accessorKey: 'prospectName',
              header: 'Prospect',
              cell: ({ row }) => (
                <div>
                  <div className="font-medium text-slate-900">{row.original.prospectName}</div>
                  <div className="text-xs text-slate-500 font-mono">{row.original.prospectPhone}</div>
                </div>
              ),
            },
            { accessorKey: 'productCategoryCode', header: 'Category' },
            {
              accessorKey: 'source',
              header: 'Source',
              cell: ({ row }) => (
                <div>
                  <div className="text-xs">{row.original.source}</div>
                  {row.original.referralAgent && (
                    <div className="text-[11px] text-slate-500">
                      Ref: {row.original.referralAgent.fullName}
                    </div>
                  )}
                </div>
              ),
            },
            {
              accessorKey: 'priority',
              header: 'Priority',
              cell: ({ row }) => <StatusBadge status={row.original.priority} />,
            },
            {
              accessorKey: 'stage',
              header: 'Stage',
              cell: ({ row }) => {
                const current = row.original.stage as LeadStage;
                const nextOptions = LEAD_STAGE_TRANSITIONS[current] || [];
                return (
                  <div className="flex flex-wrap items-center justify-end sm:justify-start gap-1.5 min-w-0">
                    <StatusBadge status={current} />
                    {nextOptions.length > 0 && (
                      <Select
                        aria-label={`Move stage for ${row.original.leadNumber}`}
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            stageMut.mutate({ id: row.original.id, stage: e.target.value });
                          }
                        }}
                        size="sm"
                        wrapperClassName="w-[140px]"
                      >
                        <option value="">Move...</option>
                        {nextOptions.map((ns) => (
                          <option key={ns} value={ns}>
                            {ns.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                );
              },
            },
            {
              accessorKey: 'nextFollowUpAt',
              header: 'Next Follow-up',
              cell: ({ row }) => formatDateIST(row.original.nextFollowUpAt),
            },
            {
              id: 'actions',
              header: 'Convert',
              cell: ({ row }) =>
                row.original.stage !== 'CONVERTED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setConvertTarget(row.original);
                      setConvertForm((prev) => ({
                        ...prev,
                        displayName: `${row.original.prospectName} ${row.original.productCategoryCode}`,
                      }));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded hover:bg-teal-100"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    Convert
                  </button>
                ),
            },
          ]}
        />
      )}

      {!isLoading && !error && leadsTotal > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] text-xs text-slate-600">
          <div>
            Showing page <span className="font-semibold text-slate-900">{page}</span> of{' '}
            <span className="font-semibold text-slate-900">{leadsTotalPages}</span> ({leadsTotal}{' '}
            matching leads)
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
              disabled={page >= leadsTotalPages}
              onClick={() => setPage((p) => Math.min(leadsTotalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {!isLoading && !error && view === 'kanban' && (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {kanbanStages.map((stage) => {
            const stageLeads = leads.filter((l) => l.stage === stage);
            const allowedFromDrag = draggingLead
              ? (LEAD_STAGE_TRANSITIONS[draggingLead.stage as LeadStage] || []).includes(stage as LeadStage)
              : false;
            const isDropActive = dragOverStage === stage && draggingLead && draggingLead.stage !== stage;

            return (
              <div
                key={stage}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStage !== stage) setDragOverStage(stage);
                }}
                onDragLeave={() => {
                  if (dragOverStage === stage) setDragOverStage(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverStage(null);
                  if (!draggingLead || draggingLead.stage === stage) return;
                  const allowed = LEAD_STAGE_TRANSITIONS[draggingLead.stage as LeadStage] || [];
                  if (!allowed.includes(stage as LeadStage)) {
                    notch.warning(
                      'Transition Not Allowed',
                      `Cannot move directly from ${draggingLead.stage.replace(/_/g, ' ')} to ${stage.replace(/_/g, ' ')}.`,
                    );
                    setDraggingLead(null);
                    return;
                  }
                  setPendingMove({ lead: draggingLead, targetStage: stage });
                  setDraggingLead(null);
                }}
                className={`w-72 shrink-0 rounded-md p-2.5 flex flex-col gap-2 min-h-[260px] transition-colors border ${
                  isDropActive && allowedFromDrag
                    ? 'bg-blue-50 border-blue-400 ring-2 ring-blue-300'
                    : isDropActive && !allowedFromDrag
                    ? 'bg-rose-50/70 border-rose-300'
                    : draggingLead && allowedFromDrag
                    ? 'bg-blue-50/30 border-blue-200'
                    : 'bg-slate-100 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-slate-700">
                    {stage.replace(/_/g, ' ')}
                  </span>
                  <span className="text-xs font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    {stageLeads.length}
                  </span>
                </div>
                {stageLeads.map((l) => (
                  <div
                    key={l.id}
                    draggable
                    onDragStart={(e) => {
                      setDraggingLead(l);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', l.id);
                    }}
                    onDragEnd={() => {
                      setDraggingLead(null);
                      setDragOverStage(null);
                    }}
                    className={`bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-2.5 text-xs space-y-1 cursor-grab active:cursor-grabbing hover:border-blue-300 hover:shadow-sm transition-all ${
                      draggingLead?.id === l.id ? 'opacity-50 ring-1 ring-blue-400' : ''
                    }`}
                  >
                    <div className="font-mono text-[11px] text-slate-500">{l.leadNumber}</div>
                    <div className="font-semibold text-slate-900">{l.prospectName}</div>
                    <div className="text-slate-600 font-mono">{l.prospectPhone}</div>
                    <div className="flex items-center justify-between pt-1">
                      <StatusBadge status={l.priority} />
                      <span className="text-[11px] text-slate-500">{l.productCategoryCode}</span>
                    </div>
                    {(LEAD_STAGE_TRANSITIONS[l.stage as LeadStage] || []).length > 0 && (
                      <div className="pt-1">
                        <Select
                          aria-label={`Move ${l.prospectName} to stage`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              setPendingMove({ lead: l, targetStage: e.target.value });
                            }
                          }}
                          size="sm"
                          className="bg-slate-50 text-slate-700"
                        >
                          <option value="">Move to stage...</option>
                          {(LEAD_STAGE_TRANSITIONS[l.stage as LeadStage] || []).map((nextS) => (
                            <option key={nextS} value={nextS}>
                              {nextS.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Kanban Drag-and-Drop Confirmation Modal */}
      <Modal
        open={Boolean(pendingMove)}
        onClose={() => setPendingMove(null)}
        title="Confirm Lead Stage Move"
      >
        {pendingMove && (
          <div className="space-y-4 text-sm">
            <p className="text-xs text-slate-700 leading-relaxed">
              Move lead{' '}
              <span className="font-mono font-semibold text-slate-900">
                {pendingMove.lead.leadNumber}
              </span>{' '}
              (<span className="font-semibold">{pendingMove.lead.prospectName}</span>) from{' '}
              <span className="font-semibold">{pendingMove.lead.stage.replace(/_/g, ' ')}</span> to{' '}
              <span className="font-semibold text-blue-700">
                {pendingMove.targetStage.replace(/_/g, ' ')}
              </span>
              ?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingMove(null)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={stageMut.isPending}
                onClick={() =>
                  stageMut.mutate({
                    id: pendingMove.lead.id,
                    stage: pendingMove.targetStage,
                  })
                }
                className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                {stageMut.isPending ? 'Moving...' : 'Confirm Move'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Lead Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Insurance Lead">
        {dupWarning.length > 0 && (
          <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
            <div className="font-semibold">Duplicate phone detected on active lead(s):</div>
            {dupWarning.map((d) => (
              <div key={d.id}>
                • {d.leadNumber} — {d.prospectName} ({d.stage})
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Prospect Name *</label>
            <input
              value={form.prospectName}
              onChange={(e) => setForm({ ...form, prospectName: e.target.value })}
              placeholder="Full name"
              className={`w-full px-3 py-2 border rounded ${
                leadErrors.prospectName ? 'border-rose-400' : 'border-slate-300'
              }`}
            />
            {leadErrors.prospectName && (
              <p className="text-[11px] text-rose-600 mt-1">{leadErrors.prospectName}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number *</label>
            <input
              type="tel"
              value={form.prospectPhone}
              onChange={(e) => setForm({ ...form, prospectPhone: e.target.value })}
              onBlur={() =>
                form.prospectPhone &&
                setForm({ ...form, prospectPhone: normalizePhoneIN(form.prospectPhone) })
              }
              placeholder="9820012345"
              className={`w-full px-3 py-2 border rounded font-mono ${
                leadErrors.prospectPhone ? 'border-rose-400' : 'border-slate-300'
              }`}
            />
            {leadErrors.prospectPhone && (
              <p className="text-[11px] text-rose-600 mt-1">{leadErrors.prospectPhone}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={form.prospectEmail}
              onChange={(e) => setForm({ ...form, prospectEmail: e.target.value })}
              onBlur={() =>
                form.prospectEmail &&
                setForm({ ...form, prospectEmail: normalizeEmail(form.prospectEmail) })
              }
              placeholder="name@domain.com"
              className={`w-full px-3 py-2 border rounded ${
                leadErrors.prospectEmail ? 'border-rose-400' : 'border-slate-300'
              }`}
            />
            {leadErrors.prospectEmail && (
              <p className="text-[11px] text-rose-600 mt-1">{leadErrors.prospectEmail}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Category</label>
            <Select
              value={form.productCategoryCode}
              onChange={(e) => setForm({ ...form, productCategoryCode: e.target.value })}
              size="md"
            >
              {(categories || []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Lead Source</label>
            <Select
              value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}
              size="md"
            >
              <option value="TELEPHONE">TELEPHONE</option>
              <option value="AGENT_REFERRAL">AGENT REFERRAL</option>
              <option value="DIRECT">DIRECT</option>
              <option value="EXISTING_CUSTOMER">EXISTING CUSTOMER</option>
              <option value="RENEWAL_OPPORTUNITY">RENEWAL OPPORTUNITY</option>
              <option value="WEBSITE">WEBSITE</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Referral Agent</label>
            <Select
              value={form.referralAgentId}
              onChange={(e) => setForm({ ...form, referralAgentId: e.target.value })}
              size="md"
            >
              <option value="">None / Direct</option>
              {(agents || []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.agentCode} — {a.fullName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
            <Select
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value })}
              size="md"
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="URGENT">URGENT</option>
            </Select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Requirement Summary</label>
            <textarea
              value={form.requirementSummary}
              onChange={(e) => setForm({ ...form, requirementSummary: e.target.value })}
              rows={2}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Close
          </button>
          <button
            type="button"
            disabled={!form.prospectName || !form.prospectPhone || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
          >
            {createMut.isPending ? 'Saving...' : 'Create Lead'}
          </button>
        </div>
      </Modal>

      {/* Convert Lead Modal */}
      <Modal
        open={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title={`Convert Lead ${convertTarget?.leadNumber || ''} to Customer & Insurance Request`}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Asset Type</label>
            <Select
              value={convertForm.assetType}
              onChange={(e) => setConvertForm({ ...convertForm, assetType: e.target.value })}
              size="md"
            >
              <option value="VEHICLE">VEHICLE</option>
              <option value="PROPERTY">PROPERTY</option>
              <option value="HEALTH_GROUP">HEALTH / PERSON</option>
              <option value="COMMERCIAL">COMMERCIAL / CARGO</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Asset Name / Label</label>
            <input
              value={convertForm.displayName}
              onChange={(e) => setConvertForm({ ...convertForm, displayName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle Registration #</label>
            <input
              value={convertForm.registrationNumber}
              onChange={(e) =>
                setConvertForm({ ...convertForm, registrationNumber: e.target.value })
              }
              placeholder="MH02AB1234"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Make / Model</label>
            <input
              value={`${convertForm.make} ${convertForm.model}`.trim()}
              onChange={(e) => setConvertForm({ ...convertForm, make: e.target.value })}
              placeholder="Hyundai Creta SX"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Previous Insurer</label>
            <input
              value={convertForm.previousInsurer}
              onChange={(e) => setConvertForm({ ...convertForm, previousInsurer: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Requested IDV (INR)</label>
            <input
              type="number"
              min={0}
              value={convertForm.requestedIdv}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setConvertForm({ ...convertForm, requestedIdv: sanitizeNonNegative(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setConvertTarget(null)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={convertMut.isPending}
            onClick={() => convertMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800"
          >
            {convertMut.isPending ? 'Converting...' : 'Convert & Create Request'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
