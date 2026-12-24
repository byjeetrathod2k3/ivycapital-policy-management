import { Decimal } from 'decimal.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = string | number | Decimal;

export function toDecimal(value: MoneyInput | null | undefined): Decimal {
  if (value === null || value === undefined || value === '') {
    return new Decimal(0);
  }
  return new Decimal(value);
}

export function roundMoney(value: MoneyInput): string {
  return toDecimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function addMoney(...values: Array<MoneyInput | null | undefined>): string {
  let sum = new Decimal(0);
  for (const val of values) {
    sum = sum.plus(toDecimal(val));
  }
  return roundMoney(sum);
}

export function subtractMoney(a: MoneyInput, b: MoneyInput): string {
  return roundMoney(toDecimal(a).minus(toDecimal(b)));
}

export function multiplyMoney(a: MoneyInput, b: MoneyInput): string {
  return roundMoney(toDecimal(a).times(toDecimal(b)));
}

export function calculateTaxAmount(baseAmount: MoneyInput, taxRatePercent: MoneyInput): string {
  const base = toDecimal(baseAmount);
  const rate = toDecimal(taxRatePercent).dividedBy(100);
  return roundMoney(base.times(rate));
}

export interface InvoiceCalculationInput {
  insurerNetPremium: MoneyInput;
  insurerTaxRatePercent: MoneyInput;
  proposalDocCharges: MoneyInput;
  riskAssessmentCharges: MoneyInput;
  otherServiceCharges: MoneyInput;
  companyServiceTaxRatePercent: MoneyInput;
  includeInsurerTotalInCompanyInvoice: boolean;
}

export interface InvoiceCalculationResult {
  insurerNetPremium: string;
  insurerTaxAmount: string;
  totalInsurerPolicyAmount: string;
  companyServiceSubtotal: string;
  companyServiceTaxAmount: string;
  totalCompanyInvoiceAmount: string;
}

/**
 * Exact monetary separation between insurer policy amounts and Ivy Capital service charges.
 * Never mixes JS floating-point arithmetic.
 */
export function calculateSeparatedInvoiceTotals(
  input: InvoiceCalculationInput,
): InvoiceCalculationResult {
  const insurerNet = toDecimal(input.insurerNetPremium);
  const insurerTax = toDecimal(calculateTaxAmount(insurerNet, input.insurerTaxRatePercent));
  const insurerTotal = insurerNet.plus(insurerTax);

  const serviceSubtotal = toDecimal(input.proposalDocCharges)
    .plus(toDecimal(input.riskAssessmentCharges))
    .plus(toDecimal(input.otherServiceCharges));
  const serviceTax = toDecimal(
    calculateTaxAmount(serviceSubtotal, input.companyServiceTaxRatePercent),
  );
  const companyChargesTotal = serviceSubtotal.plus(serviceTax);

  const invoiceTotal = input.includeInsurerTotalInCompanyInvoice
    ? insurerTotal.plus(companyChargesTotal)
    : companyChargesTotal;

  return {
    insurerNetPremium: roundMoney(insurerNet),
    insurerTaxAmount: roundMoney(insurerTax),
    totalInsurerPolicyAmount: roundMoney(insurerTotal),
    companyServiceSubtotal: roundMoney(serviceSubtotal),
    companyServiceTaxAmount: roundMoney(serviceTax),
    totalCompanyInvoiceAmount: roundMoney(invoiceTotal),
  };
}

export function calculateOutstandingBalance(
  totalAmount: MoneyInput,
  allocatedPayments: Array<MoneyInput>,
  creditNotes: Array<MoneyInput> = [],
): string {
  const paid = allocatedPayments.reduce<Decimal>((acc, p) => acc.plus(toDecimal(p)), new Decimal(0));
  const credited = creditNotes.reduce<Decimal>((acc, c) => acc.plus(toDecimal(c)), new Decimal(0));
  const remaining = toDecimal(totalAmount).minus(paid).minus(credited);
  return roundMoney(remaining.isNegative() ? new Decimal(0) : remaining);
}

export function formatINR(value: MoneyInput): string {
  const num = Number(roundMoney(value));
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatIndianDecimal(value: MoneyInput): string {
  const num = Number(roundMoney(value));
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(num / 10000000);
  const lakh = Math.floor((num % 10000000) / 100000);
  const thousand = Math.floor((num % 100000) / 1000);
  const hundred = Math.floor((num % 1000) / 100);
  const rest = num % 100;

  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ');
}

export function amountToIndianWords(value: MoneyInput): string {
  const fixed = roundMoney(value);
  const [rupeesStr, paiseStr] = fixed.split('.');
  const rupees = Math.max(0, Number(rupeesStr));
  const paise = Math.max(0, Number(paiseStr || '0'));

  const rupeeWords = integerToIndianWords(rupees);
  if (paise > 0) {
    return `INR ${rupeeWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `INR ${rupeeWords} Only`;
}
