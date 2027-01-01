import {
  APPROVAL_TARGET_TYPES,
  type ApprovalTargetType,
  type FirmStatus,
} from '@/constants/enums.js';
import {
  APPROVAL_FLAG_API_ALIASES,
  type FirmApprovalFlags,
  type FirmPrivacyFlags,
} from '@/models/platform/firmSettings.model.js';
import { AppError } from '@/utils/appError.js';
import {
  formatUtcDateToDateOnly,
  getCurrentIstDateOnly,
  isValidDateOnly,
  parseDateOnlyToUtcMidnight,
} from '@/utils/dateOnly.js';

export { APPROVAL_FLAG_API_ALIASES, APPROVAL_TARGET_TYPES, type ApprovalTargetType };

export const MAX_POLICY_SCHEDULE_DAYS_AHEAD = 365 as const;
const MS_PER_DAY = 86_400_000;

export const HISTORICAL_IMMUTABLE_RECORD_STATUSES = Object.freeze([
  'approved',
  'finalized',
  'posted',
  'notRequired',
  'cancelled',
  'rejected',
] as const);

const HISTORICAL_STATUS_SET = new Set<string>(HISTORICAL_IMMUTABLE_RECORD_STATUSES);

export interface ScheduledApprovalChangeLike {
  targetValue: boolean;
  effectiveFrom: string;
}

export interface FirmPolicySettingsSnapshot {
  approvalFlags: FirmApprovalFlags;
  scheduledApprovalChanges?: Partial<
    Record<ApprovalTargetType, ScheduledApprovalChangeLike>
  > | null;
  privacyFlags: FirmPrivacyFlags;
}

export interface EffectiveApprovalFlagsWithAliases {
  flags: Readonly<FirmApprovalFlags>;
  aliases: Readonly<{
    expenseRequiresApproval: boolean;
    counselFeeOverrideRequiresApproval: boolean;
    invoiceFinalizationRequiresApproval: boolean;
    financialAdjustmentRequiresApproval: boolean;
    creditNoteRequiresApproval: boolean;
  }>;
  asOfDateOnly: string;
}

export type SuperAdminFinanceSummaryDecision =
  | {
      readonly allowed: false;
      readonly reason: 'FIRM_NOT_ACTIVE' | 'FIRM_OPTED_OUT';
      readonly summaryScope: 'none';
      readonly underlyingDetailsAccessible: false;
    }
  | {
      readonly allowed: true;
      readonly reason: 'EXPLICIT_FIRM_OPT_IN';
      readonly summaryScope: 'aggregatedSummaryOnly';
      readonly underlyingDetailsAccessible: false;
    };

/**
 * Validates a prospective policy `effectiveFrom` date-only string (`YYYY-MM-DD`,
 * `Asia/Kolkata`, zero timezone shift). Rejects past dates and dates beyond
 * 365 days ahead with `400 VALIDATION_ERROR`.
 */
export function validatePolicyEffectiveFromDate(
  effectiveFrom: string,
  todayIstDateOnly: string = getCurrentIstDateOnly(),
): string {
  const trimmed = effectiveFrom.trim();
  if (!isValidDateOnly(trimmed)) {
    throw AppError.validationError(
      `Invalid effectiveFrom date "${effectiveFrom}". Expected YYYY-MM-DD.`,
    );
  }
  if (!isValidDateOnly(todayIstDateOnly)) {
    throw AppError.validationError(
      `Invalid reference date "${todayIstDateOnly}". Expected YYYY-MM-DD.`,
    );
  }
  if (trimmed < todayIstDateOnly) {
    throw AppError.validationError(
      'Settings policy effective date cannot be in the past; changes apply prospectively only',
    );
  }

  const maxDate = formatUtcDateToDateOnly(
    new Date(
      parseDateOnlyToUtcMidnight(todayIstDateOnly).getTime() +
        MAX_POLICY_SCHEDULE_DAYS_AHEAD * MS_PER_DAY,
    ),
  );
  if (trimmed > maxDate) {
    throw AppError.validationError(
      `Settings policy effective date cannot be more than ${MAX_POLICY_SCHEDULE_DAYS_AHEAD} days in the future`,
    );
  }

  return trimmed;
}

/**
 * Resolves all 5 approval flags prospectively as of `asOfDateOnly` (defaulting
 * to today in `Asia/Kolkata`). Any scheduled transition with
 * `effectiveFrom <= asOfDateOnly` supersedes the base flag value.
 */
