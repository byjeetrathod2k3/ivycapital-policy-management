export const RoleCode = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  COMPANY_OWNER: 'COMPANY_OWNER',
  BRANCH_MANAGER: 'BRANCH_MANAGER',
  SALES_MANAGER: 'SALES_MANAGER',
  TELECALLER: 'TELECALLER',
  INSURANCE_EXECUTIVE: 'INSURANCE_EXECUTIVE',
  ACCOUNTS_EXECUTIVE: 'ACCOUNTS_EXECUTIVE',
  CLAIMS_EXECUTIVE: 'CLAIMS_EXECUTIVE',
  RENEWAL_EXECUTIVE: 'RENEWAL_EXECUTIVE',
  REFERRAL_AGENT: 'REFERRAL_AGENT',
  CUSTOMER: 'CUSTOMER',
  AUDITOR: 'AUDITOR',
} as const;
export type RoleCode = (typeof RoleCode)[keyof typeof RoleCode];

export const LeadStage = {
  NEW: 'NEW',
  ASSIGNED: 'ASSIGNED',
  CONTACT_ATTEMPTED: 'CONTACT_ATTEMPTED',
  CONTACTED: 'CONTACTED',
  QUALIFIED: 'QUALIFIED',
  DOCUMENTS_PENDING: 'DOCUMENTS_PENDING',
  QUOTATION_IN_PROGRESS: 'QUOTATION_IN_PROGRESS',
  QUOTATION_SHARED: 'QUOTATION_SHARED',
  DECISION_PENDING: 'DECISION_PENDING',
  ACCEPTED: 'ACCEPTED',
  CONVERTED: 'CONVERTED',
  LOST: 'LOST',
  CANCELLED: 'CANCELLED',
} as const;
export type LeadStage = (typeof LeadStage)[keyof typeof LeadStage];

export const LeadSource = {
  DIRECT: 'DIRECT',
  TELEPHONE: 'TELEPHONE',
  AGENT_REFERRAL: 'AGENT_REFERRAL',
  EXISTING_CUSTOMER: 'EXISTING_CUSTOMER',
  RENEWAL_OPPORTUNITY: 'RENEWAL_OPPORTUNITY',
  MANUAL: 'MANUAL',
  EXCEL_IMPORT: 'EXCEL_IMPORT',
  WEBSITE: 'WEBSITE',
} as const;
export type LeadSource = (typeof LeadSource)[keyof typeof LeadSource];

export const LeadPriority = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  URGENT: 'URGENT',
} as const;
export type LeadPriority = (typeof LeadPriority)[keyof typeof LeadPriority];

export const CallOutcome = {
  ANSWERED: 'ANSWERED',
  NO_ANSWER: 'NO_ANSWER',
  BUSY: 'BUSY',
  CALLBACK_REQUESTED: 'CALLBACK_REQUESTED',
  INTERESTED: 'INTERESTED',
  NOT_INTERESTED: 'NOT_INTERESTED',
  INCORRECT_NUMBER: 'INCORRECT_NUMBER',
  DOCUMENTS_REQUESTED: 'DOCUMENTS_REQUESTED',
  QUOTATION_REQUESTED: 'QUOTATION_REQUESTED',
  FOLLOW_UP_SCHEDULED: 'FOLLOW_UP_SCHEDULED',
  DO_NOT_CONTACT: 'DO_NOT_CONTACT',
} as const;
export type CallOutcome = (typeof CallOutcome)[keyof typeof CallOutcome];

export const DocumentStatus = {
  REQUESTED: 'REQUESTED',
  RECEIVED: 'RECEIVED',
  UNDER_VERIFICATION: 'UNDER_VERIFICATION',
  VERIFIED: 'VERIFIED',
  REJECTED: 'REJECTED',
  SUBMITTED: 'SUBMITTED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type DocumentStatus = (typeof DocumentStatus)[keyof typeof DocumentStatus];

export const ProviderMode = {
  OFFICIAL_API: 'OFFICIAL_API',
  ASSISTED_PORTAL: 'ASSISTED_PORTAL',
  MANUAL: 'MANUAL',
} as const;
export type ProviderMode = (typeof ProviderMode)[keyof typeof ProviderMode];

export const SubmissionStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  IN_REVIEW: 'IN_REVIEW',
  ADDITIONAL_INFO_REQUIRED: 'ADDITIONAL_INFO_REQUIRED',
  QUOTED: 'QUOTED',
  DECLINED: 'DECLINED',
  CANCELLED: 'CANCELLED',
} as const;
export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus];

