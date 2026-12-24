'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, FileSpreadsheet, Plus, RotateCcw, Save, Shield, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import {
  PERMISSION_REGISTRY,
  PermissionCode,
  PermissionDefinition,
  removeWithDependents,
  resolveWithDependencies,
} from '@ivy/permissions';
import {
  DataTable,
  DynamicFieldDef,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  formatDateIST,
} from '@/components/ui/Primitives';

const MATRIX_COLUMNS: Array<{ key: string; label: string; actions: string[] }> = [
  { key: 'view', label: 'View', actions: ['view'] },
  { key: 'create', label: 'Create', actions: ['create'] },
  { key: 'edit', label: 'Edit', actions: ['edit'] },
  { key: 'archive', label: 'Archive', actions: ['archive'] },
  { key: 'approve', label: 'Approve', actions: ['approve'] },
  { key: 'export', label: 'Export / DL', actions: ['export'] },
  { key: 'special', label: 'Sensitive / Manage', actions: ['sensitive', 'manage'] },
];

export default function AdminPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'roles' | 'categories' | 'lookups' | 'automation' | 'company' | 'audit'>('roles');
  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState({
    email: '',
    fullName: '',
    password: '',
    roleCode: 'TELECALLER',
    department: 'Sales',
    designation: 'Telecaller',
  });
  const [orgForm, setOrgForm] = useState<any>(null);

  // Role Matrix State
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [draftPerms, setDraftPerms] = useState<string[]>([]);
  const [draftScope, setDraftScope] = useState<string>('ORG');
  const [draftRoleName, setDraftRoleName] = useState<string>('');
  const [permSearch, setPermSearch] = useState('');
  const [roleFeedback, setRoleFeedback] = useState<string | null>(null);
  const [newRoleOpen, setNewRoleOpen] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({
    code: '',
    name: '',
    description: '',
    recordScope: 'ORG',
    cloneFromRoleId: '',
  });

  // Dynamic Category & Form Builder State
  const [catOpen, setCatOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catForm, setCatForm] = useState({
    code: '',
    name: '',
    parentId: '',
    description: '',
    displayOrder: '0',
    requiredDocTypesText: 'KYC_ID, PAN',
    claimTypesText: 'Standard Claim',
  });
  const [catFields, setCatFields] = useState<DynamicFieldDef[]>([]);
  const [catFeedback, setCatFeedback] = useState<string | null>(null);

  // Operational Lookup State
  const [lookupForm, setLookupForm] = useState({ configGroup: 'LEAD_SOURCE', code: '', label: '' });

  const { data: users } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiRequest<any[]>('/admin/users'),
    enabled: tab === 'users',
  });
  const { data: roles } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => apiRequest<any[]>('/admin/roles'),
    enabled: tab === 'roles' || tab === 'users',
  });
  const { data: categories } = useQuery({
    queryKey: ['insurance-categories-all'],
    queryFn: () => apiRequest<any[]>('/insurance-categories?all=true'),
    enabled: tab === 'categories',
  });
  const { data: lookups } = useQuery({
    queryKey: ['admin-lookups'],
    queryFn: () => apiRequest<any[]>('/admin/operational-configs'),
    enabled: tab === 'lookups',
  });
  const { data: rules } = useQuery({
    queryKey: ['admin-rules'],
    queryFn: () => apiRequest<any[]>('/admin/automation-rules'),
    enabled: tab === 'automation',
  });
  const { data: orgData } = useQuery({
    queryKey: ['admin-org'],
    queryFn: () => apiRequest<any>('/admin/organization'),
    enabled: tab === 'company',
  });
  const { data: auditLogs } = useQuery({
    queryKey: ['admin-audit'],
    queryFn: () => apiRequest<any[]>('/admin/audit-logs'),
    enabled: tab === 'audit',
  });
  const { data: health } = useQuery({
    queryKey: ['system-health'],
    queryFn: () => apiRequest<any>('/health'),
  });

  const selectedRole = useMemo(
    () => (roles || []).find((r) => r.id === selectedRoleId) || (roles || [])[0] || null,
    [roles, selectedRoleId],
  );

  // Clear feedback only when switching to a different role
  useEffect(() => {
    setRoleFeedback(null);
  }, [selectedRole?.id]);

  // Sync checkboxes whenever selectedRole loads or updates from PostgreSQL
  useEffect(() => {
    if (!selectedRole) return;
    if (!selectedRoleId) setSelectedRoleId(selectedRole.id);
    const savedCodes = (selectedRole.rolePermissions || []).map((rp: any) => rp.permission.code);
    setDraftPerms(savedCodes);
    setDraftScope(selectedRole.recordScope || 'ORG');
    setDraftRoleName(selectedRole.name || '');
  }, [selectedRole?.id, selectedRole?.rolePermissions?.length]);

  const savedCodesForSelected = useMemo(
    () => (selectedRole?.rolePermissions || []).map((rp: any) => rp.permission.code).sort(),
    [selectedRole],
  );
  const hasUnsavedRoleChanges = useMemo(() => {
    if (!selectedRole) return false;
    const a = [...draftPerms].sort().join(',');
    const b = [...savedCodesForSelected].join(',');
    return a !== b || draftScope !== selectedRole.recordScope || draftRoleName !== selectedRole.name;
  }, [draftPerms, savedCodesForSelected, draftScope, draftRoleName, selectedRole]);

  const modulesList = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    const map = new Map<string, PermissionDefinition[]>();
    for (const p of PERMISSION_REGISTRY) {
      if (
        q &&
        !p.module.toLowerCase().includes(q) &&
        !p.label.toLowerCase().includes(q) &&
        !p.code.toLowerCase().includes(q)
      ) {
        continue;
      }
      const list = map.get(p.module) || [];
      list.push(p);
      map.set(p.module, list);
    }
    return Array.from(map.entries());
  }, [permSearch]);

  const togglePermission = (code: PermissionCode, checked: boolean) => {
    if (selectedRole?.code === 'SUPER_ADMIN' && ['admin:users', 'admin:roles', 'admin:settings'].includes(code) && !checked) {
      return;
    }
    setDraftPerms((prev) =>
      checked ? resolveWithDependencies([...prev, code]) : removeWithDependents(prev, code),
    );
  };

  const toggleModuleAll = (perms: PermissionDefinition[], checked: boolean) => {
    const codes = perms.map((p) => p.code);
    setDraftPerms((prev) => {
      if (checked) {
        return resolveWithDependencies([...prev, ...codes]);
      }
      let next = [...prev];
      for (const c of codes) {
        if (selectedRole?.code === 'SUPER_ADMIN' && ['admin:users', 'admin:roles', 'admin:settings'].includes(c)) {
          continue;
        }
        next = removeWithDependents(next, c);
      }
      return next;
    });
  };

  const saveRoleMut = useMutation({
    mutationFn: () =>
      apiRequest(`/admin/roles/${selectedRole.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: draftRoleName,
          recordScope: draftScope,
          permissionCodes: draftPerms,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-roles'] });
      qc.invalidateQueries({ queryKey: ['auth', 'me'] });
      setRoleFeedback('Role permissions saved and enforced immediately.');
    },
    onError: (err: any) => setRoleFeedback(err?.message || 'Failed to save role permissions'),
  });

  const createRoleMut = useMutation({
    mutationFn: () =>
      apiRequest<any>('/admin/roles', {
        method: 'POST',
        body: JSON.stringify({
          ...newRoleForm,
          cloneFromRoleId: newRoleForm.cloneFromRoleId || undefined,
        }),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['admin-roles'] });
      setSelectedRoleId(created.id);
      setNewRoleOpen(false);
      setNewRoleForm({ code: '', name: '', description: '', recordScope: 'ORG', cloneFromRoleId: '' });
    },
  });

  const createUserMut = useMutation({
    mutationFn: () => apiRequest('/admin/users', { method: 'POST', body: JSON.stringify(userForm) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      setUserOpen(false);
    },
  });

  const revokeSessionsMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/admin/users/${id}/revoke-sessions`, { method: 'POST' }),
  });

  const saveCatMut = useMutation({
    mutationFn: () => {
      const payload = {
        code: catForm.code,
        name: catForm.name,
        parentId: catForm.parentId || null,
        description: catForm.description,
        displayOrder: Number(catForm.displayOrder || 0),
        fieldSchema: catFields,
        requiredDocTypes: catForm.requiredDocTypesText
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        claimTypes: catForm.claimTypesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingCatId) {
        return apiRequest(`/insurance-categories/${editingCatId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/insurance-categories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['insurance-categories-all'] });
      qc.invalidateQueries({ queryKey: ['insurance-categories'] });
      setCatOpen(false);
      setCatFeedback('Insurance category & dynamic form configuration saved.');
    },
  });

  const toggleCatActiveMut = useMutation({
    mutationFn: ({ id, isEnabled }: { id: string; isEnabled: boolean }) =>
      apiRequest(`/insurance-categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['insurance-categories-all'] });
      qc.invalidateQueries({ queryKey: ['insurance-categories'] });
    },
  });

  const createLookupMut = useMutation({
    mutationFn: () =>
      apiRequest('/admin/operational-configs', {
        method: 'POST',
        body: JSON.stringify(lookupForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-lookups'] });
      setLookupForm({ ...lookupForm, code: '', label: '' });
    },
  });

  const toggleRuleMut = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiRequest(`/admin/automation-rules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-rules'] }),
  });

  const saveOrgMut = useMutation({
    mutationFn: () =>
      apiRequest('/admin/organization', { method: 'PATCH', body: JSON.stringify(orgForm) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-org'] }),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Administration & Control Centre"
        subtitle={`RBAC permission matrix, dynamic insurance categories & form builder, operational configs, users, branding & audit (${health?.database || 'connected'})`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/imports"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel Migration
            </Link>
            {tab === 'users' && (
              <button
                type="button"
                onClick={() => setUserOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Create User
              </button>
            )}
            {tab === 'roles' && (
              <button
                type="button"
                onClick={() => setNewRoleOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Plus className="w-3.5 h-3.5" />
                New / Clone Role
              </button>
            )}
            {tab === 'categories' && (
              <button
                type="button"
                onClick={() => {
                  setEditingCatId(null);
                  setCatForm({
                    code: '',
                    name: '',
                    parentId: '',
                    description: '',
                    displayOrder: '0',
                    requiredDocTypesText: 'KYC_ID, PAN',
                    claimTypesText: 'Standard Claim',
                  });
                  setCatFields([
                    { key: 'sumInsured', label: 'Sum Insured (INR)', type: 'currency', required: true },
                  ]);
                  setCatOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Plus className="w-3.5 h-3.5" />
                New Insurance Category
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {[
          { key: 'roles', label: 'Roles & Permission Matrix' },
          { key: 'categories', label: 'Insurance Categories & Forms' },
          { key: 'users', label: 'Users & Sessions' },
          { key: 'lookups', label: 'Operational Lookups' },
          { key: 'automation', label: 'Workflow Rules' },
          { key: 'company', label: 'Organization & Branding' },
          { key: 'audit', label: 'Audit Logs' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as any)}
            className={`px-3 py-1.5 text-xs font-medium rounded border ${
              tab === t.key
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: ROLE PERMISSION CHECKBOX MATRIX */}
      {tab === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-3 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
              System & Custom Roles ({roles?.length || 0})
            </div>
            <div className="divide-y divide-slate-100 max-h-[650px] overflow-y-auto">
              {(roles || []).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoleId(r.id)}
                  className={`w-full text-left px-3.5 py-2.5 text-xs hover:bg-slate-50 transition-colors ${
                    selectedRole?.id === r.id ? 'bg-blue-50 border-l-4 border-l-blue-700' : ''
                  }`}
                >
                  <div className="font-semibold text-slate-900 flex items-center justify-between">
                    <span>{r.name}</span>
                    {r.isProtected && <Shield className="w-3.5 h-3.5 text-amber-600" />}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                    {r.rolePermissions?.length || 0} perms • Scope: {r.recordScope}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-9 bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 space-y-4">
            {selectedRole && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      aria-label="Role name"
                      value={draftRoleName}
                      onChange={(e) => setDraftRoleName(e.target.value)}
                      className="text-sm font-semibold text-slate-900 px-2.5 py-1 border border-slate-300 rounded-lg"
                    />
                    <Select
                      aria-label="Record scope"
                      value={draftScope}
                      onChange={(e) => setDraftScope(e.target.value)}
                      size="sm"
                      wrapperClassName="w-48"
                    >
                      <option value="OWN">Scope: Own Records</option>
                      <option value="ASSIGNED">Scope: Assigned Records</option>
                      <option value="TEAM">Scope: Team</option>
                      <option value="BRANCH">Scope: Branch</option>
                      <option value="ORG">Scope: Organization</option>
                      <option value="PLATFORM">Scope: Platform</option>
                    </Select>
                    <span className="text-xs font-mono text-slate-500">
                      {draftPerms.length} / {PERMISSION_REGISTRY.length} selected
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftPerms(PERMISSION_REGISTRY.map((p) => p.code))
                      }
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPerms(
                          selectedRole.code === 'SUPER_ADMIN'
                            ? ['admin:users', 'admin:roles', 'admin:settings']
                            : [],
                        );
                      }}
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      Clear All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewRoleForm({
                          code: `${selectedRole.code}_CLONE`,
                          name: `${selectedRole.name} (Copy)`,
                          description: selectedRole.description || '',
                          recordScope: selectedRole.recordScope || 'ORG',
                          cloneFromRoleId: selectedRole.id,
                        });
                        setNewRoleOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Copy className="w-3 h-3" />
                      Clone
                    </button>
                  </div>
                </div>

                {roleFeedback && (
                  <div className="p-2.5 text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded">
                    {roleFeedback}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <input
                    type="search"
                    value={permSearch}
                    onChange={(e) => setPermSearch(e.target.value)}
                    placeholder="Filter permissions by module, label, or code..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg max-w-sm w-full"
                  />
                  {hasUnsavedRoleChanges && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDraftPerms(savedCodesForSelected);
                          setDraftScope(selectedRole.recordScope);
                          setDraftRoleName(selectedRole.name);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={() => saveRoleMut.mutate()}
                        disabled={saveRoleMut.isPending}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saveRoleMut.isPending ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Permission Matrix Table */}
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5 font-semibold text-slate-700">Module</th>
                        {MATRIX_COLUMNS.map((col) => (
                          <th key={col.key} className="p-2.5 font-semibold text-slate-700">
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {modulesList.map(([modName, perms]) => {
                        const modCodes = perms.map((p) => p.code);
                        const selectedInMod = modCodes.filter((c) => draftPerms.includes(c));
                        const allModChecked = selectedInMod.length === modCodes.length && modCodes.length > 0;
                        const someModChecked = selectedInMod.length > 0 && !allModChecked;

                        return (
                          <tr key={modName} className="hover:bg-slate-50/70">
                            <td className="p-2.5 font-semibold text-slate-900 whitespace-nowrap">
                              <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={allModChecked}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someModChecked;
                                  }}
                                  onChange={(e) => toggleModuleAll(perms, e.target.checked)}
                                />
                                <span>{modName}</span>
                              </label>
                            </td>
                            {MATRIX_COLUMNS.map((col) => {
                              const cellPerms = perms.filter((p) => col.actions.includes(p.action));
                              return (
                                <td key={col.key} className="p-2.5 align-top">
                                  {cellPerms.length === 0 ? (
                                    <span className="text-slate-300">—</span>
                                  ) : (
                                    <div className="space-y-1">
                                      {cellPerms.map((p) => {
                                        const isChecked = draftPerms.includes(p.code);
                                        const isProtectedLocked =
                                          selectedRole.code === 'SUPER_ADMIN' &&
                                          ['admin:users', 'admin:roles', 'admin:settings'].includes(p.code);
                                        return (
                                          <label
                                            key={p.code}
                                            title={`${p.description}${
                                              p.dependsOn.length ? ` (Requires: ${p.dependsOn.join(', ')})` : ''
                                            }`}
                                            className="flex items-center gap-1.5 cursor-pointer"
                                          >
                                            <input
                                              type="checkbox"
                                              checked={isChecked}
                                              disabled={isProtectedLocked}
                                              onChange={(e) =>
                                                togglePermission(p.code, e.target.checked)
                                              }
                                            />
                                            <span
                                              className={
                                                p.isSensitive ? 'text-amber-800 font-medium' : 'text-slate-700'
                                              }
                                            >
                                              {p.label}
                                            </span>
                                          </label>
                                        );
                                      })}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DYNAMIC INSURANCE CATEGORY & FORM BUILDER */}
      {tab === 'categories' && (
        <div className="space-y-4">
          {catFeedback && (
            <div className="p-2.5 text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded">
              {catFeedback}
            </div>
          )}
          <DataTable
            data={categories || []}
            columns={[
              {
                accessorKey: 'code',
                header: 'Code',
                cell: ({ row }) => (
                  <span className="font-mono font-semibold">{row.original.code}</span>
                ),
              },
              {
                accessorKey: 'name',
                header: 'Category Name',
                cell: ({ row }) => (
                  <div>
                    <div className="font-medium text-slate-900">{row.original.name}</div>
                    {row.original.parent && (
                      <div className="text-[11px] text-slate-500">
                        Parent: {row.original.parent.name}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                id: 'fields',
                header: 'Form Fields',
                cell: ({ row }) => (
                  <span className="font-mono text-xs">
                    {Array.isArray(row.original.fieldSchema) ? row.original.fieldSchema.length : 0}{' '}
                    fields (v{row.original.version})
                  </span>
                ),
              },
              {
                id: 'docs',
                header: 'Required Docs',
                cell: ({ row }) => (
                  <span className="text-xs">
                    {Array.isArray(row.original.requiredDocTypes)
                      ? row.original.requiredDocTypes.join(', ')
                      : '—'}
                  </span>
                ),
              },
              {
                accessorKey: 'isEnabled',
                header: 'Status',
                cell: ({ row }) => (
                  <button
                    type="button"
                    onClick={() =>
                      toggleCatActiveMut.mutate({
                        id: row.original.id,
                        isEnabled: !row.original.isEnabled,
                      })
                    }
                  >
                    <StatusBadge status={row.original.isEnabled ? 'ACTIVE' : 'CANCELLED'} />
                  </button>
                ),
              },
              {
                id: 'edit',
                header: 'Configure Form',
                cell: ({ row }) => (
                  <button
                    type="button"
                    onClick={() => {
                      const c = row.original;
                      setEditingCatId(c.id);
                      setCatForm({
                        code: c.code,
                        name: c.name,
                        parentId: c.parentId || '',
                        description: c.description || '',
                        displayOrder: String(c.displayOrder || 0),
                        requiredDocTypesText: Array.isArray(c.requiredDocTypes)
                          ? c.requiredDocTypes.join(', ')
                          : '',
                        claimTypesText: Array.isArray(c.claimTypes)
                          ? c.claimTypes.join(', ')
                          : '',
                      });
                      setCatFields(Array.isArray(c.fieldSchema) ? c.fieldSchema : []);
                      setCatOpen(true);
                    }}
                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Edit Fields
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* TAB 3: USERS & SESSIONS */}
      {tab === 'users' && (
        <DataTable
          data={users || []}
          columns={[
            { accessorKey: 'fullName', header: 'Name' },
            { accessorKey: 'email', header: 'Email' },
            {
              id: 'role',
              header: 'Roles',
              cell: ({ row }) =>
                (row.original.userRoles || []).map((ur: any) => ur.role?.name).join(', '),
            },
            {
              id: 'emp',
              header: 'Employee Code',
              cell: ({ row }) => row.original.employee?.employeeCode || 'External',
            },
            {
              accessorKey: 'isActive',
              header: 'Status',
              cell: ({ row }) => (
                <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'CANCELLED'} />
              ),
            },
            {
              id: 'actions',
              header: 'Sessions',
              cell: ({ row }) => (
                <button
                  type="button"
                  onClick={() => revokeSessionsMut.mutate(row.original.id)}
                  className="px-2 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Revoke Sessions
                </button>
              ),
            },
          ]}
        />
      )}

      {/* TAB 4: OPERATIONAL LOOKUPS */}
      {tab === 'lookups' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-4 flex flex-col sm:flex-row gap-2.5 items-end text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Config Group</label>
              <Select
                value={lookupForm.configGroup}
                onChange={(e) => setLookupForm({ ...lookupForm, configGroup: e.target.value })}
                size="md"
              >
                <option value="LEAD_SOURCE">Lead Sources</option>
                <option value="PAYMENT_MODE">Payment Modes</option>
                <option value="TASK_PRIORITY">Task Priorities</option>
                <option value="FOLLOWUP_TYPE">Follow-up Types</option>
              </Select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Code</label>
              <input
                value={lookupForm.code}
                onChange={(e) => setLookupForm({ ...lookupForm, code: e.target.value.toUpperCase() })}
                placeholder="PARTNER_REF"
                className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="flex-1">
              <label className="block font-medium text-slate-700 mb-1">Display Label</label>
              <input
                value={lookupForm.label}
                onChange={(e) => setLookupForm({ ...lookupForm, label: e.target.value })}
                placeholder="Partner Referral"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="button"
              disabled={!lookupForm.code || !lookupForm.label || createLookupMut.isPending}
              onClick={() => createLookupMut.mutate()}
              className="px-4 py-2 bg-blue-700 text-white rounded-lg font-medium"
            >
              Add Option
            </button>
          </div>
          <DataTable
            data={lookups || []}
            columns={[
              { accessorKey: 'configGroup', header: 'Group' },
              { accessorKey: 'code', header: 'Code' },
              { accessorKey: 'label', header: 'Label' },
              {
                accessorKey: 'isActive',
                header: 'Status',
                cell: ({ row }) => (
                  <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'CANCELLED'} />
                ),
              },
            ]}
          />
        </div>
      )}

      {/* TAB 5: AUTOMATION */}
      {tab === 'automation' && rules && (
        <DataTable
          data={rules}
          columns={[
            { accessorKey: 'name', header: 'Rule Name' },
            { accessorKey: 'triggerEvent', header: 'Trigger Event' },
            {
              accessorKey: 'isActive',
              header: 'Status',
              cell: ({ row }) => (
                <button
                  type="button"
                  onClick={() =>
                    toggleRuleMut.mutate({ id: row.original.id, isActive: !row.original.isActive })
                  }
                >
                  <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'CANCELLED'} />
                </button>
              ),
            },
          ]}
        />
      )}

      {/* TAB 6: COMPANY & BRANDING */}
      {tab === 'company' && orgData?.organization && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[var(--ivy-shadow-card)] p-5 max-w-2xl space-y-3 text-sm">
          <div className="flex items-center gap-4 pb-3 border-b border-slate-200">
            <img src={orgData.organization.logoUrl || '/brand/logo.png'} alt="Ivy Capital" className="h-12 w-auto" />
            <div>
              <div className="font-semibold text-slate-900">{orgData.organization.name}</div>
              <div className="text-xs text-slate-500">{orgData.organization.tagline}</div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
              <input
                defaultValue={orgData.organization.name}
                onChange={(e) => setOrgForm({ ...(orgForm || {}), name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tagline</label>
              <input
                defaultValue={orgData.organization.tagline}
                onChange={(e) => setOrgForm({ ...(orgForm || {}), tagline: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
              <input
                defaultValue={orgData.organization.gstin || ''}
                onChange={(e) => setOrgForm({ ...(orgForm || {}), gstin: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Operations Email</label>
              <input
                defaultValue={orgData.organization.email || ''}
                onChange={(e) => setOrgForm({ ...(orgForm || {}), email: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => saveOrgMut.mutate()}
            className="px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Save Company Settings
          </button>
        </div>
      )}

      {/* TAB 7: AUDIT LOGS */}
      {tab === 'audit' && auditLogs && (
        <DataTable
          data={auditLogs}
          emptyTitle="No audit events recorded"
          columns={[
            {
              accessorKey: 'createdAt',
              header: 'Timestamp',
              cell: ({ row }) => formatDateIST(row.original.createdAt),
            },
            {
              id: 'actor',
              header: 'Actor',
              cell: ({ row }) => row.original.actor?.email || 'SYSTEM',
            },
            { accessorKey: 'action', header: 'Action' },
            { accessorKey: 'entityType', header: 'Entity' },
            {
              accessorKey: 'outcome',
              header: 'Outcome',
              cell: ({ row }) => <StatusBadge status={row.original.outcome} />,
            },
          ]}
        />
      )}

      {/* Create / Clone Role Modal */}
      <Modal open={newRoleOpen} onClose={() => setNewRoleOpen(false)} title="Create or Clone Role">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role Code *</label>
            <input
              value={newRoleForm.code}
              onChange={(e) => setNewRoleForm({ ...newRoleForm, code: e.target.value.toUpperCase() })}
              placeholder="SENIOR_UNDERWRITER"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role Name *</label>
            <input
              value={newRoleForm.name}
              onChange={(e) => setNewRoleForm({ ...newRoleForm, name: e.target.value })}
              placeholder="Senior Underwriter"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Clone Permissions From</label>
            <Select
              value={newRoleForm.cloneFromRoleId}
              onChange={(e) => setNewRoleForm({ ...newRoleForm, cloneFromRoleId: e.target.value })}
              size="md"
            >
              <option value="">Start with empty permissions</option>
              {(roles || []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.rolePermissions?.length || 0} permissions)
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setNewRoleOpen(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!newRoleForm.code || !newRoleForm.name || createRoleMut.isPending}
            onClick={() => createRoleMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Create Role
          </button>
        </div>
      </Modal>

      {/* Dynamic Insurance Category & Form Builder Modal */}
      <Modal
        open={catOpen}
        onClose={() => setCatOpen(false)}
        title={editingCatId ? `Configure ${catForm.name}` : 'Create Dynamic Insurance Category'}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Code *</label>
              <input
                disabled={Boolean(editingCatId)}
                value={catForm.code}
                onChange={(e) => setCatForm({ ...catForm, code: e.target.value.toUpperCase() })}
                placeholder="CYBER_INSURANCE"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category Name *</label>
              <input
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                placeholder="Cyber Liability Insurance"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Parent Category</label>
              <Select
                value={catForm.parentId}
                onChange={(e) => setCatForm({ ...catForm, parentId: e.target.value })}
                size="md"
              >
                <option value="">Top-Level Category</option>
                {(categories || [])
                  .filter((c) => c.id !== editingCatId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Required Document Types (comma-separated)
              </label>
              <input
                value={catForm.requiredDocTypesText}
                onChange={(e) => setCatForm({ ...catForm, requiredDocTypesText: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Claim Types (comma-separated)
              </label>
              <input
                value={catForm.claimTypesText}
                onChange={(e) => setCatForm({ ...catForm, claimTypesText: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
              />
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-600">
                Dynamic Form Fields ({catFields.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setCatFields([
                    ...catFields,
                    {
                      key: `field_${catFields.length + 1}`,
                      label: 'New Field',
                      type: 'text',
                      required: false,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Plus className="w-3 h-3" />
                Add Field
              </button>
            </div>

            {catFields.map((f, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded text-xs items-center"
              >
                <input
                  value={f.key}
                  onChange={(e) => {
                    const copy = [...catFields];
                    copy[idx] = { ...f, key: e.target.value };
                    setCatFields(copy);
                  }}
                  placeholder="fieldKey"
                  className="sm:col-span-3 px-2 py-1.5 border border-slate-300 rounded-lg font-mono bg-white"
                />
                <input
                  value={f.label}
                  onChange={(e) => {
                    const copy = [...catFields];
                    copy[idx] = { ...f, label: e.target.value };
                    setCatFields(copy);
                  }}
                  placeholder="Field Label"
                  className="sm:col-span-4 px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
                <Select
                  value={f.type}
                  onChange={(e) => {
                    const copy = [...catFields];
                    copy[idx] = { ...f, type: e.target.value };
                    setCatFields(copy);
                  }}
                  size="sm"
                  wrapperClassName="sm:col-span-2"
                >
                  <option value="text">Text</option>
                  <option value="textarea">Multiline</option>
                  <option value="number">Number</option>
                  <option value="currency">Currency</option>
                  <option value="date">Date</option>
                  <option value="select">Dropdown</option>
                  <option value="multiselect">Multi-select</option>
                  <option value="checkbox">Checkbox</option>
                  <option value="tel">Phone</option>
                  <option value="email">Email</option>
                  <option value="address">Address</option>
                </Select>
                <label className="sm:col-span-2 inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={Boolean(f.required)}
                    onChange={(e) => {
                      const copy = [...catFields];
                      copy[idx] = { ...f, required: e.target.checked };
                      setCatFields(copy);
                    }}
                  />
                  Required
                </label>
                <button
                  type="button"
                  aria-label="Remove field"
                  onClick={() => setCatFields(catFields.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 text-rose-600 hover:text-rose-800 flex justify-end"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setCatOpen(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!catForm.code || !catForm.name || saveCatMut.isPending}
            onClick={() => saveCatMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Save Category & Form
          </button>
        </div>
      </Modal>

      {/* Create User Modal */}
      <Modal open={userOpen} onClose={() => setUserOpen(false)} title="Create User / Employee">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
            <input
              value={userForm.fullName}
              onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
            <input
              type="email"
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 8) *</label>
            <input
              type="password"
              value={userForm.password}
              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role *</label>
            <Select
              value={userForm.roleCode}
              onChange={(e) => setUserForm({ ...userForm, roleCode: e.target.value })}
              size="md"
            >
              {(roles || []).map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={() => setUserOpen(false)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg">
            Cancel
          </button>
          <button
            type="button"
            disabled={!userForm.email || !userForm.fullName || userForm.password.length < 8 || createUserMut.isPending}
            onClick={() => createUserMut.mutate()}
            className="px-4 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-lg"
          >
            Create User
          </button>
        </div>
      </Modal>
    </div>
  );
}
