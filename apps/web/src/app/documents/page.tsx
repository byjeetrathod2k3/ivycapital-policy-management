'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileUp, Search, Trash2, Upload } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import { DocumentPreviewModal } from '@/components/ui/DocumentPreviewModal';
import { DocumentUploadModal } from '@/components/ui/DocumentUploadModal';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  LoadingSkeleton,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';
import { DOCUMENT_STATUS_TRANSITIONS, DocumentStatus } from '@ivy/contracts';

export default function DocumentsPage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<any>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [entityType, setEntityType] = useState('CUSTOMER');
  const [entityId, setEntityId] = useState('');
  const [uploadErr, setUploadErr] = useState('');
  const [dupNotice, setDupNotice] = useState<string | null>(null);

  const { data: docs, isLoading, error } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiRequest<any[]>('/documents'),
  });

  const { data: customersResp } = useQuery({
    queryKey: ['customers', 'docs-dropdown'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
  });

  const uploadMut = useMutation({
    mutationFn: async (payload: {
      file: File;
      category: string;
      title: string;
      expiresAt?: string;
      verificationRemarks?: string;
      replaceDocumentId?: string;
    }) => {
      const targetEntityId = replaceTarget?.entityId || entityId;
      const targetEntityType = replaceTarget?.entityType || entityType;
      if (!targetEntityId) throw new Error('Please select a customer');
      const fd = new FormData();
      fd.append('file', payload.file);
      fd.append('category', payload.category);
      fd.append('title', payload.title);
      fd.append('entityType', targetEntityType);
      fd.append('entityId', targetEntityId);
      if (payload.expiresAt) fd.append('expiresAt', payload.expiresAt);
      if (payload.verificationRemarks) fd.append('verificationRemarks', payload.verificationRemarks);
      if (payload.replaceDocumentId) fd.append('replaceDocumentId', payload.replaceDocumentId);
      return apiRequest<{ document: any; duplicateMatch: any }>('/documents/upload', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      setUploadErr('');
      if (res.duplicateMatch) {
        setDupNotice(
          `Checksum match detected with existing document ${res.duplicateMatch.documentNumber}`,
        );
        notch.warning('Duplicate File Detected', `Matches ${res.duplicateMatch.documentNumber}`);
      } else {
        setDupNotice(null);
        notch.success('Document Uploaded', `${res.document?.documentNumber || 'File'} stored securely`);
      }
      setUploadOpen(false);
      setReplaceTarget(null);
    },
    onError: (err: any) => setUploadErr(err?.message || 'Upload failed'),
  });

  const softDeleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      notch.success('Document Archived', 'Removed from active list (preserved in audit archive)');
    },
    onError: (err: any) => notch.error('Delete Failed', err?.message || 'Could not remove document'),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/documents/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });

  const filteredDocs = (docs || []).filter((d) => {
    const q = searchFilter.trim().toLowerCase();
    const matchSearch =
      !q ||
      d.documentNumber?.toLowerCase().includes(q) ||
      d.title?.toLowerCase().includes(q) ||
      d.originalFileName?.toLowerCase().includes(q);
    const matchCat = !categoryFilter || d.category === categoryFilter;
    const matchStatus = !statusFilter || d.status === statusFilter;
    return matchSearch && matchCat && matchStatus;
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Document Management System"
        subtitle="Secure document vault with duplicate detection, file validation, and verification workflow"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton
              disabled={filteredDocs.length === 0}
              onExport={() => {
                exportRowsToExcel({
                  rows: filteredDocs,
                  fileName: 'ivy-documents',
                  sheetName: 'Documents',
                  columns: [
                    { header: 'Doc #', value: (d) => d.documentNumber },
                    { header: 'Title', value: (d) => d.title },
                    { header: 'Category', value: (d) => d.category },
                    { header: 'File Name', value: (d) => d.originalFileName },
                    { header: 'Size (KB)', value: (d) => Number((d.sizeBytes / 1024).toFixed(1)) },
                    { header: 'Status', value: (d) => d.status },
                    { header: 'Uploaded', value: (d) => formatDateIST(d.createdAt) },
                  ],
                });
              }}
            />
            <button
              type="button"
              onClick={() => {
                setUploadErr('');
                setUploadOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Document
            </button>
          </div>
        }
      />

      {dupNotice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-2.5 rounded text-xs">
          {dupNotice}
        </div>
      )}

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {docs && (
        <>
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search Doc #, title, filename..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <Select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              size="sm"
              wrapperClassName="w-full sm:w-44 shrink-0"
            >
              <option value="">All Categories</option>
              <option value="KYC_ID">KYC / Aadhaar</option>
              <option value="PAN">PAN Card</option>
              <option value="RC_COPY">Vehicle RC Copy</option>
              <option value="PREVIOUS_POLICY">Previous Policy</option>
              <option value="PROPERTY_DOCS">Property Docs</option>
              <option value="INSURER_QUOTATION">Insurer Quotation</option>
              <option value="ISSUED_POLICY">Issued Policy</option>
              <option value="CLAIM_EVIDENCE">Claim Evidence</option>
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              size="sm"
              wrapperClassName="w-full sm:w-44 shrink-0"
            >
              <option value="">All Statuses</option>
              <option value="REQUESTED">Requested</option>
              <option value="RECEIVED">Received</option>
              <option value="UNDER_VERIFICATION">Under Verification</option>
              <option value="VERIFIED">Verified</option>
              <option value="REJECTED">Rejected</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
          </div>
          <DataTable
            data={filteredDocs}
            emptyTitle="No documents match your filters"
          columns={[
            { accessorKey: 'documentNumber', header: 'Doc #' },
            { accessorKey: 'title', header: 'Title' },
            { accessorKey: 'category', header: 'Category' },
            {
              accessorKey: 'sizeBytes',
              header: 'Size',
              cell: ({ row }) => (
                <span className="font-mono text-xs">
                  {(row.original.sizeBytes / 1024).toFixed(1)} KB
                </span>
              ),
            },
            {
              accessorKey: 'status',
              header: 'Workflow Status',
              cell: ({ row }) => {
                const current = row.original.status as DocumentStatus;
                const next = DOCUMENT_STATUS_TRANSITIONS[current] || [];
                return (
                  <div className="flex flex-wrap items-center justify-end sm:justify-start gap-1.5 min-w-0">
                    <StatusBadge status={current} />
                    {next.length > 0 && (
                      <Select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            statusMut.mutate({ id: row.original.id, status: e.target.value });
                          }
                        }}
                        size="sm"
                        wrapperClassName="w-[130px]"
                      >
                        <option value="">Update...</option>
                        {next.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                );
              },
            },
            {
              accessorKey: 'createdAt',
              header: 'Uploaded',
              cell: ({ row }) => formatDateIST(row.original.createdAt),
            },
            {
              id: 'actions',
              header: 'Actions',
              cell: ({ row }) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(row.original)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-blue-200 bg-blue-50 text-blue-700 rounded hover:bg-blue-100"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    View
                  </button>
                  <a
                    href={`/api/v1/documents/${row.original.id}/download`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadErr('');
                      setReplaceTarget(row.original);
                      setUploadOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Remove ${row.original.title} (${row.original.documentNumber}) from active documents?`)) {
                        softDeleteMut.mutate(row.original.id);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-rose-200 bg-rose-50 text-rose-700 rounded hover:bg-rose-100"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              ),
            },
          ]}
        />
        </>
      )}

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />

      <DocumentUploadModal
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          setReplaceTarget(null);
        }}
        replaceDoc={replaceTarget}
        isPending={uploadMut.isPending}
        errorMessage={uploadErr}
        onSubmit={(payload) => uploadMut.mutate(payload)}
        customerSelector={
          !replaceTarget ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer *</label>
              <Select
                value={entityId}
                onChange={(e) => {
                  setEntityType('CUSTOMER');
                  setEntityId(e.target.value);
                }}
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
          ) : null
        }
      />
    </div>
  );
}
