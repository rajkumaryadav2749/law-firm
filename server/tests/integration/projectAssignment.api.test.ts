import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import type { AccountStatus, UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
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
  type AuthIdentityStore,
  createAuthCredentialsService,
  type FirmUserAuthRecord,
  type PlatformAdminAuthRecord,
} from '@/services/authCredentials.service.js';
import {
  type AuthSessionRecord,
  type AuthSessionStore,
  createAuthSessionService,
} from '@/services/authSession.service.js';
import {
  type AssignmentProjectVerifierPort,
  type AssignmentUserPort,
  createProjectAssignmentService,
} from '@/services/projectAssignment.service.js';
import type { JwtConfig } from '@/utils/jwt.js';
import { hashPassword } from '@/utils/password.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '65fe00000000000000000001';
const FIRM_B = '65fe00000000000000000002';
const PROJECT_A1 = '65fe00000000000000000101';
const PROJECT_A2 = '65fe00000000000000000102';
const PROJECT_B1 = '65fe00000000000000000201';
const PW = 'Strong#Assign2026!';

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
  const c = {
    sort: () => c,
    skip: () => c,
    limit: () => c,
    session: () => c,
    populate: () => c,
    lean: () => c,
    exec: async () => execFn(),
  };
  return c;
}

async function buildHarness() {
  let clock = new Date('2026-12-31T06:00:00.000Z');
  const pwHash = await hashPassword(PW, 4);

  const firms = new Map([
    [
      FIRM_A,
      {
        id: FIRM_A,
        firmCode: 'FA',
        shortCode: 'FA',
        displayName: 'Firm A',
        status: 'active' as const,
      },
    ],
    [
      FIRM_B,
      {
        id: FIRM_B,
        firmCode: 'FB',
        shortCode: 'FB',
        displayName: 'Firm B',
        status: 'active' as const,
      },
    ],
  ]);

  const adminAId = new Types.ObjectId();
  const assocAId = new Types.ObjectId();
  const staffAId = new Types.ObjectId();
  const inactiveAId = new Types.ObjectId();
  const adminBId = new Types.ObjectId();
  const assocBId = new Types.ObjectId();
  const saId = new Types.ObjectId();
  const defaultRoleId = new Types.ObjectId('000000000000000000000001');

  const userRows: StoredRow[] = [
    {
      _id: adminAId,
      firmId: new Types.ObjectId(FIRM_A),
      userType: 'firmAdmin',
      fullName: 'Admin A',
      normalizedEmail: 'admin@fa.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: assocAId,
      firmId: new Types.ObjectId(FIRM_A),
      userType: 'user',
      fullName: 'Associate A',
      normalizedEmail: 'assoc@fa.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: staffAId,
      firmId: new Types.ObjectId(FIRM_A),
      userType: 'staff',
      fullName: 'Clerk A',
      normalizedEmail: 'clerk@fa.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: inactiveAId,
      firmId: new Types.ObjectId(FIRM_A),
      userType: 'user',
      fullName: 'Inactive A',
      normalizedEmail: 'inactive@fa.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'inactive',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: adminBId,
      firmId: new Types.ObjectId(FIRM_B),
      userType: 'firmAdmin',
      fullName: 'Admin B',
      normalizedEmail: 'admin@fb.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: assocBId,
      firmId: new Types.ObjectId(FIRM_B),
      userType: 'user',
      fullName: 'Associate B',
      normalizedEmail: 'assoc@fb.in',
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
  ];

  const assignmentRows: StoredRow[] = [];
  const sessions = new Map<string, AuthSessionRecord>();
  const auditEvents: AuditEventRecord[] = [];
  const admins = new Map<string, PlatformAdminAuthRecord>([
    [
      saId.toHexString(),
      {
        id: saId.toHexString(),
        adminName: 'Root SA',
        normalizedEmail: 'sa@platform.in',
        passwordHash: pwHash,
        mfaEnabled: true,
        status: 'active',
        authzVersion: 1,
        mustResetPassword: false,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        inviteTokenHash: null,
        inviteTokenExpiresAt: null,
        lastLoginAt: null,
      },
    ],
  ]);

  const firmProjects = new Map<string, Set<string>>([
    [FIRM_A, new Set([PROJECT_A1, PROJECT_A2])],
    [FIRM_B, new Set([PROJECT_B1])],
  ]);

  const toAuthUser = (row: StoredRow): FirmUserAuthRecord => ({
    id: row._id.toHexString(),
    firmId: row.firmId.toHexString(),
    userType: row.userType as UserType,
    fullName: row.fullName as string,
    normalizedEmail: (row.normalizedEmail as string | null) ?? null,
    normalizedMobile: null,
    passwordHash: row.passwordHash as string,
    roleTemplateId: (row.roleTemplateId as Types.ObjectId).toHexString(),
    status: row.status as AccountStatus,
    authzVersion: row.authzVersion as number,
    mustResetPassword: false,
    failedLoginAttempts: 0,
    lockoutUntil: null,
    resetTokenHash: null,
    resetTokenExpiresAt: null,
    inviteTokenHash: null,
    inviteTokenExpiresAt: null,
    lastLoginAt: null,
  });

  const assignmentModelStub = {
    collection: { name: COLLECTIONS.PROJECT_ASSIGNMENTS },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = assignmentRows.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() =>
        assignmentRows.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r })),
      ),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => assignmentRows.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = assignmentRows.find((r) => matchesFilter(r, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      return docs.map((input) => {
        const row: StoredRow = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          createdAt: clock,
          updatedAt: clock,
        };
        assignmentRows.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = assignmentRows.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        Object.assign(hit, update.$set ?? {}, { updatedAt: clock });
        return { ...hit };
      }),
  };

  const assignmentRepo = createProjectAssignmentRepository(
    assignmentModelStub as unknown as Model<ProjectAssignmentDocument>,
  );

  const userPort: AssignmentUserPort = {
    async findUserById(firmId, userId) {
      const u = userRows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === firmId,
      );
      if (!u) return null;
      return {
        id: u._id.toHexString(),
        firmId: u.firmId.toHexString(),
        userType: u.userType as UserType,
        status: u.status as AccountStatus,
        fullName: u.fullName as string,
        authzVersion: u.authzVersion as number,
      };
    },
    async syncAssignedProjectsCacheAndBumpAuthz(firmId, userId, activeProjectIds) {
      const u = userRows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === firmId,
      );
      if (!u) return null;
      const uniqueIds = [...new Set(activeProjectIds)];
      u.assignedProjectIdsCache = uniqueIds;
      u.authzVersion = (u.authzVersion as number) + 1;
      return {
        assignedProjectIdsCache: uniqueIds,
        authzVersion: u.authzVersion as number,
      };
    },
  };

  const projectVerifier: AssignmentProjectVerifierPort = {
    async verifyProjectInFirm(firmId, projectId) {
      return firmProjects.get(firmId)?.has(projectId) ?? false;
    },
  };

  const identityStore: AuthIdentityStore = {
    async findFirmByCode(code) {
      for (const f of firms.values()) if (f.firmCode === code) return f;
      return null;
    },
    async findFirmById(id) {
      return firms.get(id) ?? null;
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      const hit = userRows.find(
        (u) =>
          u.firmId.toHexString() === firmId &&
          identifier.kind === 'email' &&
          u.normalizedEmail === identifier.normalized,
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findFirmUserById(firmId, userId) {
      const hit = userRows.find(
        (u) => u._id.toHexString() === userId && u.firmId.toHexString() === firmId,
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findFirmUserByResetTokenHash() {
      return null;
    },
    async findFirmUserByInviteTokenHash() {
      return null;
    },
    async findPlatformAdminByEmail(email) {
      for (const a of admins.values()) if (a.normalizedEmail === email) return a;
      return null;
    },
    async findPlatformAdminById(id) {
      return admins.get(id) ?? null;
    },
    async findPlatformAdminByResetTokenHash() {
      return null;
    },
    async findPlatformAdminByInviteTokenHash() {
      return null;
    },
    async recordFailedAttempt() {},
    async recordSuccessfulLogin() {},
    async setResetToken() {},
    async setInviteToken() {},
    async consumeResetTokenAndUpdatePassword() {
      return false;
    },
    async consumeInviteTokenAndActivate() {
      return false;
    },
    async updatePassword() {},
  };

  const sessionStore: AuthSessionStore = {
    async createSession(input) {
      const rec: AuthSessionRecord = {
        ...input,
        revokedAt: null,
        revocationReason: null,
        rotatedToSessionId: null,
        createdAt: clock,
      };
      sessions.set(rec.id, rec);
      return rec;
    },
    async findSessionById(id) {
      return sessions.get(id) ?? null;
    },
    async listActiveSessionsForActor(actorType, actorId, firmId) {
      return [...sessions.values()].filter(
        (s) =>
          s.actorType === actorType &&
          s.actorId === actorId &&
          s.firmId === firmId &&
          s.revokedAt === null,
      );
    },
    async revokeSession() {
      return true;
    },
    async revokeSessionFamily() {
      return 0;
    },
    async revokeAllActiveSessionsForActor() {
      return 0;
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

  const auditService = createAuditEventService(auditStore, () => clock);
  const projectAssignmentService = createProjectAssignmentService({
    store: { repository: assignmentRepo },
    userPort,
    projectVerifier,
    auditService,
    now: () => clock,
  });
  const credentialsService = createAuthCredentialsService({
    store: identityStore,
    bcryptRounds: 4,
    now: () => clock,
  });
  const sessionService = createAuthSessionService({
    sessionStore,
    identityStore,
    jwtConfig: JWT_CONFIG,
    now: () => clock,
  });
  const verifyLivePrincipal = sessionService.createLivePrincipalVerifier();

  const app = createApp({
    logger: createLogger({ enabled: false }),
    enableOpenApiDocs: true,
    rateLimit: { enabled: false },
    auth: {
      credentialsService,
      sessionService,
      jwtConfig: JWT_CONFIG,
      cookiePolicy: { secure: false, sameSite: 'lax', apiPrefix: '/api/v1' },
      rateLimit: { enabled: false },
    },
    projectAssignments: {
      projectAssignmentService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
  });

  return {
    app,
    userRows,
    auditEvents,
    adminAId: adminAId.toHexString(),
    assocAId: assocAId.toHexString(),
    staffAId: staffAId.toHexString(),
    inactiveAId: inactiveAId.toHexString(),
    assocBId: assocBId.toHexString(),
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('/api/v1/project-assignments integration suite (018.1)', () => {
  it('enforces assign/update/unassign/re-assign history, authzVersion token invalidation, RBAC, tenant isolation, OpenAPI, and OOS-16', async () => {
    const h = await buildHarness();

    const loginFirm = (firmCode: string, email: string) =>
      request(h.app)
        .post('/api/v1/auth/firm/login')
        .send({ firmCode, identifier: email, password: PW });

    const [admA, assocA, staffA, admB, sa] = await Promise.all([
      loginFirm('FA', 'admin@fa.in'),
      loginFirm('FA', 'assoc@fa.in'),
      loginFirm('FA', 'clerk@fa.in'),
      loginFirm('FB', 'admin@fb.in'),
      request(h.app)
        .post('/api/v1/auth/platform/login')
        .send({ email: 'sa@platform.in', password: PW }),
    ]);

    const tokenAdminA = admA.body.data.accessToken as string;
    const tokenAssocA1 = assocA.body.data.accessToken as string;
    const tokenStaffA = staffA.body.data.accessToken as string;
    const tokenAdminB = admB.body.data.accessToken as string;
    const tokenSa = sa.body.data.accessToken as string;

    // 1. Assign Associate A to Project A1 (restrict-only override) and Project A2
    const assignA1Res = await request(h.app)
      .post('/api/v1/project-assignments')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        projectId: PROJECT_A1,
        userId: h.assocAId,
        assignmentRole: 'caseManager',
        permissionsOverride: { EXPENSES: { DELETE: false } },
      });
    expect(assignA1Res.status).toBe(201);
    const assignA1Id = assignA1Res.body.data.assignment.id as string;
    expect(assignA1Res.body.data.assignment.status).toBe('active');
    expect(assignA1Res.body.data.assignment.permissionsOverride).toEqual({
      EXPENSES: { DELETE: false },
    });

    // Stale Associate A token (authzVersion=1) MUST be rejected with 401 after assign bump
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments/me')
          .set('Authorization', `Bearer ${tokenAssocA1}`)
      ).status,
    ).toBe(401);

    const assocALogin2 = await loginFirm('FA', 'assoc@fa.in');
    const tokenAssocA2 = assocALogin2.body.data.accessToken as string;

    // Assign Associate A to Project A2 & Clerk A to Project A1
    const assignA2Res = await request(h.app)
      .post('/api/v1/project-assignments')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ projectId: PROJECT_A2, userId: h.assocAId, assignmentRole: 'associate' });
    expect(assignA2Res.status).toBe(201);

    const assignStaffRes = await request(h.app)
      .post('/api/v1/project-assignments')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ projectId: PROJECT_A1, userId: h.staffAId, assignmentRole: 'clerk' });
    expect(assignStaffRes.status).toBe(201);

    // 2. Update active assignment role & restrict-only override (adds denial -> clears all)
    const patchRes = await request(h.app)
      .patch(`/api/v1/project-assignments/${assignA1Id}`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        assignmentRole: 'associate',
        permissionsOverride: { DRAFTING: { DELETE: false } },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.assignment.assignmentRole).toBe('associate');
    expect(patchRes.body.data.assignment.permissionsOverride).toEqual({
      EXPENSES: { DELETE: false },
      DRAFTING: { DELETE: false },
    });

    // Re-login Associate A after A2 + patch bumps; verify tokenAssocA2 is invalidated
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments/me')
          .set('Authorization', `Bearer ${tokenAssocA2}`)
      ).status,
    ).toBe(401);

    const assocALogin3 = await loginFirm('FA', 'assoc@fa.in');
    const tokenAssocA3 = assocALogin3.body.data.accessToken as string;

    // Self route returns strictly Associate A's own assignments (2 active)
    const myRes = await request(h.app)
      .get('/api/v1/project-assignments/me')
      .set('Authorization', `Bearer ${tokenAssocA3}`);
    expect(myRes.status).toBe(200);
    expect(myRes.body.meta.total).toBe(2);
    expect(
      (myRes.body.data.items as Array<{ userId: string }>).every((i) => i.userId === h.assocAId),
    ).toBe(true);

    // /me rejects foreign userId query param via .strict()
    expect(
      (
        await request(h.app)
          .get(`/api/v1/project-assignments/me?userId=${h.staffAId}`)
          .set('Authorization', `Bearer ${tokenAssocA3}`)
      ).status,
    ).toBe(400);

    // 3. Reject true elevation override, unknown keys, inactive user, firmAdmin, cross-firm refs, tampering
    const elevatedCreate = await request(h.app)
      .post('/api/v1/project-assignments')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        projectId: PROJECT_A2,
        userId: h.staffAId,
        assignmentRole: 'clerk',
        permissionsOverride: { EXPENSES: { APPROVE: true } },
      });
    expect(elevatedCreate.status).toBe(400);
    expect(elevatedCreate.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(JSON.stringify(elevatedCreate.body)).toContain(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({
            projectId: PROJECT_A2,
            userId: h.staffAId,
            permissionsOverride: { UNKNOWN: { VIEW: false } },
          })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ projectId: PROJECT_A1, userId: h.inactiveAId })
      ).status,
    ).toBe(409);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ projectId: PROJECT_A1, userId: h.adminAId })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ projectId: PROJECT_A1, userId: h.assocBId })
      ).status,
    ).toBe(404);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ projectId: PROJECT_B1, userId: h.staffAId })
      ).status,
    ).toBe(404);

    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ projectId: PROJECT_A2, userId: h.staffAId, assignedBy: h.adminAId })
      ).status,
    ).toBe(400);

    // 4. Unassign Associate A from Project A1 -> stale token returns 401; cache drops A1 & keeps A2
    h.advanceClock(60_000);
    const unassignRes = await request(h.app)
      .post(`/api/v1/project-assignments/${assignA1Id}/unassign`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ reason: 'Moved off litigation team' });
    expect(unassignRes.status).toBe(200);
    expect(unassignRes.body.data.assignment.status).toBe('ended');
    expect(unassignRes.body.data.assignment.unassignedBy).toBe(h.adminAId);
    expect(unassignRes.body.data.assignment.unassignReason).toBe('Moved off litigation team');

    const assocRow = h.userRows.find((r) => r._id.toHexString() === h.assocAId)!;
    expect(assocRow.assignedProjectIdsCache).toEqual([PROJECT_A2]);

    // Stale Associate A token rejected immediately (401)
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments/me')
          .set('Authorization', `Bearer ${tokenAssocA3}`)
      ).status,
    ).toBe(401);

    // Double unassign & edit ended row -> 409
    expect(
      (
        await request(h.app)
          .post(`/api/v1/project-assignments/${assignA1Id}/unassign`)
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ reason: 'Duplicate unassign' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/project-assignments/${assignA1Id}`)
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ assignmentRole: 'clerk' })
      ).status,
    ).toBe(409);

    // 5. Re-assign Associate A to Project A1 -> history length === 2
    h.advanceClock(60_000);
    const reassignRes = await request(h.app)
      .post('/api/v1/project-assignments')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ projectId: PROJECT_A1, userId: h.assocAId, assignmentRole: 'caseManager' });
    expect(reassignRes.status).toBe(201);
    expect(reassignRes.body.data.assignment.id).not.toBe(assignA1Id);

    const historyAllRes = await request(h.app)
      .get(
        `/api/v1/project-assignments?projectId=${PROJECT_A1}&userId=${h.assocAId}&status=all&sortBy=assignedAt&sortOrder=desc`,
      )
      .set('Authorization', `Bearer ${tokenAdminA}`);
    expect(historyAllRes.status).toBe(200);
    expect(historyAllRes.body.meta.total).toBe(2);

    const historyEndedRes = await request(h.app)
      .get(`/api/v1/project-assignments?projectId=${PROJECT_A1}&userId=${h.assocAId}&status=ended`)
      .set('Authorization', `Bearer ${tokenAdminA}`);
    expect(historyEndedRes.status).toBe(200);
    expect(historyEndedRes.body.meta.total).toBe(1);

    // 6. RBAC, platform isolation, cross-firm neutral 404, spoofed tenant headers (403), zero DELETE route
    // Clerk A's initial token was also invalidated by the assignment authzVersion bump (401)
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments/me')
          .set('Authorization', `Bearer ${tokenStaffA}`)
      ).status,
    ).toBe(401);

    const [assocLatest, staffLatest] = await Promise.all([
      loginFirm('FA', 'assoc@fa.in'),
      loginFirm('FA', 'clerk@fa.in'),
    ]);
    const tokenAssocLatest = assocLatest.body.data.accessToken as string;
    const tokenStaffLatest = staffLatest.body.data.accessToken as string;

    for (const blockedToken of [tokenAssocLatest, tokenStaffLatest, tokenSa]) {
      expect(
        (
          await request(h.app)
            .get('/api/v1/project-assignments')
            .set('Authorization', `Bearer ${blockedToken}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(h.app)
            .post('/api/v1/project-assignments')
            .set('Authorization', `Bearer ${blockedToken}`)
            .send({ projectId: PROJECT_A2, userId: h.staffAId })
        ).status,
      ).toBe(403);
    }

    // platformAdmin blocked on /me as well
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments/me')
          .set('Authorization', `Bearer ${tokenSa}`)
      ).status,
    ).toBe(403);

    // Firm Admin B cross-firm ID probe -> neutral 404
    expect(
      (
        await request(h.app)
          .get(`/api/v1/project-assignments/${assignA1Id}`)
          .set('Authorization', `Bearer ${tokenAdminB}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/project-assignments/${assignA1Id}`)
          .set('Authorization', `Bearer ${tokenAdminB}`)
          .send({ assignmentRole: 'clerk' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .post(`/api/v1/project-assignments/${assignA1Id}/unassign`)
          .set('Authorization', `Bearer ${tokenAdminB}`)
          .send({ reason: 'Cross firm probe' })
      ).status,
    ).toBe(404);

    // Spoofed tenant header / body -> 403
    expect(
      (
        await request(h.app)
          .get('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .set('X-Firm-Id', FIRM_B)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .post('/api/v1/project-assignments')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ firmId: FIRM_B, projectId: PROJECT_A2, userId: h.staffAId })
      ).status,
    ).toBe(403);

    // Zero hard-delete DELETE route
    expect(
      (
        await request(h.app)
          .delete(`/api/v1/project-assignments/${assignA1Id}`)
          .set('Authorization', `Bearer ${tokenAdminA}`)
      ).status,
    ).toBe(404);

    // 7. OpenAPI 3.1 parity check
    const openApiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openApiRes.status).toBe(200);
    const paths = openApiRes.body.paths as Record<string, unknown>;
    expect(paths['/api/v1/project-assignments']).toBeDefined();
    expect(paths['/api/v1/project-assignments/me']).toBeDefined();
    expect(paths['/api/v1/project-assignments/{id}']).toBeDefined();
    expect(paths['/api/v1/project-assignments/{id}/unassign']).toBeDefined();

    // 8. Zero IP/device tracking in responses & audit events (OOS-16)
    expect(JSON.stringify(assignA1Res.body)).not.toMatch(/ipAddress|userAgent|deviceId/i);
    expect(JSON.stringify(historyAllRes.body)).not.toMatch(/ipAddress|userAgent|deviceId/i);
    expect(JSON.stringify(h.auditEvents)).not.toMatch(/ipAddress|userAgent|deviceId/i);
    expect(h.auditEvents.length).toBeGreaterThanOrEqual(5);
  });
});
