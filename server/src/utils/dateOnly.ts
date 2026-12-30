import { AppError } from '@/utils/appError.js';

export const FIRM_TIMEZONE_DEFAULT = 'Asia/Kolkata' as const;
export const INDIA_FY_START_MONTH = 4 as const;

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const FY_PATTERN = /^(\d{4})-(\d{2})$/;
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: FIRM_TIMEZONE_DEFAULT,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns true strictly for valid calendar `YYYY-MM-DD` date-only strings.
 * Rejects timestamps and impossible dates (e.g. `2026-02-30`, `2025-02-29`).
 */
export function isValidDateOnly(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

/**
 * Parses a strict `YYYY-MM-DD` string into UTC midnight (`T00:00:00.000Z`)
 * with zero timezone shift.
 */
export function parseDateOnlyToUtcMidnight(value: string): Date {
  if (!isValidDateOnly(value)) {
    throw AppError.validationError(`Invalid date-only value "${value}". Expected YYYY-MM-DD.`);
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

/**
 * Formats a `Date` using its UTC calendar components (`YYYY-MM-DD`).
 */
export function formatUtcDateToDateOnly(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw AppError.validationError('Invalid Date instance for date-only formatting');
  }
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns true iff the given `Date` is valid and sits exactly at UTC midnight.
 */
export function isUtcMidnightDate(date: Date): boolean {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return false;
  }
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

/**
 * Formats an instant (default `new Date()`) as the current `YYYY-MM-DD`
 * calendar date in `Asia/Kolkata` (IST, UTC+05:30).
 */
export function getCurrentIstDateOnly(now: Date = new Date()): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw AppError.validationError('Invalid Date instance for IST date conversion');
  }
  const parts = istDateFormatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new Error('Failed to extract Asia/Kolkata date parts');
  }
  return `${year}-${month}-${day}`;
}

/**
 * Computes the Indian Financial Year (`YYYY-YY`, April–March) from a validated
 * `YYYY-MM-DD` date-only string.
 */
export function getIndianFinancialYear(dateOnly: string): string {
  if (!isValidDateOnly(dateOnly)) {
    throw AppError.validationError(`Invalid date-only value "${dateOnly}". Expected YYYY-MM-DD.`);
  }
  const year = Number(dateOnly.slice(0, 4));
  const month = Number(dateOnly.slice(5, 7));
  const startYear = month >= INDIA_FY_START_MONTH ? year : year - 1;
  const endYearSuffix = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearSuffix}`;
}

/**
 * Returns inclusive April 1 -> March 31 bounds for a valid consecutive FY code
 * such as `"2026-27"`.
 */
export function getFinancialYearBounds(fy: string): { startDate: string; endDate: string } {
  const match = FY_PATTERN.exec(fy);
  if (!match) {
    throw AppError.validationError(`Invalid financial year "${fy}". Expected YYYY-YY.`);
  }
  const startYear = Number(match[1]);
  const endSuffix = Number(match[2]);
  const expectedEndSuffix = (startYear + 1) % 100;
  if (endSuffix !== expectedEndSuffix) {
    throw AppError.validationError(
      `Invalid financial year "${fy}". End suffix must be consecutive (${String(expectedEndSuffix).padStart(2, '0')}).`,
    );
  }
  return {
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
  };
}

/**
 * Lexicographically compares two validated `YYYY-MM-DD` date-only strings.
 */
export function compareDateOnly(a: string, b: string): -1 | 0 | 1 {
  if (!isValidDateOnly(a) || !isValidDateOnly(b)) {
    throw AppError.validationError('compareDateOnly requires valid YYYY-MM-DD strings');
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Checks half-open W.E.F. range membership: `effectiveFrom <= target < effectiveTo`
 * (or unbounded upper end when `effectiveTo` is `null`/`undefined`).
 */
export function isDateOnlyWithinHalfOpenRange(
  target: string,
  effectiveFrom: string,
  effectiveTo?: string | null,
): boolean {
  if (!isValidDateOnly(target) || !isValidDateOnly(effectiveFrom)) {
    throw AppError.validationError('Range check requires valid YYYY-MM-DD strings');
  }
  if (target < effectiveFrom) {
    return false;
  }
  if (effectiveTo !== undefined && effectiveTo !== null) {
    if (!isValidDateOnly(effectiveTo)) {
      throw AppError.validationError(
        `Invalid effectiveTo date-only value "${effectiveTo}". Expected YYYY-MM-DD.`,
      );
    }
    if (effectiveTo <= effectiveFrom) {
      throw AppError.validationError('effectiveTo must be strictly after effectiveFrom');
    }
    return target < effectiveTo;
  }
  return true;
}

/**
 * Strictly validates a 24-hour time-of-day string (`HH:mm`, `00:00`–`23:59`).
 */
export function isValidTimeOfDay(value: string): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  return TIME_OF_DAY_PATTERN.test(value);
}

/**
 * Computes duration in minutes between two same-day `HH:mm` values (`end > start`).
 */
export function calculateDurationMinutes(startTime: string, endTime: string): number {
  const startMatch = TIME_OF_DAY_PATTERN.exec(startTime);
  const endMatch = TIME_OF_DAY_PATTERN.exec(endTime);
  if (!startMatch || !endMatch) {
    throw AppError.validationError('startTime and endTime must match HH:mm (00:00–23:59)');
  }
  const startMinutes = Number(startMatch[1]) * 60 + Number(startMatch[2]);
  const endMinutes = Number(endMatch[1]) * 60 + Number(endMatch[2]);
  if (endMinutes <= startMinutes) {
    throw AppError.validationError('endTime must be strictly after startTime');
  }
  return endMinutes - startMinutes;
}
