import mongoose, { Schema, type SchemaTypeOptions } from 'mongoose';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import {
  formatUtcDateToDateOnly,
  isUtcMidnightDate,
  isValidDateOnly,
  parseDateOnlyToUtcMidnight,
} from '@/utils/dateOnly.js';
import { compareMoney, fromDecimal128, type MoneyInput, toDecimal128 } from '@/utils/money.js';

const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;

/**
 * Strict 24-hex ObjectId validator (rejects Mongoose's permissive 12-byte strings).
 */
export function isValidObjectIdHex(value: unknown): value is string {
  return typeof value === 'string' && OBJECT_ID_HEX_PATTERN.test(value);
}

/**
 * Converts a validated 24-hex string or existing ObjectId into `mongoose.Types.ObjectId`.
 */
export function toObjectId(
  value: string | mongoose.Types.ObjectId,
  fieldName = 'id',
): mongoose.Types.ObjectId {
  if (value instanceof mongoose.Types.ObjectId) {
    return value;
  }
  if (!isValidObjectIdHex(value)) {
    throw AppError.validationError(`Invalid ${fieldName}: expected 24-character hex ObjectId`);
  }
  return new mongoose.Types.ObjectId(value);
}

/**
 * Immutable tenant-ownership field (`firmId`) required on every private collection.
 */
export function createTenantField(): SchemaTypeOptions<mongoose.Types.ObjectId> {
  return {
    type: Schema.Types.ObjectId,
    required: true,
    immutable: true,
    index: true,
  };
}

export function createAuditFields(options: { requireUpdatedBy?: boolean } = {}) {
  return {
    createdBy: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      required: options.requireUpdatedBy ?? false,
      default: null,
    },
  };
}

export function createSoftDeleteFields() {
  return {
    isDeleted: {
      type: Boolean,
      required: true,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    archiveReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
  };
}

export function createOptimisticVersionField(): SchemaTypeOptions<number> {
  return {
    type: Number,
    required: true,
    default: 1,
    min: 1,
    validate: {
      validator: (val: number) => Number.isInteger(val) && val >= 1,
      message: 'version must be an integer >= 1',
    },
  };
}

/**
 * Date-only Mongoose field stored strictly as UTC midnight (`T00:00:00.000Z`).
 * Accepts `YYYY-MM-DD` strings or UTC-midnight `Date` values; rejects non-midnight timestamps.
 */
export function createDateOnlyField(
  options: { required?: boolean; default?: null } = {},
): SchemaTypeOptions<Date | null> {
  const required = options.required ?? false;
  return {
    type: Date,
    required,
    ...(options.default !== undefined ? { default: options.default } : {}),
    set: (value: unknown) => {
      if (value === null || value === undefined || value === '') {
        return value === '' ? null : value;
      }
      if (typeof value === 'string') {
        if (!isValidDateOnly(value)) {
          return new Date('invalid');
        }
        return parseDateOnlyToUtcMidnight(value);
      }
      if (value instanceof Date) {
        return value;
      }
      return new Date('invalid');
    },
    validate: {
      validator: (value: unknown) => {
        if (value === null || value === undefined) {
          return !required;
        }
        return value instanceof Date && isUtcMidnightDate(value);
      },
      message: 'Date-only field must be a valid YYYY-MM-DD or UTC midnight Date',
    },
  };
}

export interface CreateDecimal128FieldOptions {
  required?: boolean;
  default?: string | null;
  min?: string;
  max?: string;
  scale?: number;
}

/**
 * Strict BSON `Decimal128` Mongoose field prohibiting raw JavaScript `number`
 * values in setters and enforcing optional exact decimal `min`/`max` bounds.
 */
export function createDecimal128Field(
  options: CreateDecimal128FieldOptions = {},
): SchemaTypeOptions<mongoose.Types.Decimal128 | null> {
  const required = options.required ?? false;
  const scale = options.scale;
  const defaultValue =
    options.default === undefined
      ? undefined
      : options.default === null
        ? null
        : () => toDecimal128(options.default as string, scale);

  return {
    type: Schema.Types.Decimal128,
    required,
    ...(defaultValue !== undefined ? { default: defaultValue } : {}),
    set: (value: unknown) => {
      if (value === null || value === undefined) {
        return value;
      }
      if (typeof value === 'number') {
        throw new Error(
          'JS number is prohibited for monetary fields; pass an exact decimal string, Decimal, or Decimal128',
        );
      }
      return toDecimal128(value as MoneyInput, scale);
    },
    validate: [
      {
        validator: (value: unknown) => {
          if (value === null || value === undefined) {
            return !required;
          }
          if (options.min !== undefined) {
            return compareMoney(value as MoneyInput, options.min) >= 0;
          }
          return true;
        },
        message: `Monetary value must be >= ${options.min ?? '0'}`,
      },
      {
        validator: (value: unknown) => {
          if (value === null || value === undefined) {
            return !required;
          }
          if (options.max !== undefined) {
            return compareMoney(value as MoneyInput, options.max) <= 0;
          }
          return true;
        },
        message: `Monetary value must be <= ${options.max ?? ''}`,
      },
    ],
  };
}

function isDecimal128Value(value: unknown): value is mongoose.Types.Decimal128 {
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function transformDocumentValue(
  value: unknown,
  currentPath: string,
  dateOnlyPathSet: ReadonlySet<string>,
  decimalScale: number,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (isDecimal128Value(value)) {
    return fromDecimal128(value, decimalScale);
  }
  if (value instanceof Date) {
    return dateOnlyPathSet.has(currentPath) ? formatUtcDateToDateOnly(value) : value.toISOString();
  }
  if (
    value instanceof mongoose.Types.ObjectId ||
    Buffer.isBuffer(value) ||
    value instanceof RegExp
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      transformDocumentValue(item, currentPath, dateOnlyPathSet, decimalScale),
    );
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      out[key] = transformDocumentValue(entry, nextPath, dateOnlyPathSet, decimalScale);
    }
    return out;
  }
  return value;
}

