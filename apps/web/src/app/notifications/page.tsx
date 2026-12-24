'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, ExternalLink, MailOpen, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

function resolveEntityHref(entityType?: string | null, entityId?: string | null): string | null {
  if (!entityType) return null;
  switch (entityType) {
    case 'InsuranceCase':
      return entityId ? `/cases/${entityId}` : '/cases';
    case 'Customer':
      return entityId ? `/customers/${entityId}` : '/customers';
    case 'Lead':
      return '/leads';
    case 'Policy':
      return '/policies';
    case 'RenewalCase':
      return '/renewals';
    case 'Claim':
      return '/claims';
    case 'Invoice':
      return '/finance';
    default:
      return null;
  }
}

export default function NotificationsPage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const [filter, setFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [category, setCategory] = useState<string>('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<any[]>('/notifications'),
  });

  const markReadMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData<any[]>(['notifications']);
      qc.setQueryData<any[]>(['notifications'], (old) =>
        (old || []).map((n) => (n.id === id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n)),
      );
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
      notch.error('Failed to mark notification as read');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markUnreadMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}/unread`, { method: 'PATCH' }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData<any[]>(['notifications']);
      qc.setQueryData<any[]>(['notifications'], (old) =>
        (old || []).map((n) => (n.id === id ? { ...n, isRead: false, readAt: null } : n)),
      );
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
      notch.error('Failed to mark notification as unread');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllReadMut = useMutation({
    mutationFn: () => apiRequest('/notifications/read-all', { method: 'PATCH' }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData<any[]>(['notifications']);
      qc.setQueryData<any[]>(['notifications'], (old) =>
        (old || []).map((n) => ({ ...n, isRead: true, readAt: n.readAt || new Date().toISOString() })),
      );
      return { prev };
    },
    onSuccess: () => notch.success('All caught up', 'All notifications marked as read'),
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
      notch.error('Failed to mark all notifications as read');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/notifications/${id}`, { method: 'DELETE' }),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData<any[]>(['notifications']);
      qc.setQueryData<any[]>(['notifications'], (old) => (old || []).filter((n) => n.id !== id));
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
      notch.error('Failed to dismiss notification');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const allItems = data || [];
  const unreadCount = useMemo(() => allItems.filter((n) => !n.isRead).length, [allItems]);
  const categories = useMemo(
    () => Array.from(new Set(allItems.map((n) => n.category).filter(Boolean))) as string[],
    [allItems],
  );

  const filtered = useMemo(() => {
    return allItems.filter((n) => {
      if (filter === 'unread' && n.isRead) return false;
      if (filter === 'read' && !n.isRead) return false;
      if (category && n.category !== category) return false;
      return true;
    });
  }, [allItems, filter, category]);

  if (isLoading) return <LoadingSkeleton />;
  if (error) return <ErrorState message={(error as Error).message} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifications"
        subtitle="System alerts, renewal milestone reminders, and workflow escalations"
        actions={
          <button
            type="button"
            disabled={unreadCount === 0 || markAllReadMut.isPending}
            onClick={() => markAllReadMut.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Mark all read ({unreadCount})
          </button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs"
          role="tablist"
          aria-label="Notification filter"
        >
          {(
            [
              { key: 'all', label: `All (${allItems.length})` },
              { key: 'unread', label: `Unread (${unreadCount})` },
              { key: 'read', label: `Read (${allItems.length - unreadCount})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={filter === t.key}
              onClick={() => setFilter(t.key)}
              className={`px-3 py-1.5 rounded font-medium transition-colors ${
                filter === t.key
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {categories.length > 0 && (
          <Select
            aria-label="Filter notifications by category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            size="sm"
            wrapperClassName="w-full sm:w-48 shrink-0"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications'}
          description="You are all caught up."
        />
      ) : (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] divide-y divide-slate-100">
          {filtered.map((n) => {
            const href = resolveEntityHref(n.entityType, n.entityId);
            return (
              <div
                key={n.id}
                className={`px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                  n.isRead ? 'bg-white' : 'bg-blue-50/40'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {!n.isRead && (
                      <span
                        className="w-2 h-2 rounded-full bg-blue-600 shrink-0"
                        aria-label="Unread"
                      />
                    )}
                    <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                    <StatusBadge status={n.category} />
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{n.body}</p>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {formatDateIST(n.createdAt)}
                    {n.isRead && n.readAt ? ` • Read ${formatDateIST(n.readAt)}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {href && (
                    <Link
                      href={href}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-blue-200 bg-blue-50 text-blue-700 rounded hover:bg-blue-100"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open
                    </Link>
                  )}
                  {!n.isRead ? (
                    <button
                      type="button"
                      onClick={() => markReadMut.mutate(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white hover:bg-slate-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Mark read
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => markUnreadMut.mutate(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50"
                    >
                      <MailOpen className="w-3.5 h-3.5" />
                      Mark unread
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Dismiss notification ${n.title}`}
                    onClick={() => deleteMut.mutate(n.id)}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs border border-slate-200 rounded text-slate-500 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
