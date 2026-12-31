import type { ClientSession, Model, Types } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import type { UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type PermissionMatrix,
  STARTER_ROLE_TEMPLATE_PRESETS,
  validatePermissionMatrix,
} from '@/constants/permissions.js';
import {
  type RoleTemplateDocument,
  RoleTemplateModel,
} from '@/models/access/roleTemplate.model.js';
import type { UserFieldVisibility } from '@/models/access/user.model.js';
import { BaseTenantRepository } from '@/repositories/baseTenantRepository.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  buildPaginatedMeta,
  buildSafeSort,
  type PaginatedMeta,
  type SortOrder,
} from '@/utils/queryControls.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

export const ROLE_TEMPLATE_SORT_FIELDS = [
  'name',
  'targetUserType',
  'isActive',
  'isSystemDefault',
  'createdAt',
  'updatedAt',
] as const;

export const DEFAULT_FIELD_VISIBILITY: Readonly<UserFieldVisibility> = Object.freeze({
  canViewInternalSynopsis: false,
  canViewBillingTotals: false,
  canViewProjectProfitLoss: false,
  canViewCounselFees: false,
  canViewTaxAndBankDetails: false,
  canViewAuditDiffs: false,
});

const DUPLICATE_TEMPLATE_MESSAGE = 'A role template with this name already exists in this firm';