export interface StandardSchemaOptionsConfig {
  dateOnlyFields?: readonly string[];
  decimalScale?: number;
}

/**
 * Applies standard ERP Mongoose schema conventions:
 * - `versionKey: false`, `strict: true`
 * - `toJSON` / `toObject` convert every `Decimal128` (including nested arrays
 *   such as `counselFeeLines[]`) into exact decimal strings (never `$numberDecimal`)
 * - Configured `dateOnlyFields` (including nested dot-paths) serialize as `YYYY-MM-DD`
 * - Audit timestamps serialize as ISO-8601 UTC strings
 */
export function applyStandardSchemaOptions(
  schema: Schema,
  config: StandardSchemaOptionsConfig = {},
): Schema {
  const dateOnlyPathSet = new Set(config.dateOnlyFields ?? []);
  const decimalScale = config.decimalScale ?? 2;

  const transform = (_doc: unknown, ret: Record<string, unknown>) => {
    const transformed = transformDocumentValue(ret, '', dateOnlyPathSet, decimalScale) as Record<
      string,
      unknown
    >;
    delete transformed.__v;
    return transformed;
  };

  schema.set('versionKey', false);
  schema.set('strict', true);
  schema.set('toJSON', { virtuals: true, transform });
  schema.set('toObject', { virtuals: true, transform });

  return schema;
}

/**
 * Defensive tenant-isolation guard for private collection queries (foundation
 * for the P014 tenant-scoped repository). Throws `TENANT_ISOLATION_VIOLATION`
 * if `filter.firmId` is absent or differs from the verified session `firmId`.
 */
export function assertTenantScopedFilter(
  filter: Record<string, unknown>,
  trustedFirmId: mongoose.Types.ObjectId,
): void {
  const candidate = filter.firmId;
  if (!candidate) {
    throw AppError.forbidden(
      'Private query rejected: missing server-derived firmId scope',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  const candidateStr =
    candidate instanceof mongoose.Types.ObjectId
      ? candidate.toHexString()
      : typeof candidate === 'string'
        ? candidate
        : '';

  if (candidateStr !== trustedFirmId.toHexString()) {
    throw AppError.forbidden(
      'Private query rejected: firmId scope mismatch',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}
