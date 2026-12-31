import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import type { UserDocument } from '@/models/access/user.model.js';
import { createDefaultPlatformPermissions } from '@/models/platform/platformAdmin.model.js';
import { createUserRepository, toFirmUserDto } from '@/repositories/user.repository.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import {
  type AuthIdentityStore,
  type AuthTokenDeliveryPayload,
  type AuthTokenDeliveryPort,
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
  createPlatformFirmService,
  type FirmGovernanceAuditReader,
  PLATFORM_FIRM_AUDIT_TARGET_TYPE,
  type PlatformFirmDto,
  type PlatformFirmStore,
} from '@/services/platformFirm.service.js';
import {
  createUserService,
  DEFAULT_ROLE_TEMPLATE_IDS,
  type UserLifecycleStore,
} from '@/services/user.service.js';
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

const SA_ID = '65f900000000000000000901';
const SA_PW = 'Super@Admin2026';
const STRONG_PW = 'Strong@User2026';
const NEW_PW = 'Rotated@User2027';

const LEAK_KEYS = new Set([
  'passwordhash',
  'invitetokenhash',
  'resettokenhash',
  'ip',
  'ipaddress',
  'useragent',
  'deviceid',
]);

function findLeaks(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(findLeaks);
  const hits: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (LEAK_KEYS.has(k.toLowerCase())) hits.push(k);
    hits.push(...findLeaks(v));
  }
  return hits;
}

