import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import {
  FIRM_SEQUENCE_NUMBER_TYPES,
  type FirmSequenceNumberType,
  NUMBERING_SEPARATORS,
  type NumberingSeparator,
  PLATFORM_SEQUENCE_NUMBER_TYPES,
  type PlatformSequenceNumberType,
  SEQUENCE_NUMBER_TYPES,
  SEQUENCE_SCOPE_TYPES,
  type SequenceNumberType,
  type SequenceScopeType,
} from '@/constants/enums.js';
import { NUMBERING_PREFIX_PATTERN } from '@/models/platform/firmSettings.model.js';
import { AppError } from '@/utils/appError.js';
import { getFinancialYearBounds } from '@/utils/dateOnly.js';
import { applyStandardSchemaOptions } from '@/utils/mongooseConventions.js';

export const PLATFORM_FINANCIAL_YEAR_KEY = 'GLOBAL' as const;
export const MAX_RESERVED_CANCELLED_ENTRIES = 10000 as const;

const PLATFORM_NUMBER_TYPE_SET = new Set<string>(PLATFORM_SEQUENCE_NUMBER_TYPES);
const FIRM_NUMBER_TYPE_SET = new Set<string>(FIRM_SEQUENCE_NUMBER_TYPES);

export function isPlatformSequenceNumberType(value: string): value is PlatformSequenceNumberType {
  return PLATFORM_NUMBER_TYPE_SET.has(value);
}

export function isFirmSequenceNumberType(value: string): value is FirmSequenceNumberType {
  return FIRM_NUMBER_TYPE_SET.has(value);
}

export interface ReservedCancelledNumber {
  formattedNumber: string;
  sequenceValue: number;
  cancelledAt: Date;
  cancelledBy: mongoose.Types.ObjectId;
  reason: string;
}

/**
 * Unified scoped sequence counter document (`sequence_counters`, collection #42).
 * Exact parity with `collectionValidators.ts` (`001` migration):
 * - Required: `scopeType`, `firmId` (`null` for `platform`, `ObjectId` for `firm`),
 *   `numberType`, `financialYear`, `currentValue` (`int >= 0`, monotonic).
 * - Zero IP/device tracking fields (`OOS-16`).
 */
export interface SequenceCounterDocument {
  scopeType: SequenceScopeType;
  firmId: mongoose.Types.ObjectId | null;
  numberType: SequenceNumberType;
  financialYear: string;
  prefix: string;
  currentValue: number;
  padding: number;
  separator: NumberingSeparator;
  reservedCancelledNumbers: ReservedCancelledNumber[];
  createdAt: Date;
  updatedAt: Date;
}

const reservedCancelledNumberSchema = new Schema<ReservedCancelledNumber>(
  {
    formattedNumber: { type: String, required: true, trim: true, maxlength: 80 },
    sequenceValue: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 1,
        message: 'sequenceValue must be a positive safe integer',
      },
    },
    cancelledAt: { type: Date, required: true, default: Date.now },
    cancelledBy: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
  },
  { _id: false },
);

const sequenceCounterSchema = new Schema<SequenceCounterDocument>(
  {
    scopeType: {
      type: String,
      required: true,
      immutable: true,
      enum: [...SEQUENCE_SCOPE_TYPES],
    },
    firmId: {
      type: Schema.Types.ObjectId,
      default: null,
      immutable: true,
    },
    numberType: {
      type: String,
      required: true,
      immutable: true,
      enum: [...SEQUENCE_NUMBER_TYPES],
    },
    financialYear: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
      minlength: 4,
      maxlength: 12,
    },
    prefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid numbering prefix'],
    },
    currentValue: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: 'currentValue must be a non-negative safe integer',
      },
    },
    padding: {
      type: Number,
      required: true,
      default: 3,
      min: 3,
      max: 6,
      validate: {
        validator: (val: number) => Number.isInteger(val) && val >= 3 && val <= 6,
        message: 'padding must be an integer between 3 and 6',
      },
    },
    separator: {
      type: String,
      required: true,
      enum: [...NUMBERING_SEPARATORS],
      default: '/',
    },
    reservedCancelledNumbers: {
      type: [reservedCancelledNumberSchema],
      default: [],
      validate: {
        validator: (arr: ReservedCancelledNumber[]) =>
          Array.isArray(arr) && arr.length <= MAX_RESERVED_CANCELLED_ENTRIES,
        message: `reservedCancelledNumbers cannot exceed ${MAX_RESERVED_CANCELLED_ENTRIES} entries`,
      },
    },
  },
  {
    collection: COLLECTIONS.SEQUENCE_COUNTERS,
    timestamps: true,
  },
);

