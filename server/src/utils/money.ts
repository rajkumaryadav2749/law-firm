import { Decimal } from 'decimal.js';
import mongoose from 'mongoose';

import { AppError } from '@/utils/appError.js';

/**
 * Isolated arbitrary-precision decimal constructor locked to ADR-004:
 * precision 28, half-up rounding (`ROUND_HALF_UP`).
 */
export const MoneyDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export type MoneyInput = string | Decimal | mongoose.Types.Decimal128;

const DECIMAL_STRING_PATTERN = /^[+-]?\d+(\.\d+)?$/;
const NEGATIVE_ZERO_PATTERN = /^-0(?:\.0+)?$/;
const SCIENTIFIC_DECIMAL_PATTERN = /^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/;

function isDecimal128(value: unknown): value is mongoose.Types.Decimal128 {
  if (value instanceof mongoose.Types.Decimal128) {
    return true;
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    '_bsontype' in value &&
    (value as { _bsontype?: unknown })._bsontype === 'Decimal128'
  );
}

function normalizeZeroString(formatted: string): string {
  return NEGATIVE_ZERO_PATTERN.test(formatted) ? formatted.slice(1) : formatted;
}

/**
 * Converts a strict `string | Decimal | Decimal128` into a `MoneyDecimal`.
 * Explicitly prohibits raw JavaScript `number` values at runtime (ADR-004).
 */
export function toMoneyDecimal(value: MoneyInput): Decimal {
  if (typeof value === 'number') {
    throw new Error(
      'JS number is prohibited for monetary values; pass an exact decimal string, Decimal, or Decimal128',
    );
  }

  if (Decimal.isDecimal(value)) {
    if (!value.isFinite()) {
      throw new Error('Monetary Decimal value must be finite');
    }
    return new MoneyDecimal(value);
  }

  if (isDecimal128(value)) {
    const raw = value.toString().trim();
    if (!DECIMAL_STRING_PATTERN.test(raw) && !SCIENTIFIC_DECIMAL_PATTERN.test(raw)) {
      throw new Error(`Invalid Decimal128 monetary value: "${raw}"`);
    }
    const parsed = new MoneyDecimal(raw);
    if (!parsed.isFinite()) {
      throw new Error('Monetary Decimal128 value must be finite');
    }
    return parsed;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_STRING_PATTERN.test(trimmed)) {
      throw new Error(`Invalid monetary decimal string: "${value}"`);
    }
    return new MoneyDecimal(trimmed);
  }

  throw new Error(`Unsupported monetary value type: ${typeof value}`);
}

/**
 * Formats an exact monetary value at the requested decimal scale (default `2`)
 * using `ROUND_HALF_UP`, normalizing `-0.00` to `'0.00'`.
 */
export function formatMoney(value: MoneyInput, scale = 2): string {
  const fixed = toMoneyDecimal(value).toFixed(scale, Decimal.ROUND_HALF_UP);
  return normalizeZeroString(fixed);
}

/**
 * Converts a `MoneyInput` into a MongoDB BSON `Decimal128`, normalizing `-0`.
 */
export function toDecimal128(value: MoneyInput, scale?: number): mongoose.Types.Decimal128 {
  const str =
    scale !== undefined
      ? formatMoney(value, scale)
      : normalizeZeroString(toMoneyDecimal(value).toFixed());
  return mongoose.Types.Decimal128.fromString(str);
}

/**
 * Serializes a nullable `Decimal128` into an exact decimal string (or `null`).
 */
export function fromDecimal128(
  value: mongoose.Types.Decimal128 | null | undefined,
  scale = 2,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return formatMoney(value, scale);
}

export function addMoney(a: MoneyInput, b: MoneyInput, scale = 2): string {
  return formatMoney(toMoneyDecimal(a).plus(toMoneyDecimal(b)), scale);
}

export function subMoney(a: MoneyInput, b: MoneyInput, scale = 2): string {
  return formatMoney(toMoneyDecimal(a).minus(toMoneyDecimal(b)), scale);
}

export function mulMoney(a: MoneyInput, b: MoneyInput, scale = 2): string {
  return formatMoney(toMoneyDecimal(a).times(toMoneyDecimal(b)), scale);
}

export function divMoney(a: MoneyInput, b: MoneyInput, scale = 2): string {
  const divisor = toMoneyDecimal(b);
  if (divisor.isZero()) {
    throw AppError.validationError('Division by zero in monetary calculation');
  }
  return formatMoney(toMoneyDecimal(a).div(divisor), scale);
}

export function sumMoney(values: readonly MoneyInput[], scale = 2): string {
  let total = new MoneyDecimal(0);
  for (const item of values) {
    total = total.plus(toMoneyDecimal(item));
  }
  return formatMoney(total, scale);
}

export function compareMoney(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
  const cmp = toMoneyDecimal(a).comparedTo(toMoneyDecimal(b));
  if (cmp < 0) return -1;
  if (cmp > 0) return 1;
  return 0;
}

