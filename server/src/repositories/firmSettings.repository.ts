import type { ClientSession, Model, Types } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import type { ApprovalTargetType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  createDefaultApprovalFlags,
  createDefaultExpenseCategories,
  createDefaultNumberingPrefixes,
  createDefaultPrivacyFlags,
  type FirmApprovalFlags,
  type FirmBankAccount,
  type FirmContactDetails,
  type FirmExpenseCategory,
  type FirmNumberingPrefixes,
  type FirmOfficeAddress,
  type FirmPrivacyFlags,
  type FirmSettingsDocument,
  FirmSettingsModel,
  type ScheduledApprovalChange,
  type ScheduledApprovalChanges,
} from '@/models/platform/firmSettings.model.js';
import { BaseTenantRepository } from '@/repositories/baseTenantRepository.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

export interface ScheduledApprovalChangeDto {
  targetValue: boolean;
  effectiveFrom: string;
  scheduledAt: Date;
  scheduledBy: string;
  reason: string;
}

export type ScheduledApprovalChangesDto = Partial<
  Record<ApprovalTargetType, ScheduledApprovalChangeDto>
>;

export interface FirmSettingsDto {
  id: string;
  firmId: string;
  officeAddress: FirmOfficeAddress | null;
  contact: FirmContactDetails | null;
  barRegistrationNo: string | null;
  pan: string | null;
  primaryGstin: string | null;
  bankAccount: FirmBankAccount | null;
  logoDocumentId: string | null;
  letterheadDocumentId: string | null;
  invoiceTermsAndConditions: string;
  defaultInvoiceDueDays: number;
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  financialYearStartMonth: 4;
  numberingPrefixes: FirmNumberingPrefixes;
  expenseCategories: FirmExpenseCategory[];
  approvalFlags: FirmApprovalFlags;
  scheduledApprovalChanges: ScheduledApprovalChangesDto;
  lastPolicyChangeAt: Date | null;
  privacyFlags: FirmPrivacyFlags;
  allowGroupFinanceSummaryUpdatedAt: Date | null;
  allowGroupFinanceSummaryUpdatedBy: string | null;
  version: number;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FirmSettingsRepoOptions {
  context?: Readonly<TenantContext>;
  session?: ClientSession;
}

export interface FirmSettingsInitInput {
  shortCode?: string;
}

export interface FirmSettingsProfilePatch {
  officeAddress?: FirmOfficeAddress | null;
  contact?: FirmContactDetails | null;
  barRegistrationNo?: string | null;
  pan?: string | null;
  primaryGstin?: string | null;
  bankAccount?: FirmBankAccount | null;
  logoDocumentId?: string | Types.ObjectId | null;
  letterheadDocumentId?: string | Types.ObjectId | null;
  invoiceTermsAndConditions?: string;
  defaultInvoiceDueDays?: number;
  expenseCategories?: FirmExpenseCategory[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function idToHexOrNull(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof (value as { toHexString?: unknown }).toHexString === 'function') {
    return (value as { toHexString(): string }).toHexString();
  }
  return String(value);
}

/**
 * Canonical default `firm_settings` seed builder matching `collectionValidators.ts`,
 * `C22-05` (5 approval defaults), `RC-06` (`allowGroupFinanceSummary: false`),
 * `docs/03` (7 default expense categories), and locked `INR`/`Asia/Kolkata`/April (`4`).
 */
export function createDefaultFirmSettingsSeedInput(
  shortCode?: string,
): Omit<FirmSettingsDocument, 'firmId' | 'createdAt' | 'updatedAt'> {
  return {
    officeAddress: null,
    contact: null,
    barRegistrationNo: null,
    pan: null,
    primaryGstin: null,
    bankAccount: null,
    logoDocumentId: null,
    letterheadDocumentId: null,
    invoiceTermsAndConditions: '',
    defaultInvoiceDueDays: 30,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    financialYearStartMonth: 4,
    numberingPrefixes: createDefaultNumberingPrefixes(shortCode),
    expenseCategories: createDefaultExpenseCategories(),
    approvalFlags: createDefaultApprovalFlags(),
    scheduledApprovalChanges: {},
    lastPolicyChangeAt: null,
    privacyFlags: createDefaultPrivacyFlags(),
    allowGroupFinanceSummaryUpdatedAt: null,
    allowGroupFinanceSummaryUpdatedBy: null,
    version: 1,
    updatedBy: null,
  };
}

function toScheduledChangesDto(
  raw: ScheduledApprovalChanges | null | undefined,
): ScheduledApprovalChangesDto {
  const out: ScheduledApprovalChangesDto = {};
  if (!raw || typeof raw !== 'object') {
    return out;
  }
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry) continue;
    out[key as ApprovalTargetType] = {
      targetValue: entry.targetValue,
      effectiveFrom: entry.effectiveFrom,
      scheduledAt: entry.scheduledAt,
      scheduledBy: idToHexOrNull(entry.scheduledBy)!,
      reason: entry.reason,
    };
  }
  return out;
}

