'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Briefcase, FileSpreadsheet, Headphones, PlusCircle } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { Permissions } from '@ivy/permissions';
import {
  ErrorState,
  KpiCard,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  formatDateIST,
  formatINR,
  formatRelativeExpiry,
} from '@/components/ui/Primitives';

export default function DashboardPage() {
  const { user, can } = useAuth();
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  const qs = new URLSearchParams();
  if (fromDate) qs.set('from', fromDate);
  if (toDate) qs.set('to', toDate);
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard-summary', fromDate, toDate],
    queryFn: () => apiRequest<any>(`/dashboard/summary${queryStr}`),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (error) return <ErrorState message={(error as Error).message} />;

  const kpis = data?.kpis || {};
  const todayWork = data?.todayWork || {};
  const casePipeline = data?.casePipeline || [];
  const upcomingRenewalsList = data?.upcomingRenewalsList || [];
  const isFreshZeroState =
    Number(kpis.totalCustomers || 0) === 0 &&
    Number(kpis.totalLeads || 0) === 0 &&
    Number(kpis.activePolicies || 0) === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Overview — ${user?.fullName || 'Ivy Capital'}`}
        subtitle={`Role: ${user?.roles?.join(', ')} • Live operational workspace`}
        actions={
          <>
            {can(Permissions.TELECALLING_USE) && (
              <Link
                href="/telecalling"
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-teal-700 text-white rounded-lg-lg hover:bg-teal-800 transition-colors"
              >
                <Headphones className="w-3.5 h-3.5" />
                Telecalling Desk
              </Link>
            )}
            {can(Permissions.QUOTATIONS_MANAGE) && (
              <Link
                href="/cases"
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-blue-700 text-white rounded-lg-lg hover:bg-blue-800 transition-colors"
              >
                <Briefcase className="w-3.5 h-3.5" />
                Insurance Cases
              </Link>
            )}
            {can(Permissions.LEADS_CREATE) && (
              <Link
                href="/leads"
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                New Lead
              </Link>
            )}
          </>
        }
      />

      {isFreshZeroState && (
        <div className="bg-white border border-blue-200 rounded-xl shadow-[var(--ivy-shadow-card)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Welcome to Ivy Capital IBOS — Clean Installation
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Import your legacy 33-column Excel workbook or register your first insurance enquiry.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {can(Permissions.LEADS_IMPORT) && (
              <Link
                href="/imports"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium bg-slate-900 text-white rounded-lg-lg hover:bg-slate-800 transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Import Excel
              </Link>
            )}
            <Link
              href="/cases"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Open Cases <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Date Filter Bar */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="font-medium text-slate-700">Live Operational Metrics</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-500">Period:</span>
          <input
            type="date"
            aria-label="Dashboard from date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            aria-label="Dashboard to date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-blue-700 hover:underline px-1.5 font-medium"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Section A: Compact Role-Aware Business Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {can(Permissions.LEADS_READ) && (
          <Link href="/leads" className="block hover:opacity-95 transition-opacity">
            <KpiCard
              label="Leads & Conversion"
              value={kpis.totalLeads ?? 0}
              hint={`${kpis.totalCustomers ?? 0} customers • ${kpis.conversionRatePercent ?? 0}% converted`}
              accent="blue"
            />
          </Link>
        )}
        {can(Permissions.POLICIES_READ) && (
          <Link href="/policies" className="block hover:opacity-95 transition-opacity">
            <KpiCard
              label="Active Policies"
              value={kpis.activePolicies ?? 0}
              hint={`${kpis.pendingQuotations ?? 0} quotations pending`}
              accent="teal"
            />
          </Link>
        )}
        {can(Permissions.RENEWALS_READ) && (
          <Link href="/renewals" className="block hover:opacity-95 transition-opacity">
            <KpiCard
              label="Renewals Due (45d)"
              value={kpis.upcomingRenewals ?? 0}
              hint={`${kpis.overdueRenewals ?? 0} overdue • ${kpis.renewalRetentionRatePercent ?? 0}% retention`}
              accent="amber"
            />
          </Link>
        )}
        {can(Permissions.CLAIMS_READ) && (
          <Link href="/claims" className="block hover:opacity-95 transition-opacity">
            <KpiCard
              label="Open Claims & Tasks"
              value={kpis.openClaims ?? 0}
              hint={`${kpis.openTasksCount ?? 0} active tasks`}
              accent="rose"
            />
          </Link>
        )}
        {can(Permissions.FINANCE_READ) && (
          <>
            <Link href="/finance" className="block hover:opacity-95 transition-opacity">
              <KpiCard
                label="Insurer Premium Volume"
                value={formatINR(kpis.insurerPremiumVolume)}
                hint="Pass-through policy value"
                accent="slate"
              />
            </Link>
            <Link href="/finance" className="block hover:opacity-95 transition-opacity">
              <KpiCard
                label="Company Service Revenue"
                value={formatINR(kpis.recognizedCompanyRevenue)}
                hint="Proposal & risk assessment fees"
                accent="teal"
              />
            </Link>
            <Link href="/finance" className="block hover:opacity-95 transition-opacity">
              <KpiCard
                label="Payments Collected"
                value={formatINR(kpis.paymentsReceived)}
                accent="blue"
              />
            </Link>
            <Link href="/finance" className="block hover:opacity-95 transition-opacity">
              <KpiCard
                label="Outstanding Invoices"
                value={formatINR(kpis.outstandingInvoiceAmount)}
                accent="amber"
              />
            </Link>
          </>
        )}
      </div>

      {/* Section B: Today's Work & Section C: Clickable Insurance Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Today&apos;s Work & Attention</h2>
            <Link href="/cases" className="text-xs font-medium text-blue-700 hover:underline">
              View Insurance Cases
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 bg-slate-50/90 border border-slate-200/80 rounded-lg space-y-1.5">
              <div className="font-semibold text-slate-700">
                Tasks & Follow-ups Due ({(todayWork.overdueTasks?.length || 0) + (todayWork.dueFollowUps?.length || 0)})
              </div>
              {(todayWork.overdueTasks || []).slice(0, 3).map((t: any) => (
                <div key={t.id} className="truncate text-slate-600">
                  • {t.title}
                </div>
              ))}
              {(todayWork.dueFollowUps || []).slice(0, 2).map((f: any) => (
                <div key={f.id} className="truncate text-slate-600">
                  • Callback: {f.customer?.fullName || f.lead?.prospectName}
                </div>
              ))}
              {!todayWork.overdueTasks?.length && !todayWork.dueFollowUps?.length && (
                <div className="text-slate-500">No overdue tasks or callbacks.</div>
              )}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1.5">
              <div className="font-semibold text-slate-700">
                Cases & Documents Pending ({(todayWork.casesRequiringAction?.length || 0) + (todayWork.pendingDocuments?.length || 0)})
              </div>
              {(todayWork.casesRequiringAction || []).slice(0, 3).map((c: any) => (
                <Link
                  key={c.id}
                  href={`/cases/${c.id}`}
                  className="block truncate text-blue-700 hover:underline"
                >
                  • {c.caseNumber} — {c.customer?.fullName || c.category?.name}
                </Link>
              ))}
              {(todayWork.pendingDocuments || []).slice(0, 2).map((d: any) => (
                <Link
                  key={d.id}
                  href="/documents"
                  className="block truncate text-amber-800 hover:underline"
                >
                  • Verify Doc: {d.title}
                </Link>
              ))}
              {!todayWork.casesRequiringAction?.length && !todayWork.pendingDocuments?.length && (
                <div className="text-slate-500">All cases and documents up to date.</div>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Insurance Case Pipeline</h2>
            <Link href="/cases" className="text-xs font-medium text-blue-700 hover:underline">
              All Cases
            </Link>
          </div>
          {casePipeline.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">No active insurance cases yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {casePipeline.map((cp: any) => (
                <Link
                  key={cp.stage}
                  href={`/cases?stage=${cp.stage}`}
                  className="flex items-center justify-between p-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <span className="font-medium text-slate-700 truncate">
                    {cp.stage.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono font-semibold text-blue-700 tabular-nums ml-2">{cp.count}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Section D: Actionable Upcoming Renewals */}
      {can(Permissions.RENEWALS_READ) && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Upcoming Renewals</h2>
            <Link href="/renewals" className="text-xs font-medium text-blue-700 hover:underline">
              Renewal Engine
            </Link>
          </div>
          {upcomingRenewalsList.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 px-5">No upcoming renewals scheduled.</div>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-[13px] text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">
                      <th className="px-4 py-2.5">Customer</th>
                      <th className="px-4 py-2.5">Policy #</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Expiry Date</th>
                      <th className="px-4 py-2.5">Remaining</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {upcomingRenewalsList.map((r: any) => (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {r.customerId ? (
                            <Link href={`/customers/${r.customerId}`} className="text-blue-700 hover:underline">
                              {r.customerName}
                            </Link>
                          ) : (
                            r.customerName
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          <Link href="/policies" className="hover:underline">
                            {r.policyNumber}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{r.categoryName}</td>
                        <td className="px-4 py-3 tabular-nums text-slate-700">{formatDateIST(r.expiryDate)}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatRelativeExpiry(r.expiryDate, { mode: 'overdue' })?.label ||
                            (r.daysRemaining < 0
                              ? `${Math.abs(r.daysRemaining)}d overdue`
                              : `${r.daysRemaining}d`)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={r.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden p-3 space-y-2.5">
                {upcomingRenewalsList.map((r: any) => (
                  <div
                    key={r.id}
                    className="p-3.5 border border-slate-200 rounded-xl bg-slate-50/60 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">{r.customerName}</span>
                      <StatusBadge status={r.status} />
                    </div>
                    <div className="font-mono text-slate-600">{r.policyNumber}</div>
                    <div className="flex justify-between text-slate-500">
                      <span>{r.categoryName}</span>
                      <span>
                        Exp: {formatDateIST(r.expiryDate)} (
                        {formatRelativeExpiry(r.expiryDate, { mode: 'overdue' })?.label ||
                          (r.daysRemaining < 0
                            ? `${Math.abs(r.daysRemaining)}d overdue`
                            : `${r.daysRemaining}d`)}
                        )
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Section E: Meaningful Business Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {can(Permissions.LEADS_READ) && (
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Lead Funnel</h2>
            {data?.leadStages?.length > 0 ? (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.leadStages}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="stage" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center text-xs text-slate-400">
                No lead records yet.
              </div>
            )}
          </div>
        )}

        {can(Permissions.PROVIDERS_READ) && (
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Provider Activity</h2>
            {data?.providerBreakdown?.length > 0 ? (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.providerBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="code" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="submissions" name="Submissions" fill="#0F766E" />
                    <Bar dataKey="quotations" name="Quotations" fill="#1D4ED8" />
                    <Bar dataKey="policies" name="Policies" fill="#D61F26" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center text-xs text-slate-400">
                No provider activity yet.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
