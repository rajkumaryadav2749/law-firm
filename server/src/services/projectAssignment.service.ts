import mongoose, { type Model } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import type { AccountStatus, ProjectAssignmentRole, UserType } from '@/constants/enums.js';
import {
  mergeProjectRestrictOnlyOverrides,
  type ProjectAssignmentDocument,
  ProjectAssignmentModel,
  type ProjectRestrictOnlyOverrides,
  validateProjectRestrictOnlyOverrides,
} from '@/models/access/projectAssignment.model.js';
import { UserModel } from '@/models/access/user.model.js';
import {
  createProjectAssignmentRepository,
  type ListProjectAssignmentsQuery,
  type ProjectAssignmentDto,
  type ProjectAssignmentRepository,
} from '@/repositories/projectAssignment.repository.js';
import { type AuditEventService, createAuditEventService } from '@/services/auditEvent.service.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import type { PaginatedMeta } from '@/utils/queryControls.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';
import type {
  CreateProjectAssignmentDto,
  ListMyProjectAssignmentsQueryDto,
  UnassignProjectAssignmentDto,
  UpdateProjectAssignmentDto,
} from '@/validations/projectAssignment.validation.js';

export const PROJECT_ASSIGNMENT_AUDIT_TARGET_TYPE = 'project_assignment' as const;

export interface AssignmentTargetUser {
  id: string;
  firmId: string;
  userType: UserType;
  status: AccountStatus;
  fullName: string;
  authzVersion: number;
}

export interface ProjectAssignmentStore {
  repository: ProjectAssignmentRepository;
}

export interface AssignmentUserPort {
  findUserById(firmId: string, userId: string): Promise<AssignmentTargetUser | null>;
  syncAssignedProjectsCacheAndBumpAuthz(
    firmId: string,
    userId: string,
    activeProjectIds: string[],
  ): Promise<{ assignedProjectIdsCache: string[]; authzVersion: number } | null>;
}

/**
 * Verifies that `projectId` exists inside `firmId`.
 *
 * Pre-`P034` integration note:
 * The default live Mongoose adapter checks MongoDB's `projects` collection for
 * `{ _id: projectId, firmId }` whenever that collection exists. Once `P034`
 * introduces `ProjectModel`, `server.ts` seamlessly passes a `ProjectModel`-backed
 * port checking `{ _id: projectId, firmId, isDeleted: { $ne: true } }`.
 */
export interface AssignmentProjectVerifierPort {
  verifyProjectInFirm(firmId: string, projectId: string): Promise<boolean>;
}

export interface CreateProjectAssignmentServiceOptions {
  store?: ProjectAssignmentStore;
  userPort?: AssignmentUserPort;
  projectVerifier?: AssignmentProjectVerifierPort;
  auditService?: AuditEventService;
  now?: () => Date;
}

function assertFirmAdmin(ctx: Readonly<TenantContext>): void {
  if (ctx.userType !== 'firmAdmin') {
    throw AppError.forbidden('Firm administrator access is required');
  }
}

function parseIsoTimestamp(raw: string, fieldName: string): Date {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw AppError.validationError(`${fieldName} must be a valid ISO-8601 datetime`);
  }
  return parsed;
}

function toAuditAssignmentSnapshot(dto: ProjectAssignmentDto): Record<string, unknown> {
  return {
    id: dto.id,
    projectId: dto.projectId,
    userId: dto.userId,
    assignmentRole: dto.assignmentRole,
    permissionsOverride: dto.permissionsOverride,
    status: dto.status,
    assignedAt: dto.assignedAt.toISOString(),
    unassignedAt: dto.unassignedAt ? dto.unassignedAt.toISOString() : null,
    assignedBy: dto.assignedBy,
    unassignedBy: dto.unassignedBy,
    unassignReason: dto.unassignReason,
  };
}

export function createMongooseProjectAssignmentStore(
  model: Model<ProjectAssignmentDocument> = ProjectAssignmentModel,
): ProjectAssignmentStore {
  return {
    repository: createProjectAssignmentRepository(model),
  };
}

