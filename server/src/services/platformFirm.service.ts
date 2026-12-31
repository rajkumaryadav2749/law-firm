import type { FirmStatus } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AuditEventModel } from '@/models/documents-audit/auditEvent.model.js';
import {
  LoginSessionModel,
  type SessionRevocationReason,
} from '@/models/documents-audit/loginSession.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import {
  type AuditEventRecord,
  type AuditEventService,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import { AppError } from '@/utils/appError.js';
import { normalizeFirmCode } from '@/utils/identity.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  buildPaginatedMeta,
  buildSafeSort,
  type PaginatedMeta,
  type SortOrder,
} from '@/utils/queryControls.js';
import type { PlatformContext, TenantContext } from '@/utils/tenantContext.js';
import { PLATFORM_FIRM_SORT_FIELDS } from '@/validations/platformFirm.validation.js';

export const PLATFORM_FIRM_AUDIT_TARGET_TYPE = 'platform_firm' as const;

const SHORT_CODE_PATTERN = /^[A-Z0-9_-]{2,12}$/;

export interface PlatformFirmDto {
  id: string;
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  onboardedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OwnFirmSummaryDto {
  id: string;
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  onboardedAt: Date | null;
}

export interface PlatformFirmListParams {
  page: number;
  limit: number;
  sortBy?: string;
  sortOrder: SortOrder;
  status?: FirmStatus;
  search?: string;
}

export interface PlatformFirmCreateInput {
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  onboardedAt: Date | null;
  archivedAt: Date | null;
}

export interface PlatformFirmUpdateInput {
  firmCode?: string;
  shortCode?: string;
  legalName?: string;
  displayName?: string;
  status?: FirmStatus;
  onboardedAt?: Date | null;
  archivedAt?: Date | null;
}

/**
 * Injectable persistence port for `platform_firms` (intentionally exposes NO
 * hard-delete method per `H-10` / `TEN-01`).
 */
export interface PlatformFirmStore {
  findById(firmId: string): Promise<PlatformFirmDto | null>;
  findByFirmCode(firmCode: string): Promise<PlatformFirmDto | null>;
  findByShortCode(shortCode: string): Promise<PlatformFirmDto | null>;
  list(params: PlatformFirmListParams): Promise<{ items: PlatformFirmDto[]; total: number }>;
  create(input: PlatformFirmCreateInput): Promise<PlatformFirmDto>;
  updateById(firmId: string, patch: PlatformFirmUpdateInput): Promise<PlatformFirmDto | null>;
}

export type FirmSessionRevoker = (
  firmId: string,
  reason: SessionRevocationReason,
) => Promise<number>;

/**
 * Strictly reads platform governance audits (`firmId: null`,
 * `targetType: 'platform_firm'`, `targetId: firmId`). Never touches private
 * firm operational or financial audit events.
 */
export interface FirmGovernanceAuditReader {
  listForFirm(
    firmId: string,
    params: { page: number; limit: number },
  ): Promise<{ items: AuditEventRecord[]; total: number }>;
}

export interface CreatePlatformFirmServiceOptions {
  store?: PlatformFirmStore;
  auditService?: AuditEventService;
  auditReader?: FirmGovernanceAuditReader;
  sessionRevoker?: FirmSessionRevoker;
  now?: () => Date;
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeShortCode(raw: string): string {
  const normalized = raw.trim().toUpperCase();
  if (!SHORT_CODE_PATTERN.test(normalized)) {
    throw AppError.validationError(
      'Invalid shortCode: must be 2-12 characters using A-Z, 0-9, underscore, or hyphen',
    );
  }
  return normalized;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function toFirmDto(doc: {
  _id: { toHexString(): string };
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  onboardedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): PlatformFirmDto {
  return {
    id: doc._id.toHexString(),
    firmCode: doc.firmCode,
    shortCode: doc.shortCode,
    legalName: doc.legalName,
    displayName: doc.displayName,
    status: doc.status,
    onboardedAt: doc.onboardedAt,
    archivedAt: doc.archivedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toOwnFirmSummary(dto: PlatformFirmDto): OwnFirmSummaryDto {
  return {
    id: dto.id,
    firmCode: dto.firmCode,
    shortCode: dto.shortCode,
    legalName: dto.legalName,
    displayName: dto.displayName,
    status: dto.status,
    onboardedAt: dto.onboardedAt,
  };
}

function toAuditSnapshot(dto: PlatformFirmDto): Record<string, unknown> {
  return {
    id: dto.id,
    firmCode: dto.firmCode,
    shortCode: dto.shortCode,
    legalName: dto.legalName,
    displayName: dto.displayName,
    status: dto.status,
    onboardedAt: dto.onboardedAt ? dto.onboardedAt.toISOString() : null,
    archivedAt: dto.archivedAt ? dto.archivedAt.toISOString() : null,
  };
}

function assertPlatformContext(ctx: Readonly<PlatformContext>): void {
  if (
    !ctx ||
    ctx.scope !== 'platform' ||
    ctx.actorType !== 'platformAdmin' ||
    ctx.firmId !== null
  ) {
    throw AppError.forbidden(
      'Platform administrator context is required',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

export function createMongoosePlatformFirmStore(): PlatformFirmStore {
  return {
    async findById(firmId) {
      if (!isValidObjectIdHex(firmId)) {
        return null;
      }
      const doc = await PlatformFirmModel.findOne({ _id: toObjectId(firmId, 'firmId') })
        .lean()
        .exec();
      return doc ? toFirmDto(doc) : null;
    },

    async findByFirmCode(firmCode) {
      const doc = await PlatformFirmModel.findOne({ firmCode }).lean().exec();
      return doc ? toFirmDto(doc) : null;
    },

    async findByShortCode(shortCode) {
      const doc = await PlatformFirmModel.findOne({ shortCode }).lean().exec();
      return doc ? toFirmDto(doc) : null;
    },

    async list(params) {
      const filter: Record<string, unknown> = {};
      if (params.status) {
        filter.status = params.status;
      }
      if (params.search) {
        const pattern = new RegExp(escapeRegexLiteral(params.search), 'i');
        filter.$or = [
          { firmCode: pattern },
          { shortCode: pattern },
          { legalName: pattern },
          { displayName: pattern },
        ];
      }

      const sort = buildSafeSort(
        params.sortBy,
        params.sortOrder,
        PLATFORM_FIRM_SORT_FIELDS,
        'createdAt',
      );
      const skip = (params.page - 1) * params.limit;

      const [docs, total] = await Promise.all([
        PlatformFirmModel.find(filter).sort(sort).skip(skip).limit(params.limit).lean().exec(),
        PlatformFirmModel.countDocuments(filter).exec(),
      ]);

      return {
        items: docs.map(toFirmDto),
        total,
      };
    },

    async create(input) {
      const doc = await PlatformFirmModel.create({
        firmCode: input.firmCode,
        shortCode: input.shortCode,
        legalName: input.legalName,
        displayName: input.displayName,
        status: input.status,
        adminUserIds: [],
        onboardedAt: input.onboardedAt,
        archivedAt: input.archivedAt,
      });
      return toFirmDto({
        ...doc.toObject({ virtuals: false }),
        _id: doc._id,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      });
    },

    async updateById(firmId, patch) {
      if (!isValidObjectIdHex(firmId)) {
        return null;
      }
      const doc = await PlatformFirmModel.findOneAndUpdate(
        { _id: toObjectId(firmId, 'firmId') },
        { $set: patch },
        { returnDocument: 'after', runValidators: true },
      )
        .lean()
        .exec();
      return doc ? toFirmDto(doc) : null;
    },
  };
}

/**
 * Revokes ALL active `firmUser` sessions for the given `firmId` (never touches
 * `platformAdmin` sessions where `firmId: null`).
 */
export function createMongooseFirmSessionRevoker(): FirmSessionRevoker {
  return async (firmId, reason) => {
    if (!isValidObjectIdHex(firmId)) {
      return 0;
    }
    const res = await LoginSessionModel.updateMany(
      {
        actorType: 'firmUser',
        firmId: toObjectId(firmId, 'firmId'),
        revokedAt: null,
      },
      {
        $set: {
          revokedAt: new Date(),
          revocationReason: reason,
        },
      },
    ).exec();
    return res.modifiedCount;
  };
}

export function createMongooseFirmGovernanceAuditReader(): FirmGovernanceAuditReader {
  return {
    async listForFirm(firmId, params) {
      const filter = {
        firmId: null,
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: firmId,
      };
      const skip = (params.page - 1) * params.limit;

      const [docs, total] = await Promise.all([
        AuditEventModel.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(params.limit)
          .lean()
          .exec(),
        AuditEventModel.countDocuments(filter).exec(),
      ]);

      return {
        items: docs.map((doc) => ({
          id: doc._id.toHexString(),
          firmId: null,
          actorType: doc.actorType,
          actorUserId: doc.actorUserId ? doc.actorUserId.toHexString() : null,
          actorRole: doc.actorRole,
          action: doc.action,
          targetType: doc.targetType,
          targetId: doc.targetId,
          summary: doc.summary,
          before: doc.before,
          after: doc.after,
          requestId: doc.requestId,
          createdAt: doc.createdAt,
        })),
        total,
      };
    },
  };
}

/**
 * Platform Firm Registry & Lifecycle Service (`TEN-01`, `AUDIT-01`, `AUDIT-02`).
 * Enforces immutable `firmCode`/`shortCode` post-activation, explicit state
 * transitions, immediate `firmUser` session revocation on suspend/archive,
 * zero hard-delete (`H-10`), and zero IP/device audit tracking (`OOS-16`).
 */
export function createPlatformFirmService(options: CreatePlatformFirmServiceOptions = {}) {
  const store = options.store ?? createMongoosePlatformFirmStore();
  const auditService = options.auditService ?? createAuditEventService();
  const auditReader = options.auditReader ?? createMongooseFirmGovernanceAuditReader();
  const sessionRevoker = options.sessionRevoker ?? createMongooseFirmSessionRevoker();
  const nowFn = options.now ?? (() => new Date());

  return {
    async listFirms(
      ctx: Readonly<PlatformContext>,
      query: PlatformFirmListParams,
    ): Promise<{ items: PlatformFirmDto[]; meta: PaginatedMeta }> {
      assertPlatformContext(ctx);
      const { items, total } = await store.list(query);
      return {
        items,
        meta: buildPaginatedMeta({
          page: query.page,
          limit: query.limit,
          totalItems: total,
        }),
      };
    },

    async getFirmById(ctx: Readonly<PlatformContext>, firmId: string): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const firm = await store.findById(firmId);
      if (!firm) {
        throw AppError.notFound('Firm not found');
      }
      return firm;
    },

    async getOwnFirmProfile(tenantCtx: Readonly<TenantContext>): Promise<OwnFirmSummaryDto> {
      if (!tenantCtx || tenantCtx.scope !== 'firm' || tenantCtx.actorType !== 'firmUser') {
        throw AppError.forbidden(
          'Firm tenant context is required',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      if (tenantCtx.userType !== 'firmAdmin') {
        throw AppError.forbidden('Firm administrator access is required');
      }
      const firm = await store.findById(tenantCtx.firmIdHex);
      if (!firm) {
        throw AppError.notFound('Firm not found');
      }
      return toOwnFirmSummary(firm);
    },

    async createFirm(
      ctx: Readonly<PlatformContext>,
      input: {
        firmCode: string;
        shortCode: string;
        legalName: string;
        displayName?: string;
        activateImmediately?: boolean;
        reason?: string;
      },
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      const firmCode = normalizeFirmCode(input.firmCode);
      const shortCode = normalizeShortCode(input.shortCode);
      const legalName = input.legalName.trim();
      const displayName = (input.displayName ?? legalName).trim();

      const [existingCode, existingShort] = await Promise.all([
        store.findByFirmCode(firmCode),
        store.findByShortCode(shortCode),
      ]);
      if (existingCode) {
        throw AppError.conflict('A firm with this firmCode already exists');
      }
      if (existingShort) {
        throw AppError.conflict('A firm with this shortCode already exists');
      }

      const now = nowFn();
      const status: FirmStatus = input.activateImmediately === true ? 'active' : 'pending';
      const onboardedAt = status === 'active' ? now : null;

      let created: PlatformFirmDto;
      try {
        created = await store.create({
          firmCode,
          shortCode,
          legalName,
          displayName,
          status,
          onboardedAt,
          archivedAt: null,
        });
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw AppError.conflict('A firm with this firmCode or shortCode already exists');
        }
        throw err;
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.created',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: created.id,
        summary: input.reason
          ? `Created firm ${created.firmCode} (${created.status}): ${input.reason}`
          : `Created firm ${created.firmCode} (${created.status})`,
        before: null,
        after: toAuditSnapshot(created),
        requestId: ctx.requestId,
      });

      return created;
    },

    async updateFirm(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      input: {
        firmCode?: string;
        shortCode?: string;
        legalName?: string;
        displayName?: string;
      },
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }
      if (existing.status === 'archived') {
        throw AppError.conflict('Archived firms are read-only and cannot be modified');
      }

      const patch: PlatformFirmUpdateInput = {};
      if (input.legalName !== undefined) {
        patch.legalName = input.legalName.trim();
      }
      if (input.displayName !== undefined) {
        patch.displayName = input.displayName.trim();
      }

      if (input.firmCode !== undefined) {
        const nextFirmCode = normalizeFirmCode(input.firmCode);
        if (nextFirmCode !== existing.firmCode) {
          if (existing.status !== 'pending') {
            throw AppError.conflict('firmCode is immutable once a firm has been activated');
          }
          const collision = await store.findByFirmCode(nextFirmCode);
          if (collision && collision.id !== existing.id) {
            throw AppError.conflict('A firm with this firmCode already exists');
          }
          patch.firmCode = nextFirmCode;
        }
      }

      if (input.shortCode !== undefined) {
        const nextShortCode = normalizeShortCode(input.shortCode);
        if (nextShortCode !== existing.shortCode) {
          if (existing.status !== 'pending') {
            throw AppError.conflict('shortCode is immutable once a firm has been activated');
          }
          const collision = await store.findByShortCode(nextShortCode);
          if (collision && collision.id !== existing.id) {
            throw AppError.conflict('A firm with this shortCode already exists');
          }
          patch.shortCode = nextShortCode;
        }
      }

      let updated: PlatformFirmDto | null;
      try {
        updated = await store.updateById(firmId, patch);
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw AppError.conflict('A firm with this firmCode or shortCode already exists');
        }
        throw err;
      }

      if (!updated) {
        throw AppError.notFound('Firm not found');
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.updated',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated firm ${updated.firmCode}`,
        before: toAuditSnapshot(existing),
        after: toAuditSnapshot(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async activateFirm(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      input: { reason?: string } = {},
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }
      if (existing.status !== 'pending') {
        throw AppError.conflict(`Cannot activate firm from status "${existing.status}"`);
      }

      const updated = await store.updateById(firmId, {
        status: 'active',
        onboardedAt: existing.onboardedAt ?? nowFn(),
      });
      if (!updated) {
        throw AppError.notFound('Firm not found');
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.activated',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: input.reason
          ? `Activated firm ${updated.firmCode}: ${input.reason}`
          : `Activated firm ${updated.firmCode}`,
        before: toAuditSnapshot(existing),
        after: {
          ...toAuditSnapshot(updated),
          ...(input.reason ? { reason: input.reason } : {}),
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async suspendFirm(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      input: { reason: string },
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }
      if (existing.status !== 'active') {
        throw AppError.conflict(`Cannot suspend firm from status "${existing.status}"`);
      }

      const updated = await store.updateById(firmId, { status: 'suspended' });
      if (!updated) {
        throw AppError.notFound('Firm not found');
      }

      const revokedSessionCount = await sessionRevoker(updated.id, 'adminRevoked');

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.suspended',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Suspended firm ${updated.firmCode}: ${input.reason}`,
        before: toAuditSnapshot(existing),
        after: {
          ...toAuditSnapshot(updated),
          reason: input.reason,
          revokedSessionCount,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async reactivateFirm(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      input: { reason: string },
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }
      if (existing.status !== 'suspended') {
        throw AppError.conflict(`Cannot reactivate firm from status "${existing.status}"`);
      }

      const updated = await store.updateById(firmId, {
        status: 'active',
        onboardedAt: existing.onboardedAt,
      });
      if (!updated) {
        throw AppError.notFound('Firm not found');
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.reactivated',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Reactivated firm ${updated.firmCode}: ${input.reason}`,
        before: toAuditSnapshot(existing),
        after: {
          ...toAuditSnapshot(updated),
          reason: input.reason,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async archiveFirm(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      input: { reason: string },
    ): Promise<PlatformFirmDto> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }
      if (existing.status === 'archived') {
        throw AppError.conflict('Firm is already archived');
      }

      const updated = await store.updateById(firmId, {
        status: 'archived',
        archivedAt: nowFn(),
      });
      if (!updated) {
        throw AppError.notFound('Firm not found');
      }

      const revokedSessionCount = await sessionRevoker(updated.id, 'adminRevoked');

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.archived',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Archived firm ${updated.firmCode}: ${input.reason}`,
        before: toAuditSnapshot(existing),
        after: {
          ...toAuditSnapshot(updated),
          reason: input.reason,
          revokedSessionCount,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async listFirmGovernanceAuditEvents(
      ctx: Readonly<PlatformContext>,
      firmId: string,
      query: { page: number; limit: number },
    ): Promise<{ items: AuditEventRecord[]; meta: PaginatedMeta }> {
      assertPlatformContext(ctx);
      toObjectId(firmId, 'firmId');
      const existing = await store.findById(firmId);
      if (!existing) {
        throw AppError.notFound('Firm not found');
      }

      const { items, total } = await auditReader.listForFirm(firmId, {
        page: query.page,
        limit: query.limit,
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
  };
}

export type PlatformFirmService = ReturnType<typeof createPlatformFirmService>;
