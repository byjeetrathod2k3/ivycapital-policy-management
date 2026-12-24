'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Clock,
  FileText,
  FolderOpen,
  GitCompare,
  Headphones,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { apiRequest } from '@/lib/api';
import { Permissions, PermissionCode } from '@ivy/permissions';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: PermissionCode;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'WORKSPACE',
    items: [
      { label: 'Overview', href: '/', icon: LayoutDashboard, permission: Permissions.DASHBOARD_READ },
    ],
  },
  {
    title: 'SALES',
    items: [
      { label: 'Leads', href: '/leads', icon: UserCheck, permission: Permissions.LEADS_READ },
      { label: 'Customers', href: '/customers', icon: Users, permission: Permissions.CUSTOMERS_READ },
      { label: 'Agents', href: '/agents', icon: Building2, permission: Permissions.AGENTS_READ },
    ],
  },
  {
    title: 'INSURANCE',
    items: [
      { label: 'Insurance Cases', href: '/cases', icon: Briefcase, permission: Permissions.QUOTATIONS_READ },
      { label: 'Quotations', href: '/quotations', icon: GitCompare, permission: Permissions.QUOTATIONS_READ },
      { label: 'Policies', href: '/policies', icon: FileText, permission: Permissions.POLICIES_READ },
      { label: 'Providers', href: '/providers', icon: ShieldCheck, permission: Permissions.PROVIDERS_READ },
    ],
  },
  {
    title: 'AFTER-SALES',
    items: [
      { label: 'Renewals', href: '/renewals', icon: Clock, permission: Permissions.RENEWALS_READ },
      { label: 'Claims', href: '/claims', icon: ShieldAlert, permission: Permissions.CLAIMS_READ },
    ],
  },
  {
    title: 'FINANCE',
    items: [
      { label: 'Invoices & Payments', href: '/finance', icon: Receipt, permission: Permissions.FINANCE_READ },
    ],
  },
  {
    title: 'RESOURCES',
    items: [
      { label: 'Documents', href: '/documents', icon: FolderOpen, permission: Permissions.DOCUMENTS_READ },
      { label: 'Communications', href: '/communications', icon: MessageSquare, permission: Permissions.COMMUNICATION_READ },
      { label: 'Reports', href: '/analytics', icon: BarChart3, permission: Permissions.ANALYTICS_READ },
    ],
  },
  {
    title: 'ADMINISTRATION',
    items: [
      { label: 'Control Centre', href: '/admin', icon: Settings, permission: Permissions.ADMIN_USERS },
    ],
  },
  {
    title: 'PORTALS',
    items: [
      { label: 'Partner Portal', href: '/agent-portal', icon: UserCheck, permission: Permissions.PORTAL_AGENT },
      { label: 'Customer Portal', href: '/customer-portal', icon: Users, permission: Permissions.PORTAL_CUSTOMER },
    ],
  },
];

const ROUTE_TITLES: Record<string, { group: string; label: string }> = {
  '/': { group: 'Workspace', label: 'Overview' },
  '/leads': { group: 'Sales', label: 'Leads' },
  '/customers': { group: 'Sales', label: 'Customers' },
  '/agents': { group: 'Sales', label: 'Agents' },
  '/cases': { group: 'Insurance', label: 'Insurance Cases' },
  '/quotations': { group: 'Insurance', label: 'Quotations' },
  '/policies': { group: 'Insurance', label: 'Policies' },
  '/providers': { group: 'Insurance', label: 'Providers' },
  '/renewals': { group: 'After-Sales', label: 'Renewals' },
  '/claims': { group: 'After-Sales', label: 'Claims' },
  '/finance': { group: 'Finance', label: 'Invoices & Payments' },
  '/documents': { group: 'Resources', label: 'Documents' },
  '/communications': { group: 'Resources', label: 'Communications' },
  '/analytics': { group: 'Resources', label: 'Reports' },
  '/admin': { group: 'Administration', label: 'Control Centre' },
  '/telecalling': { group: 'Operations', label: 'Telecalling Desk' },
  '/notifications': { group: 'Workspace', label: 'Notifications' },
  '/imports': { group: 'Administration', label: 'Excel Imports' },
  '/dispatches': { group: 'Operations', label: 'Dispatches' },
  '/agent-portal': { group: 'Portals', label: 'Partner Portal' },
  '/customer-portal': { group: 'Portals', label: 'Customer Portal' },
};

