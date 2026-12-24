'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Download, Eye, FileUp, History, PhoneCall, Plus, RefreshCw, Shield, Trash2, Upload, Users } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useAuth } from '@/lib/auth-context';
import { useNotch } from '@/components/ui/NotchNotification';
import { DocumentPreviewModal } from '@/components/ui/DocumentPreviewModal';
import { ALLOWED_DOC_ACCEPT, validateDocumentFile } from '@/components/ui/DocumentUploadModal';
import { DOCUMENT_STATUS_TRANSITIONS, DocumentStatus } from '@ivy/contracts';
import { normalizePhoneIN, normalizeVehicleReg } from '@/lib/normalize';
import { Permissions } from '@ivy/permissions';
import {
  ErrorState,
  ExportExcelButton,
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

export default function Customer360Page() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { can } = useAuth();
  const notch = useNotch();
  const [unmaskedPii, setUnmaskedPii] = useState<{ pan?: string | null; dobSelf?: string | null } | null>(null);
  const [policyHistoryFilter, setPolicyHistoryFilter] = useState<'ALL' | 'ACTIVE' | 'RENEWED' | 'EXPIRED'>('ALL');
  const [assetOpen, setAssetOpen] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docForm, setDocForm] = useState({
    category: 'KYC_ID',
    title: '',
    assetId: '',
    policyId: '',
  });
  const [familyOpen, setFamilyOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<any>(null);
  const [shareForm, setShareForm] = useState({
    updateType: 'RENEWAL_NOTIFICATION' as 'RENEWAL_NOTIFICATION' | 'CALL_LOG',
    summary: '',
    outcome: 'ANSWERED',
  });
  const [familyForm, setFamilyForm] = useState({
    mode: 'existing' as 'existing' | 'new',
    relatedCustomerId: '',
    relationship: 'SPOUSE',
    fullName: '',
    phone: '',
    dob: '',
    notifyOnRenewals: true,
    notifyOnCalls: true,
    notes: '',
  });
  const [assetError, setAssetError] = useState('');
  const [assetForm, setAssetForm] = useState({
    assetType: 'VEHICLE',
    displayName: '',
    insuredValue: '',
    registrationNumber: '',
    make: '',
    model: '',
    manufacturingYear: '',
    registrationDate: '',
    fuelType: 'Petrol',
    propertyType: 'Residential',
    occupancy: 'Owner Occupied',
    propertyAddress: '',
    coverageType: 'Family Floater',
    riskCategory: 'Fire & Special Perils',
    notes: '',
  });

  const { data: customer, isLoading, error } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => apiRequest<any>(`/customers/${id}`),
  });

  const { data: allCustomersResp } = useQuery({
    queryKey: ['customers', 'family-picker'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
    enabled: familyOpen,
  });

  const addFamilyMut = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}/family-members`, {
        method: 'POST',
        body: JSON.stringify({
          relatedCustomerId: familyForm.mode === 'existing' ? familyForm.relatedCustomerId || null : null,
          relationship: familyForm.relationship,
          fullName: familyForm.mode === 'new' ? familyForm.fullName : undefined,
          phone: familyForm.phone ? normalizePhoneIN(familyForm.phone) : undefined,
          dob: familyForm.dob || undefined,
          notifyOnRenewals: familyForm.notifyOnRenewals,
          notifyOnCalls: familyForm.notifyOnCalls,
          notes: familyForm.notes || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.success('Family Member Added', 'Linked to customer profile & renewal preferences saved');
      setFamilyOpen(false);
      setFamilyForm({
        mode: 'existing',
        relatedCustomerId: '',
        relationship: 'SPOUSE',
        fullName: '',
        phone: '',
        dob: '',
        notifyOnRenewals: true,
        notifyOnCalls: true,
        notes: '',
      });
    },
  });

  const toggleFamilyPrefMut = useMutation({
    mutationFn: ({ memberId, patch }: { memberId: string; patch: Record<string, boolean> }) =>
      apiRequest(`/customers/${id}/family-members/${memberId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.success('Preference Updated', 'Family notification setting saved');
    },
  });

  const removeFamilyMut = useMutation({
    mutationFn: (memberId: string) =>
      apiRequest(`/customers/${id}/family-members/${memberId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.info('Family Member Removed');
    },
  });

  const shareFamilyMut = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}/family-members/${shareTarget.id}/share-update`, {
        method: 'POST',
        body: JSON.stringify(shareForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.success(
        shareForm.updateType === 'CALL_LOG' ? 'Family Call Logged' : 'Renewal Update Shared',
        `Recorded for ${shareTarget?.fullName}`,
      );
      setShareTarget(null);
      setShareForm({ updateType: 'RENEWAL_NOTIFICATION', summary: '', outcome: 'ANSWERED' });
    },
  });

  const unmaskMut = useMutation({
    mutationFn: () => apiRequest<{ pan: string | null; dobSelf: string | null }>(`/customers/${id}/unmask-pii`, { method: 'POST' }),
    onSuccess: (res) => setUnmaskedPii(res),
  });

  const addAssetMut = useMutation({
    mutationFn: () => {
      const base: Record<string, any> = {
        assetType: assetForm.assetType,
        displayName: assetForm.displayName.trim(),
        insuredValue: assetForm.insuredValue || null,
      };
      if (assetForm.assetType === 'VEHICLE') {
        Object.assign(base, {
          registrationNumber: assetForm.registrationNumber || null,
          make: assetForm.make || null,
          model: assetForm.model || null,
          manufacturingYear: assetForm.manufacturingYear || null,
          registrationDate: assetForm.registrationDate || null,
          fuelType: assetForm.fuelType || null,
        });
      } else if (assetForm.assetType === 'PROPERTY') {
        Object.assign(base, {
          propertyType: assetForm.propertyType || null,
          occupancy: assetForm.occupancy || null,
          propertyAddress: assetForm.propertyAddress || null,
        });
      } else if (assetForm.assetType === 'HEALTH_GROUP') {
        base.attributes = {
          coverageType: assetForm.coverageType,
          notes: assetForm.notes || undefined,
        };
      } else if (assetForm.assetType === 'COMMERCIAL') {
        base.attributes = {
          riskCategory: assetForm.riskCategory,
          description: assetForm.notes || undefined,
        };
      }
      return apiRequest(`/customers/${id}/assets`, {
        method: 'POST',
        body: JSON.stringify(base),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.success('Asset Added', `${assetForm.displayName.trim()} linked to customer profile`);
      setAssetError('');
      setAssetOpen(false);
      setAssetForm({
        assetType: 'VEHICLE',
        displayName: '',
        insuredValue: '',
        registrationNumber: '',
        make: '',
        model: '',
        manufacturingYear: '',
        registrationDate: '',
        fuelType: 'Petrol',
        propertyType: 'Residential',
        occupancy: 'Owner Occupied',
        propertyAddress: '',
        coverageType: 'Family Floater',
        riskCategory: 'Fire & Special Perils',
        notes: '',
      });
    },
    onError: (err: any) => setAssetError(err?.message || 'Failed to add insured asset'),
  });

  const uploadDocMut = useMutation({
    mutationFn: async () => {
      if (!docFile) throw new Error('Select a file to upload');
      const fd = new FormData();
      fd.append('file', docFile);
      fd.append('category', docForm.category);
      fd.append('entityType', 'CUSTOMER');
      fd.append('entityId', id);
      fd.append('customerId', id);
      if (docForm.assetId) fd.append('assetId', docForm.assetId);
      if (docForm.policyId) fd.append('policyId', docForm.policyId);
      if (docForm.title.trim()) fd.append('title', docForm.title.trim());
      return apiRequest<{ document: any; duplicateMatch: any }>('/documents/upload', {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      if (res.duplicateMatch) {
        notch.warning('Duplicate Checksum Detected', `Matches ${res.duplicateMatch.documentNumber}`);
      } else {
        notch.success('Document Uploaded', `${res.document?.documentNumber} linked to customer`);
      }
      setDocOpen(false);
      setDocFile(null);
      setDocForm({ category: 'KYC_ID', title: '', assetId: '', policyId: '' });
    },
  });

  const docStatusMut = useMutation({
    mutationFn: ({ docId, status }: { docId: string; status: string }) =>
      apiRequest(`/documents/${docId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] });
      notch.success('Document Status Updated');
    },
  });

  if (isLoading) return <LoadingSkeleton rows={8} />;
  if (error) return <ErrorState message={(error as Error).message} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${customer.fullName} (${customer.customerCode})`}
        subtitle={`Customer 360° Profile • Status: ${customer.status} • Messaging Consent: ${customer.consentMessaging ? 'Granted' : 'Opted Out'}`}
        actions={
          <>
            {can(Permissions.CUSTOMERS_PII_UNMASK) && (
              <button
                type="button"
                onClick={() => unmaskMut.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-amber-300 bg-amber-50 text-amber-900 rounded hover:bg-amber-100"
              >
                <Shield className="w-3.5 h-3.5" />
                {unmaskedPii ? 'PII Revealed (Audited)' : 'Reveal Protected PAN/DOB'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setDocOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Document
            </button>
            <button
              type="button"
              onClick={() => setFamilyOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
            >
              <Users className="w-3.5 h-3.5" />
              Add / Link Family Member
            </button>
            <button
              type="button"
              onClick={() => {
                setAssetError('');
                setAssetOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Insured Asset
            </button>
          </>
        }
      />

      {/* Profile Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 text-sm">Identity & Contact</div>
          <div>
            <span className="text-slate-500">PAN:</span>{' '}
            <span className="font-mono font-semibold">
              {unmaskedPii?.pan || customer.panMasked || 'Not provided'}
            </span>
          </div>
          <div>
            <span className="text-slate-500">DOB:</span>{' '}
            <span className="font-mono">
              {unmaskedPii?.dobSelf || customer.dobSelfMasked || 'Not provided'}
            </span>
          </div>
          {(customer.contacts || []).map((c: any) => (
            <div key={c.id}>
              <span className="text-slate-500">{c.label}:</span>{' '}
              <span className="font-mono">{c.phone}</span> {c.email ? `(${c.email})` : ''}
            </div>
          ))}
          {(customer.addresses || []).map((a: any) => (
            <div key={a.id} className="text-slate-600">
              {a.line1} {a.city ? `, ${a.city}` : ''} {a.pincode || ''}
            </div>
          ))}
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 text-sm">
            Insured Assets ({customer.assets?.length || 0})
          </div>
          {(customer.assets || []).length === 0 ? (
            <div className="text-slate-500">No assets linked yet.</div>
          ) : (
            (customer.assets || []).map((a: any) => (
              <div key={a.id} className="p-2 bg-slate-50 border border-slate-200 rounded space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">{a.displayName}</span>
                  {a.assetCode && (
                    <span className="text-[10px] font-mono text-slate-500">{a.assetCode}</span>
                  )}
                </div>
                <div className="text-slate-600 font-mono text-[11px]">
                  {a.assetType}
                  {a.registrationNumber ? ` • ${a.registrationNumber}` : ''}
                  {a.fuelType ? ` • ${a.fuelType}` : ''}
                  {a.propertyType ? ` • ${a.propertyType}` : ''}
                  {a.insuredValue ? ` • IDV ${formatINR(a.insuredValue)}` : ''}
                </div>
                {(a.make || a.model || a.propertyAddress) && (
                  <div className="text-[11px] text-slate-500 truncate">
                    {[a.make, a.model, a.manufacturingYear, a.propertyAddress].filter(Boolean).join(' • ')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 text-sm">Portfolio Snapshot</div>
          <div>
            Total Policies: {customer.policies?.length || 0} (
            {(customer.policies || []).filter((p: any) => p.status === 'ACTIVE' || p.status === 'ISSUED' || p.status === 'EXPIRING').length} Active ·{' '}
            {(customer.policies || []).filter((p: any) => p.status === 'RENEWED').length} Renewed)
          </div>
          <div>Insurance Requests: {customer.requests?.length || 0}</div>
          <div>Invoices: {customer.invoices?.length || 0}</div>
          <div>Claims: {customer.claims?.length || 0}</div>
          <div>Documents: {customer.documents?.length || 0}</div>
        </div>
      </div>

      {/* Family Members & Shared Renewal / Call Notifications */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Family Members & Shared Renewal / Call Updates ({(customer.relatedPersons || []).length + (customer.linkedAsFamilyOf || []).length})
            </h2>
            <p className="text-xs text-slate-500">
              Link existing customers or add family members to share policy renewal notifications and call updates
            </p>
          </div>
          <button
            type="button"
            onClick={() => setFamilyOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Add / Link Member
          </button>
        </div>

        {(customer.relatedPersons || []).length === 0 && (customer.linkedAsFamilyOf || []).length === 0 ? (
          <div className="text-xs text-slate-500 py-2">
            No family members linked yet. Add a spouse, parent, child, or link an existing Ivy Capital customer.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(customer.relatedPersons || []).map((fm: any) => (
              <div
                key={fm.id}
                className="border border-slate-200 rounded-md p-3 bg-slate-50/60 flex flex-col justify-between gap-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      {fm.relatedCustomer ? (
                        <Link
                          href={`/customers/${fm.relatedCustomer.id}`}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {fm.fullName} ({fm.relatedCustomer.customerCode})
                        </Link>
                      ) : (
                        <span className="font-semibold text-slate-900">{fm.fullName}</span>
                      )}
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-white border border-slate-200 text-slate-700">
                        {fm.relationship}
                      </span>
                    </div>
                    <div className="text-slate-600 font-mono mt-0.5">
                      {fm.phone || fm.relatedCustomer?.contacts?.[0]?.phone || 'No phone'}
                      {fm.dobMasked ? ` • DOB: ${fm.dobMasked}` : ''}
                    </div>
                    {fm.relatedCustomer?.policies?.length > 0 && (
                      <div className="text-[11px] text-teal-700 mt-1">
                        Policies: {fm.relatedCustomer.policies.map((p: any) => p.policyNumber).join(', ')}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Remove family member"
                    onClick={() => removeFamilyMut.mutate(fm.id)}
                    className="text-slate-400 hover:text-rose-600 p-1 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(fm.notifyOnRenewals)}
                        onChange={(e) =>
                          toggleFamilyPrefMut.mutate({
                            memberId: fm.id,
                            patch: { notifyOnRenewals: e.target.checked },
                          })
                        }
                      />
                      <span>Renewal Alerts</span>
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(fm.notifyOnCalls)}
                        onChange={(e) =>
                          toggleFamilyPrefMut.mutate({
                            memberId: fm.id,
                            patch: { notifyOnCalls: e.target.checked },
                          })
                        }
                      />
                      <span>Call Updates</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShareTarget(fm);
                        setShareForm({
                          updateType: 'RENEWAL_NOTIFICATION',
                          summary: `Shared insurance renewal update for ${customer.fullName} with ${fm.fullName} (${fm.relationship}).`,
                          outcome: 'ANSWERED',
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 text-[11px] font-medium"
                    >
                      <BellRing className="w-3 h-3 text-amber-600" />
                      Share Renewal / Call
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {(customer.linkedAsFamilyOf || []).map((rev: any) => (
              <div
                key={`rev-${rev.id}`}
                className="border border-blue-200 rounded-md p-3 bg-blue-50/40 text-xs flex items-center justify-between"
              >
                <div>
                  <Link href={`/customers/${rev.customer.id}`} className="font-semibold text-blue-700 hover:underline">
                    {rev.customer.fullName} ({rev.customer.customerCode})
                  </Link>
                  <div className="text-[11px] text-slate-600">
                    Linked as primary family profile ({rev.relationship}) • {rev.customer.contacts?.[0]?.phone || ''}
                  </div>
                </div>
                <StatusBadge status="LINKED" />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Customer Documents */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Customer Documents ({customer.documents?.length || 0})
            </h2>
            <p className="text-xs text-slate-500">
              KYC, PAN, Vehicle RC, Policies, and Payment Proofs linked to {customer.fullName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDocOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
          >
            <FileUp className="w-3.5 h-3.5" />
            Add Document
          </button>
        </div>

        {(customer.documents || []).length === 0 ? (
          <div className="text-xs text-slate-500 py-2">
            No documents uploaded yet. Upload PAN, Aadhaar/KYC, Vehicle RC, or previous policy copies directly here.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {(customer.documents || []).map((doc: any) => {
              const current = doc.status as DocumentStatus;
              const next = DOCUMENT_STATUS_TRANSITIONS[current] || [];
              return (
                <div
                  key={doc.id}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-slate-500">{doc.documentNumber}</span>
                      <span className="font-semibold text-slate-900">{doc.title}</span>
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 border border-slate-200 text-slate-700">
                        {doc.category}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      {doc.originalFileName} • {(doc.sizeBytes / 1024).toFixed(1)} KB • Uploaded{' '}
                      {formatDateIST(doc.createdAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={current} />
                    {next.length > 0 && (
                      <Select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            docStatusMut.mutate({ docId: doc.id, status: e.target.value });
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
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(doc)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded hover:bg-blue-100"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
                    <a
                      href={`/api/v1/documents/${doc.id}/download`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Policies & Renewal History */}
      {(() => {
        const allPolicies: any[] = customer.policies || [];
        const policyById = new Map<string, any>(allPolicies.map((p) => [p.id, p]));
        const renewedFromIds = new Set<string>(
          allPolicies.map((p) => p.previousPolicyId).filter(Boolean),
        );
        const activePolicies = allPolicies.filter((p) =>
          ['ACTIVE', 'ISSUED', 'EXPIRING'].includes(p.status),
        );
        const renewedPolicies = allPolicies.filter((p) => p.status === 'RENEWED');
        const expiredPolicies = allPolicies.filter((p) =>
          ['EXPIRED', 'LAPSED', 'CANCELLED'].includes(p.status),
        );
        const totalPremium = allPolicies.reduce(
          (sum, p) => sum + Number(p.totalPolicyAmount || 0),
          0,
        );
        const filteredPolicies =
          policyHistoryFilter === 'ACTIVE'
            ? activePolicies
            : policyHistoryFilter === 'RENEWED'
              ? renewedPolicies
              : policyHistoryFilter === 'EXPIRED'
                ? expiredPolicies
                : allPolicies;

        const nowMs = Date.now();
        const nextExpiring = [...activePolicies]
          .filter((p) => p.expiryDate)
          .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime())[0];

        return (
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <History className="w-4 h-4 text-teal-700" />
                  Policies &amp; Renewal History ({allPolicies.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Complete policy lifecycle across renewals, active cover, and past terms
                </p>
              </div>
              {nextExpiring && (
                <Link
                  href={`/renewals?search=${encodeURIComponent(nextExpiring.policyNumber)}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded hover:bg-teal-100 self-start"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Next Renewal: {formatDateIST(nextExpiring.expiryDate)}
                </Link>
              )}
            </div>

            {allPolicies.length > 0 && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[11px] text-slate-500">Active / Current</div>
                    <div className="text-base font-semibold text-emerald-700">{activePolicies.length}</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[11px] text-slate-500">Renewed Terms</div>
                    <div className="text-base font-semibold text-blue-700">{renewedPolicies.length}</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[11px] text-slate-500">Expired / Lapsed</div>
                    <div className="text-base font-semibold text-amber-700">{expiredPolicies.length}</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[11px] text-slate-500">Lifetime Premium</div>
                    <div className="text-base font-semibold font-mono text-slate-900">
                      {formatINR(totalPremium)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ['ALL', `All History (${allPolicies.length})`],
                        ['ACTIVE', `Active & Upcoming (${activePolicies.length})`],
                        ['RENEWED', `Renewed History (${renewedPolicies.length})`],
                        ['EXPIRED', `Expired / Lapsed (${expiredPolicies.length})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setPolicyHistoryFilter(key)}
                        className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${
                          policyHistoryFilter === key
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <ExportExcelButton
                    disabled={filteredPolicies.length === 0}
                    onExport={() => {
                      exportRowsToExcel({
                        rows: filteredPolicies,
                        fileName: `ivy-customer-${customer.customerCode || id}-policies-${policyHistoryFilter.toLowerCase()}`,
                        sheetName: 'Policy History',
                        columns: [
                          { header: 'Policy #', value: (p: any) => p.policyNumber },
                          { header: 'Category', value: (p: any) => p.category?.name },
                          { header: 'Insurer', value: (p: any) => p.provider?.name },
                          { header: 'Start Date', value: (p: any) => formatDateIST(p.startDate) },
                          { header: 'Expiry Date', value: (p: any) => formatDateIST(p.expiryDate) },
                          { header: 'Total Amount (INR)', value: (p: any) => Number(p.totalPolicyAmount ?? 0) },
                          { header: 'Status', value: (p: any) => p.status },
                          { header: 'Renewal Status', value: (p: any) => p.renewalCase?.status },
                        ],
                      });
                    }}
                  />
                </div>
              </>
            )}

            {filteredPolicies.length === 0 ? (
              <div className="text-xs text-slate-500 py-3">
                {allPolicies.length === 0
                  ? 'No policies recorded for this customer.'
                  : 'No policies match the selected history filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Policy # &amp; Lineage</th>
                      <th className="py-2 pr-3 font-medium">LOB / Product</th>
                      <th className="py-2 pr-3 font-medium">Insurer</th>
                      <th className="py-2 pr-3 font-medium">Term (Start → Expiry)</th>
                      <th className="py-2 pr-3 font-medium text-right">Premium</th>
                      <th className="py-2 pr-3 font-medium">Policy Status</th>
                      <th className="py-2 font-medium">Renewal Track</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPolicies.map((p: any) => {
                      const prevPolicy = p.previousPolicyId ? policyById.get(p.previousPolicyId) : null;
                      const wasRenewed = renewedFromIds.has(p.id) || p.status === 'RENEWED';
                      const rc = p.renewalCase;
                      const rel = formatRelativeExpiry(p.expiryDate, { mode: 'expired' });

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-2.5 pr-3">
                            <div className="font-mono font-semibold text-slate-900">{p.policyNumber}</div>
                            {prevPolicy && (
                              <div className="text-[11px] text-teal-700 mt-0.5">
                                ↳ Renewed from <span className="font-mono">{prevPolicy.policyNumber}</span>
                              </div>
                            )}
                            {wasRenewed && !prevPolicy && (
                              <div className="text-[11px] text-blue-700 mt-0.5">↑ Renewed into newer term</div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-800">
                              {p.category?.name || p.category?.code || 'General'}
                            </div>
                            {p.asset?.registrationNumber && (
                              <div className="text-[11px] font-mono text-slate-500">
                                {p.asset.registrationNumber}
                              </div>
                            )}
                            {p.remarks && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[200px]" title={p.remarks}>
                                {p.remarks}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">{p.provider?.name || '—'}</td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <div className="text-slate-800">
                              {formatDateIST(p.startDate)} → {formatDateIST(p.expiryDate)}
                            </div>
                            {rel && !wasRenewed && (
                              <div
                                className={`text-[11px] mt-0.5 ${
                                  rel.diffDays < 0
                                    ? 'text-rose-600 font-medium'
                                    : rel.diffDays <= 30
                                      ? 'text-amber-700 font-medium'
                                      : 'text-slate-500'
                                }`}
                              >
                                {rel.label}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono font-medium text-slate-900 whitespace-nowrap">
                            {formatINR(p.totalPolicyAmount)}
                          </td>
                          <td className="py-2.5 pr-3">
                            <StatusBadge status={p.status} />
                          </td>
                          <td className="py-2.5">
                            {rc ? (
                              <div className="flex flex-col gap-1 items-start">
                                <StatusBadge status={rc.status} />
                                <Link
                                  href={`/renewals?search=${encodeURIComponent(p.policyNumber)}`}
                                  className="text-[11px] text-teal-700 hover:underline font-mono"
                                >
                                  {rc.renewalNumber}
                                </Link>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* Invoices & Claims */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Financial Summary</h2>
          {(customer.invoices || []).length === 0 ? (
            <div className="text-xs text-slate-500">No invoices issued.</div>
          ) : (
            <div className="space-y-2 text-xs">
              {customer.invoices.map((inv: any) => (
                <div key={inv.id} className="flex items-center justify-between p-2 border border-slate-100 rounded">
                  <div>
                    <span className="font-mono font-medium">{inv.invoiceNumber}</span>
                    <div className="text-slate-500">{formatDateIST(inv.invoiceDate)}</div>
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums font-semibold">{formatINR(inv.totalAmount)}</div>
                    <div className="text-slate-500">Out: {formatINR(inv.outstandingAmount)}</div>
                  </div>
                  <StatusBadge status={inv.status} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Claims & Calls</h2>
          {(customer.claims || []).length === 0 && (customer.callLogs || []).length === 0 ? (
            <div className="text-xs text-slate-500">No claims or call logs yet.</div>
          ) : (
            <div className="space-y-2 text-xs">
              {(customer.claims || []).map((cl: any) => (
                <div key={cl.id} className="flex items-center justify-between p-2 bg-rose-50/40 border border-rose-100 rounded">
                  <div>
                    <span className="font-mono font-medium">{cl.claimNumber}</span> — {cl.claimType}
                  </div>
                  <StatusBadge status={cl.status} />
                </div>
              ))}
              {(customer.callLogs || []).map((call: any) => (
                <div key={call.id} className="p-2 border border-slate-100 rounded">
                  <div className="flex justify-between">
                    <span className="font-medium">{call.outcome}</span>
                    <span className="text-slate-400">{formatDateIST(call.createdAt)}</span>
                  </div>
                  {call.notes && <div className="text-slate-600 mt-0.5">{call.notes}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={assetOpen} onClose={() => setAssetOpen(false)} title="Add Insured Asset" maxWidth="max-w-xl">
        {assetError && (
          <div className="mb-3 p-2 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded">
            {assetError}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Asset Type *</label>
            <Select
              value={assetForm.assetType}
              onChange={(e) => {
                const nextType = e.target.value;
                setAssetError('');
                setAssetForm({
                  ...assetForm,
                  assetType: nextType,
                  registrationNumber: '',
                  make: '',
                  model: '',
                  manufacturingYear: '',
                  registrationDate: '',
                  propertyAddress: '',
                  notes: '',
                });
              }}
              size="md"
            >
              <option value="VEHICLE">Vehicle (Car / TW / CV)</option>
              <option value="PROPERTY">Property / Solar / Home</option>
              <option value="HEALTH_GROUP">Health / Person / Group</option>
              <option value="COMMERCIAL">Commercial / Marine / Industrial</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Display Name *</label>
            <input
              value={assetForm.displayName}
              onChange={(e) => setAssetForm({ ...assetForm, displayName: e.target.value })}
              placeholder={
                assetForm.assetType === 'VEHICLE'
                  ? 'Honda City ZX'
                  : assetForm.assetType === 'PROPERTY'
                    ? 'Solar Rooftop Plant 50kW / Head Office'
                    : assetForm.assetType === 'HEALTH_GROUP'
                      ? 'Self + Spouse Family Floater'
                      : 'Warehouse Stock / Marine Transit'
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          {assetForm.assetType === 'VEHICLE' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registration #</label>
                <input
                  value={assetForm.registrationNumber}
                  onChange={(e) =>
                    setAssetForm({ ...assetForm, registrationNumber: normalizeVehicleReg(e.target.value) })
                  }
                  placeholder="GJ01AB1234"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Fuel Type</label>
                <Select
                  value={assetForm.fuelType}
                  onChange={(e) => setAssetForm({ ...assetForm, fuelType: e.target.value })}
                  size="md"
                >
                  <option value="Petrol">Petrol</option>
                  <option value="Diesel">Diesel</option>
                  <option value="CNG">CNG</option>
                  <option value="Electric">Electric</option>
                  <option value="Hybrid">Hybrid</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Make</label>
                <input
                  value={assetForm.make}
                  onChange={(e) => setAssetForm({ ...assetForm, make: e.target.value })}
                  placeholder="Honda / Maruti / Tata"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
                <input
                  value={assetForm.model}
                  onChange={(e) => setAssetForm({ ...assetForm, model: e.target.value })}
                  placeholder="City ZX / Nexon"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Manufacturing Year</label>
                <input
                  type="number"
                  min={1950}
                  max={2100}
                  value={assetForm.manufacturingYear}
                  onKeyDown={preventNegativeKey}
                  onChange={(e) => setAssetForm({ ...assetForm, manufacturingYear: sanitizeNonNegative(e.target.value) })}
                  placeholder="2023"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registration Date</label>
                <input
                  type="date"
                  value={assetForm.registrationDate}
                  onChange={(e) => setAssetForm({ ...assetForm, registrationDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </>
          )}

          {assetForm.assetType === 'PROPERTY' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Property Type</label>
                <Select
                  value={assetForm.propertyType}
                  onChange={(e) => setAssetForm({ ...assetForm, propertyType: e.target.value })}
                  size="md"
                >
                  <option value="Residential">Residential</option>
                  <option value="Commercial">Commercial</option>
                  <option value="Industrial / Factory">Industrial / Factory</option>
                  <option value="Solar Plant">Solar Plant</option>
                  <option value="Warehouse">Warehouse</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Occupancy</label>
                <Select
                  value={assetForm.occupancy}
                  onChange={(e) => setAssetForm({ ...assetForm, occupancy: e.target.value })}
                  size="md"
                >
                  <option value="Owner Occupied">Owner Occupied</option>
                  <option value="Rented / Tenanted">Rented / Tenanted</option>
                  <option value="Vacant">Vacant</option>
                  <option value="Under Construction">Under Construction</option>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Property / Site Address</label>
                <input
                  value={assetForm.propertyAddress}
                  onChange={(e) => setAssetForm({ ...assetForm, propertyAddress: e.target.value })}
                  placeholder="Plot / Survey No., Industrial Estate, City, PIN"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </>
          )}

          {assetForm.assetType === 'HEALTH_GROUP' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Coverage Type</label>
                <Select
                  value={assetForm.coverageType}
                  onChange={(e) => setAssetForm({ ...assetForm, coverageType: e.target.value })}
                  size="md"
                >
                  <option value="Individual">Individual</option>
                  <option value="Family Floater">Family Floater</option>
                  <option value="Group Mediclaim (GMC)">Group Mediclaim (GMC)</option>
                  <option value="Personal Accident">Personal Accident</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Members / Plan Notes</label>
                <input
                  value={assetForm.notes}
                  onChange={(e) => setAssetForm({ ...assetForm, notes: e.target.value })}
                  placeholder="e.g. 2 Adults + 2 Children"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </>
          )}

          {assetForm.assetType === 'COMMERCIAL' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Risk / Asset Category</label>
                <Select
                  value={assetForm.riskCategory}
                  onChange={(e) => setAssetForm({ ...assetForm, riskCategory: e.target.value })}
                  size="md"
                >
                  <option value="Fire & Special Perils">Fire & Special Perils</option>
                  <option value="Solar / Plant & Machinery">Solar / Plant & Machinery</option>
                  <option value="Marine Cargo">Marine Cargo</option>
                  <option value="Engineering (EAR/CAR)">Engineering (EAR/CAR)</option>
                  <option value="Liability / Cyber">Liability / Cyber</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Location / Description</label>
                <input
                  value={assetForm.notes}
                  onChange={(e) => setAssetForm({ ...assetForm, notes: e.target.value })}
                  placeholder="Transit route or factory location"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </>
          )}

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Insured Value / IDV / Sum Insured (INR)
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={assetForm.insuredValue}
              onKeyDown={preventNegativeKey}
              onChange={(e) => setAssetForm({ ...assetForm, insuredValue: sanitizeNonNegative(e.target.value) })}
              placeholder="e.g. 850000"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setAssetOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!assetForm.displayName.trim() || addAssetMut.isPending}
            onClick={() => addAssetMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg disabled:opacity-50"
          >
            {addAssetMut.isPending ? 'Saving...' : 'Save Asset'}
          </button>
        </div>
      </Modal>

      <Modal open={familyOpen} onClose={() => setFamilyOpen(false)} title="Add or Link Family Member">
        <div className="space-y-3 text-sm">
          <div className="inline-flex rounded border border-slate-200 p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => setFamilyForm({ ...familyForm, mode: 'existing' })}
              className={`px-3 py-1 text-xs font-medium rounded ${
                familyForm.mode === 'existing' ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              Link Existing Customer
            </button>
            <button
              type="button"
              onClick={() => setFamilyForm({ ...familyForm, mode: 'new' })}
              className={`px-3 py-1 text-xs font-medium rounded ${
                familyForm.mode === 'new' ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              Add New Family Member
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {familyForm.mode === 'existing' ? (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select Existing Customer *
                </label>
                <Select
                  value={familyForm.relatedCustomerId}
                  onChange={(e) => setFamilyForm({ ...familyForm, relatedCustomerId: e.target.value })}
                  size="md"
                >
                  <option value="">Choose customer...</option>
                  {(allCustomersResp?.data || [])
                    .filter((c) => c.id !== id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode} — {c.fullName} ({c.contacts?.[0]?.phone || 'No phone'})
                      </option>
                    ))}
                </Select>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    value={familyForm.fullName}
                    onChange={(e) => setFamilyForm({ ...familyForm, fullName: e.target.value })}
                    placeholder="Spouse / Parent / Child name"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                  <input
                    type="tel"
                    value={familyForm.phone}
                    onChange={(e) => setFamilyForm({ ...familyForm, phone: e.target.value })}
                    onBlur={() =>
                      familyForm.phone &&
                      setFamilyForm({ ...familyForm, phone: normalizePhoneIN(familyForm.phone) })
                    }
                    placeholder="9820012345"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Relationship *</label>
              <Select
                value={familyForm.relationship}
                onChange={(e) => setFamilyForm({ ...familyForm, relationship: e.target.value })}
                size="md"
              >
                <option value="SPOUSE">Spouse</option>
                <option value="SON">Son</option>
                <option value="DAUGHTER">Daughter</option>
                <option value="FATHER">Father</option>
                <option value="MOTHER">Mother</option>
                <option value="SIBLING">Sibling</option>
                <option value="BUSINESS_PARTNER">Business Partner</option>
                <option value="OTHER">Other</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
              <input
                type="date"
                value={familyForm.dob}
                onChange={(e) => setFamilyForm({ ...familyForm, dob: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={familyForm.notifyOnRenewals}
                  onChange={(e) => setFamilyForm({ ...familyForm, notifyOnRenewals: e.target.checked })}
                />
                Share Insurance Renewal Notifications
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={familyForm.notifyOnCalls}
                  onChange={(e) => setFamilyForm({ ...familyForm, notifyOnCalls: e.target.checked })}
                />
                Share Call & Policy Updates
              </label>
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setFamilyOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              addFamilyMut.isPending ||
              (familyForm.mode === 'existing' ? !familyForm.relatedCustomerId : !familyForm.fullName.trim())
            }
            onClick={() => addFamilyMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            {addFamilyMut.isPending ? 'Saving...' : 'Save Family Member'}
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(shareTarget)}
        onClose={() => setShareTarget(null)}
        title={`Share Update / Log Call — ${shareTarget?.fullName || ''}`}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Action Type</label>
            <Select
              value={shareForm.updateType}
              onChange={(e) => setShareForm({ ...shareForm, updateType: e.target.value as any })}
              size="md"
            >
              <option value="RENEWAL_NOTIFICATION">Share Policy Renewal Notification</option>
              <option value="CALL_LOG">Log Call Regarding Family Insurance</option>
            </Select>
          </div>
          {shareForm.updateType === 'CALL_LOG' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Call Outcome</label>
              <Select
                value={shareForm.outcome}
                onChange={(e) => setShareForm({ ...shareForm, outcome: e.target.value })}
                size="md"
              >
                <option value="ANSWERED">Answered</option>
                <option value="INTERESTED">Interested in Renewal</option>
                <option value="CALLBACK_REQUESTED">Callback Requested</option>
                <option value="NO_ANSWER">No Answer</option>
              </Select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Update / Call Summary *</label>
            <textarea
              rows={3}
              value={shareForm.summary}
              onChange={(e) => setShareForm({ ...shareForm, summary: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setShareTarget(null)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!shareForm.summary.trim() || shareFamilyMut.isPending}
            onClick={() => shareFamilyMut.mutate()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            {shareFamilyMut.isPending ? 'Recording...' : 'Record & Share'}
          </button>
        </div>
      </Modal>
      <Modal open={docOpen} onClose={() => setDocOpen(false)} title={`Upload Document — ${customer.fullName}`}>
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Document Category *</label>
              <Select
                value={docForm.category}
                onChange={(e) => setDocForm({ ...docForm, category: e.target.value })}
                size="md"
              >
                <option value="KYC_ID">Customer KYC / Aadhaar</option>
                <option value="PAN">PAN Card</option>
                <option value="RC_COPY">Vehicle RC Copy</option>
                <option value="PREVIOUS_POLICY">Previous Policy</option>
                <option value="PROPERTY_DOCS">Property Documents</option>
                <option value="INSURER_QUOTATION">Insurer Quotation</option>
                <option value="ISSUED_POLICY">Issued Policy Copy</option>
                <option value="PAYMENT_RECEIPT">Payment Proof / Receipt</option>
                <option value="CLAIM_EVIDENCE">Claim Evidence</option>
                <option value="OTHER">Other</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
              <input
                value={docForm.title}
                onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                placeholder="e.g. PAN Card / MH01AB1234 RC"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            {(customer.assets || []).length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Link to Asset (Optional)</label>
                <Select
                  value={docForm.assetId}
                  onChange={(e) => setDocForm({ ...docForm, assetId: e.target.value })}
                  size="md"
                >
                  <option value="">Customer-wide</option>
                  {customer.assets.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName} {a.registrationNumber ? `(${a.registrationNumber})` : ''}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {(customer.policies || []).length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Link to Policy (Optional)</label>
                <Select
                  value={docForm.policyId}
                  onChange={(e) => setDocForm({ ...docForm, policyId: e.target.value })}
                  size="md"
                >
                  <option value="">None</option>
                  {customer.policies.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.policyNumber}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              File (PNG, JPG, JPEG, PDF only — Max 15 MB) *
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
                  setDocFile(null);
                  return;
                }
                setDocFile(picked || null);
              }}
              className="w-full text-xs"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setDocOpen(false)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!docFile || uploadDocMut.isPending}
            onClick={() => uploadDocMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
          >
            {uploadDocMut.isPending ? 'Uploading...' : 'Upload Document'}
          </button>
        </div>
      </Modal>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
}
