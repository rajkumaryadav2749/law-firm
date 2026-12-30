import { describe, expect, it } from 'vitest';

import {
  assertValidDateOnly,
  getIndianFinancialYear,
  toIstDateString,
  withFrozenClock,
} from '../helpers/clock.js';

describe('Asia/Kolkata clock and date-only helpers', () => {
  it('handles the IST midnight April 1 financial year boundary without -1 day shift', () => {
    const oneMsBeforeFyStart = '2026-03-31T18:29:59.999Z';
    const exactFyStart = '2026-03-31T18:30:00.000Z';

    const beforeDate = toIstDateString(oneMsBeforeFyStart);
    const exactDate = toIstDateString(exactFyStart);

    expect(beforeDate).toBe('2026-03-31');
    expect(getIndianFinancialYear(beforeDate)).toBe('2025-26');

    expect(exactDate).toBe('2026-04-01');
    expect(getIndianFinancialYear(exactDate)).toBe('2026-27');
  });

  it('computes Indian Financial Years across calendar year boundaries', () => {
    expect(getIndianFinancialYear('2026-01-01')).toBe('2025-26');
    expect(getIndianFinancialYear('2026-12-31')).toBe('2026-27');
    expect(getIndianFinancialYear('2024-02-29')).toBe('2023-24');
  });

  it('rejects timestamps and impossible calendar dates in assertValidDateOnly', () => {
    expect(assertValidDateOnly('2026-04-01')).toBe('2026-04-01');
    expect(() => assertValidDateOnly('2026-04-01T00:00:00.000Z')).toThrow(/YYYY-MM-DD/);
    expect(() => assertValidDateOnly('2026-02-30')).toThrow(/Invalid calendar date/);
    expect(() => assertValidDateOnly('2025-02-29')).toThrow(/Invalid calendar date/);
    expect(() => assertValidDateOnly('2026-13-01')).toThrow(/Invalid calendar date/);
    expect(() => toIstDateString('not-a-timestamp')).toThrow(/Invalid timestamp/);
  });

  it('freezes and always restores the system clock even when the callback throws', async () => {
    const frozenIso = '2026-03-31T18:30:00.000Z';

    const observed = await withFrozenClock(frozenIso, () => ({
      iso: new Date().toISOString(),
      istDate: toIstDateString(),
    }));
    expect(observed).toEqual({
      iso: frozenIso,
      istDate: '2026-04-01',
    });

    await expect(
      withFrozenClock(frozenIso, async () => {
        expect(Date.now()).toBe(Date.parse(frozenIso));
        throw new Error('simulated failure');
      }),
    ).rejects.toThrow('simulated failure');

    // System clock must be restored after the throwing callback exits
    expect(Math.abs(Date.now() - Date.parse(frozenIso))).toBeGreaterThan(1_000);
  });
});
