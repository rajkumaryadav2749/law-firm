import type { ClientSession, Model, Types } from 'mongoose';

import type {
  FirmSequenceNumberType,
  NumberingSeparator,
  PlatformSequenceNumberType,
  SequenceNumberType,
  SequenceScopeType,
} from '@/constants/enums.js';
import {
  isFirmSequenceNumberType,
  isPlatformSequenceNumberType,
  PLATFORM_FINANCIAL_YEAR_KEY,
  type ReservedCancelledNumber,
  type SequenceCounterDocument,
  SequenceCounterModel,
} from '@/models/documents-audit/sequenceCounter.model.js';
import {
  createDefaultNumberingPrefixes,
  type FirmNumberingPrefixes,
  type FirmSettingsDocument,
  FirmSettingsModel,
} from '@/models/platform/firmSettings.model.js';
import { type AuditEventService, createAuditEventService } from '@/services/auditEvent.service.js';
import { AppError } from '@/utils/appError.js';
import {
  getCurrentIstDateOnly,
  getFinancialYearBounds,
  getIndianFinancialYear,
  isValidDateOnly,
} from '@/utils/dateOnly.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import { getExecutionContext, type TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';

export const SEQUENCE_COUNTER_AUDIT_TARGET_TYPE = 'sequence_counter' as const;
export const PLATFORM_DEFAULT_PADDING = 4 as const;

export const PLATFORM_NUMBER_PREFIXES: Readonly<Record<PlatformSequenceNumberType, string>> =
  Object.freeze({
    sharedClient: 'SC',
    sharedCase: 'SCA',
  });

export interface FirmSequenceConfig {
  prefix: string;
  padding: number;
  separator: NumberingSeparator;
}

export interface SequenceCounterRecord {
  id: string;
  scopeType: SequenceScopeType;
  firmId: string | null;
  numberType: SequenceNumberType;
  financialYear: string;
  prefix: string;
  currentValue: number;
  padding: number;
  separator: NumberingSeparator;
  reservedCancelledNumbers: Array<{
    formattedNumber: string;
    sequenceValue: number;
    cancelledAt: Date;
    cancelledBy: string;
    reason: string;
  }>;
  updatedAt: Date;
}

export interface AllocateNextStoreInput {
  scopeType: SequenceScopeType;
  firmId: Types.ObjectId | null;
  numberType: SequenceNumberType;
  financialYear: string;
  prefix: string;
  padding: number;
  separator: NumberingSeparator;
  session?: ClientSession;
}

export interface ReserveCancelledStoreInput {
  scopeType: SequenceScopeType;
  firmId: Types.ObjectId | null;
  numberType: SequenceNumberType;
  financialYear: string;
  sequenceValue: number;
  formattedNumber: string;
  cancelledBy: Types.ObjectId;
  cancelledAt: Date;
  reason: string;
  session?: ClientSession;
}

export interface SequenceCounterStore {
  allocateNext(input: AllocateNextStoreInput): Promise<SequenceCounterRecord>;
  listFirmCounters(
    firmId: Types.ObjectId,
    financialYear?: string,
  ): Promise<SequenceCounterRecord[]>;
  findCounter(params: {
    scopeType: SequenceScopeType;
    firmId: Types.ObjectId | null;
    numberType: SequenceNumberType;
    financialYear: string;
    session?: ClientSession;
  }): Promise<SequenceCounterRecord | null>;
  recordCancelledNumberReservation(
    input: ReserveCancelledStoreInput,
  ): Promise<{ counter: SequenceCounterRecord; alreadyReserved: boolean }>;
  isNumberReservedCancelled(params: {
    scopeType: SequenceScopeType;
    firmId: Types.ObjectId | null;
    numberType: SequenceNumberType;
    financialYear: string;
    formattedNumber: string;
  }): Promise<boolean>;
}

