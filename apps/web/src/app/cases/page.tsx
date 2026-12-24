'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Plus, Search } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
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
} from '@/components/ui/Primitives';

const CASE_STAGES = [
  'ENQUIRY',
  'TELECALLING',
  'REQUIREMENTS',
  'DOCUMENTS_PENDING',
  'SUBMITTED_TO_INSURER',
  'QUOTATIONS_RECEIVED',
  'CUSTOMER_ACCEPTED',
  'BILLING_PENDING',
  'POLICY_ISSUED',
  'ACTIVE',
  'LOST',
  'CANCELLED',
];

function CasesPageContent() {
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState(searchParams.get('stage') || '');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const [form, setForm] = useState({
    customerId: '',
    categoryId: '',
    priority: 'MEDIUM',
    nextAction: 'Collect requirements & KYC documents',
    remarks: '',
  });

  const { data: cases, isLoading, error } = useQuery({
    queryKey: ['cases', search, stageFilter, categoryFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (stageFilter) qs.set('stage', stageFilter);
      if (categoryFilter) qs.set('categoryId', categoryFilter);
      return apiRequest<any[]>(`/cases?${qs.toString()}`);
    },
    placeholderData: (prev) => prev,
  });

  const { data: categories } = useQuery({
    queryKey: ['insurance-categories'],
    queryFn: () => apiRequest<any[]>('/insurance-categories'),
  });

  const { data: customersResp } = useQuery({
    queryKey: ['customers', 'cases-dd'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/cases', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          customerId: form.customerId || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cases'] });
      setCreateOpen(false);
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Insurance Cases"
        subtitle="Unified lifecycle workspace connecting enquiries, requirements, documents, quotes, billing, policies, claims & renewals"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton
              disabled={!cases || cases.length === 0}
              onExport={() => {
                exportRowsToExcel({
                  rows: cases || [],
                  fileName: 'ivy-insurance-cases',
                  sheetName: 'Cases',
                  columns: [
                    { header: 'Case #', value: (c) => c.caseNumber },
                    { header: 'Customer', value: (c) => c.customer?.fullName || c.lead?.prospectName },
                    { header: 'Category', value: (c) => c.category?.name },
                    { header: 'Stage', value: (c) => c.stage },
                    { header: 'Priority', value: (c) => c.priority },
                    { header: 'Next Action', value: (c) => c.nextAction },
                    { header: 'Updated', value: (c) => formatDateIST(c.updatedAt) },
                  ],
                });
              }}
            />
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              New Insurance Case
            </button>
          </div>
        }
      />

      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="relative lg:col-span-6">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search INS-2026-..., customer, vehicle #, policy #..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <Select
            aria-label="Filter by case stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            size="sm"
            wrapperClassName="lg:col-span-3"
          >
            <option value="">All Stages</option>
            {CASE_STAGES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            size="sm"
            wrapperClassName="lg:col-span-3"
          >
            <option value="">All Categories</option>
            {(categories || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {cases && (
        <DataTable
          data={cases}
          emptyTitle="No insurance cases found"
          emptyDescription="Create a new insurance case or lead to start tracking the end-to-end lifecycle."
          columns={[
            {
              accessorKey: 'caseNumber',
              header: 'Case ID',
              cell: ({ row }) => (
                <Link
                  href={`/cases/${row.original.id}`}
                  className="font-mono font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  {row.original.caseNumber}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              ),
            },
            {
              id: 'customer',
              header: 'Customer / Prospect',
              cell: ({ row }) => (
                <div>
                  <div className="font-medium text-slate-900">
                    {row.original.customer?.fullName ||
                      row.original.originatingLead?.prospectName ||
                      'Unassigned Prospect'}
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    {row.original.customer?.customerCode ||
                      row.original.originatingLead?.leadNumber ||
                      ''}
                  </div>
                </div>
              ),
            },
            {
              id: 'category',
              header: 'Category & Asset',
              cell: ({ row }) => (
                <div>
                  <div className="text-xs font-medium text-slate-800">
                    {row.original.category?.name}
                  </div>
                  {row.original.primaryAsset && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      {row.original.primaryAsset.registrationNumber ||
                        row.original.primaryAsset.displayName}
                    </div>
                  )}
                </div>
              ),
            },
            {
              accessorKey: 'stage',
              header: 'Stage',
              cell: ({ row }) => <StatusBadge status={row.original.stage} />,
            },
            {
              accessorKey: 'priority',
              header: 'Priority',
              cell: ({ row }) => <StatusBadge status={row.original.priority} />,
            },
            {
              id: 'assignedTo',
              header: 'Owner',
              cell: ({ row }) => (
                <span className="text-xs">{row.original.assignedTo?.fullName || 'Unassigned'}</span>
              ),
            },
            {
              accessorKey: 'updatedAt',
              header: 'Updated',
              cell: ({ row }) => formatDateIST(row.original.updatedAt),
            },
          ]}
        />
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Open New Insurance Case">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Category *</label>
            <Select
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              size="md"
            >
              <option value="">Select Category...</option>
              {(categories || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer (Optional)</label>
            <Select
              value={form.customerId}
              onChange={(e) => setForm({ ...form, customerId: e.target.value })}
              size="md"
            >
              <option value="">Select Existing Customer...</option>
              {(customersResp?.data || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerCode} — {c.fullName}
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
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Next Required Action</label>
            <input
              value={form.nextAction}
              onChange={(e) => setForm({ ...form, nextAction: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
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
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.categoryId || createMut.isPending}
            onClick={() => createMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            {createMut.isPending ? 'Creating...' : 'Create Case'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

export default function CasesPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={6} />}>
      <CasesPageContent />
    </Suspense>
  );
}