export function createMongooseAssignmentUserPort(): AssignmentUserPort {
  return {
    async findUserById(firmId, userId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
        return null;
      }
      const doc = await UserModel.findOne({
        _id: toObjectId(userId, 'userId'),
        firmId: toObjectId(firmId, 'firmId'),
      })
        .select({ _id: 1, firmId: 1, userType: 1, status: 1, fullName: 1, authzVersion: 1 })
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
        fullName: doc.fullName,
        authzVersion: doc.authzVersion,
      };
    },

    async syncAssignedProjectsCacheAndBumpAuthz(firmId, userId, activeProjectIds) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
        return null;
      }
      const uniqueIds = [...new Set(activeProjectIds)].map((pid) => toObjectId(pid, 'projectId'));
      const updated = await UserModel.findOneAndUpdate(
        {
          _id: toObjectId(userId, 'userId'),
          firmId: toObjectId(firmId, 'firmId'),
        },
        {
          $set: { assignedProjectIdsCache: uniqueIds },
          $inc: { authzVersion: 1 },
        },
        { returnDocument: 'after' },
      )
        .select({ assignedProjectIdsCache: 1, authzVersion: 1 })
        .lean()
        .exec();
      if (!updated) {
        return null;
      }
      return {
        assignedProjectIdsCache: (updated.assignedProjectIdsCache ?? []).map((pid) =>
          pid.toHexString(),
        ),
        authzVersion: updated.authzVersion,
      };
    },
  };
}

/**
 * Default live Mongoose verifier for `projects` collection ownership prior to
 * `P034`. Fails closed when MongoDB is disconnected or when the `projects`
 * collection exists and lacks `{ _id: projectId, firmId }`.
 */
export function createMongooseProjectVerifier(): AssignmentProjectVerifierPort {
  return {
    async verifyProjectInFirm(firmId, projectId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(projectId)) {
        return false;
      }
      if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
        return false;
      }
      const existingCollections = await mongoose.connection.db
        .listCollections({ name: COLLECTIONS.PROJECTS }, { nameOnly: true })
        .toArray();
      if (existingCollections.length === 0) {
        return true;
      }
      const found = await mongoose.connection.db.collection(COLLECTIONS.PROJECTS).findOne(
        {
          _id: toObjectId(projectId, 'projectId'),
          firmId: toObjectId(firmId, 'firmId'),
        },
        { projection: { _id: 1 } },
      );
      return Boolean(found);
    },
  };
}

/**
 * Project assignment lifecycle service (`AUTH-05`, `TEN-007`, `OOS-16`).
 * Enforces single active assignment per `(firmId, projectId, userId)`, dated
 * non-destructive unassignment history, restrict-only `permissionsOverride`,
 * canonical `users.assignedProjectIdsCache` sync + `authzVersion` bump, and
 * redacted `audit_events` with zero IP/device metadata.
 */
