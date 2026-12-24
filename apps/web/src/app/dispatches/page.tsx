'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { exportRowsToExcel } from '@/lib/excel-export';
import { useNotch } from '@/components/ui/NotchNotification';
import {
  DataTable,
  ErrorState,
  ExportExcelButton,
  LoadingSkeleton,
  PageHeader,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

export default function DispatchesPage() {
  const qc = useQueryClient();
  const notch = useNotch();
  const { data, isLoading, error } = useQuery({
    queryKey: ['dispatches'],
    queryFn: () => apiRequest<any[]>('/dispatches'),
  });

  const markDeliveredMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/dispatches/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          deliveryStatus: 'DELIVERED',
          deliveryDate: new Date().toISOString(),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dispatches'] });
      notch.success('Delivery Confirmed', 'Policy dispatch marked as DELIVERED');
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Policy Delivery & Courier Dispatch"
        subtitle="Track digital delivery and physical courier AWB numbers, dispatch dates, and customer acknowledgments"
        actions={
          <ExportExcelButton
            disabled={!data || data.length === 0}
            onExport={() => {
              exportRowsToExcel({
                rows: data || [],
                fileName: 'ivy-dispatches',
                sheetName: 'Dispatches',
                columns: [
                  { header: 'Policy #', value: (d) => d.policy?.policyNumber },
                  { header: 'Customer', value: (d) => d.policy?.customer?.fullName },
                  { header: 'Channel', value: (d) => d.deliveryChannel },
                  { header: 'Courier', value: (d) => d.courierName },
                  { header: 'Tracking #', value: (d) => d.trackingNumber },
                  { header: 'Dispatched Date', value: (d) => formatDateIST(d.dispatchDate) },
                  { header: 'Status', value: (d) => d.deliveryStatus },
                ],
              });
            }}
          />
        }
      />
      {isLoading && <LoadingSkeleton />}
      {error && <ErrorState message={(error as Error).message} />}
      {data && (
        <DataTable
          data={data}
          emptyTitle="No policy dispatches recorded"
          columns={[
            {
              id: 'policy',
              header: 'Policy #',
              cell: ({ row }) => (
                <span className="font-mono font-medium">{row.original.policy?.policyNumber}</span>
              ),
            },
            {
              id: 'customer',
              header: 'Customer',
              cell: ({ row }) => row.original.policy?.customer?.fullName,
            },
            { accessorKey: 'deliveryChannel', header: 'Channel' },
            { accessorKey: 'courierName', header: 'Courier' },
            { accessorKey: 'trackingNumber', header: 'Tracking #' },
            {
              accessorKey: 'dispatchDate',
              header: 'Dispatched',
              cell: ({ row }) => formatDateIST(row.original.dispatchDate),
            },
            {
              accessorKey: 'deliveryStatus',
              header: 'Status',
              cell: ({ row }) => <StatusBadge status={row.original.deliveryStatus} />,
            },
            {
              id: 'actions',
              header: 'Confirm',
              cell: ({ row }) =>
                row.original.deliveryStatus !== 'DELIVERED' && (
                  <button
                    type="button"
                    disabled={markDeliveredMut.isPending}
                    onClick={() => markDeliveredMut.mutate(row.original.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-100 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {markDeliveredMut.isPending ? 'Saving...' : 'Mark Delivered'}
                  </button>
                ),
            },
          ]}
        />
      )}
    </div>
  );
}
