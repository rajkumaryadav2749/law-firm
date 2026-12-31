import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { createEmptyPermissionMatrix } from '@/constants/permissions.js';
import type { RoleTemplateDocument } from '@/models/access/roleTemplate.model.js';
import type { UserDocument } from '@/models/access/user.model.js';
import { createRoleTemplateRepository } from '@/repositories/roleTemplate.repository.js';
import { createUserRepository, toFirmUserDto } from '@/repositories/user.repository.js';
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
  createRoleTemplateService,
  type RoleTemplateUserLinkPort,
} from '@/services/roleTemplate.service.js';
import { createUserService, type UserLifecycleStore } from '@/services/user.service.js';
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

const FIRM_A = '65fb00000000000000000001';
const FIRM_B = '65fb00000000000000000002';
const PW = 'Strong#Role2026!';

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
  if (cond instanceof RegExp) return typeof value === 'string' && cond.test(value);
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const obj = cond as Record<string, unknown>;
    if ('$ne' in obj) {
      const target = obj.$ne;
      if (target instanceof Types.ObjectId && value instanceof Types.ObjectId) {
        return value.toHexString() !== target.toHexString();
      }
      return value !== target;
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
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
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
  const clock = new Date('2026-12-31T10:00:00.000Z');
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
  const adminBId = new Types.ObjectId();
  const saId = new Types.ObjectId();
  const defaultRoleId = new Types.ObjectId('000000000000000000000001');

  const userRows: StoredRow[] = [
    {
      _id: adminAId,
      firmId: new Types.ObjectId(FIRM_A),
      userType: 'firmAdmin',
      fullName: 'Admin A',
      email: 'admin@fa.in',
      normalizedEmail: 'admin@fa.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      permissionOverrides: {},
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
      email: 'assoc@fa.in',
      normalizedEmail: 'assoc@fa.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      permissionOverrides: {},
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
      email: 'clerk@fa.in',
      normalizedEmail: 'clerk@fa.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      permissionOverrides: {},
      status: 'active',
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
      email: 'admin@fb.in',
      normalizedEmail: 'admin@fb.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: pwHash,
      roleTemplateId: defaultRoleId,
      permissionOverrides: {},
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      createdAt: clock,
      updatedAt: clock,
    },
  ];

  const tplRows: StoredRow[] = [];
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

  const toAuthUser = (row: StoredRow): FirmUserAuthRecord => ({
    id: row._id.toHexString(),
    firmId: row.firmId.toHexString(),
    userType: row.userType as 'firmAdmin' | 'user' | 'staff',
    fullName: row.fullName as string,
    normalizedEmail: (row.normalizedEmail as string | null) ?? null,
    normalizedMobile: (row.normalizedMobile as string | null) ?? null,
    passwordHash: row.passwordHash as string,
    roleTemplateId: (row.roleTemplateId as Types.ObjectId).toHexString(),
    status: row.status as 'invited' | 'active' | 'inactive' | 'locked',
    authzVersion: row.authzVersion as number,
    mustResetPassword: Boolean(row.mustResetPassword),
    failedLoginAttempts: 0,
    lockoutUntil: null,
    resetTokenHash: null,
    resetTokenExpiresAt: null,
    inviteTokenHash: null,
    inviteTokenExpiresAt: null,
    lastLoginAt: null,
  });

  const makeModelStub = (collectionName: string, store: StoredRow[]) => ({
    collection: { name: collectionName },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => store.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r }))),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => store.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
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
        store.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        Object.assign(hit, update.$set ?? {}, { updatedAt: clock });
        return { ...hit };
      }),
  });

  const tplRepo = createRoleTemplateRepository(
    makeModelStub(COLLECTIONS.ROLE_TEMPLATES, tplRows) as unknown as Model<RoleTemplateDocument>,
  );
  const userRepo = createUserRepository(
    makeModelStub(COLLECTIONS.USERS, userRows) as unknown as Model<UserDocument>,
  );

  const userLinks: RoleTemplateUserLinkPort = {
    async countAssignedUsers(firmId, roleTemplateId) {
      return userRows.filter(
        (u) =>
          u.firmId.toHexString() === firmId &&
          (u.roleTemplateId as Types.ObjectId).toHexString() === roleTemplateId &&
          ['active', 'invited', 'locked'].includes(u.status as string),
      ).length;
    },
    async bumpAuthzVersionForTemplateUsers(firmId, roleTemplateId) {
      let count = 0;
      for (const u of userRows) {
        if (
          u.firmId.toHexString() === firmId &&
          (u.roleTemplateId as Types.ObjectId).toHexString() === roleTemplateId
        ) {
          u.authzVersion = (u.authzVersion as number) + 1;
          count += 1;
        }
      }
      return count;
    },
    async findUserAuthzSnapshot(firmId, userId) {
      const u = userRows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === firmId,
      );
      if (!u) return null;
      return {
        id: u._id.toHexString(),
        firmId: u.firmId.toHexString(),
        userType: u.userType as 'firmAdmin' | 'user' | 'staff',
        fullName: u.fullName as string,
        status: u.status as 'invited' | 'active' | 'inactive' | 'locked',
        roleTemplateId: (u.roleTemplateId as Types.ObjectId).toHexString(),
        permissionOverrides: (u.permissionOverrides ?? {}) as Record<
          string,
          Record<string, boolean>
        >,
        fieldVisibility: u.fieldVisibility as
          | {
              canViewInternalSynopsis: boolean;
              canViewBillingTotals: boolean;
              canViewProjectProfitLoss: boolean;
              canViewCounselFees: boolean;
              canViewTaxAndBankDetails: boolean;
              canViewAuditDiffs: boolean;
            }
          | undefined,
        authzVersion: u.authzVersion as number,
      };
    },
    async updateUserRoleAndOverrides(firmId, userId, patch) {
      const u = userRows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === firmId,
      );
      if (!u) return null;
      u.roleTemplateId = new Types.ObjectId(patch.roleTemplateId);
      u.permissionOverrides = patch.permissionOverrides;
      if (patch.fieldVisibility !== undefined) {
        u.fieldVisibility = patch.fieldVisibility;
      }
      u.authzVersion = patch.nextAuthzVersion;
      return {
        id: u._id.toHexString(),
        firmId: u.firmId.toHexString(),
        userType: u.userType as 'firmAdmin' | 'user' | 'staff',
        fullName: u.fullName as string,
        status: u.status as 'invited' | 'active' | 'inactive' | 'locked',
        roleTemplateId: patch.roleTemplateId,
        permissionOverrides: patch.permissionOverrides,
        fieldVisibility: u.fieldVisibility as
          | {
              canViewInternalSynopsis: boolean;
              canViewBillingTotals: boolean;
              canViewProjectProfitLoss: boolean;
              canViewCounselFees: boolean;
              canViewTaxAndBankDetails: boolean;
              canViewAuditDiffs: boolean;
            }
          | undefined,
        authzVersion: patch.nextAuthzVersion,
      };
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
  const roleTemplateService = createRoleTemplateService({
    store: { repository: tplRepo },
    userLinks,
    auditService,
  });
  const userLifecycleStore: UserLifecycleStore = {
    repository: userRepo,
    async getAuthMeta() {
      return null;
    },
    async setInviteToken() {},
    async setResetTokenAndForceReset() {},
    async clearTokensAndLockout() {},
    async clearLockoutCounters() {},
    async findFirmForProvisioning() {
      return null;
    },
    async createFirmAdminForPlatform(_firmId, input) {
      return toFirmUserDto({
        ...input,
        _id: new Types.ObjectId(),
        firmId: new Types.ObjectId(_firmId),
        createdAt: clock,
        updatedAt: clock,
      });
    },
  };
  const userService = createUserService({ store: userLifecycleStore, auditService });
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
    roleTemplates: {
      roleTemplateService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
    users: {
      userService,
      roleTemplateService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
  });

  return {
    app,
    assocAId: assocAId.toHexString(),
    staffAId: staffAId.toHexString(),
    auditEvents,
  };
}

