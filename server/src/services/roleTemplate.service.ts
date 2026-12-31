import type { Model } from 'mongoose';

import type { AccountStatus, UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type PermissionMatrix,
  type PermissionOverrides,
  validatePermissionMatrix,
  validatePermissionOverrides,
} from '@/constants/permissions.js';
import {
  type RoleTemplateDocument,
  RoleTemplateModel,
} from '@/models/access/roleTemplate.model.js';
import { type UserFieldVisibility, UserModel } from '@/models/access/user.model.js';
import {
  createRoleTemplateRepository,
  type ListRoleTemplatesQuery,
  type RoleTemplateDto,
  type RoleTemplateRepository,
} from '@/repositories/roleTemplate.repository.js';
import { type AuditEventService, createAuditEventService } from '@/services/auditEvent.service.js';
import { USER_AUDIT_TARGET_TYPE } from '@/services/user.service.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  isBlockedByPanelCeiling,
  mergePermissionOverrides,
  type ResolvedPermissionMatrix,
  resolveEffectivePermissionMatrix,
} from '@/utils/permissionResolution.js';
import type { PaginatedMeta } from '@/utils/queryControls.js';
import {
  createDefaultFieldVisibilityFlags,
  type FieldVisibilityFlags,
  resolveEffectiveFieldVisibility,
  SENSITIVE_FIELD_FLAG_KEYS,
} from '@/utils/sensitiveFieldRedaction.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';
import type {
  AssignUserRolePermissionsDto,
  CreateRoleTemplateDto,
  UpdateRoleTemplateDto,
} from '@/validations/roleTemplate.validation.js';

export const ROLE_TEMPLATE_AUDIT_TARGET_TYPE = 'role_template' as const;

export interface RoleTemplateUserSnapshot {
  id: string;
  firmId: string;
  userType: UserType;
  fullName: string;
  status: AccountStatus;
  roleTemplateId: string;
  permissionOverrides: Record<string, Record<string, boolean>>;
  fieldVisibility?: Partial<UserFieldVisibility>;
  authzVersion: number;
}

export interface RoleTemplateUserLinkPort {
  countAssignedUsers(firmId: string, roleTemplateId: string): Promise<number>;
  bumpAuthzVersionForTemplateUsers(firmId: string, roleTemplateId: string): Promise<number>;
  findUserAuthzSnapshot(firmId: string, userId: string): Promise<RoleTemplateUserSnapshot | null>;
  updateUserRoleAndOverrides(
    firmId: string,
    userId: string,
    patch: {
      roleTemplateId: string;
      permissionOverrides: Record<string, Record<string, boolean>>;
      fieldVisibility?: UserFieldVisibility;
      nextAuthzVersion: number;
    },
  ): Promise<RoleTemplateUserSnapshot | null>;
}

export interface RoleTemplateStore {
  repository: RoleTemplateRepository;
}

export interface UserEffectivePermissionsDto {
  userId: string;
  firmId: string;
  userType: UserType;
  authzVersion: number;
  roleTemplate: RoleTemplateDto;
  permissionOverrides: Record<string, Record<string, boolean>>;
  fieldVisibility: UserFieldVisibility;
  effectiveFieldVisibility: FieldVisibilityFlags;
  effectivePermissions: PermissionMatrix;
  resolvedMatrix: ResolvedPermissionMatrix;
}

export interface CreateRoleTemplateServiceOptions {
  store?: RoleTemplateStore;
  userLinks?: RoleTemplateUserLinkPort;
  auditService?: AuditEventService;
}

function assertFirmAdmin(ctx: Readonly<TenantContext>): void {
  if (ctx.userType !== 'firmAdmin') {
    throw AppError.forbidden('Firm administrator access is required');
  }
}

function assertNoPanelCeilingOverrideGrants(
  userType: UserType,
  overrides: PermissionOverrides,
): void {
  for (const [mod, row] of Object.entries(overrides)) {
    if (!row) continue;
    if (isBlockedByPanelCeiling(userType, mod as keyof PermissionMatrix)) {
      for (const value of Object.values(row)) {
        if (value === true) {
          throw AppError.forbidden(
            `Panel "${userType}" cannot be granted overrides on module "${mod}"`,
            ERROR_CODES.PANEL_CEILING_DENIED,
          );
        }
      }
    }
  }
}

