'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  SortingState,
  useReactTable,
} from '@tanstack/react-table';
import {
  AlertCircle,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Inbox,
  X,
} from 'lucide-react';

export function preventNegativeKey(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
    e.preventDefault();
  }
}

export function sanitizeNonNegative(raw: string, max?: number): string {
  if (raw === '') return '';
  const cleaned = raw.replace(/-/g, '');
  const num = Number(cleaned);
  if (Number.isNaN(num) || num < 0) return '0';
  if (max !== undefined && num > max) return String(max);
  return cleaned;
}

export function formatINR(val: string | number | null | undefined): string {
  const num = Number(val ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDateIST(val: string | Date | null | undefined): string {
  if (!val) return '—';
  const d = typeof val === 'string' ? new Date(val) : val;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatCalendarDuration(startDate: Date, endDate: Date): string {
  const [from, to] =
    startDate.getTime() <= endDate.getTime() ? [startDate, endDate] : [endDate, startDate];

  let years = to.getUTCFullYear() - from.getUTCFullYear();
  let months = to.getUTCMonth() - from.getUTCMonth();
  let days = to.getUTCDate() - from.getUTCDate();

  if (days < 0) {
    const prevMonthDays = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 0)).getUTCDate();
    days += prevMonthDays;
    months -= 1;
  }
  if (months < 0) {
    months += 12;
    years -= 1;
  }

  if (years > 0) {
    const yStr = `${years} yr${years > 1 ? 's' : ''}`;
    return months > 0 ? `${yStr} ${months} mo${months > 1 ? 's' : ''}` : yStr;
  }
  if (months > 0) {
    const mStr = `${months} mo${months > 1 ? 's' : ''}`;
    return days > 0 ? `${mStr} ${days}d` : mStr;
  }
  return `${days} day${days !== 1 ? 's' : ''}`;
}

export function formatRelativeExpiry(
  expiryDate: string | Date | null | undefined,
  options?: { mode?: 'expired' | 'overdue'; referenceDateIso?: string },
): { label: string; diffDays: number } | null {
  if (!expiryDate) return null;
  const expIso =
    typeof expiryDate === 'string'
      ? expiryDate.slice(0, 10)
      : expiryDate.toISOString().slice(0, 10);
  const refIso =
    options?.referenceDateIso ||
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  const expUtc = new Date(`${expIso}T00:00:00.000Z`);
  const refUtc = new Date(`${refIso}T00:00:00.000Z`);
  if (Number.isNaN(expUtc.getTime()) || Number.isNaN(refUtc.getTime())) return null;

  const diffDays = Math.round((expUtc.getTime() - refUtc.getTime()) / 86400000);
  const mode = options?.mode || 'expired';

  if (diffDays === 0) {
    return { label: mode === 'overdue' ? 'Due today' : 'Expires today', diffDays: 0 };
  }

  const duration = formatCalendarDuration(refUtc, expUtc);
  if (diffDays < 0) {
    return {
      label: mode === 'overdue' ? `${duration} overdue` : `Expired ${duration} ago`,
      diffDays,
    };
  }
  return {
    label: mode === 'overdue' ? `In ${duration}` : `Due in ${duration}`,
    diffDays,
  };
}

const STATUS_STYLES: Record<string, string> = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  ISSUED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  PAID: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  CONVERTED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  RENEWED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  ACCEPTED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  APPROVED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  APPROVED_BY_INSURER: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  SETTLED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  CLOSED: 'bg-slate-100 text-slate-700 border-slate-300/80',
  REPORTED: 'bg-sky-50 text-sky-700 border-sky-200/80',
  POLICY_VERIFIED: 'bg-teal-50 text-teal-700 border-teal-200/80',
  REGISTERED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  DOCUMENTS_PENDING: 'bg-amber-50 text-amber-800 border-amber-200/80',
  SUBMITTED_TO_INSURER: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  SURVEY_IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200/80',
  DECISION_PENDING: 'bg-amber-50 text-amber-800 border-amber-200/80',
  SETTLEMENT_IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200/80',
  REOPENED: 'bg-orange-50 text-orange-700 border-orange-200/80',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-800 border-amber-200/80',
  AWAITING_RESPONSE: 'bg-sky-50 text-sky-700 border-sky-200/80',
  AWAITING_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200/80',
  NON_RENEWABLE: 'bg-slate-100 text-slate-600 border-slate-300/80',
  REPLACED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  EXTENDED: 'bg-teal-50 text-teal-700 border-teal-200/80',
  DECLINED: 'bg-rose-50 text-rose-700 border-rose-200/80',
  OVERDUE: 'bg-rose-50 text-rose-700 border-rose-200/80',
  DUE: 'bg-orange-50 text-orange-700 border-orange-200/80',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  SUPERSEDED: 'bg-slate-100 text-slate-600 border-slate-200',
  ON_HOLD: 'bg-amber-50 text-amber-800 border-amber-200/80',
  IN_FORCE: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  ENDED: 'bg-slate-100 text-slate-700 border-slate-300/80',
  VOID: 'bg-slate-100 text-slate-600 border-slate-300/80',
  OPEN: 'bg-amber-50 text-amber-800 border-amber-200/80',
  RESOLVED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  DELIVERED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  ACKNOWLEDGED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  RECONCILED: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',

  NEW: 'bg-sky-50 text-sky-700 border-sky-200/80',
  ASSIGNED: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  QUALIFIED: 'bg-teal-50 text-teal-700 border-teal-200/80',
  SCHEDULED: 'bg-sky-50 text-sky-700 border-sky-200/80',
  IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200/80',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200/80',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-800 border-amber-200/80',
  UNDER_VERIFICATION: 'bg-amber-50 text-amber-800 border-amber-200/80',
  RECEIVED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  QUOTED: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  EXPIRING: 'bg-orange-50 text-orange-700 border-orange-200/80',
  DISPATCHED: 'bg-blue-50 text-blue-700 border-blue-200/80',
  MANUAL_READY: 'bg-teal-50 text-teal-700 border-teal-200/80',

  LOST: 'bg-rose-50 text-rose-700 border-rose-200/80',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200/80',
  REJECTED_BY_INSURER: 'bg-rose-50 text-rose-700 border-rose-200/80',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-300/80',
  EXPIRED: 'bg-rose-50 text-rose-700 border-rose-200/80',
  LAPSED: 'bg-rose-50 text-rose-700 border-rose-200/80',
  NOT_CONFIGURED: 'bg-amber-50 text-amber-800 border-amber-200/80',
  ERROR: 'bg-rose-50 text-rose-700 border-rose-200/80',
  URGENT: 'bg-rose-50 text-rose-700 border-rose-200/80',
  HIGH: 'bg-orange-50 text-orange-700 border-orange-200/80',
  MEDIUM: 'bg-blue-50 text-blue-700 border-blue-200/80',
  LOW: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const s = (status || 'UNKNOWN').toUpperCase();
  const cls = STATUS_STYLES[s] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-md border tracking-wide whitespace-nowrap ${cls}`}
    >
      {s.replace(/_/g, ' ')}
    </span>
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'teal' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className = '', type = 'button', ...props },
  ref,
) {
  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-blue-700 text-white border border-blue-700 hover:bg-blue-800 hover:border-blue-800 shadow-2xs',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:border-slate-400',
    teal: 'bg-teal-700 text-white border border-teal-700 hover:bg-teal-800 hover:border-teal-800 shadow-2xs',
    danger: 'bg-rose-600 text-white border border-rose-600 hover:bg-rose-700 hover:border-rose-700 shadow-2xs',
    ghost: 'bg-transparent text-slate-600 border border-transparent hover:bg-slate-100 hover:text-slate-900',
  };
  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-8 px-2.5 text-xs gap-1.5',
    md: 'h-9 px-3.5 text-xs sm:text-[13px] gap-1.5',
    lg: 'h-10 px-4 text-sm gap-2',
  };
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex items-center justify-center font-medium rounded-lg transition-colors disabled:opacity-50 disabled:pointer-events-none shrink-0 ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
});

export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumbs,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  breadcrumbs?: Array<{ label: string; href?: string }>;
}) {
  return (
    <div className="space-y-2 pb-4 border-b border-slate-200/90">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500">
          {breadcrumbs.map((bc, idx) => (
            <React.Fragment key={`${bc.label}-${idx}`}>
              {idx > 0 && <span className="text-slate-300">/</span>}
              {bc.href ? (
                <Link href={bc.href} className="hover:text-slate-900 transition-colors">
                  {bc.label}
                </Link>
              ) : (
                <span className="text-slate-700 font-medium">{bc.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-[-0.015em] text-slate-900 leading-tight">
            {title}
          </h1>
          {subtitle && <p className="text-xs sm:text-sm text-slate-500 mt-1">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  className = '',
  noPadding = false,
}: {
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  noPadding?: boolean;
}) {
  return (
    <section
      className={`bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden ${className}`}
    >
      {(title || actions) && (
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-slate-900">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

export function FilterBar({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-white border border-slate-200/90 rounded-xl p-3 sm:p-3.5 shadow-[var(--ivy-shadow-card)] ${className}`}
    >
      {children}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  accent = 'slate',
  onClick,
  active = false,
}: {
  label: string;
  value: string | number;
  hint?: string;
  accent?: 'slate' | 'blue' | 'teal' | 'amber' | 'rose' | 'emerald';
  onClick?: () => void;
  active?: boolean;
}) {
  const valueColor: Record<string, string> = {
    slate: 'text-slate-900',
    blue: 'text-blue-700',
    teal: 'text-teal-700',
    amber: 'text-amber-700',
    rose: 'text-rose-700',
    emerald: 'text-emerald-700',
  };
  const activeStyle: Record<string, string> = {
    slate: 'border-slate-400 bg-slate-50/90 ring-1 ring-slate-300',
    blue: 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-300',
    teal: 'border-teal-500 bg-teal-50/60 ring-1 ring-teal-300',
    amber: 'border-amber-500 bg-amber-50/60 ring-1 ring-amber-300',
    rose: 'border-rose-500 bg-rose-50/60 ring-1 ring-rose-300',
    emerald: 'border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-300',
  };
  const baseClass = `h-full w-full text-left flex flex-col justify-between rounded-xl border p-4 shadow-[var(--ivy-shadow-card)] transition-all ${
    active
      ? activeStyle[accent]
      : `bg-white border-slate-200/90 ${onClick ? 'hover:border-slate-300 hover:bg-slate-50/40' : ''}`
  }`;

  const content = (
    <>
      <div>
        <div className="text-xs font-medium text-slate-500">{label}</div>
        <div className={`text-xl font-semibold tracking-tight mt-1 tabular-nums ${valueColor[accent]}`}>
          {value}
        </div>
      </div>
      {hint && <div className="text-[11px] text-slate-500 mt-1.5 truncate">{hint}</div>}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
}

export function PaginationBar({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
}) {
  if (total === 0) return null;
  const safeTotalPages = Math.max(1, totalPages);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-xl px-4 py-2.5 text-xs text-slate-600 shadow-[var(--ivy-shadow-card)]">
      <div className="tabular-nums">
        Page <span className="font-semibold text-slate-900">{page}</span> of{' '}
        <span className="font-semibold text-slate-900">{safeTotalPages}</span>{' '}
        <span className="text-slate-400">({total} records)</span>
      </div>
      <div className="flex items-center gap-2">
        {onPageSizeChange && pageSize !== undefined && (
          <Select
            size="sm"
            aria-label="Rows per page"
            value={String(pageSize)}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            wrapperClassName="w-24"
          >
            <option value="25">25 / pg</option>
            <option value="50">50 / pg</option>
            <option value="100">100 / pg</option>
          </Select>
        )}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="inline-flex items-center gap-1 h-8 px-2.5 border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
            disabled={page >= safeTotalPages}
            className="inline-flex items-center gap-1 h-8 px-2.5 border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function DataTable<T extends object>({
  data,
  columns,
  emptyTitle = 'No records found',
  emptyDescription = 'Create a new record or adjust filters.',
  pageSize = 50,
}: {
  data: T[];
  columns: ColumnDef<T, any>[];
  emptyTitle?: string;
  emptyDescription?: string;
  pageSize?: number;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    initialState: { pagination: { pageSize } },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  if (data.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="space-y-3">
      {/* Desktop & Tablet Table */}
      <div className="hidden md:block bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[var(--ivy-shadow-card)]">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="bg-slate-50/90 border-b border-slate-200">
                  {hg.headers.map((header) => (
                    <th
                      key={header.id}
                      className="px-3.5 py-2.5 text-[11px] font-semibold text-slate-500 uppercase tracking-[0.05em] whitespace-nowrap"
                    >
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <ArrowUpDown className="w-3 h-3 text-slate-400" />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3.5 py-3 text-slate-700 align-middle">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Compact Record Cards */}
      <div className="md:hidden space-y-2.5">
        {table.getRowModel().rows.map((row) => {
          const cells = row.getVisibleCells();
          return (
            <div
              key={row.id}
              className="bg-white border border-slate-200/90 rounded-xl p-3.5 space-y-2 text-xs shadow-[var(--ivy-shadow-card)]"
            >
              {cells.map((cell) => {
                const headerLabel =
                  typeof cell.column.columnDef.header === 'string'
                    ? cell.column.columnDef.header
                    : cell.column.id;
                return (
                  <div key={cell.id} className="flex items-start justify-between gap-3">
                    <span className="text-slate-500 font-medium shrink-0">{headerLabel}</span>
                    <div className="text-right text-slate-800 min-w-0 break-words">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {table.getPageCount() > 1 && (
        <PaginationBar
          page={table.getState().pagination.pageIndex + 1}
          totalPages={table.getPageCount()}
          total={data.length}
          onPageChange={(next) => table.setPageIndex(next - 1)}
        />
      )}
    </div>
  );
}

export interface DynamicFieldDef {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
  section?: string;
  min?: number;
  max?: number;
}

export function DynamicFormRenderer({
  fields,
  values,
  onChange,
  readOnly = false,
}: {
  fields: DynamicFieldDef[];
  values: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
  readOnly?: boolean;
}) {
  if (!fields || fields.length === 0) {
    return (
      <div className="text-xs text-slate-500 py-4">
        No custom form fields configured for this insurance category.
      </div>
    );
  }

  const updateVal = (key: string, val: any) => {
    onChange({ ...values, [key]: val });
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
      {fields.map((f) => {
        const val = values[f.key] ?? '';
        const fieldId = `dyn-field-${f.key}`;
        const spanFull = f.type === 'textarea' || f.type === 'address' || f.type === 'multiselect';
        return (
          <div key={f.key} className={spanFull ? 'sm:col-span-2' : ''}>
            <label htmlFor={fieldId} className="block text-xs font-medium text-slate-700 mb-1">
              {f.label}
              {f.required && <span className="text-rose-600 ml-0.5">*</span>}
            </label>
            {f.type === 'select' ? (
              <Select
                id={fieldId}
                disabled={readOnly}
                value={val}
                onChange={(e) => updateVal(f.key, e.target.value)}
                size="md"
              >
                <option value="">Select...</option>
                {(f.options || []).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </Select>
            ) : f.type === 'multiselect' ? (
              <div className="flex flex-wrap gap-2 p-2.5 border border-slate-300 rounded-lg bg-white">
                {(f.options || []).map((opt) => {
                  const arr: string[] = Array.isArray(val) ? val : [];
                  const checked = arr.includes(opt);
                  return (
                    <label key={opt} className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...arr, opt]
                            : arr.filter((x) => x !== opt);
                          updateVal(f.key, next);
                        }}
                      />
                      {opt}
                    </label>
                  );
                })}
              </div>
            ) : f.type === 'textarea' || f.type === 'address' ? (
              <textarea
                id={fieldId}
                disabled={readOnly}
                value={val}
                placeholder={f.placeholder}
                onChange={(e) => updateVal(f.key, e.target.value)}
                rows={2}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 disabled:bg-slate-50"
              />
            ) : f.type === 'checkbox' || f.type === 'boolean' ? (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-1.5">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={Boolean(val)}
                  onChange={(e) => updateVal(f.key, e.target.checked)}
                />
                {f.helpText || 'Yes'}
              </label>
            ) : (() => {
              const isNumeric = f.type === 'number' || f.type === 'decimal' || f.type === 'currency';
              const minBound =
                f.min ??
                (f.key === 'membersCount' || f.key === 'travelersCount'
                  ? 1
                  : f.key === 'manufacturingYear'
                  ? 1950
                  : isNumeric
                  ? 0
                  : undefined);
              const maxBound =
                f.max ??
                (f.key === 'eldestMemberAge'
                  ? 120
                  : f.key === 'membersCount' || f.key === 'travelersCount'
                  ? 100
                  : f.key === 'ncbPercent'
                  ? 65
                  : f.key === 'manufacturingYear'
                  ? 2035
                  : undefined);
              const isRegField = f.key === 'registrationNumber';
              return (
                <input
                  id={fieldId}
                  type={
                    isNumeric
                      ? 'number'
                      : f.type === 'date'
                      ? 'date'
                      : f.type === 'email'
                      ? 'email'
                      : f.type === 'tel'
                      ? 'tel'
                      : 'text'
                  }
                  min={minBound}
                  max={maxBound}
                  step={f.type === 'decimal' || f.type === 'currency' ? '0.01' : undefined}
                  disabled={readOnly}
                  value={val}
                  placeholder={f.placeholder || (isRegField ? 'MH12AB1234' : undefined)}
                  onKeyDown={isNumeric ? preventNegativeKey : undefined}
                  onChange={(e) =>
                    updateVal(
                      f.key,
                      isNumeric
                        ? sanitizeNonNegative(e.target.value, maxBound)
                        : isRegField
                        ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
                        : e.target.value,
                    )
                  }
                  className={`w-full h-9 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 disabled:bg-slate-50 ${
                    isRegField ? 'font-mono uppercase' : ''
                  }`}
                />
              );
            })()}
            {f.helpText && f.type !== 'checkbox' && f.type !== 'boolean' && (
              <div className="text-[11px] text-slate-500 mt-0.5">{f.helpText}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-dashed border-slate-300 rounded-xl py-12 px-6 text-center">
      <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 mx-auto mb-3 flex items-center justify-center">
        <Inbox className="w-5 h-5" />
      </div>
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      {description && <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-start gap-3 text-rose-800 text-sm">
      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
      <div>
        <div className="font-semibold">Unable to load data</div>
        <div className="text-xs mt-0.5">{message}</div>
      </div>
    </div>
  );
}

export function LoadingSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 animate-pulse shadow-[var(--ivy-shadow-card)]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-8 bg-slate-100 rounded-lg" />
      ))}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const titleId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`bg-white border border-slate-200 rounded-xl shadow-2xl w-full ${maxWidth} max-h-[90dvh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
          <h2 id={titleId} className="text-base font-semibold text-slate-900 truncate pr-2">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md';
  error?: boolean;
  wrapperClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'md', error = false, className = '', wrapperClassName = '', children, ...props },
  ref,
) {
  const sizeClasses =
    size === 'sm'
      ? 'h-8 pl-2.5 pr-8 text-xs leading-tight rounded-lg'
      : 'h-9 pl-3 pr-9 text-sm leading-tight rounded-lg';

  const stateClasses = error
    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15'
    : 'border-slate-300 hover:border-slate-400 focus:border-blue-600 focus:ring-blue-500/15';

  return (
    <div className={`relative ${wrapperClassName}`}>
      <select
        ref={ref}
        data-custom-select="true"
        className={`w-full appearance-none bg-white border font-normal text-slate-900 truncate transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed ${sizeClasses} ${stateClasses} ${className}`}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="w-4 h-4 text-slate-500 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
        strokeWidth={2}
        aria-hidden="true"
      />
    </div>
  );
});

export function ExportExcelButton({
  onExport,
  label = 'Export Excel',
  disabled = false,
  className = '',
}: {
  onExport: () => Promise<void> | void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [exporting, setExporting] = useState(false);

  const handleClick = async () => {
    if (exporting || disabled) return;
    setExporting(true);
    try {
      await onExport();
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || exporting}
      className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0 ${className}`}
    >
      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
      <span>{exporting ? 'Exporting...' : label}</span>
    </button>
  );
}