sequenceCounterSchema.pre(
  'validate',
  function (this: mongoose.HydratedDocument<SequenceCounterDocument>) {
    if (this.scopeType === 'platform') {
      if (this.firmId !== null && this.firmId !== undefined) {
        this.invalidate('firmId', 'platform sequence counters must have firmId set to null');
      }
      if (!isPlatformSequenceNumberType(this.numberType)) {
        this.invalidate(
          'numberType',
          `numberType "${this.numberType}" is not permitted for platform scope`,
        );
      }
      if (this.financialYear !== PLATFORM_FINANCIAL_YEAR_KEY) {
        this.invalidate(
          'financialYear',
          `platform sequence counters must use financialYear "${PLATFORM_FINANCIAL_YEAR_KEY}"`,
        );
      }
      return;
    }

    if (this.scopeType === 'firm') {
      if (this.firmId === null || this.firmId === undefined) {
        this.invalidate('firmId', 'firm sequence counters require a non-null firmId ObjectId');
      }
      if (!isFirmSequenceNumberType(this.numberType)) {
        this.invalidate(
          'numberType',
          `numberType "${this.numberType}" is not permitted for firm scope`,
        );
      }
      try {
        getFinancialYearBounds(this.financialYear);
      } catch {
        this.invalidate(
          'financialYear',
          `firm sequence counters require a valid consecutive FY string (YYYY-YY), received "${this.financialYear}"`,
        );
      }
    }
  },
);

function inspectUpdateForCounterDecrement(update: unknown): void {
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    throw AppError.validationError('Sequence counter update must be a plain object');
  }
  const doc = update as Record<string, unknown>;

  if (doc.$inc && typeof doc.$inc === 'object') {
    const incVal = (doc.$inc as Record<string, unknown>).currentValue;
    if (
      incVal !== undefined &&
      (typeof incVal !== 'number' || !Number.isInteger(incVal) || incVal < 0)
    ) {
      throw AppError.forbidden('Sequence counter currentValue can never be decremented');
    }
  }

  for (const op of ['$set', '$unset', '$min', '$mul', '$rename'] as const) {
    const bucket = doc[op];
    if (bucket && typeof bucket === 'object' && 'currentValue' in (bucket as object)) {
      throw AppError.forbidden(
        `Sequence counter currentValue cannot be directly mutated via ${op}`,
      );
    }
  }

  if ('currentValue' in doc) {
    throw AppError.forbidden('Sequence counter currentValue can only increase via $inc');
  }
}

sequenceCounterSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function () {
  inspectUpdateForCounterDecrement(this.getUpdate());
});

function blockCounterHardDelete(): never {
  throw AppError.forbidden('Sequence counters cannot be deleted');
}

sequenceCounterSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], function () {
  blockCounterHardDelete();
});

sequenceCounterSchema.index(
  { scopeType: 1, firmId: 1, numberType: 1, financialYear: 1 },
  {
    name: 'uq_sequence_counters_scope_key',
    unique: true,
  },
);

applyStandardSchemaOptions(sequenceCounterSchema);

export const SequenceCounterModel: Model<SequenceCounterDocument> =
  (mongoose.models.SequenceCounter as Model<SequenceCounterDocument> | undefined) ??
  mongoose.model<SequenceCounterDocument>('SequenceCounter', sequenceCounterSchema);