function toAuditTemplateSnapshot(dto: RoleTemplateDto): Record<string, unknown> {
  return {
    id: dto.id,
    name: dto.name,
    description: dto.description,
    targetUserType: dto.targetUserType,
    isSystemDefault: dto.isSystemDefault,
    isActive: dto.isActive,
    fieldVisibilityDefaults: dto.fieldVisibilityDefaults,
  };
}

function countGrantedPermissions(matrix: PermissionMatrix): number {
  let count = 0;
  for (const row of Object.values(matrix)) {
    for (const val of Object.values(row)) {
      if (val) count += 1;
    }
  }
  return count;
}

export function createMongooseRoleTemplateStore(
  model: Model<RoleTemplateDocument> = RoleTemplateModel,
): RoleTemplateStore {
  return {
    repository: createRoleTemplateRepository(model),
  };
}

function normalizeUserFieldVisibility(
  raw: Partial<UserFieldVisibility> | null | undefined,
): UserFieldVisibility {
  const normalized = createDefaultFieldVisibilityFlags();
  if (!raw) return normalized;
  for (const key of SENSITIVE_FIELD_FLAG_KEYS) {
    if (typeof raw[key] === 'boolean') {
      normalized[key] = raw[key];
    }
  }
  return normalized;
}

function mergeFieldVisibility(
  base: Partial<UserFieldVisibility> | null | undefined,
  patch: Partial<UserFieldVisibility> | null | undefined,
): UserFieldVisibility {
  const next = normalizeUserFieldVisibility(base);
  if (!patch) return next;
  for (const key of SENSITIVE_FIELD_FLAG_KEYS) {
    if (typeof patch[key] === 'boolean') {
      next[key] = patch[key];
    }
  }
  return next;
}

export function createMongooseRoleTemplateUserLinks(): RoleTemplateUserLinkPort {
  return {
    async countAssignedUsers(firmId, roleTemplateId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(roleTemplateId)) {
        return 0;
      }
      return UserModel.countDocuments({
        firmId: toObjectId(firmId, 'firmId'),
        roleTemplateId: toObjectId(roleTemplateId, 'roleTemplateId'),
        status: { $in: ['active', 'invited', 'locked'] },
      }).exec();
    },

    async bumpAuthzVersionForTemplateUsers(firmId, roleTemplateId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(roleTemplateId)) {
        return 0;
      }
      const res = await UserModel.updateMany(
        {
          firmId: toObjectId(firmId, 'firmId'),
          roleTemplateId: toObjectId(roleTemplateId, 'roleTemplateId'),
        },
        { $inc: { authzVersion: 1 } },
      ).exec();
      return res.modifiedCount;
    },

    async findUserAuthzSnapshot(firmId, userId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
        return null;
      }
      const doc = await UserModel.findOne({
        _id: toObjectId(userId, 'userId'),
        firmId: toObjectId(firmId, 'firmId'),
      })
        .select({
          _id: 1,
          firmId: 1,
          userType: 1,
          fullName: 1,
          status: 1,
          roleTemplateId: 1,
          permissionOverrides: 1,
          fieldVisibility: 1,
          authzVersion: 1,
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
        fullName: doc.fullName,
        status: doc.status,
        roleTemplateId: doc.roleTemplateId.toHexString(),
        permissionOverrides: (doc.permissionOverrides ?? {}) as Record<
          string,
          Record<string, boolean>
        >,
        fieldVisibility: normalizeUserFieldVisibility(doc.fieldVisibility),
        authzVersion: doc.authzVersion,
      };
    },

    async updateUserRoleAndOverrides(firmId, userId, patch) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
        return null;
      }
      const doc = await UserModel.findOneAndUpdate(
        {
          _id: toObjectId(userId, 'userId'),
          firmId: toObjectId(firmId, 'firmId'),
        },
        {
          $set: {
            roleTemplateId: toObjectId(patch.roleTemplateId, 'roleTemplateId'),
            permissionOverrides: patch.permissionOverrides,
            ...(patch.fieldVisibility !== undefined
              ? { fieldVisibility: patch.fieldVisibility }
              : {}),
            authzVersion: patch.nextAuthzVersion,
          },
        },
        { returnDocument: 'after' },
      )
        .select({
          _id: 1,
          firmId: 1,
          userType: 1,
          fullName: 1,
          status: 1,
          roleTemplateId: 1,
          permissionOverrides: 1,
          fieldVisibility: 1,
          authzVersion: 1,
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
        fullName: doc.fullName,
        status: doc.status,
        roleTemplateId: doc.roleTemplateId.toHexString(),
        permissionOverrides: (doc.permissionOverrides ?? {}) as Record<
          string,
          Record<string, boolean>
        >,
        fieldVisibility: normalizeUserFieldVisibility(doc.fieldVisibility),
        authzVersion: doc.authzVersion,
      };
    },
  };
}

