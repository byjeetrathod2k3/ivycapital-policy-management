import { maskDob, maskPan, sha256Text } from './crypto.js';
import { normalizeIndianPhone, normalizeVehicleNumber } from './domain.js';

export interface NormalizedExcelRow {
  rowNumber: number;
  legacyRefNo: string | null;
  referralAgentName: string | null;
  invoiceNo: string | null;
  invoiceDate: string | null;
  pan: string | null;
  panValid: boolean;
  insuredName: string;
  address: string | null;
  phone: string;
  phoneNormalized: string;
  alternatePhones: string[];
  email: string | null;
  productName: string;
  productCategoryCode: string;
  vehicleNumber: string | null;
  vehicleNumberNormalized: string | null;
  legacyStatus: string | null;
  providerName: string | null;
  providerCode: string | null;
  policyNumber: string | null;
  netPremium: number;
  insurerTax: number;
  totalPolicyAmount: number;
  proposalDocCharges: number;
  riskAssessmentCharges: number;
  totalInvoiceAmount: number;
  paymentMode: string;
  paymentModeRaw: string | null;
  paymentReceivedDate: string | null;
  paymentInputSource: string | null;
  legacyPolicyDate: string | null;
  policyStartDate: string | null;
  policyEndDate: string | null;
  nextFollowUpDate: string | null;
  policyConfirmation: string | null;
  customerRemark: string | null;
  dobSelf: string | null;
  dobSpouse: string | null;
  courierNumber: string | null;
  legacyCourierDate: string | null;
  courierDispatchDate: string | null;
  policyIssueDate: string | null;
  isBlankRow: boolean;
  warnings: string[];
  errors: string[];
}

export function normalizeExcelHeading(heading: string): string {
  return String(heading || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function cleanExcelText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  const s = String(value).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s === '-' || s === '—' || s === '--' || s.toUpperCase() === 'N/A' || s.toUpperCase() === 'NA') {
    return '';
  }
  return s;
}

export function parseExcelMoney(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  }
  const s = cleanExcelText(value).replace(/[₹$,*\s]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function toIsoDateOnly(year: number, month: number, day: number): string | null {
  if (year < 1920 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseExcelDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Shift +6h so Excel IST midnight (stored as 18:29:50Z previous day) maps to the exact calendar date
    const adjusted = new Date(value.getTime() + 6 * 3600 * 1000);
    return toIsoDateOnly(
      adjusted.getUTCFullYear(),
      adjusted.getUTCMonth() + 1,
      adjusted.getUTCDate(),
    );
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 1000 || value > 100000) return null;
    const ms = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    const d = new Date(ms);
    return toIsoDateOnly(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const raw = cleanExcelText(value);
  if (!raw) return null;

  // ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss...
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T|$)/);
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    if (year >= 200 && year < 300) year += 1800; // fix 0201 -> 2001? wait: 0201 -> 2021 if typo, skip if ambiguous
    return toIsoDateOnly(year, Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD/MM/YYYY or DD.MM.YYYY or DD-MM-YYYY
  const dmyMatch = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) year += year >= 50 ? 1900 : 2000;
    if (year >= 200 && year <= 299) year = 2000 + (year % 100); // e.g., 0201 -> 2001/2021
    return toIsoDateOnly(year, month, day);
  }

  // DD-MMM-YYYY or DD MMM YYYY
  const dMonY = raw.match(/^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-](\d{2,4})$/);
  if (dMonY) {
    const months: Record<string, number> = {
      jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
      jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    };
    const m = months[dMonY[2].toLowerCase()];
    let year = Number(dMonY[3]);
    if (year < 100) year += year >= 50 ? 1900 : 2000;
    if (m) return toIsoDateOnly(year, m, Number(dMonY[1]));
  }

  // Fallback JS Date parse (e.g. "Sun Jan 16 2022 23:59:50 GMT+0530 ...")
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const adjusted = new Date(parsed.getTime() + 6 * 3600 * 1000);
    return toIsoDateOnly(
      adjusted.getUTCFullYear(),
      adjusted.getUTCMonth() + 1,
      adjusted.getUTCDate(),
    );
  }

  return null;
}