export function resolveEffectiveApprovalFlags(
  settings: Pick<FirmPolicySettingsSnapshot, 'approvalFlags' | 'scheduledApprovalChanges'>,
  asOfDateOnly: string = getCurrentIstDateOnly(),
): EffectiveApprovalFlagsWithAliases {
  if (!isValidDateOnly(asOfDateOnly)) {
    throw AppError.validationError(`Invalid asOfDateOnly "${asOfDateOnly}". Expected YYYY-MM-DD.`);
  }

  const resolved: FirmApprovalFlags = {
    expense: settings.approvalFlags.expense,
    counselFeeOverride: settings.approvalFlags.counselFeeOverride,
    invoiceFinalization: settings.approvalFlags.invoiceFinalization,
    financialAdjustment: settings.approvalFlags.financialAdjustment,
    creditNote: settings.approvalFlags.creditNote,
  };

  const scheduled = settings.scheduledApprovalChanges;
  if (scheduled) {
    for (const key of APPROVAL_TARGET_TYPES) {
      const pending = scheduled[key];
      if (
        pending &&
        isValidDateOnly(pending.effectiveFrom) &&
        pending.effectiveFrom <= asOfDateOnly
      ) {
        resolved[key] = pending.targetValue;
      }
    }
  }

  return Object.freeze({
    flags: Object.freeze(resolved),
    aliases: Object.freeze({
      [APPROVAL_FLAG_API_ALIASES.expense]: resolved.expense,
      [APPROVAL_FLAG_API_ALIASES.counselFeeOverride]: resolved.counselFeeOverride,
      [APPROVAL_FLAG_API_ALIASES.invoiceFinalization]: resolved.invoiceFinalization,
      [APPROVAL_FLAG_API_ALIASES.financialAdjustment]: resolved.financialAdjustment,
      [APPROVAL_FLAG_API_ALIASES.creditNote]: resolved.creditNote,
    }),
    asOfDateOnly,
  });
}

/**
 * Returns whether a NEW/unsubmitted record requires single-level approval as of
 * `recordBusinessDateOnly` (defaults to today IST).
 */
export function isApprovalRequiredForNewRecord(
  settings: Pick<FirmPolicySettingsSnapshot, 'approvalFlags' | 'scheduledApprovalChanges'>,
  targetType: ApprovalTargetType,
  recordBusinessDateOnly?: string,
): boolean {
  const effective = resolveEffectiveApprovalFlags(settings, recordBusinessDateOnly);
  return effective.flags[targetType];
}

/**
 * Guards historical immutability: toggling a firm's approval flag NEVER
 * retroactively re-opens records already in an approved, finalized, posted,
 * notRequired, cancelled, or rejected state (`C22-05`, `TEN-05`).
 */
export function assertHistoricalRecordUnaffectedByPolicyChange(recordStatus: string): {
  readonly unaffected: true;
  readonly recordStatus: string;
} {
  if (!HISTORICAL_STATUS_SET.has(recordStatus)) {
    throw AppError.validationError(
      `Record status "${recordStatus}" is not a completed historical state; evaluate prospective policy via isApprovalRequiredForNewRecord()`,
    );
  }
  return Object.freeze({
    unaffected: true,
    recordStatus,
  });
}

/**
 * Evaluates the Super Admin opt-in firm finance-summary gate (`TEN-008`,
 * `TEN-009`, `RC-06`). Default `allowGroupFinanceSummary: false` denies access;
 * suspended/archived firms always deny access; opt-in grants ONLY aggregated
 * summary scope and NEVER grants access to client/counsel/project/strategy rows.
 */
export function evaluateSuperAdminFinanceSummaryAccess(input: {
  firmStatus: FirmStatus;
  privacyFlags: Pick<FirmPrivacyFlags, 'allowGroupFinanceSummary'> | null | undefined;
}): SuperAdminFinanceSummaryDecision {
  if (input.firmStatus !== 'active') {
    return Object.freeze({
      allowed: false,
      reason: 'FIRM_NOT_ACTIVE',
      summaryScope: 'none',
      underlyingDetailsAccessible: false,
    });
  }

  if (input.privacyFlags?.allowGroupFinanceSummary !== true) {
    return Object.freeze({
      allowed: false,
      reason: 'FIRM_OPTED_OUT',
      summaryScope: 'none',
      underlyingDetailsAccessible: false,
    });
  }

  return Object.freeze({
    allowed: true,
    reason: 'EXPLICIT_FIRM_OPT_IN',
    summaryScope: 'aggregatedSummaryOnly',
    underlyingDetailsAccessible: false,
  });
}
