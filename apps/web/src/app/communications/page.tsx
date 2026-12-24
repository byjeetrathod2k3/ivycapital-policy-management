'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { apiRequest, apiRequestWithMeta } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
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

export default function CommunicationsPage() {
  const qc = useQueryClient();
  const [channel, setChannel] = useState<'EMAIL' | 'WHATSAPP' | 'SMS' | 'MANUAL_CALL'>('MANUAL_CALL');
  const [customerId, setCustomerId] = useState('');
  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: integrations } = useQuery({
    queryKey: ['comm-integrations'],
    queryFn: () => apiRequest<any>('/communications/integrations'),
  });
  const { data: templates } = useQuery({
    queryKey: ['comm-templates'],
    queryFn: () => apiRequest<any[]>('/communications/templates'),
  });
  const { data: logs, isLoading, error } = useQuery({
    queryKey: ['comm-logs'],
    queryFn: () => apiRequest<any[]>('/communications/logs'),
  });
  const { data: customersResp } = useQuery({
    queryKey: ['customers', 'comm-dd'],
    queryFn: () => apiRequestWithMeta<any[]>('/customers?page=1&pageSize=100'),
  });

  const sendMut = useMutation({
    mutationFn: () =>
      apiRequest<any>('/communications/send', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || undefined,
          channel,
          recipient,
          subject: subject || undefined,
          messageBody,
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['comm-logs'] });
      setFeedback(`Logged with status: ${res.status}${res.errorMessage ? ` (${res.errorMessage})` : ''}`);
      setMessageBody('');
    },
    onError: (err: any) => setFeedback(err?.message || 'Error logging communication'),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Communication Centre & Templates"
        subtitle="Honest multi-channel communication tracking, template rendering, consent checks, and integration readiness"
        actions={
          <ExportExcelButton
            disabled={!logs || logs.length === 0}
            onExport={() => {
              exportRowsToExcel({
                rows: logs || [],
                fileName: 'ivy-communications',
                sheetName: 'Communications',
                columns: [
                  { header: 'Channel', value: (l) => l.channel },
                  { header: 'Recipient', value: (l) => l.recipient },
                  { header: 'Customer', value: (l) => l.customer?.fullName },
                  { header: 'Subject', value: (l) => l.subject },
                  { header: 'Message', value: (l) => l.bodyRendered },
                  { header: 'Status', value: (l) => l.status },
                  { header: 'Sent At', value: (l) => formatDateIST(l.createdAt) },
                ],
              });
            }}
          />
        }
      />

      {/* Integration Readiness Strip */}
      {integrations && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Object.entries(integrations).map(([k, v]: [string, any]) => (
            <div key={k} className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase text-slate-800 truncate">{k}</div>
                <div className="text-[11px] text-slate-500">{v.mode}</div>
              </div>
              <StatusBadge status={v.configured ? 'ACTIVE' : 'NOT_CONFIGURED'} />
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-3 text-sm">
          <h2 className="text-sm font-semibold text-slate-900">Compose / Log Communication</h2>
          {feedback && (
            <div className="p-2.5 text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded">
              {feedback}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
            <Select
              value={channel}
              onChange={(e) => setChannel(e.target.value as any)}
              size="md"
            >
              <option value="MANUAL_CALL">Manual Telephone Call Log</option>
              <option value="EMAIL">Email (Requires SMTP Config)</option>
              <option value="WHATSAPP">WhatsApp Business (Requires API Config)</option>
              <option value="SMS">SMS Gateway (Requires Config)</option>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer (Consent Checked)</label>
            <Select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              size="md"
            >
              <option value="">Optional Customer...</option>
              {(customersResp?.data || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerCode} — {c.fullName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Load Template</label>
            <Select
              onChange={(e) => {
                const tpl = (templates || []).find((t) => t.code === e.target.value);
                if (tpl) {
                  setSubject(tpl.subject || '');
                  setMessageBody(tpl.bodyTemplate);
                }
              }}
              size="md"
            >
              <option value="">Select Template...</option>
              {(templates || []).map((t) => (
                <option key={t.id} value={t.code}>
                  [{t.channel}] {t.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Recipient (Phone/Email) *</label>
            <input
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Message / Call Summary *</label>
            <textarea
              value={messageBody}
              onChange={(e) => setMessageBody(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="button"
            disabled={!recipient || !messageBody || sendMut.isPending}
            onClick={() => sendMut.mutate()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
          >
            <Send className="w-3.5 h-3.5" />
            Send / Log Communication
          </button>
        </div>

        <div className="lg:col-span-7 min-w-0">
          {isLoading && <LoadingSkeleton />}
          {error && <ErrorState message={(error as Error).message} />}
          {logs && (
            <DataTable
              data={logs}
              emptyTitle="No communication logs yet"
              columns={[
                { accessorKey: 'channel', header: 'Channel' },
                { accessorKey: 'recipient', header: 'Recipient' },
                {
                  accessorKey: 'bodyRendered',
                  header: 'Content',
                  cell: ({ row }) => (
                    <div className="text-xs max-w-[180px] sm:max-w-xs truncate">{row.original.bodyRendered}</div>
                  ),
                },
                {
                  accessorKey: 'status',
                  header: 'Delivery Status',
                  cell: ({ row }) => <StatusBadge status={row.original.status} />,
                },
                {
                  accessorKey: 'createdAt',
                  header: 'Time',
                  cell: ({ row }) => formatDateIST(row.original.createdAt),
                },
              ]}
            />
          )}
        </div>
      </div>
    </div>
  );
}
