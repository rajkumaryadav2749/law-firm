import type { ClientSession, Model, Types } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import type { ProjectAssignmentRole } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type ProjectAssignmentDocument,
  ProjectAssignmentModel,
  type ProjectRestrictOnlyOverrides,
  validateProjectRestrictOnlyOverrides,
} from '@/models/access/projectAssignment.model.js';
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

export const PROJECT_ASSIGNMENT_SORT_FIELDS = [
  'assignedAt',
  'unassignedAt',
  'assignmentRole',
  'createdAt',
  'updatedAt',
] as const;

export const PROJECT_ASSIGNMENT_STATUS_FILTERS = ['active', 'ended', 'all'] as const;
export type ProjectAssignmentStatusFilter = (typeof PROJECT_ASSIGNMENT_STATUS_FILTERS)[number];
export type ProjectAssignmentStatus = 'active' | 'ended';

const DUPLICATE_ACTIVE_ASSIGNMENT_MESSAGE = 'User already has an active assignment to this project';

export interface ProjectAssignmentDto {
  id: string;
  firmId: string;
  projectId: string;
  userId: string;
  assignmentRole: ProjectAssignmentRole;
  permissionsOverride: ProjectRestrictOnlyOverrides | null;
  status: ProjectAssignmentStatus;
  assignedAt: Date;
  unassignedAt: Date | null;
  assignedBy: string;
  unassignedBy: string | null;
  unassignReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectAssignmentRepoOptions {
  context?: Readonly<TenantContext>;
  session?: ClientSession;
}

export interface ListProjectAssignmentsQuery {
  page: number;
  limit: number;
  projectId?: string;
  userId?: string;
  status?: ProjectAssignmentStatusFilter;
  assignmentRole?: ProjectAssignmentRole;
  sortBy?: string;
  sortOrder: SortOrder;
}

export interface CreateProjectAssignmentRepoInput {
  projectId: string | Types.ObjectId;
  userId: string | Types.ObjectId;
  assignmentRole?: ProjectAssignmentRole;
  permissionsOverride?: ProjectRestrictOnlyOverrides | null;
  assignedAt: Date;
  assignedBy: string | Types.ObjectId;
}

export interface EndProjectAssignmentRepoInput {
  unassignedAt: Date;
  unassignedBy: string | Types.ObjectId;
  unassignReason: string;
}

export interface UpdateActiveProjectAssignmentRepoInput {
  assignmentRole?: ProjectAssignmentRole;
  permissionsOverride?: ProjectRestrictOnlyOverrides | null;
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

function idToHex(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof (value as { toHexString?: unknown }).toHexString === 'function') {
    return (value as { toHexString(): string }).toHexString();
  }
  return String(value);
}

function cloneOverrides(
  raw: ProjectRestrictOnlyOverrides | null | undefined,
): ProjectRestrictOnlyOverrides | null {
  if (!raw) {
    return null;
  }
  const cloned = JSON.parse(JSON.stringify(raw)) as ProjectRestrictOnlyOverrides;
  return Object.keys(cloned).length > 0 ? cloned : null;
}

/**
 * Projects a raw Mongoose/lean `project_assignments` document into a safe DTO.
 * `status` is strictly derived from `unassignedAt === null`.
 * Zero IP/device metadata (`OOS-16`).
 */
export function toProjectAssignmentDto(raw: unknown): ProjectAssignmentDto {
  const doc = raw as {
    _id: unknown;
    firmId: unknown;
    projectId: unknown;
    userId: unknown;
    assignmentRole: ProjectAssignmentRole;
    permissionsOverride?: ProjectRestrictOnlyOverrides | null;
    assignedAt: Date;
    unassignedAt?: Date | null;
    assignedBy: unknown;
    unassignedBy?: unknown | null;
    unassignReason?: string | null;
    createdAt: Date;
    updatedAt: Date;
  };

  const unassignedAt = doc.unassignedAt ?? null;
  const unassignedBy =
    doc.unassignedBy === null || doc.unassignedBy === undefined ? null : idToHex(doc.unassignedBy);

  return {
    id: idToHex(doc._id),
    firmId: idToHex(doc.firmId),
    projectId: idToHex(doc.projectId),
    userId: idToHex(doc.userId),
    assignmentRole: doc.assignmentRole,
    permissionsOverride: cloneOverrides(doc.permissionsOverride),
    status: unassignedAt === null ? 'active' : 'ended',
    assignedAt: doc.assignedAt,
    unassignedAt,
    assignedBy: idToHex(doc.assignedBy),
    unassignedBy,
    unassignReason: doc.unassignReason ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Tenant-scoped persistence repository for `project_assignments` (`AUTH-05`, `TEN-007`, `OOS-16`).
 * Composes `BaseTenantRepository` with `supportsSoftDelete: false` because assignment
 * lifecycle uses dated `unassignedAt` endings and retains historical rows forever.
 * Intentionally exposes NO hard-delete helpers.
 */
export class ProjectAssignmentRepository {
  private readonly baseRepo: BaseTenantRepository<ProjectAssignmentDocument>;

  constructor(model: Model<ProjectAssignmentDocument> = ProjectAssignmentModel) {
    this.baseRepo = new BaseTenantRepository<ProjectAssignmentDocument>(model, {
      collectionName: COLLECTIONS.PROJECT_ASSIGNMENTS,
      supportsSoftDelete: false,
    });
  }

  private resolveCtx(explicitContext?: Readonly<TenantContext>): Readonly<TenantContext> {
    return resolveServiceTenantContext(explicitContext);
  }

  async findById(
    id: string | Types.ObjectId,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (typeof id === 'string' && !isValidObjectIdHex(id)) {
      return null;
    }
    const doc = await this.baseRepo.findById(id, {
      context: ctx,
      session: options.session,
      lean: true,
    });
    return doc ? toProjectAssignmentDto(doc) : null;
  }

  async findByIdOrThrow(
    id: string | Types.ObjectId,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto> {
    const found = await this.findById(id, options);
    if (!found) {
      throw AppError.notFound('Resource not found');
    }
    return found;
  }

  async findActiveByProjectAndUser(
    projectId: string | Types.ObjectId,
    userId: string | Types.ObjectId,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (
      (typeof projectId === 'string' && !isValidObjectIdHex(projectId)) ||
      (typeof userId === 'string' && !isValidObjectIdHex(userId))
    ) {
      return null;
    }
    const doc = await this.baseRepo.findOne(
      {
        projectId: toObjectId(projectId, 'projectId'),
        userId: toObjectId(userId, 'userId'),
        unassignedAt: null,
      },
      { context: ctx, session: options.session, lean: true },
    );
    return doc ? toProjectAssignmentDto(doc) : null;
  }

  async listActiveProjectIdsForUser(
    userId: string | Types.ObjectId,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<string[]> {
    const ctx = this.resolveCtx(options.context);
    if (typeof userId === 'string' && !isValidObjectIdHex(userId)) {
      return [];
    }
    const docs = await this.baseRepo.findMany(
      {
        userId: toObjectId(userId, 'userId'),
        unassignedAt: null,
      },
      {
        context: ctx,
        projection: { projectId: 1 },
        sort: { assignedAt: -1, _id: -1 },
        session: options.session,
        lean: true,
      },
    );

    const uniqueIds = new Set<string>();
    for (const raw of docs) {
      const row = raw as { projectId: unknown };
      uniqueIds.add(idToHex(row.projectId));
    }
    return [...uniqueIds];
  }

  async isUserAssignedToProject(
    userId: string | Types.ObjectId,
    projectId: string | Types.ObjectId,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<boolean> {
    const ctx = this.resolveCtx(options.context);
    if (
      (typeof userId === 'string' && !isValidObjectIdHex(userId)) ||
      (typeof projectId === 'string' && !isValidObjectIdHex(projectId))
    ) {
      return false;
    }
    return this.baseRepo.exists(
      {
        userId: toObjectId(userId, 'userId'),
        projectId: toObjectId(projectId, 'projectId'),
        unassignedAt: null,
      },
      { context: ctx, session: options.session },
    );
  }

  async list(
    query: ListProjectAssignmentsQuery,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<{ items: ProjectAssignmentDto[]; meta: PaginatedMeta }> {
    const ctx = this.resolveCtx(options.context);
    const filter: Record<string, unknown> = {};

    if (query.projectId !== undefined) {
      filter.projectId = toObjectId(query.projectId, 'projectId');
    }
    if (query.userId !== undefined) {
      filter.userId = toObjectId(query.userId, 'userId');
    }
    if (query.assignmentRole !== undefined) {
      filter.assignmentRole = query.assignmentRole;
    }

    const statusFilter = query.status ?? 'active';
    if (statusFilter === 'active') {
      filter.unassignedAt = null;
    } else if (statusFilter === 'ended') {
      filter.unassignedAt = { $ne: null };
    }

    const sort = buildSafeSort(
      query.sortBy,
      query.sortOrder,
      PROJECT_ASSIGNMENT_SORT_FIELDS,
      'assignedAt',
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
      items: docs.map(toProjectAssignmentDto),
      meta: buildPaginatedMeta({
        page: query.page,
        limit: query.limit,
        totalItems: total,
      }),
    };
  }

  async createAssignment(
    input: CreateProjectAssignmentRepoInput & Record<string, unknown>,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(input)) {
      throw AppError.forbidden(
        'Project assignment payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(input, {
      pathPrefix: 'payload',
      message: 'Tenant scope cannot be supplied when creating project assignments',
    });

    const projectId = toObjectId(input.projectId, 'projectId');
    const userId = toObjectId(input.userId, 'userId');
    const assignedBy = toObjectId(input.assignedBy, 'assignedBy');
    const normalizedOverrides = validateProjectRestrictOnlyOverrides(input.permissionsOverride);

    const existingActive = await this.findActiveByProjectAndUser(projectId, userId, {
      context: ctx,
      session: options.session,
    });
    if (existingActive) {
      throw AppError.conflict(DUPLICATE_ACTIVE_ASSIGNMENT_MESSAGE);
    }

    const payload: Record<string, unknown> = {
      projectId,
      userId,
      assignmentRole: input.assignmentRole ?? 'associate',
      permissionsOverride: normalizedOverrides,
      assignedAt: input.assignedAt,
      unassignedAt: null,
      assignedBy,
      unassignedBy: null,
      unassignReason: null,
    };

    try {
      const created = await this.baseRepo.create(payload, {
        context: ctx,
        session: options.session,
      });
      return toProjectAssignmentDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw AppError.conflict(DUPLICATE_ACTIVE_ASSIGNMENT_MESSAGE);
      }
      throw err;
    }
  }

  /**
   * Atomically ends ONLY an active row (`unassignedAt: null`) strictly inside
   * `ctx.firmId`, retaining the historical document forever. Returns `null` if
   * missing, cross-firm, or already ended.
   */
  async endAssignmentById(
    id: string | Types.ObjectId,
    input: EndProjectAssignmentRepoInput,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (typeof id === 'string' && !isValidObjectIdHex(id)) {
      return null;
    }
    const targetId = toObjectId(id, 'assignmentId');
    const unassignedBy = toObjectId(input.unassignedBy, 'unassignedBy');
    const trimmedReason = input.unassignReason.trim();

    const updated = await this.baseRepo.updateOne(
      { _id: targetId, unassignedAt: null },
      {
        $set: {
          unassignedAt: input.unassignedAt,
          unassignedBy,
          unassignReason: trimmedReason,
        },
      },
      { context: ctx, session: options.session, lean: true },
    );
    return updated ? toProjectAssignmentDto(updated) : null;
  }

  /**
   * Atomically updates ONLY `assignmentRole` and/or restrict-only
   * `permissionsOverride` on an active row (`unassignedAt: null`) inside `ctx.firmId`.
   * Never mutates `firmId`, `projectId`, `userId`, `assignedAt`, `assignedBy`,
   * or ended historical records.
   */
  async updateActiveAssignment(
    id: string | Types.ObjectId,
    input: UpdateActiveProjectAssignmentRepoInput & Record<string, unknown>,
    options: ProjectAssignmentRepoOptions = {},
  ): Promise<ProjectAssignmentDto | null> {
    const ctx = this.resolveCtx(options.context);
    if (!isPlainRecord(input)) {
      throw AppError.forbidden(
        'Project assignment update payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(input, {
      pathPrefix: 'update',
      message: 'Tenant scope cannot be modified on project assignments',
    });

    if (typeof id === 'string' && !isValidObjectIdHex(id)) {
      return null;
    }
    const targetId = toObjectId(id, 'assignmentId');

    const setFields: Record<string, unknown> = {};
    if (input.assignmentRole !== undefined) {
      setFields.assignmentRole = input.assignmentRole;
    }
    if (input.permissionsOverride !== undefined) {
      setFields.permissionsOverride = validateProjectRestrictOnlyOverrides(
        input.permissionsOverride,
      );
    }

    if (Object.keys(setFields).length === 0) {
      const active = await this.baseRepo.findOne(
        { _id: targetId, unassignedAt: null },
        { context: ctx, session: options.session, lean: true },
      );
      return active ? toProjectAssignmentDto(active) : null;
    }

    const updated = await this.baseRepo.updateOne(
      { _id: targetId, unassignedAt: null },
      { $set: setFields },
      { context: ctx, session: options.session, lean: true },
    );
    return updated ? toProjectAssignmentDto(updated) : null;
  }
}

export function createProjectAssignmentRepository(
  model: Model<ProjectAssignmentDocument> = ProjectAssignmentModel,
): ProjectAssignmentRepository {
  return new ProjectAssignmentRepository(model);
}