export interface FirmNumberingSettingsPort {
  getNumberingPrefixes(firmId: string, fallbackFirmCode?: string): Promise<FirmNumberingPrefixes>;
}

export interface AllocateFirmNumberInput {
  numberType: FirmSequenceNumberType;
  businessDate?: Date | string;
  session?: ClientSession;
  explicitContext?: Readonly<TenantContext>;
}

export interface AllocatePlatformNumberInput {
  numberType: PlatformSequenceNumberType;
  session?: ClientSession;
}

export interface ReserveCancelledFirmNumberInput {
  numberType: FirmSequenceNumberType;
  financialYear: string;
  sequenceValue: number;
  formattedNumber: string;
  reason: string;
  session?: ClientSession;
  explicitContext?: Readonly<TenantContext>;
}

export interface AllocatedSequenceResult {
  scopeType: SequenceScopeType;
  firmId: string | null;
  numberType: SequenceNumberType;
  financialYear: string;
  prefix: string;
  sequenceValue: number;
  padding: number;
  separator: NumberingSeparator;
  formattedNumber: string;
}

export interface FirmCounterPreviewDto {
  numberType: FirmSequenceNumberType;
  financialYear: string;
  prefix: string;
  padding: number;
  separator: NumberingSeparator;
  currentValue: number;
  nextSequenceValue: number;
  nextFormattedPreview: string;
  reservedCancelledCount: number;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function idToHex(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof (value as { toHexString?: unknown }).toHexString === 'function') {
    return (value as { toHexString(): string }).toHexString();
  }
  return String(value);
}

function toCounterRecord(raw: unknown): SequenceCounterRecord {
  const doc = raw as {
    _id: unknown;
    scopeType: SequenceScopeType;
    firmId: unknown | null;
    numberType: SequenceNumberType;
    financialYear: string;
    prefix: string;
    currentValue: number;
    padding: number;
    separator: NumberingSeparator;
    reservedCancelledNumbers?: ReservedCancelledNumber[];
    updatedAt: Date;
  };

  return {
    id: idToHex(doc._id),
    scopeType: doc.scopeType,
    firmId: doc.firmId === null || doc.firmId === undefined ? null : idToHex(doc.firmId),
    numberType: doc.numberType,
    financialYear: doc.financialYear,
    prefix: doc.prefix,
    currentValue: doc.currentValue,
    padding: doc.padding,
    separator: doc.separator,
    reservedCancelledNumbers: (doc.reservedCancelledNumbers ?? []).map((entry) => ({
      formattedNumber: entry.formattedNumber,
      sequenceValue: entry.sequenceValue,
      cancelledAt: entry.cancelledAt,
      cancelledBy: idToHex(entry.cancelledBy),
      reason: entry.reason,
    })),
    updatedAt: doc.updatedAt,
  };
}

/**
 * Computes the Indian Financial Year (`YYYY-YY`, April–March) strictly in
 * `Asia/Kolkata` via `dateOnly.ts` with zero timezone-shift drift (`C16-11`).
 */
export function resolveIndianFinancialYear(dateOrDateOnly?: Date | string): string {
  if (dateOrDateOnly === undefined) {
    return getIndianFinancialYear(getCurrentIstDateOnly());
  }
  if (typeof dateOrDateOnly === 'string') {
    const trimmed = dateOrDateOnly.trim();
    if (isValidDateOnly(trimmed)) {
      return getIndianFinancialYear(trimmed);
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw AppError.validationError(
        `Invalid businessDate "${dateOrDateOnly}". Expected YYYY-MM-DD or ISO-8601 datetime.`,
      );
    }
    return getIndianFinancialYear(getCurrentIstDateOnly(parsed));
  }
  return getIndianFinancialYear(getCurrentIstDateOnly(dateOrDateOnly));
}

/**
 * Formats a firm FY sequence number (e.g., `FA/2026-27/001`, `INV/2026-27/1000`).
 * Never truncates sequence values exceeding `10^padding - 1`.
 */
