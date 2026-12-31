import type { ClientSession, Model, Types } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import type { AccountStatus, UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { type UserDocument, UserModel } from '@/models/access/user.model.js';
import { BaseTenantRepository } from '@/repositories/baseTenantRepository.js';
import { AppError } from '@/utils/appError.js';
import { detectLoginIdentifierType, normalizeEmail, normalizeMobile } from '@/utils/identity.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  buildPaginatedMeta,
  buildSafeSort,
  type PaginatedMeta,
  type SortOrder,
} from '@/utils/queryControls.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

export const USER_SAFE_PROJECTION = {
  _id: 1,
  firmId: 1,
  userType: 1,
  fullName: 1,
  email: 1,
  mobile: 1,
  roleTemplateId: 1,
  status: 1,
  assignedProjectIdsCache: 1,
  mustResetPassword: 1,
  lastLoginAt: 1,
  authzVersion: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

export const USER_SORT_FIELDS = [
  'fullName',
  'normalizedEmail',
  'normalizedMobile',
  'userType',
  'status',
  'lastLoginAt',
  'authzVersion',
  'createdAt',
  'updatedAt',
] as const;

const FORBIDDEN_PROFILE_MUTATION_KEYS = new Set([
  'password',
  'passwordhash',
  'resettokenhash',
  'resettokenexpiresat',
  'invitetokenhash',
  'invitetokenexpiresat',
  'failedloginattempts',
  'lockoutuntil',
  'lockuntil',
  'ip',
  'ipaddress',
  'useragent',
  'deviceid',
]);

const DUPLICATE_USER_MESSAGE = 'A user with this email or mobile already exists in this firm';

export interface FirmUserDto {
  id: string;
  firmId: string;
  userType: UserType;
  fullName: string;
  email: string | null;
  mobile: string | null;
  roleTemplateId: string;
  status: AccountStatus;
  assignedProjectIdsCache: string[];
  mustResetPassword: boolean;
  lastLoginAt: Date | null;
  authzVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRepoOptions {
  context?: Readonly<TenantContext>;
  session?: ClientSession;
}

export interface ListUsersQuery {
  page: number;
  limit: number;
  status?: AccountStatus;
  userType?: UserType;
  search?: string;
  sortBy?: string;
  sortOrder: SortOrder;
}

export interface CreateFirmUserInput {
  userType: UserType;
  fullName: string;
  email?: string | null;
  mobile?: string | null;
  passwordHash: string;
  roleTemplateId: string | Types.ObjectId;
  status?: AccountStatus;
  mustResetPassword?: boolean;
  authzVersion?: number;
  assignedProjectIdsCache?: Array<string | Types.ObjectId>;
}

export interface UpdateFirmUserProfilePatch {
  fullName?: string;
  email?: string | null;
  mobile?: string | null;
  userType?: UserType;
  status?: AccountStatus;
  roleTemplateId?: string | Types.ObjectId;
  mustResetPassword?: boolean;
  authzVersion?: number;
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

/**
 * Projects a raw Mongoose/lean `users` document into a strictly allowlisted
 * safe DTO. Never leaks `passwordHash`, token hashes, lockout counters, or
 * IP/device fields (`OOS-16`).
 */
export function toFirmUserDto(raw: unknown): FirmUserDto {
  const doc = raw as {
    _id: unknown;
    firmId: unknown;
    userType: UserType;
    fullName: string;
    email?: string | null;
    mobile?: string | null;
    roleTemplateId: unknown;
    status: AccountStatus;
    assignedProjectIdsCache?: unknown[];
    mustResetPassword: boolean;
    lastLoginAt?: Date | null;
    authzVersion: number;
    createdAt: Date;
    updatedAt: Date;
  };

  return {
    id: idToHex(doc._id),
    firmId: idToHex(doc.firmId),
    userType: doc.userType,
    fullName: doc.fullName,
    email: doc.email ?? null,
    mobile: doc.mobile ?? null,
    roleTemplateId: idToHex(doc.roleTemplateId),
    status: doc.status,
    assignedProjectIdsCache: Array.isArray(doc.assignedProjectIdsCache)
      ? doc.assignedProjectIdsCache.map(idToHex)
      : [],
    mustResetPassword: doc.mustResetPassword,
    lastLoginAt: doc.lastLoginAt ?? null,
    authzVersion: doc.authzVersion,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function normalizeOptionalEmail(email: string | null | undefined): {
  raw: string | null;
  normalized: string | null;
} {
  if (email === undefined || email === null) {
    return { raw: null, normalized: null };
  }
  const trimmed = email.trim();
  if (trimmed.length === 0) {
    return { raw: null, normalized: null };
  }
  const normalized = normalizeEmail(trimmed);
  return { raw: trimmed, normalized };
}

function normalizeOptionalMobile(mobile: string | null | undefined): {
  raw: string | null;
  normalized: string | null;
} {
  if (mobile === undefined || mobile === null) {
    return { raw: null, normalized: null };
  }
  const trimmed = mobile.trim();
  if (trimmed.length === 0) {
    return { raw: null, normalized: null };
  }
  const normalized = normalizeMobile(trimmed);
  return { raw: trimmed, normalized };
}

function assertNoForbiddenProfileKeys(patch: Record<string, unknown>): void {
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_PROFILE_MUTATION_KEYS.has(key.toLowerCase())) {
      throw AppError.validationError(`Field "${key}" cannot be modified via updateProfile`);
    }
  }
}

/**
 * Tenant-scoped persistence repository for firm `users` (`L-07`, `AUTH-01`, `OOS-16`).
 * Composes `BaseTenantRepository` with `supportsSoftDelete: false` (accounts use
 * status lifecycle transitions — never hard-delete or cross-firm transfer).
 */
export class UserRepository {
  private readonly baseRepo: BaseTenantRepository<UserDocument>;

  constructor(model: Model<UserDocument> = UserModel) {
    this.baseRepo = new BaseTenantRepository<UserDocument>(model, {
      collectionName: COLLECTIONS.USERS,
      supportsSoftDelete: false,
    });
  }

  private resolveCtx(explicitContext?: Readonly<TenantContext>): Readonly<TenantContext> {
    return resolveServiceTenantContext(explicitContext);
  }

  private async assertUniqueIdentifiersInFirm(
    ctx: Readonly<TenantContext>,
    normalizedEmail: string | null,
    normalizedMobile: string | null,
    options: { excludeUserId?: Types.ObjectId; session?: ClientSession } = {},
  ): Promise<void> {
    const orClauses: Record<string, unknown>[] = [];
    if (normalizedEmail !== null) {
      orClauses.push({ normalizedEmail });
    }
    if (normalizedMobile !== null) {
      orClauses.push({ normalizedMobile });
    }
    if (orClauses.length === 0) {
      return;
    }

    const filter: Record<string, unknown> = options.excludeUserId
      ? { _id: { $ne: options.excludeUserId }, $or: orClauses }
      : { $or: orClauses };

    const duplicate = await this.baseRepo.exists(filter, {
      context: ctx,
      session: options.session,
    });
    if (duplicate) {
      throw AppError.conflict(DUPLICATE_USER_MESSAGE);
    }
  }

  async findById(
    userId: string | Types.ObjectId,
    options: UserRepoOptions = {},
  ): Promise<FirmUserDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (typeof userId === 'string' && !isValidObjectIdHex(userId)) {
      return null;
    }
    const doc = await this.baseRepo.findById(userId, {
      context: ctx,
      projection: USER_SAFE_PROJECTION,
      session: options.session,
      lean: true,
    });
    return doc ? toFirmUserDto(doc) : null;
  }

  async findByIdOrThrow(
    userId: string | Types.ObjectId,
    options: UserRepoOptions = {},
  ): Promise<FirmUserDto> {
    const found = await this.findById(userId, options);
    if (!found) {
      throw AppError.notFound('Resource not found');
    }
    return found;
  }

  async findByEmail(email: string, options: UserRepoOptions = {}): Promise<FirmUserDto | null> {
    const ctx = this.resolveCtx(options.context);
    const normalizedEmail = normalizeEmail(email);
    const doc = await this.baseRepo.findOne(
      { normalizedEmail },
      {
        context: ctx,
        projection: USER_SAFE_PROJECTION,
        session: options.session,
        lean: true,
      },
    );
    return doc ? toFirmUserDto(doc) : null;
  }

  async findByMobile(mobile: string, options: UserRepoOptions = {}): Promise<FirmUserDto | null> {
    const ctx = this.resolveCtx(options.context);
    const normalizedMobile = normalizeMobile(mobile);
    const doc = await this.baseRepo.findOne(
      { normalizedMobile },
      {
        context: ctx,
        projection: USER_SAFE_PROJECTION,
        session: options.session,
        lean: true,
      },
    );
    return doc ? toFirmUserDto(doc) : null;
  }

  async findByIdentifier(
    identifier: string,
    options: UserRepoOptions = {},
  ): Promise<FirmUserDto | null> {
    const ctx = this.resolveCtx(options.context);
    const detected = detectLoginIdentifierType(identifier);
    const filter =
      detected.kind === 'email'
        ? { normalizedEmail: detected.normalized }
        : { normalizedMobile: detected.normalized };
    const doc = await this.baseRepo.findOne(filter, {
      context: ctx,
      projection: USER_SAFE_PROJECTION,
      session: options.session,
      lean: true,
    });
    return doc ? toFirmUserDto(doc) : null;
  }

  async list(
    query: ListUsersQuery,
    options: UserRepoOptions = {},
  ): Promise<{ items: FirmUserDto[]; meta: PaginatedMeta }> {
    const ctx = this.resolveCtx(options.context);
    const filter: Record<string, unknown> = {};

    if (query.status) {
      filter.status = query.status;
    }
    if (query.userType) {
      filter.userType = query.userType;
    }
    if (query.search && query.search.trim().length > 0) {
      const pattern = new RegExp(escapeRegexLiteral(query.search.trim()), 'i');
      filter.$or = [
        { fullName: pattern },
        { normalizedEmail: pattern },
        { normalizedMobile: pattern },
      ];
    }

    const sort = buildSafeSort(query.sortBy, query.sortOrder, USER_SORT_FIELDS, 'createdAt');
    const skip = (query.page - 1) * query.limit;

    const [docs, total] = await Promise.all([
      this.baseRepo.findMany(filter, {
        context: ctx,
        projection: USER_SAFE_PROJECTION,
        sort,
        skip,
        limit: query.limit,
        session: options.session,
        lean: true,
      }),
      this.baseRepo.count(filter, {
        context: ctx,
        session: options.session,
      }),
    ]);

    return {
      items: docs.map(toFirmUserDto),
      meta: buildPaginatedMeta({
        page: query.page,
        limit: query.limit,
        totalItems: total,
      }),
    };
  }

  async countActiveFirmAdmins(options: UserRepoOptions = {}): Promise<number> {
    const ctx = this.resolveCtx(options.context);
    return this.baseRepo.count(
      { userType: 'firmAdmin', status: 'active' },
      { context: ctx, session: options.session },
    );
  }

  async create(
    input: CreateFirmUserInput & Record<string, unknown>,
    options: UserRepoOptions = {},
  ): Promise<FirmUserDto> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(input)) {
      throw AppError.forbidden(
        'User payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(input, {
      pathPrefix: 'payload',
      message: 'Tenant scope cannot be supplied when creating users',
    });

    const emailParts = normalizeOptionalEmail(input.email);
    const mobileParts = normalizeOptionalMobile(input.mobile);
    if (emailParts.normalized === null && mobileParts.normalized === null) {
      throw AppError.validationError('At least one of email or mobile is required');
    }

    await this.assertUniqueIdentifiersInFirm(ctx, emailParts.normalized, mobileParts.normalized, {
      session: options.session,
    });

    const payload: Record<string, unknown> = {
      userType: input.userType,
      fullName: input.fullName.trim(),
      email: emailParts.raw,
      normalizedEmail: emailParts.normalized,
      mobile: mobileParts.raw,
      normalizedMobile: mobileParts.normalized,
      passwordHash: input.passwordHash,
      roleTemplateId: toObjectId(input.roleTemplateId, 'roleTemplateId'),
      status: input.status ?? 'invited',
      mustResetPassword: input.mustResetPassword ?? true,
      authzVersion: input.authzVersion ?? 1,
      assignedProjectIdsCache: (input.assignedProjectIdsCache ?? []).map((pid) =>
        toObjectId(pid, 'projectId'),
      ),
    };

    try {
      const created = await this.baseRepo.create(payload, {
        context: ctx,
        session: options.session,
      });
      return toFirmUserDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw AppError.conflict(DUPLICATE_USER_MESSAGE);
      }
      throw err;
    }
  }

  async updateProfile(
    userId: string | Types.ObjectId,
    patch: UpdateFirmUserProfilePatch & Record<string, unknown>,
    options: UserRepoOptions = {},
  ): Promise<FirmUserDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(patch)) {
      throw AppError.forbidden(
        'User update payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(patch, {
      pathPrefix: 'update',
      message: 'Tenant scope cannot be modified on user accounts',
    });
    assertNoForbiddenProfileKeys(patch);

    if (typeof userId === 'string' && !isValidObjectIdHex(userId)) {
      return null;
    }
    const targetId = toObjectId(userId, 'userId');

    const existingRaw = await this.baseRepo.findById(targetId, {
      context: ctx,
      projection: {
        _id: 1,
        email: 1,
        normalizedEmail: 1,
        mobile: 1,
        normalizedMobile: 1,
      },
      session: options.session,
      lean: true,
    });
    if (!existingRaw) {
      return null;
    }

    const existing = existingRaw as {
      _id: Types.ObjectId;
      normalizedEmail?: string | null;
      normalizedMobile?: string | null;
    };

    const setFields: Record<string, unknown> = {};
    if (patch.fullName !== undefined) {
      setFields.fullName = patch.fullName.trim();
    }
    if (patch.userType !== undefined) {
      setFields.userType = patch.userType;
    }
    if (patch.status !== undefined) {
      setFields.status = patch.status;
    }
    if (patch.roleTemplateId !== undefined) {
      setFields.roleTemplateId = toObjectId(patch.roleTemplateId, 'roleTemplateId');
    }
    if (patch.mustResetPassword !== undefined) {
      setFields.mustResetPassword = patch.mustResetPassword;
    }
    if (patch.authzVersion !== undefined) {
      setFields.authzVersion = patch.authzVersion;
    }

    let nextNormalizedEmail: string | null = existing.normalizedEmail ?? null;
    let nextNormalizedMobile: string | null = existing.normalizedMobile ?? null;
    let emailChanged = false;
    let mobileChanged = false;

    if ('email' in patch) {
      const emailParts = normalizeOptionalEmail(patch.email);
      setFields.email = emailParts.raw;
      setFields.normalizedEmail = emailParts.normalized;
      emailChanged = emailParts.normalized !== nextNormalizedEmail;
      nextNormalizedEmail = emailParts.normalized;
    }

    if ('mobile' in patch) {
      const mobileParts = normalizeOptionalMobile(patch.mobile);
      setFields.mobile = mobileParts.raw;
      setFields.normalizedMobile = mobileParts.normalized;
      mobileChanged = mobileParts.normalized !== nextNormalizedMobile;
      nextNormalizedMobile = mobileParts.normalized;
    }

    if (nextNormalizedEmail === null && nextNormalizedMobile === null) {
      throw AppError.validationError('At least one of email or mobile is required');
    }

    await this.assertUniqueIdentifiersInFirm(
      ctx,
      emailChanged ? nextNormalizedEmail : null,
      mobileChanged ? nextNormalizedMobile : null,
      { excludeUserId: targetId, session: options.session },
    );

    if (Object.keys(setFields).length === 0) {
      return this.findById(targetId, { context: ctx, session: options.session });
    }

    try {
      const updated = await this.baseRepo.updateById(
        targetId,
        { $set: setFields },
        {
          context: ctx,
          projection: USER_SAFE_PROJECTION,
          session: options.session,
          lean: true,
        },
      );
      return updated ? toFirmUserDto(updated) : null;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw AppError.conflict(DUPLICATE_USER_MESSAGE);
      }
      throw err;
    }
  }
}

export function createUserRepository(model: Model<UserDocument> = UserModel): UserRepository {
  return new UserRepository(model);
}