export function extractPhones(rawPhone: string): {
  primaryPhone: string;
  primaryNormalized: string;
  alternatePhones: string[];
} {
  if (!rawPhone) {
    return { primaryPhone: '', primaryNormalized: '', alternatePhones: [] };
  }
  const parts = rawPhone
    .split(/[\/,;\n&]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const validPhones: Array<{ raw: string; norm: string }> = [];
  for (const part of parts) {
    const norm = normalizeIndianPhone(part);
    if (norm && norm.replace(/\D/g, '').length >= 10) {
      validPhones.push({ raw: part, norm });
    }
  }

  if (validPhones.length === 0) {
    const fallbackNorm = normalizeIndianPhone(rawPhone);
    return {
      primaryPhone: rawPhone,
      primaryNormalized: fallbackNorm,
      alternatePhones: [],
    };
  }

  return {
    primaryPhone: validPhones[0].raw,
    primaryNormalized: validPhones[0].norm,
    alternatePhones: validPhones.slice(1).map((v) => v.norm),
  };
}

export function mapLegacyProductToCategoryCode(productName: string): string {
  const upper = productName.toUpperCase();
  if (upper.includes('SOLAR') || upper.includes('FIRE') || upper.includes('SFSP')) return 'FIRE';
  if (upper.includes('HEALTH') || upper.includes('GMC') || upper.includes('PA') || upper.includes('IPA') || upper.includes('MEDICLAIM')) {
    return 'HEALTH';
  }
  if (upper.includes('TW') || upper.includes('TWO WHEELER') || upper.includes('BIKE')) return 'TWO_WHEELER';
  if (upper.includes('CV') || upper.includes('COMMERCIAL') || upper.includes('GOODS') || upper.includes('TRUCK')) {
    return 'COMMERCIAL_VEHICLE';
  }
  if (upper.includes('CAR') || upper.includes('MOTOR') || upper.includes('PVT')) return 'CAR';
  if (upper.includes('TRAVEL')) return 'TRAVEL';
  if (upper.includes('MARINE')) return 'MARINE';
  if (upper.includes('LIFE') || upper.includes('TERM')) return 'LIFE';
  if (upper.includes('INDUSTRIAL') || upper.includes('EAR') || upper.includes('CAR_') || upper.includes('MLOP') || upper.includes('BURGLARY') || upper.includes('WC') || upper.includes('TRADE')) {
    return 'BUSINESS';
  }
  if (upper.includes('HOME') || upper.includes('PROPERTY')) return 'PROPERTY';
  return 'CAR';
}

const PROVIDER_ALIASES: Record<string, { code: string; name: string }> = {
  IL: { code: 'ICICI_LOMBARD', name: 'ICICI Lombard General Insurance' },
  'ICICI LOMBARD': { code: 'ICICI_LOMBARD', name: 'ICICI Lombard General Insurance' },
  ITGI: { code: 'IFFCO_TOKIO', name: 'IFFCO-Tokio General Insurance' },
  'IFFCO TOKIO': { code: 'IFFCO_TOKIO', name: 'IFFCO-Tokio General Insurance' },
  'TATA AIG': { code: 'TATA_AIG', name: 'Tata AIG General Insurance' },
  'GO DIGIT': { code: 'GO_DIGIT', name: 'Go Digit General Insurance' },
  DIGIT: { code: 'GO_DIGIT', name: 'Go Digit General Insurance' },
  'NEW INDIA': { code: 'NEW_INDIA', name: 'The New India Assurance Co. Ltd.' },
  'HDFC ERGO': { code: 'HDFC_ERGO', name: 'HDFC ERGO General Insurance' },
  BAJAJ: { code: 'BAJAJ_ALLIANZ', name: 'Bajaj Allianz General Insurance' },
  'BAJAJ ALLIANZ': { code: 'BAJAJ_ALLIANZ', name: 'Bajaj Allianz General Insurance' },
  'STAR HEALTH': { code: 'STAR_HEALTH', name: 'Star Health & Allied Insurance' },
  LIBERTY: { code: 'LIBERTY_GENERAL', name: 'Liberty General Insurance' },
  ORIENTAL: { code: 'ORIENTAL_INSURANCE', name: 'The Oriental Insurance Co. Ltd.' },
  CARE: { code: 'CARE_HEALTH', name: 'Care Health Insurance' },
  UNITED: { code: 'UNITED_INDIA', name: 'United India Insurance Co. Ltd.' },
  'NIVA BUPA': { code: 'NIVA_BUPA', name: 'Niva Bupa Health Insurance' },
  'ROYAL SUNDARAM': { code: 'ROYAL_SUNDARAM', name: 'Royal Sundaram General Insurance' },
  SBI: { code: 'SBI_GENERAL', name: 'SBI General Insurance' },
  BAXA: { code: 'BHARTI_AXA', name: 'Bharti AXA General Insurance' },
  'UNIVERSAL SOMPO': { code: 'UNIVERSAL_SOMPO', name: 'Universal Sompo General Insurance' },
  EDELWEISS: { code: 'EDELWEISS_GENERAL', name: 'Edelweiss (Zuno) General Insurance' },
};

export function normalizeProviderNameAndCode(rawProvider: string): { code: string; name: string } | null {
  const cleaned = cleanExcelText(rawProvider);
  if (!cleaned) return null;
  const key = cleaned.toUpperCase();
  if (PROVIDER_ALIASES[key]) return PROVIDER_ALIASES[key];
  const code = key.replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'OTHER_INSURER';
  return { code, name: cleaned };
}

export function normalizePaymentMode(rawMode: string): string {
  const upper = cleanExcelText(rawMode).toUpperCase();
  if (!upper) return 'ONLINE';
  if (upper.includes('CHEQUE') || upper.includes('CHQ')) return 'CHEQUE';
  if (upper.includes('CASH')) return 'CASH';
  if (upper.includes('UPI')) return 'UPI';
  if (upper.includes('NEFT') || upper.includes('RTGS') || upper.includes('IMPS')) return 'NEFT';
  if (upper.includes('ONLINE') || upper.includes('BANK') || upper.includes('CARD')) return 'ONLINE';
  return 'OTHER';
}

export function buildColumnLookup(detectedHeaders: string[], expectedHeadings: string[], override?: Record<string, string>): Record<string, string> {
  const byNorm = new Map<string, string>();
  for (const h of detectedHeaders) {
    byNorm.set(normalizeExcelHeading(h), h);
  }
  const mapping: Record<string, string> = {};
  for (const expected of expectedHeadings) {
    const matched = byNorm.get(normalizeExcelHeading(expected));
    if (matched) mapping[expected] = matched;
  }
  return { ...mapping, ...(override || {}) };
}

export function normalizeExcelRow(
  raw: Record<string, unknown>,
  columnMapping: Record<string, string>,
  rowNumber: number,
): NormalizedExcelRow {
  const getRaw = (excelCol: string): unknown => {
    const mappedCol = columnMapping[excelCol];
    if (mappedCol && mappedCol in raw) return raw[mappedCol];
    if (excelCol in raw) return raw[excelCol];
    const targetNorm = normalizeExcelHeading(excelCol);
    for (const [k, v] of Object.entries(raw)) {
      if (normalizeExcelHeading(k) === targetNorm) return v;
    }
    return '';
  };

  const getText = (excelCol: string): string => cleanExcelText(getRaw(excelCol));

  const legacyRefNo = getText('No') || null;
  const referralAgentName = getText('REF BY') || null;
  const invoiceNo = getText('Invoice no') || null;
  const invoiceDate = parseExcelDate(getRaw('Invoice Date'));
  const rawPan = getText('Customer PAN').toUpperCase();
  const panValid = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(rawPan);
  const pan = panValid ? rawPan : null;

  const insuredName = getText('Insured name');
  const address = getText('Address') || null;
  const rawPhone = getText('Contact Details');
  const { primaryPhone, primaryNormalized, alternatePhones } = extractPhones(rawPhone);
  const emailRaw = getText('Email Address');
  const email = emailRaw && emailRaw.includes('@') ? emailRaw.toLowerCase() : null;

  const productName = getText('Policy') || 'CAR';
  const productCategoryCode = mapLegacyProductToCategoryCode(productName);
  const vehicleRaw = getText('Vehicle Number');
  const vehicleNumber = vehicleRaw || null;
  const vehicleNumberNormalized = vehicleRaw ? normalizeVehicleNumber(vehicleRaw) : null;

  const legacyStatus = getText('Current Status') || null;
  const providerInfo = normalizeProviderNameAndCode(getText('Insurance Company Name'));
  const policyNumber = getText('Policy No.') || null;

  const netPremium = parseExcelMoney(getRaw('Insurance Premium'));
  const insurerTax = parseExcelMoney(getRaw('GST'));
  const totalPolicyAmountRaw = parseExcelMoney(getRaw('Total Policy Amount'));
  const totalPolicyAmount =
    totalPolicyAmountRaw > 0 ? totalPolicyAmountRaw : Math.round((netPremium + insurerTax) * 100) / 100;
  const proposalDocCharges = parseExcelMoney(getRaw('Praposal & Documentation Charges'));
  const riskAssessmentCharges = parseExcelMoney(getRaw('Risk Assesment Charges'));
  const totalInvoiceAmountRaw = parseExcelMoney(getRaw('Total Invoice Amount'));
  const totalInvoiceAmount =
    totalInvoiceAmountRaw > 0
      ? totalInvoiceAmountRaw
      : Math.round((totalPolicyAmount + proposalDocCharges + riskAssessmentCharges) * 100) / 100;

  const paymentModeRaw = getText('Payment Mode') || null;
  const paymentMode = normalizePaymentMode(paymentModeRaw || '');
  const paymentReceivedDate = parseExcelDate(getRaw('Payment Received Date'));
  const paymentInputSource = getText('Payment Input Source') || null;

  const legacyPolicyDateRaw = getText('Policy Date') || null;
  const policyStartDate = parseExcelDate(getRaw('Policy Date'));
  const policyEndDate = parseExcelDate(getRaw('Policy End Date'));
  const nextFollowUpDate = parseExcelDate(getRaw('Next Followup date'));
  const policyConfirmation = getText('Policy Conformation') || null;
  const customerRemark = getText('Customer Remark') || null;

  const dobSelf = parseExcelDate(getRaw('DOB Self')) || getText('DOB Self') || null;
  const dobSpouse = parseExcelDate(getRaw('DOB Spouce')) || getText('DOB Spouce') || null;
  const courierNumber = getText('Courier number') || null;
  const legacyCourierDate = getText('Date') || null;
  const courierDispatchDate = parseExcelDate(getRaw('Date'));
  const policyIssueDate = parseExcelDate(getRaw('Policy Issue Date'));

  const hasSubstantiveData = Boolean(
    insuredName ||
      policyNumber ||
      invoiceNo ||
      totalPolicyAmount > 0 ||
      totalInvoiceAmount > 0 ||
      primaryNormalized ||
      email,
  );
  const isBlankRow = !hasSubstantiveData;

  const warnings: string[] = [];
  const errors: string[] = [];

  if (!isBlankRow) {
    if (!insuredName) {
      warnings.push('Missing Insured name (fallback name will be used)');
    }
    if (rawPan && !panValid) {
      warnings.push(`Non-standard PAN ignored (${rawPan})`);
    }
    if (!primaryNormalized) {
      warnings.push('Missing Contact Details');
    }
  }

  return {
    rowNumber,
    legacyRefNo,
    referralAgentName,
    invoiceNo,
    invoiceDate,
    pan,
    panValid,
    insuredName: insuredName || (policyNumber ? `Policy Holder (${policyNumber})` : `Customer Row ${rowNumber}`),
    address,
    phone: primaryPhone,
    phoneNormalized: primaryNormalized,
    alternatePhones,
    email,
    productName,
    productCategoryCode,
    vehicleNumber,
    vehicleNumberNormalized,
    legacyStatus,
    providerName: providerInfo?.name || null,
    providerCode: providerInfo?.code || null,
    policyNumber,
    netPremium,
    insurerTax,
    totalPolicyAmount,
    proposalDocCharges,
    riskAssessmentCharges,
    totalInvoiceAmount,
    paymentMode,
    paymentModeRaw,
    paymentReceivedDate,
    paymentInputSource,
    legacyPolicyDate: legacyPolicyDateRaw,
    policyStartDate,
    policyEndDate,
    nextFollowUpDate,
    policyConfirmation,
    customerRemark,
    dobSelf,
    dobSpouse,
    courierNumber,
    legacyCourierDate,
    courierDispatchDate,
    policyIssueDate,
    isBlankRow,
    warnings,
    errors,
  };
}

export function buildCustomerDedupeKey(row: Pick<NormalizedExcelRow, 'pan' | 'phoneNormalized' | 'insuredName' | 'address'>): string {
  if (row.pan) return `PAN:${row.pan}`;
  if (row.phoneNormalized) return `PH:${row.phoneNormalized}`;
  const cleanName = row.insuredName.trim().toUpperCase().replace(/\s+/g, ' ');
  const cleanAddr = (row.address || '').trim().toUpperCase().slice(0, 40);
  return `NAME:${sha256Text(`${cleanName}|${cleanAddr}`).slice(0, 24)}`;
}

export function formatMaskedPanAndDob(pan: string | null, dobSelf: string | null) {
  return {
    panMasked: pan ? maskPan(pan) : null,
    panHash: pan ? sha256Text(pan) : null,
    dobSelfMasked: dobSelf ? maskDob(dobSelf) : null,
  };
}
