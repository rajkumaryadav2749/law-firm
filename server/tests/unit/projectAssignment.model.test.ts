import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { PROJECT_ASSIGNMENT_ROLES } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  mergeProjectRestrictOnlyOverrides,
  PROJECT_RESTRICT_ONLY_ERROR_MESSAGE,
  type ProjectAssignmentDocument,
  ProjectAssignmentModel,
  validateProjectRestrictOnlyOverrides,
} from '@/models/access/projectAssignment.model.js';
import { createProjectAssignmentRepository } from '@/repositories/projectAssignment.repository.js';
import { AppError } from '@/utils/appError.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const FORBIDDEN_TRACKING_PATHS = [
  'ip',
  'ipAddress',
  'userAgent',
  'deviceId',
  'deviceFingerprint',
] as const;

const FIRM_A = new Types.ObjectId('65fc00000000000000000001');
const ADMIN_A = new Types.ObjectId('65fc00000000000000000010');
const USER_A = new Types.ObjectId('65fc00000000000000000011');
const PROJECT_1 = new Types.ObjectId('65fc00000000000000000101');
const PROJECT_2 = new Types.ObjectId('65fc00000000000000000102');

function makeFirmAContext() {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      firmId: FIRM_A.toHexString(),
      firmCode: 'FA',
      actorId: ADMIN_A.toHexString(),
      userType: 'firmAdmin',
      roleTemplateId: '000000000000000000000001',
      sessionId: 'sess-pa-model-test',
      authzVersion: 1,
      mustResetPassword: false,
    },
    {
      requestId: 'req-pa-model-test',
      correlationId: 'corr-pa-model-test',
    },
  );
}

