import type { Model } from 'mongoose';

import { APPROVAL_TARGET_TYPES, type FirmStatus } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AuditEventModel } from '@/models/documents-audit/auditEvent.model.js';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  type FirmApprovalFlags,
  type FirmNumberingPrefixes,
  type FirmSettingsDocument,
  FirmSettingsModel,
  hasMatchingPanAndGstin,
  type ScheduledApprovalChanges,
} from '@/models/platform/firmSettings.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import {
  createFirmSettingsRepository,
  type FirmSettingsDto,
  type FirmSettingsRepository,
} from '@/repositories/firmSettings.repository.js';
import {
  type AuditEventRecord,
  type AuditEventService,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import { AppError } from '@/utils/appError.js';
import { getCurrentIstDateOnly } from '@/utils/dateOnly.js';
import {
  evaluateSuperAdminFinanceSummaryAccess,
  type SuperAdminFinanceSummaryDecision,
  validatePolicyEffectiveFromDate,
} from '@/utils/firmPolicyResolver.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import { buildPaginatedMeta, type PaginatedMeta, type SortOrder } from '@/utils/queryControls.js';
import {
  type FieldVisibilityFlags,
  maskBankAccountNumber,
  maskGstin,
  maskIfscCode,
  maskPan,
  redactSensitiveFields,
} from '@/utils/sensitiveFieldRedaction.js';
import type { PlatformContext, TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';
import type {
  ListFirmSettingsAuditQueryDto,
  UpdateFirmApprovalFlagsDto,
  UpdateFirmNumberingPrefixesDto,
  UpdateFirmPrivacyFlagsDto,
  UpdateFirmProfileSettingsDto,
} from '@/validations/firmSettings.validation.js';

export const FIRM_SETTINGS_AUDIT_TARGET_TYPE = 'firm_settings' as const;

const SYSTEM_DEFAULT_CATEGORY_CODES = new Set<string>(
  DEFAULT_EXPENSE_CATEGORIES.map((c) => c.code),
);

export interface FirmSettingsStore {
  repository: FirmSettingsRepository;
}

export interface FirmSummaryPort {
  findShortCodeByFirmId(firmId: string): Promise<string | null>;
}

export interface FirmSettingsAuditReader {
  listForFirmSettings(
    firmId: string,
    params: { page: number; limit: number; sortOrder: SortOrder },
  ): Promise<{ items: AuditEventRecord[]; total: number }>;
}

export interface CreateFirmSettingsServiceOptions {
  store?: FirmSettingsStore;
  firmSummary?: FirmSummaryPort;
  auditService?: AuditEventService;
  auditReader?: FirmSettingsAuditReader;
  now?: () => Date;
}

function assertFirmAdmin(ctx: Readonly<TenantContext>): void {
  if (ctx.userType !== 'firmAdmin') {
    throw AppError.forbidden('Firm administrator access is required');
  }
}

/**
 * Redacts/masks sensitive tax & bank fields strictly before appending to
 * `audit_events` (`OOS-16` zero IP/device; `RBAC-007` zero raw PAN/GSTIN/bank).
 */
function toAuditSettingsSnapshot(dto: FirmSettingsDto): Record<string, unknown> {
  return {
    id: dto.id,
    officeAddress: dto.officeAddress,
    contact: dto.contact,
    barRegistrationNo: dto.barRegistrationNo,
    pan: dto.pan ? maskPan(dto.pan) : null,
    primaryGstin: dto.primaryGstin ? maskGstin(dto.primaryGstin) : null,
    bankAccount: dto.bankAccount
      ? {
          accountHolderName: dto.bankAccount.accountHolderName,
          bankName: dto.bankAccount.bankName,
          branchName: dto.bankAccount.branchName,
          accountNumber: maskBankAccountNumber(dto.bankAccount.accountNumber),
          ifscCode: maskIfscCode(dto.bankAccount.ifscCode),
          accountType: dto.bankAccount.accountType,
        }
      : null,
    logoDocumentId: dto.logoDocumentId,
    letterheadDocumentId: dto.letterheadDocumentId,
    invoiceTermsAndConditions: dto.invoiceTermsAndConditions,
    defaultInvoiceDueDays: dto.defaultInvoiceDueDays,
    currency: dto.currency,
    timezone: dto.timezone,
    financialYearStartMonth: dto.financialYearStartMonth,
    expenseCategoryCount: dto.expenseCategories.length,
    approvalFlags: dto.approvalFlags,
    privacyFlags: dto.privacyFlags,
    version: dto.version,
  };
}

export function createMongooseFirmSettingsStore(
  model: Model<FirmSettingsDocument> = FirmSettingsModel,
): FirmSettingsStore {
  return {
    repository: createFirmSettingsRepository(model),
  };
}

export function createMongooseFirmSummaryPort(): FirmSummaryPort {
  return {
    async findShortCodeByFirmId(firmId) {
      if (!isValidObjectIdHex(firmId)) {
        return null;
      }
      const firm = await PlatformFirmModel.findOne({ _id: toObjectId(firmId, 'firmId') })
        .select({ shortCode: 1 })
        .lean()
        .exec();
      return firm?.shortCode ?? null;
    },
  };
}

export function createMongooseFirmSettingsAuditReader(): FirmSettingsAuditReader {
  return {
    async listForFirmSettings(firmId, params) {
      const firmOid = toObjectId(firmId, 'firmId');
      const filter = { firmId: firmOid, targetType: FIRM_SETTINGS_AUDIT_TARGET_TYPE };
      const sortDir = params.sortOrder === 'asc' ? 1 : -1;
      const skip = (params.page - 1) * params.limit;

      const [docs, total] = await Promise.all([
        AuditEventModel.find(filter)
          .sort({ createdAt: sortDir, _id: sortDir })
          .skip(skip)
          .limit(params.limit)
          .lean()
          .exec(),
        AuditEventModel.countDocuments(filter).exec(),
      ]);

      const items: AuditEventRecord[] = docs.map((doc) => ({
        id: doc._id.toHexString(),
        firmId: doc.firmId ? doc.firmId.toHexString() : null,
        actorType: doc.actorType,
        actorUserId: doc.actorUserId ? doc.actorUserId.toHexString() : null,
        actorRole: doc.actorRole,
        action: doc.action,
        targetType: doc.targetType,
        targetId: doc.targetId ?? null,
        summary: doc.summary,
        before: doc.before ?? null,
        after: doc.after ?? null,
        requestId: doc.requestId,
        createdAt: doc.createdAt,
      }));

      return { items, total };
    },
  };
}

/**
 * Domain service managing singleton firm-private profile, numbering, and
 * governance policy settings (`firm_settings`, `TEN-03`, `TEN-05`, `OOS-11`,
 * `C22-05`/`RC-06`, optimistic `version` concurrency, `RBAC-007` tax/bank &
 * audit-diff redaction, `TEN-008`/`TEN-009` opt-in gate, and `OOS-16` audits).
 */
export function createFirmSettingsService(options: CreateFirmSettingsServiceOptions = {}) {
  const store = options.store ?? createMongooseFirmSettingsStore();
  const firmSummary = options.firmSummary ?? createMongooseFirmSummaryPort();
  const auditService = options.auditService ?? createAuditEventService();
  const auditReader = options.auditReader ?? createMongooseFirmSettingsAuditReader();
  const nowFn = options.now ?? (() => new Date());

  async function ensureInitialized(ctx: Readonly<TenantContext>): Promise<FirmSettingsDto> {
    const existing = await store.repository.findForActiveFirm({ context: ctx });
    if (existing) {
      return existing;
    }
    const shortCode = (await firmSummary.findShortCodeByFirmId(ctx.firmIdHex)) ?? ctx.firmCode;
    return store.repository.findOrInitializeForActiveFirm({ shortCode }, { context: ctx });
  }

  return {
    async getFirmSettings(explicitContext?: Readonly<TenantContext>): Promise<FirmSettingsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      return ensureInitialized(ctx);
    },

    /**
     * Convenience helper ensuring direct service callers for `user`/`staff`
     * receive masked `pan`, `primaryGstin`, `bankAccount.accountNumber`, and
     * `bankAccount.ifscCode` when `canViewTaxAndBankDetails` is `false`.
     */
    async getRedactedFirmSettings(
      fieldVisibility: FieldVisibilityFlags,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<Partial<FirmSettingsDto>> {
      const settings = await this.getFirmSettings(explicitContext);
      return redactSensitiveFields(settings, fieldVisibility, { taxBankMode: 'mask' });
    },

    async updateFirmProfileSettings(
      input: UpdateFirmProfileSettingsDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmSettingsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const current = await ensureInitialized(ctx);
      if (current.version !== input.expectedVersion) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      const effectivePan = input.pan !== undefined ? input.pan : current.pan;
      const effectiveGstin =
        input.primaryGstin !== undefined ? input.primaryGstin : current.primaryGstin;

      if (!hasMatchingPanAndGstin(effectivePan, effectiveGstin)) {
        throw AppError.validationError(
          'PAN embedded in primaryGstin (characters 3-12) must match firm PAN',
        );
      }

      const normalizedCategories =
        input.expenseCategories !== undefined
          ? input.expenseCategories.map((cat) => ({
              code: cat.code.trim().toUpperCase(),
              label: cat.label.trim(),
              isSystemDefault: SYSTEM_DEFAULT_CATEGORY_CODES.has(cat.code.trim().toUpperCase()),
              isActive: cat.isActive,
            }))
          : undefined;

      const patch: Record<string, unknown> = {};
      if (input.officeAddress !== undefined) patch.officeAddress = input.officeAddress;
      if (input.contact !== undefined) patch.contact = input.contact;
      if (input.barRegistrationNo !== undefined) patch.barRegistrationNo = input.barRegistrationNo;
      if (input.pan !== undefined) patch.pan = input.pan;
      if (input.primaryGstin !== undefined) patch.primaryGstin = input.primaryGstin;
      if (input.bankAccount !== undefined) patch.bankAccount = input.bankAccount;
      if (input.logoDocumentId !== undefined) patch.logoDocumentId = input.logoDocumentId;
      if (input.letterheadDocumentId !== undefined) {
        patch.letterheadDocumentId = input.letterheadDocumentId;
      }
      if (input.invoiceTermsAndConditions !== undefined) {
        patch.invoiceTermsAndConditions = input.invoiceTermsAndConditions;
      }
      if (input.defaultInvoiceDueDays !== undefined) {
        patch.defaultInvoiceDueDays = input.defaultInvoiceDueDays;
      }
      if (normalizedCategories !== undefined) {
        patch.expenseCategories = normalizedCategories;
      }

      const updated = await store.repository.updateWithOptimisticLock(
        input.expectedVersion,
        patch,
        ctx.actorId,
        { context: ctx },
      );

      if (!updated) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmId,
        actorType: 'firmUser',
        actorUserId: ctx.actorId,
        actorRole: ctx.userType,
        action: 'firm_settings.profile_updated',
        targetType: FIRM_SETTINGS_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated firm profile settings (v${current.version} -> v${updated.version})`,
        before: toAuditSettingsSnapshot(current),
        after: toAuditSettingsSnapshot(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async updateFirmNumberingPrefixes(
      input: UpdateFirmNumberingPrefixesDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmSettingsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const current = await ensureInitialized(ctx);
      if (current.version !== input.expectedVersion) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      const patch = input.numberingPrefixes;
      const merged: FirmNumberingPrefixes = {
        filePrefix: patch.filePrefix ?? current.numberingPrefixes.filePrefix,
        invoicePrefix: patch.invoicePrefix ?? current.numberingPrefixes.invoicePrefix,
        receiptPrefix: patch.receiptPrefix ?? current.numberingPrefixes.receiptPrefix,
        creditNotePrefix: patch.creditNotePrefix ?? current.numberingPrefixes.creditNotePrefix,
        counselPaymentPrefix:
          patch.counselPaymentPrefix ?? current.numberingPrefixes.counselPaymentPrefix,
        journalPrefix: patch.journalPrefix ?? current.numberingPrefixes.journalPrefix,
        adjustmentPrefix: patch.adjustmentPrefix ?? current.numberingPrefixes.adjustmentPrefix,
        sequencePadding: patch.sequencePadding ?? current.numberingPrefixes.sequencePadding,
        separator: patch.separator ?? current.numberingPrefixes.separator,
      };

      const prefixEntries: ReadonlyArray<[string, string]> = [
        ['filePrefix', merged.filePrefix],
        ['invoicePrefix', merged.invoicePrefix],
        ['receiptPrefix', merged.receiptPrefix],
        ['creditNotePrefix', merged.creditNotePrefix],
        ['counselPaymentPrefix', merged.counselPaymentPrefix],
        ['journalPrefix', merged.journalPrefix],
        ['adjustmentPrefix', merged.adjustmentPrefix],
      ];

      const seen = new Map<string, string>();
      for (const [key, value] of prefixEntries) {
        const normalized = value.trim().toUpperCase();
        const conflictingKey = seen.get(normalized);
        if (conflictingKey) {
          throw AppError.validationError(
            `Numbering prefix "${normalized}" is duplicated between ${conflictingKey} and ${key}; all 7 series prefixes must be pairwise distinct`,
          );
        }
        seen.set(normalized, key);
      }

      const updated = await store.repository.updateNumberingPrefixesWithOptimisticLock(
        input.expectedVersion,
        merged,
        ctx.actorId,
        { context: ctx },
      );

      if (!updated) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmId,
        actorType: 'firmUser',
        actorUserId: ctx.actorId,
        actorRole: ctx.userType,
        action: 'firm_settings.numbering_updated',
        targetType: FIRM_SETTINGS_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated firm numbering prefixes (v${current.version} -> v${updated.version})`,
        before: {
          numberingPrefixes: current.numberingPrefixes,
          version: current.version,
        },
        after: {
          numberingPrefixes: updated.numberingPrefixes,
          version: updated.version,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    /**
     * Updates one or more of the 5 canonical approval toggles (`C22-05`,
     * `TEN-05`) prospectively with optimistic concurrency and append-only audit.
     * - Past `effectiveFrom` dates are rejected (`400 VALIDATION_ERROR`).
     * - Omitted or today-IST `effectiveFrom` applies immediately for NEW records
     *   and clears any superseded scheduled change on the touched flags.
     * - Future `effectiveFrom` preserves the active flag and queues a scheduled
     *   prospective transition under `scheduledApprovalChanges`.
     */
    async updateFirmApprovalFlags(
      input: UpdateFirmApprovalFlagsDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmSettingsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const current = await ensureInitialized(ctx);
      if (current.version !== input.expectedVersion) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      const changeTime = nowFn();
      const todayIst = getCurrentIstDateOnly(changeTime);
      const effectiveFrom =
        input.effectiveFrom !== undefined
          ? validatePolicyEffectiveFromDate(input.effectiveFrom, todayIst)
          : todayIst;
      const isImmediate = effectiveFrom === todayIst;
      const reason = input.reason.trim();

      const nextApprovalFlags: FirmApprovalFlags = { ...current.approvalFlags };
      const nextScheduled: ScheduledApprovalChanges = {};
      for (const key of APPROVAL_TARGET_TYPES) {
        const existingScheduled = current.scheduledApprovalChanges[key];
        if (existingScheduled) {
          nextScheduled[key] = {
            targetValue: existingScheduled.targetValue,
            effectiveFrom: existingScheduled.effectiveFrom,
            scheduledAt: existingScheduled.scheduledAt,
            scheduledBy: toObjectId(existingScheduled.scheduledBy, 'scheduledBy'),
            reason: existingScheduled.reason,
          };
        }
      }

      for (const key of APPROVAL_TARGET_TYPES) {
        const nextVal = input.approvalFlags[key];
        if (nextVal === undefined) {
          continue;
        }
        if (isImmediate) {
          nextApprovalFlags[key] = nextVal;
          delete nextScheduled[key];
        } else {
          nextScheduled[key] = {
            targetValue: nextVal,
            effectiveFrom,
            scheduledAt: changeTime,
            scheduledBy: ctx.actorId,
            reason,
          };
        }
      }

      const updated = await store.repository.updateApprovalFlagsWithOptimisticLock(
        input.expectedVersion,
        {
          approvalFlags: nextApprovalFlags,
          scheduledApprovalChanges: nextScheduled,
          lastPolicyChangeAt: changeTime,
        },
        ctx.actorId,
        { context: ctx },
      );

      if (!updated) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmId,
        actorType: 'firmUser',
        actorUserId: ctx.actorId,
        actorRole: ctx.userType,
        action: 'firm_settings.approval_flags_updated',
        targetType: FIRM_SETTINGS_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `${isImmediate ? 'Updated' : 'Scheduled'} firm approval flags effective ${effectiveFrom} (v${current.version} -> v${updated.version})`,
        before: {
          approvalFlags: current.approvalFlags,
          scheduledApprovalChanges: current.scheduledApprovalChanges,
          version: current.version,
        },
        after: {
          approvalFlags: updated.approvalFlags,
          scheduledApprovalChanges: updated.scheduledApprovalChanges,
          effectiveFrom,
          mode: isImmediate ? 'immediate' : 'scheduled',
          reason,
          version: updated.version,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    /**
     * Updates `privacyFlags.allowGroupFinanceSummary` (`RC-06`, `TEN-05`,
     * `TEN-008`, `TEN-009`) with optimistic concurrency and append-only audit.
     */
    async updateFirmPrivacyFlags(
      input: UpdateFirmPrivacyFlagsDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmSettingsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const current = await ensureInitialized(ctx);
      if (current.version !== input.expectedVersion) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      const changeTime = nowFn();
      const reason = input.reason.trim();
      const nextValue = input.privacyFlags.allowGroupFinanceSummary;

      const updated = await store.repository.updatePrivacyFlagsWithOptimisticLock(
        input.expectedVersion,
        {
          privacyFlags: { allowGroupFinanceSummary: nextValue },
          changedAt: changeTime,
        },
        ctx.actorId,
        { context: ctx },
      );

      if (!updated) {
        throw new AppError({
          code: ERROR_CODES.CONFLICT_STALE_VERSION,
          message: 'Firm settings were modified by another user. Please reload and retry.',
          statusCode: 409,
        });
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmId,
        actorType: 'firmUser',
        actorUserId: ctx.actorId,
        actorRole: ctx.userType,
        action: 'firm_settings.privacy_flags_updated',
        targetType: FIRM_SETTINGS_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated group finance summary opt-in to ${String(nextValue)} (v${current.version} -> v${updated.version})`,
        before: {
          allowGroupFinanceSummary: current.privacyFlags.allowGroupFinanceSummary,
          version: current.version,
        },
        after: {
          allowGroupFinanceSummary: updated.privacyFlags.allowGroupFinanceSummary,
          reason,
          version: updated.version,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    /**
     * Returns paginated `firm_settings` governance audit events strictly scoped
     * to `ctx.firmId`. Diff redaction (`canViewAuditDiffs`) is enforced at the
     * HTTP boundary via `redactResponseForRequest`.
     */
    async listFirmSettingsAuditEvents(
      query: ListFirmSettingsAuditQueryDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ items: AuditEventRecord[]; meta: PaginatedMeta }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const { items, total } = await auditReader.listForFirmSettings(ctx.firmIdHex, {
        page: query.page,
        limit: query.limit,
        sortOrder: query.sortOrder,
      });

      return {
        items,
        meta: buildPaginatedMeta({
          page: query.page,
          limit: query.limit,
          totalItems: total,
        }),
      };
    },

    /**
     * Platform-scoped opt-in gate for Super Admin aggregated finance summary
     * (`TEN-008`, `TEN-009`, `RC-06`). Rejects firm `TenantContext`, reads ONLY
     * `privacyFlags.allowGroupFinanceSummary` (fail-closed `false` when unset),
     * and never exposes PAN, GSTIN, bank, address, or matter details.
     */
    async checkPlatformGroupFinanceSummaryOptIn(
      platformCtx: Readonly<PlatformContext>,
      targetFirmId: string,
      firmStatus: FirmStatus,
    ): Promise<SuperAdminFinanceSummaryDecision> {
      if (
        !platformCtx ||
        platformCtx.scope !== 'platform' ||
        platformCtx.actorType !== 'platformAdmin' ||
        platformCtx.firmId !== null
      ) {
        throw AppError.forbidden(
          'Platform administrator context is required',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }

      const gate = await store.repository.findPrivacyFlagsForPlatformGate(targetFirmId);
      return evaluateSuperAdminFinanceSummaryAccess({
        firmStatus,
        privacyFlags: gate?.privacyFlags ?? null,
      });
    },
  };
}

export type FirmSettingsService = ReturnType<typeof createFirmSettingsService>;