export function formatFirmSequenceNumber(params: {
  prefix: string;
  financialYear: string;
  sequenceValue: number;
  padding?: number;
  separator?: NumberingSeparator;
}): string {
  const padding = params.padding ?? 3;
  const separator = params.separator ?? '/';
  const paddedSeq = String(params.sequenceValue).padStart(padding, '0');
  return `${params.prefix.trim().toUpperCase()}${separator}${params.financialYear}${separator}${paddedSeq}`;
}

/**
 * Formats a global platform sequence number (`SC-0001` or `SCA-0001`).
 */
export function formatPlatformSequenceNumber(params: {
  numberType: PlatformSequenceNumberType;
  sequenceValue: number;
  padding?: number;
}): string {
  const prefix = PLATFORM_NUMBER_PREFIXES[params.numberType];
  const padding = params.padding ?? PLATFORM_DEFAULT_PADDING;
  return `${prefix}-${String(params.sequenceValue).padStart(padding, '0')}`;
}

export function extractFirmPrefixForNumberType(
  prefixes: FirmNumberingPrefixes,
  numberType: FirmSequenceNumberType,
): FirmSequenceConfig {
  const prefixMap: Record<FirmSequenceNumberType, string> = {
    file: prefixes.filePrefix,
    invoice: prefixes.invoicePrefix,
    receipt: prefixes.receiptPrefix,
    creditNote: prefixes.creditNotePrefix,
    counselPayment: prefixes.counselPaymentPrefix,
    journal: prefixes.journalPrefix,
    adjustment: prefixes.adjustmentPrefix,
  };
  return {
    prefix: prefixMap[numberType],
    padding: prefixes.sequencePadding,
    separator: prefixes.separator,
  };
}

/**
 * Default atomic Mongoose store using strictly `findOneAndUpdate({ $inc: { currentValue: 1 } }, { upsert: true })`.
 * NEVER uses `countDocuments() + 1` (`TEN-04`, `ADR-005`). Retries once on concurrent
 * first-of-FY upsert `11000` race.
 */