type StoredUserRow = Record<string, unknown> & {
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

function matchesFilter(doc: StoredUserRow, filter: Record<string, unknown>): boolean {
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

async function buildUsersApiHarness() {
  const clock = new Date('2026-12-31T08:00:00.000Z');
  const saHash = await hashPassword(SA_PW, 4);

  const firms = new Map<string, PlatformFirmDto>();
  const users: StoredUserRow[] = [];
  const sessions = new Map<string, AuthSessionRecord>();
  const auditEvents: AuditEventRecord[] = [];
  const deliveredInvites: AuthTokenDeliveryPayload[] = [];
  const deliveredResets: AuthTokenDeliveryPayload[] = [];

  const admins = new Map<string, PlatformAdminAuthRecord>([
    [
      SA_ID,
      {
        id: SA_ID,
        adminName: 'Root SA',
        normalizedEmail: 'root@platform.example',
        passwordHash: saHash,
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

  const toAuthUser = (row: StoredUserRow): FirmUserAuthRecord => ({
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
    mustResetPassword: row.mustResetPassword as boolean,
    failedLoginAttempts: (row.failedLoginAttempts as number) ?? 0,
    lockoutUntil: (row.lockoutUntil as Date | null) ?? null,
    resetTokenHash: (row.resetTokenHash as string | null) ?? null,
    resetTokenExpiresAt: (row.resetTokenExpiresAt as Date | null) ?? null,
    inviteTokenHash: (row.inviteTokenHash as string | null) ?? null,
    inviteTokenExpiresAt: (row.inviteTokenExpiresAt as Date | null) ?? null,
    lastLoginAt: (row.lastLoginAt as Date | null) ?? null,
  });

  const checkUnique = (candidate: StoredUserRow, excludeId?: Types.ObjectId) => {
    for (const r of users) {
      if (excludeId && r._id.toHexString() === excludeId.toHexString()) continue;
      if (r.firmId.toHexString() !== candidate.firmId.toHexString()) continue;
      if (
        typeof candidate.normalizedEmail === 'string' &&
        r.normalizedEmail === candidate.normalizedEmail
      ) {
        const err = new Error('E11000') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      if (
        typeof candidate.normalizedMobile === 'string' &&
        r.normalizedMobile === candidate.normalizedMobile
      ) {
        const err = new Error('E11000') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
    }
  };

  const makeChain = (execFn: () => unknown) => {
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
  };

  const userModelStub = {
    collection: { name: COLLECTIONS.USERS },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = users.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => users.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r }))),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => users.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = users.find((r) => matchesFilter(r, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      return docs.map((input) => {
        const row: StoredUserRow = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          lastLoginAt: null,
          createdAt: clock,
          updatedAt: clock,
        };
        checkUnique(row);
        users.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = users.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        const next: StoredUserRow = {
          ...hit,
          ...(update.$set ?? {}),
          updatedAt: new Date(clock.getTime() + 1000),
        };
        checkUnique(next, hit._id);
        Object.assign(hit, next);
        return { ...hit };
      }),
  } as unknown as Model<UserDocument>;

  const repository = createUserRepository(userModelStub);

  const userLifecycleStore: UserLifecycleStore = {
    repository,
    async getAuthMeta(ctx, userId) {
      const hit = users.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (!hit) return null;
      return {
        id: hit._id.toHexString(),
        firmId: hit.firmId.toHexString(),
        userType: hit.userType as 'firmAdmin' | 'user' | 'staff',
        status: hit.status as 'invited' | 'active' | 'inactive' | 'locked',
        authzVersion: hit.authzVersion as number,
        hasPendingInviteToken:
          typeof hit.inviteTokenHash === 'string' && hit.inviteTokenHash.length > 0,
        email: (hit.email as string | null) ?? null,
        mobile: (hit.mobile as string | null) ?? null,
      };
    },
    async setInviteToken(ctx, userId, tokenHash, expiresAt) {
      const hit = users.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.inviteTokenHash = tokenHash;
        hit.inviteTokenExpiresAt = expiresAt;
      }
    },
    async setResetTokenAndForceReset(ctx, userId, tokenHash, expiresAt, nextAuthzVersion) {
      const hit = users.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.resetTokenHash = tokenHash;
        hit.resetTokenExpiresAt = expiresAt;
        hit.mustResetPassword = true;
        hit.authzVersion = nextAuthzVersion;
      }
    },
    async clearTokensAndLockout(ctx, userId) {
      const hit = users.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.inviteTokenHash = null;
        hit.inviteTokenExpiresAt = null;
        hit.resetTokenHash = null;
        hit.resetTokenExpiresAt = null;
        hit.failedLoginAttempts = 0;
        hit.lockoutUntil = null;
      }
    },
    async clearLockoutCounters(ctx, userId) {
      const hit = users.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.failedLoginAttempts = 0;
        hit.lockoutUntil = null;
      }
    },
    async findFirmForProvisioning(firmId) {
      const f = firms.get(firmId);
      return f ? { id: f.id, firmCode: f.firmCode, status: f.status } : null;
    },
    async createFirmAdminForPlatform(firmId, input) {
      const row: StoredUserRow = {
        _id: new Types.ObjectId(),
        firmId: new Types.ObjectId(firmId),
        userType: 'firmAdmin',
        fullName: input.fullName,
        email: input.email,
        normalizedEmail: input.normalizedEmail,
        mobile: input.mobile,
        normalizedMobile: input.normalizedMobile,
        passwordHash: input.passwordHash,
        roleTemplateId: new Types.ObjectId(input.roleTemplateId),
        status: input.status,
        mustResetPassword: input.mustResetPassword,
        authzVersion: 1,
        assignedProjectIdsCache: [],
        inviteTokenHash: input.inviteTokenHash,
        inviteTokenExpiresAt: input.inviteTokenExpiresAt,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        lastLoginAt: null,
        createdAt: clock,
        updatedAt: clock,
      };
      checkUnique(row);
      users.push(row);
      return toFirmUserDto(row);
    },
  };

  const identityStore: AuthIdentityStore = {
    async findFirmByCode(code) {
      for (const f of firms.values()) {
        if (f.firmCode === code) {
          return {
            id: f.id,
            firmCode: f.firmCode,
            shortCode: f.shortCode,
            displayName: f.displayName,
            status: f.status,
          };
        }
      }
      return null;
    },
    async findFirmById(id) {
      const f = firms.get(id);
      return f
        ? {
            id: f.id,
            firmCode: f.firmCode,
            shortCode: f.shortCode,
            displayName: f.displayName,
            status: f.status,
          }
        : null;
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      const hit = users.find(
        (u) =>
          u.firmId.toHexString() === firmId &&
          (identifier.kind === 'email'
            ? u.normalizedEmail === identifier.normalized
            : u.normalizedMobile === identifier.normalized),
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findFirmUserById(firmId, userId) {
      const hit = users.find(
        (u) => u._id.toHexString() === userId && u.firmId.toHexString() === firmId,
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findFirmUserByResetTokenHash(firmId, tokenHash, now) {
      const hit = users.find(
        (u) =>
          u.firmId.toHexString() === firmId &&
          u.resetTokenHash === tokenHash &&
          u.resetTokenExpiresAt instanceof Date &&
          u.resetTokenExpiresAt.getTime() > now.getTime(),
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findFirmUserByInviteTokenHash(firmId, tokenHash, now) {
      const hit = users.find(
        (u) =>
          u.firmId.toHexString() === firmId &&
          u.inviteTokenHash === tokenHash &&
          u.inviteTokenExpiresAt instanceof Date &&
          u.inviteTokenExpiresAt.getTime() > now.getTime(),
      );
      return hit ? toAuthUser(hit) : null;
    },
    async findPlatformAdminByEmail(email) {
      for (const a of admins.values()) {
        if (a.normalizedEmail === email) return a;
      }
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
    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      if (actorType === 'firmUser') {
        const hit = users.find(
          (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
        );
        if (hit) hit.lastLoginAt = loginAt;
      }
    },
    async setResetToken() {},
    async setInviteToken() {},
    async consumeResetTokenAndUpdatePassword() {
      return false;
    },
    async consumeInviteTokenAndActivate(actorType, actorId, firmId, tokenHash, newHash) {
      if (actorType !== 'firmUser') return false;
      const hit = users.find(
        (u) =>
          u._id.toHexString() === actorId &&
          u.firmId.toHexString() === firmId &&
          u.inviteTokenHash === tokenHash,
      );
      if (!hit) return false;
      hit.passwordHash = newHash;
      hit.status = 'active';
      hit.inviteTokenHash = null;
      hit.inviteTokenExpiresAt = null;
      hit.mustResetPassword = false;
      hit.authzVersion = (hit.authzVersion as number) + 1;
      return true;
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
    async revokeSession(id, revokedAt, reason) {
      const s = sessions.get(id);
      if (!s || s.revokedAt !== null) return false;
      s.revokedAt = revokedAt;
      s.revocationReason = reason;
      return true;
    },
    async revokeSessionFamily(familyId, revokedAt, reason) {
      let c = 0;
      for (const s of sessions.values()) {
        if (s.familyId === familyId && s.revokedAt === null) {
          s.revokedAt = revokedAt;
          s.revocationReason = reason;
          c += 1;
        }
      }
      return c;
    },
    async revokeAllActiveSessionsForActor(actorType, actorId, firmId, revokedAt, reason) {
      let c = 0;
      for (const s of sessions.values()) {
        if (
          s.actorType === actorType &&
          s.actorId === actorId &&
          s.firmId === firmId &&
          s.revokedAt === null
        ) {
          s.revokedAt = revokedAt;
          s.revocationReason = reason;
          c += 1;
        }
      }
      return c;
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

  const firmStore: PlatformFirmStore = {
    async findById(id) {
      return firms.get(id) ?? null;
    },
    async findByFirmCode(code) {
      for (const f of firms.values()) if (f.firmCode === code) return f;
      return null;
    },
    async findByShortCode(code) {
      for (const f of firms.values()) if (f.shortCode === code) return f;
      return null;
    },
    async list() {
      const items = [...firms.values()];
      return { items, total: items.length };
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const created: PlatformFirmDto = { id, ...input, createdAt: clock, updatedAt: clock };
      firms.set(id, created);
      return created;
    },
    async updateById(id, patch) {
      const hit = firms.get(id);
      if (!hit) return null;
      const updated = { ...hit, ...patch, updatedAt: clock };
      firms.set(id, updated);
      return updated;
    },
  };

  const auditReader: FirmGovernanceAuditReader = {
    async listForFirm(firmId) {
      const items = auditEvents.filter(
        (e) =>
          e.firmId === null &&
          e.targetType === PLATFORM_FIRM_AUDIT_TARGET_TYPE &&
          e.targetId === firmId,
      );
      return { items, total: items.length };
    },
  };

  const tokenDelivery: AuthTokenDeliveryPort = {
    async deliverInviteToken(p) {
      deliveredInvites.push(p);
    },
    async deliverResetToken(p) {
      deliveredResets.push(p);
    },
  };

  const auditService = createAuditEventService(auditStore, () => clock);
  const credentialsService = createAuthCredentialsService({
    store: identityStore,
    tokenDelivery,
    bcryptRounds: 4,
    now: () => clock,
  });
  const sessionService = createAuthSessionService({
    sessionStore,
    identityStore,
    jwtConfig: JWT_CONFIG,
    now: () => clock,
  });
  const userService = createUserService({
    store: userLifecycleStore,
    auditService,
    tokenDelivery,
    sessionRevoker: async (firmId, userId, reason) => {
      let c = 0;
      for (const s of sessions.values()) {
        if (
          s.actorType === 'firmUser' &&
          s.firmId === firmId &&
          s.actorId === userId &&
          s.revokedAt === null
        ) {
          s.revokedAt = clock;
          s.revocationReason = reason;
          c += 1;
        }
      }
      return c;
    },
    bcryptRounds: 4,
    now: () => clock,
  });
  const platformFirmService = createPlatformFirmService({
    store: firmStore,
    auditService,
    auditReader,
    now: () => clock,
  });
  const authorityVerifier: PlatformAdminAuthorityVerifier = async (id) => {
    const a = admins.get(id);
    if (!a) return null;
    return {
      id: a.id,
      status: a.status,
      authzVersion: a.authzVersion,
      platformPermissions: createDefaultPlatformPermissions({ manageFirms: true }),
    };
  };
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
    platformFirms: {
      platformFirmService,
      userService,
      jwtConfig: JWT_CONFIG,
      authorityVerifier,
      verifyLivePrincipal,
    },
    users: {
      userService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
  });

  return { app, deliveredInvites, deliveredResets, auditEvents };
}

describe('/api/v1/users & /api/v1/platform/firms/:id/admins integration suite', () => {
  it('completes SA provision -> accept-invite -> firmAdmin login -> invite/create/reset/lock/unlock/deactivate lifecycle with zero leakage', async () => {
    const h = await buildUsersApiHarness();

    const saLogin = await request(h.app).post('/api/v1/auth/platform/login').send({
      email: 'root@platform.example',
      password: SA_PW,
    });
    const saToken = saLogin.body.data.accessToken as string;

    const firmARes = await request(h.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        firmCode: 'FIRM_A',
        shortCode: 'FA',
        legalName: 'Firm A LLP',
        activateImmediately: true,
      });
    const firmAId = firmARes.body.data.firm.id as string;

    const firmBRes = await request(h.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        firmCode: 'FIRM_B',
        shortCode: 'FB',
        legalName: 'Firm B LLP',
        activateImmediately: true,
      });
    const firmBId = firmBRes.body.data.firm.id as string;

    // 1. SA provisions initial Firm Admin A via invite
    const provA = await request(h.app)
      .post(`/api/v1/platform/firms/${firmAId}/admins`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ fullName: 'Admin A', email: 'shared@legal.in', mode: 'invite' });
    expect(provA.status).toBe(201);
    expect(provA.body.data.user.userType).toBe('firmAdmin');
    expect(provA.body.data.user.status).toBe('invited');
    expect(findLeaks(provA.body)).toEqual([]);
    const inviteTokenA = h.deliveredInvites[0]?.rawToken ?? '';
    expect(JSON.stringify(provA.body)).not.toContain(inviteTokenA);

    // Firm Admin A accepts invite and logs in
    const acceptA = await request(h.app).post('/api/v1/auth/invite/accept').send({
      actorType: 'firmUser',
      firmCode: 'FIRM_A',
      token: inviteTokenA,
      newPassword: STRONG_PW,
    });
    expect(acceptA.status).toBe(200);

    const loginA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FIRM_A',
      identifier: 'shared@legal.in',
      password: STRONG_PW,
    });
    expect(loginA.status).toBe(200);
    const tokenA = loginA.body.data.accessToken as string;

    // SA provisions Firm Admin B with SAME email (L-07)
    const provB = await request(h.app)
      .post(`/api/v1/platform/firms/${firmBId}/admins`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        fullName: 'Admin B',
        email: 'shared@legal.in',
        mode: 'direct',
        initialPassword: STRONG_PW,
        mustResetPassword: false,
      });
    expect(provB.status).toBe(201);
    const firmBAdminId = provB.body.data.user.id as string;

    const loginB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FIRM_B',
      identifier: 'shared@legal.in',
      password: STRONG_PW,
    });
    const tokenB = loginB.body.data.accessToken as string;

    // 2. Firm Admin A invites Associate (user) and creates Clerk (staff)
    const assocRes = await request(h.app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        fullName: 'Associate One',
        userType: 'user',
        email: 'assoc@firma.in',
        mode: 'invite',
      });
    expect(assocRes.status).toBe(201);
    const assocId = assocRes.body.data.user.id as string;

    const staffRes = await request(h.app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        fullName: 'Clerk One',
        userType: 'staff',
        mobile: '+91 98111-22222',
        mode: 'direct',
        initialPassword: STRONG_PW,
        mustResetPassword: false,
      });
    expect(staffRes.status).toBe(201);
    const staffId = staffRes.body.data.user.id as string;

    const staffLogin = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FIRM_A',
      identifier: '9811122222',
      password: STRONG_PW,
    });
    // Note: normalizedMobile stored as '+919811122222', login with '+919811122222'
    expect(staffLogin.status).toBe(401);
    const staffLoginExact = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FIRM_A',
      identifier: '+919811122222',
      password: STRONG_PW,
    });
    expect(staffLoginExact.status).toBe(200);
    const staffToken = staffLoginExact.body.data.accessToken as string;

    // List/filter/search
    const listRes = await request(h.app)
      .get('/api/v1/users?search=Associate&userType=user')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta.total).toBe(1);
    expect(findLeaks(listRes.body)).toEqual([]);

    // Staff can GET/PATCH /users/me but gets 403 on management routes
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${staffToken}`))
        .status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .patch('/api/v1/users/me')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({ fullName: 'Clerk Updated' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .patch('/api/v1/users/me')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({ userType: 'firmAdmin' })
      ).status,
    ).toBe(400);
    expect(
      (await request(h.app).get('/api/v1/users').set('Authorization', `Bearer ${staffToken}`))
        .status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({ fullName: 'Bad', email: 'b@x.in' })
      ).status,
    ).toBe(403);

    // Admin password reset delivers token ONLY via port, revokes staff session immediately
    const resetRes = await request(h.app)
      .post(`/api/v1/users/${staffId}/reset-password`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Security rotation' });
    expect(resetRes.status).toBe(200);
    const rawReset = h.deliveredResets[0]?.rawToken ?? '';
    expect(rawReset.length).toBeGreaterThan(20);
    expect(JSON.stringify(resetRes.body)).not.toContain(rawReset);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${staffToken}`))
        .status,
    ).toBe(401);

    // Lock, unlock, deactivate associate
    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${staffId}/lock`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ reason: 'Temporary review' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${staffId}/unlock`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({})
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${assocId}/deactivate`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ reason: 'Left firm' })
      ).status,
    ).toBe(200);

    // Cross-firm Firm B Admin gets neutral 404 on Firm A's user IDs
    for (const crossRes of await Promise.all([
      request(h.app).get(`/api/v1/users/${staffId}`).set('Authorization', `Bearer ${tokenB}`),
      request(h.app)
        .patch(`/api/v1/users/${staffId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ fullName: 'Tamper' }),
      request(h.app)
        .post(`/api/v1/users/${staffId}/deactivate`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ reason: 'Cross-firm attack' }),
    ])) {
      expect(crossRes.status).toBe(404);
      expect(crossRes.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
    }

    // Platform Admin blocked on /api/v1/users; Firm Admin blocked on /platform/firms/:id/admins; spoof blocked
    expect(
      (await request(h.app).get('/api/v1/users').set('Authorization', `Bearer ${saToken}`)).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .post(`/api/v1/platform/firms/${firmBId}/admins`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ fullName: 'Attack', email: 'a@b.in' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get(`/api/v1/users?firmId=${firmBId}`)
          .set('Authorization', `Bearer ${tokenA}`)
      ).status,
    ).toBe(403);

    // Verify Firm B Admin cannot deactivate self or spoof Firm A ID
    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${firmBAdminId}/deactivate`)
          .set('Authorization', `Bearer ${tokenB}`)
          .send({ reason: 'Self' })
      ).status,
    ).toBe(400);

    // OpenAPI parity check
    const openApiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openApiRes.status).toBe(200);
    const paths = openApiRes.body.paths as Record<string, unknown>;
    for (const expectedPath of [
      '/api/v1/platform/firms/{id}/admins',
      '/api/v1/users/me',
      '/api/v1/users',
      '/api/v1/users/{id}',
      '/api/v1/users/{id}/activate',
      '/api/v1/users/{id}/deactivate',
      '/api/v1/users/{id}/lock',
      '/api/v1/users/{id}/unlock',
      '/api/v1/users/{id}/reset-password',
    ]) {
      expect(paths[expectedPath]).toBeDefined();
    }

    // Zero raw tokens / secrets / IP/device keys in any audit event
    for (const ev of h.auditEvents) {
      expect(findLeaks(ev)).toEqual([]);
      expect(JSON.stringify(ev)).not.toContain(STRONG_PW);
      expect(JSON.stringify(ev)).not.toContain(NEW_PW);
      expect(JSON.stringify(ev)).not.toContain(inviteTokenA);
      expect(JSON.stringify(ev)).not.toContain(rawReset);
    }
    expect(DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin).toHaveLength(24);
  });
});
