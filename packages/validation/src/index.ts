import { z } from 'zod';

export const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const phoneRegex = /^\+?[0-9][0-9\s\-]{8,18}[0-9]$/;
export const pincodeRegex = /^[1-9][0-9]{5}$/;
export const decimalStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,4})?$/.test(v), {
    message: 'Must be a valid non-negative decimal monetary amount',
  });

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  mfaCode: z.string().length(6).optional(),
});

export const createCustomerSchema = z.object({
  customerType: z.enum(['INDIVIDUAL', 'CORPORATE']).default('INDIVIDUAL'),
  fullName: z.string().min(2).max(200),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(panRegex, 'Invalid PAN format (expected e.g. ABCDE1234F)')
    .optional()
    .or(z.literal('')),
  dobSelf: z.string().optional(),
  dobSpouse: z.string().optional(),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Enter a valid 10+ digit phone number'),
  alternatePhone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Enter a valid alternate phone number')
    .optional()
    .or(z.literal('')),
  email: z.string().trim().email('Enter a valid email address').optional().or(z.literal('')),
  addressLine1: z.string().max(300).optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  pincode: z
    .string()
    .trim()
    .regex(pincodeRegex, 'Pincode must be 6 digits')
    .optional()
    .or(z.literal('')),
  referralAgentId: z.string().uuid().optional().nullable(),
  consentMessaging: z.boolean().default(true),
  remarks: z.string().max(2000).optional(),
});

export const createLeadSchema = z.object({
  source: z
    .enum([
      'DIRECT',
      'TELEPHONE',
      'AGENT_REFERRAL',
      'EXISTING_CUSTOMER',
      'RENEWAL_OPPORTUNITY',
      'MANUAL',
      'EXCEL_IMPORT',
      'WEBSITE',
    ])
    .default('TELEPHONE'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  prospectName: z.string().trim().min(2, 'Prospect name must be at least 2 characters').max(200),
  prospectPhone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Enter a valid 10+ digit phone number'),
  prospectEmail: z.string().trim().email('Enter a valid email address').optional().or(z.literal('')),
  customerId: z.string().uuid().optional().nullable(),
  referralAgentId: z.string().uuid().optional().nullable(),
  assignedToId: z.string().uuid().optional().nullable(),
  productCategoryCode: z.string().min(2).max(60),
  requirementSummary: z.string().max(2000).optional(),
  requirementAttributes: z.record(z.unknown()).optional(),
  nextFollowUpAt: z.string().optional().nullable(),
});

export const telecallingDraftSchema = z.object({
  leadId: z.string().uuid().optional().nullable(),
  customerId: z.string().uuid().optional().nullable(),
  payload: z.record(z.unknown()),
});

export const createCustomerAssetSchema = z.object({
  assetType: z.enum(['VEHICLE', 'PROPERTY', 'HEALTH_GROUP', 'COMMERCIAL']),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(160),
  insuredValue: z.union([z.string(), z.number()]).optional().nullable(),
  registrationNumber: z.string().trim().max(40).optional().nullable(),
  make: z.string().trim().max(80).optional().nullable(),
  model: z.string().trim().max(80).optional().nullable(),
  manufacturingYear: z.union([z.string(), z.number()]).optional().nullable(),
  registrationDate: z.string().optional().nullable(),
  fuelType: z.string().trim().max(40).optional().nullable(),
  propertyAddress: z.string().trim().max(500).optional().nullable(),
  propertyType: z.string().trim().max(80).optional().nullable(),
  occupancy: z.string().trim().max(80).optional().nullable(),
  attributes: z.record(z.unknown()).optional().nullable(),
});

export const logCallSchema = z.object({
  leadId: z.string().uuid().optional().nullable(),
  customerId: z.string().uuid().optional().nullable(),
  phoneDialed: z.string().min(7).max(20),
  outcome: z.enum([
    'ANSWERED',
    'NO_ANSWER',
    'BUSY',
    'CALLBACK_REQUESTED',
    'INTERESTED',
    'NOT_INTERESTED',
    'INCORRECT_NUMBER',
    'DOCUMENTS_REQUESTED',
    'QUOTATION_REQUESTED',
    'FOLLOW_UP_SCHEDULED',
    'DO_NOT_CONTACT',
  ]),
  durationSeconds: z.number().int().min(0).max(86400).optional().nullable(),
  notes: z.string().max(4000).optional(),
  nextFollowUpAt: z.string().optional().nullable(),
  assignToId: z.string().uuid().optional().nullable(),
});

export const createQuotationSchema = z.object({
  insuranceRequestId: z.string().uuid(),
  providerId: z.string().uuid(),
  providerSubmissionId: z.string().uuid().optional().nullable(),
  quotationRef: z.string().max(120).optional(),
  productName: z.string().min(2).max(200),
  netPremium: decimalStringSchema,
  taxAmount: decimalStringSchema,
  totalPolicyAmount: decimalStringSchema,
  sumInsured: decimalStringSchema.optional().nullable(),
  idvAmount: decimalStringSchema.optional().nullable(),
  deductibleAmount: decimalStringSchema.optional().nullable(),
  validUntil: z.string().optional().nullable(),
  coverageSummary: z.record(z.unknown()).optional(),
  addOns: z.array(z.string()).optional(),
  exclusions: z.array(z.string()).optional(),
  remarks: z.string().max(2000).optional(),
});

export const createInvoiceSchema = z.object({
  customerId: z.string().uuid(),
  policyId: z.string().uuid().optional().nullable(),
  quotationId: z.string().uuid().optional().nullable(),
  invoiceDate: z.string().optional(),
  dueDate: z.string().optional().nullable(),
  insurerNetPremium: decimalStringSchema.default('0'),
  insurerTaxRatePercent: decimalStringSchema.default('18'),
  proposalDocCharges: decimalStringSchema.default('0'),
  riskAssessmentCharges: decimalStringSchema.default('0'),
  otherServiceCharges: decimalStringSchema.default('0'),
  companyServiceTaxRatePercent: decimalStringSchema.default('18'),
  includeInsurerTotalInCompanyInvoice: z.boolean().default(true),
  notes: z.string().max(2000).optional(),
});

export const recordPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: decimalStringSchema,
  paymentMode: z.enum([
    'UPI',
    'NEFT_RTGS',
    'IMPS',
    'CHEQUE',
    'CARD',
    'CASH',
    'DIRECT_TO_INSURER',
    'OTHER',
  ]),
  paymentInputSource: z.string().max(120).optional(),
  referenceNumber: z.string().max(120).optional(),
  receivedDate: z.string().optional(),
  remarks: z.string().max(1000).optional(),
});