export const QuotationStatus = {
  DRAFT: 'DRAFT',
  RECEIVED: 'RECEIVED',
  UNDER_REVIEW: 'UNDER_REVIEW',
  SHARED: 'SHARED',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  SUPERSEDED: 'SUPERSEDED',
} as const;
export type QuotationStatus = (typeof QuotationStatus)[keyof typeof QuotationStatus];

export const InvoiceStatus = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  ISSUED: 'ISSUED',
  PARTIALLY_PAID: 'PARTIALLY_PAID',
  PAID: 'PAID',
  CANCELLED: 'CANCELLED',
  CREDITED: 'CREDITED',
} as const;
export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const PolicyStatus = {
  AWAITING_ISSUANCE: 'AWAITING_ISSUANCE',
  ISSUED: 'ISSUED',
  SCHEDULED: 'SCHEDULED',
  ACTIVE: 'ACTIVE',
  EXPIRING: 'EXPIRING',
  EXPIRED: 'EXPIRED',
  RENEWED: 'RENEWED',
  CANCELLED: 'CANCELLED',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
} as const;
export type PolicyStatus = (typeof PolicyStatus)[keyof typeof PolicyStatus];

export const DeliveryStatus = {
  PENDING: 'PENDING',
  QUEUED: 'QUEUED',
  DISPATCHED: 'DISPATCHED',
  DELIVERED: 'DELIVERED',
  FAILED: 'FAILED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const RenewalStatus = {
  SCHEDULED: 'SCHEDULED',
  IN_PROGRESS: 'IN_PROGRESS',
  QUOTED: 'QUOTED',
  CONVERTED: 'CONVERTED',
  LAPSED: 'LAPSED',
  CANCELLED: 'CANCELLED',
  EXCLUDED: 'EXCLUDED',
} as const;
export type RenewalStatus = (typeof RenewalStatus)[keyof typeof RenewalStatus];

export const ClaimStatus = {
  REPORTED: 'REPORTED',
  POLICY_VERIFIED: 'POLICY_VERIFIED',
  REGISTERED: 'REGISTERED',
  DOCUMENTS_PENDING: 'DOCUMENTS_PENDING',
  SUBMITTED_TO_INSURER: 'SUBMITTED_TO_INSURER',
  SURVEY_IN_PROGRESS: 'SURVEY_IN_PROGRESS',
  DECISION_PENDING: 'DECISION_PENDING',
  APPROVED_BY_INSURER: 'APPROVED_BY_INSURER',
  REJECTED_BY_INSURER: 'REJECTED_BY_INSURER',
  SETTLEMENT_IN_PROGRESS: 'SETTLEMENT_IN_PROGRESS',
  SETTLED: 'SETTLED',
  CLOSED: 'CLOSED',
  REOPENED: 'REOPENED',
} as const;
export type ClaimStatus = (typeof ClaimStatus)[keyof typeof ClaimStatus];

export const TaskStatus = {
  OPEN: 'OPEN',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  ESCALATED: 'ESCALATED',
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];

export const LEAD_STAGE_TRANSITIONS: Record<LeadStage, LeadStage[]> = {
  NEW: ['ASSIGNED', 'CONTACT_ATTEMPTED', 'CONTACTED', 'LOST', 'CANCELLED'],
  ASSIGNED: ['CONTACT_ATTEMPTED', 'CONTACTED', 'QUALIFIED', 'LOST', 'CANCELLED'],
  CONTACT_ATTEMPTED: ['CONTACTED', 'QUALIFIED', 'LOST', 'CANCELLED'],
  CONTACTED: ['QUALIFIED', 'DOCUMENTS_PENDING', 'QUOTATION_IN_PROGRESS', 'LOST', 'CANCELLED'],
  QUALIFIED: ['DOCUMENTS_PENDING', 'QUOTATION_IN_PROGRESS', 'LOST', 'CANCELLED'],
  DOCUMENTS_PENDING: ['QUOTATION_IN_PROGRESS', 'QUALIFIED', 'LOST', 'CANCELLED'],
  QUOTATION_IN_PROGRESS: ['QUOTATION_SHARED', 'DOCUMENTS_PENDING', 'LOST', 'CANCELLED'],
  QUOTATION_SHARED: ['DECISION_PENDING', 'ACCEPTED', 'QUOTATION_IN_PROGRESS', 'LOST', 'CANCELLED'],
  DECISION_PENDING: ['ACCEPTED', 'QUOTATION_IN_PROGRESS', 'LOST', 'CANCELLED'],
  ACCEPTED: ['CONVERTED', 'CANCELLED'],
  CONVERTED: [],
  LOST: ['ASSIGNED', 'CONTACT_ATTEMPTED'],
  CANCELLED: ['ASSIGNED'],
};