describe('/api/v1/role-templates & /api/v1/users/{me|id}/permissions integration suite (017.2)', () => {
  it('supports seeding, CRUD, single-template assignment, deny-wins overrides, authzVersion bump, isolation, and OpenAPI parity', async () => {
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
    const tokenAssocA = assocA.body.data.accessToken as string;
    const tokenStaffA = staffA.body.data.accessToken as string;
    const tokenAdminB = admB.body.data.accessToken as string;
    const tokenSa = sa.body.data.accessToken as string;

    // 1. Firm Admin A seeds 5 D-05 defaults
    const seedRes = await request(h.app)
      .post('/api/v1/role-templates/seed-defaults')
      .set('Authorization', `Bearer ${tokenAdminA}`);
    expect(seedRes.status).toBe(200);
    expect(seedRes.body.data.created).toHaveLength(5);

    const listRes = await request(h.app)
      .get('/api/v1/role-templates?isActive=true')
      .set('Authorization', `Bearer ${tokenAdminA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta.total).toBe(5);
    const senior = (listRes.body.data.items as Array<{ id: string; name: string }>).find(
      (t) => t.name === 'Senior Associate',
    )!;
    const clerk = (listRes.body.data.items as Array<{ id: string; name: string }>).find(
      (t) => t.name === 'Court Clerk',
    )!;

    // 2. Reject N/A: true on create (400)
    const badMatrix = createEmptyPermissionMatrix();
    badMatrix.REPORTS_LEDGERS.ADD = true;
    const badCreate = await request(h.app)
      .post('/api/v1/role-templates')
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ name: 'Bad Template', permissions: badMatrix });
    expect(badCreate.status).toBe(400);

    // 3. Create custom template + assign single template + deny/allow overrides (RBAC-001, RBAC-002)
    const multiTplAttempt = await request(h.app)
      .patch(`/api/v1/users/${h.assocAId}/permissions`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ roleTemplateIds: [senior.id] });
    expect(multiTplAttempt.status).toBe(400);
    expect(multiTplAttempt.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const assignRes = await request(h.app)
      .patch(`/api/v1/users/${h.assocAId}/permissions`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        roleTemplateId: senior.id,
        permissionOverrides: { EXPENSES: { ADD: false }, DRAFTING: { DELETE: true } },
      });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.authzVersion).toBe(2);
    expect(assignRes.body.data.effectivePermissions.EXPENSES.ADD).toBe(false);
    expect(assignRes.body.data.resolvedMatrix.EXPENSES.ADD.source).toBe('userDenyOverride');
    expect(assignRes.body.data.effectivePermissions.DRAFTING.DELETE).toBe(true);
    expect(assignRes.body.data.resolvedMatrix.DRAFTING.DELETE.source).toBe('userAllowOverride');

    // Associate token's old authzVersion=1 is now stale -> 401; fresh login sees updated /users/me/permissions
    const staleMe = await request(h.app)
      .get('/api/v1/users/me/permissions')
      .set('Authorization', `Bearer ${tokenAssocA}`);
    expect(staleMe.status).toBe(401);

    const assocFresh = await loginFirm('FA', 'assoc@fa.in');
    const freshAssocToken = assocFresh.body.data.accessToken as string;
    const selfPerms = await request(h.app)
      .get('/api/v1/users/me/permissions')
      .set('Authorization', `Bearer ${freshAssocToken}`);
    expect(selfPerms.status).toBe(200);
    expect(selfPerms.body.data.effectivePermissions.EXPENSES.ADD).toBe(false);

    // 4. Reject N/A: true override and staff PAYMENT_PAY: true override
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/users/${h.assocAId}/permissions`)
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({ permissionOverrides: { DOCUMENTS: { APPROVE: true } } })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/users/${h.staffAId}/permissions`)
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .send({
            roleTemplateId: clerk.id,
            permissionOverrides: { PAYMENT_PAY: { ADD: true } },
          })
      ).status,
    ).toBe(403);

    // 5. Updating assigned template bumps authzVersion on assigned users
    const updatedTplRes = await request(h.app)
      .patch(`/api/v1/role-templates/${senior.id}`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        permissions: {
          ...assignRes.body.data.roleTemplate.permissions,
          CLIENT_MASTER: {
            ...assignRes.body.data.roleTemplate.permissions.CLIENT_MASTER,
            EDIT: true,
          },
        },
      });
    expect(updatedTplRes.status).toBe(200);
    expect(updatedTplRes.body.data.affectedUsersCount).toBe(1);

    // Editing the assigned template immediately invalidates assocA's stale token (authzVersion bumped -> 401)
    expect(
      (
        await request(h.app)
          .get('/api/v1/users/me/permissions')
          .set('Authorization', `Bearer ${freshAssocToken}`)
      ).status,
    ).toBe(401);
    const assocAfterTplEdit = await loginFirm('FA', 'assoc@fa.in');
    const latestAssocToken = assocAfterTplEdit.body.data.accessToken as string;

    // 6. Cross-firm isolation (neutral 404), non-admin/SA blocks (403), spoof block (403)
    expect(
      (
        await request(h.app)
          .get(`/api/v1/role-templates/${senior.id}`)
          .set('Authorization', `Bearer ${tokenAdminB}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/users/${h.assocAId}/permissions`)
          .set('Authorization', `Bearer ${tokenAdminB}`)
          .send({ roleTemplateId: senior.id })
      ).status,
    ).toBe(404);

    for (const blockedToken of [latestAssocToken, tokenStaffA, tokenSa]) {
      expect(
        (
          await request(h.app)
            .get('/api/v1/role-templates')
            .set('Authorization', `Bearer ${blockedToken}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(h.app)
            .patch(`/api/v1/users/${h.assocAId}/permissions`)
            .set('Authorization', `Bearer ${blockedToken}`)
            .send({ resetOverrides: true })
        ).status,
      ).toBe(403);
    }

    expect(
      (
        await request(h.app)
          .get('/api/v1/role-templates')
          .set('Authorization', `Bearer ${tokenAdminA}`)
          .set('X-Firm-Id', FIRM_B)
      ).status,
    ).toBe(403);

    // 6b. Update sensitive fieldVisibility flags, verify authzVersion bump & GET /me + /:id + reset (RBAC-007)
    const fvPatch = await request(h.app)
      .patch(`/api/v1/users/${h.assocAId}/permissions`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({
        fieldVisibility: {
          canViewInternalSynopsis: true,
          canViewBillingTotals: true,
          canViewCounselFees: false,
        },
      });
    expect(fvPatch.status).toBe(200);
    expect(fvPatch.body.data.fieldVisibility.canViewInternalSynopsis).toBe(true);
    expect(fvPatch.body.data.effectiveFieldVisibility.canViewBillingTotals).toBe(true);
    expect(fvPatch.body.data.effectiveFieldVisibility.canViewCounselFees).toBe(false);
    expect(fvPatch.body.data.effectiveFieldVisibility.canViewAuditDiffs).toBe(false);
    const versionAfterFv = fvPatch.body.data.authzVersion as number;

    const adminGetPerms = await request(h.app)
      .get(`/api/v1/users/${h.assocAId}/permissions`)
      .set('Authorization', `Bearer ${tokenAdminA}`);
    expect(adminGetPerms.status).toBe(200);
    expect(adminGetPerms.body.data.fieldVisibility.canViewBillingTotals).toBe(true);
    expect(adminGetPerms.body.data.effectiveFieldVisibility.canViewInternalSynopsis).toBe(true);

    // Stale token rejected after fieldVisibility authzVersion bump
    expect(
      (
        await request(h.app)
          .get('/api/v1/users/me/permissions')
          .set('Authorization', `Bearer ${latestAssocToken}`)
      ).status,
    ).toBe(401);

    const assocReLogin = await loginFirm('FA', 'assoc@fa.in');
    const latestAssocToken2 = assocReLogin.body.data.accessToken as string;
    const selfAfterFv = await request(h.app)
      .get('/api/v1/users/me/permissions')
      .set('Authorization', `Bearer ${latestAssocToken2}`);
    expect(selfAfterFv.status).toBe(200);
    expect(selfAfterFv.body.data.fieldVisibility.canViewBillingTotals).toBe(true);
    expect(selfAfterFv.body.data.effectiveFieldVisibility.canViewBillingTotals).toBe(true);

    // Reset fieldVisibility to template defaults bumps authzVersion again
    const fvResetRes = await request(h.app)
      .patch(`/api/v1/users/${h.assocAId}/permissions`)
      .set('Authorization', `Bearer ${tokenAdminA}`)
      .send({ resetFieldVisibilityToTemplate: true });
    expect(fvResetRes.status).toBe(200);
    expect(fvResetRes.body.data.authzVersion).toBe(versionAfterFv + 1);
    expect(fvResetRes.body.data.effectiveFieldVisibility.canViewBillingTotals).toBe(false);
    expect(fvResetRes.body.data.effectiveFieldVisibility.canViewInternalSynopsis).toBe(true);

    // 7. OpenAPI 3.1 parity & OOS-16 audit check
    const openApiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openApiRes.status).toBe(200);
    const paths = openApiRes.body.paths as Record<string, unknown>;
    for (const expectedPath of [
      '/api/v1/role-templates',
      '/api/v1/role-templates/seed-defaults',
      '/api/v1/role-templates/{id}',
      '/api/v1/role-templates/{id}/activate',
      '/api/v1/role-templates/{id}/deactivate',
      '/api/v1/users/me/permissions',
      '/api/v1/users/{id}/permissions',
    ]) {
      expect(paths[expectedPath]).toBeDefined();
    }

    for (const ev of h.auditEvents) {
      expect(JSON.stringify(ev).toLowerCase()).not.toMatch(/ipaddress|useragent|deviceid/);
    }
  });
});
