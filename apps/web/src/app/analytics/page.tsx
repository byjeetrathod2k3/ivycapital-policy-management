'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '@/lib/api';
import { useNotch } from '@/components/ui/NotchNotification';
import { ErrorState, KpiCard, LoadingSkeleton, PageHeader, formatINR } from '@/components/ui/Primitives';

const DOMAINS = [
  { key: 'sales', label: 'Sales Analytics' },
  { key: 'renewals', label: 'Renewal Analytics' },
  { key: 'claims', label: 'Claims Analytics' },
  { key: 'finance', label: 'Finance Analytics' },
  { key: 'providers', label: 'Provider Performance' },
  { key: 'employees', label: 'Employee Workload' },
];

function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function AnalyticsPage() {
  const notch = useNotch();
  const [domain, setDomain] = useState('sales');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const qs = new URLSearchParams({ domain });
  if (fromDate) qs.set('from', fromDate);
  if (toDate) qs.set('to', toDate);

  const { data, isLoading, error } = useQuery({
    queryKey: ['analytics', domain, fromDate, toDate],
    queryFn: () => apiRequest<any>(`/analytics?${qs.toString()}`),
  });

  function exportReportCsv() {
    if (!data) return;
    let headers: string[] = [];
    let rows: unknown[][] = [];

    if (domain === 'sales') {
      headers = ['Dimension', 'Value', 'Count'];
      rows = [
        ...(data.bySource || []).map((r: any) => ['Source', r.source, r._count._all]),
        ...(data.byCategory || []).map((r: any) => ['Category', r.productCategoryCode, r._count._all]),
        ...(data.byStage || []).map((r: any) => ['Stage', r.stage, r._count._all]),
      ];
    } else if (domain === 'renewals' || domain === 'claims') {
      headers = ['Status', 'Count'];
      rows = (data.byStatus || []).map((r: any) => [r.status, r._count._all]);
    } else if (domain === 'finance') {
      headers = ['Status', 'Invoices', 'Total Amount', 'Paid Amount', 'Outstanding'];
      rows = (data.byStatus || []).map((r: any) => [
        r.status,
        r.count,
        r.totalAmount,
        r.paidAmount,
        r.outstandingAmount,
      ]);
    } else if (domain === 'providers') {
      headers = ['Code', 'Provider', 'Mode', 'Submissions', 'Quotations', 'Policies'];
      rows = (data.providers || []).map((p: any) => [
        p.code,
        p.name,
        p.integrationMode,
        p._count?.submissions ?? 0,
        p._count?.quotations ?? 0,
        p._count?.policies ?? 0,
      ]);
    } else if (domain === 'employees') {
      headers = ['Code', 'Employee', 'Department', 'Assigned Leads', 'Assigned Tasks', 'Assigned Claims'];
      rows = (data.employees || []).map((e: any) => [
        e.employee?.employeeCode,
        e.fullName,
        e.employee?.department,
        e._count?.assignedLeads ?? 0,
        e._count?.assignedTasks ?? 0,
        e._count?.assignedClaims ?? 0,
      ]);
    }

    const csv = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ivy-capital-${domain}-report.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notch.success('Report Exported', `Downloaded ${domain} CSV report`);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Business MIS & Analytics"
        subtitle="Real-time business reporting across Sales, Renewals, Claims, Finance, Providers, and Employee Performance"
        actions={
          <button
            type="button"
            disabled={!data}
            onClick={exportReportCsv}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        }
      />

      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {DOMAINS.map((d) => (
            <button
              key={d.key}
              type="button"
              onClick={() => setDomain(d.key)}
              className={`h-8 px-3 text-xs font-medium rounded-lg border transition-colors ${
                domain === d.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">Date Range:</span>
          <input
            type="date"
            aria-label="Analytics from date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-8 px-2.5 border border-slate-300 rounded-lg-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            aria-label="Analytics to date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-8 px-2.5 border border-slate-300 rounded-lg-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2 py-1 text-slate-600 hover:text-slate-900 underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}

      {data && domain === 'sales' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <KpiCard label="Total Leads" value={data.totalLeads ?? 0} accent="blue" />
            <KpiCard label="Converted Leads" value={data.convertedLeads ?? 0} accent="teal" />
            <KpiCard
              label="Conversion Rate"
              value={
                data.totalLeads
                  ? `${(((data.convertedLeads ?? 0) / data.totalLeads) * 100).toFixed(1)}%`
                  : '0.0%'
              }
              accent="slate"
            />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Leads by Source</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(data.bySource || []).map((r: any) => ({ name: r.source, count: r._count._all }))}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#1D4ED8" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Leads by Product Category</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(data.byCategory || []).map((r: any) => ({ name: r.productCategoryCode, count: r._count._all }))}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#0F766E" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {data && (domain === 'renewals' || domain === 'claims') && (
        <div className="space-y-4">
          {domain === 'claims' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <KpiCard label="Total Claims" value={data.totalClaims ?? 0} accent="rose" />
              <KpiCard label="Claimed Amount" value={formatINR(data.totalClaimedAmount ?? 0)} accent="amber" />
              <KpiCard label="Settled Amount" value={formatINR(data.totalSettledAmount ?? 0)} accent="teal" />
            </div>
          )}
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {domain === 'renewals' ? 'Renewal Cases by Status' : 'Claims by Status'}
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(data.byStatus || []).map((r: any) => ({ name: r.status, count: r._count._all }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#D61F26" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {data && domain === 'finance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Insurer Premium Volume"
              value={formatINR(data.totals?.insurerPremiumVolume ?? 0)}
              hint="Pass-through insurer policy value"
              accent="blue"
            />
            <KpiCard
              label="Company Service Revenue"
              value={formatINR(data.totals?.companyServiceRevenue ?? 0)}
              hint="Proposal & risk fees"
              accent="teal"
            />
            <KpiCard
              label="Total Collected"
              value={formatINR(data.totals?.totalCollected ?? 0)}
              accent="slate"
            />
            <KpiCard
              label="Outstanding Balance"
              value={formatINR(data.totals?.totalOutstanding ?? 0)}
              accent="amber"
            />
          </div>
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80">
              <h2 className="text-sm font-semibold text-slate-900">Invoice Status Breakdown</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Invoices</th>
                    <th className="px-4 py-2.5 text-right">Total Amount</th>
                    <th className="px-4 py-2.5 text-right">Paid</th>
                    <th className="px-4 py-2.5 text-right">Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.byStatus || []).map((r: any) => (
                    <tr key={r.status} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-medium text-slate-900">{r.status}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.count}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(r.totalAmount)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-emerald-700 font-medium">{formatINR(r.paidAmount)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-amber-700 font-medium">{formatINR(r.outstandingAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {data && domain === 'providers' && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80">
            <h2 className="text-sm font-semibold text-slate-900">Insurance Provider Turnaround & Volume</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Provider Name</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5 text-right">Submissions</th>
                  <th className="px-4 py-2.5 text-right">Quotations</th>
                  <th className="px-4 py-2.5 text-right">Issued Policies</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.providers || []).map((p: any) => (
                  <tr key={p.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{p.code}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                    <td className="px-4 py-3 text-slate-700">{p.integrationMode}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{p._count?.submissions ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{p._count?.quotations ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{p._count?.policies ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && domain === 'employees' && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80">
            <h2 className="text-sm font-semibold text-slate-900">Employee Operational Workload</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Department</th>
                  <th className="px-4 py-2.5 text-right">Assigned Leads</th>
                  <th className="px-4 py-2.5 text-right">Assigned Tasks</th>
                  <th className="px-4 py-2.5 text-right">Assigned Claims</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.employees || []).map((e: any) => (
                  <tr key={e.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{e.employee?.employeeCode}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{e.fullName}</td>
                    <td className="px-4 py-3 text-slate-700">{e.employee?.department}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{e._count?.assignedLeads ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{e._count?.assignedTasks ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{e._count?.assignedClaims ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
