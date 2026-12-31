import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import type { AccountStatus, UserType } from '@/constants/enums.js';
import {
  PROJECT_RESTRICT_ONLY_ERROR_MESSAGE,
  type ProjectAssignmentDocument,
} from '@/models/access/projectAssignment.model.js';
import { createProjectAssignmentRepository } from '@/repositories/projectAssignment.repository.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import {
  type AssignmentProjectVerifierPort,
  type AssignmentTargetUser,
  type AssignmentUserPort,
  createMongooseProjectVerifier,
  createProjectAssignmentService,
} from '@/services/projectAssignment.service.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const FIRM_A = '65fd00000000000000000001';
const FIRM_B = '65fd00000000000000000002';
const ADMIN_A = '65fd00000000000000000010';
const ADMIN_B = '65fd00000000000000000020';
const ASSOC_A = '65fd00000000000000000011';
const STAFF_A = '65fd00000000000000000012';
const INACTIVE_A = '65fd00000000000000000013';
const USER_B = '65fd00000000000000000021';
const PROJECT_A1 = '65fd00000000000000000101';
const PROJECT_A2 = '65fd00000000000000000102';
const PROJECT_B1 = '65fd00000000000000000201';

type StoredRow = Record<string, unknown> & {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

function matchesCond(value: unknown, cond: unknown): boolean {
  if (cond instanceof Types.ObjectId) {
    return value instanceof Types.ObjectId && value.toHexString() === cond.toHexString();
  }
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const obj = cond as Record<string, unknown>;
    if ('$ne' in obj) {
      return value !== obj.$ne;
    }
  }
  return value === cond;
}

function matchesFilter(doc: StoredRow, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$and' && Array.isArray(v)) {
      if (!v.every((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (!matchesCond(doc[k], v)) return false;
  }
  return true;
}

function makeChain(execFn: () => unknown) {
  const chain = {
    sort: () => chain,
    skip: () => chain,
    limit: () => chain,
    session: () => chain,
    populate: () => chain,
    lean: () => chain,
    exec: async () => execFn(),
  };
  return chain;
}

function ctxFor(firmId: string, actorId: string, userType: UserType) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      firmId,
      firmCode: firmId === FIRM_A ? 'FA' : 'FB',
      actorId,
      userType,
      roleTemplateId: '000000000000000000000001',
      sessionId: `sess-${actorId}`,
      authzVersion: 1,
      mustResetPassword: false,
    },
    {
      requestId: `req-${actorId}`,
      correlationId: `corr-${actorId}`,
    },
  );
}