describe('ProjectAssignmentModel & Repository invariants (018.1)', () => {
  it('binds to project_assignments, enforces immutable ownership/audit fields, exact indexes, and zero IP/device fields', () => {
    expect(ProjectAssignmentModel.collection.name).toBe(COLLECTIONS.PROJECT_ASSIGNMENTS);

    for (const field of ['firmId', 'projectId', 'userId', 'assignedAt', 'assignedBy'] as const) {
      const schemaPath = ProjectAssignmentModel.schema.path(field);
      expect(schemaPath.options.required, `${field} must be required`).toBe(true);
      expect(schemaPath.options.immutable, `${field} must be immutable`).toBe(true);
    }

    const rolePath = ProjectAssignmentModel.schema.path('assignmentRole');
    expect(rolePath.options.enum).toEqual([...PROJECT_ASSIGNMENT_ROLES]);
    expect(rolePath.options.default).toBe('associate');

    const indexes = ProjectAssignmentModel.schema.indexes();
    const indexByName = new Map(indexes.map(([keys, opts]) => [opts.name, { keys, opts }]));

    expect(indexByName.get('uq_project_assignments_active_firm_project_user')).toEqual({
      keys: { firmId: 1, projectId: 1, userId: 1 },
      opts: expect.objectContaining({
        unique: true,
        partialFilterExpression: { unassignedAt: null },
      }),
    });
    expect(indexByName.get('idx_project_assignments_firm_project_user_unassigned')).toEqual({
      keys: { firmId: 1, projectId: 1, userId: 1, unassignedAt: 1 },
      opts: expect.objectContaining({
        name: 'idx_project_assignments_firm_project_user_unassigned',
      }),
    });
    expect(indexByName.get('idx_project_assignments_firm_user_unassigned')).toEqual({
      keys: { firmId: 1, userId: 1, unassignedAt: 1 },
      opts: expect.objectContaining({
        name: 'idx_project_assignments_firm_user_unassigned',
      }),
    });

    for (const trackingField of FORBIDDEN_TRACKING_PATHS) {
      expect(ProjectAssignmentModel.schema.path(trackingField)).toBeUndefined();
    }
  });

  it('validates active/ended date and actor invariants, enum values, and reason bounds', async () => {
    const assignedAt = new Date('2026-12-30T10:00:00.000Z');

    // Valid active document with restrict-only override
    const activeDoc = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignmentRole: 'caseManager',
      permissionsOverride: { EXPENSES: { DELETE: false }, DRAFTING: { EDIT: null } },
      assignedAt,
      assignedBy: ADMIN_A,
    });
    await activeDoc.validate();
    expect(activeDoc.unassignedAt).toBeNull();
    expect(activeDoc.unassignedBy).toBeNull();
    expect(activeDoc.unassignReason).toBeNull();
    expect(activeDoc.permissionsOverride).toEqual({ EXPENSES: { DELETE: false } });

    const serialized = activeDoc.toJSON() as unknown as Record<string, unknown>;
    expect(serialized.assignedAt).toBe('2026-12-30T10:00:00.000Z');
    expect(serialized.__v).toBeUndefined();

    // Valid ended document with unassignedAt === assignedAt
    const endedDoc = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignmentRole: 'clerk',
      assignedAt,
      unassignedAt: assignedAt,
      assignedBy: ADMIN_A,
      unassignedBy: ADMIN_A,
      unassignReason: '  Reassigned to appeals bench  ',
    });
    await endedDoc.validate();
    expect(endedDoc.unassignReason).toBe('Reassigned to appeals bench');

    // Empty override object collapses to null
    const emptyOverrideDoc = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      permissionsOverride: { EXPENSES: { DELETE: null } },
      assignedAt,
      assignedBy: ADMIN_A,
    });
    await emptyOverrideDoc.validate();
    expect(emptyOverrideDoc.permissionsOverride).toBeNull();

    // Reject unassignedAt < assignedAt
    const reversedDates = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignedAt,
      unassignedAt: new Date('2026-12-30T09:59:59.000Z'),
      assignedBy: ADMIN_A,
      unassignedBy: ADMIN_A,
      unassignReason: 'Invalid earlier date',
    });
    await expect(reversedDates.validate()).rejects.toThrow(/greater than or equal to assignedAt/i);

    // Reject unassignedAt without unassignedBy
    const missingUnassignedBy = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignedAt,
      unassignedAt: new Date('2026-12-30T11:00:00.000Z'),
      assignedBy: ADMIN_A,
      unassignReason: 'Missing actor',
    });
    await expect(missingUnassignedBy.validate()).rejects.toThrow(/unassignedBy is required/i);

    // Reject unassignedBy / unassignReason while active
    const actorWhileActive = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignedAt,
      assignedBy: ADMIN_A,
      unassignedBy: ADMIN_A,
    });
    await expect(actorWhileActive.validate()).rejects.toThrow(
      /must be null while assignment is active/i,
    );

    const reasonWhileActive = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignedAt,
      assignedBy: ADMIN_A,
      unassignReason: 'Premature reason',
    });
    await expect(reasonWhileActive.validate()).rejects.toThrow(
      /must be null while assignment is active/i,
    );

    // Reject unknown assignmentRole
    const badRole = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignmentRole: 'partner',
      assignedAt,
      assignedBy: ADMIN_A,
    });
    await expect(badRole.validate()).rejects.toThrow(/assignmentRole/i);

    // Reject reason > 500 chars
    const longReason = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      assignedAt,
      unassignedAt: new Date('2026-12-30T12:00:00.000Z'),
      assignedBy: ADMIN_A,
      unassignedBy: ADMIN_A,
      unassignReason: 'x'.repeat(501),
    });
    await expect(longReason.validate()).rejects.toThrow(/unassignReason/i);
  });

  it('rejects any true elevation or unknown module/action in permissionsOverride and supports sparse merge', async () => {
    const elevatedDoc = new ProjectAssignmentModel({
      firmId: FIRM_A,
      projectId: PROJECT_1,
      userId: USER_A,
      permissionsOverride: { EXPENSES: { APPROVE: true } },
      assignedBy: ADMIN_A,
    });
    await expect(elevatedDoc.validate()).rejects.toThrow(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);

    expect(() => validateProjectRestrictOnlyOverrides({ UNKNOWN_MOD: { VIEW: false } })).toThrow(
      /Unknown permission module/,
    );
    expect(() => validateProjectRestrictOnlyOverrides({ EXPENSES: { HACK: false } })).toThrow(
      /Unknown action/,
    );
    expect(() => validateProjectRestrictOnlyOverrides({ EXPENSES: { VIEW: 'false' } })).toThrow(
      /must be false or null/,
    );
    expect(() => validateProjectRestrictOnlyOverrides(['bad'])).toThrow(/plain object or null/);

    const merged = mergeProjectRestrictOnlyOverrides(
      { EXPENSES: { DELETE: false, EDIT: false }, DRAFTING: { DELETE: false } },
      { EXPENSES: { DELETE: null }, DOCUMENTS: { DELETE: false } },
    );
    expect(merged).toEqual({
      EXPENSES: { EDIT: false },
      DRAFTING: { DELETE: false },
      DOCUMENTS: { DELETE: false },
    });

    expect(mergeProjectRestrictOnlyOverrides(merged, null)).toBeNull();
    expect(
      mergeProjectRestrictOnlyOverrides(
        { EXPENSES: { EDIT: false } },
        { EXPENSES: { EDIT: null } },
      ),
    ).toBeNull();
    expect(() =>
      mergeProjectRestrictOnlyOverrides(
        { EXPENSES: { EDIT: false } },
        { DRAFTING: { VIEW: true } },
      ),
    ).toThrow(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);
  });

  it('exposes zero hard-delete helpers on repository, maps 11000 race to 409, and rejects spoofed firmId', async () => {
    const now = new Date('2026-12-31T08:00:00.000Z');
    const stubModel = {
      collection: { name: COLLECTIONS.PROJECT_ASSIGNMENTS },
      findOne: () => ({
        session: () => ({ lean: () => ({ exec: async () => null }) }),
        lean: () => ({ exec: async () => null }),
      }),
      find: () => ({
        sort: () => ({
          lean: () => ({
            exec: async () => [
              { projectId: PROJECT_1 },
              { projectId: PROJECT_1 },
              { projectId: PROJECT_2 },
            ],
          }),
        }),
      }),
      exists: () => ({ exec: async () => ({ _id: new Types.ObjectId() }) }),
      create: async () => {
        throw { code: 11000 };
      },
    } as unknown as Model<ProjectAssignmentDocument>;

    const repo = createProjectAssignmentRepository(stubModel);
    const repoPrototype = Object.getOwnPropertyNames(Object.getPrototypeOf(repo));
    for (const method of repoPrototype) {
      expect(method.toLowerCase()).not.toContain('delete');
      expect(method.toLowerCase()).not.toContain('remove');
    }

    const ctx = makeFirmAContext();

    // Deduplicated active project IDs
    const activeIds = await repo.listActiveProjectIdsForUser(USER_A, { context: ctx });
    expect(activeIds).toEqual([PROJECT_1.toHexString(), PROJECT_2.toHexString()]);

    // Invalid hex returns neutral results
    expect(await repo.findById('not-an-objectid', { context: ctx })).toBeNull();
    expect(await repo.isUserAssignedToProject('bad', PROJECT_1, { context: ctx })).toBe(false);
    expect(await repo.listActiveProjectIdsForUser('bad', { context: ctx })).toEqual([]);
    expect(await repo.isUserAssignedToProject(USER_A, PROJECT_1, { context: ctx })).toBe(true);

    // Spoofed firmId rejected
    await expect(
      repo.createAssignment(
        {
          projectId: PROJECT_1,
          userId: USER_A,
          assignedAt: now,
          assignedBy: ADMIN_A,
          firmId: new Types.ObjectId().toHexString(),
        } as Parameters<typeof repo.createAssignment>[0],
        { context: ctx },
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    // MongoDB 11000 race mapped cleanly to 409
    try {
      await repo.createAssignment(
        {
          projectId: PROJECT_1,
          userId: USER_A,
          assignedAt: now,
          assignedBy: ADMIN_A,
        },
        { context: ctx },
      );
      expect.unreachable('Expected 409 conflict');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(409);
      expect((err as AppError).code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);
    }
  });
});
