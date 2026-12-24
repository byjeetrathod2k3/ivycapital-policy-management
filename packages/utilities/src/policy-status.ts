import { subtractDaysUtc } from './domain.js';

export type TermCoverageStatus =
  | 'SCHEDULED'
  | 'IN_FORCE'
  | 'ENDED'
  | 'CANCELLED'
  | 'VOID'
  | 'UNKNOWN';

export type TermRenewalOutcome =
  | 'RENEWED'
  | 'REPLACED'
  | 'PENDING_VERIFICATION'
  | 'AWAITING_RESPONSE'
  | 'DECLINED'
  | 'LOST'
  | 'NON_RENEWABLE'
  | 'EXTENDED'
  | 'UNKNOWN';

export type FollowUpWorkStatus =
  | 'SCHEDULED'
  | 'DUE'
  | 'OVERDUE'
  | 'COMPLETED'
  | 'SUPERSEDED'
  | 'ON_HOLD'
  | 'AWAITING_REVIEW';

export type ReminderSource =
  | 'RECORDED'
  | 'APPLICATION_RULE'
  | 'FALLBACK_45_DAYS'
  | 'NONE'
  | 'DATE_UNRELIABLE';

export interface TermStatusInput {
  policyId?: string;
  policyNumber?: string | null;
  status: string;
  termType?: string | null;
  startDate: Date | string | null | undefined;
  expiryDate: Date | string | null | undefined;
  cancelledAt?: Date | string | null | undefined;
  isEligibleForRenewal?: boolean;
  renewalOutcome?: string | null;
  successorLinkConfidence?: string | null;
  hasConfirmedSuccessor?: boolean;
  successorChangedInsurerOrProduct?: boolean;
  successorStartDate?: Date | string | null | undefined;
  pendingVerificationType?: 'PAYMENT_DONE' | 'POLICY_DONE' | string | null;
  recordedNextFollowUpDate?: Date | string | null | undefined;
  isDateUnreliable?: boolean;
}

export interface EvaluatedTermStatus {
  coverageStatus: TermCoverageStatus;
  renewalOutcome: TermRenewalOutcome;
  followUpStatus: FollowUpWorkStatus;
  isLiveExpiredAlertEligible: boolean;
  isPendingVerification: boolean;
  isActiveOnAsOfDate: boolean;
  displayStatus: string;
  reasons: string[];
}

export function toUtcDateOnly(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    return new Date(Date.UTC(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate()));
  }
  const s = String(val).trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

export function getBusinessDateUtc(asOfDate?: Date | string | null, timezone = 'Asia/Kolkata'): Date {
  if (asOfDate) {
    const d = toUtcDateOnly(asOfDate);
    if (d) return d;
  }
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.format(now).split('-');
  return new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
}

/**
 * Single shared decision rule for term coverage, renewal outcome, follow-up work,
 * and live expired-alert eligibility as of a given business date.
 */