function buildServiceHarness(options: { forceRaceDuplicate?: boolean } = {}) {
  let clock = new Date('2026-12-31T05:00:00.000Z');
  const rows: StoredRow[] = [];
  const auditEvents: AuditEventRecord[] = [];
  const users = new Map<string, AssignmentTargetUser & { assignedProjectIdsCache: string[] }>([
    [
      ADMIN_A,
      {
        id: ADMIN_A,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        fullName: 'Admin A',
        authzVersion: 1,
        assignedProjectIdsCache: [],
      },
    ],
    [
      ASSOC_A,
      {
        id: ASSOC_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        fullName: 'Associate A',
        authzVersion: 1,
        assignedProjectIdsCache: [],
      },
    ],
    [
      STAFF_A,
      {
        id: STAFF_A,
        firmId: FIRM_A,
        userType: 'staff',
        status: 'active',
        fullName: 'Clerk A',
        authzVersion: 1,
        assignedProjectIdsCache: [],
      },
    ],
    [
      INACTIVE_A,
      {
        id: INACTIVE_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'inactive' as AccountStatus,
        fullName: 'Inactive A',
        authzVersion: 1,
        assignedProjectIdsCache: [],
      },
    ],
    [
      USER_B,
      {
        id: USER_B,
        firmId: FIRM_B,
        userType: 'user',
        status: 'active',
        fullName: 'Associate B',
        authzVersion: 1,
        assignedProjectIdsCache: [],
      },
    ],
  ]);
  const firmProjects = new Map<string, Set<string>>([
    [FIRM_A, new Set([PROJECT_A1, PROJECT_A2])],
    [FIRM_B, new Set([PROJECT_B1])],
  ]);

  const modelStub = {
    collection: { name: COLLECTIONS.PROJECT_ASSIGNMENTS },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => rows.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r }))),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => rows.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      if (options.forceRaceDuplicate) {
        throw { code: 11000 };
      }
      return docs.map((input) => {
        const row: StoredRow = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          createdAt: clock,
          updatedAt: clock,
        };
        rows.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        Object.assign(hit, update.$set ?? {}, { updatedAt: clock });
        return { ...hit };
      }),
  };

  const repo = createProjectAssignmentRepository(
    modelStub as unknown as Model<ProjectAssignmentDocument>,
  );

  const userPort: AssignmentUserPort = {
    async findUserById(firmId, userId) {
      const user = users.get(userId);
      if (!user || user.firmId !== firmId) return null;
      return {
        id: user.id,
        firmId: user.firmId,
        userType: user.userType,
        status: user.status,
        fullName: user.fullName,
        authzVersion: user.authzVersion,
      };
    },
    async syncAssignedProjectsCacheAndBumpAuthz(firmId, userId, activeProjectIds) {
      const user = users.get(userId);
      if (!user || user.firmId !== firmId) return null;
      user.assignedProjectIdsCache = [...new Set(activeProjectIds)];
      user.authzVersion += 1;
      return {
        assignedProjectIdsCache: user.assignedProjectIdsCache,
        authzVersion: user.authzVersion,
      };
    },
  };

  const projectVerifier: AssignmentProjectVerifierPort = {
    async verifyProjectInFirm(firmId, projectId) {
      return firmProjects.get(firmId)?.has(projectId) ?? false;
    },
  };

  const auditStore: AuditEventStore = {
    async append(input) {
      const rec: AuditEventRecord = {
        id: new Types.ObjectId().toHexString(),
        firmId: input.firmId ? input.firmId.toHexString() : null,
        actorType: input.actorType,
        actorUserId: input.actorUserId ? input.actorUserId.toHexString() : null,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        summary: input.summary,
        before: input.before,
        after: input.after,
        requestId: input.requestId,
        createdAt: input.createdAt,
      };
      auditEvents.push(rec);
      return rec;
    },
  };

  const service = createProjectAssignmentService({
    store: { repository: repo },
    userPort,
    projectVerifier,
    auditService: createAuditEventService(auditStore, () => clock),
    now: () => clock,
  });

  return {
    service,
    repo,
    rows,
    users,
    auditEvents,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('projectAssignment.service lifecycle & invariants (018.1)', () => {
  it('assigns user & staff, updates active role/restrict-only overrides, unassigns retaining history, and supports re-assignment', async () => {
    const h = buildServiceHarness();
    const adminACtx = ctxFor(FIRM_A, ADMIN_A, 'firmAdmin');
    const assocACtx = ctxFor(FIRM_A, ASSOC_A, 'user');

    // Assign Associate A to Project A1 (with explicit IST offset) and Project A2
    const a1 = await h.service.assignUserToProject(
      {
        projectId: PROJECT_A1,
        userId: ASSOC_A,
        assignmentRole: 'caseManager',
        permissionsOverride: { EXPENSES: { DELETE: false } },
        assignedAt: '2026-12-31T10:00:00+05:30',
      },
      adminACtx,
    );
    expect(a1.status).toBe('active');
    expect(a1.assignedAt.toISOString()).toBe('2026-12-31T04:30:00.000Z');
    expect(a1.assignedBy).toBe(ADMIN_A);
    expect(a1.unassignedAt).toBeNull();
    expect(a1.permissionsOverride).toEqual({ EXPENSES: { DELETE: false } });
    expect(h.users.get(ASSOC_A)?.assignedProjectIdsCache).toEqual([PROJECT_A1]);
    expect(h.users.get(ASSOC_A)?.authzVersion).toBe(2);

    const a2 = await h.service.assignUserToProject(
      {
        projectId: PROJECT_A2,
        userId: ASSOC_A,
        assignmentRole: 'associate',
      },
      adminACtx,
    );
    expect(h.users.get(ASSOC_A)?.assignedProjectIdsCache).toEqual(
      expect.arrayContaining([PROJECT_A1, PROJECT_A2]),
    );
    expect(h.users.get(ASSOC_A)?.authzVersion).toBe(3);

    // Assign Clerk A (staff) to Project A1
    const s1 = await h.service.assignUserToProject(
      {
        projectId: PROJECT_A1,
        userId: STAFF_A,
        assignmentRole: 'clerk',
      },
      adminACtx,
    );
    expect(s1.assignmentRole).toBe('clerk');
    expect(h.users.get(STAFF_A)?.assignedProjectIdsCache).toEqual([PROJECT_A1]);

    // Duplicate active assignment rejected (409)
    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_A1, userId: ASSOC_A, assignmentRole: 'associate' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Update active assignment role & sparse restrict-only overrides (add, then clear all)
    const updated1 = await h.service.updateActiveAssignment(
      a1.id,
      {
        assignmentRole: 'associate',
        permissionsOverride: { DRAFTING: { DELETE: false } },
      },
      adminACtx,
    );
    expect(updated1.assignmentRole).toBe('associate');
    expect(updated1.permissionsOverride).toEqual({
      EXPENSES: { DELETE: false },
      DRAFTING: { DELETE: false },
    });
    expect(h.users.get(ASSOC_A)?.authzVersion).toBe(4);

    const updatedCleared = await h.service.updateActiveAssignment(
      a1.id,
      { permissionsOverride: null },
      adminACtx,
    );
    expect(updatedCleared.permissionsOverride).toBeNull();
    expect(h.users.get(ASSOC_A)?.authzVersion).toBe(5);

    // Unassign Associate A from Project A1 -> retains row, removes A1 from cache (keeps A2), bumps authzVersion
    h.advanceClock(60_000);
    const ended = await h.service.unassignUserFromProject(
      a1.id,
      { reason: 'Transitioned to corporate desk' },
      adminACtx,
    );
    expect(ended.status).toBe('ended');
    expect(ended.unassignedAt).not.toBeNull();
    expect(ended.unassignedBy).toBe(ADMIN_A);
    expect(ended.unassignReason).toBe('Transitioned to corporate desk');
    expect(h.users.get(ASSOC_A)?.assignedProjectIdsCache).toEqual([PROJECT_A2]);
    expect(h.users.get(ASSOC_A)?.authzVersion).toBe(6);

    // Cannot unassign twice or edit ended historical row
    await expect(
      h.service.unassignUserFromProject(a1.id, { reason: 'Second attempt' }, adminACtx),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.updateActiveAssignment(a1.id, { assignmentRole: 'clerk' }, adminACtx),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Re-assign Associate A to Project A1 -> succeeds & preserves full history (2 rows total)
    h.advanceClock(60_000);
    const reassigned = await h.service.assignUserToProject(
      {
        projectId: PROJECT_A1,
        userId: ASSOC_A,
        assignmentRole: 'caseManager',
      },
      adminACtx,
    );
    expect(reassigned.id).not.toBe(a1.id);
    expect(reassigned.status).toBe('active');
    expect(h.users.get(ASSOC_A)?.assignedProjectIdsCache).toEqual(
      expect.arrayContaining([PROJECT_A1, PROJECT_A2]),
    );

    const allA1History = await h.service.listAssignments(
      {
        page: 1,
        limit: 20,
        projectId: PROJECT_A1,
        userId: ASSOC_A,
        status: 'all',
        sortOrder: 'desc',
      },
      adminACtx,
    );
    expect(allA1History.meta.total).toBe(2);

    const activeA1 = await h.service.listAssignments(
      {
        page: 1,
        limit: 20,
        projectId: PROJECT_A1,
        userId: ASSOC_A,
        status: 'active',
        sortOrder: 'desc',
      },
      adminACtx,
    );
    expect(activeA1.meta.total).toBe(1);
    expect(activeA1.items[0]?.id).toBe(reassigned.id);

    // Self history check includes only Associate A's rows (never Clerk A's)
    const myAll = await h.service.listMyActiveAssignments(
      { page: 1, limit: 20, status: 'all', sortOrder: 'desc' },
      assocACtx,
    );
    expect(myAll.meta.total).toBe(3); // a1 ended + a2 active + reassigned active
    expect(myAll.items.every((item) => item.userId === ASSOC_A)).toBe(true);
    expect(myAll.items.some((item) => item.id === a2.id)).toBe(true);

    // Audit trail check (zero IP/device tracking)
    expect(h.auditEvents.map((e) => e.action)).toEqual([
      'project_assignment.assigned',
      'project_assignment.assigned',
      'project_assignment.assigned',
      'project_assignment.updated',
      'project_assignment.updated',
      'project_assignment.unassigned',
      'project_assignment.assigned',
    ]);
    for (const evt of h.auditEvents) {
      const json = JSON.stringify(evt);
      expect(json).not.toMatch(/ipAddress|userAgent|deviceId/i);
    }
  });

  it('rejects inactive users, firmAdmin users, cross-firm entities, elevation overrides, invalid dates, and non-admin callers', async () => {
    const h = buildServiceHarness();
    const adminACtx = ctxFor(FIRM_A, ADMIN_A, 'firmAdmin');
    const adminBCtx = ctxFor(FIRM_B, ADMIN_B, 'firmAdmin');
    const assocACtx = ctxFor(FIRM_A, ASSOC_A, 'user');
    const staffACtx = ctxFor(FIRM_A, STAFF_A, 'staff');

    // Inactive user -> 409
    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_A1, userId: INACTIVE_A, assignmentRole: 'associate' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    // firmAdmin user -> 400
    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_A1, userId: ADMIN_A, assignmentRole: 'caseManager' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Cross-firm user -> neutral 404
    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_A1, userId: USER_B, assignmentRole: 'associate' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    // Cross-firm/missing project -> neutral 404
    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_B1, userId: ASSOC_A, assignmentRole: 'associate' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    // True elevation override -> 400 exact message
    await expect(
      h.service.assignUserToProject(
        {
          projectId: PROJECT_A1,
          userId: ASSOC_A,
          assignmentRole: 'associate',
          permissionsOverride: { EXPENSES: { APPROVE: true } },
        },
        adminACtx,
      ),
    ).rejects.toThrow(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);

    // Valid assignment created in Firm A
    const created = await h.service.assignUserToProject(
      { projectId: PROJECT_A1, userId: ASSOC_A, assignmentRole: 'associate' },
      adminACtx,
    );

    // unassignedAt < assignedAt -> 400
    await expect(
      h.service.unassignUserFromProject(
        created.id,
        { reason: 'Backdated error', unassignedAt: '2026-12-30T00:00:00.000Z' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Cross-firm read/update/unassign -> neutral 404
    await expect(h.service.getAssignmentById(created.id, adminBCtx)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(
      h.service.updateActiveAssignment(created.id, { assignmentRole: 'clerk' }, adminBCtx),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      h.service.unassignUserFromProject(created.id, { reason: 'Cross firm probe' }, adminBCtx),
    ).rejects.toMatchObject({ statusCode: 404 });

    // Non-firmAdmin blocked on management calls (403)
    for (const nonAdminCtx of [assocACtx, staffACtx]) {
      await expect(
        h.service.listAssignments(
          { page: 1, limit: 20, status: 'active', sortOrder: 'desc' },
          nonAdminCtx,
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(h.service.getAssignmentById(created.id, nonAdminCtx)).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(
        h.service.assignUserToProject(
          { projectId: PROJECT_A2, userId: ASSOC_A, assignmentRole: 'associate' },
          nonAdminCtx,
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it('maps MongoDB 11000 race on create to 409 and fails closed in default project verifier when disconnected', async () => {
    const h = buildServiceHarness({ forceRaceDuplicate: true });
    const adminACtx = ctxFor(FIRM_A, ADMIN_A, 'firmAdmin');

    await expect(
      h.service.assignUserToProject(
        { projectId: PROJECT_A1, userId: ASSOC_A, assignmentRole: 'associate' },
        adminACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    const verifier = createMongooseProjectVerifier();
    expect(await verifier.verifyProjectInFirm(FIRM_A, PROJECT_A1)).toBe(false);
    expect(await verifier.verifyProjectInFirm('bad', PROJECT_A1)).toBe(false);
  });
});
