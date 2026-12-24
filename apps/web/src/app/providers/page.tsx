'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Mail,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useAuth } from '@/lib/auth-context';
import { Permissions } from '@ivy/permissions';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  FilterBar,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

type ProviderGroupFilter = 'ALL' | 'INSURERS' | 'AGGREGATORS' | 'EMAIL';

const AGGREGATOR_CODES = new Set(['INSURANCE_DEKHO', 'IAND_APP']);
const EMAIL_CODES = new Set(['CORPORATE_EMAIL']);

const SECONDARY_LINKS: Record<string, Array<{ label: string; url: string }>> = {
  ITGI_IFFCO_TOKIO: [
    {
      label: 'Health Claim Tracking',
      url: 'https://mediclaims.iffcotokio.co.in/prweb/app/default/wyMqhP6FMi-sA5k-0rMbLgasSNSFdC4q*/!STANDARD',
    },
  ],
  STAR_HEALTH: [
    { label: 'AtomPro SSO (OTP)', url: 'https://atompro.starhealth.in/sso/login' },
  ],
  OIC: [{ label: 'OIC Main Site', url: 'http://www.orientalinsurance.org.in/' }],
  UNIVERSAL_SOMPO: [
    {
      label: 'Motor IMD Portal',
      url: 'https://www.universal-sompo.co.in/IMDPortal/index.aspx',
    },
  ],
  CORPORATE_EMAIL: [
    { label: 'Outlook M365', url: 'https://outlook.cloud.microsoft/mail/sentitems' },
  ],
};

