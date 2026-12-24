'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Eye, FileUp, Save, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { Permissions } from '@ivy/permissions';
import { DocumentPreviewModal } from '@/components/ui/DocumentPreviewModal';
import { DocumentUploadModal } from '@/components/ui/DocumentUploadModal';
import {
  DynamicFormRenderer,
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
  formatDateIST,
  formatINR,
} from '@/components/ui/Primitives';

export default function Case360Page() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [reqValues, setReqValues] = useState<Record<string, any>>({});
  const [highlightedDocType, setHighlightedDocType] = useState<string | null>(null);
  const [uploadModalState, setUploadModalState] = useState<{
    open: boolean;
    category: string;
    lockCategory: boolean;
    replaceDoc?: any;
  }>({ open: false, category: 'KYC_ID', lockCategory: false });
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [fuDate, setFuDate] = useState('');
  const [fuNotes, setFuNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: insCase, isLoading, error } = useQuery({
    queryKey: ['case-360', id],
    queryFn: () => apiRequest<any>(`/cases/${id}`),
  });

  const formatAssetLabel = (asset: any): string => {
    if (!asset) return '';
    const modelPart = [asset.make, asset.model].filter(Boolean).join(' ').trim();
    const baseName = modelPart || (asset.displayName || '').trim();
    const reg = (asset.registrationNumber || '').trim();
    if (baseName && reg && baseName.toUpperCase() !== reg.toUpperCase() && !baseName.toUpperCase().includes(reg.toUpperCase())) {
      return `${baseName} (${reg})`;
    }
    return baseName || reg || asset.assetCode || 'Insured Asset';
  };

  const assetToReqFields = (asset: any): Record<string, any> => {
    if (!asset) return {};
    const out: Record<string, any> = {};
    if (asset.attributes && typeof asset.attributes === 'object') {
      for (const [k, v] of Object.entries(asset.attributes)) {
        if (v !== undefined && v !== null && v !== '') out[k] = v;
      }
    }
    if (asset.registrationNumber) out.registrationNumber = asset.registrationNumber;
    if (asset.make) out.make = asset.make;
    if (asset.model) out.model = asset.model;
    if (asset.manufacturingYear) out.manufacturingYear = String(asset.manufacturingYear);
    if (asset.fuelType) out.fuelType = asset.fuelType;
    if (asset.propertyAddress) out.propertyAddress = asset.propertyAddress;
    if (asset.propertyType) out.propertyType = asset.propertyType;
    if (asset.builtUpAreaSqFt) out.builtUpAreaSqFt = String(asset.builtUpAreaSqFt);
    return out;
  };

  useEffect(() => {
    if (!insCase) return;
    const customerAssets: any[] = insCase.customer?.assets || [];
    const defaultAssetId =
      insCase.primaryAssetId ||
      insCase.requests?.[0]?.assetId ||
      (customerAssets.length === 1 ? customerAssets[0].id : '');
    const defaultAsset =
      customerAssets.find((a: any) => a.id === defaultAssetId) ||
      insCase.primaryAsset ||
      insCase.requests?.[0]?.asset;

    const leadAttrs: Record<string, any> = {};
    const rawLeadAttrs = insCase.originatingLead?.requirementAttributes || {};
    for (const [k, v] of Object.entries(rawLeadAttrs)) {
      if (v !== undefined && v !== null && v !== '') leadAttrs[k] = v;
    }

    const savedReq: Record<string, any> = {};
    const rawReq = insCase.requests?.[0]?.requirements || {};
    for (const [k, v] of Object.entries(rawReq)) {
      if (v !== undefined && v !== null && v !== '') savedReq[k] = v;
    }
    const reqHeaderFallbacks: Record<string, any> = {};
    if (insCase.requests?.[0]?.requestedIdv) reqHeaderFallbacks.requestedIdv = String(insCase.requests[0].requestedIdv);
    if (insCase.requests?.[0]?.ncbPercent !== null && insCase.requests?.[0]?.ncbPercent !== undefined) {
      reqHeaderFallbacks.ncbPercent = String(insCase.requests[0].ncbPercent);
    }

    setReqValues({
      ...leadAttrs,
      ...assetToReqFields(defaultAsset),
      ...reqHeaderFallbacks,
      ...savedReq,
    });
  }, [insCase?.id]);

  const saveReqMut = useMutation({
    mutationFn: () => {
      const customerAssets: any[] = insCase?.customer?.assets || [];
      const linkedAssetId =
        insCase?.primaryAssetId ||
        insCase?.requests?.[0]?.assetId ||
        (customerAssets.length === 1 ? customerAssets[0].id : undefined);
      return apiRequest(`/cases/${id}/requirements`, {
        method: 'POST',
        body: JSON.stringify({
          requirements: reqValues,
          assetId: linkedAssetId || undefined,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['case-360', id] });
      setFeedback('Insurance requirements saved.');
    },
    onError: (err: any) => setFeedback(err?.message || 'Validation error'),
  });

  const uploadDocMut = useMutation({
    mutationFn: async (payload: {
      file: File;
      category: string;
      title: string;
      expiresAt?: string;
      verificationRemarks?: string;
      replaceDocumentId?: string;
    }) => {
      const fd = new FormData();
      fd.append('file', payload.file);
      fd.append('category', payload.category);
      fd.append('title', payload.title);
      if (payload.expiresAt) fd.append('expiresAt', payload.expiresAt);
      if (payload.verificationRemarks) fd.append('verificationRemarks', payload.verificationRemarks);
      if (payload.replaceDocumentId) fd.append('replaceDocumentId', payload.replaceDocumentId);
      fd.append('insuranceCaseId', id);
      if (insCase?.customerId) fd.append('customerId', insCase.customerId);
      return apiRequest('/documents/upload', { method: 'POST', body: fd });
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['case-360', id] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      setUploadErr(null);
      setUploadModalState({ open: false, category: 'KYC_ID', lockCategory: false });
      setHighlightedDocType(vars.category);
      setFeedback(`${vars.title} (${vars.category}) uploaded and linked to this Insurance Case.`);
    },
    onError: (err: any) => {
      setUploadErr(err?.message || 'Upload failed');
    },
  });

  const softDeleteDocMut = useMutation({
    mutationFn: (docId: string) => apiRequest(`/documents/${docId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['case-360', id] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      setFeedback('Document removed from active list (archived safely in database).');
    },
    onError: (err: any) => setFeedback(err?.message || 'Could not remove document'),
  });

  const followUpMut = useMutation({
    mutationFn: () =>
      apiRequest(`/cases/${id}/follow-ups`, {
        method: 'POST',
        body: JSON.stringify({ scheduledAt: fuDate, notes: fuNotes }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['case-360', id] });
      setFuDate('');
      setFuNotes('');
      setFeedback('Follow-up scheduled.');
    },
  });

  if (isLoading) return <LoadingSkeleton rows={8} />;
  if (error) return <ErrorState message={(error as Error).message} />;

  const tabs = [
    { key: 'overview', label: 'Overview', show: true },
    { key: 'customer', label: 'Customer', show: can(Permissions.CUSTOMERS_READ) },
    { key: 'requirements', label: 'Requirements', show: true },
    { key: 'assets', label: 'Assets', show: true },
    { key: 'documents', label: `Documents (${insCase.documentLinks?.length || 0})`, show: can(Permissions.DOCUMENTS_READ) },
    { key: 'submissions', label: 'Submissions', show: can(Permissions.PROVIDERS_READ) },
    { key: 'quotations', label: 'Quotations', show: can(Permissions.QUOTATIONS_READ) },
    { key: 'billing', label: 'Billing & Payments', show: can(Permissions.FINANCE_READ) },
    { key: 'policies', label: `Policies (${insCase.policies?.length || 0})`, show: can(Permissions.POLICIES_READ) },
    { key: 'claims', label: `Claims (${insCase.claims?.length || 0})`, show: can(Permissions.CLAIMS_READ) },
    { key: 'renewals', label: 'Renewals', show: can(Permissions.RENEWALS_READ) },
    { key: 'communication', label: 'Communication', show: can(Permissions.COMMUNICATION_READ) },
    { key: 'activity', label: 'Activity History', show: can(Permissions.CASES_ACTIVITY_READ) },
  ].filter((t) => t.show);

  const allSubmissions = (insCase.requests || []).flatMap((r: any) => r.submissions || []);
  const allQuotes = (insCase.requests || []).flatMap((r: any) => r.quotations || []);
  const allRenewals = (insCase.policies || []).map((p: any) => p.renewalCase).filter(Boolean);

  return (
    <div className="space-y-4">
      {/* Unified Case Header */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                {insCase.caseNumber}
              </span>
              <h1 className="text-lg font-semibold text-slate-900">
                {insCase.customer?.fullName || insCase.originatingLead?.prospectName || 'Insurance Case'}
              </h1>
              <StatusBadge status={insCase.stage} />
              <StatusBadge status={insCase.priority} />
            </div>
            <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <span>Category: <strong>{insCase.category?.name}</strong> (v{insCase.categoryVersion})</span>
              {insCase.customer && (
                <span>
                  Customer:{' '}
                  <Link href={`/customers/${insCase.customer.id}`} className="text-blue-700 hover:underline font-mono">
                    {insCase.customer.customerCode}
                  </Link>
                </span>
              )}
              {insCase.primaryAsset && (
                <span>Asset: <strong className="font-mono">{insCase.primaryAsset.registrationNumber || insCase.primaryAsset.displayName}</strong></span>
              )}
              <span>Owner: <strong>{insCase.assignedTo?.fullName || 'Unassigned'}</strong></span>
              {insCase.referralAgent && <span>Referral: <strong>{insCase.referralAgent.fullName}</strong></span>}
              <span>Updated: {formatDateIST(insCase.updatedAt)}</span>
            </div>
          </div>
        </div>

        {insCase.nextAction && (
          <div className="text-xs bg-slate-50 border border-slate-200 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Next Action:</strong> {insCase.nextAction}
            </span>
            {insCase.nextFollowUpAt && (
              <span className="text-slate-500">
                Next Follow-up: {formatDateIST(insCase.nextFollowUpAt)}
              </span>
            )}
          </div>
        )}
      </div>

      {feedback && (
        <div className="bg-blue-50 border border-blue-200 text-blue-900 px-4 py-2 rounded text-xs">
          {feedback}
        </div>
      )}

      {/* 13 Connected Tabs */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <div className="flex gap-1 min-w-max" role="tablist" aria-label="Case 360 sections">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={activeTab === t.key}
              onClick={() => setActiveTab(t.key)}
              className={`px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                activeTab === t.key
                  ? 'border-blue-700 text-blue-700 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-3">
                Chronological Lifecycle Timeline
              </h2>
              {!can(Permissions.CASES_ACTIVITY_READ) ? (
                <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-3">
                  Activity history is restricted to Super Admin or roles granted the &quot;View Activity History&quot; permission.
                </div>
              ) : (insCase.activities || []).length === 0 ? (
                <div className="text-xs text-slate-500">No lifecycle events recorded yet.</div>
              ) : (
                <ol className="relative border-l border-slate-200 ml-2 space-y-4">
                  {insCase.activities.map((act: any) => (
                    <li key={act.id} className="ml-4">
                      <span className="absolute -left-1.5 mt-1 w-3 h-3 rounded-full bg-blue-600 border-2 border-white" />
                      <div className="text-xs font-semibold text-slate-900">{act.summary}</div>
                      <div className="text-[11px] text-slate-500">
                        {act.eventType.replace(/_/g, ' ')} • {formatDateIST(act.createdAt)}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 mb-2">
                  Document Readiness Checklist
                </h2>
                <div className="space-y-1.5">
                  {(insCase.documentChecklist || []).map((item: any) => (
                    <button
                      key={item.docType}
                      type="button"
                      onClick={() => {
                        setHighlightedDocType(item.docType);
                        setActiveTab('documents');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 bg-slate-50 hover:bg-blue-50/60 border border-slate-200 hover:border-blue-300 rounded text-xs transition-colors text-left"
                    >
                      <span className="font-medium text-slate-900">{item.docType}</span>
                      <span className="flex items-center gap-2">
                        <StatusBadge status={item.status} />
                        <span className="text-[11px] font-medium text-blue-700">
                          {item.status === 'MISSING' ? 'Upload →' : 'View →'}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'customer' && (
          <div className="text-xs space-y-2">
            {insCase.customer ? (
              <>
                <div className="text-sm font-semibold text-slate-900">
                  {insCase.customer.fullName} ({insCase.customer.customerCode})
                </div>
                <div>PAN (Masked): <span className="font-mono">{insCase.customer.panMasked || 'Not provided'}</span></div>
                {(insCase.customer.contacts || []).map((c: any) => (
                  <div key={c.id}>Contact ({c.label}): <span className="font-mono">{c.phone}</span> {c.email ? `• ${c.email}` : ''}</div>
                ))}
                <Link href={`/customers/${insCase.customer.id}`} className="inline-block mt-2 text-blue-700 hover:underline font-medium">
                  Open Full Customer 360 Profile →
                </Link>
              </>
            ) : (
              <div className="text-slate-500">No permanent customer linked yet. Convert the originating lead to create/link a Customer.</div>
            )}
          </div>
        )}

        {activeTab === 'requirements' && (
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              {insCase.category?.name} — Dynamic Requirement Form
            </h2>
            <DynamicFormRenderer
              fields={Array.isArray(insCase.category?.fieldSchema) ? insCase.category.fieldSchema : []}
              values={reqValues}
              onChange={setReqValues}
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => saveReqMut.mutate()}
                disabled={saveReqMut.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Save className="w-3.5 h-3.5" />
                Save Requirements
              </button>
            </div>
          </div>
        )}

        {activeTab === 'assets' && (
          <div className="space-y-2 text-xs">
            {(insCase.customer?.assets || []).length === 0 ? (
              <div className="text-slate-500">No insured assets linked.</div>
            ) : (
              insCase.customer.assets.map((a: any) => (
                <div key={a.id} className="p-3 border border-slate-200 rounded flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{formatAssetLabel(a)}</div>
                    <div className="font-mono text-slate-500">
                      {a.assetType}
                      {a.fuelType ? ` • ${a.fuelType}` : ''}
                      {a.manufacturingYear ? ` • ${a.manufacturingYear}` : ''}
                    </div>
                  </div>
                  {a.insuredValue && <div className="tabular-nums font-medium">{formatINR(a.insuredValue)}</div>}
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'documents' && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Required Case Documents</h2>
                <p className="text-[11px] text-slate-500">
                  PNG, JPG, JPEG, and PDF only (Max 15 MB). Upload, replace, or soft-delete documents below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUploadErr(null);
                  setUploadModalState({ open: true, category: 'OTHER', lockCategory: false });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded font-medium hover:bg-slate-50"
              >
                <FileUp className="w-3.5 h-3.5" />
                Upload Other Document
              </button>
            </div>

            <div className="space-y-2">
              {(insCase.documentChecklist || []).map((item: any) => {
                const matchingLinks = (insCase.documentLinks || []).filter(
                  (dl: any) => dl.document?.category === item.docType,
                );
                const latestDoc = matchingLinks[0]?.document;
                const isHighlighted = highlightedDocType === item.docType;
                return (
                  <div
                    key={item.docType}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 border rounded ${
                      isHighlighted
                        ? 'border-blue-400 bg-blue-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{item.docType}</span>
                        <StatusBadge status={item.status} />
                      </div>
                      {latestDoc ? (
                        <div className="text-slate-500 font-mono mt-0.5 truncate">
                          {latestDoc.documentNumber} • {latestDoc.title}
                        </div>
                      ) : (
                        <div className="text-slate-400 mt-0.5">No file uploaded yet</div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {latestDoc && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(latestDoc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-blue-200 bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </button>
                          <a
                            href={`/api/v1/documents/${latestDoc.id}/download`}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg hover:bg-slate-50 font-medium"
                          >
                            Download
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Remove ${latestDoc.title} (${latestDoc.documentNumber}) from active documents?`)) {
                                softDeleteDocMut.mutate(latestDoc.id);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-rose-200 bg-rose-50 text-rose-700 rounded hover:bg-rose-100 font-medium"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setUploadErr(null);
                          setUploadModalState({
                            open: true,
                            category: item.docType,
                            lockCategory: true,
                            replaceDoc: latestDoc || null,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white rounded-lg font-medium hover:bg-blue-800"
                      >
                        <FileUp className="w-3.5 h-3.5" />
                        {latestDoc ? 'Replace' : 'Upload'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {(() => {
              const requiredSet = new Set(
                (insCase.documentChecklist || []).map((i: any) => i.docType),
              );
              const extraLinks = (insCase.documentLinks || []).filter(
                (dl: any) => !requiredSet.has(dl.document?.category),
              );
              if (extraLinks.length === 0) return null;
              return (
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-700">Additional Uploaded Documents</h3>
                  {extraLinks.map((dl: any) => (
                    <div
                      key={dl.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 border border-slate-200 rounded"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{dl.document.title}</div>
                        <div className="text-slate-500 font-mono">
                          {dl.document.documentNumber} • {dl.document.category}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={dl.document.status} />
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(dl.document)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-blue-200 bg-blue-50 text-blue-700 rounded hover:bg-blue-100"
                        >
                          <Eye className="w-3 h-3" />
                          View
                        </button>
                        <a
                          href={`/api/v1/documents/${dl.document.id}/download`}
                          className="px-2 py-1 border border-slate-300 rounded-lg hover:bg-slate-50"
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setUploadErr(null);
                            setUploadModalState({
                              open: true,
                              category: dl.document.category,
                              lockCategory: false,
                              replaceDoc: dl.document,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded-lg hover:bg-slate-50"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Remove ${dl.document.title} from active documents?`)) {
                              softDeleteDocMut.mutate(dl.document.id);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-rose-200 bg-rose-50 text-rose-700 rounded hover:bg-rose-100"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        )}

        {activeTab === 'submissions' && (
          <div className="space-y-2 text-xs">
            {allSubmissions.length === 0 ? (
              <div className="text-slate-500">No provider submissions yet.</div>
            ) : (
              allSubmissions.map((s: any) => (
                <div key={s.id} className="p-3 border border-slate-200 rounded flex justify-between">
                  <div>
                    <div className="font-semibold">{s.provider?.name} ({s.submissionNumber})</div>
                    <div className="text-slate-500">Ref: {s.providerReference || 'Pending'}</div>
                  </div>
                  <StatusBadge status={s.status} />
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'quotations' && (
          <div className="space-y-2 text-xs">
            {allQuotes.length === 0 ? (
              <div className="text-slate-500">No quotations recorded yet.</div>
            ) : (
              allQuotes.map((q: any) => (
                <div key={q.id} className="p-3 border border-slate-200 rounded flex justify-between items-center">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {q.provider?.name} — {q.productName} ({q.quotationNumber})
                    </div>
                    <div className="font-mono text-slate-600">
                      Total: {formatINR(q.totalPolicyAmount)}
                    </div>
                  </div>
                  <StatusBadge status={q.status} />
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'billing' && (
          <div className="space-y-2 text-xs">
            {(insCase.invoices || []).length === 0 ? (
              <div className="text-slate-500">No invoices linked to this case.</div>
            ) : (
              insCase.invoices.map((inv: any) => (
                <div key={inv.id} className="p-3 border border-slate-200 rounded flex justify-between">
                  <div>
                    <div className="font-mono font-semibold">{inv.invoiceNumber}</div>
                    <div>Total: {formatINR(inv.totalAmount)} • Outstanding: {formatINR(inv.outstandingAmount)}</div>
                  </div>
                  <StatusBadge status={inv.status} />
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'policies' && (
          <div className="space-y-2 text-xs">
            {(insCase.policies || []).length === 0 ? (
              <div className="text-slate-500">No issued policy recorded yet.</div>
            ) : (
              insCase.policies.map((p: any) => (
                <div key={p.id} className="p-3 border border-slate-200 rounded flex justify-between">
                  <div>
                    <div className="font-mono font-semibold">{p.policyNumber}</div>
                    <div>{p.provider?.name} • {formatDateIST(p.startDate)} → {formatDateIST(p.expiryDate)}</div>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'claims' && (
          <div className="space-y-2 text-xs">
            {(insCase.claims || []).length === 0 ? (
              <div className="text-slate-500">No claims filed under this case.</div>
            ) : (
              insCase.claims.map((cl: any) => (
                <div key={cl.id} className="p-3 border border-slate-200 rounded flex justify-between">
                  <div>
                    <div className="font-mono font-semibold">{cl.claimNumber}</div>
                    <div>{cl.claimType} • Incident: {formatDateIST(cl.incidentDate)}</div>
                  </div>
                  <StatusBadge status={cl.status} />
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'renewals' && (
          <div className="space-y-2 text-xs">
            {allRenewals.length === 0 ? (
              <div className="text-slate-500">Renewal schedule will be created automatically once a policy is issued.</div>
            ) : (
              allRenewals.map((r: any) => (
                <div key={r.id} className="p-3 border border-slate-200 rounded space-y-2">
                  <div className="flex justify-between">
                    <span className="font-mono font-semibold">{r.renewalNumber}</span>
                    <StatusBadge status={r.status} />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    {(r.milestones || []).map((m: any) => (
                      <div key={m.id} className="p-2 bg-slate-50 border border-slate-200 rounded">
                        <div className="font-mono font-semibold">D-{m.daysBeforeExpiry}</div>
                        <div>{formatDateIST(m.scheduledFor)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'communication' && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row gap-2 p-3 bg-slate-50 border border-slate-200 rounded">
              <input
                type="datetime-local"
                value={fuDate}
                onChange={(e) => setFuDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
              <input
                value={fuNotes}
                onChange={(e) => setFuNotes(e.target.value)}
                placeholder="Follow-up notes..."
                className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
              <button
                type="button"
                disabled={!fuDate || followUpMut.isPending}
                onClick={() => followUpMut.mutate()}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-700 text-white rounded-lg font-medium"
              >
                <Clock className="w-3.5 h-3.5" />
                Schedule Follow-up
              </button>
            </div>
            {(insCase.followUps || []).map((f: any) => (
              <div key={f.id} className="p-2.5 border border-slate-200 rounded flex justify-between">
                <div>
                  <span className="font-mono font-semibold">{f.followUpNumber || 'FUP'}</span> —{' '}
                  {f.notes || f.followUpType}
                </div>
                <span>{formatDateIST(f.scheduledAt)}</span>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'activity' && (
          <div className="space-y-2 text-xs">
            {(insCase.activities || []).map((act: any) => (
              <div key={act.id} className="p-2.5 border-b border-slate-100 flex justify-between">
                <div>
                  <span className="font-semibold">{act.eventType}</span>: {act.summary}
                </div>
                <span className="text-slate-400">{formatDateIST(act.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
      <DocumentUploadModal
        open={uploadModalState.open}
        onClose={() => setUploadModalState({ ...uploadModalState, open: false })}
        initialCategory={uploadModalState.category}
        lockCategory={uploadModalState.lockCategory}
        replaceDoc={uploadModalState.replaceDoc}
        isPending={uploadDocMut.isPending}
        errorMessage={uploadErr}
        onSubmit={(payload) => uploadDocMut.mutate(payload)}
      />
    </div>
  );
}
