import { RoleCode } from '@ivy/contracts';

export const Permissions = {
  DASHBOARD_READ: 'dashboard:read',
  WORK_QUEUE_READ: 'work_queue:read',
  WORK_QUEUE_MANAGE: 'work_queue:manage',

  LEADS_READ: 'leads:read',
  LEADS_CREATE: 'leads:create',
  LEADS_UPDATE: 'leads:update',
  LEADS_ASSIGN: 'leads:assign',
  LEADS_CONVERT: 'leads:convert',
  LEADS_IMPORT: 'leads:import',

  CUSTOMERS_READ: 'customers:read',
  CUSTOMERS_CREATE: 'customers:create',
  CUSTOMERS_UPDATE: 'customers:update',
  CUSTOMERS_MERGE: 'customers:merge',
  CUSTOMERS_PII_UNMASK: 'customers:pii_unmask',

  AGENTS_READ: 'agents:read',
  AGENTS_MANAGE: 'agents:manage',
  AGENTS_COMMISSIONS: 'agents:commissions',

  TELECALLING_USE: 'telecalling:use',

  DOCUMENTS_READ: 'documents:read',
  DOCUMENTS_UPLOAD: 'documents:upload',
  DOCUMENTS_VERIFY: 'documents:verify',
  DOCUMENTS_DOWNLOAD: 'documents:download',

  PROVIDERS_READ: 'providers:read',
  PROVIDERS_MANAGE: 'providers:manage',
  PROVIDERS_CREDENTIALS_REVEAL: 'providers:credentials_reveal',
  SUBMISSIONS_MANAGE: 'submissions:manage',

  QUOTATIONS_READ: 'quotations:read',
  QUOTATIONS_MANAGE: 'quotations:manage',
  CASES_ACTIVITY_READ: 'cases:activity_read',

  POLICIES_READ: 'policies:read',
  POLICIES_MANAGE: 'policies:manage',
  POLICIES_DISPATCH: 'policies:dispatch',

  RENEWALS_READ: 'renewals:read',
  RENEWALS_MANAGE: 'renewals:manage',

  CLAIMS_READ: 'claims:read',
  CLAIMS_CREATE: 'claims:create',
  CLAIMS_MANAGE: 'claims:manage',

  FINANCE_READ: 'finance:read',
  FINANCE_CREATE: 'finance:create',
  FINANCE_APPROVE: 'finance:approve',
  FINANCE_EXPORT: 'finance:export',

  COMMUNICATION_READ: 'communication:read',
  COMMUNICATION_SEND: 'communication:send',

  ANALYTICS_READ: 'analytics:read',
  ANALYTICS_EXPORT: 'analytics:export',

  ADMIN_USERS: 'admin:users',
  ADMIN_ROLES: 'admin:roles',
  ADMIN_SETTINGS: 'admin:settings',
  ADMIN_AUTOMATION: 'admin:automation',
  ADMIN_AUDIT_READ: 'admin:audit_read',
  ADMIN_HEALTH: 'admin:health',

  PORTAL_AGENT: 'portal:agent',
  PORTAL_CUSTOMER: 'portal:customer',
} as const;

export type PermissionCode = (typeof Permissions)[keyof typeof Permissions];

export type MatrixAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'archive'
  | 'approve'
  | 'export'
  | 'sensitive'
  | 'manage';

export interface PermissionDefinition {
  code: PermissionCode;
  module: string;
  action: MatrixAction;
  label: string;
  description: string;
  dependsOn: PermissionCode[];
  isSensitive?: boolean;
  isProtected?: boolean;
}