export const DOCUMENT_STATUS_TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  REQUESTED: ['RECEIVED', 'ARCHIVED'],
  RECEIVED: ['UNDER_VERIFICATION', 'VERIFIED', 'REJECTED', 'ARCHIVED'],
  UNDER_VERIFICATION: ['VERIFIED', 'REJECTED', 'ARCHIVED'],
  VERIFIED: ['SUBMITTED', 'ARCHIVED'],
  REJECTED: ['RECEIVED', 'REQUESTED', 'ARCHIVED'],
  SUBMITTED: ['ARCHIVED'],
  ARCHIVED: [],
};

export const CLAIM_STATUS_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  REPORTED: ['POLICY_VERIFIED', 'CLOSED'],
  POLICY_VERIFIED: ['REGISTERED', 'CLOSED'],
  REGISTERED: ['DOCUMENTS_PENDING', 'SUBMITTED_TO_INSURER', 'CLOSED'],
  DOCUMENTS_PENDING: ['SUBMITTED_TO_INSURER', 'CLOSED'],
  SUBMITTED_TO_INSURER: ['SURVEY_IN_PROGRESS', 'DECISION_PENDING', 'DOCUMENTS_PENDING'],
  SURVEY_IN_PROGRESS: ['DECISION_PENDING', 'DOCUMENTS_PENDING'],
  DECISION_PENDING: ['APPROVED_BY_INSURER', 'REJECTED_BY_INSURER', 'DOCUMENTS_PENDING'],
  APPROVED_BY_INSURER: ['SETTLEMENT_IN_PROGRESS', 'SETTLED'],
  REJECTED_BY_INSURER: ['CLOSED', 'REOPENED'],
  SETTLEMENT_IN_PROGRESS: ['SETTLED'],
  SETTLED: ['CLOSED'],
  CLOSED: ['REOPENED'],
  REOPENED: ['DOCUMENTS_PENDING', 'SUBMITTED_TO_INSURER', 'SURVEY_IN_PROGRESS', 'DECISION_PENDING', 'CLOSED'],
};

export interface ExcelColumnMappingSpec {
  excelHeading: string;
  targetEntity: string;
  targetField: string;
  ambiguous?: boolean;
  notes: string;
}