export function evaluateTermStatus(
  input: TermStatusInput,
  asOfDateInput?: Date | string | null,
  timezone = 'Asia/Kolkata',
): EvaluatedTermStatus {
  const asOf = getBusinessDateUtc(asOfDateInput, timezone);
  const start = toUtcDateOnly(input.startDate);
  const end = toUtcDateOnly(input.expiryDate);
  const cancelledAt = toUtcDateOnly(input.cancelledAt);
  const rawStatus = (input.status || '').toUpperCase();
  const rawOutcome = (input.renewalOutcome || '').toUpperCase();
  const reasons: string[] = [];

  // 1. Term Coverage Dimension
  let coverageStatus: TermCoverageStatus = 'UNKNOWN';
  if (rawStatus === 'VOID') {
    coverageStatus = 'VOID';
    reasons.push('Policy term marked VOID');
  } else if (rawStatus === 'CANCELLED' && (!cancelledAt || asOf.getTime() >= cancelledAt.getTime())) {
    coverageStatus = 'CANCELLED';
    reasons.push(cancelledAt ? `Cancelled effective ${cancelledAt.toISOString().slice(0, 10)}` : 'Policy term marked CANCELLED');
  } else if (!start || !end || input.isDateUnreliable) {
    coverageStatus = 'UNKNOWN';
    reasons.push('Start or expiry date is missing or unreliable');
  } else if (asOf.getTime() < start.getTime()) {
    coverageStatus = 'SCHEDULED';
    reasons.push(`Scheduled to start on ${start.toISOString().slice(0, 10)}`);
  } else if (asOf.getTime() <= end.getTime()) {
    coverageStatus = 'IN_FORCE';
    reasons.push(`In force through inclusive end ${end.toISOString().slice(0, 10)}`);
  } else {
    coverageStatus = 'ENDED';
    reasons.push(`Coverage interval ended on ${end.toISOString().slice(0, 10)}`);
  }

  // 2. Renewal Outcome Dimension
  let renewalOutcome: TermRenewalOutcome = 'UNKNOWN';
  const hasSuccessor = Boolean(input.hasConfirmedSuccessor) || rawStatus === 'RENEWED' || rawOutcome === 'RENEWED' || rawOutcome === 'REPLACED';
  const isPendingVerif = Boolean(input.pendingVerificationType) || rawOutcome === 'PENDING_VERIFICATION';

  if (hasSuccessor && !isPendingVerif) {
    renewalOutcome = input.successorChangedInsurerOrProduct || rawOutcome === 'REPLACED' ? 'REPLACED' : 'RENEWED';
    reasons.push(`Confirmed successor linked (${renewalOutcome})`);
  } else if (isPendingVerif) {
    renewalOutcome = 'PENDING_VERIFICATION';
    reasons.push(
      input.pendingVerificationType === 'POLICY_DONE'
        ? 'Policy reported — verify new policy (User Decision 1)'
        : 'Payment reported — verify new policy (User Decision 1)',
    );
  } else if (input.isEligibleForRenewal === false || rawOutcome === 'NON_RENEWABLE') {
    renewalOutcome = 'NON_RENEWABLE';
    reasons.push('Product or term marked non-renewable');
  } else if (rawOutcome === 'LOST' || rawOutcome === 'DECLINED' || rawOutcome === 'EXTENDED' || rawOutcome === 'AWAITING_RESPONSE') {
    renewalOutcome = rawOutcome as TermRenewalOutcome;
    reasons.push(`Documented outcome: ${renewalOutcome}`);
  } else if (input.successorLinkConfidence === 'POSSIBLE') {
    renewalOutcome = 'AWAITING_RESPONSE';
    reasons.push('Possible successor candidate awaiting human verification');
  }

  // 3. Follow-up Work Dimension
  let followUpStatus: FollowUpWorkStatus = 'SCHEDULED';
  if (renewalOutcome === 'RENEWED' || renewalOutcome === 'REPLACED' || coverageStatus === 'CANCELLED' || coverageStatus === 'VOID') {
    followUpStatus = 'SUPERSEDED';
    reasons.push('Follow-up superseded by confirmed renewal, cancellation, or void');
  } else if (renewalOutcome === 'LOST' || renewalOutcome === 'DECLINED' || renewalOutcome === 'NON_RENEWABLE') {
    followUpStatus = 'COMPLETED';
  } else if (renewalOutcome === 'PENDING_VERIFICATION') {
    followUpStatus = 'AWAITING_REVIEW';
  } else if (input.successorLinkConfidence === 'POSSIBLE' || coverageStatus === 'UNKNOWN') {
    followUpStatus = 'AWAITING_REVIEW';
  } else {
    const nextFu = toUtcDateOnly(input.recordedNextFollowUpDate);
    if (nextFu) {
      if (nextFu.getTime() < asOf.getTime()) followUpStatus = 'OVERDUE';
      else if (nextFu.getTime() === asOf.getTime()) followUpStatus = 'DUE';
      else followUpStatus = 'SCHEDULED';
    } else if (coverageStatus === 'ENDED') {
      followUpStatus = 'OVERDUE';
    }
  }

  // 4. Live Expired Alert Eligibility (Never fire for renewed/replaced/pending-verification/non-renewable/possible-successor)
  const suppressedOutcomes = new Set<TermRenewalOutcome>([
    'RENEWED',
    'REPLACED',
    'PENDING_VERIFICATION',
    'LOST',
    'DECLINED',
    'NON_RENEWABLE',
    'EXTENDED',
  ]);
  const isLiveExpiredAlertEligible =
    coverageStatus === 'ENDED' &&
    !suppressedOutcomes.has(renewalOutcome) &&
    input.successorLinkConfidence !== 'POSSIBLE' &&
    input.isEligibleForRenewal !== false;

  // 5. Display status for UI
  let displayStatus = 'ACTIVE';
  if (coverageStatus === 'CANCELLED' || coverageStatus === 'VOID') {
    displayStatus = coverageStatus;
  } else if (renewalOutcome === 'RENEWED' || renewalOutcome === 'REPLACED') {
    displayStatus = renewalOutcome;
  } else if (renewalOutcome === 'PENDING_VERIFICATION') {
    displayStatus = 'PENDING_VERIFICATION';
  } else if (coverageStatus === 'SCHEDULED') {
    displayStatus = 'SCHEDULED';
  } else if (coverageStatus === 'ENDED') {
    displayStatus = renewalOutcome === 'LOST' ? 'LOST' : 'EXPIRED';
  } else if (coverageStatus === 'UNKNOWN') {
    displayStatus = 'REVIEW_REQUIRED';
  }

  return {
    coverageStatus,
    renewalOutcome,
    followUpStatus,
    isLiveExpiredAlertEligible,
    isPendingVerification: renewalOutcome === 'PENDING_VERIFICATION',
    isActiveOnAsOfDate: coverageStatus === 'IN_FORCE',
    displayStatus,
    reasons,
  };
}

export interface ReminderRuleConfig {
  enabled?: boolean;
  daysBeforeExpiry?: number | null;
  sourceLabel?: string;
}