export default function ProvidersPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<ProviderGroupFilter>('ALL');

  const [subOpen, setSubOpen] = useState(false);
  const [credOpen, setCredOpen] = useState<string | null>(null);
  const [revealTarget, setRevealTarget] = useState<string | null>(null);
  const [reauthPassword, setReauthPassword] = useState('');
  const [revealedSecret, setRevealedSecret] = useState<any>(null);
  const [revealErr, setRevealErr] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [credForm, setCredForm] = useState({
    label: 'Portal Account',
    username: '',
    passwordOrKey: '',
    portalUrl: '',
    codeOwner: '',
    agencyCode: '',
    secondarySecret: '',
  });
  const [subForm, setSubForm] = useState({
    insuranceRequestId: '',
    providerId: '',
    providerReference: '',
    remarks: '',
  });

  const { data: providers, isLoading: l1, error: e1 } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<any[]>('/providers'),
  });
  const { data: submissions, isLoading: l2 } = useQuery({
    queryKey: ['submissions'],
    queryFn: () => apiRequest<any[]>('/submissions'),
  });
  const { data: requests } = useQuery({
    queryKey: ['insurance-requests'],
    queryFn: () => apiRequest<any[]>('/insurance-requests'),
  });

  const storeCredMut = useMutation({
    mutationFn: () =>
      apiRequest(`/providers/${credOpen}/credentials`, {
        method: 'POST',
        body: JSON.stringify(credForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['providers'] });
      setCredOpen(null);
      setCredForm({
        label: 'Portal Account',
        username: '',
        passwordOrKey: '',
        portalUrl: '',
        codeOwner: '',
        agencyCode: '',
        secondarySecret: '',
      });
    },
  });

  const revealMut = useMutation({
    mutationFn: () =>
      apiRequest(`/providers/credentials/${revealTarget}/reveal`, {
        method: 'POST',
        body: JSON.stringify({ password: reauthPassword }),
      }),
    onSuccess: (res) => {
      setRevealErr('');
      setRevealedSecret(res);
    },
    onError: (err: any) => setRevealErr(err?.message || 'Re-authentication failed'),
  });

  const createSubMut = useMutation({
    mutationFn: () =>
      apiRequest('/submissions', {
        method: 'POST',
        body: JSON.stringify(subForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['submissions'] });
      setSubOpen(false);
    },
  });

  const copyValue = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const allProviders = providers || [];

  const filteredProviders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allProviders.filter((p) => {
      if (groupFilter === 'AGGREGATORS' && !AGGREGATOR_CODES.has(p.providerCode)) return false;
      if (groupFilter === 'EMAIL' && !EMAIL_CODES.has(p.providerCode)) return false;
      if (
        groupFilter === 'INSURERS' &&
        (AGGREGATOR_CODES.has(p.providerCode) || EMAIL_CODES.has(p.providerCode))
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        p.name,
        p.providerCode,
        p.portalUrl,
        p.submissionInstructions,
        ...(p.credentials || []).flatMap((c: any) => [c.label, c.usernameMasked]),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allProviders, groupFilter, search]);

  if (l1 || l2) return <LoadingSkeleton />;
  if (e1) return <ErrorState message={(e1 as Error).message} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Insurance Providers & Portal Vault"
        subtitle="Authorized insurer portals, POSP aggregators, corporate email accounts, and encrypted credentials with re-authenticated reveal"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportExcelButton
              disabled={!submissions || submissions.length === 0}
              onExport={() => {
                exportRowsToExcel({
                  rows: submissions || [],
                  fileName: 'ivy-provider-submissions',
                  sheetName: 'Submissions',
                  columns: [
                    { header: 'Request #', value: (s) => s.insuranceRequest?.requestNumber },
                    { header: 'Customer', value: (s) => s.insuranceRequest?.customer?.fullName },
                    { header: 'Provider', value: (s) => s.provider?.name },
                    { header: 'Provider Ref #', value: (s) => s.providerReference },
                    { header: 'Status', value: (s) => s.status },
                    { header: 'Submitted', value: (s) => formatDateIST(s.submittedAt || s.createdAt) },
                  ],
                });
              }}
            />
            <button
              type="button"
              onClick={() => setSubOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              Log Provider Submission
            </button>
          </div>
        }
      />

      {/* Search & Category Filter Bar */}
      <FilterBar className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'ALL' as const, label: 'All Portals' },
            { key: 'INSURERS' as const, label: 'Insurance Companies' },
            { key: 'AGGREGATORS' as const, label: 'Aggregators & Apps' },
            { key: 'EMAIL' as const, label: 'Corporate Email' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setGroupFilter(tab.key)}
              className={`h-8 px-3 text-xs font-medium rounded-lg border transition-colors ${
                groupFilter === tab.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search insurer, owner (PARTHBHAI), code..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50/70 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
          />
        </div>
      </FilterBar>

      {/* Providers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredProviders.map((p) => {
          const secondaryLinks = SECONDARY_LINKS[p.providerCode] || [];
          const isEmail = EMAIL_CODES.has(p.providerCode);
          return (
            <div
              key={p.id}
              className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 flex flex-col justify-between gap-3.5"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 leading-snug flex items-center gap-1.5">
                      {isEmail ? (
                        <Mail className="w-4 h-4 text-blue-700 shrink-0" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                      )}
                      <span className="truncate">{p.name}</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">{p.providerCode}</div>
                  </div>
                  <StatusBadge status={p.integrationMode} />
                </div>

                {Array.isArray(p.supportedCategories) && p.supportedCategories.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {p.supportedCategories.slice(0, 6).map((cat: string) => (
                      <span
                        key={cat}
                        className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-600 rounded"
                      >
                        {cat.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                )}

                {p.submissionInstructions && (
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                    {p.submissionInstructions}
                  </p>
                )}

                {p.credentials?.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                      Authorized Credentials ({p.credentials.length})
                    </div>
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                      {p.credentials.map((c: any) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50/90 border border-slate-200/80 rounded-lg text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 truncate" title={c.label}>
                              {c.label}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              ID: {c.usernameMasked}
                            </div>
                          </div>
                          {can(Permissions.PROVIDERS_CREDENTIALS_REVEAL) && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevealTarget(c.id);
                                setRevealedSecret(null);
                                setReauthPassword('');
                                setRevealErr('');
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50/80 hover:bg-blue-100 rounded-md transition-colors shrink-0"
                            >
                              Reveal
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  {p.portalUrl ? (
                    <a
                      href={p.portalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                    >
                      Open Portal <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="text-slate-400">Offline / Email</span>
                  )}
                  {secondaryLinks.map((sl) => (
                    <a
                      key={sl.url}
                      href={sl.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-blue-700 hover:underline"
                    >
                      {sl.label} <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ))}
                </div>
                {can(Permissions.PROVIDERS_MANAGE) && (
                  <button
                    type="button"
                    onClick={() => setCredOpen(p.id)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    <KeyRound className="w-3 h-3" />
                    Add
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Submissions Table */}
      <div className="space-y-2.5">
        <h2 className="text-sm font-semibold text-slate-900">Provider Submissions</h2>
        <DataTable
          data={submissions || []}
          emptyTitle="No submissions recorded yet"
          columns={[
            { accessorKey: 'submissionNumber', header: 'Submission #' },
            {
              id: 'request',
              header: 'Request / Customer',
              cell: ({ row }) => (
                <div>
                  <div className="font-mono text-xs">{row.original.insuranceRequest?.requestNumber}</div>
                  <div className="text-xs text-slate-600">
                    {row.original.insuranceRequest?.customer?.fullName}
                  </div>
                </div>
              ),
            },
            {
              id: 'provider',
              header: 'Insurer',
              cell: ({ row }) => row.original.provider?.name,
            },
            { accessorKey: 'mode', header: 'Mode' },
            { accessorKey: 'providerReference', header: 'Insurer Ref #' },
            {
              accessorKey: 'status',
              header: 'Status',
              cell: ({ row }) => <StatusBadge status={row.original.status} />,
            },
            {
              accessorKey: 'submittedAt',
              header: 'Submitted',
              cell: ({ row }) => formatDateIST(row.original.submittedAt),
            },
          ]}
        />
      </div>

      {/* Store Credential Modal */}
      <Modal
        open={Boolean(credOpen)}
        onClose={() => setCredOpen(null)}
        title="Store Encrypted Provider Credential"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Label *</label>
            <input
              value={credForm.label}
              onChange={(e) => setCredForm({ ...credForm, label: e.target.value })}
              placeholder="e.g. Motor Portal — PARTHBHAI (IM-1204724)"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Username / Agent ID *</label>
            <input
              value={credForm.username}
              onChange={(e) => setCredForm({ ...credForm, username: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password / API Secret *</label>
            <input
              type="password"
              value={credForm.passwordOrKey}
              onChange={(e) => setCredForm({ ...credForm, passwordOrKey: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Code Owner</label>
            <input
              value={credForm.codeOwner}
              onChange={(e) => setCredForm({ ...credForm, codeOwner: e.target.value })}
              placeholder="e.g. DHAVALBHAI"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Agency / IMD Code</label>
            <input
              value={credForm.agencyCode}
              onChange={(e) => setCredForm({ ...credForm, agencyCode: e.target.value })}
              placeholder="e.g. C0000063"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Direct Portal URL (Optional)</label>
            <input
              value={credForm.portalUrl}
              onChange={(e) => setCredForm({ ...credForm, portalUrl: e.target.value })}
              placeholder="https://..."
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setCredOpen(null)}
            className="h-9 px-3.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!credForm.username || !credForm.passwordOrKey || storeCredMut.isPending}
            onClick={() => storeCredMut.mutate()}
            className="h-9 px-4 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50"
          >
            Encrypt & Store
          </button>
        </div>
      </Modal>

      {/* Re-auth Reveal Modal */}
      <Modal
        open={Boolean(revealTarget)}
        onClose={() => setRevealTarget(null)}
        title="Re-authenticate to Reveal Credential"
      >
        {revealErr && (
          <div className="mb-3 p-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">
            {revealErr}
          </div>
        )}
        {revealedSecret ? (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-2.5">
            <div className="font-semibold text-slate-900">{revealedSecret.label}</div>

            {(revealedSecret.codeOwner || revealedSecret.agencyCode) && (
              <div className="flex flex-wrap gap-2 text-[11px]">
                {revealedSecret.codeOwner && (
                  <span className="px-2 py-0.5 bg-white border border-slate-200 rounded-md font-medium text-slate-700">
                    Owner: {revealedSecret.codeOwner}
                  </span>
                )}
                {revealedSecret.agencyCode && (
                  <span className="px-2 py-0.5 bg-white border border-slate-200 rounded-md font-mono text-slate-700">
                    Code: {revealedSecret.agencyCode}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg font-mono">
              <div className="truncate">
                <span className="text-slate-500">ID: </span>
                <span className="font-semibold text-slate-900">{revealedSecret.username}</span>
              </div>
              <button
                type="button"
                onClick={() => copyValue('user', revealedSecret.username)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-medium text-blue-700 hover:bg-blue-50 rounded"
              >
                {copiedField === 'user' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedField === 'user' ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg font-mono">
              <div className="truncate">
                <span className="text-slate-500">Password: </span>
                <span className="font-semibold text-slate-900">{revealedSecret.secret}</span>
              </div>
              <button
                type="button"
                onClick={() => copyValue('secret', revealedSecret.secret)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-medium text-blue-700 hover:bg-blue-50 rounded"
              >
                {copiedField === 'secret' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedField === 'secret' ? 'Copied' : 'Copy'}
              </button>
            </div>

            {revealedSecret.secondarySecret && (
              <div className="flex items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg font-mono">
                <div className="truncate">
                  <span className="text-slate-500">Secondary Password: </span>
                  <span className="font-semibold text-slate-900">{revealedSecret.secondarySecret}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue('sec2', revealedSecret.secondarySecret)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-medium text-blue-700 hover:bg-blue-50 rounded"
                >
                  {copiedField === 'sec2' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedField === 'sec2' ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}

            {revealedSecret.portalUrl && (
              <div className="pt-1">
                <a
                  href={revealedSecret.portalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
                >
                  Open Portal Login <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {revealedSecret.notes && (
              <div className="text-[11px] text-slate-600">Note: {revealedSecret.notes}</div>
            )}

            <div className="text-amber-700 pt-1 text-[11px]">
              This reveal has been recorded in Audit Logs.
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-slate-600">
              Enter your current Ivy Capital account password to verify your identity before decrypting provider credentials.
            </p>
            <input
              type="password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              placeholder="Your login password"
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevealTarget(null)}
                className="h-9 px-3.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reauthPassword || revealMut.isPending}
                onClick={() => revealMut.mutate()}
                className="h-9 px-4 text-xs font-medium bg-amber-700 text-white rounded-lg hover:bg-amber-800 disabled:opacity-50"
              >
                Verify & Decrypt
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Submission Modal */}
      <Modal open={subOpen} onClose={() => setSubOpen(false)} title="Record Provider Submission">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Request *</label>
            <Select
              value={subForm.insuranceRequestId}
              onChange={(e) => setSubForm({ ...subForm, insuranceRequestId: e.target.value })}
              size="md"
            >
              <option value="">Select Request...</option>
              {(requests || []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.requestNumber} — {r.customer?.fullName} ({r.category?.name})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Provider *</label>
            <Select
              value={subForm.providerId}
              onChange={(e) => setSubForm({ ...subForm, providerId: e.target.value })}
              size="md"
            >
              <option value="">Select Provider...</option>
              {(providers || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.integrationMode})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Provider Reference #</label>
            <input
              value={subForm.providerReference}
              onChange={(e) => setSubForm({ ...subForm, providerReference: e.target.value })}
              className="w-full h-9 px-3 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              value={subForm.remarks}
              onChange={(e) => setSubForm({ ...subForm, remarks: e.target.value })}
              rows={2}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={() => setSubOpen(false)}
            className="h-9 px-3.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!subForm.insuranceRequestId || !subForm.providerId || createSubMut.isPending}
            onClick={() => createSubMut.mutate()}
            className="h-9 px-4 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50"
          >
            Save Submission
          </button>
        </div>
      </Modal>
    </div>
  );
}