export const EXCEL_33_FIELD_MAPPINGS: ExcelColumnMappingSpec[] = [
  { excelHeading: 'No', targetEntity: 'ImportRow', targetField: 'legacyRefNo', notes: 'Business record reference / legacy source reference' },
  { excelHeading: 'REF BY', targetEntity: 'ReferralAgent', targetField: 'name', notes: 'Referral agent or source' },
  { excelHeading: 'Invoice no', targetEntity: 'Invoice', targetField: 'invoiceNumber', notes: 'Company invoice reference' },
  { excelHeading: 'Invoice Date', targetEntity: 'Invoice', targetField: 'invoiceDate', notes: 'Invoice issue date' },
  { excelHeading: 'Customer PAN', targetEntity: 'Customer', targetField: 'panEncrypted', notes: 'Protected customer PAN (masked & encrypted)' },
  { excelHeading: 'Insured name', targetEntity: 'Customer', targetField: 'fullName', notes: 'Insured person or organization' },
  { excelHeading: 'Address', targetEntity: 'CustomerAddress', targetField: 'line1', notes: 'Customer address' },
  { excelHeading: 'Contact Details', targetEntity: 'CustomerContact', targetField: 'phone', notes: 'Primary contact number(s)' },
  { excelHeading: 'Email Address', targetEntity: 'CustomerContact', targetField: 'email', notes: 'Customer email' },
  { excelHeading: 'Policy', targetEntity: 'InsuranceProduct', targetField: 'name', notes: 'Insurance product or legacy classification' },
  { excelHeading: 'Vehicle Number', targetEntity: 'InsuredAsset', targetField: 'registrationNumber', notes: 'Vehicle registration number' },
  { excelHeading: 'Current Status', targetEntity: 'Lead', targetField: 'legacyStatus', notes: 'Operational status (mapped via configurable rule)' },
  { excelHeading: 'Insurance Company Name', targetEntity: 'InsuranceProvider', targetField: 'name', notes: 'Insurance provider company' },
  { excelHeading: 'Policy No.', targetEntity: 'Policy', targetField: 'policyNumber', notes: 'Insurer-issued policy number' },
  { excelHeading: 'Insurance Premium', targetEntity: 'Policy', targetField: 'netPremium', notes: 'Insurer base premium' },
  { excelHeading: 'GST', targetEntity: 'Policy', targetField: 'insurerTaxAmount', notes: 'Applicable insurer tax (GST)' },
  { excelHeading: 'Total Policy Amount', targetEntity: 'Policy', targetField: 'totalPolicyAmount', notes: 'Total amount quoted/charged by insurer' },
  { excelHeading: 'Praposal & Documentation Charges', targetEntity: 'InvoiceLineItem', targetField: 'proposalDocCharges', notes: 'Company proposal & documentation fee' },
  { excelHeading: 'Risk Assesment Charges', targetEntity: 'InvoiceLineItem', targetField: 'riskAssessmentCharges', notes: 'Company risk assessment fee' },
  { excelHeading: 'Total Invoice Amount', targetEntity: 'Invoice', targetField: 'totalAmount', notes: 'Company invoice total' },
  { excelHeading: 'Payment Mode', targetEntity: 'Payment', targetField: 'paymentMode', notes: 'Payment method' },
  { excelHeading: 'Payment Received Date', targetEntity: 'Payment', targetField: 'receivedDate', notes: 'Payment receipt date' },
  { excelHeading: 'Payment Input Source', targetEntity: 'Payment', targetField: 'paymentInputSource', ambiguous: true, notes: 'Payment source; preserved raw & mapped via configuration' },
  { excelHeading: 'Policy Date', targetEntity: 'Policy', targetField: 'legacyPolicyDate', ambiguous: true, notes: 'Legacy policy date (start vs entry); preserved raw pending validation' },
  { excelHeading: 'Policy End Date', targetEntity: 'Policy', targetField: 'expiryDate', notes: 'Policy expiry date (triggers 45-day renewal schedule)' },
  { excelHeading: 'Next Followup date', targetEntity: 'FollowUp', targetField: 'scheduledAt', notes: 'Next follow-up task date' },
  { excelHeading: 'Policy Conformation', targetEntity: 'Policy', targetField: 'confirmationStatus', ambiguous: true, notes: 'Legacy policy confirmation flag/note; preserved raw' },
  { excelHeading: 'Customer Remark', targetEntity: 'CustomerActivity', targetField: 'remarks', notes: 'Customer activity and remarks' },
  { excelHeading: 'DOB Self', targetEntity: 'Customer', targetField: 'dobSelf', notes: 'Customer date of birth (protected)' },
  { excelHeading: 'DOB Spouce', targetEntity: 'CustomerRelatedPerson', targetField: 'dob', notes: 'Spouse date of birth (protected)' },
  { excelHeading: 'Courier number', targetEntity: 'PolicyDispatch', targetField: 'trackingNumber', notes: 'Courier dispatch tracking reference' },
  { excelHeading: 'Date', targetEntity: 'PolicyDispatch', targetField: 'legacyDispatchDate', ambiguous: true, notes: 'Legacy courier-related date; preserved raw pending validation' },
  { excelHeading: 'Policy Issue Date', targetEntity: 'Policy', targetField: 'issueDate', notes: 'Actual insurer issue date' },
];

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  meta?: PaginationMeta;
  correlationId?: string;
}
