import { normalizeIndianPhone } from '@ivy/utilities';

export interface SearchVariants {
  text: string;
  digits: string;
  tail10: string;
  normalizedPhone: string | null;
  alnum: string;
}

export function extractSearchVariants(rawQuery: string): SearchVariants {
  const text = (rawQuery || '').trim();
  const digits = text.replace(/\D/g, '');
  const tail10 = digits.length >= 10 ? digits.slice(-10) : digits;
  const normalizedPhone = digits.length >= 10 ? normalizeIndianPhone(text) : null;
  const alnum = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return { text, digits, tail10, normalizedPhone, alnum };
}

export function buildPhoneContactOr(rawQuery: string): any[] {
  const { text, digits, tail10, normalizedPhone } = extractSearchVariants(rawQuery);
  const or: any[] = [];
  if (text) {
    or.push({ phone: { contains: text, mode: 'insensitive' } });
    or.push({ phoneNormalized: { contains: text, mode: 'insensitive' } });
  }
  if (digits.length >= 4) {
    if (tail10 && tail10 !== text) {
      or.push({ phoneNormalized: { contains: tail10 } });
      or.push({ phone: { contains: tail10 } });
    }
    if (digits !== tail10 && digits !== text) {
      or.push({ phoneNormalized: { contains: digits } });
      or.push({ phone: { contains: digits } });
    }
  }
  if (normalizedPhone) {
    or.push({ phoneNormalized: normalizedPhone });
  }
  return or;
}

export function buildLeadPhoneOr(rawQuery: string): any[] {
  const { text, digits, tail10, normalizedPhone } = extractSearchVariants(rawQuery);
  const or: any[] = [];
  if (text) {
    or.push({ prospectPhone: { contains: text, mode: 'insensitive' } });
    or.push({ prospectPhoneNorm: { contains: text, mode: 'insensitive' } });
  }
  if (digits.length >= 4) {
    if (tail10 && tail10 !== text) {
      or.push({ prospectPhoneNorm: { contains: tail10 } });
      or.push({ prospectPhone: { contains: tail10 } });
    }
    if (digits !== tail10 && digits !== text) {
      or.push({ prospectPhoneNorm: { contains: digits } });
      or.push({ prospectPhone: { contains: digits } });
    }
  }
  if (normalizedPhone) {
    or.push({ prospectPhoneNorm: normalizedPhone });
  }
  return or;
}
