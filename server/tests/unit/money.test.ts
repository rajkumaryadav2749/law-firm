import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  addMoney,
  assertBalancedJournalLines,
  assertGrossTdsNetInvariant,
  assertNonNegativeMoney,
  calculatePercentage,
  compareMoney,
  divMoney,
  formatMoney,
  fromDecimal128,
  isNegativeMoney,
  isPositiveMoney,
  isZeroMoney,
  mulMoney,
  roundInvoiceTotalHalfUp,
  subMoney,
  sumMoney,
  toDecimal128,
  toMoneyDecimal,
} from '@/utils/money.js';

describe('exact Decimal128 & decimal.js money utilities', () => {
  it('avoids IEEE-754 float errors and rejects raw JS numbers at runtime', () => {
    expect(addMoney('0.1', '0.2')).toBe('0.30');
    expect(subMoney('1000.00', '999.90')).toBe('0.10');
    expect(mulMoney('1250.50', '3')).toBe('3751.50');
    expect(divMoney('100.00', '3')).toBe('33.33');
    expect(sumMoney(['10.10', '20.20', '30.30'])).toBe('60.60');
    expect(compareMoney('100.50', '100.5')).toBe(0);
    expect(isZeroMoney('-0.00')).toBe(true);
    expect(isPositiveMoney('0.01')).toBe(true);
    expect(isNegativeMoney('-0.01')).toBe(true);

    expect(() => toMoneyDecimal(0.1 as unknown as string)).toThrow(/JS number is prohibited/);
    expect(() => addMoney(10 as unknown as string, '5.00')).toThrow(/JS number is prohibited/);
    expect(() => toMoneyDecimal('1e5')).toThrow(/Invalid monetary decimal string/);
    expect(() => toMoneyDecimal('abc')).toThrow(/Invalid monetary decimal string/);
    expect(() => divMoney('100.00', '0')).toThrow(/Division by zero/);
    expect(() => assertNonNegativeMoney('-0.01')).toThrow(/non-negative/);
  });

  it('round-trips BSON Decimal128 and normalizes -0.00 cleanly', () => {
    const dec = toDecimal128('125000.75', 2);
    expect(dec).toBeInstanceOf(mongoose.Types.Decimal128);
    expect(fromDecimal128(dec)).toBe('125000.75');
    expect(fromDecimal128(null)).toBeNull();
    expect(formatMoney('-0.00')).toBe('0.00');
    expect(toDecimal128('-0.00', 2).toString()).toBe('0.00');
  });

  it('computes GST, CGST/SGST, and TDS percentages exactly', () => {
    expect(calculatePercentage('10000.00', '18')).toBe('1800.00');
    expect(calculatePercentage('10000.00', '9')).toBe('900.00');
    expect(calculatePercentage('25555.55', '10')).toBe('2555.56');
    expect(() => calculatePercentage('1000.00', '101')).toThrow(/between 0 and 100/);
  });

  it('applies half-up nearest-rupee invoice roundOff (C22-03)', () => {
    const up = roundInvoiceTotalHalfUp('100.50');
    expect(up).toEqual({ rawTotal: '100.50', roundedTotal: '101.00', roundOff: '0.50' });
    expect(addMoney(up.rawTotal, up.roundOff)).toBe(up.roundedTotal);

    const down = roundInvoiceTotalHalfUp('100.49');
    expect(down).toEqual({ rawTotal: '100.49', roundedTotal: '100.00', roundOff: '-0.49' });
    expect(addMoney(down.rawTotal, down.roundOff)).toBe(down.roundedTotal);

    const exact = roundInvoiceTotalHalfUp('100.00');
    expect(exact).toEqual({ rawTotal: '100.00', roundedTotal: '100.00', roundOff: '0.00' });

    const larger = roundInvoiceTotalHalfUp('15250.50');
    expect(larger).toEqual({ rawTotal: '15250.50', roundedTotal: '15251.00', roundOff: '0.50' });
  });

  it('enforces Gross = TDS + Net settlement invariant (L-05)', () => {
    expect(
      assertGrossTdsNetInvariant({ gross: '10000.00', tds: '1000.00', net: '9000.00' }),
    ).toEqual({ gross: '10000.00', tds: '1000.00', net: '9000.00' });

    expect(() =>
      assertGrossTdsNetInvariant({ gross: '10000.00', tds: '1000.00', net: '8999.99' }),
    ).toThrow(/Gross amount must equal/);
    expect(() =>
      assertGrossTdsNetInvariant({ gross: '100.00', tds: '-1.00', net: '101.00' }),
    ).toThrow(/non-negative/);
  });

  it('enforces balanced double-entry journal lines (ERD 5.33)', () => {
    expect(
      assertBalancedJournalLines([
        { debit: '11800.00', credit: '0' },
        { debit: '0', credit: '10000.00' },
        { debit: '0', credit: '1800.00' },
      ]),
    ).toEqual({ totalDebit: '11800.00', totalCredit: '11800.00' });

    expect(() => assertBalancedJournalLines([{ debit: '10.00', credit: '0' }])).toThrow(
      /at least 2 lines/,
    );
    expect(() =>
      assertBalancedJournalLines([
        { debit: '100.00', credit: '0' },
        { debit: '0', credit: '99.99' },
      ]),
    ).toThrow(/unbalanced/);
    expect(() =>
      assertBalancedJournalLines([
        { debit: '0', credit: '0' },
        { debit: '10.00', credit: '0' },
      ]),
    ).toThrow(/strictly either debit > 0 or credit > 0/);
    expect(() =>
      assertBalancedJournalLines([
        { debit: '10.00', credit: '10.00' },
        { debit: '0', credit: '0' },
      ]),
    ).toThrow(/strictly either debit > 0 or credit > 0/);
  });
});