export function isZeroMoney(value: MoneyInput): boolean {
  return toMoneyDecimal(value).isZero();
}

export function isPositiveMoney(value: MoneyInput): boolean {
  return toMoneyDecimal(value).isPositive() && !toMoneyDecimal(value).isZero();
}

export function isNegativeMoney(value: MoneyInput): boolean {
  return toMoneyDecimal(value).isNegative() && !toMoneyDecimal(value).isZero();
}

export function assertNonNegativeMoney(value: MoneyInput, fieldName = 'amount'): string {
  const decimal = toMoneyDecimal(value);
  if (decimal.isNegative() && !decimal.isZero()) {
    throw AppError.validationError(`${fieldName} must be non-negative`);
  }
  return formatMoney(decimal, 2);
}

/**
 * Exact `(base * ratePercent) / 100` calculation with `ROUND_HALF_UP`.
 * Validates `0 <= ratePercent <= 100` by default.
 */
export function calculatePercentage(
  base: MoneyInput,
  ratePercent: MoneyInput,
  scale = 2,
  options: { assertPercentageRange?: boolean } = {},
): string {
  const rate = toMoneyDecimal(ratePercent);
  const enforceRange = options.assertPercentageRange ?? true;
  if (enforceRange && (rate.lessThan(0) || rate.greaterThan(100))) {
    throw AppError.validationError('Percentage rate must be between 0 and 100');
  }
  return formatMoney(toMoneyDecimal(base).times(rate).div(100), scale);
}

export interface InvoiceRoundOffResult {
  rawTotal: string;
  roundedTotal: string;
  roundOff: string;
}

/**
 * Half-up nearest whole rupee invoice rounding (C22-03 / ADR-004):
 * e.g. `100.50 -> 101.00` (`roundOff: '0.50'`), `100.49 -> 100.00` (`roundOff: '-0.49'`).
 * Guarantees `addMoney(rawTotal, roundOff) === roundedTotal`.
 */
export function roundInvoiceTotalHalfUp(rawTotalInput: MoneyInput): InvoiceRoundOffResult {
  const rawTotal = formatMoney(rawTotalInput, 2);
  const rawDecimal = toMoneyDecimal(rawTotal);
  const roundedDecimal = rawDecimal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const roundedTotal = formatMoney(roundedDecimal, 2);
  const roundOff = formatMoney(roundedDecimal.minus(rawDecimal), 2);
  return { rawTotal, roundedTotal, roundOff };
}

/**
 * Enforces L-05 settlement invariant: `gross >= 0`, `tds >= 0`, `net >= 0`,
 * and `tds + net === gross` in exact decimal arithmetic.
 */
export function assertGrossTdsNetInvariant(input: {
  gross: MoneyInput;
  tds: MoneyInput;
  net: MoneyInput;
}): { gross: string; tds: string; net: string } {
  const gross = assertNonNegativeMoney(input.gross, 'gross');
  const tds = assertNonNegativeMoney(input.tds, 'tds');
  const net = assertNonNegativeMoney(input.net, 'net');

  if (addMoney(tds, net, 2) !== gross) {
    throw AppError.validationError('Gross amount must equal TDS plus Net amount exactly');
  }

  return { gross, tds, net };
}

export interface JournalLineAmountInput {
  debit: MoneyInput;
  credit: MoneyInput;
}

/**
 * Enforces ERD 5.33 double-entry journal invariants:
 * - At least 2 lines
 * - Every line has strictly `debit > 0 XOR credit > 0` (never both, never zero, never negative)
 * - `sum(debits) === sum(credits)` in exact decimal arithmetic
 */
export function assertBalancedJournalLines(lines: readonly JournalLineAmountInput[]): {
  totalDebit: string;
  totalCredit: string;
} {
  if (lines.length < 2) {
    throw AppError.validationError('Journal entry must contain at least 2 lines');
  }

  const debits: MoneyInput[] = [];
  const credits: MoneyInput[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const debit = toMoneyDecimal(line.debit);
    const credit = toMoneyDecimal(line.credit);

    if (debit.isNegative() || credit.isNegative()) {
      throw AppError.validationError(`Journal line ${i + 1} cannot have negative debit or credit`);
    }

    const hasDebit = !debit.isZero();
    const hasCredit = !credit.isZero();
    if (hasDebit === hasCredit) {
      throw AppError.validationError(
        `Journal line ${i + 1} must have strictly either debit > 0 or credit > 0`,
      );
    }

    debits.push(debit);
    credits.push(credit);
  }

  const totalDebit = sumMoney(debits, 2);
  const totalCredit = sumMoney(credits, 2);

  if (totalDebit !== totalCredit) {
    throw AppError.validationError(
      'Journal entry is unbalanced: total debit must equal total credit',
    );
  }

  return { totalDebit, totalCredit };
}