export const createPolicySchema = z.object({
  customerId: z.string().uuid(),
  providerId: z.string().uuid(),
  insuranceCaseId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  insuranceRequestId: z.string().uuid().optional().nullable(),
  quotationId: z.string().uuid().optional().nullable(),
  assetId: z.string().uuid().optional().nullable(),
  previousPolicyId: z.string().uuid().optional().nullable(),
  policyNumber: z.string().min(3).max(120),
  issueDate: z.string().optional().nullable(),
  startDate: z.string(),
  expiryDate: z.string(),
  netPremium: decimalStringSchema,
  insurerTaxAmount: decimalStringSchema,
  totalPolicyAmount: decimalStringSchema,
  sumInsured: decimalStringSchema.optional().nullable(),
  confirmationStatus: z.string().max(120).optional(),
  confirmationEvidence: z.string().max(500).optional(),
  remarks: z.string().max(2000).optional(),
}).refine((d) => new Date(d.expiryDate) > new Date(d.startDate), {
  message: 'Policy expiry date must be after start date',
  path: ['expiryDate'],
});

export const createClaimSchema = z.object({
  policyId: z.string().uuid(),
  incidentDate: z.string(),
  claimType: z.string().min(2).max(120),
  incidentDetails: z.string().min(5).max(4000),
  damageDescription: z.string().max(4000).optional(),
  claimedAmount: decimalStringSchema.optional().nullable(),
  assignedToId: z.string().uuid().optional().nullable(),
});
