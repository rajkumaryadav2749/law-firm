import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import { createDefaultPlatformPermissions } from '@/models/platform/platformAdmin.model.js';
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
  createPlatformFirmService,
  type FirmGovernanceAuditReader,
  PLATFORM_FIRM_AUDIT_TARGET_TYPE,
  type PlatformFirmDto,
  type PlatformFirmStore,
} from '@/services/platformFirm.service.js';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@/utils/authCookies.js';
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

const ROOT_ADMIN_ID = '65f500000000000000000901';
const LIMITED_ADMIN_ID = '65f500000000000000000902';
const ROLE_ID = '65f500000000000000000010';
const ADMIN_PASSWORD = 'Root@Admin2026';
const FIRM_ADMIN_PASSWORD = 'Firm@Admin2026';

const TRACKING_KEYS = new Set(['ip', 'ipaddress', 'useragent', 'deviceid', 'passwordhash']);

function findLeakKeys(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(findLeakKeys);
  const hits: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (TRACKING_KEYS.has(k.toLowerCase())) hits.push(k);
    hits.push(...findLeakKeys(v));
  }
  return hits;
}

function parseCookies(setCookieHeader: string[] | string | undefined): Map<string, string> {
  const result = new Map<string, string>();
  const lines = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const line of lines) {
    const first = line.split(';')[0] ?? '';
    const eqIdx = first.indexOf('=');
    if (eqIdx > 0) {
      result.set(first.slice(0, eqIdx).trim(), first.slice(eqIdx + 1).trim());
    }
  }
  return result;
}

function cookieHeaderFromLines(setCookieHeader: string[] | string | undefined): string {
  const lines = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return lines.map((line) => (line.split(';')[0] ?? '').trim()).join('; ');
}