export function createProjectAssignmentService(
  options: CreateProjectAssignmentServiceOptions = {},
) {
  const store = options.store ?? createMongooseProjectAssignmentStore();
  const userPort = options.userPort ?? createMongooseAssignmentUserPort();
  const projectVerifier = options.projectVerifier ?? createMongooseProjectVerifier();
  const auditService = options.auditService ?? createAuditEventService();
  const now = options.now ?? (() => new Date());

  async function syncUserCacheAndBumpAuthz(
    ctx: Readonly<TenantContext>,
    userId: string,
  ): Promise<void> {
    const activeProjectIds = await store.repository.listActiveProjectIdsForUser(userId, {
      context: ctx,
    });
    await userPort.syncAssignedProjectsCacheAndBumpAuthz(ctx.firmIdHex, userId, activeProjectIds);
  }

  return {
    async listAssignments(
      query: ListProjectAssignmentsQuery,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ items: ProjectAssignmentDto[]; meta: PaginatedMeta }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.list(query, { context: ctx });
    },

    async listMyActiveAssignments(
      query: ListMyProjectAssignmentsQueryDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<{ items: ProjectAssignmentDto[]; meta: PaginatedMeta }> {
      const ctx = resolveServiceTenantContext(explicitContext);
      return store.repository.list(
        {
          page: query.page,
          limit: query.limit,
          projectId: query.projectId,
          userId: ctx.actorIdHex,
          status: query.status ?? 'active',
          assignmentRole: query.assignmentRole,
          sortBy: query.sortBy,
          sortOrder: query.sortOrder,
        },
        { context: ctx },
      );
    },

    async getAssignmentById(
      assignmentId: string,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<ProjectAssignmentDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);
      return store.repository.findByIdOrThrow(assignmentId, { context: ctx });
    },

    async assignUserToProject(
      input: CreateProjectAssignmentDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<ProjectAssignmentDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const targetUser = await userPort.findUserById(ctx.firmIdHex, input.userId);
      if (!targetUser || targetUser.firmId !== ctx.firmIdHex) {
        throw AppError.notFound('Resource not found');
      }
      if (targetUser.status === 'inactive') {
        throw AppError.conflict('Cannot assign an inactive user to a project');
      }
      if (targetUser.userType === 'firmAdmin') {
        throw AppError.validationError(
          'Firm Admins have full-firm project access and do not require project assignments',
        );
      }

      const projectExistsInFirm = await projectVerifier.verifyProjectInFirm(
        ctx.firmIdHex,
        input.projectId,
      );
      if (!projectExistsInFirm) {
        throw AppError.notFound('Resource not found');
      }

      const normalizedOverrides: ProjectRestrictOnlyOverrides | null =
        validateProjectRestrictOnlyOverrides(input.permissionsOverride);

      const assignedAt =
        input.assignedAt !== undefined ? parseIsoTimestamp(input.assignedAt, 'assignedAt') : now();

      const created = await store.repository.createAssignment(
        {
          projectId: input.projectId,
          userId: targetUser.id,
          assignmentRole: (input.assignmentRole ?? 'associate') as ProjectAssignmentRole,
          permissionsOverride: normalizedOverrides,
          assignedAt,
          assignedBy: ctx.actorIdHex,
        },
        { context: ctx },
      );

      await syncUserCacheAndBumpAuthz(ctx, targetUser.id);

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'project_assignment.assigned',
        targetType: PROJECT_ASSIGNMENT_AUDIT_TARGET_TYPE,
        targetId: created.id,
        summary: `Assigned ${targetUser.fullName} to project ${created.projectId} as ${created.assignmentRole}`,
        before: null,
        after: toAuditAssignmentSnapshot(created),
        requestId: ctx.requestId,
      });

      return created;
    },

    async updateActiveAssignment(
      assignmentId: string,
      input: UpdateProjectAssignmentDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<ProjectAssignmentDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(assignmentId, { context: ctx });
      if (existing.unassignedAt !== null) {
        throw AppError.conflict('Cannot modify an ended project assignment');
      }

      let nextOverrides: ProjectRestrictOnlyOverrides | null | undefined;
      if (input.permissionsOverride !== undefined) {
        nextOverrides = mergeProjectRestrictOnlyOverrides(
          existing.permissionsOverride,
          input.permissionsOverride,
        );
      }

      const updated = await store.repository.updateActiveAssignment(
        existing.id,
        {
          ...(input.assignmentRole !== undefined ? { assignmentRole: input.assignmentRole } : {}),
          ...(nextOverrides !== undefined ? { permissionsOverride: nextOverrides } : {}),
        },
        { context: ctx },
      );
      if (!updated) {
        throw AppError.conflict('Cannot modify an ended project assignment');
      }

      await syncUserCacheAndBumpAuthz(ctx, existing.userId);

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'project_assignment.updated',
        targetType: PROJECT_ASSIGNMENT_AUDIT_TARGET_TYPE,
        targetId: updated.id,
        summary: `Updated project assignment ${updated.id} for project ${updated.projectId}`,
        before: toAuditAssignmentSnapshot(existing),
        after: toAuditAssignmentSnapshot(updated),
        requestId: ctx.requestId,
      });

      return updated;
    },

    async unassignUserFromProject(
      assignmentId: string,
      input: UnassignProjectAssignmentDto,
      explicitContext?: Readonly<TenantContext>,
    ): Promise<ProjectAssignmentDto> {
      const ctx = resolveServiceTenantContext(explicitContext);
      assertFirmAdmin(ctx);

      const existing = await store.repository.findByIdOrThrow(assignmentId, { context: ctx });
      if (existing.unassignedAt !== null) {
        throw AppError.conflict('Project assignment has already been ended');
      }

      const unassignedAt =
        input.unassignedAt !== undefined
          ? parseIsoTimestamp(input.unassignedAt, 'unassignedAt')
          : now();

      if (unassignedAt.getTime() < existing.assignedAt.getTime()) {
        throw AppError.validationError('unassignedAt must be greater than or equal to assignedAt');
      }

      const ended = await store.repository.endAssignmentById(
        existing.id,
        {
          unassignedAt,
          unassignedBy: ctx.actorIdHex,
          unassignReason: input.reason,
        },
        { context: ctx },
      );
      if (!ended) {
        throw AppError.conflict('Project assignment has already been ended');
      }

      await syncUserCacheAndBumpAuthz(ctx, existing.userId);

      await auditService.recordAuditEvent({
        firmId: ctx.firmIdHex,
        actorType: 'firmUser',
        actorUserId: ctx.actorIdHex,
        actorRole: ctx.userType,
        action: 'project_assignment.unassigned',
        targetType: PROJECT_ASSIGNMENT_AUDIT_TARGET_TYPE,
        targetId: ended.id,
        summary: `Unassigned user ${ended.userId} from project ${ended.projectId}: ${ended.unassignReason ?? ''}`,
        before: toAuditAssignmentSnapshot(existing),
        after: toAuditAssignmentSnapshot(ended),
        requestId: ctx.requestId,
      });

      return ended;
    },
  };
}

export type ProjectAssignmentService = ReturnType<typeof createProjectAssignmentService>;
