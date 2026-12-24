import crypto from 'node:crypto';
import argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { RoleCode } from '@ivy/contracts';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_REGISTRY,
  Permissions,
} from '@ivy/permissions';
import { nextSequenceNumber } from '../src/index.js';
import { syncProvidersMatrix } from './seed-providers-matrix.js';
import { syncAgentPayouts } from './seed-agent-payouts.js';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Ivy Capital Insurance Business Operating System...');

  const org = await prisma.organization.upsert({
    where: { code: 'IVY_CAPITAL' },
    create: {
      code: 'IVY_CAPITAL',
      name: process.env.APP_NAME || 'IVY Capital LLP',
      tagline: process.env.APP_TAGLINE || 'Investing in Values with You',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      logoUrl: '/brand/logo.png',
      primaryColor: '#D61F26',
      accentColor: '#1D4ED8',
      email: 'info@ivycapitals.com',
      phone: '+91-22-4000-0000',
      address: 'H-414, Sumel Business Park -7\nNr. Soni Ni Chali, Rakhiyal Flyover,\nAhmedabad',
      invoiceHeaderNote: 'Service Invoice',
      invoiceFooterNote: 'SUBJECT TO AHMEDABAD JURISDICTION',
    },
    update: {
      logoUrl: '/brand/logo.png',
    },
  });

  const hqBranch = await prisma.branch.upsert({
    where: { organizationId_code: { organizationId: org.id, code: 'MUM-HQ' } },
    create: {
      organizationId: org.id,
      code: 'MUM-HQ',
      name: 'Mumbai Head Office',
      city: 'Mumbai',
      state: 'Maharashtra',
    },
    update: {},
  });

  await prisma.branch.upsert({
    where: { organizationId_code: { organizationId: org.id, code: 'DEL-BR' } },
    create: {
      organizationId: org.id,
      code: 'DEL-BR',
      name: 'Delhi NCR Branch',
      city: 'New Delhi',
      state: 'Delhi',
    },
    update: {},
  });

  // 1. Permissions & Roles
  for (const perm of PERMISSION_REGISTRY) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      create: {
        code: perm.code,
        module: perm.module,
        action: perm.action,
        label: perm.label,
        description: perm.description,
        dependsOn: perm.dependsOn,
        isSensitive: Boolean(perm.isSensitive),
        isProtected: Boolean(perm.isProtected),
      },
      update: {
        module: perm.module,
        action: perm.action,
        label: perm.label,
        description: perm.description,
        dependsOn: perm.dependsOn,
        isSensitive: Boolean(perm.isSensitive),
        isProtected: Boolean(perm.isProtected),
      },
    });
  }

  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  const roleScopes: Partial<Record<RoleCode, string>> = {
    SUPER_ADMIN: 'PLATFORM',
    COMPANY_OWNER: 'ORG',
    BRANCH_MANAGER: 'BRANCH',
    SALES_MANAGER: 'TEAM',
    TELECALLER: 'ASSIGNED',
    REFERRAL_AGENT: 'OWN',
    CUSTOMER: 'OWN',
    AUDITOR: 'ORG',
  };

  const roleLabels: Record<RoleCode, string> = {
    SUPER_ADMIN: 'Super Administrator',
    COMPANY_OWNER: 'Company Owner',
    BRANCH_MANAGER: 'Branch Manager',
    SALES_MANAGER: 'Sales Manager',
    TELECALLER: 'Telecaller',
    INSURANCE_EXECUTIVE: 'Insurance Executive',
    ACCOUNTS_EXECUTIVE: 'Accounts Executive',
    CLAIMS_EXECUTIVE: 'Claims Executive',
    RENEWAL_EXECUTIVE: 'Renewal Executive',
    REFERRAL_AGENT: 'Referral Agent',
    CUSTOMER: 'Customer',
    AUDITOR: 'Auditor',
  };

  for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const scope = roleScopes[roleCode as RoleCode] ?? 'ORG';
    const role = await prisma.role.upsert({
      where: { code: roleCode },
      create: {
        code: roleCode,
        name: roleLabels[roleCode as RoleCode] ?? roleCode,
        recordScope: scope,
        isSystem: true,
        isProtected: roleCode === 'SUPER_ADMIN',
      },
      update: {
        name: roleLabels[roleCode as RoleCode] ?? roleCode,
        recordScope: scope,
        isProtected: roleCode === 'SUPER_ADMIN',
      },
    });

    for (const pCode of permCodes) {
      const pId = permByCode.get(pCode);
      if (!pId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: pId } },
        create: { roleId: role.id, permissionId: pId },
        update: {},
      });
    }
  }

  // 1b. Operational Config Lookups (Dynamic Dropdowns)
  const defaultConfigs: Array<{ group: string; code: string; label: string; order: number }> = [
    { group: 'LEAD_SOURCE', code: 'TELEPHONE', label: 'Telephone Enquiry', order: 1 },
    { group: 'LEAD_SOURCE', code: 'AGENT_REFERRAL', label: 'Referral Agent', order: 2 },
    { group: 'LEAD_SOURCE', code: 'DIRECT', label: 'Direct Walk-in / Reference', order: 3 },
    { group: 'LEAD_SOURCE', code: 'EXISTING_CUSTOMER', label: 'Existing Customer', order: 4 },
    { group: 'LEAD_SOURCE', code: 'RENEWAL_OPPORTUNITY', label: 'Renewal Opportunity', order: 5 },
    { group: 'LEAD_SOURCE', code: 'WEBSITE', label: 'Website Enquiry', order: 6 },
    { group: 'LEAD_SOURCE', code: 'EXCEL_IMPORT', label: 'Excel Migration', order: 7 },
    { group: 'TASK_PRIORITY', code: 'LOW', label: 'Low', order: 1 },
    { group: 'TASK_PRIORITY', code: 'MEDIUM', label: 'Medium', order: 2 },
    { group: 'TASK_PRIORITY', code: 'HIGH', label: 'High', order: 3 },
    { group: 'TASK_PRIORITY', code: 'URGENT', label: 'Urgent', order: 4 },
    { group: 'PAYMENT_MODE', code: 'NEFT_RTGS', label: 'NEFT / RTGS', order: 1 },
    { group: 'PAYMENT_MODE', code: 'UPI', label: 'UPI', order: 2 },
    { group: 'PAYMENT_MODE', code: 'IMPS', label: 'IMPS', order: 3 },
    { group: 'PAYMENT_MODE', code: 'CHEQUE', label: 'Cheque', order: 4 },
    { group: 'PAYMENT_MODE', code: 'CARD', label: 'Card', order: 5 },
    { group: 'PAYMENT_MODE', code: 'DIRECT_TO_INSURER', label: 'Direct to Insurer', order: 6 },
    { group: 'PAYMENT_MODE', code: 'CASH', label: 'Cash', order: 7 },
    { group: 'FOLLOWUP_TYPE', code: 'CALL', label: 'Telephone Call', order: 1 },
    { group: 'FOLLOWUP_TYPE', code: 'DOCUMENT_CHECK', label: 'Document Collection', order: 2 },
    { group: 'FOLLOWUP_TYPE', code: 'QUOTE_DISCUSSION', label: 'Quotation Discussion', order: 3 },
    { group: 'FOLLOWUP_TYPE', code: 'RENEWAL_CALL', label: 'Renewal Follow-up', order: 4 },
  ];
  for (const cfg of defaultConfigs) {
    await prisma.operationalConfig.upsert({
      where: {
        organizationId_configGroup_code: {
          organizationId: org.id,
          configGroup: cfg.group,
          code: cfg.code,
        },
      },
      create: {
        organizationId: org.id,
        configGroup: cfg.group,
        code: cfg.code,
        label: cfg.label,
        displayOrder: cfg.order,
      },
      update: {},
    });
  }

  // 2. Bootstrap Admin User (password read from env, or random dev token generated)
  const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@ivycapital.local';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    const rawPassword =
      process.env.BOOTSTRAP_ADMIN_PASSWORD && process.env.BOOTSTRAP_ADMIN_PASSWORD.length >= 10
        ? process.env.BOOTSTRAP_ADMIN_PASSWORD
        : `Ivy#${crypto.randomBytes(8).toString('hex')}`;
    const passwordHash = await argon2.hash(rawPassword, { type: argon2.argon2id });
    const adminUser = await prisma.user.create({
      data: {
        organizationId: org.id,
        email: adminEmail,
        fullName: 'Ivy Capital Administrator',
        passwordHash,
        isActive: true,
      },
    });
    const superAdminRole = await prisma.role.findUniqueOrThrow({
      where: { code: RoleCode.SUPER_ADMIN },
    });
    await prisma.userRole.create({
      data: { userId: adminUser.id, roleId: superAdminRole.id },
    });
    await prisma.employee.create({
      data: {
        userId: adminUser.id,
        branchId: hqBranch.id,
        employeeCode: 'IVY-EMP-001',
        department: 'Management',
        designation: 'System Administrator',
      },
    });
    if (!process.env.BOOTSTRAP_ADMIN_PASSWORD) {
      console.log(`Generated bootstrap admin user ${adminEmail} password: ${rawPassword}`);
    }
  }

  // 3. Dynamic Insurance Categories & Products
  const categories = [
    {
      code: 'CAR',
      name: 'Private Car Insurance',
      description: 'Comprehensive, Own Damage, and Third-Party private motor insurance',
      fieldSchema: [
        { key: 'registrationNumber', label: 'Vehicle Registration Number', type: 'text', required: true },
        { key: 'make', label: 'Make', type: 'text', required: true },
        { key: 'model', label: 'Model & Variant', type: 'text', required: true },
        { key: 'manufacturingYear', label: 'Manufacturing Year', type: 'number', required: true },
        { key: 'fuelType', label: 'Fuel Type', type: 'select', options: ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'], required: true },
        { key: 'idv', label: 'Requested IDV (INR)', type: 'number', required: false },
        { key: 'ncbPercent', label: 'Current NCB (%)', type: 'select', options: ['0', '20', '25', '35', '45', '50'], required: false },
        { key: 'addOns', label: 'Requested Add-ons', type: 'multiselect', options: ['Zero Depreciation', 'Engine Protect', 'Roadside Assistance', 'Return to Invoice', 'Consumables'] },
      ],
      requiredDocTypes: ['RC_COPY', 'PREVIOUS_POLICY', 'KYC_ID', 'PAN'],
      comparisonAttributes: ['idvAmount', 'deductibleAmount', 'addOns', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'TWO_WHEELER',
      name: 'Two-Wheeler Insurance',
      description: 'Motorcycles and scooters comprehensive & liability coverage',
      fieldSchema: [
        { key: 'registrationNumber', label: 'Registration Number', type: 'text', required: true },
        { key: 'make', label: 'Make', type: 'text', required: true },
        { key: 'model', label: 'Model', type: 'text', required: true },
        { key: 'manufacturingYear', label: 'Manufacturing Year', type: 'number', required: true },
      ],
      requiredDocTypes: ['RC_COPY', 'PREVIOUS_POLICY', 'KYC_ID'],
      comparisonAttributes: ['idvAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'COMMERCIAL_VEHICLE',
      name: 'Commercial Vehicle Insurance',
      description: 'Goods carrying, passenger carrying, and fleet commercial vehicles',
      fieldSchema: [
        { key: 'registrationNumber', label: 'Registration Number', type: 'text', required: true },
        { key: 'vehicleClass', label: 'Vehicle Class', type: 'select', options: ['GCV', 'PCV', 'Misc-D'], required: true },
        { key: 'gvw', label: 'Gross Vehicle Weight (kg)', type: 'number', required: false },
        { key: 'permitType', label: 'Permit Type', type: 'text', required: false },
      ],
      requiredDocTypes: ['RC_COPY', 'PERMIT', 'FITNESS_CERT', 'PREVIOUS_POLICY'],
      comparisonAttributes: ['idvAmount', 'deductibleAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'PROPERTY',
      name: 'Property Insurance',
      description: 'Home, commercial building, and contents insurance',
      fieldSchema: [
        { key: 'propertyAddress', label: 'Risk Location Address', type: 'text', required: true },
        { key: 'propertyType', label: 'Property Type', type: 'select', options: ['Residential', 'Commercial Office', 'Warehouse', 'Factory'], required: true },
        { key: 'constructionType', label: 'Construction Class', type: 'select', options: ['Class A (RCC/Pucca)', 'Class B', 'Other'], required: true },
        { key: 'occupancy', label: 'Occupancy', type: 'text', required: true },
        { key: 'sumInsured', label: 'Building + Contents Value (INR)', type: 'number', required: true },
      ],
      requiredDocTypes: ['PROPERTY_DOCS', 'VALUATION_REPORT', 'KYC_ID', 'PAN'],
      comparisonAttributes: ['sumInsured', 'deductibleAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'FIRE',
      name: 'Fire & Special Perils',
      description: 'Standard Fire and Special Perils (SFSP) / Bharat Sookshma & Laghu Udyam',
      fieldSchema: [
        { key: 'riskAddress', label: 'Risk Address', type: 'text', required: true },
        { key: 'occupancy', label: 'Occupancy Description', type: 'text', required: true },
        { key: 'sumInsured', label: 'Sum Insured (INR)', type: 'number', required: true },
      ],
      requiredDocTypes: ['PROPERTY_DOCS', 'INSPECTION_REPORT', 'PREVIOUS_POLICY'],
      comparisonAttributes: ['sumInsured', 'deductibleAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'HEALTH',
      name: 'Health Insurance',
      description: 'Individual, family floater, senior citizen, and top-up health plans',
      fieldSchema: [
        { key: 'membersCount', label: 'Number of Insured Members', type: 'number', required: true },
        { key: 'eldestMemberAge', label: 'Eldest Member Age', type: 'number', required: true },
        { key: 'sumInsured', label: 'Sum Insured (INR)', type: 'number', required: true },
        { key: 'preExistingConditions', label: 'Declared Pre-existing Conditions', type: 'text', required: false },
      ],
      requiredDocTypes: ['KYC_ID', 'PAN', 'PREVIOUS_POLICY', 'MEDICAL_REPORTS'],
      comparisonAttributes: ['sumInsured', 'addOns', 'exclusions', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'TRAVEL',
      name: 'Travel Insurance',
      description: 'Domestic and international travel medical & baggage protection',
      fieldSchema: [
        { key: 'destination', label: 'Destination Region', type: 'text', required: true },
        { key: 'travelStartDate', label: 'Travel Start Date', type: 'date', required: true },
        { key: 'travelEndDate', label: 'Travel End Date', type: 'date', required: true },
        { key: 'travelersCount', label: 'Travelers Count', type: 'number', required: true },
      ],
      requiredDocTypes: ['PASSPORT_COPY', 'KYC_ID'],
      comparisonAttributes: ['sumInsured', 'deductibleAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 15, 0], mandatory45DayReminder: false },
    },
    {
      code: 'MARINE',
      name: 'Marine Cargo Insurance',
      description: 'Inland transit, import/export cargo, and open marine policies',
      fieldSchema: [
        { key: 'commodity', label: 'Commodity Description', type: 'text', required: true },
        { key: 'transitRoute', label: 'Voyage / Transit Route', type: 'text', required: true },
        { key: 'sumInsured', label: 'Cargo Value (INR)', type: 'number', required: true },
      ],
      requiredDocTypes: ['INVOICE_COPY', 'KYC_ID', 'PREVIOUS_POLICY'],
      comparisonAttributes: ['sumInsured', 'deductibleAmount', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
    {
      code: 'BUSINESS',
      name: 'Business & Liability Insurance',
      description: 'Workmen compensation, cyber, D&O, and commercial general liability',
      fieldSchema: [
        { key: 'businessName', label: 'Business Entity Name', type: 'text', required: true },
        { key: 'industry', label: 'Industry Sector', type: 'text', required: true },
        { key: 'turnover', label: 'Annual Turnover (INR)', type: 'number', required: false },
        { key: 'sumInsured', label: 'Limit of Indemnity (INR)', type: 'number', required: true },
      ],
      requiredDocTypes: ['GST_CERT', 'PAN', 'PREVIOUS_POLICY'],
      comparisonAttributes: ['sumInsured', 'deductibleAmount', 'exclusions', 'netPremium', 'totalPolicyAmount'],
      renewalRules: { defaultMilestones: [45, 30, 15, 7, 1, 0], mandatory45DayReminder: true },
    },
  ];

  for (const cat of categories) {
    const createdCat = await prisma.insuranceCategory.upsert({
      where: { code: cat.code },
      create: cat,
      update: {
        name: cat.name,
        description: cat.description,
        fieldSchema: cat.fieldSchema,
        requiredDocTypes: cat.requiredDocTypes,
        comparisonAttributes: cat.comparisonAttributes,
        renewalRules: cat.renewalRules,
      },
    });
    await prisma.insuranceProduct.upsert({
      where: { code: `${cat.code}_STANDARD` },
      create: {
        categoryId: createdCat.id,
        code: `${cat.code}_STANDARD`,
        name: `${cat.name} — Standard`,
        description: cat.description,
        isActive: true,
      },
      update: {},
    });
  }

  // 4. Insurance Providers (Configured in Manual / Assisted Portal mode; no fake APIs)
  const providers = [
    {
      providerCode: 'ICICI_LOMBARD',
      name: 'ICICI Lombard General Insurance',
      integrationMode: 'ASSISTED_PORTAL',
      portalUrl: 'https://www.icicilombard.com/',
      supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'PROPERTY', 'TRAVEL', 'MARINE'],
      submissionInstructions: 'Prepare KYC + RC/Previous policy, submit via authorized intermediary portal, record quote reference.',
      healthStatus: 'MANUAL_READY',
    },
    {
      providerCode: 'HDFC_ERGO',
      name: 'HDFC ERGO General Insurance',
      integrationMode: 'ASSISTED_PORTAL',
      portalUrl: 'https://www.hdfcergo.com/',
      supportedCategories: ['CAR', 'TWO_WHEELER', 'HEALTH', 'PROPERTY', 'FIRE', 'TRAVEL', 'BUSINESS'],
      submissionInstructions: 'Submit proposal details via authorized portal and attach returned PDF quote.',
      healthStatus: 'MANUAL_READY',
    },
    {
      providerCode: 'BAJAJ_ALLIANZ',
      name: 'Bajaj Allianz General Insurance',
      integrationMode: 'MANUAL',
      portalUrl: 'https://www.bajajallianz.com/',
      supportedCategories: ['CAR', 'TWO_WHEELER', 'COMMERCIAL_VEHICLE', 'HEALTH', 'PROPERTY', 'FIRE'],
      submissionInstructions: 'Coordinate with assigned underwriter/relationship manager and log provider reference.',
      healthStatus: 'MANUAL_READY',
    },
    {
      providerCode: 'TATA_AIG',
      name: 'Tata AIG General Insurance',
      integrationMode: 'MANUAL',
      portalUrl: 'https://www.tataaig.com/',
      supportedCategories: ['CAR', 'TWO_WHEELER', 'HEALTH', 'TRAVEL', 'MARINE', 'BUSINESS'],
      submissionInstructions: 'Manual submission & underwriting email workflow.',
      healthStatus: 'MANUAL_READY',
    },
    {
      providerCode: 'NEW_INDIA',
      name: 'The New India Assurance Co. Ltd.',
      integrationMode: 'MANUAL',
      portalUrl: 'https://www.newindia.co.in/',
      supportedCategories: ['CAR', 'COMMERCIAL_VEHICLE', 'FIRE', 'PROPERTY', 'MARINE', 'HEALTH'],
      submissionInstructions: 'Submit signed proposal and inspection report to branch office.',
      healthStatus: 'MANUAL_READY',
    },
  ];

  for (const p of providers) {
    await prisma.insuranceProvider.upsert({
      where: { providerCode: p.providerCode },
      create: {
        organizationId: org.id,
        ...p,
      },
      update: {},
    });
  }

  // 5. Communication Templates
  const templates = [
    {
      code: 'WELCOME_ENQUIRY',
      channel: 'WHATSAPP',
      name: 'Welcome & Enquiry Confirmation',
      subject: null,
      bodyTemplate: 'Hello {{customerName}}, thank you for contacting Ivy Capital regarding {{productName}}. Your reference ID is {{leadNumber}}.',
      variables: ['customerName', 'productName', 'leadNumber'],
    },
    {
      code: 'DOCUMENT_REQUEST',
      channel: 'EMAIL',
      name: 'Document Collection Request',
      subject: 'Documents Required for Your Insurance Request ({{requestNumber}})',
      bodyTemplate: 'Dear {{customerName}}, please share {{requiredDocs}} so Ivy Capital can obtain quotations for your {{productName}} requirement.',
      variables: ['customerName', 'requestNumber', 'requiredDocs', 'productName'],
    },
    {
      code: 'QUOTATION_SHARE',
      channel: 'EMAIL',
      name: 'Quotation Comparison Summary',
      subject: 'Insurance Quotations Ready — {{requestNumber}} | Ivy Capital',
      bodyTemplate: 'Dear {{customerName}}, we have compiled {{quoteCount}} quotation(s) for your review. Please contact your advisor {{advisorName}} to confirm coverage.',
      variables: ['customerName', 'requestNumber', 'quoteCount', 'advisorName'],
    },
    {
      code: 'RENEWAL_45_DAY',
      channel: 'WHATSAPP',
      name: '45-Day Policy Renewal Reminder',
      subject: null,
      bodyTemplate: 'Dear {{customerName}}, your policy {{policyNumber}} with {{providerName}} expires on {{expiryDate}}. Ivy Capital is ready to help you review renewal options.',
      variables: ['customerName', 'policyNumber', 'providerName', 'expiryDate'],
    },
    {
      code: 'POLICY_DELIVERY',
      channel: 'EMAIL',
      name: 'Policy Issued & Dispatch Details',
      subject: 'Your Policy {{policyNumber}} is Issued — Ivy Capital',
      bodyTemplate: 'Dear {{customerName}}, your policy {{policyNumber}} ({{providerName}}) is issued. Dispatch mode: {{deliveryChannel}}, Reference: {{trackingNumber}}.',
      variables: ['customerName', 'policyNumber', 'providerName', 'deliveryChannel', 'trackingNumber'],
    },
  ];

  for (const tpl of templates) {
    await prisma.communicationTemplate.upsert({
      where: { code: tpl.code },
      create: tpl,
      update: {},
    });
  }

  // 6. Default Automation Rules
  const existingRules = await prisma.automationRule.count();
  if (existingRules === 0) {
    await prisma.automationRule.createMany({
      data: [
        {
          name: 'Auto-create first telecalling task on Lead creation',
          triggerEvent: 'LEAD_CREATED',
          conditions: { priorityIn: ['HIGH', 'URGENT', 'MEDIUM', 'LOW'] },
          actions: [{ type: 'CREATE_TASK', taskType: 'FIRST_CALL', dueHours: 4 }],
          isActive: true,
          priority: 10,
        },
        {
          name: 'Notify operations when Quotation is accepted',
          triggerEvent: 'QUOTATION_ACCEPTED',
          conditions: {},
          actions: [{ type: 'CREATE_TASK', taskType: 'POLICY_ISSUANCE_FOLLOWUP', dueHours: 24 }],
          isActive: true,
          priority: 20,
        },
        {
          name: 'Escalate overdue renewal follow-ups',
          triggerEvent: 'RENEWAL_MILESTONE_DUE',
          conditions: { daysBeforeExpiryLte: 7 },
          actions: [{ type: 'CREATE_NOTIFICATION', category: 'RENEWAL_ESCALATION' }],
          isActive: true,
          priority: 30,
        },
      ],
    });
  }

  // 7. Backfill existing Leads / InsuranceRequests without an InsuranceCase
  const unlinkedLeads = await prisma.lead.findMany({
    where: { organizationId: org.id, insuranceCase: null },
  });
  for (const lead of unlinkedLeads) {
    const cat = await prisma.insuranceCategory.findUnique({ where: { code: lead.productCategoryCode } });
    if (!cat) continue;
    const caseNumber = await nextSequenceNumber(prisma, org.id, 'INS');
    const c = await prisma.insuranceCase.create({
      data: {
        caseNumber,
        organizationId: org.id,
        branchId: lead.branchId,
        customerId: lead.customerId,
        originatingLeadId: lead.id,
        referralAgentId: lead.referralAgentId,
        assignedToId: lead.assignedToId,
        categoryId: cat.id,
        categoryVersion: cat.version,
        stage: lead.stage === 'CONVERTED' ? 'REQUIREMENTS' : 'ENQUIRY',
        priority: lead.priority,
        nextFollowUpAt: lead.nextFollowUpAt,
        remarks: lead.requirementSummary,
      },
    });
    await prisma.insuranceRequest.updateMany({
      where: { leadId: lead.id, insuranceCaseId: null },
      data: { insuranceCaseId: c.id },
    });
  }

  // 8. Sync Provider Portals Matrix (16 providers + 38 encrypted credentials) & 149 Agent Payout Vouchers
  if (process.env.ENCRYPTION_MASTER_KEY_V1 && /^[0-9a-fA-F]{64}$/.test(process.env.ENCRYPTION_MASTER_KEY_V1.trim())) {
    const provRes = await syncProvidersMatrix(prisma, org.id);
    console.log(`Providers matrix synced: ${provRes.providersUpserted} providers, ${provRes.credentialsSynced} credentials.`);
  }
  const payoutRes = await syncAgentPayouts(prisma, org.id);
  console.log(`Agent payout vouchers synced: ${payoutRes.upserted} vouchers.`);

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
