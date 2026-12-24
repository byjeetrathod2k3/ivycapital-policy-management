'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  ShieldCheck,
  ShieldX,
  User,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { StatusBadge, formatDateIST, formatINR } from '@/components/ui/Primitives';

interface ClaimDetailDrawerProps {
  claimId: string | null;
  onClose: () => void;
  onAdvance?: (claim: any) => void;
  canAdvance?: (claim: any) => boolean;
}

export function ClaimDetailDrawer({
  claimId,
  onClose,
  onAdvance,
  canAdvance,
}: ClaimDetailDrawerProps) {
  const { data: claim, isLoading, error } = useQuery({
    queryKey: ['claim-detail', claimId],
    queryFn: () => apiRequest<any>(`/claims/${claimId}`),
    enabled: Boolean(claimId),
  });

  if (!claimId) return null;

  const claimed = Number(claim?.claimedAmount ?? 0);
  const approved = claim?.approvedAmount != null ? Number(claim.approvedAmount) : null;
  const settled = Number(claim?.settlementAmount ?? 0);
  const deduction = Number(claim?.deductionAmount ?? 0);
  const outstanding = Math.max(0, claimed - settled);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Claim Details"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-semibold text-slate-900 whitespace-nowrap">
                {claim?.claimNumber || 'Claim Details'}
              </h2>
              {claim && <StatusBadge status={claim.status} />}
            </div>
            {claim?.insurerClaimRef && (
              <p className="text-xs text-slate-500 mt-0.5">
                Insurer Ref: {claim.insurerClaimRef}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {claim && canAdvance?.(claim) && onAdvance && (
              <button
                type="button"
                onClick={() => onAdvance(claim)}
                className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg-md hover:bg-blue-800 transition-colors"
              >
                Update Status
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close claim details"
              className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-md transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {isLoading && (
            <div className="space-y-3 animate-pulse">
              <div className="h-20 bg-slate-100 rounded-lg" />
              <div className="h-28 bg-slate-100 rounded-lg" />
              <div className="h-40 bg-slate-100 rounded-lg" />
            </div>
          )}

          {error && (
            <div className="p-4 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700">
              {(error as Error).message}
            </div>
          )}

          {claim && (
            <>
              {/* Customer & Policy Summary */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                      Customer & Policy
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-1">
                      {claim.customer?.fullName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Policy: <span className="text-slate-700 font-medium">{claim.policy?.policyNumber}</span>
                      {claim.policy?.provider?.name ? ` · ${claim.policy.provider.name}` : ''}
                    </div>
                  </div>
                  <div className="text-right text-xs text-slate-500">
                    <div>Type: <span className="font-medium text-slate-800">{claim.claimType}</span></div>
                    {claim.financialYear && (
                      <div className="mt-0.5">FY: <span className="font-medium text-slate-800">{claim.financialYear}</span></div>
                    )}
                  </div>
                </div>

                {/* Coverage Verification */}
                <div
                  className={`rounded-md px-3 py-2.5 border flex items-start gap-2.5 ${
                    claim.coverageVerifiedOnIncident
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  {claim.coverageVerifiedOnIncident ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldX className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs">
                    <div className="font-semibold">
                      {claim.coverageVerifiedOnIncident
                        ? 'Covered on Incident Date'
                        : 'Unverified / Out of Term'}
                    </div>
                    <div className="opacity-85 mt-0.5">
                      {claim.coverageVerificationNote ||
                        `Incident: ${formatDateIST(claim.incidentDate)} | Policy Term: ${formatDateIST(claim.policy?.startDate)} – ${formatDateIST(claim.policy?.expiryDate)}`}
                    </div>
                  </div>
                </div>
              </section>

              {/* Financial Breakdown */}
              <section className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-3">
                  Financial & Settlement Summary
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-500">Claimed</div>
                    <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                      {formatINR(claimed)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md bg-slate-50 border border-slate-100">
                    <div className="text-[11px] text-slate-500">Approved</div>
                    <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                      {approved != null ? formatINR(approved) : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md bg-emerald-50/60 border border-emerald-100">
                    <div className="text-[11px] text-emerald-700">Settled</div>
                    <div className="text-sm font-semibold text-emerald-800 tabular-nums mt-0.5">
                      {formatINR(settled)}
                    </div>
                  </div>
                  <div
                    className={`p-2.5 rounded-md border ${
                      outstanding > 0
                        ? 'bg-amber-50/70 border-amber-200'
                        : 'bg-slate-50 border-slate-100'
                    }`}
                  >
                    <div className={`text-[11px] ${outstanding > 0 ? 'text-amber-800' : 'text-slate-500'}`}>
                      Outstanding
                    </div>
                    <div
                      className={`text-sm font-semibold tabular-nums mt-0.5 ${
                        outstanding > 0 ? 'text-amber-900' : 'text-slate-700'
                      }`}
                    >
                      {formatINR(outstanding)}
                    </div>
                  </div>
                </div>
                {deduction > 0 && (
                  <div className="mt-2.5 text-xs text-slate-600">
                    Deductions recorded: <span className="font-medium tabular-nums">{formatINR(deduction)}</span>
                  </div>
                )}
              </section>

              {/* Dates & Incident Details */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                  Dates & Incident Details
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-slate-700">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <span>Incident: <strong>{formatDateIST(claim.incidentDate)}</strong></span>
                  </div>
                  {claim.submissionDate && (
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Submitted: <strong>{formatDateIST(claim.submissionDate)}</strong></span>
                    </div>
                  )}
                  {claim.approvalDate && (
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Approved: <strong>{formatDateIST(claim.approvalDate)}</strong></span>
                    </div>
                  )}
                </div>
                <div className="pt-1 text-slate-700 leading-relaxed">
                  {claim.incidentDetails}
                </div>
                {claim.damageDescription && (
                  <div className="text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-100">
                    {claim.damageDescription}
                  </div>
                )}
                {claim.assignedTo && (
                  <div className="flex items-center gap-1.5 text-slate-500 pt-1">
                    <User className="w-3.5 h-3.5" />
                    <span>Handler: {claim.assignedTo.fullName}</span>
                  </div>
                )}
              </section>

              {/* Workflow Progression & Status History */}
              <section className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-3">
                  Workflow & Activity History
                </div>
                {Array.isArray(claim.statusHistory) && claim.statusHistory.length > 0 ? (
                  <ol className="space-y-3 border-l-2 border-slate-200 ml-2 pl-4">
                    {claim.statusHistory.map((h: any) => (
                      <li key={h.id} className="relative text-xs">
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-600 ring-4 ring-white absolute -left-[21px] top-1" />
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="font-medium text-slate-900">
                            {h.fromStatus ? `${h.fromStatus.replace(/_/g, ' ')} → ` : ''}
                            {h.toStatus?.replace(/_/g, ' ')}
                          </div>
                          <span className="text-[11px] text-slate-400">
                            {formatDateIST(h.createdAt)}
                          </span>
                        </div>
                        {h.note && <p className="text-slate-600 mt-0.5">{h.note}</p>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="text-xs text-slate-500">
                    Current stage: <span className="font-medium text-slate-800">{claim.status?.replace(/_/g, ' ')}</span>
                    {claim.rawStatus ? ` (Source status: ${claim.rawStatus})` : ''}
                    {claim.closureStage ? ` · Closure: ${claim.closureStage}` : ''}
                  </div>
                )}
              </section>

              {/* Documents */}
              {Array.isArray(claim.documents) && claim.documents.length > 0 && (
                <section className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="text-xs font-medium text-slate-500 uppercase tracking-wider mb-2">
                    Attached Documents ({claim.documents.length})
                  </div>
                  <ul className="divide-y divide-slate-100 text-xs">
                    {claim.documents.map((doc: any) => (
                      <li key={doc.id} className="py-2 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-slate-800 truncate">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          {doc.fileName}
                        </span>
                        <span className="text-slate-400 shrink-0">{formatDateIST(doc.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