/**
 * Role template CRUD & single-template/override assignment service
 * (`AUTH-04`, `RBAC-001`, `RBAC-002`, `RBAC-005`, `RBAC-006`, `OOS-16`).
 */
export function createRoleTemplateService(options: CreateRoleTemplateServiceOptions = {}) {
  const store = options.store ?? createMongooseRoleTemplateStore();
  const userLinks = options.userLinks ?? createMongooseRoleTemplateUserLinks();
  const auditService = options.auditService ?? createAuditEventService();

  function buildEffectivePermissionsDto(
    user: RoleTemplateUserSnapshot,
    roleTemplate: RoleTemplateDto,
  ): UserEffectivePermissionsDto {
    const resolved = resolveEffectivePermissionMatrix({
      userType: user.userType,
      templateMatrix: roleTemplate.permissions,
      overrides: user.permissionOverrides,
    });
    const storedFieldVisibility = normalizeUserFieldVisibility(user.fieldVisibility);
    const effectiveFieldVisibility = resolveEffectiveFieldVisibility({
      userType: user.userType,
      templateDefaults: roleTemplate.fieldVisibilityDefaults,
      userFieldVisibility: user.fieldVisibility,
    });
    return {
      userId: user.id,
      firmId: user.firmId,
      userType: user.userType,
      authzVersion: user.authzVersion,
      roleTemplate,
      permissionOverrides: user.permissionOverrides,
      fieldVisibility: storedFieldVisibility,
      effectiveFieldVisibility,
      effectivePermissions: resolved.effectivePermissions,
      resolvedMatrix: resolved.resolvedMatrix,
    };
  }

  return {
    async listRoleTemplates(
      query: ListRoleTemplatesQuery,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ items: RoleTemplateDto[]; meta: PaginatedMeta }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.list(query, { context: ctx });
    },

    async getRoleTemplateById(
      templateId: string,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<RoleTemplateDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.findByIdOrThrow(templateId, { context: ctx });
    },

    async seedDefaultRoleTemplates(
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ created: RoleTemplateDto[]; skipped: string[] }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const result = await store.repository.seedStarterPresets(ctx.actorIdHex, { context: ctx });

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'role_template.defaults_seeded',
        targetType: ROLE_TEMPLATE_AUDIT_TARGET_TYPE,
        targetId: ctx.firmIdHex,
        summary: `Seeded ${result.created.length} D-05 default role templates (${result.skipped.length} skipped)`,
        before: null,
        after: {
          createdNames: result.created.map((t) => t.name),
          skippedNames: result.skipped,
          policyHoldTag: 'D-05',
        },
        requestId: ctx.requestId,
      });

      return result;
    },

    async createRoleTemplate(
      input: CreateRoleTemplateDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<RoleTemplateDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const validatedMatrix = validatePermissionMatrix(input.permissions);
      const created = await store.repository.create(
        {
          name: input.name,
          description: input.description,
          targetUserType: input.targetUserType,
          permissions: validatedMatrix,
          fieldVisibilityDefaults: input.fieldVisibilityDefaults,
          isSystemDefault: false,
          isActive: true,
          createdBy: ctx.actorIdHex,
        },
        { context: ctx },
      );

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'role_template.created',
        targetType: ROLE_TEMPLATE_AUDIT_TARGET_TYPE,
        targetId: created.id,
        summary: `Created role template ${created.name}`,
        before: null,
        after: {
          ...toAuditTemplateSnapshot(created),
          grantedCellCount: countGrantedPermissions(created.permissions),
        },
        requestId: ctx.requestId,
      });

      return created;
    },

    async updateRoleTemplate(
      templateId: string,
      input: UpdateRoleTemplateDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ template: RoleTemplateDto; affectedUsersCount: number }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(templateId, { context: ctx });
      const validatedMatrix =
        input.permissions !== undefined ? validatePermissionMatrix(input.permissions) : undefined;

      const updated = await store.repository.updateById(
        existing.id,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.targetUserType !== undefined ? { targetUserType: input.targetUserType } : {}),
          ...(validatedMatrix !== undefined ? { permissions: validatedMatrix } : {}),
          ...(input.fieldVisibilityDefaults !== undefined
            ? { fieldVisibilityDefaults: input.fieldVisibilityDefaults }
            : {}),
          updatedBy: ctx.actorIdHex,
        },
        { context: ctx },
      );

      if (!updated) {
        throw AppError.notFound('Resource not found');
      }

      const authzRelevantChanged =
        validatedMatrix !== undefined || input.fieldVisibilityDefaults !== undefined;
      const affectedUsersCount = authzRelevantChanged
        ? await userLinks.bumpAuthzVersionForTemplateUsers(ctx.firmIdHex, updated.id)
        : 0;

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'role_template.updated',
        targetType: ROLE_TEMPLATE_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated role template ${updated.name}`,
        before: {
          ...toAuditTemplateSnapshot(existing),
          grantedCellCount: countGrantedPermissions(existing.permissions),
        },
        after: {
          ...toAuditTemplateSnapshot(updated),
          grantedCellCount: countGrantedPermissions(updated.permissions),
          affectedUsersCount,
        },
        requestId: ctx.requestId,
      });

      return { template: updated, affectedUsersCount };
    },

    async activateRoleTemplate(
      templateId: string,
      input: { reason?: string } = {},
      explicitContext?: Readonly<TenantContext>,
    ): Promise<RoleTemplateDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(templateId, { context: ctx });
      if (existing.isActive) {
        throw AppError.conflict('Role template is already active');
      }

      const updated = await store.repository.updateById(
        existing.id,
        { isActive: true, updatedBy: ctx.actorIdHex },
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
        action: 'role_template.activated',
        targetType: ROLE_TEMPLATE_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: input.reason
          ? `Activated role template ${updated.name}: ${input.reason}`
          : `Activated role template ${updated.name}`,
        before: toAuditTemplateSnapshot(existing),
        after: {
          ...toAuditTemplateSnapshot(updated),
          ...(input.reason ? { reason: input.reason } : {}),
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async deactivateRoleTemplate(
      templateId: string,
      input: { reason: string },
      explicitContext?: Readonly<TenantContext>,
    ): Promise<RoleTemplateDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(templateId, { context: ctx });
      if (!existing.isActive) {
        throw AppError.conflict('Role template is already inactive');
      }

      const assignedCount = await userLinks.countAssignedUsers(ctx.firmIdHex, existing.id);
      if (assignedCount > 0) {
        throw AppError.conflict(
          `Cannot deactivate role template "${existing.name}" while assigned to ${assignedCount} active, invited, or locked user(s)`,
        );
      }

      const updated = await store.repository.updateById(
        existing.id,
        { isActive: false, updatedBy: ctx.actorIdHex },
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
        action: 'role_template.deactivated',
        targetType: ROLE_TEMPLATE_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Deactivated role template ${updated.name}: ${input.reason}`,
        before: toAuditTemplateSnapshot(existing),
        after: {
          ...toAuditTemplateSnapshot(updated),
          reason: input.reason,
        },
        requestId: ctx.requestId,
      });

      return updated;
    },

    async getSelfEffectivePermissions(
      explicitContext?: Readonly<TenantContext>,
    ): Promise<UserEffectivePermissionsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      const user = await userLinks.findUserAuthzSnapshot(ctx.firmIdHex, ctx.actorIdHex);
      if (!user || user.firmId !== ctx.firmIdHex) {
        throw AppError.notFound('Resource not found');
      }
      const roleTemplate = await store.repository.findByIdOrThrow(user.roleTemplateId, {
        context: ctx,
      });
      return buildEffectivePermissionsDto(user, roleTemplate);
    },

    async getUserEffectivePermissions(
      userId: string,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<UserEffectivePermissionsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const user = await userLinks.findUserAuthzSnapshot(ctx.firmIdHex, userId);
      if (!user || user.firmId !== ctx.firmIdHex) {
        throw AppError.notFound('Resource not found');
      }
      const roleTemplate = await store.repository.findByIdOrThrow(user.roleTemplateId, {
        context: ctx,
      });
      return buildEffectivePermissionsDto(user, roleTemplate);
    },

    async updateUserRoleAndOverrides(
      userId: string,
      input: AssignUserRolePermissionsDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<UserEffectivePermissionsDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const user = await userLinks.findUserAuthzSnapshot(ctx.firmIdHex, userId);
      if (!user || user.firmId !== ctx.firmIdHex) {
        throw AppError.notFound('Resource not found');
      }

      const targetTemplateId = input.roleTemplateId ?? user.roleTemplateId;
      const roleTemplate = await store.repository.findByIdOrThrow(targetTemplateId, {
        context: ctx,
      });
      if (input.roleTemplateId !== undefined && !roleTemplate.isActive) {
        throw AppError.conflict('Cannot assign an inactive role template');
      }

      if (input.permissionOverrides !== undefined) {
        const validatedPatch = validatePermissionOverrides(input.permissionOverrides);
        assertNoPanelCeilingOverrideGrants(user.userType, validatedPatch);
      }

      const baseOverrides = input.resetOverrides === true ? {} : user.permissionOverrides;
      const nextOverrides =
        input.permissionOverrides !== undefined
          ? mergePermissionOverrides(baseOverrides, input.permissionOverrides)
          : input.resetOverrides === true
            ? {}
            : user.permissionOverrides;

      const currentFieldVisibility = normalizeUserFieldVisibility(user.fieldVisibility);
      const shouldUpdateFieldVisibility =
        input.resetFieldVisibilityToTemplate === true || input.fieldVisibility !== undefined;
      const baseFieldVisibility =
        input.resetFieldVisibilityToTemplate === true
          ? roleTemplate.fieldVisibilityDefaults
          : currentFieldVisibility;
      const nextFieldVisibility = shouldUpdateFieldVisibility
        ? mergeFieldVisibility(baseFieldVisibility, input.fieldVisibility)
        : currentFieldVisibility;

      const nextAuthzVersion = user.authzVersion + 1;
      const updatedUser = await userLinks.updateUserRoleAndOverrides(ctx.firmIdHex, user.id, {
        roleTemplateId: roleTemplate.id,
        permissionOverrides: nextOverrides,
        ...(shouldUpdateFieldVisibility ? { fieldVisibility: nextFieldVisibility } : {}),
        nextAuthzVersion,
      });

      if (!updatedUser) {
        throw AppError.notFound('Resource not found');
      }

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'user.permissions_updated',
        targetType: USER_AUDIT_TARGET_TYPE,
        targetId: updatedUser.id,
        summary: `Updated role template, overrides, and field visibility for ${updatedUser.fullName}`,
        before: {
          roleTemplateId: user.roleTemplateId,
          permissionOverrides: user.permissionOverrides,
          fieldVisibility: currentFieldVisibility,
          authzVersion: user.authzVersion,
        },
        after: {
          roleTemplateId: updatedUser.roleTemplateId,
          permissionOverrides: updatedUser.permissionOverrides,
          fieldVisibility: nextFieldVisibility,
          authzVersion: updatedUser.authzVersion,
          resetOverrides: Boolean(input.resetOverrides),
          resetFieldVisibilityToTemplate: Boolean(input.resetFieldVisibilityToTemplate),
        },
        requestId: ctx.requestId,
      });

      return buildEffectivePermissionsDto(updatedUser, roleTemplate);
    },
  };
}

export type RoleTemplateService = ReturnType<typeof createRoleTemplateService>;
