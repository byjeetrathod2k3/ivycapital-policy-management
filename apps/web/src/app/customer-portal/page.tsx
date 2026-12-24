'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import {
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  formatDateIST,
  formatINR,
} from '@/components/ui/Primitives';

export default function CustomerPortalPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['customer-portal-summary'],
    queryFn: () => apiRequest<any>('/customer-portal/summary'),
  });

  if (isLoading) return <LoadingSkeleton />;
  if (error) return <ErrorState message={(error as Error).message} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Self-Service Portal"
        subtitle="View your issued insurance policies, claims status, and invoices"
      />
      {!data ? (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-6 text-sm text-slate-600">
          No customer profile is linked to this email account yet.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-2">My Policies</h2>
            {(data.policies || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No issued policies found.</p>
            ) : (
              (data.policies || []).map((p: any) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-b-0 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{p.policyNumber}</span> — {p.provider?.name}
                  </div>
                  <div className="text-slate-600">Expires {formatDateIST(p.expiryDate)}</div>
                  <div className="tabular-nums font-medium text-slate-900">{formatINR(p.totalPolicyAmount)}</div>
                  <StatusBadge status={p.status} />
                </div>
              ))
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-2">My Claims</h2>
            {(data.claims || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No claims filed.</p>
            ) : (
              (data.claims || []).map((c: any) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-b-0 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{c.claimNumber}</span> — {c.claimType}
                  </div>
                  <div className="text-slate-600">Incident {formatDateIST(c.incidentDate)}</div>
                  <div className="font-mono font-medium text-slate-900">
                    {c.settlementAmount ? formatINR(c.settlementAmount) : c.claimedAmount ? formatINR(c.claimedAmount) : '—'}
                  </div>
                  <StatusBadge status={c.status} />
                </div>
              ))
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-2">My Invoices</h2>
            {(data.invoices || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No invoices issued.</p>
            ) : (
              (data.invoices || []).map((inv: any) => (
                <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-b-0 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{inv.invoiceNumber}</span>
                  </div>
                  <div className="text-slate-600">Issued {formatDateIST(inv.invoiceDate)}</div>
                  <div className="font-mono font-medium text-slate-900">
                    Total {formatINR(inv.totalAmount)} · Due {formatINR(inv.outstandingAmount)}
                  </div>
                  <StatusBadge status={inv.status} />
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
