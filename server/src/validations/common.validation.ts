import { z } from 'zod';

const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_OF_DAY_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MONEY_STRING_PATTERN = /^-?\d+(\.\d{1,2})?$/;
const NON_NEGATIVE_MONEY_STRING_PATTERN = /^\d+(\.\d{1,2})?$/;

/**
 * Fields that MUST NEVER be accepted from client request bodies on private DTOs.
 * Always derive tenant and audit actor values from verified server session state.
 */
export const FORBIDDEN_CLIENT_BODY_FIELDS = [
  'firmId',
  'createdBy',
  'approvedBy',
  'authzVersion',
] as const;

export const objectIdHexSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_HEX_PATTERN, 'Must be a valid 24-character hex ObjectId');

/**
 * Strict calendar date-only string (`YYYY-MM-DD`) validator with UTC round-trip
 * so impossible dates (e.g. `2026-02-30`) and timestamps are rejected.
 */
export const dateOnlySchema = z
  .string()
  .trim()
  .refine((value) => {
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
  }, 'Must be a valid calendar date in YYYY-MM-DD format');

export const timeOfDaySchema = z
  .string()
  .trim()
  .regex(TIME_OF_DAY_PATTERN, 'Must be a valid 24-hour time in HH:mm format');

/**
 * Exact decimal money string (never JS floating-point `number`).
 */
export const moneyStringSchema = z
  .string()
  .trim()
  .regex(MONEY_STRING_PATTERN, 'Must be an exact decimal string with up to 2 fraction digits');

export const nonNegativeMoneyStringSchema = z
  .string()
  .trim()
  .regex(
    NON_NEGATIVE_MONEY_STRING_PATTERN,
    'Must be a non-negative decimal string with up to 2 fraction digits',
  );

export function nonEmptyTrimmedString(maxLen: number) {
  return z
    .string()
    .trim()
    .min(1, 'Must not be empty')
    .max(maxLen, `Must be at most ${maxLen} characters`);
}

/**
 * Checks whether a plain object body contains any server-derived forbidden keys.
 */
export function findForbiddenClientBodyFields(body: unknown): string[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return [];
  }
  const record = body as Record<string, unknown>;
  return FORBIDDEN_CLIENT_BODY_FIELDS.filter((field) => field in record);
}

/**
 * Builds a strict Zod object DTO rejecting unknown keys (anti-mass-assignment)
 * as well as server-derived fields (`firmId`, `createdBy`, `approvedBy`, `authzVersion`).
 */
export function strictDtoObject<TShape extends z.ZodRawShape>(shape: TShape) {
  return z.object(shape).strict();
}
