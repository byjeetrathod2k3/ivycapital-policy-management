export const DEFAULT_RENEWAL_MILESTONE_DAYS = [45, 30, 15, 7, 1, 0] as const;

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length > 10 && phone.trim().startsWith('+')) {
    return `+${digits}`;
  }
  return digits;
}

export function normalizeVehicleNumber(reg: string): string {
  return reg.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Prevents CSV/Excel formula injection (DDE / CWE-1236) by prefixing dangerous leading chars.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const trimmed = str.trimStart();
  if (
    trimmed.startsWith('=') ||
    trimmed.startsWith('+') ||
    trimmed.startsWith('-') ||
    trimmed.startsWith('@') ||
    trimmed.startsWith('\t') ||
    trimmed.startsWith('\r')
  ) {
    return `'${str}`;
  }
  return str;
}

export function toCsvRow(cells: unknown[]): string {
  return cells
    .map((cell) => {
      const safe = sanitizeSpreadsheetCell(cell);
      if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
        return `"${safe.replace(/"/g, '""')}"`;
      }
      return safe;
    })
    .join(',');
}

export function addDaysUtc(date: Date, days: number): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function subtractDaysUtc(date: Date, days: number): Date {
  return addDaysUtc(date, -days);
}

/**
 * Computes scheduled dates for each renewal milestone relative to expiryDate.
 * Milestone at 45 days is mandatory unless explicitly excluded.
 */
export function buildRenewalMilestoneDates(
  expiryDate: Date,
  milestoneDays: number[] = [...DEFAULT_RENEWAL_MILESTONE_DAYS],
): Array<{ daysBeforeExpiry: number; scheduledFor: Date }> {
  const uniqueDays = Array.from(new Set(milestoneDays)).sort((a, b) => b - a);
  return uniqueDays.map((daysBeforeExpiry) => ({
    daysBeforeExpiry,
    scheduledFor: subtractDaysUtc(expiryDate, daysBeforeExpiry),
  }));
}

/**
 * Verifies policy coverage strictly on the incident date, not merely current date.
 */
export function isPolicyCoveringIncidentDate(params: {
  startDate: Date | null | undefined;
  expiryDate: Date | null | undefined;
  incidentDate: Date;
  status: string;
}): { covered: boolean; reason: string } {
  const { startDate, expiryDate, incidentDate, status } = params;
  if (status === 'CANCELLED') {
    return { covered: false, reason: 'Policy status is CANCELLED' };
  }
  if (!startDate || !expiryDate) {
    return { covered: false, reason: 'Policy start or expiry date is unconfirmed' };
  }
  const inc = Date.UTC(
    incidentDate.getUTCFullYear(),
    incidentDate.getUTCMonth(),
    incidentDate.getUTCDate(),
  );
  const start = Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate(),
  );
  const end = Date.UTC(
    expiryDate.getUTCFullYear(),
    expiryDate.getUTCMonth(),
    expiryDate.getUTCDate(),
  );
  if (inc < start) {
    return { covered: false, reason: 'Incident date is prior to policy start date' };
  }
  if (inc > end) {
    return { covered: false, reason: 'Incident date is after policy expiry date' };
  }
  return { covered: true, reason: 'Incident falls within active policy coverage dates' };
}

export function formatDateIST(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

const PIN_CITY_MAP: Record<string, { city: string; state: string }> = {
  '110': { city: 'New Delhi', state: 'Delhi' },
  '122': { city: 'Gurugram', state: 'Haryana' },
  '201': { city: 'Noida', state: 'Uttar Pradesh' },
  '226': { city: 'Lucknow', state: 'Uttar Pradesh' },
  '302': { city: 'Jaipur', state: 'Rajasthan' },
  '380': { city: 'Ahmedabad', state: 'Gujarat' },
  '395': { city: 'Surat', state: 'Gujarat' },
  '400': { city: 'Mumbai', state: 'Maharashtra' },
  '411': { city: 'Pune', state: 'Maharashtra' },
  '440': { city: 'Nagpur', state: 'Maharashtra' },
  '452': { city: 'Indore', state: 'Madhya Pradesh' },
  '462': { city: 'Bhopal', state: 'Madhya Pradesh' },
  '500': { city: 'Hyderabad', state: 'Telangana' },
  '560': { city: 'Bengaluru', state: 'Karnataka' },
  '600': { city: 'Chennai', state: 'Tamil Nadu' },
  '641': { city: 'Coimbatore', state: 'Tamil Nadu' },
  '682': { city: 'Kochi', state: 'Kerala' },
  '700': { city: 'Kolkata', state: 'West Bengal' },
  '751': { city: 'Bhubaneswar', state: 'Odisha' },
  '800': { city: 'Patna', state: 'Bihar' },
};

const PIN_STATE_PREFIX_MAP: Array<[number, number, string]> = [
  [11, 11, 'Delhi'],
  [12, 13, 'Haryana'],
  [14, 16, 'Punjab'],
  [17, 17, 'Himachal Pradesh'],
  [18, 19, 'Jammu & Kashmir'],
  [20, 28, 'Uttar Pradesh'],
  [30, 34, 'Rajasthan'],
  [36, 39, 'Gujarat'],
  [40, 44, 'Maharashtra'],
  [45, 48, 'Madhya Pradesh'],
  [49, 49, 'Chhattisgarh'],
  [50, 50, 'Telangana'],
  [51, 53, 'Andhra Pradesh'],
  [56, 59, 'Karnataka'],
  [60, 64, 'Tamil Nadu'],
  [67, 69, 'Kerala'],
  [70, 74, 'West Bengal'],
  [75, 77, 'Odisha'],
  [78, 78, 'Assam'],
  [80, 85, 'Bihar'],
];

export function lookupIndianPincodePrefix(
  pincode: string,
): { city?: string; state: string } | null {
  const digits = pincode.replace(/\D/g, '');
  if (digits.length < 3) return null;
  const p3 = digits.slice(0, 3);
  if (PIN_CITY_MAP[p3]) return PIN_CITY_MAP[p3];
  const p2 = Number(digits.slice(0, 2));
  for (const [min, max, state] of PIN_STATE_PREFIX_MAP) {
    if (p2 >= min && p2 <= max) return { state };
  }
  return null;
}
