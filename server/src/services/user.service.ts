import type { Model } from 'mongoose';

import type { AccountStatus, FirmStatus, UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { type UserDocument, UserModel } from '@/models/access/user.model.js';
import {
  LoginSessionModel,
  type SessionRevocationReason,
} from '@/models/documents-audit/loginSession.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import {
  createUserRepository,
  type FirmUserDto,
  type ListUsersQuery,
  toFirmUserDto,
  type UserRepository,
} from '@/repositories/user.repository.js';
import { type AuditEventService, createAuditEventService } from '@/services/auditEvent.service.js';
import {
  type AuthTokenDeliveryPort,
  DEFAULT_AUTH_LOCKOUT_CONFIG,
} from '@/services/authCredentials.service.js';
import { PLATFORM_FIRM_AUDIT_TARGET_TYPE } from '@/services/platformFirm.service.js';
import { AppError } from '@/utils/appError.js';
import { generateOpaqueToken, normalizeEmail, normalizeMobile } from '@/utils/identity.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import { DEFAULT_BCRYPT_ROUNDS, hashPassword } from '@/utils/password.js';
import type { PaginatedMeta } from '@/utils/queryControls.js';
import type { PlatformContext, TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';

/**
 * Deterministic placeholder `roleTemplateId` values used strictly until Phase
 * `P017` (`role_templates` 16x6 RBAC CRUD) assigns firm-owned role templates.
 */
export const DEFAULT_ROLE_TEMPLATE_IDS: Readonly<Record<UserType, string>> = Object.freeze({
  firmAdmin: '000000000000000000000001',
  user: '000000000000000000000002',
  staff: '000000000000000000000003',
});

export const USER_AUDIT_TARGET_TYPE = 'user' as const;

export interface UserAuthMetaRecord {
  id: string;
  firmId: string;
  userType: UserType;
  status: AccountStatus;
  authzVersion: number;
  hasPendingInviteToken: boolean;
  email: string | null;
  mobile: string | null;
}

export interface TargetFirmForProvisioning {
  id: string;
  firmCode: string;
  status: FirmStatus;
}

export interface UserLifecycleStore {
  repository: UserRepository;
  getAuthMeta(ctx: Readonly<TenantContext>, userId: string): Promise<UserAuthMetaRecord | null>;
  setInviteToken(
    ctx: Readonly<TenantContext>,
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void>;
  setResetTokenAndForceReset(
    ctx: Readonly<TenantContext>,
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    nextAuthzVersion: number,
  ): Promise<void>;
  clearTokensAndLockout(ctx: Readonly<TenantContext>, userId: string): Promise<void>;
  clearLockoutCounters(ctx: Readonly<TenantContext>, userId: string): Promise<void>;
  /**
   * Explicit platform-scoped provisioning path used strictly by Super Admin
   * (`POST /api/v1/platform/firms/:id/admins`). Never enters `TenantContext`.
   */
  findFirmForProvisioning(firmId: string): Promise<TargetFirmForProvisioning | null>;
  createFirmAdminForPlatform(
    firmId: string,
    input: {
      fullName: string;
      email: string | null;
      normalizedEmail: string | null;
      mobile: string | null;
      normalizedMobile: string | null;
      passwordHash: string;
      roleTemplateId: string;
      status: 'invited' | 'active';
      mustResetPassword: boolean;
      inviteTokenHash: string | null;
      inviteTokenExpiresAt: Date | null;
    },
  ): Promise<FirmUserDto>;
}

export type UserSessionRevoker = (
  firmId: string,
  userId: string,
  reason: SessionRevocationReason,
) => Promise<number>;

export interface CreateUserServiceOptions {
  store?: UserLifecycleStore;
  auditService?: AuditEventService;
  tokenDelivery?: AuthTokenDeliveryPort;
  sessionRevoker?: UserSessionRevoker;
  bcryptRounds?: number;
  now?: () => Date;
}

export interface CreateOrInviteUserCommand {
  fullName: string;
  userType?: UserType;
  email?: string | null;
  mobile?: string | null;
  mode?: 'invite' | 'direct';
  initialPassword?: string;
  mustResetPassword?: boolean;
  roleTemplateId?: string;
}

export interface ProvisionFirmAdminCommand {
  fullName: string;
  email?: string | null;
  mobile?: string | null;
  mode?: 'invite' | 'direct';
  initialPassword?: string;
  mustResetPassword?: boolean;
  roleTemplateId?: string;
}

export interface UpdateFirmUserCommand {
  fullName?: string;
  email?: string | null;
  mobile?: string | null;
  userType?: UserType;
  roleTemplateId?: string;
}

export interface UpdateSelfProfileCommand {
  fullName?: string;
  email?: string | null;
  mobile?: string | null;
}

const DUPLICATE_USER_MESSAGE = 'A user with this email or mobile already exists in this firm';

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function normalizeOptionalEmail(email: string | null | undefined): {
  raw: string | null;
  normalized: string | null;
} {
  if (email === undefined || email === null) return { raw: null, normalized: null };
  const trimmed = email.trim();
  if (trimmed.length === 0) return { raw: null, normalized: null };
  return { raw: trimmed, normalized: normalizeEmail(trimmed) };
}

function normalizeOptionalMobile(mobile: string | null | undefined): {
  raw: string | null;
  normalized: string | null;
} {
  if (mobile === undefined || mobile === null) return { raw: null, normalized: null };
  const trimmed = mobile.trim();
  if (trimmed.length === 0) return { raw: null, normalized: null };
  return { raw: trimmed, normalized: normalizeMobile(trimmed) };
}

function toAuditUserSnapshot(dto: FirmUserDto): Record<string, unknown> {
  return {
    id: dto.id,
    userType: dto.userType,
    fullName: dto.fullName,
    email: dto.email,
    mobile: dto.mobile,
    roleTemplateId: dto.roleTemplateId,
    status: dto.status,
    mustResetPassword: dto.mustResetPassword,
    authzVersion: dto.authzVersion,
  };
}

function generateUnguessableInvitePassword(): string {
  return `Inv!${generateOpaqueToken(16).rawToken}9a`;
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

function assertFirmAdmin(ctx: Readonly<TenantContext>): void {
  if (ctx.userType !== 'firmAdmin') {
    throw AppError.forbidden('Firm administrator access is required');
  }
}

export function createMongooseUserLifecycleStore(
  model: Model<UserDocument> = UserModel,
): UserLifecycleStore {
  const repository = createUserRepository(model);

  return {
    repository,

    async getAuthMeta(ctx, userId) {
      if (!isValidObjectIdHex(userId)) {
        return null;
      }
      const doc = await model
        .findOne({ _id: toObjectId(userId, 'userId'), firmId: ctx.firmId })
        .select({
          _id: 1,
          firmId: 1,
          userType: 1,
          status: 1,
          authzVersion: 1,
          inviteTokenHash: 1,
          email: 1,
          mobile: 1,
        })
        .lean()
        .exec();

      if (!doc) {
        return null;
      }

      return {
        id: doc._id.toHexString(),
        firmId: doc.firmId.toHexString(),
        userType: doc.userType,
        status: doc.status,
        authzVersion: doc.authzVersion,
        hasPendingInviteToken:
          typeof doc.inviteTokenHash === 'string' && doc.inviteTokenHash.length > 0,
        email: doc.email ?? null,
        mobile: doc.mobile ?? null,
      };
    },

    async setInviteToken(ctx, userId, tokenHash, expiresAt) {
      await model
        .updateOne(
          { _id: toObjectId(userId, 'userId'), firmId: ctx.firmId },
          {
            $set: {
              inviteTokenHash: tokenHash,
              inviteTokenExpiresAt: expiresAt,
            },
          },
        )
        .exec();
    },

    async setResetTokenAndForceReset(ctx, userId, tokenHash, expiresAt, nextAuthzVersion) {
      await model
        .updateOne(
          { _id: toObjectId(userId, 'userId'), firmId: ctx.firmId },
          {
            $set: {
              resetTokenHash: tokenHash,
              resetTokenExpiresAt: expiresAt,
              mustResetPassword: true,
              authzVersion: nextAuthzVersion,
            },
          },
        )
        .exec();
    },

    async clearTokensAndLockout(ctx, userId) {
      await model
        .updateOne(
          { _id: toObjectId(userId, 'userId'), firmId: ctx.firmId },
          {
            $set: {
              inviteTokenHash: null,
              inviteTokenExpiresAt: null,
              resetTokenHash: null,
              resetTokenExpiresAt: null,
              failedLoginAttempts: 0,
              lockoutUntil: null,
            },
          },
        )
        .exec();
    },

    async clearLockoutCounters(ctx, userId) {
      await model
        .updateOne(
          { _id: toObjectId(userId, 'userId'), firmId: ctx.firmId },
          {
            $set: {
              failedLoginAttempts: 0,
              lockoutUntil: null,
            },
          },
        )
        .exec();
    },

    async findFirmForProvisioning(firmId) {
      if (!isValidObjectIdHex(firmId)) {
        return null;
      }
      const doc = await PlatformFirmModel.findOne({ _id: toObjectId(firmId, 'firmId') })
        .select({ _id: 1, firmCode: 1, status: 1 })
        .lean()
        .exec();
      if (!doc) {
        return null;
      }
      return {
        id: doc._id.toHexString(),
        firmCode: doc.firmCode,
        status: doc.status,
      };
    },

    async createFirmAdminForPlatform(firmId, input) {
      const targetFirmObjId = toObjectId(firmId, 'firmId');
      const orClauses: Record<string, unknown>[] = [];
      if (input.normalizedEmail !== null) {
        orClauses.push({ normalizedEmail: input.normalizedEmail });
      }
      if (input.normalizedMobile !== null) {
        orClauses.push({ normalizedMobile: input.normalizedMobile });
      }
      const dup = await model.exists({ firmId: targetFirmObjId, $or: orClauses }).exec();
      if (dup) {
        throw AppError.conflict(DUPLICATE_USER_MESSAGE);
      }

      try {
        const doc = await model.create({
          firmId: targetFirmObjId,
          userType: 'firmAdmin',
          fullName: input.fullName,
          email: input.email,
          normalizedEmail: input.normalizedEmail,
          mobile: input.mobile,
          normalizedMobile: input.normalizedMobile,
          passwordHash: input.passwordHash,
          roleTemplateId: toObjectId(input.roleTemplateId, 'roleTemplateId'),
          status: input.status,
          mustResetPassword: input.mustResetPassword,
          authzVersion: 1,
          assignedProjectIdsCache: [],
          inviteTokenHash: input.inviteTokenHash,
          inviteTokenExpiresAt: input.inviteTokenExpiresAt,
        });
        return toFirmUserDto(doc.toObject({ virtuals: false }));
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw AppError.conflict(DUPLICATE_USER_MESSAGE);
        }
        throw err;
      }
    },
  };
}

export function createMongooseUserSessionRevoker(): UserSessionRevoker {
  return async (firmId, userId, reason) => {
    if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
      return 0;
    }
    const res = await LoginSessionModel.updateMany(
      {
        actorType: 'firmUser',
        firmId: toObjectId(firmId, 'firmId'),
        actorId: toObjectId(userId, 'userId'),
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

/**
 * Firm User & Staff lifecycle service (`AUTH-01`, `AUTH-03`, `L-07`, `OOS-07`, `OOS-16`).
 * Enforces firm-scoped isolation, last-Firm-Admin protection, self-action safety,
 * single-use invite/reset token delivery (never returned in HTTP JSON), immediate
 * session revocation, and zero hard-delete.
 */
export function createUserService(options: CreateUserServiceOptions = {}) {
  const store = options.store ?? createMongooseUserLifecycleStore();
  const auditService = options.auditService ?? createAuditEventService();
  const tokenDelivery = options.tokenDelivery;
  const sessionRevoker = options.sessionRevoker ?? createMongooseUserSessionRevoker();
  const bcryptRounds = options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
  const nowFn = options.now ?? (() => new Date());

  return {
    async listUsers(
      query: ListUsersQuery,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ items: FirmUserDto[]; meta: PaginatedMeta }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.list(query, { context: ctx });
    },

    async getUserById(
      userId: string,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.findByIdOrThrow(userId, { context: ctx });
    },

    async getSelfProfile(explicitContext?: Readonly<TenantContext>): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      return store.repository.findByIdOrThrow(ctx.actorIdHex, { context: ctx });
    },

    async updateSelfProfile(
      input: UpdateSelfProfileCommand,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      const before = await store.repository.findByIdOrThrow(ctx.actorIdHex, { context: ctx });
      const updated = await store.repository.updateProfile(
        ctx.actorIdHex,
        {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...('email' in input ? { email: input.email } : {}),
          ...('mobile' in input ? { mobile: input.mobile } : {}),
        },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.self_profile_updated',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated own profile (${updated.fullName})`,
        before: toAuditUserSnapshot(before),
        after: toAuditUserSnapshot(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async createOrInviteUser(
      input: CreateOrInviteUserCommand,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const userType: UserType = input.userType ?? 'user';
      const mode = input.mode ?? 'invite';
      const roleTemplateId = input.roleTemplateId ?? DEFAULT_ROLE_TEMPLATE_IDS[userType];
      const emailParts = normalizeOptionalEmail(input.email);
      const mobileParts = normalizeOptionalMobile(input.mobile);
      if (emailParts.normalized === null && mobileParts.normalized === null) {
        throw AppError.validationError('At least one of email or mobile is required');
      }

      if (mode === 'invite' && input.initialPassword !== undefined) {
        throw AppError.validationError('initialPassword must not be supplied in invite mode');
      }
      if (mode === 'direct' && !input.initialPassword) {
        throw AppError.validationError('initialPassword is required in direct mode');
      }

      const passwordHash =
        mode === 'direct'
          ? await hashPassword(input.initialPassword!, bcryptRounds)
          : await hashPassword(generateUnguessableInvitePassword(), bcryptRounds);

      const status: AccountStatus = mode === 'invite' ? 'invited' : 'active';
      const mustResetPassword = mode === 'invite' ? true : (input.mustResetPassword ?? true);

      const created = await store.repository.create(
        {
          userType,
          fullName: input.fullName,
          email: emailParts.raw,
          mobile: mobileParts.raw,
          passwordHash,
          roleTemplateId,
          status,
          mustResetPassword,
          authzVersion: 1,
        },
        { context: ctx },
      );

      if (mode === 'invite') {
        const { rawToken, tokenHash } = generateOpaqueToken(32);
        const expiresAt = new Date(
          nowFn().getTime() + DEFAULT_AUTH_LOCKOUT_CONFIG.inviteTokenTtlMs,
        );
        await store.setInviteToken(ctx, created.id, tokenHash, expiresAt);
        await tokenDelivery?.deliverInviteToken({
          actorType: 'firmUser',
          actorId: created.id,
          firmId: ctx.firmIdHex,
          firmCode: ctx.firmCode,
          recipientEmail: emailParts.normalized,
          recipientMobile: mobileParts.normalized,
          rawToken,
          expiresAt,
        });
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: mode === 'invite' ? 'user.invited' : 'user.created',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: created.id,
        summary:
          mode === 'invite'
            ? `Invited ${created.userType} ${created.fullName}`
            : `Created active ${created.userType} ${created.fullName}`,
        before: null,
        after: toAuditUserSnapshot(created),
        requestId: ctx.requestId,
      });

      return created;
    },

    async updateUserProfile(
      userId: string,
      input: UpdateFirmUserCommand,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });

      const userTypeChanged = input.userType !== undefined && input.userType !== existing.userType;
      const roleChanged =
        input.roleTemplateId !== undefined && input.roleTemplateId !== existing.roleTemplateId;

      if (userTypeChanged && existing.userType === 'firmAdmin' && input.userType !== 'firmAdmin') {
        if (existing.id === ctx.actorIdHex) {
          throw AppError.validationError('Firm administrator cannot demote their own account');
        }
        if (existing.status === 'active') {
          const activeAdmins = await store.repository.countActiveFirmAdmins({ context: ctx });
          if (activeAdmins <= 1) {
            throw AppError.conflict('Cannot demote the last active firm administrator');
          }
        }
      }

      const nextAuthzVersion =
        userTypeChanged || roleChanged ? existing.authzVersion + 1 : undefined;

      const updated = await store.repository.updateProfile(
        existing.id,
        {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...('email' in input ? { email: input.email } : {}),
          ...('mobile' in input ? { mobile: input.mobile } : {}),
          ...(input.userType !== undefined ? { userType: input.userType } : {}),
          ...(input.roleTemplateId !== undefined ? { roleTemplateId: input.roleTemplateId } : {}),
          ...(nextAuthzVersion !== undefined ? { authzVersion: nextAuthzVersion } : {}),
        },
        { context: ctx },
      );

      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.updated',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated user ${updated.fullName}`,
        before: toAuditUserSnapshot(existing),
        after: toAuditUserSnapshot(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async activateUser(
      userId: string,
      input: { reason?: string } = {},
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });
      if (existing.status === 'active' || existing.status === 'locked') {
        throw AppError.conflict(`Cannot activate user from status "${existing.status}"`);
      }

      if (existing.status === 'invited') {
        const meta = await store.getAuthMeta(ctx, existing.id);
        if (meta?.hasPendingInviteToken) {
          throw AppError.conflict(
            'Invited user must complete invite acceptance to set a password before activation',
          );
        }
      }

      await store.clearTokensAndLockout(ctx, existing.id);
      const updated = await store.repository.updateProfile(
        existing.id,
        { status: 'active' },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.activated',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: input.reason
          ? `Activated user ${updated.fullName}: ${input.reason}`
          : `Activated user ${updated.fullName}`,
        before: toAuditUserSnapshot(existing),
        after: {
          ...toAuditUserSnapshot(updated),
          ...(input.reason ? { reason: input.reason } : {}),
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async deactivateUser(
      userId: string,
      input: { reason: string },
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });
      if (existing.id === ctx.actorIdHex) {
        throw AppError.validationError('Firm administrator cannot deactivate their own account');
      }
      if (existing.status === 'inactive') {
        throw AppError.conflict('User is already inactive');
      }
      if (existing.userType === 'firmAdmin' && existing.status === 'active') {
        const activeAdmins = await store.repository.countActiveFirmAdmins({ context: ctx });
        if (activeAdmins <= 1) {
          throw AppError.conflict('Cannot deactivate the last active firm administrator');
        }
      }

      await store.clearTokensAndLockout(ctx, existing.id);
      const updated = await store.repository.updateProfile(
        existing.id,
        { status: 'inactive', authzVersion: existing.authzVersion + 1 },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      const revokedSessionCount = await sessionRevoker(ctx.firmIdHex, updated.id, 'adminRevoked');

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.deactivated',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Deactivated user ${updated.fullName}: ${input.reason}`,
        before: toAuditUserSnapshot(existing),
        after: {
          ...toAuditUserSnapshot(updated),
          reason: input.reason,
          revokedSessionCount,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async lockUser(
      userId: string,
      input: { reason: string },
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });
      if (existing.id === ctx.actorIdHex) {
        throw AppError.validationError('Firm administrator cannot lock their own account');
      }
      if (existing.status === 'locked' || existing.status === 'inactive') {
        throw AppError.conflict(`Cannot lock user from status "${existing.status}"`);
      }
      if (existing.userType === 'firmAdmin' && existing.status === 'active') {
        const activeAdmins = await store.repository.countActiveFirmAdmins({ context: ctx });
        if (activeAdmins <= 1) {
          throw AppError.conflict('Cannot lock the last active firm administrator');
        }
      }

      const updated = await store.repository.updateProfile(
        existing.id,
        { status: 'locked', authzVersion: existing.authzVersion + 1 },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      const revokedSessionCount = await sessionRevoker(ctx.firmIdHex, updated.id, 'adminRevoked');

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.locked',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Locked user ${updated.fullName}: ${input.reason}`,
        before: toAuditUserSnapshot(existing),
        after: {
          ...toAuditUserSnapshot(updated),
          reason: input.reason,
          revokedSessionCount,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async unlockUser(
      userId: string,
      input: { reason?: string } = {},
      explicitContext?: Readonly<TenantContext>,
    ): Promise<FirmUserDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });
      if (existing.status !== 'locked') {
        throw AppError.conflict(`Cannot unlock user from status "${existing.status}"`);
      }

      await store.clearLockoutCounters(ctx, existing.id);
      const updated = await store.repository.updateProfile(
        existing.id,
        { status: 'active' },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.unlocked',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: input.reason
          ? `Unlocked user ${updated.fullName}: ${input.reason}`
          : `Unlocked user ${updated.fullName}`,
        before: toAuditUserSnapshot(existing),
        after: {
          ...toAuditUserSnapshot(updated),
          ...(input.reason ? { reason: input.reason } : {}),
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async triggerAdminPasswordReset(
      userId: string,
      input: { reason: string },
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ accepted: true }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(userId, { context: ctx });
      if (existing.status === 'inactive') {
        throw AppError.conflict('Cannot trigger password reset for an inactive user');
      }

      const { rawToken, tokenHash } = generateOpaqueToken(32);
      const expiresAt = new Date(nowFn().getTime() + DEFAULT_AUTH_LOCKOUT_CONFIG.resetTokenTtlMs);
      const nextAuthzVersion = existing.authzVersion + 1;

      await store.setResetTokenAndForceReset(
        ctx,
        existing.id,
        tokenHash,
        expiresAt,
        nextAuthzVersion,
      );
      const revokedSessionCount = await sessionRevoker(ctx.firmIdHex, existing.id, 'passwordReset');

      await tokenDelivery?.deliverResetToken({
        actorType: 'firmUser',
        actorId: existing.id,
        firmId: ctx.firmIdHex,
        firmCode: ctx.firmCode,
        recipientEmail: existing.email ? normalizeEmail(existing.email) : null,
        recipientMobile: existing.mobile ? normalizeMobile(existing.mobile) : null,
        rawToken,
        expiresAt,
      });

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.password_reset_triggered',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: existing.id,
        summary: `Triggered password reset for ${existing.fullName}: ${input.reason}`,
        before: {
          authzVersion: existing.authzVersion,
          mustResetPassword: existing.mustResetPassword,
        },
        after: {
          authzVersion: nextAuthzVersion,
          mustResetPassword: true,
          reason: input.reason,
          revokedSessionCount,
        },
        requestId: ctx.requestId,
      });

      return { accepted: true };
    },

    async provisionFirmAdmin(
      platformCtx: Readonly<PlatformContext>,
      targetFirmId: string,
      input: ProvisionFirmAdminCommand,
    ): Promise<FirmUserDto> {
      assertPlatformContext(platformCtx);
      toObjectId(targetFirmId, 'firmId');

      const firm = await store.findFirmForProvisioning(targetFirmId);
      if (!firm) {
        throw AppError.notFound('Firm not found');
      }
      if (firm.status === 'archived') {
        throw AppError.conflict('Cannot provision an administrator for an archived firm');
      }

      const mode = input.mode ?? 'invite';
      const emailParts = normalizeOptionalEmail(input.email);
      const mobileParts = normalizeOptionalMobile(input.mobile);
      if (emailParts.normalized === null && mobileParts.normalized === null) {
        throw AppError.validationError('At least one of email or mobile is required');
      }

      if (mode === 'invite' && input.initialPassword !== undefined) {
        throw AppError.validationError('initialPassword must not be supplied in invite mode');
      }
      if (mode === 'direct' && !input.initialPassword) {
        throw AppError.validationError('initialPassword is required in direct mode');
      }

      const passwordHash =
        mode === 'direct'
          ? await hashPassword(input.initialPassword!, bcryptRounds)
          : await hashPassword(generateUnguessableInvitePassword(), bcryptRounds);

      const inviteToken = mode === 'invite' ? generateOpaqueToken(32) : null;
      const inviteExpiresAt = inviteToken
        ? new Date(nowFn().getTime() + DEFAULT_AUTH_LOCKOUT_CONFIG.inviteTokenTtlMs)
        : null;

      const created = await store.createFirmAdminForPlatform(firm.id, {
        fullName: input.fullName.trim(),
        email: emailParts.raw,
        normalizedEmail: emailParts.normalized,
        mobile: mobileParts.raw,
        normalizedMobile: mobileParts.normalized,
        passwordHash,
        roleTemplateId: input.roleTemplateId ?? DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin,
        status: mode === 'invite' ? 'invited' : 'active',
        mustResetPassword: mode === 'invite' ? true : (input.mustResetPassword ?? true),
        inviteTokenHash: inviteToken?.tokenHash ?? null,
        inviteTokenExpiresAt: inviteExpiresAt,
      });

      if (inviteToken && inviteExpiresAt) {
        await tokenDelivery?.deliverInviteToken({
          actorType: 'firmUser',
          actorId: created.id,
          firmId: firm.id,
          firmCode: firm.firmCode,
          recipientEmail: emailParts.normalized,
          recipientMobile: mobileParts.normalized,
          rawToken: inviteToken.rawToken,
          expiresAt: inviteExpiresAt,
        });
      }

      await auditService.recordAuditEvent({
        firmId: null,
        actorType: 'platformAdmin',
        actorUserId: platformCtx.actorIdHex,
        actorRole: 'platformAdmin',
        action: 'platform_firm.admin_provisioned',
        targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
        targetId: firm.id,
        summary: `Provisioned initial firmAdmin ${created.fullName} (${mode}) for ${firm.firmCode}`,
        before: null,
        after: {
          provisionedUserId: created.id,
          userType: 'firmAdmin',
          status: created.status,
          mode,
        },
        requestId: platformCtx.requestId,
      });

      return created;
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
