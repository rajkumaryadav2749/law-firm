import { describe, expect, it } from 'vitest';

import {
  calculateDurationMinutes,
  compareDateOnly,
  FIRM_TIMEZONE_DEFAULT,
  formatUtcDateToDateOnly,
  getCurrentIstDateOnly,
  getFinancialYearBounds,
  getIndianFinancialYear,
  INDIA_FY_START_MONTH,
  isDateOnlyWithinHalfOpenRange,
  isUtcMidnightDate,
  isValidDateOnly,
  isValidTimeOfDay,
  parseDateOnlyToUtcMidnight,
} from '@/utils/dateOnly.js';

describe('Asia/Kolkata date-only, FY & time-of-day utilities', () => {
  it('validates strict YYYY-MM-DD calendar dates including leap days', () => {
    expect(FIRM_TIMEZONE_DEFAULT).toBe('Asia/Kolkata');
    expect(INDIA_FY_START_MONTH).toBe(4);
    expect(isValidDateOnly('2026-04-01')).toBe(true);
    expect(isValidDateOnly('2024-02-29')).toBe(true);
    expect(isValidDateOnly('2025-02-29')).toBe(false);
    expect(isValidDateOnly('2026-02-30')).toBe(false);
    expect(isValidDateOnly('2026-13-01')).toBe(false);
    expect(isValidDateOnly('2026-04-01T00:00:00.000Z')).toBe(false);
  });

  it('round-trips UTC midnight Dates with zero timezone shift', () => {
    const parsed = parseDateOnlyToUtcMidnight('2026-04-01');
    expect(parsed.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(isUtcMidnightDate(parsed)).toBe(true);
    expect(isUtcMidnightDate(new Date('2026-04-01T05:30:00.000Z'))).toBe(false);
    expect(formatUtcDateToDateOnly(parsed)).toBe('2026-04-01');
    expect(() => parseDateOnlyToUtcMidnight('2026-02-30')).toThrow(/Invalid date-only/);
  });

  it('computes exact IST date and April–March FY across UTC midnight boundary', () => {
    const beforeFy = getCurrentIstDateOnly(new Date('2026-03-31T18:29:59.999Z'));
    const exactFy = getCurrentIstDateOnly(new Date('2026-03-31T18:30:00.000Z'));

    expect(beforeFy).toBe('2026-03-31');
    expect(getIndianFinancialYear(beforeFy)).toBe('2025-26');
    expect(exactFy).toBe('2026-04-01');
    expect(getIndianFinancialYear(exactFy)).toBe('2026-27');

    expect(getFinancialYearBounds('2026-27')).toEqual({
      startDate: '2026-04-01',
      endDate: '2027-03-31',
    });
    expect(() => getFinancialYearBounds('2026-28')).toThrow(/consecutive/);
    expect(() => getFinancialYearBounds('2026/27')).toThrow(/Invalid financial year/);
  });

  it('compares dates and evaluates half-open W.E.F. ranges [effectiveFrom, effectiveTo)', () => {
    expect(compareDateOnly('2026-03-31', '2026-04-01')).toBe(-1);
    expect(compareDateOnly('2026-04-01', '2026-04-01')).toBe(0);
    expect(compareDateOnly('2026-04-02', '2026-04-01')).toBe(1);

    expect(isDateOnlyWithinHalfOpenRange('2026-03-31', '2026-04-01', '2027-04-01')).toBe(false);
    expect(isDateOnlyWithinHalfOpenRange('2026-04-01', '2026-04-01', '2027-04-01')).toBe(true);
    expect(isDateOnlyWithinHalfOpenRange('2027-03-31', '2026-04-01', '2027-04-01')).toBe(true);
    expect(isDateOnlyWithinHalfOpenRange('2027-04-01', '2026-04-01', '2027-04-01')).toBe(false);
    expect(isDateOnlyWithinHalfOpenRange('2030-01-01', '2026-04-01', null)).toBe(true);
    expect(() => isDateOnlyWithinHalfOpenRange('2026-05-01', '2026-05-01', '2026-05-01')).toThrow(
      /strictly after/,
    );
  });

  it('validates HH:mm time-of-day strings and computes same-day duration minutes', () => {
    expect(isValidTimeOfDay('00:00')).toBe(true);
    expect(isValidTimeOfDay('23:59')).toBe(true);
    expect(isValidTimeOfDay('24:00')).toBe(false);
    expect(isValidTimeOfDay('9:30')).toBe(false);
    expect(calculateDurationMinutes('10:15', '11:45')).toBe(90);
    expect(() => calculateDurationMinutes('11:00', '11:00')).toThrow(/strictly after/);
    expect(() => calculateDurationMinutes('12:00', '11:00')).toThrow(/strictly after/);
  });
});