export const PERMISSION_REGISTRY: PermissionDefinition[] = [
  { code: Permissions.DASHBOARD_READ, module: 'Workspace', action: 'view', label: 'View Dashboard', description: 'Access main operational dashboard', dependsOn: [] },
  { code: Permissions.WORK_QUEUE_READ, module: 'Workspace', action: 'view', label: 'View Work Queue', description: 'View assigned tasks and calendar', dependsOn: [] },
  { code: Permissions.WORK_QUEUE_MANAGE, module: 'Workspace', action: 'edit', label: 'Manage Team Tasks', description: 'Create, reassign, and escalate work tasks', dependsOn: [Permissions.WORK_QUEUE_READ] },

  { code: Permissions.LEADS_READ, module: 'Leads', action: 'view', label: 'View Leads', description: 'View leads & sales pipeline', dependsOn: [] },
  { code: Permissions.LEADS_CREATE, module: 'Leads', action: 'create', label: 'Create Leads', description: 'Register new enquiries and leads', dependsOn: [Permissions.LEADS_READ] },
  { code: Permissions.LEADS_UPDATE, module: 'Leads', action: 'edit', label: 'Edit Leads', description: 'Update lead stages and details', dependsOn: [Permissions.LEADS_READ] },
  { code: Permissions.LEADS_ASSIGN, module: 'Leads', action: 'approve', label: 'Assign Leads', description: 'Assign or reassign leads to employees', dependsOn: [Permissions.LEADS_READ] },
  { code: Permissions.LEADS_CONVERT, module: 'Leads', action: 'manage', label: 'Convert Leads', description: 'Convert leads to customers and cases', dependsOn: [Permissions.LEADS_READ, Permissions.CUSTOMERS_CREATE] },
  { code: Permissions.LEADS_IMPORT, module: 'Leads', action: 'export', label: 'Excel Import', description: 'Import 33-column Excel workbooks', dependsOn: [Permissions.LEADS_CREATE] },

  { code: Permissions.CUSTOMERS_READ, module: 'Customers', action: 'view', label: 'View Customers', description: 'View Customer 360 profiles', dependsOn: [] },
  { code: Permissions.CUSTOMERS_CREATE, module: 'Customers', action: 'create', label: 'Create Customers', description: 'Create customer profiles and assets', dependsOn: [Permissions.CUSTOMERS_READ] },
  { code: Permissions.CUSTOMERS_UPDATE, module: 'Customers', action: 'edit', label: 'Edit Customers', description: 'Update customer profiles and assets', dependsOn: [Permissions.CUSTOMERS_READ] },
  { code: Permissions.CUSTOMERS_MERGE, module: 'Customers', action: 'archive', label: 'Merge Duplicates', description: 'Controlled duplicate customer merge', dependsOn: [Permissions.CUSTOMERS_READ, Permissions.CUSTOMERS_UPDATE], isSensitive: true },
  { code: Permissions.CUSTOMERS_PII_UNMASK, module: 'Customers', action: 'sensitive', label: 'Unmask PAN / DOB', description: 'Reveal encrypted PAN & DOB (audited)', dependsOn: [Permissions.CUSTOMERS_READ], isSensitive: true },

  { code: Permissions.AGENTS_READ, module: 'Agents', action: 'view', label: 'View Referral Agents', description: 'View referral agent directory', dependsOn: [] },
  { code: Permissions.AGENTS_MANAGE, module: 'Agents', action: 'edit', label: 'Manage Agents', description: 'Register and update referral agents', dependsOn: [Permissions.AGENTS_READ] },
  { code: Permissions.AGENTS_COMMISSIONS, module: 'Agents', action: 'approve', label: 'Manage Commissions', description: 'View and process agent commissions', dependsOn: [Permissions.AGENTS_READ], isSensitive: true },

  { code: Permissions.TELECALLING_USE, module: 'Telecalling', action: 'edit', label: 'Telecalling Desk', description: 'Use telecalling workspace & log calls', dependsOn: [Permissions.LEADS_READ] },

  { code: Permissions.DOCUMENTS_READ, module: 'Documents', action: 'view', label: 'View Documents', description: 'View document metadata & checklists', dependsOn: [] },
  { code: Permissions.DOCUMENTS_UPLOAD, module: 'Documents', action: 'create', label: 'Upload Documents', description: 'Upload files to PostgreSQL vault', dependsOn: [Permissions.DOCUMENTS_READ] },
  { code: Permissions.DOCUMENTS_VERIFY, module: 'Documents', action: 'approve', label: 'Verify Documents', description: 'Verify or reject submitted documents', dependsOn: [Permissions.DOCUMENTS_READ] },
  { code: Permissions.DOCUMENTS_DOWNLOAD, module: 'Documents', action: 'export', label: 'Download Documents', description: 'Download document binaries', dependsOn: [Permissions.DOCUMENTS_READ] },

  { code: Permissions.PROVIDERS_READ, module: 'Providers', action: 'view', label: 'View Providers', description: 'View insurance provider hub', dependsOn: [] },
  { code: Permissions.PROVIDERS_MANAGE, module: 'Providers', action: 'edit', label: 'Configure Providers', description: 'Create/edit providers & store credentials', dependsOn: [Permissions.PROVIDERS_READ] },
  { code: Permissions.PROVIDERS_CREDENTIALS_REVEAL, module: 'Providers', action: 'sensitive', label: 'Reveal Portal Credentials', description: 'Decrypt insurer credentials with re-auth', dependsOn: [Permissions.PROVIDERS_READ], isSensitive: true },
  { code: Permissions.SUBMISSIONS_MANAGE, module: 'Providers', action: 'create', label: 'Manage Submissions', description: 'Submit cases to insurance providers', dependsOn: [Permissions.PROVIDERS_READ] },

  { code: Permissions.QUOTATIONS_READ, module: 'Quotations', action: 'view', label: 'View Quotations & Cases', description: 'View insurance cases and quotations', dependsOn: [] },
  { code: Permissions.QUOTATIONS_MANAGE, module: 'Quotations', action: 'create', label: 'Manage Quotations & Cases', description: 'Create/revise quotes & record acceptance', dependsOn: [Permissions.QUOTATIONS_READ] },
  { code: Permissions.CASES_ACTIVITY_READ, module: 'Quotations', action: 'sensitive', label: 'View Activity History', description: 'View case activity history & lifecycle timeline', dependsOn: [Permissions.QUOTATIONS_READ], isSensitive: true },

  { code: Permissions.POLICIES_READ, module: 'Policies', action: 'view', label: 'View Policies', description: 'View issued policies and endorsements', dependsOn: [] },
  { code: Permissions.POLICIES_MANAGE, module: 'Policies', action: 'create', label: 'Manage Policies', description: 'Record insurer-issued policies & endorsements', dependsOn: [Permissions.POLICIES_READ] },
  { code: Permissions.POLICIES_DISPATCH, module: 'Policies', action: 'edit', label: 'Policy Dispatch', description: 'Record courier & digital policy delivery', dependsOn: [Permissions.POLICIES_READ] },

  { code: Permissions.RENEWALS_READ, module: 'Renewals', action: 'view', label: 'View Renewals', description: 'View 45-day renewal schedules', dependsOn: [] },
  { code: Permissions.RENEWALS_MANAGE, module: 'Renewals', action: 'edit', label: 'Process Renewals', description: 'Execute milestones & complete renewals', dependsOn: [Permissions.RENEWALS_READ] },

  { code: Permissions.CLAIMS_READ, module: 'Claims', action: 'view', label: 'View Claims', description: 'View claim cases & status history', dependsOn: [] },
  { code: Permissions.CLAIMS_CREATE, module: 'Claims', action: 'create', label: 'Register Claims', description: 'Register claims with incident-date check', dependsOn: [Permissions.CLAIMS_READ] },
  { code: Permissions.CLAIMS_MANAGE, module: 'Claims', action: 'approve', label: 'Manage Claim Decisions', description: 'Record insurer decisions & settlements', dependsOn: [Permissions.CLAIMS_READ] },

  { code: Permissions.FINANCE_READ, module: 'Finance', action: 'view', label: 'View Finance', description: 'View invoices, payments & reconciliation', dependsOn: [] },
  { code: Permissions.FINANCE_CREATE, module: 'Finance', action: 'create', label: 'Create Invoices & Payments', description: 'Draft invoices, issue & record payments', dependsOn: [Permissions.FINANCE_READ] },
  { code: Permissions.FINANCE_APPROVE, module: 'Finance', action: 'approve', label: 'Approve Invoices & Credits', description: 'Maker-checker invoice & credit approval', dependsOn: [Permissions.FINANCE_READ], isSensitive: true },
  { code: Permissions.FINANCE_EXPORT, module: 'Finance', action: 'export', label: 'Export Financial CSV', description: 'Export formula-safe financial reports', dependsOn: [Permissions.FINANCE_READ] },

  { code: Permissions.COMMUNICATION_READ, module: 'Communication', action: 'view', label: 'View Communications', description: 'View templates and delivery logs', dependsOn: [] },
  { code: Permissions.COMMUNICATION_SEND, module: 'Communication', action: 'create', label: 'Send / Log Messages', description: 'Send permitted communications & call logs', dependsOn: [Permissions.COMMUNICATION_READ] },

  { code: Permissions.ANALYTICS_READ, module: 'Reports', action: 'view', label: 'View Analytics & MIS', description: 'View business intelligence reports', dependsOn: [] },
  { code: Permissions.ANALYTICS_EXPORT, module: 'Reports', action: 'export', label: 'Export MIS Reports', description: 'Export analytical reports', dependsOn: [Permissions.ANALYTICS_READ] },

  { code: Permissions.ADMIN_USERS, module: 'Administration', action: 'edit', label: 'Manage Users', description: 'Create/deactivate users & assign roles', dependsOn: [], isProtected: true },
  { code: Permissions.ADMIN_ROLES, module: 'Administration', action: 'sensitive', label: 'Manage Roles & Permissions', description: 'Create, clone & edit role permissions', dependsOn: [Permissions.ADMIN_USERS], isSensitive: true, isProtected: true },
  { code: Permissions.ADMIN_SETTINGS, module: 'Administration', action: 'manage', label: 'Insurance & Org Config', description: 'Configure categories, forms & branding', dependsOn: [], isProtected: true },
  { code: Permissions.ADMIN_AUTOMATION, module: 'Administration', action: 'manage', label: 'Workflow Automation', description: 'Configure automation rules & triggers', dependsOn: [] },
  { code: Permissions.ADMIN_AUDIT_READ, module: 'Administration', action: 'view', label: 'View Audit Logs', description: 'Inspect immutable security & business audit logs', dependsOn: [] },
  { code: Permissions.ADMIN_HEALTH, module: 'Administration', action: 'view', label: 'System Health', description: 'Monitor PostgreSQL & worker health', dependsOn: [] },

  { code: Permissions.PORTAL_AGENT, module: 'Portals', action: 'view', label: 'Agent Partner Portal', description: 'Restricted referral agent portal access', dependsOn: [] },
  { code: Permissions.PORTAL_CUSTOMER, module: 'Portals', action: 'view', label: 'Customer Self-Service', description: 'Restricted customer portal access', dependsOn: [] },
];

