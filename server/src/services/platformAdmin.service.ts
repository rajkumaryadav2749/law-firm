import type { AccountStatus } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  LoginSessionModel,
  type SessionRevocationReason,
} from '@/models/documents-audit/loginSession.model.js';
import {
  createDefaultPlatformPermissions,
  PLATFORM_PERMISSION_KEYS,
  PlatformAdminModel,
  type PlatformAdminPermissions,
} from '@/models/platform/platformAdmin.model.js';
import { type AuditEventService, createAuditEventService } from '@/services/auditEvent.service.js';
import { AppError } from '@/utils/appError.js';
import { normalizeEmail } from '@/utils/identity.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import { DEFAULT_BCRYPT_ROUNDS, hashPassword } from '@/utils/password.js';
import {
  buildPaginatedMeta,
  buildSafeSort,
  type PaginatedMeta,
  type SortOrder,
} from '@/utils/queryControls.js';
import type { PlatformContext } from '@/utils/tenantContext.js';
import { PLATFORM_ADMIN_SORT_FIELDS } from '@/validations/platformAdmin.validation.js';

export interface PlatformAdminPublicDto {
  id: string;
  adminName: string;
  email: string;
  normalizedEmail: string;
  platformPermissions: PlatformAdminPermissions;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlatformAdminStoreListParams {
  page: number;
  limit: number;
  sortBy?: string;
  sortOrder: SortOrder;
  status?: AccountStatus;
  search?: string;
}

export interface PlatformAdminStoreCreateInput {
  adminName: string;
  email: string;
  normalizedEmail: string;
  passwordHash: string;
  platformPermissions: PlatformAdminPermissions;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
}

export interface PlatformAdminStoreUpdateInput {
  adminName?: string;
  platformPermissions?: PlatformAdminPermissions;
  mfaEnabled?: boolean;
  status?: AccountStatus;
  authzVersion?: number;
}

/**
 * Injectable persistence port for `platform_admins` (never exposes `passwordHash`
 * or token hashes in returned records).
 */
export interface PlatformAdminStore {
  findById(adminId: string): Promise<PlatformAdminPublicDto | null>;
  findByNormalizedEmail(normalizedEmail: string): Promise<PlatformAdminPublicDto | null>;
  list(params: PlatformAdminStoreListParams): Promise<{
    items: PlatformAdminPublicDto[];
    total: number;
  }>;
  countActiveAdmins(): Promise<number>;
  countActiveAdminsWithManagePlatformAdmins(): Promise<number>;
  create(input: PlatformAdminStoreCreateInput): Promise<PlatformAdminPublicDto>;
  updateById(
    adminId: string,
    patch: PlatformAdminStoreUpdateInput,
  ): Promise<PlatformAdminPublicDto | null>;
}

export type PlatformAdminSessionRevoker = (
  adminId: string,
  reason: SessionRevocationReason,
) => Promise<number>;

export interface CreatePlatformAdminServiceOptions {
  store?: PlatformAdminStore;
  auditService?: AuditEventService;
  sessionRevoker?: PlatformAdminSessionRevoker;
  bcryptRounds?: number;
}

const SAFE_PROJECTION = {
  passwordHash: 0,
  resetTokenHash: 0,
  inviteTokenHash: 0,
} as const;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function toPublicDto(doc: {
  _id: { toHexString(): string };
  adminName: string;
  email: string;
  normalizedEmail: string;
  platformPermissions?: Partial<PlatformAdminPermissions>;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): PlatformAdminPublicDto {
  return {
    id: doc._id.toHexString(),
    adminName: doc.adminName,
    email: doc.email,
    normalizedEmail: doc.normalizedEmail,
    platformPermissions: createDefaultPlatformPermissions(doc.platformPermissions),
    mfaEnabled: doc.mfaEnabled,
    status: doc.status,
    authzVersion: doc.authzVersion,
    mustResetPassword: doc.mustResetPassword,
    lastLoginAt: doc.lastLoginAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function permissionsChanged(
  prev: PlatformAdminPermissions,
  next: PlatformAdminPermissions,
): boolean {
  return PLATFORM_PERMISSION_KEYS.some((key) => prev[key] !== next[key]);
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

/**
 * Default Mongoose-backed `PlatformAdminStore` using strict secret exclusions.
 */
export function createMongoosePlatformAdminStore(): PlatformAdminStore {
  return {
    async findById(adminId) {
      if (!isValidObjectIdHex(adminId)) {
        return null;
      }
      const doc = await PlatformAdminModel.findOne({ _id: toObjectId(adminId, 'adminId') })
        .select(SAFE_PROJECTION)
        .lean()
        .exec();
      return doc ? toPublicDto(doc) : null;
    },

    async findByNormalizedEmail(normalizedEmail) {
      const doc = await PlatformAdminModel.findOne({ normalizedEmail })
        .select(SAFE_PROJECTION)
        .lean()
        .exec();
      return doc ? toPublicDto(doc) : null;
    },

    async list(params) {
      const filter: Record<string, unknown> = {};
      if (params.status) {
        filter.status = params.status;
      }
      if (params.search) {
        const pattern = new RegExp(escapeRegexLiteral(params.search), 'i');
        filter.$or = [{ adminName: pattern }, { normalizedEmail: pattern }];
      }

      const sort = buildSafeSort(
        params.sortBy,
        params.sortOrder,
        PLATFORM_ADMIN_SORT_FIELDS,
        'createdAt',
      );
      const skip = (params.page - 1) * params.limit;

      const [docs, total] = await Promise.all([
        PlatformAdminModel.find(filter)
          .select(SAFE_PROJECTION)
          .sort(sort)
          .skip(skip)
          .limit(params.limit)
          .lean()
          .exec(),
        PlatformAdminModel.countDocuments(filter).exec(),
      ]);

      return {
        items: docs.map(toPublicDto),
        total,
      };
    },

    async countActiveAdmins() {
      return PlatformAdminModel.countDocuments({ status: 'active' }).exec();
    },

    async countActiveAdminsWithManagePlatformAdmins() {
      return PlatformAdminModel.countDocuments({
        status: 'active',
        'platformPermissions.managePlatformAdmins': true,
      }).exec();
    },

    async create(input) {
      const doc = await PlatformAdminModel.create(input);
      return toPublicDto({
        ...doc.toObject({ virtuals: false }),
        _id: doc._id,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      });
    },

    async updateById(adminId, patch) {
      if (!isValidObjectIdHex(adminId)) {
        return null;
      }
      const doc = await PlatformAdminModel.findOneAndUpdate(
        { _id: toObjectId(adminId, 'adminId') },
        { $set: patch },
        { returnDocument: 'after', runValidators: true, projection: SAFE_PROJECTION },
      )
        .lean()
        .exec();
      return doc ? toPublicDto(doc) : null;
    },
  };
}

/**
 * Revokes all active sessions for a `platformAdmin` strictly under `firmId: null`.
 */
export function createMongoosePlatformSessionRevoker(): PlatformAdminSessionRevoker {
  return async (adminId, reason) => {
    if (!isValidObjectIdHex(adminId)) {
      return 0;
    }
    const res = await LoginSessionModel.updateMany(
      {
        actorType: 'platformAdmin',
        actorId: toObjectId(adminId, 'adminId'),
        firmId: null,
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

function toAuditDto(dto: PlatformAdminPublicDto): Record<string, unknown> {
  return {
    id: dto.id,
    adminName: dto.adminName,
    normalizedEmail: dto.normalizedEmail,
    platformPermissions: dto.platformPermissions,
    mfaEnabled: dto.mfaEnabled,
    status: dto.status,
    authzVersion: dto.authzVersion,
  };
}

/**
 * Platform Administrator account governance service (`platform_admins`).
 * Enforces least-privilege defaults, `authzVersion` bumping, session revocation,
 * last-active-admin & self-lockout protection, and redacted `firmId: null` audits.
 */
export function createPlatformAdminService(options: CreatePlatformAdminServiceOptions = {}) {
  const store = options.store ?? createMongoosePlatformAdminStore();
  const auditService = options.auditService ?? createAuditEventService();
  const sessionRevoker = options.sessionRevoker ?? createMongoosePlatformSessionRevoker();
  const bcryptRounds = options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;

  return {
    async getSelfProfile(ctx: Readonly<PlatformContext>): Promise<PlatformAdminPublicDto> {
      assertPlatformContext(ctx);
      const admin = await store.findById(ctx.actorIdHex);
      if (!admin) {
        throw AppError.notFound('Platform administrator not found');
      }
      if (admin.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive. Contact the platform administrator.',
          statusCode: 401,
        });
      }
      return admin;
    },

    async listPlatformAdmins(
      ctx: Readonly<PlatformContext>,
      query: PlatformAdminStoreListParams,
    ): Promise<{ items: PlatformAdminPublicDto[]; meta: PaginatedMeta }> {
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

    async getPlatformAdminById(
      ctx: Readonly<PlatformContext>,
      adminId: string,
    ): Promise<PlatformAdminPublicDto> {
      assertPlatformContext(ctx);
      toObjectId(adminId, 'adminId');
      const admin = await store.findById(adminId);
      if (!admin) {
        throw AppError.notFound('Platform administrator not found');
      }
      return admin;
    },

    async createPlatformAdmin(
      ctx: Readonly<PlatformContext>,
      input: {
        adminName: string;
        email: string;
        password: string;
        platformPermissions?: Partial<PlatformAdminPermissions>;
        mfaEnabled?: boolean;
      },
    ): Promise<PlatformAdminPublicDto> {
      assertPlatformContext(ctx);
      const normalizedEmail = normalizeEmail(input.email);
      const existing = await store.findByNormalizedEmail(normalizedEmail);
      if (existing) {
        throw AppError.conflict('A platform administrator with this email already exists');
      }

      const passwordHash = await hashPassword(input.password, bcryptRounds);
      const platformPermissions = createDefaultPlatformPermissions(input.platformPermissions);

      let created: PlatformAdminPublicDto;
      try {
        created = await store.create({
          adminName: input.adminName.trim(),
          email: input.email.trim(),
          normalizedEmail,
          passwordHash,
          platformPermissions,
          mfaEnabled: input.mfaEnabled ?? true,
          status: 'active',
          authzVersion: 1,
          mustResetPassword: false,
        });
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw AppError.conflict('A platform administrator with this email already exists');
        }
        throw err;
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platformAdmin.created',
        targetType: 'platformAdmin',
        targetId: created.id,
        summary: `Created platform administrator ${created.normalizedEmail}`,
        before: null,
        after: toAuditDto(created),
        requestId: ctx.requestId,
      });

      return created;
    },

    async updatePlatformAdmin(
      ctx: Readonly<PlatformContext>,
      adminId: string,
      input: {
        adminName?: string;
        platformPermissions?: Partial<PlatformAdminPermissions>;
        mfaEnabled?: boolean;
      },
    ): Promise<PlatformAdminPublicDto> {
      assertPlatformContext(ctx);
      toObjectId(adminId, 'adminId');
      const existing = await store.findById(adminId);
      if (!existing) {
        throw AppError.notFound('Platform administrator not found');
      }

      const patch: PlatformAdminStoreUpdateInput = {};
      if (input.adminName !== undefined) {
        patch.adminName = input.adminName.trim();
      }
      if (input.mfaEnabled !== undefined) {
        patch.mfaEnabled = input.mfaEnabled;
      }

      if (input.platformPermissions !== undefined) {
        const nextPermissions = createDefaultPlatformPermissions({
          ...existing.platformPermissions,
          ...input.platformPermissions,
        });

        if (
          existing.status === 'active' &&
          existing.platformPermissions.managePlatformAdmins &&
          !nextPermissions.managePlatformAdmins
        ) {
          const remainingManagers = await store.countActiveAdminsWithManagePlatformAdmins();
          if (remainingManagers <= 1) {
            throw AppError.conflict(
              'Cannot remove managePlatformAdmins from the last active platform administrator',
            );
          }
        }

        patch.platformPermissions = nextPermissions;
        if (permissionsChanged(existing.platformPermissions, nextPermissions)) {
          patch.authzVersion = existing.authzVersion + 1;
        }
      }

      const updated = await store.updateById(adminId, patch);
      if (!updated) {
        throw AppError.notFound('Platform administrator not found');
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platformAdmin.updated',
        targetType: 'platformAdmin',
        targetId: updated.id,
        summary: `Updated platform administrator ${updated.normalizedEmail}`,
        before: toAuditDto(existing),
        after: toAuditDto(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async changePlatformAdminStatus(
      ctx: Readonly<PlatformContext>,
      adminId: string,
      input: { status: 'active' | 'inactive' | 'locked'; reason?: string },
    ): Promise<PlatformAdminPublicDto> {
      assertPlatformContext(ctx);
      toObjectId(adminId, 'adminId');
      const existing = await store.findById(adminId);
      if (!existing) {
        throw AppError.notFound('Platform administrator not found');
      }

      const disabling = input.status === 'inactive' || input.status === 'locked';
      if (disabling) {
        if (existing.id === ctx.actorIdHex) {
          throw AppError.badRequest(
            'Platform administrators cannot deactivate or lock their own account',
          );
        }

        if (existing.status === 'active') {
          const activeAdmins = await store.countActiveAdmins();
          if (activeAdmins <= 1) {
            throw AppError.conflict(
              'Cannot deactivate or lock the last active platform administrator',
            );
          }

          if (existing.platformPermissions.managePlatformAdmins) {
            const activeManagers = await store.countActiveAdminsWithManagePlatformAdmins();
            if (activeManagers <= 1) {
              throw AppError.conflict(
                'Cannot deactivate or lock the last active administrator with managePlatformAdmins permission',
              );
            }
          }
        }
      }

      const statusChanged = existing.status !== input.status;
      const nextAuthzVersion =
        statusChanged || disabling ? existing.authzVersion + 1 : existing.authzVersion;

      const updated = await store.updateById(adminId, {
        status: input.status,
        authzVersion: nextAuthzVersion,
      });
      if (!updated) {
        throw AppError.notFound('Platform administrator not found');
      }

      if (disabling) {
        await sessionRevoker(updated.id, 'adminRevoked');
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: ctx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platformAdmin.statusChanged',
        targetType: 'platformAdmin',
        targetId: updated.id,
        summary: input.reason
          ? `Changed platform administrator status ${existing.status} -> ${input.status}: ${input.reason}`
          : `Changed platform administrator status ${existing.status} -> ${input.status}`,
        before: toAuditDto(existing),
        after: toAuditDto(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },
  };
}

export type PlatformAdminService = ReturnType<typeof createPlatformAdminService>;
