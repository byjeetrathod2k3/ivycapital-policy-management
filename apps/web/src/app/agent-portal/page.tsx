'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import {
  DataTable,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

export default function AgentPortalPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['agent-portal-summary'],
    queryFn: () => apiRequest<any>('/agent-portal/summary'),
  });

  if (isLoading) return <LoadingSkeleton />;
  if (error) return <ErrorState message={(error as Error).message} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Partner Portal — ${data?.agent?.fullName || 'Referral Agent'}`}
        subtitle={`Agent Code: ${data?.agent?.agentCode} • Restricted Partner View (Protected PII & insurer credentials hidden)`}
      />
      <DataTable
        data={data?.referrals || []}
        emptyTitle="No referrals submitted yet"
        columns={[
          { accessorKey: 'leadNumber', header: 'Referral #' },
          { accessorKey: 'prospectName', header: 'Prospect' },
          { accessorKey: 'productCategoryCode', header: 'Category' },
          {
            accessorKey: 'stage',
            header: 'Stage',
            cell: ({ row }) => <StatusBadge status={row.original.stage} />,
          },
          {
            accessorKey: 'createdAt',
            header: 'Submitted On',
            cell: ({ row }) => formatDateIST(row.original.createdAt),
          },
        ]}
      />
    </div>
  );
}