export const PERMISSION_BY_CODE = new Map<PermissionCode, PermissionDefinition>(
  PERMISSION_REGISTRY.map((p) => [p.code, p]),
);

/**
 * Adds missing prerequisite permissions automatically when a permission is selected.
 */
export function resolveWithDependencies(codes: string[]): PermissionCode[] {
  const set = new Set<PermissionCode>(codes as PermissionCode[]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const code of Array.from(set)) {
      const def = PERMISSION_BY_CODE.get(code);
      if (!def) continue;
      for (const dep of def.dependsOn) {
        if (!set.has(dep)) {
          set.add(dep);
          changed = true;
        }
      }
    }
  }
  return Array.from(set);
}

/**
 * Removes a permission and any permissions that depend on it.
 */
export function removeWithDependents(codes: string[], target: PermissionCode): PermissionCode[] {
  const set = new Set<PermissionCode>(codes as PermissionCode[]);
  set.delete(target);
  let changed = true;
  while (changed) {
    changed = false;
    for (const code of Array.from(set)) {
      const def = PERMISSION_BY_CODE.get(code);
      if (!def) continue;
      if (def.dependsOn.some((dep) => !set.has(dep))) {
        set.delete(code);
        changed = true;
      }
    }
  }
  return Array.from(set);
}