export interface RoleTemplateDto {
  id: string;
  firmId: string;
  name: string;
  description: string;
  targetUserType: UserType;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults: UserFieldVisibility;
  isSystemDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoleTemplateRepoOptions {
  context?: Readonly<TenantContext>;
  session?: ClientSession;
}

export interface ListRoleTemplatesQuery {
  page: number;
  limit: number;
  isActive?: boolean;
  targetUserType?: UserType;
  search?: string;
  sortBy?: string;
  sortOrder: SortOrder;
}

export interface CreateRoleTemplateInput {
  name: string;
  description?: string;
  targetUserType?: UserType;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults?: Partial<UserFieldVisibility>;
  isSystemDefault?: boolean;
  isActive?: boolean;
  createdBy?: string | Types.ObjectId | null;
}

export interface UpdateRoleTemplatePatch {
  name?: string;
  description?: string;
  targetUserType?: UserType;
  permissions?: PermissionMatrix;
  fieldVisibilityDefaults?: Partial<UserFieldVisibility>;
  isActive?: boolean;
  updatedBy?: string | Types.ObjectId | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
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

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function idToHex(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof (value as { toHexString?: unknown }).toHexString === 'function') {
    return (value as { toHexString(): string }).toHexString();
  }
  return String(value);
}

function cloneMatrix(matrix: PermissionMatrix): PermissionMatrix {
  return JSON.parse(JSON.stringify(matrix)) as PermissionMatrix;
}

function normalizeVisibility(
  raw: Partial<UserFieldVisibility> | undefined,
  base: UserFieldVisibility = DEFAULT_FIELD_VISIBILITY,
): UserFieldVisibility {
  return {
    canViewInternalSynopsis: raw?.canViewInternalSynopsis ?? base.canViewInternalSynopsis,
    canViewBillingTotals: raw?.canViewBillingTotals ?? base.canViewBillingTotals,
    canViewProjectProfitLoss: raw?.canViewProjectProfitLoss ?? base.canViewProjectProfitLoss,
    canViewCounselFees: raw?.canViewCounselFees ?? base.canViewCounselFees,
    canViewTaxAndBankDetails: raw?.canViewTaxAndBankDetails ?? base.canViewTaxAndBankDetails,
    canViewAuditDiffs: raw?.canViewAuditDiffs ?? base.canViewAuditDiffs,
  };
}

/**
 * Projects a raw Mongoose/lean `role_templates` document into a safe DTO.
 * Zero IP/device metadata (`OOS-16`).
 */
export function toRoleTemplateDto(raw: unknown): RoleTemplateDto {
  const doc = raw as {
    _id: unknown;
    firmId: unknown;
    name: string;
    description?: string;
    targetUserType: UserType;
    permissions: PermissionMatrix;
    fieldVisibilityDefaults?: Partial<UserFieldVisibility>;
    isSystemDefault?: boolean;
    isActive?: boolean;
    createdAt: Date;
    updatedAt: Date;
  };

  return {
    id: idToHex(doc._id),
    firmId: idToHex(doc.firmId),
    name: doc.name,
    description: doc.description ?? '',
    targetUserType: doc.targetUserType,
    permissions: cloneMatrix(doc.permissions),
    fieldVisibilityDefaults: normalizeVisibility(doc.fieldVisibilityDefaults),
    isSystemDefault: Boolean(doc.isSystemDefault),
    isActive: doc.isActive !== false,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Tenant-scoped persistence repository for `role_templates` (`AUTH-04`, `RBAC-001`, `RBAC-006`).
 * Composes `BaseTenantRepository` with `supportsSoftDelete: false` (lifecycle uses `isActive`).
 */
export class RoleTemplateRepository {
  private readonly baseRepo: BaseTenantRepository<RoleTemplateDocument>;

  constructor(model: Model<RoleTemplateDocument> = RoleTemplateModel) {
    this.baseRepo = new BaseTenantRepository<RoleTemplateDocument>(model, {
      collectionName: COLLECTIONS.ROLE_TEMPLATES,
      supportsSoftDelete: false,
    });
  }

  private resolveCtx(explicitContext?: Readonly<TenantContext>): Readonly<TenantContext> {
    return resolveServiceTenantContext(explicitContext);
  }

  private async assertUniqueNameInFirm(
    ctx: Readonly<TenantContext>,
    normalizedName: string,
    options: { excludeId?: Types.ObjectId; session?: ClientSession } = {},
  ): Promise<void> {
    const filter: Record<string, unknown> = options.excludeId
      ? { _id: { $ne: options.excludeId }, normalizedName }
      : { normalizedName };
    const exists = await this.baseRepo.exists(filter, {
      context: ctx,
      session: options.session,
    });
    if (exists) {
      throw AppError.conflict(DUPLICATE_TEMPLATE_MESSAGE);
    }
  }

  async findById(
    id: string | Types.ObjectId,
    options: RoleTemplateRepoOptions = {},
  ): Promise<RoleTemplateDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (typeof id === 'string' && !isValidObjectIdHex(id)) {
      return null;
    }
    const doc = await this.baseRepo.findById(id, {
      context: ctx,
      session: options.session,
      lean: true,
    });
    return doc ? toRoleTemplateDto(doc) : null;
  }

  async findByIdOrThrow(
    id: string | Types.ObjectId,
    options: RoleTemplateRepoOptions = {},
  ): Promise<RoleTemplateDto> {
    const found = await this.findById(id, options);
    if (!found) {
      throw AppError.notFound('Resource not found');
    }
    return found;
  }

  async findByName(
    name: string,
    options: RoleTemplateRepoOptions = {},
  ): Promise<RoleTemplateDto | null> {
    const ctx = this.resolveCtx(options.context);
    const normalizedName = name.trim().toLowerCase();
    const doc = await this.baseRepo.findOne(
      { normalizedName },
      { context: ctx, session: options.session, lean: true },
    );
    return doc ? toRoleTemplateDto(doc) : null;
  }

  async list(
    query: ListRoleTemplatesQuery,
    options: RoleTemplateRepoOptions = {},
  ): Promise<{ items: RoleTemplateDto[]; meta: PaginatedMeta }> {
    const ctx = this.resolveCtx(options.context);
    const filter: Record<string, unknown> = {};

    if (query.isActive !== undefined) {
      filter.isActive = query.isActive;
    }
    if (query.targetUserType) {
      filter.targetUserType = query.targetUserType;
    }
    if (query.search && query.search.trim().length > 0) {
      const pattern = new RegExp(escapeRegexLiteral(query.search.trim()), 'i');
      filter.$or = [{ name: pattern }, { description: pattern }];
    }

    const sort = buildSafeSort(
      query.sortBy,
      query.sortOrder,
      ROLE_TEMPLATE_SORT_FIELDS,
      'createdAt',
    );
    const skip = (query.page - 1) * query.limit;

    const [docs, total] = await Promise.all([
      this.baseRepo.findMany(filter, {
        context: ctx,
        sort,
        skip,
        limit: query.limit,
        session: options.session,
        lean: true,
      }),
      this.baseRepo.count(filter, { context: ctx, session: options.session }),
    ]);

    return {
      items: docs.map(toRoleTemplateDto),
      meta: buildPaginatedMeta({
        page: query.page,
        limit: query.limit,
        totalItems: total,
      }),
    };
  }

  async create(
    input: CreateRoleTemplateInput & Record<string, unknown>,
    options: RoleTemplateRepoOptions = {},
  ): Promise<RoleTemplateDto> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(input)) {
      throw AppError.forbidden(
        'Role template payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(input, {
      pathPrefix: 'payload',
      message: 'Tenant scope cannot be supplied when creating role templates',
    });

    const trimmedName = input.name.trim();
    const normalizedName = trimmedName.toLowerCase();
    const validatedMatrix = validatePermissionMatrix(input.permissions);

    await this.assertUniqueNameInFirm(ctx, normalizedName, { session: options.session });

    const payload: Record<string, unknown> = {
      name: trimmedName,
      normalizedName,
      description: (input.description ?? '').trim(),
      targetUserType: input.targetUserType ?? 'user',
      permissions: validatedMatrix,
      fieldVisibilityDefaults: normalizeVisibility(input.fieldVisibilityDefaults),
      isSystemDefault: input.isSystemDefault ?? false,
      isActive: input.isActive ?? true,
      createdBy: input.createdBy ? toObjectId(input.createdBy, 'createdBy') : null,
      updatedBy: input.createdBy ? toObjectId(input.createdBy, 'updatedBy') : null,
    };

    try {
      const created = await this.baseRepo.create(payload, {
        context: ctx,
        session: options.session,
      });
      return toRoleTemplateDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw AppError.conflict(DUPLICATE_TEMPLATE_MESSAGE);
      }
      throw err;
    }
  }

  async updateById(
    id: string | Types.ObjectId,
    patch: UpdateRoleTemplatePatch & Record<string, unknown>,
    options: RoleTemplateRepoOptions = {},
  ): Promise<RoleTemplateDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(patch)) {
      throw AppError.forbidden(
        'Role template update payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(patch, {
      pathPrefix: 'update',
      message: 'Tenant scope cannot be modified on role templates',
    });

    if (typeof id === 'string' && !isValidObjectIdHex(id)) {
      return null;
    }
    const targetId = toObjectId(id, 'roleTemplateId');

    const existing = await this.findById(targetId, { context: ctx, session: options.session });
    if (!existing) {
      return null;
    }

    const setFields: Record<string, unknown> = {};
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      const normalized = trimmed.toLowerCase();
      if (normalized !== existing.name.trim().toLowerCase()) {
        await this.assertUniqueNameInFirm(ctx, normalized, {
          excludeId: targetId,
          session: options.session,
        });
      }
      setFields.name = trimmed;
      setFields.normalizedName = normalized;
    }
    if (patch.description !== undefined) {
      setFields.description = patch.description.trim();
    }
    if (patch.targetUserType !== undefined) {
      setFields.targetUserType = patch.targetUserType;
    }
    if (patch.permissions !== undefined) {
      setFields.permissions = validatePermissionMatrix(patch.permissions);
    }
    if (patch.fieldVisibilityDefaults !== undefined) {
      setFields.fieldVisibilityDefaults = normalizeVisibility(
        patch.fieldVisibilityDefaults,
        existing.fieldVisibilityDefaults,
      );
    }
    if (patch.isActive !== undefined) {
      setFields.isActive = patch.isActive;
    }
    if (patch.updatedBy !== undefined) {
      setFields.updatedBy = patch.updatedBy ? toObjectId(patch.updatedBy, 'updatedBy') : null;
    }

    if (Object.keys(setFields).length === 0) {
      return existing;
    }

    try {
      const updated = await this.baseRepo.updateById(
        targetId,
        { $set: setFields },
        { context: ctx, session: options.session, lean: true },
      );
      return updated ? toRoleTemplateDto(updated) : null;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw AppError.conflict(DUPLICATE_TEMPLATE_MESSAGE);
      }
      throw err;
    }
  }

  /**
   * Idempotently seeds the 5 `D-05` least-privilege starter role templates
   * strictly for the verified active `ctx.firmId`.
   */
  async seedStarterPresets(
    actorUserId?: string | Types.ObjectId | null,
    options: RoleTemplateRepoOptions = {},
  ): Promise<{ created: RoleTemplateDto[]; skipped: string[] }> {
    const ctx = this.resolveCtx(options.context);
    const created: RoleTemplateDto[] = [];
    const skipped: string[] = [];

    for (const preset of STARTER_ROLE_TEMPLATE_PRESETS) {
      const existing = await this.findByName(preset.name, {
        context: ctx,
        session: options.session,
      });
      if (existing) {
        skipped.push(preset.name);
        continue;
      }
      try {
        const doc = await this.create(
          {
            name: preset.name,
            description: preset.description,
            targetUserType: preset.targetUserType,
            permissions: cloneMatrix(preset.permissions),
            fieldVisibilityDefaults: { ...preset.fieldVisibilityDefaults },
            isSystemDefault: true,
            isActive: true,
            createdBy: actorUserId ?? null,
          },
          { context: ctx, session: options.session },
        );
        created.push(doc);
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 409) {
          skipped.push(preset.name);
          continue;
        }
        throw err;
      }
    }

    return { created, skipped };
  }
}

export function createRoleTemplateRepository(
  model: Model<RoleTemplateDocument> = RoleTemplateModel,
): RoleTemplateRepository {
  return new RoleTemplateRepository(model);
}