const SIDEBAR_STORAGE_KEY = 'ivy_sidebar_collapsed';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, organization, isLoading, can, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === '1') setCollapsed(true);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    if (pathname !== '/login' && !isLoading && !user) {
      router.replace('/login');
    }
  }, [pathname, isLoading, user, router]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const { data: searchResults } = useQuery({
    queryKey: ['global-search', debouncedSearch],
    queryFn: () => apiRequest(`/dashboard/search?q=${encodeURIComponent(debouncedSearch)}`),
    enabled: Boolean(user && debouncedSearch.length >= 2),
  });

  const { data: notifications } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<any[]>('/notifications'),
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const routeMeta = useMemo(() => {
    if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname];
    const base = '/' + (pathname.split('/')[1] || '');
    return ROUTE_TITLES[base] || { group: 'Workspace', label: 'Ivy Capital' };
  }, [pathname]);

  if (pathname === '/login') {
    return <>{children}</>;
  }

  if (isLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Loading {organization?.name || 'Ivy Capital'} Operations Workspace...
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const unreadCount = (notifications || []).filter((n) => !n.isRead).length;

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.permission || can(item.permission)),
  })).filter((g) => g.items.length > 0);

  const SidebarContent = (isMobile = false) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div
        className={`flex flex-col h-full bg-white border-r border-slate-200/90 transition-[width] duration-200 ${
          isCollapsed ? 'w-[68px]' : 'w-64'
        } shrink-0`}
      >
        <div
          className={`h-14 border-b border-slate-200/90 flex items-center shrink-0 ${
            isCollapsed ? 'px-2 justify-center' : 'px-3.5 justify-between gap-2'
          }`}
        >
          {!isCollapsed && (
            <Link href="/" className="flex items-center gap-2 min-w-0">
              <img
                src={organization?.logoUrl || '/brand/logo.png'}
                alt={organization?.name || 'Ivy Capital'}
                className="h-8 w-auto object-contain"
              />
            </Link>
          )}
          {isMobile ? (
            <button
              type="button"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition-colors shrink-0"
              onClick={() => setMobileOpen(false)}
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex items-center justify-center w-9 h-9 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
            >
              {collapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3.5 space-y-5" aria-label="Main navigation">
          {visibleGroups.map((group) => (
            <div key={group.title}>
              {!isCollapsed && (
                <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {group.title}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={isCollapsed ? item.label : undefined}
                      onClick={() => setMobileOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative h-9 flex items-center gap-2.5 px-2.5 rounded-lg text-[13px] transition-colors ${
                        isCollapsed ? 'justify-center px-0' : ''
                      } ${
                        active
                          ? 'bg-blue-50/90 text-blue-700 font-semibold'
                          : 'text-slate-700 font-medium hover:bg-slate-100/80 hover:text-slate-900'
                      }`}
                    >
                      {active && !isCollapsed && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-blue-700"
                        />
                      )}
                      <Icon
                        className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-500'}`}
                      />
                      {!isCollapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-200/90 bg-slate-50/60">
          {!isCollapsed && (
            <div className="px-1 mb-2.5">
              <div className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</div>
              <div className="text-[11px] text-slate-500 truncate">{user.roles.join(', ')}</div>
            </div>
          )}
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.push('/login');
            }}
            title="Sign out"
            className="w-full h-8 flex items-center justify-center gap-1.5 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isCollapsed && <span>Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  const hasSearchResults =
    searchResults &&
    (searchResults.cases?.length ||
      searchResults.customers?.length ||
      searchResults.leads?.length ||
      searchResults.policies?.length ||
      searchResults.assets?.length ||
      searchResults.claims?.length ||
      searchResults.invoices?.length);

  return (
    <div className="min-h-dvh flex bg-[var(--ivy-bg)] text-slate-900">
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-dvh">{SidebarContent(false)}</aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 flex h-full">{SidebarContent(true)}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-3 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-500 shrink-0 pr-2 border-r border-slate-200">
              <span>{routeMeta.group}</span>
              <span className="text-slate-300">/</span>
              <span className="font-semibold text-slate-800">{routeMeta.label}</span>
            </div>

            <div className="relative flex-1 max-w-lg">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearchQuery('');
                }}
                placeholder="Search INS-2026-..., customer, vehicle #, policy #..."
                aria-label="Global search"
                className="w-full h-9 pl-9 pr-3 text-sm bg-slate-50/90 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 transition-all"
              />
              {searchQuery.trim().length >= 2 && searchResults && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-[var(--ivy-shadow-popover)] p-2 z-50 max-h-80 overflow-y-auto text-xs space-y-2">
                  {searchResults.cases?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Insurance Cases
                      </div>
                      {searchResults.cases.map((c: any) => (
                        <Link
                          key={c.id}
                          href={`/cases/${c.id}`}
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          <span className="font-mono font-semibold text-blue-700">{c.caseNumber}</span> —{' '}
                          {c.customer?.fullName || c.category?.name} ({c.stage})
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.customers?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Customers
                      </div>
                      {searchResults.customers.map((c: any) => (
                        <Link
                          key={c.id}
                          href={`/customers/${c.id}`}
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          {c.customerCode} — {c.fullName}
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.leads?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Leads
                      </div>
                      {searchResults.leads.map((l: any) => (
                        <Link
                          key={l.id}
                          href="/leads"
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          <span className="font-mono font-semibold text-blue-700">{l.leadNumber}</span> —{' '}
                          {l.prospectName} ({l.stage})
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.policies?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Policies
                      </div>
                      {searchResults.policies.map((p: any) => (
                        <Link
                          key={p.id}
                          href="/policies"
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          {p.policyNumber} ({p.status})
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.claims?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Claims
                      </div>
                      {searchResults.claims.map((cl: any) => (
                        <Link
                          key={cl.id}
                          href="/claims"
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          {cl.claimNumber} ({cl.status})
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.invoices?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Invoices
                      </div>
                      {searchResults.invoices.map((inv: any) => (
                        <Link
                          key={inv.id}
                          href="/finance"
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          {inv.invoiceNumber} ({inv.status})
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchResults.assets?.length > 0 && (
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
                        Assets
                      </div>
                      {searchResults.assets.map((a: any) => (
                        <Link
                          key={a.id}
                          href={`/customers/${a.customerId}`}
                          onClick={() => setSearchQuery('')}
                          className="block px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-800"
                        >
                          {a.registrationNumber || a.displayName}
                        </Link>
                      ))}
                    </div>
                  )}
                  {!hasSearchResults && (
                    <div className="px-2.5 py-2 text-slate-500">No matching records.</div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {can(Permissions.TELECALLING_USE) && (
              <Link
                href="/telecalling"
                className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 transition-colors"
              >
                <Headphones className="w-3.5 h-3.5" />
                Telecalling
              </Link>
            )}
            <Link
              href="/notifications"
              className="relative min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#D61F26] text-white text-[10px] font-semibold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 lg:p-6 w-full max-w-[1600px] mx-auto min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