const ALL_OPERATIONAL = Object.values(Permissions).filter(
  (p) => p !== Permissions.PORTAL_AGENT && p !== Permissions.PORTAL_CUSTOMER,
);

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  SUPER_ADMIN: ALL_OPERATIONAL,
  COMPANY_OWNER: ALL_OPERATIONAL,
  BRANCH_MANAGER: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.WORK_QUEUE_MANAGE,
    Permissions.LEADS_READ,
    Permissions.LEADS_CREATE,
    Permissions.LEADS_UPDATE,
    Permissions.LEADS_ASSIGN,
    Permissions.LEADS_CONVERT,
    Permissions.LEADS_IMPORT,
    Permissions.CUSTOMERS_READ,
    Permissions.CUSTOMERS_CREATE,
    Permissions.CUSTOMERS_UPDATE,
    Permissions.CUSTOMERS_MERGE,
    Permissions.CUSTOMERS_PII_UNMASK,
    Permissions.AGENTS_READ,
    Permissions.AGENTS_MANAGE,
    Permissions.AGENTS_COMMISSIONS,
    Permissions.TELECALLING_USE,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.DOCUMENTS_VERIFY,
    Permissions.DOCUMENTS_DOWNLOAD,
    Permissions.PROVIDERS_READ,
    Permissions.SUBMISSIONS_MANAGE,
    Permissions.QUOTATIONS_READ,
    Permissions.QUOTATIONS_MANAGE,
    Permissions.POLICIES_READ,
    Permissions.POLICIES_MANAGE,
    Permissions.POLICIES_DISPATCH,
    Permissions.RENEWALS_READ,
    Permissions.RENEWALS_MANAGE,
    Permissions.CLAIMS_READ,
    Permissions.CLAIMS_CREATE,
    Permissions.CLAIMS_MANAGE,
    Permissions.FINANCE_READ,
    Permissions.FINANCE_APPROVE,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
    Permissions.ANALYTICS_READ,
    Permissions.ANALYTICS_EXPORT,
    Permissions.ADMIN_AUDIT_READ,
  ],
  SALES_MANAGER: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.WORK_QUEUE_MANAGE,
    Permissions.LEADS_READ,
    Permissions.LEADS_CREATE,
    Permissions.LEADS_UPDATE,
    Permissions.LEADS_ASSIGN,
    Permissions.LEADS_CONVERT,
    Permissions.CUSTOMERS_READ,
    Permissions.CUSTOMERS_CREATE,
    Permissions.CUSTOMERS_UPDATE,
    Permissions.AGENTS_READ,
    Permissions.TELECALLING_USE,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.QUOTATIONS_READ,
    Permissions.QUOTATIONS_MANAGE,
    Permissions.POLICIES_READ,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
    Permissions.ANALYTICS_READ,
  ],
  TELECALLER: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.LEADS_READ,
    Permissions.LEADS_CREATE,
    Permissions.LEADS_UPDATE,
    Permissions.CUSTOMERS_READ,
    Permissions.CUSTOMERS_CREATE,
    Permissions.CUSTOMERS_UPDATE,
    Permissions.TELECALLING_USE,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.QUOTATIONS_READ,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
  ],
  INSURANCE_EXECUTIVE: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.LEADS_READ,
    Permissions.LEADS_UPDATE,
    Permissions.LEADS_CONVERT,
    Permissions.CUSTOMERS_READ,
    Permissions.CUSTOMERS_CREATE,
    Permissions.CUSTOMERS_UPDATE,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.DOCUMENTS_VERIFY,
    Permissions.DOCUMENTS_DOWNLOAD,
    Permissions.PROVIDERS_READ,
    Permissions.SUBMISSIONS_MANAGE,
    Permissions.QUOTATIONS_READ,
    Permissions.QUOTATIONS_MANAGE,
    Permissions.POLICIES_READ,
    Permissions.POLICIES_MANAGE,
    Permissions.POLICIES_DISPATCH,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
  ],
  ACCOUNTS_EXECUTIVE: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.CUSTOMERS_READ,
    Permissions.AGENTS_READ,
    Permissions.AGENTS_COMMISSIONS,
    Permissions.POLICIES_READ,
    Permissions.FINANCE_READ,
    Permissions.FINANCE_CREATE,
    Permissions.FINANCE_EXPORT,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.DOCUMENTS_DOWNLOAD,
    Permissions.COMMUNICATION_READ,
    Permissions.ANALYTICS_READ,
  ],
  CLAIMS_EXECUTIVE: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.CUSTOMERS_READ,
    Permissions.POLICIES_READ,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.DOCUMENTS_VERIFY,
    Permissions.DOCUMENTS_DOWNLOAD,
    Permissions.CLAIMS_READ,
    Permissions.CLAIMS_CREATE,
    Permissions.CLAIMS_MANAGE,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
  ],
  RENEWAL_EXECUTIVE: [
    Permissions.DASHBOARD_READ,
    Permissions.WORK_QUEUE_READ,
    Permissions.CUSTOMERS_READ,
    Permissions.LEADS_READ,
    Permissions.LEADS_CREATE,
    Permissions.DOCUMENTS_READ,
    Permissions.DOCUMENTS_UPLOAD,
    Permissions.QUOTATIONS_READ,
    Permissions.QUOTATIONS_MANAGE,
    Permissions.POLICIES_READ,
    Permissions.RENEWALS_READ,
    Permissions.RENEWALS_MANAGE,
    Permissions.COMMUNICATION_READ,
    Permissions.COMMUNICATION_SEND,
  ],
  REFERRAL_AGENT: [
    Permissions.PORTAL_AGENT,
    Permissions.LEADS_READ,
    Permissions.LEADS_CREATE,
  ],
  CUSTOMER: [
    Permissions.PORTAL_CUSTOMER,
    Permissions.POLICIES_READ,
    Permissions.CLAIMS_READ,
    Permissions.CLAIMS_CREATE,
  ],
  AUDITOR: [
    Permissions.DASHBOARD_READ,
    Permissions.LEADS_READ,
    Permissions.CUSTOMERS_READ,
    Permissions.AGENTS_READ,
    Permissions.DOCUMENTS_READ,
    Permissions.PROVIDERS_READ,
    Permissions.QUOTATIONS_READ,
    Permissions.POLICIES_READ,
    Permissions.RENEWALS_READ,
    Permissions.CLAIMS_READ,
    Permissions.FINANCE_READ,
    Permissions.COMMUNICATION_READ,
    Permissions.ANALYTICS_READ,
    Permissions.ADMIN_AUDIT_READ,
    Permissions.ADMIN_HEALTH,
  ],
};

export function hasPermission(
  grantedPermissions: string[],
  required: PermissionCode | PermissionCode[],
): boolean {
  const set = new Set(grantedPermissions);
  if (Array.isArray(required)) {
    return required.some((perm) => set.has(perm));
  }
  return set.has(required);
}