async function buildPlatformFirmTestApp() {
  let clock = new Date('2026-12-31T08:00:00.000Z');
  const [adminHash, firmUserHash] = await Promise.all([
    hashPassword(ADMIN_PASSWORD, 4),
    hashPassword(FIRM_ADMIN_PASSWORD, 4),
  ]);

  const firms = new Map<string, PlatformFirmDto>();
  const users = new Map<string, FirmUserAuthRecord>();
  const sessions = new Map<string, AuthSessionRecord>();
  const auditEvents: AuditEventRecord[] = [];

  const adminPermissions = new Map([
    [
      ROOT_ADMIN_ID,
      createDefaultPlatformPermissions({
        manageFirms: true,
        managePlatformAdmins: true,
        viewPlatformAudit: true,
      }),
    ],
    [
      LIMITED_ADMIN_ID,
      createDefaultPlatformPermissions({
        viewPlatformHealth: true,
      }),
    ],
  ]);

  const admins = new Map<string, PlatformAdminAuthRecord>([
    [
      ROOT_ADMIN_ID,
      {
        id: ROOT_ADMIN_ID,
        adminName: 'Root Platform Admin',
        normalizedEmail: 'root@platform.example',
        passwordHash: adminHash,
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
    [
      LIMITED_ADMIN_ID,
      {
        id: LIMITED_ADMIN_ID,
        adminName: 'Read Only Admin',
        normalizedEmail: 'viewer@platform.example',
        passwordHash: adminHash,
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
      if (!f) return null;
      return {
        id: f.id,
        firmCode: f.firmCode,
        shortCode: f.shortCode,
        displayName: f.displayName,
        status: f.status,
      };
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      for (const u of users.values()) {
        if (u.firmId !== firmId) continue;
        if (identifier.kind === 'email' && u.normalizedEmail === identifier.normalized) return u;
        if (identifier.kind === 'mobile' && u.normalizedMobile === identifier.normalized) return u;
      }
      return null;
    },
    async findFirmUserById(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? u : null;
    },
    async findFirmUserByResetTokenHash() {
      return null;
    },
    async findFirmUserByInviteTokenHash() {
      return null;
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
    async recordFailedAttempt(actorType, actorId, firmId, nextAttempts, lockoutUntil) {
      if (actorType === 'firmUser') {
        const u = users.get(actorId);
        if (u && u.firmId === firmId) {
          u.failedLoginAttempts = nextAttempts;
          u.lockoutUntil = lockoutUntil;
        }
        return;
      }
      const a = admins.get(actorId);
      if (a) {
        a.failedLoginAttempts = nextAttempts;
        a.lockoutUntil = lockoutUntil;
      }
    },
    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      if (actorType === 'firmUser') {
        const u = users.get(actorId);
        if (u && u.firmId === firmId) {
          u.failedLoginAttempts = 0;
          u.lockoutUntil = null;
          u.lastLoginAt = loginAt;
        }
        return;
      }
      const a = admins.get(actorId);
      if (a) {
        a.failedLoginAttempts = 0;
        a.lockoutUntil = null;
        a.lastLoginAt = loginAt;
      }
    },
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
        createdAt: new Date(clock.getTime()),
      };
      sessions.set(rec.id, rec);
      return rec;
    },
    async findSessionById(sessionId) {
      return sessions.get(sessionId) ?? null;
    },
    async listActiveSessionsForActor(actorType, actorId, firmId, now) {
      return [...sessions.values()].filter(
        (s) =>
          s.actorType === actorType &&
          s.actorId === actorId &&
          s.firmId === firmId &&
          s.revokedAt === null &&
          s.expiresAt.getTime() > now.getTime() &&
          s.idleExpiresAt.getTime() > now.getTime(),
      );
    },
    async revokeSession(sessionId, revokedAt, reason, rotatedToSessionId = null) {
      const s = sessions.get(sessionId);
      if (!s || s.revokedAt !== null) return false;
      s.revokedAt = revokedAt;
      s.revocationReason = reason;
      s.rotatedToSessionId = rotatedToSessionId;
      return true;
    },
    async revokeSessionFamily(familyId, revokedAt, reason) {
      let count = 0;
      for (const s of sessions.values()) {
        if (s.familyId === familyId && s.revokedAt === null) {
          s.revokedAt = revokedAt;
          s.revocationReason = reason;
          count += 1;
        }
      }
      return count;
    },
    async revokeAllActiveSessionsForActor(actorType, actorId, firmId, revokedAt, reason) {
      let count = 0;
      for (const s of sessions.values()) {
        if (
          s.actorType === actorType &&
          s.actorId === actorId &&
          s.firmId === firmId &&
          s.revokedAt === null
        ) {
          s.revokedAt = revokedAt;
          s.revocationReason = reason;
          count += 1;
        }
      }
      return count;
    },
  };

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

  const firmStore: PlatformFirmStore = {
    async findById(id) {
      const hit = firms.get(id);
      return hit ? { ...hit } : null;
    },
    async findByFirmCode(code) {
      for (const f of firms.values()) {
        if (f.firmCode === code) return { ...f };
      }
      return null;
    },
    async findByShortCode(code) {
      for (const f of firms.values()) {
        if (f.shortCode === code) return { ...f };
      }
      return null;
    },
    async list(params) {
      let items = [...firms.values()];
      if (params.status) items = items.filter((f) => f.status === params.status);
      if (params.search) {
        const needle = params.search.toLowerCase();
        items = items.filter(
          (f) =>
            f.firmCode.toLowerCase().includes(needle) ||
            f.shortCode.toLowerCase().includes(needle) ||
            f.legalName.toLowerCase().includes(needle) ||
            f.displayName.toLowerCase().includes(needle),
        );
      }
      const total = items.length;
      const start = (params.page - 1) * params.limit;
      return {
        items: items.slice(start, start + params.limit).map((f) => ({ ...f })),
        total,
      };
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const created: PlatformFirmDto = {
        id,
        firmCode: input.firmCode,
        shortCode: input.shortCode,
        legalName: input.legalName,
        displayName: input.displayName,
        status: input.status,
        onboardedAt: input.onboardedAt,
        archivedAt: input.archivedAt,
        createdAt: new Date(clock.getTime()),
        updatedAt: new Date(clock.getTime()),
      };
      firms.set(id, created);
      return { ...created };
    },
    async updateById(id, patch) {
      const current = firms.get(id);
      if (!current) return null;
      const updated: PlatformFirmDto = {
        ...current,
        ...patch,
        updatedAt: new Date(clock.getTime()),
      };
      firms.set(id, updated);
      return { ...updated };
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

  const auditReader: FirmGovernanceAuditReader = {
    async listForFirm(firmId, params) {
      const items = auditEvents
        .filter(
          (ev) =>
            ev.firmId === null &&
            ev.targetType === PLATFORM_FIRM_AUDIT_TARGET_TYPE &&
            ev.targetId === firmId,
        )
        .reverse();
      const start = (params.page - 1) * params.limit;
      return {
        items: items.slice(start, start + params.limit),
        total: items.length,
      };
    },
  };

  const platformFirmService = createPlatformFirmService({
    store: firmStore,
    auditService: createAuditEventService(auditStore, () => clock),
    auditReader,
    sessionRevoker: async (firmId, reason) => {
      let count = 0;
      for (const s of sessions.values()) {
        if (s.actorType === 'firmUser' && s.firmId === firmId && s.revokedAt === null) {
          s.revokedAt = new Date(clock.getTime());
          s.revocationReason = reason;
          count += 1;
        }
      }
      return count;
    },
    now: () => clock,
  });

  const authorityVerifier: PlatformAdminAuthorityVerifier = async (adminId) => {
    const admin = admins.get(adminId);
    const perms = adminPermissions.get(adminId);
    if (!admin || !perms) return null;
    return {
      id: admin.id,
      status: admin.status,
      authzVersion: admin.authzVersion,
      platformPermissions: { ...perms },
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
      jwtConfig: JWT_CONFIG,
      authorityVerifier,
      verifyLivePrincipal,
    },
    firmProfile: {
      platformFirmService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
  });

  function seedFirmUser(firmId: string, email: string, userType: 'firmAdmin' | 'user' | 'staff') {
    const id = new Types.ObjectId().toHexString();
    users.set(id, {
      id,
      firmId,
      userType,
      fullName: `${userType} Test`,
      normalizedEmail: email.toLowerCase(),
      normalizedMobile: null,
      passwordHash: firmUserHash,
      roleTemplateId: ROLE_ID,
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
    });
    return id;
  }

  return {
    app,
    firms,
    sessions,
    auditEvents,
    seedFirmUser,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('/api/v1/platform/firms & /api/v1/firm/profile integration suite', () => {
  it('supports full firm lifecycle, immutable codes post-activation, governance audits, and end-to-end session lock on suspend/archive', async () => {
    const h = await buildPlatformFirmTestApp();

    // Super Admin logs in via real auth route
    const saLogin = await request(h.app).post('/api/v1/auth/platform/login').send({
      email: 'root@platform.example',
      password: ADMIN_PASSWORD,
    });
    expect(saLogin.status).toBe(200);
    const saToken = saLogin.body.data.accessToken as string;

    // 1. Create pending firm with lowercase codes
    const createRes = await request(h.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        firmCode: 'nexus_law',
        shortCode: 'nxs',
        legalName: 'Nexus Legal Chambers LLP',
      });
    expect(createRes.status).toBe(201);
    const firmId = createRes.body.data.firm.id as string;
    expect(createRes.body.data.firm.firmCode).toBe('NEXUS_LAW');
    expect(createRes.body.data.firm.shortCode).toBe('NXS');
    expect(createRes.body.data.firm.status).toBe('pending');
    expect(createRes.body.data.firm.onboardedAt).toBeNull();
    expect(findLeakKeys(createRes.body)).toEqual([]);

    // 2. Edit codes while pending -> 200
    const pendingEdit = await request(h.app)
      .patch(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ firmCode: 'nexus_in', shortCode: 'nx1' });
    expect(pendingEdit.status).toBe(200);
    expect(pendingEdit.body.data.firm.firmCode).toBe('NEXUS_IN');
    expect(pendingEdit.body.data.firm.shortCode).toBe('NX1');

    // 3. List & detail
    const listRes = await request(h.app)
      .get('/api/v1/platform/firms?status=pending&search=nx1')
      .set('Authorization', `Bearer ${saToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta.total).toBe(1);

    const detailRes = await request(h.app)
      .get(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.firm.id).toBe(firmId);

    // 4. Activate firm -> sets onboardedAt
    const activateRes = await request(h.app)
      .post(`/api/v1/platform/firms/${firmId}/activate`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'KYC approved' });
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.firm.status).toBe('active');
    const originalOnboardedAt = activateRes.body.data.firm.onboardedAt as string;
    expect(originalOnboardedAt).toBeTruthy();

    // 5. Immutable firmCode / shortCode post-activation -> 409
    const badFirmCode = await request(h.app)
      .patch(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ firmCode: 'MUTATED' });
    expect(badFirmCode.status).toBe(409);

    const badShortCode = await request(h.app)
      .patch(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ shortCode: 'MUT' });
    expect(badShortCode.status).toBe(409);

    // Display name edit post-activation succeeds
    const renameRes = await request(h.app)
      .patch(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ displayName: 'Nexus Chambers' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.data.firm.displayName).toBe('Nexus Chambers');

    // 6. Seed Firm Admin & sign in via /api/v1/auth/firm/login
    h.seedFirmUser(firmId, 'admin@nexus.example', 'firmAdmin');
    const firmLogin = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'NEXUS_IN',
      identifier: 'admin@nexus.example',
      password: FIRM_ADMIN_PASSWORD,
    });
    expect(firmLogin.status).toBe(200);
    const firmToken = firmLogin.body.data.accessToken as string;
    const firmCookies = parseCookies(firmLogin.headers['set-cookie']);
    const firmCookieHeader = cookieHeaderFromLines(firmLogin.headers['set-cookie']);
    const firmCsrf = firmCookies.get(CSRF_COOKIE_NAME) ?? '';

    const meActive = await request(h.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${firmToken}`);
    expect(meActive.status).toBe(200);

    const profileActive = await request(h.app)
      .get('/api/v1/firm/profile')
      .set('Authorization', `Bearer ${firmToken}`);
    expect(profileActive.status).toBe(200);
    expect(profileActive.body.data.firm).toMatchObject({
      id: firmId,
      firmCode: 'NEXUS_IN',
      shortCode: 'NX1',
      displayName: 'Nexus Chambers',
      status: 'active',
    });
    expect(profileActive.body.data.firm.archivedAt).toBeUndefined();

    // 7. Suspend firm -> existing access token, refresh, and new login MUST fail immediately
    h.advanceClock(60_000);
    const suspendRes = await request(h.app)
      .post(`/api/v1/platform/firms/${firmId}/suspend`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Compliance investigation' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.firm.status).toBe('suspended');

    const meSuspended = await request(h.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${firmToken}`);
    expect([401, 403]).toContain(meSuspended.status);

    const profileSuspended = await request(h.app)
      .get('/api/v1/firm/profile')
      .set('Authorization', `Bearer ${firmToken}`);
    expect([401, 403]).toContain(profileSuspended.status);

    const refreshSuspended = await request(h.app)
      .post('/api/v1/auth/firm/refresh')
      .set('Cookie', firmCookieHeader)
      .set(CSRF_HEADER_NAME, firmCsrf);
    expect([401, 403]).toContain(refreshSuspended.status);

    const reloginSuspended = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'NEXUS_IN',
      identifier: 'admin@nexus.example',
      password: FIRM_ADMIN_PASSWORD,
    });
    expect(reloginSuspended.status).toBe(403);
    expect(reloginSuspended.body.error.code).toBe(ERROR_CODES.FIRM_SUSPENDED);

    // 8. Reactivate firm -> preserves onboardedAt and allows fresh login
    h.advanceClock(60_000);
    const reactivateRes = await request(h.app)
      .post(`/api/v1/platform/firms/${firmId}/reactivate`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Cleared after review' });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.firm.status).toBe('active');
    expect(reactivateRes.body.data.firm.onboardedAt).toBe(originalOnboardedAt);

    const reloginActive = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'NEXUS_IN',
      identifier: 'admin@nexus.example',
      password: FIRM_ADMIN_PASSWORD,
    });
    expect(reloginActive.status).toBe(200);
    const resumedToken = reloginActive.body.data.accessToken as string;

    const resumedProfile = await request(h.app)
      .get('/api/v1/firm/profile')
      .set('Authorization', `Bearer ${resumedToken}`);
    expect(resumedProfile.status).toBe(200);

    // 9. Archive firm -> permanently blocks access & login while keeping record persisted
    h.advanceClock(60_000);
    const archiveRes = await request(h.app)
      .post(`/api/v1/platform/firms/${firmId}/archive`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Partnership dissolved' });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.firm.status).toBe('archived');
    expect(archiveRes.body.data.firm.archivedAt).toBeTruthy();

    const afterArchiveProfile = await request(h.app)
      .get('/api/v1/firm/profile')
      .set('Authorization', `Bearer ${resumedToken}`);
    expect([401, 403]).toContain(afterArchiveProfile.status);

    const loginAfterArchive = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'NEXUS_IN',
      identifier: 'admin@nexus.example',
      password: FIRM_ADMIN_PASSWORD,
    });
    expect(loginAfterArchive.status).toBe(403);
    expect(loginAfterArchive.body.error.code).toBe(ERROR_CODES.FIRM_SUSPENDED);

    const persistedArchived = await request(h.app)
      .get(`/api/v1/platform/firms/${firmId}`)
      .set('Authorization', `Bearer ${saToken}`);
    expect(persistedArchived.status).toBe(200);
    expect(persistedArchived.body.data.firm.status).toBe('archived');

    // 10. Governance audit history endpoint
    const auditRes = await request(h.app)
      .get(`/api/v1/platform/firms/${firmId}/audit-events?page=1&limit=20`)
      .set('Authorization', `Bearer ${saToken}`);
    expect(auditRes.status).toBe(200);
    const actions = (auditRes.body.data.items as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toContain('platform_firm.created');
    expect(actions).toContain('platform_firm.updated');
    expect(actions).toContain('platform_firm.activated');
    expect(actions).toContain('platform_firm.suspended');
    expect(actions).toContain('platform_firm.reactivated');
    expect(actions).toContain('platform_firm.archived');
    for (const ev of auditRes.body.data.items as Array<{ firmId: null }>) {
      expect(ev.firmId).toBeNull();
    }
    expect(findLeakKeys(auditRes.body)).toEqual([]);
  });

  it('enforces authorization boundaries, reason validation, anti-spoofing, and OpenAPI 3.1 route parity', async () => {
    const h = await buildPlatformFirmTestApp();

    const saLogin = await request(h.app).post('/api/v1/auth/platform/login').send({
      email: 'root@platform.example',
      password: ADMIN_PASSWORD,
    });
    const saToken = saLogin.body.data.accessToken as string;

    const viewerLogin = await request(h.app).post('/api/v1/auth/platform/login').send({
      email: 'viewer@platform.example',
      password: ADMIN_PASSWORD,
    });
    const viewerToken = viewerLogin.body.data.accessToken as string;

    // Onboard active firm for user-role tests
    const created = await request(h.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        firmCode: 'guard_law',
        shortCode: 'grd',
        legalName: 'Guard Law LLP',
        activateImmediately: true,
      });
    const firmId = created.body.data.firm.id as string;

    // Missing reason on suspend/reactivate/archive -> 400
    for (const verb of ['suspend', 'reactivate', 'archive'] as const) {
      const badReason = await request(h.app)
        .post(`/api/v1/platform/firms/${firmId}/${verb}`)
        .set('Authorization', `Bearer ${saToken}`)
        .send({});
      expect(badReason.status).toBe(400);
    }

    // Super Admin lacking manageFirms -> 403 on all /api/v1/platform/firms* routes
    const viewerDenied = await Promise.all([
      request(h.app).get('/api/v1/platform/firms').set('Authorization', `Bearer ${viewerToken}`),
      request(h.app)
        .post('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ firmCode: 'x_law', shortCode: 'xlw', legalName: 'X Law LLP' }),
      request(h.app)
        .get(`/api/v1/platform/firms/${firmId}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(h.app)
        .patch(`/api/v1/platform/firms/${firmId}`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ displayName: 'Nope' }),
      request(h.app)
        .post(`/api/v1/platform/firms/${firmId}/suspend`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ reason: 'Not allowed' }),
      request(h.app)
        .get(`/api/v1/platform/firms/${firmId}/audit-events`)
        .set('Authorization', `Bearer ${viewerToken}`),
    ]);
    for (const res of viewerDenied) {
      expect(res.status).toBe(403);
    }

    // Platform Admin cannot call /api/v1/firm/profile -> 403
    const saFirmProfile = await request(h.app)
      .get('/api/v1/firm/profile')
      .set('Authorization', `Bearer ${saToken}`);
    expect(saFirmProfile.status).toBe(403);

    // Firm users (firmAdmin, user, staff) cannot access /api/v1/platform/firms*;
    // only firmAdmin can access /api/v1/firm/profile
    for (const userType of ['firmAdmin', 'user', 'staff'] as const) {
      const email = `${userType.toLowerCase()}@guard.example`;
      h.seedFirmUser(firmId, email, userType);
      const loginRes = await request(h.app).post('/api/v1/auth/firm/login').send({
        firmCode: 'GUARD_LAW',
        identifier: email,
        password: FIRM_ADMIN_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const token = loginRes.body.data.accessToken as string;

      const platformCall = await request(h.app)
        .get('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${token}`);
      expect(platformCall.status).toBe(403);

      const profileCall = await request(h.app)
        .get('/api/v1/firm/profile')
        .set('Authorization', `Bearer ${token}`);
      if (userType === 'firmAdmin') {
        expect(profileCall.status).toBe(200);
        // Spoofed firmId / X-Firm-Id on /api/v1/firm/profile rejected -> 403
        const spoofedProfile = await request(h.app)
          .get(`/api/v1/firm/profile?firmId=${firmId}`)
          .set('Authorization', `Bearer ${token}`);
        expect(spoofedProfile.status).toBe(403);
        expect(spoofedProfile.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

        const spoofedHeader = await request(h.app)
          .get('/api/v1/firm/profile')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Firm-Id', firmId);
        expect(spoofedHeader.status).toBe(403);
        expect(spoofedHeader.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      } else {
        expect(profileCall.status).toBe(403);
      }
    }

    // Spoofed firmId / firm_id / X-Firm-Id on /api/v1/platform/firms -> 403
    const spoofedPlatform = await Promise.all([
      request(h.app)
        .get(`/api/v1/platform/firms?firmId=${firmId}`)
        .set('Authorization', `Bearer ${saToken}`),
      request(h.app)
        .get('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${saToken}`)
        .set('X-Firm-Id', firmId),
      request(h.app).post('/api/v1/platform/firms').set('Authorization', `Bearer ${saToken}`).send({
        firmCode: 'spoof_law',
        shortCode: 'spf',
        legalName: 'Spoof Law LLP',
        firm_id: firmId,
      }),
    ]);
    for (const res of spoofedPlatform) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
    }

    // OpenAPI 3.1 parity check
    const openApiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openApiRes.status).toBe(200);
    expect(openApiRes.body.openapi).toBe('3.1.0');
    const paths = openApiRes.body.paths as Record<string, unknown>;
    expect(paths['/api/v1/platform/admins']).toBeDefined();
    expect(paths['/api/v1/platform/admins/me']).toBeDefined();
    expect(paths['/api/v1/platform/firms']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}/activate']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}/suspend']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}/reactivate']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}/archive']).toBeDefined();
    expect(paths['/api/v1/platform/firms/{id}/audit-events']).toBeDefined();
    expect(paths['/api/v1/firm/profile']).toBeDefined();
  });
});