export function createMongooseSequenceCounterStore(
  model: Model<SequenceCounterDocument> = SequenceCounterModel,
): SequenceCounterStore {
  async function executeAtomicIncrement(
    input: AllocateNextStoreInput,
  ): Promise<SequenceCounterRecord> {
    const queryFilter = {
      scopeType: input.scopeType,
      firmId: input.firmId,
      numberType: input.numberType,
      financialYear: input.financialYear,
    };
    const updateDoc = {
      $inc: { currentValue: 1 },
      $setOnInsert: {
        prefix: input.prefix,
        padding: input.padding,
        separator: input.separator,
        reservedCancelledNumbers: [],
      },
    };
    const query = model
      .findOneAndUpdate(queryFilter, updateDoc, {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
        runValidators: true,
      })
      .lean();
    if (input.session) {
      query.session(input.session);
    }
    const updated = await query.exec();
    if (!updated) {
      throw AppError.internal('Failed to allocate next sequence number');
    }
    return toCounterRecord(updated);
  }

  return {
    async allocateNext(input) {
      try {
        return await executeAtomicIncrement(input);
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          return executeAtomicIncrement(input);
        }
        throw err;
      }
    },

    async listFirmCounters(firmId, financialYear) {
      const filter: Record<string, unknown> = {
        scopeType: 'firm',
        firmId,
      };
      if (financialYear !== undefined) {
        filter.financialYear = financialYear;
      }
      const docs = await model
        .find(filter)
        .sort({ financialYear: -1, numberType: 1 })
        .lean()
        .exec();
      return docs.map(toCounterRecord);
    },

    async findCounter(params) {
      const query = model
        .findOne({
          scopeType: params.scopeType,
          firmId: params.firmId,
          numberType: params.numberType,
          financialYear: params.financialYear,
        })
        .lean();
      if (params.session) {
        query.session(params.session);
      }
      const doc = await query.exec();
      return doc ? toCounterRecord(doc) : null;
    },

    async recordCancelledNumberReservation(input) {
      const counterFilter = {
        scopeType: input.scopeType,
        firmId: input.firmId,
        numberType: input.numberType,
        financialYear: input.financialYear,
      };
      const existing = await this.findCounter({
        ...counterFilter,
        session: input.session,
      });
      if (!existing) {
        throw AppError.validationError(
          'Cannot reserve cancelled number: sequence counter has not allocated any numbers for this series and financial year',
        );
      }
      if (input.sequenceValue < 1 || input.sequenceValue > existing.currentValue) {
        throw AppError.validationError(
          `Cannot reserve unallocated sequence value ${input.sequenceValue}; highest allocated value is ${existing.currentValue}`,
        );
      }
      if (
        existing.reservedCancelledNumbers.some(
          (entry) =>
            entry.formattedNumber === input.formattedNumber ||
            entry.sequenceValue === input.sequenceValue,
        )
      ) {
        return { counter: existing, alreadyReserved: true };
      }

      const pushQuery = model
        .findOneAndUpdate(
          {
            ...counterFilter,
            currentValue: { $gte: input.sequenceValue },
            'reservedCancelledNumbers.formattedNumber': { $ne: input.formattedNumber },
            'reservedCancelledNumbers.sequenceValue': { $ne: input.sequenceValue },
          },
          {
            $push: {
              reservedCancelledNumbers: {
                formattedNumber: input.formattedNumber,
                sequenceValue: input.sequenceValue,
                cancelledAt: input.cancelledAt,
                cancelledBy: input.cancelledBy,
                reason: input.reason,
              },
            },
          },
          { returnDocument: 'after', runValidators: true },
        )
        .lean();
      if (input.session) {
        pushQuery.session(input.session);
      }
      const updated = await pushQuery.exec();
      if (updated) {
        return { counter: toCounterRecord(updated), alreadyReserved: false };
      }

      const rechecked = await this.findCounter({
        ...counterFilter,
        session: input.session,
      });
      if (
        rechecked &&
        rechecked.reservedCancelledNumbers.some(
          (entry) =>
            entry.formattedNumber === input.formattedNumber ||
            entry.sequenceValue === input.sequenceValue,
        )
      ) {
        return { counter: rechecked, alreadyReserved: true };
      }
      throw AppError.conflict(
        'Failed to reserve cancelled sequence number due to concurrent update',
      );
    },

    async isNumberReservedCancelled(params) {
      const hit = await model
        .exists({
          scopeType: params.scopeType,
          firmId: params.firmId,
          numberType: params.numberType,
          financialYear: params.financialYear,
          'reservedCancelledNumbers.formattedNumber': params.formattedNumber,
        })
        .exec();
      return Boolean(hit);
    },
  };
}

export function createMongooseFirmNumberingSettingsPort(
  model: Model<FirmSettingsDocument> = FirmSettingsModel,
): FirmNumberingSettingsPort {
  return {
    async getNumberingPrefixes(firmId, fallbackFirmCode) {
      if (!isValidObjectIdHex(firmId)) {
        return createDefaultNumberingPrefixes(fallbackFirmCode);
      }
      const doc = await model
        .findOne({ firmId: toObjectId(firmId, 'firmId') })
        .select({ numberingPrefixes: 1 })
        .lean()
        .exec();
      return doc?.numberingPrefixes ?? createDefaultNumberingPrefixes(fallbackFirmCode);
    },
  };
}

export interface CreateSequenceCounterServiceOptions {
  store?: SequenceCounterStore;
  settingsPort?: FirmNumberingSettingsPort;
  auditService?: AuditEventService;
  now?: () => Date;
}

/**
 * Unified atomic FY sequence allocator and cancelled-number reservation service
 * (`TEN-04`, `C16-11`, `D-08`, `ADR-005`, `OOS-16`).
 */