/**
 * Projects a raw Mongoose/lean `firm_settings` document into a safe DTO.
 * Zero internal Mongoose metadata, zero IP/device keys (`OOS-16`).
 */
export function toFirmSettingsDto(raw: unknown): FirmSettingsDto {
  const doc = raw as {
    _id: unknown;
    firmId: unknown;
    officeAddress?: FirmOfficeAddress | null;
    contact?: FirmContactDetails | null;
    barRegistrationNo?: string | null;
    pan?: string | null;
    primaryGstin?: string | null;
    bankAccount?: FirmBankAccount | null;
    logoDocumentId?: unknown | null;
    letterheadDocumentId?: unknown | null;
    invoiceTermsAndConditions?: string;
    defaultInvoiceDueDays?: number;
    currency: 'INR';
    timezone: 'Asia/Kolkata';
    financialYearStartMonth: 4;
    numberingPrefixes: FirmNumberingPrefixes;
    expenseCategories: FirmExpenseCategory[];
    approvalFlags: FirmApprovalFlags;
    scheduledApprovalChanges?: ScheduledApprovalChanges | null;
    lastPolicyChangeAt?: Date | null;
    privacyFlags: FirmPrivacyFlags;
    allowGroupFinanceSummaryUpdatedAt?: Date | null;
    allowGroupFinanceSummaryUpdatedBy?: unknown | null;
    version: number;
    updatedBy?: unknown | null;
    createdAt: Date;
    updatedAt: Date;
  };

  return {
    id: idToHexOrNull(doc._id)!,
    firmId: idToHexOrNull(doc.firmId)!,
    officeAddress: doc.officeAddress ? { ...doc.officeAddress } : null,
    contact: doc.contact ? { ...doc.contact } : null,
    barRegistrationNo: doc.barRegistrationNo ?? null,
    pan: doc.pan ?? null,
    primaryGstin: doc.primaryGstin ?? null,
    bankAccount: doc.bankAccount ? { ...doc.bankAccount } : null,
    logoDocumentId: idToHexOrNull(doc.logoDocumentId),
    letterheadDocumentId: idToHexOrNull(doc.letterheadDocumentId),
    invoiceTermsAndConditions: doc.invoiceTermsAndConditions ?? '',
    defaultInvoiceDueDays: doc.defaultInvoiceDueDays ?? 30,
    currency: doc.currency,
    timezone: doc.timezone,
    financialYearStartMonth: doc.financialYearStartMonth,
    numberingPrefixes: { ...doc.numberingPrefixes },
    expenseCategories: doc.expenseCategories.map((c) => ({ ...c })),
    approvalFlags: { ...doc.approvalFlags },
    scheduledApprovalChanges: toScheduledChangesDto(doc.scheduledApprovalChanges),
    lastPolicyChangeAt: doc.lastPolicyChangeAt ?? null,
    privacyFlags: { ...doc.privacyFlags },
    allowGroupFinanceSummaryUpdatedAt: doc.allowGroupFinanceSummaryUpdatedAt ?? null,
    allowGroupFinanceSummaryUpdatedBy: idToHexOrNull(doc.allowGroupFinanceSummaryUpdatedBy),
    version: doc.version,
    updatedBy: idToHexOrNull(doc.updatedBy),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Tenant-scoped persistence repository for singleton `firm_settings` (`TEN-03`,
 * `OOS-11`, `ADR-005`). Composes `BaseTenantRepository` with `supportsSoftDelete: false`
 * and intentionally exposes NO hard-delete helpers.
 */
export class FirmSettingsRepository {
  private readonly baseRepo: BaseTenantRepository<FirmSettingsDocument>;
  private readonly rawModel: Model<FirmSettingsDocument>;

  constructor(model: Model<FirmSettingsDocument> = FirmSettingsModel) {
    this.rawModel = model;
    this.baseRepo = new BaseTenantRepository<FirmSettingsDocument>(model, {
      collectionName: COLLECTIONS.FIRM_SETTINGS,
      supportsSoftDelete: false,
    });
  }

  private resolveCtx(explicitContext?: Readonly<TenantContext>): Readonly<TenantContext> {
    return resolveServiceTenantContext(explicitContext);
  }

  async findForActiveFirm(options: FirmSettingsRepoOptions = {}): Promise<FirmSettingsDto | null> {
    const ctx = this.resolveCtx(options.context);
    const doc = await this.baseRepo.findOne(
      {},
      { context: ctx, session: options.session, lean: true },
    );
    return doc ? toFirmSettingsDto(doc) : null;
  }

  /**
   * Atomically loads or initializes the single `firm_settings` document for
   * `ctx.firmId`, handling concurrent unique-key `11000` initialization races cleanly.
   */
  async findOrInitializeForActiveFirm(
    input: FirmSettingsInitInput = {},
    options: FirmSettingsRepoOptions = {},
  ): Promise<FirmSettingsDto> {
    const ctx = this.resolveCtx(options.context);
    const existing = await this.findForActiveFirm({ context: ctx, session: options.session });
    if (existing) {
      return existing;
    }

    const seed = createDefaultFirmSettingsSeedInput(input.shortCode);
    try {
      const created = await this.baseRepo.create(seed as Record<string, unknown>, {
        context: ctx,
        session: options.session,
      });
      return toFirmSettingsDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        const retried = await this.findForActiveFirm({ context: ctx, session: options.session });
        if (retried) {
          return retried;
        }
      }
      throw err;
    }
  }

  /**
   * Optimistically updates profile settings strictly within `{ firmId: ctx.firmId, version: expectedVersion }`
   * and increments `version` by `1`. Returns `null` on stale version mismatch so the service
   * returns `409 CONFLICT_STALE_VERSION`.
   */
  async updateWithOptimisticLock(
    expectedVersion: number,
    patch: FirmSettingsProfilePatch & Record<string, unknown>,
    actorUserId: string | Types.ObjectId,
    options: FirmSettingsRepoOptions = {},
  ): Promise<FirmSettingsDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(patch)) {
      throw AppError.forbidden(
        'Firm settings update payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(patch, {
      pathPrefix: 'update',
      message: 'Tenant scope cannot be modified on firm settings',
    });

    const setFields: Record<string, unknown> = {
      updatedBy: toObjectId(actorUserId, 'updatedBy'),
    };

    if (patch.officeAddress !== undefined) {
      setFields.officeAddress = patch.officeAddress ? { ...patch.officeAddress } : null;
    }
    if (patch.contact !== undefined) {
      setFields.contact = patch.contact ? { ...patch.contact } : null;
    }
    if (patch.barRegistrationNo !== undefined) {
      setFields.barRegistrationNo = patch.barRegistrationNo;
    }
    if (patch.pan !== undefined) {
      setFields.pan = patch.pan;
    }
    if (patch.primaryGstin !== undefined) {
      setFields.primaryGstin = patch.primaryGstin;
    }
    if (patch.bankAccount !== undefined) {
      setFields.bankAccount = patch.bankAccount ? { ...patch.bankAccount } : null;
    }
    if (patch.logoDocumentId !== undefined) {
      setFields.logoDocumentId =
        patch.logoDocumentId === null ? null : toObjectId(patch.logoDocumentId, 'logoDocumentId');
    }
    if (patch.letterheadDocumentId !== undefined) {
      setFields.letterheadDocumentId =
        patch.letterheadDocumentId === null
          ? null
          : toObjectId(patch.letterheadDocumentId, 'letterheadDocumentId');
    }
    if (patch.invoiceTermsAndConditions !== undefined) {
      setFields.invoiceTermsAndConditions = patch.invoiceTermsAndConditions;
    }
    if (patch.defaultInvoiceDueDays !== undefined) {
      setFields.defaultInvoiceDueDays = patch.defaultInvoiceDueDays;
    }
    if (patch.expenseCategories !== undefined) {
      setFields.expenseCategories = patch.expenseCategories.map((c) => ({ ...c }));
    }

    const updated = await this.baseRepo.updateOne(
      { version: expectedVersion },
      { $set: setFields, $inc: { version: 1 } },
      { context: ctx, session: options.session, lean: true },
    );

    return updated ? toFirmSettingsDto(updated) : null;
  }

  /**
   * Optimistically updates `numberingPrefixes` strictly within
   * `{ firmId: ctx.firmId, version: expectedVersion }` and increments `version`.
   * Does NOT mutate historical allocated numbers or decrement `sequence_counters`.
   */
  async updateNumberingPrefixesWithOptimisticLock(
    expectedVersion: number,
    numberingPrefixes: FirmNumberingPrefixes,
    actorUserId: string | Types.ObjectId,
    options: FirmSettingsRepoOptions = {},
  ): Promise<FirmSettingsDto | null> {
    const ctx = this.resolveCtx(options.context);
    const updated = await this.baseRepo.updateOne(
      { version: expectedVersion },
      {
        $set: {
          numberingPrefixes: { ...numberingPrefixes },
          updatedBy: toObjectId(actorUserId, 'updatedBy'),
        },
        $inc: { version: 1 },
      },
      { context: ctx, session: options.session, lean: true },
    );

    return updated ? toFirmSettingsDto(updated) : null;
  }

  /**
   * Optimistically updates `approvalFlags` and/or `scheduledApprovalChanges`
   * strictly within `{ firmId: ctx.firmId, version: expectedVersion }` and
   * increments `version`.
   */
  async updateApprovalFlagsWithOptimisticLock(
    expectedVersion: number,
    input: {
      approvalFlags: FirmApprovalFlags;
      scheduledApprovalChanges: ScheduledApprovalChanges;
      lastPolicyChangeAt: Date;
    },
    actorUserId: string | Types.ObjectId,
    options: FirmSettingsRepoOptions = {},
  ): Promise<FirmSettingsDto | null> {
    const ctx = this.resolveCtx(options.context);
    const clonedScheduled: Record<string, ScheduledApprovalChange> = {};
    for (const [key, entry] of Object.entries(input.scheduledApprovalChanges)) {
      if (!entry) continue;
      clonedScheduled[key] = { ...entry };
    }

    const updated = await this.baseRepo.updateOne(
      { version: expectedVersion },
      {
        $set: {
          approvalFlags: { ...input.approvalFlags },
          scheduledApprovalChanges: clonedScheduled,
          lastPolicyChangeAt: input.lastPolicyChangeAt,
          updatedBy: toObjectId(actorUserId, 'updatedBy'),
        },
        $inc: { version: 1 },
      },
      { context: ctx, session: options.session, lean: true },
    );

    return updated ? toFirmSettingsDto(updated) : null;
  }

  /**
   * Optimistically updates `privacyFlags.allowGroupFinanceSummary` strictly
   * within `{ firmId: ctx.firmId, version: expectedVersion }`, recording actor
   * and timestamp metadata.
   */
  async updatePrivacyFlagsWithOptimisticLock(
    expectedVersion: number,
    input: {
      privacyFlags: FirmPrivacyFlags;
      changedAt: Date;
    },
    actorUserId: string | Types.ObjectId,
    options: FirmSettingsRepoOptions = {},
  ): Promise<FirmSettingsDto | null> {
    const ctx = this.resolveCtx(options.context);
    const actorOid = toObjectId(actorUserId, 'updatedBy');
    const updated = await this.baseRepo.updateOne(
      { version: expectedVersion },
      {
        $set: {
          privacyFlags: { allowGroupFinanceSummary: input.privacyFlags.allowGroupFinanceSummary },
          allowGroupFinanceSummaryUpdatedAt: input.changedAt,
          allowGroupFinanceSummaryUpdatedBy: actorOid,
          lastPolicyChangeAt: input.changedAt,
          updatedBy: actorOid,
        },
        $inc: { version: 1 },
      },
      { context: ctx, session: options.session, lean: true },
    );

    return updated ? toFirmSettingsDto(updated) : null;
  }

  /**
   * Minimal read-only projection for the Super Admin opt-in finance-summary
   * gate (`TEN-008`, `TEN-009`, `RC-06`). Intentionally returns ONLY
   * `firmId` and `privacyFlags.allowGroupFinanceSummary` — never PAN, GSTIN,
   * bank account, address, terms, or approval policies.
   */
  async findPrivacyFlagsForPlatformGate(
    targetFirmId: string | Types.ObjectId,
  ): Promise<{ firmId: string; privacyFlags: FirmPrivacyFlags } | null> {
    if (typeof targetFirmId === 'string' && !isValidObjectIdHex(targetFirmId)) {
      return null;
    }
    const oid = toObjectId(targetFirmId, 'firmId');
    const doc = await this.rawModel
      .findOne({ firmId: oid })
      .select({ firmId: 1, 'privacyFlags.allowGroupFinanceSummary': 1 })
      .lean()
      .exec();
    if (!doc) {
      return null;
    }
    return {
      firmId: idToHexOrNull(doc.firmId)!,
      privacyFlags: {
        allowGroupFinanceSummary: Boolean(doc.privacyFlags?.allowGroupFinanceSummary),
      },
    };
  }
}

export function createFirmSettingsRepository(
  model: Model<FirmSettingsDocument> = FirmSettingsModel,
): FirmSettingsRepository {
  return new FirmSettingsRepository(model);
}