export interface ComputedReminderResult {
  nextReminderDate: Date | null;
  reminderSource: ReminderSource;
  ruleApplied: string;
  isAlreadyPastDue: boolean;
  needsReview: boolean;
}

/**
 * Implements User Decision 2:
 * 1) Valid recorded callback/next follow-up date
 * 2) Existing reminder configuration (org/branch/product precedence), preserving explicit disable & 0-day rule
 * 3) 45 calendar days before valid policy end date
 */
export function computeNextReminderDate(params: {
  expiryDate: Date | string | null | undefined;
  recordedNextDate?: Date | string | null | undefined;
  isEndDateUnreliable?: boolean;
  configuredRule?: ReminderRuleConfig | null;
  asOfDate?: Date | string | null;
  timezone?: string;
}): ComputedReminderResult {
  const asOf = getBusinessDateUtc(params.asOfDate, params.timezone || 'Asia/Kolkata');
  const end = toUtcDateOnly(params.expiryDate);
  const recorded = toUtcDateOnly(params.recordedNextDate);

  if (params.isEndDateUnreliable || !end) {
    return {
      nextReminderDate: null,
      reminderSource: 'DATE_UNRELIABLE',
      ruleApplied: 'End date missing or unreliable — flagged for date verification',
      isAlreadyPastDue: false,
      needsReview: true,
    };
  }

  // 1. Valid recorded callback takes priority
  if (recorded) {
    return {
      nextReminderDate: recorded,
      reminderSource: 'RECORDED',
      ruleApplied: `Recorded next follow-up date (${recorded.toISOString().slice(0, 10)})`,
      isAlreadyPastDue: recorded.getTime() < asOf.getTime(),
      needsReview: false,
    };
  }

  // 2. Existing reminder configuration
  if (params.configuredRule) {
    const cfg = params.configuredRule;
    if (cfg.enabled === false || cfg.daysBeforeExpiry === null) {
      return {
        nextReminderDate: null,
        reminderSource: 'NONE',
        ruleApplied: `${cfg.sourceLabel || 'Configured rule'}: explicitly disabled`,
        isAlreadyPastDue: false,
        needsReview: false,
      };
    }
    if (typeof cfg.daysBeforeExpiry === 'number' && Number.isInteger(cfg.daysBeforeExpiry) && cfg.daysBeforeExpiry >= 0) {
      const dt = cfg.daysBeforeExpiry === 0 ? end : subtractDaysUtc(end, cfg.daysBeforeExpiry);
      return {
        nextReminderDate: dt,
        reminderSource: 'APPLICATION_RULE',
        ruleApplied: `${cfg.sourceLabel || 'Configured rule'}: ${cfg.daysBeforeExpiry} calendar days before expiry`,
        isAlreadyPastDue: dt.getTime() < asOf.getTime(),
        needsReview: false,
      };
    }
    return {
      nextReminderDate: null,
      reminderSource: 'DATE_UNRELIABLE',
      ruleApplied: 'Configured reminder rule could not be interpreted',
      isAlreadyPastDue: false,
      needsReview: true,
    };
  }

  // 3. 45-day calendar fallback
  const fallbackDt = subtractDaysUtc(end, 45);
  return {
    nextReminderDate: fallbackDt,
    reminderSource: 'FALLBACK_45_DAYS',
    ruleApplied: '45-calendar-day fallback (expiryDate - 45 days)',
    isAlreadyPastDue: fallbackDt.getTime() < asOf.getTime(),
    needsReview: false,
  };
}

export function evaluateCustomerRelationshipSummary(
  terms: TermStatusInput[],
  asOfDate?: Date | string | null,
  timezone = 'Asia/Kolkata',
) {
  let activeRisksCount = 0;
  let scheduledRisksCount = 0;
  let endedRisksCount = 0;
  let pendingVerificationCount = 0;
  let renewedCount = 0;
  let lostCount = 0;

  for (const t of terms) {
    const ev = evaluateTermStatus(t, asOfDate, timezone);
    if (ev.coverageStatus === 'IN_FORCE') activeRisksCount++;
    else if (ev.coverageStatus === 'SCHEDULED') scheduledRisksCount++;
    if (ev.renewalOutcome === 'RENEWED' || ev.renewalOutcome === 'REPLACED') renewedCount++;
    if (ev.isPendingVerification) pendingVerificationCount++;
    if (ev.renewalOutcome === 'LOST') lostCount++;
    if (ev.isLiveExpiredAlertEligible) endedRisksCount++;
  }

  const overallLabel =
    activeRisksCount > 0
      ? 'ACTIVE'
      : scheduledRisksCount > 0
        ? 'FUTURE_COVER'
        : pendingVerificationCount > 0
          ? 'PENDING_VERIFICATION'
          : endedRisksCount > 0
            ? 'ENDED'
            : renewedCount > 0
              ? 'HISTORICAL'
              : 'PROSPECT';

  return {
    activeRisksCount,
    scheduledRisksCount,
    endedRisksCount,
    pendingVerificationCount,
    renewedCount,
    lostCount,
    overallLabel,
  };
}
