import { vi } from 'vitest';

export const IST_TIMEZONE = 'Asia/Kolkata' as const;

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Formats a Date or ISO timestamp into a zero-shift `YYYY-MM-DD` date string
 * interpreted in `Asia/Kolkata` (IST, UTC+05:30).
 */
export function toIstDateString(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp for toIstDateString: "${String(input)}"`);
  }

  const parts = istDateFormatter.formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error('Failed to extract Asia/Kolkata date parts from timestamp');
  }

  return `${year}-${month}-${day}`;
}

/**
 * Strictly validates a calendar date-only string (`YYYY-MM-DD`) without relying
 * on local timezone parsing. Rejects timestamps and impossible dates (e.g. Feb 30).
 */
export function assertValidDateOnly(value: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Invalid date-only value: expected string, received ${typeof value}`);
  }
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) {
    throw new Error(`Invalid date-only value "${value}": expected strict YYYY-MM-DD format`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));

  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${value}"`);
  }

  return value;
}

/**
 * Computes the Indian Financial Year (`YYYY-YY`, April–March) from a validated
 * date-only string (`YYYY-MM-DD`) with zero timezone shift.
 */
export function getIndianFinancialYear(dateOnly: string): string {
  const validated = assertValidDateOnly(dateOnly);
  const year = Number(validated.slice(0, 4));
  const month = Number(validated.slice(5, 7));

  const startYear = month >= 4 ? year : year - 1;
  const endYearSuffix = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearSuffix}`;
}

/**
 * Runs a synchronous or async callback under a deterministically frozen system
 * clock (`Date.now()` and `new Date()`), always restoring real timers in `finally`.
 */
export async function withFrozenClock<T>(
  isoTimestamp: string | Date,
  fn: () => T | Promise<T>,
): Promise<T> {
  const frozenDate = typeof isoTimestamp === 'string' ? new Date(isoTimestamp) : isoTimestamp;
  if (!(frozenDate instanceof Date) || Number.isNaN(frozenDate.getTime())) {
    throw new Error(`Invalid frozen clock timestamp: "${String(isoTimestamp)}"`);
  }

  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(frozenDate);
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}