export function createSequenceCounterService(options: CreateSequenceCounterServiceOptions = {}) {
  const store = options.store ?? createMongooseSequenceCounterStore();
  const settingsPort = options.settingsPort ?? createMongooseFirmNumberingSettingsPort();
  const auditService = options.auditService ?? createAuditEventService();
  const now = options.now ?? (() => new Date());

  return {
    async allocateFirmNumber(input: AllocateFirmNumberInput): Promise<AllocatedSequenceResult> {
      const ctx = resolveServiceTenantContext(input.explicitContext);
      if (!isFirmSequenceNumberType(input.numberType)) {
        throw AppError.validationError(
          `Invalid firm numberType "${String(input.numberType)}". Platform types must use allocatePlatformNumber().`,
        );
      }

      const financialYear = resolveIndianFinancialYear(input.businessDate);
      const prefixes = await settingsPort.getNumberingPrefixes(ctx.firmIdHex, ctx.firmCode);
      const config = extractFirmPrefixForNumberType(prefixes, input.numberType);

      const counter = await store.allocateNext({
        scopeType: 'firm',
        firmId: ctx.firmId,
        numberType: input.numberType,
        financialYear,
        prefix: config.prefix,
        padding: config.padding,
        separator: config.separator,
        session: input.session,
      });

      return {
        scopeType: 'firm',
        firmId: ctx.firmIdHex,
        numberType: input.numberType,
        financialYear,
        prefix: config.prefix,
        sequenceValue: counter.currentValue,
        padding: config.padding,
        separator: config.separator,
        formattedNumber: formatFirmSequenceNumber({
          prefix: config.prefix,
          financialYear,
          sequenceValue: counter.currentValue,
          padding: config.padding,
          separator: config.separator,
        }),
      };
    },

    async allocatePlatformNumber(
      input: AllocatePlatformNumberInput,
    ): Promise<AllocatedSequenceResult> {
      const active = getExecutionContext();
      if (!active || (active.scope !== 'platform' && active.scope !== 'firm')) {
        throw AppError.forbidden('Authenticated platform or firm session is required');
      }
      if (!isPlatformSequenceNumberType(input.numberType)) {
        throw AppError.validationError(
          `Invalid platform numberType "${String(input.numberType)}". Firm types must use allocateFirmNumber().`,
        );
      }

      const prefix = PLATFORM_NUMBER_PREFIXES[input.numberType];
      const counter = await store.allocateNext({
        scopeType: 'platform',
        firmId: null,
        numberType: input.numberType,
        financialYear: PLATFORM_FINANCIAL_YEAR_KEY,
        prefix,
        padding: PLATFORM_DEFAULT_PADDING,
        separator: '-',
        session: input.session,
      });

      return {
        scopeType: 'platform',
        firmId: null,
        numberType: input.numberType,
        financialYear: PLATFORM_FINANCIAL_YEAR_KEY,
        prefix,
        sequenceValue: counter.currentValue,
        padding: PLATFORM_DEFAULT_PADDING,
        separator: '-',
        formattedNumber: formatPlatformSequenceNumber({
          numberType: input.numberType,
          sequenceValue: counter.currentValue,
          padding: PLATFORM_DEFAULT_PADDING,
        }),
      };
    },

    async reserveCancelledFirmNumber(input: ReserveCancelledFirmNumberInput): Promise<{
      counter: SequenceCounterRecord;
      alreadyReserved: boolean;
    }> {
      const ctx = resolveServiceTenantContext(input.explicitContext);
      if (!isFirmSequenceNumberType(input.numberType)) {
        throw AppError.validationError(`Invalid firm numberType "${String(input.numberType)}"`);
      }
      getFinancialYearBounds(input.financialYear);

      const trimmedReason = input.reason.trim();
      if (trimmedReason.length < 3) {
        throw AppError.validationError('Cancellation reason must be at least 3 characters');
      }

      const result = await store.recordCancelledNumberReservation({
        scopeType: 'firm',
        firmId: ctx.firmId,
        numberType: input.numberType,
        financialYear: input.financialYear,
        sequenceValue: input.sequenceValue,
        formattedNumber: input.formattedNumber.trim(),
        cancelledBy: ctx.actorId,
        cancelledAt: now(),
        reason: trimmedReason,
        session: input.session,
      });

      if (!result.alreadyReserved) {
        await auditService.recordAuditEvent({
          firmId: ctx.firmId,
          actorType: 'firmUser',
          actorUserId: ctx.actorId,
          actorRole: ctx.userType,
          action: 'sequence_counter.number_reserved',
          targetType: SEQUENCE_COUNTER_AUDIT_TARGET_TYPE,
          targetId: result.counter.id,
          summary: `Permanently reserved cancelled ${input.numberType} number ${input.formattedNumber}`,
          after: {
            numberType: input.numberType,
            financialYear: input.financialYear,
            sequenceValue: input.sequenceValue,
            formattedNumber: input.formattedNumber.trim(),
            reason: trimmedReason,
          },
          requestId: ctx.requestId,
          ...(input.session ? { session: input.session } : {}),
        });
      }

      return result;
    },

    async isFirmNumberReservedCancelled(params: {
      numberType: FirmSequenceNumberType;
      financialYear: string;
      formattedNumber: string;
      explicitContext?: Readonly<TenantContext>;
    }): Promise<boolean> {
      const ctx = resolveServiceTenantContext(params.explicitContext);
      if (!isFirmSequenceNumberType(params.numberType)) {
        throw AppError.validationError(`Invalid firm numberType "${String(params.numberType)}"`);
      }
      return store.isNumberReservedCancelled({
        scopeType: 'firm',
        firmId: ctx.firmId,
        numberType: params.numberType,
        financialYear: params.financialYear,
        formattedNumber: params.formattedNumber.trim(),
      });
    },

    async listActiveFirmCounters(
      query: { financialYear?: string } = {},
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ financialYear: string; counters: FirmCounterPreviewDto[] }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      const financialYear = query.financialYear ?? resolveIndianFinancialYear();
      getFinancialYearBounds(financialYear);

      const [prefixes, existingCounters] = await Promise.all([
        settingsPort.getNumberingPrefixes(ctx.firmIdHex, ctx.firmCode),
        store.listFirmCounters(ctx.firmId, financialYear),
      ]);

      const byType = new Map<string, SequenceCounterRecord>();
      for (const c of existingCounters) {
        if (c.scopeType === 'firm' && c.firmId === ctx.firmIdHex) {
          byType.set(c.numberType, c);
        }
      }

      const firmTypes: readonly FirmSequenceNumberType[] = [
        'file',
        'invoice',
        'receipt',
        'creditNote',
        'counselPayment',
        'journal',
        'adjustment',
      ];

      const counters: FirmCounterPreviewDto[] = firmTypes.map((numberType) => {
        const config = extractFirmPrefixForNumberType(prefixes, numberType);
        const existing = byType.get(numberType);
        const currentValue = existing?.currentValue ?? 0;
        const nextSequenceValue = currentValue + 1;
        return {
          numberType,
          financialYear,
          prefix: config.prefix,
          padding: config.padding,
          separator: config.separator,
          currentValue,
          nextSequenceValue,
          nextFormattedPreview: formatFirmSequenceNumber({
            prefix: config.prefix,
            financialYear,
            sequenceValue: nextSequenceValue,
            padding: config.padding,
            separator: config.separator,
          }),
          reservedCancelledCount: existing?.reservedCancelledNumbers.length ?? 0,
        };
      });

      return { financialYear, counters };
    },
  };
}

export type SequenceCounterService = ReturnType<typeof createSequenceCounterService>;
