import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { enqueueTenantJob } from '@/jobs/tenantJobContext.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import {
  createDefaultPlatformPermissions,
  type PlatformAdminPermissions,
} from '@/models/platform/platformAdmin.model.js';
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
  createPlatformAdminService,
  type PlatformAdminPublicDto,
  type PlatformAdminStore,
} from '@/services/platformAdmin.service.js';
import {
  createPlatformFirmService,
  type FirmGovernanceAuditReader,
  PLATFORM_FIRM_AUDIT_TARGET_TYPE,
  type PlatformFirmDto,
  type PlatformFirmStore,
} from '@/services/platformFirm.service.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  FIRM_REFRESH_COOKIE_NAME,
  PLATFORM_REFRESH_COOKIE_NAME,
} from '@/utils/authCookies.js';
import type { JwtConfig } from '@/utils/jwt.js';
import { hashPassword } from '@/utils/password.js';
import { runWithPlatformContext, runWithTenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';

import {
  createMultiFirmIsolationHarness,
  HARNESS_IDS,
} from '../helpers/multiFirmIsolationHarness.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const ROOT_ADMIN_ID = '65f600000000000000000901';
const LEAST_PRIV_ADMIN_ID = '65f600000000000000000902';
const FIRMS_ONLY_ADMIN_ID = '65f600000000000000000903';
const ADMINS_ONLY_ADMIN_ID = '65f600000000000000000904';
const ROLE_ID = '65f600000000000000000010';
const ADMIN_PW = 'Root@Platform2026';
const FIRM_PW = 'Firm@Tenant2026';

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

interface AdminEntry {
  auth: PlatformAdminAuthRecord;
  permissions: PlatformAdminPermissions;
  createdAt: Date;
  updatedAt: Date;
}

async function buildBoundaryApp() {
  let clock = new Date('2026-12-31T09:00:00.000Z');
  const [adminHash, firmHash] = await Promise.all([
    hashPassword(ADMIN_PW, 4),
    hashPassword(FIRM_PW, 4),
  ]);

  const firms = new Map<string, PlatformFirmDto>();
  const users = new Map<string, FirmUserAuthRecord>();
  const sessions = new Map<string, AuthSessionRecord>();
  const auditEvents: AuditEventRecord[] = [];
  const admins = new Map<string, AdminEntry>();

  function seedAdmin(
    id: string,
    email: string,
    adminName: string,
    perms: Partial<PlatformAdminPermissions>,
  ) {
    admins.set(id, {
      auth: {
        id,
        adminName,
        normalizedEmail: email,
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
      permissions: createDefaultPlatformPermissions(perms),
      createdAt: new Date(clock.getTime()),
      updatedAt: new Date(clock.getTime()),
    });
  }

  seedAdmin(ROOT_ADMIN_ID, 'root@platform.example', 'Root SA', {
    manageFirms: true,
    managePlatformAdmins: true,
    viewPlatformAudit: true,
  });
  seedAdmin(LEAST_PRIV_ADMIN_ID, 'least@platform.example', 'Least Priv SA', {});
  seedAdmin(FIRMS_ONLY_ADMIN_ID, 'firms@platform.example', 'Firms Only SA', {
    manageFirms: true,
  });
  seedAdmin(ADMINS_ONLY_ADMIN_ID, 'admins@platform.example', 'Admins Only SA', {
    managePlatformAdmins: true,
  });

  function toAdminPublicDto(entry: AdminEntry): PlatformAdminPublicDto {
    return {
      id: entry.auth.id,
      adminName: entry.auth.adminName,
      email: entry.auth.normalizedEmail,
      normalizedEmail: entry.auth.normalizedEmail,
      platformPermissions: { ...entry.permissions },
      mfaEnabled: entry.auth.mfaEnabled,
      status: entry.auth.status,
      authzVersion: entry.auth.authzVersion,
      mustResetPassword: entry.auth.mustResetPassword,
      lastLoginAt: entry.auth.lastLoginAt,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }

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
      for (const entry of admins.values()) {
        if (entry.auth.normalizedEmail === email) return entry.auth;
      }
      return null;
    },
    async findPlatformAdminById(id) {
      return admins.get(id)?.auth ?? null;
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
        a.auth.failedLoginAttempts = nextAttempts;
        a.auth.lockoutUntil = lockoutUntil;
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
        a.auth.failedLoginAttempts = 0;
        a.auth.lockoutUntil = null;
        a.auth.lastLoginAt = loginAt;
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

  const adminStore: PlatformAdminStore = {
    async findById(id) {
      const entry = admins.get(id);
      return entry ? toAdminPublicDto(entry) : null;
    },
    async findByNormalizedEmail(email) {
      for (const entry of admins.values()) {
        if (entry.auth.normalizedEmail === email) return toAdminPublicDto(entry);
      }
      return null;
    },
    async list(params) {
      const items = [...admins.values()].map(toAdminPublicDto);
      const start = (params.page - 1) * params.limit;
      return { items: items.slice(start, start + params.limit), total: items.length };
    },
    async countActiveAdmins() {
      return [...admins.values()].filter((e) => e.auth.status === 'active').length;
    },
    async countActiveAdminsWithManagePlatformAdmins() {
      return [...admins.values()].filter(
        (e) => e.auth.status === 'active' && e.permissions.managePlatformAdmins,
      ).length;
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const entry: AdminEntry = {
        auth: {
          id,
          adminName: input.adminName,
          normalizedEmail: input.normalizedEmail,
          passwordHash: input.passwordHash,
          mfaEnabled: input.mfaEnabled,
          status: input.status,
          authzVersion: input.authzVersion,
          mustResetPassword: input.mustResetPassword,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
          lastLoginAt: null,
        },
        permissions: { ...input.platformPermissions },
        createdAt: new Date(clock.getTime()),
        updatedAt: new Date(clock.getTime()),
      };
      admins.set(id, entry);
      return toAdminPublicDto(entry);
    },
    async updateById(id, patch) {
      const entry = admins.get(id);
      if (!entry) return null;
      if (patch.adminName !== undefined) entry.auth.adminName = patch.adminName;
      if (patch.mfaEnabled !== undefined) entry.auth.mfaEnabled = patch.mfaEnabled;
      if (patch.status !== undefined) entry.auth.status = patch.status;
      if (patch.authzVersion !== undefined) entry.auth.authzVersion = patch.authzVersion;
      if (patch.platformPermissions) entry.permissions = { ...patch.platformPermissions };
      entry.updatedAt = new Date(clock.getTime());
      return toAdminPublicDto(entry);
    },
  };

  const firmStore: PlatformFirmStore = {
    async findById(id) {
      const f = firms.get(id);
      return f ? { ...f } : null;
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
      const start = (params.page - 1) * params.limit;
      return {
        items: items.slice(start, start + params.limit).map((f) => ({ ...f })),
        total: items.length,
      };
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const created: PlatformFirmDto = {
        id,
        ...input,
        createdAt: new Date(clock.getTime()),
        updatedAt: new Date(clock.getTime()),
      };
      firms.set(id, created);
      return { ...created };
    },
    async updateById(id, patch) {
      const existing = firms.get(id);
      if (!existing) return null;
      const updated: PlatformFirmDto = {
        ...existing,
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
      const filtered = auditEvents
        .filter(
          (ev) =>
            ev.firmId === null &&
            ev.targetType === PLATFORM_FIRM_AUDIT_TARGET_TYPE &&
            ev.targetId === firmId,
        )
        .reverse();
      const start = (params.page - 1) * params.limit;
      return { items: filtered.slice(start, start + params.limit), total: filtered.length };
    },
  };

  const auditService = createAuditEventService(auditStore, () => clock);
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

  const authorityVerifier: PlatformAdminAuthorityVerifier = async (adminId) => {
    const entry = admins.get(adminId);
    if (!entry) return null;
    return {
      id: entry.auth.id,
      status: entry.auth.status,
      authzVersion: entry.auth.authzVersion,
      platformPermissions: { ...entry.permissions },
    };
  };

  const platformAdminService = createPlatformAdminService({
    store: adminStore,
    auditService,
    sessionRevoker: async (adminId, reason) => {
      let count = 0;
      for (const s of sessions.values()) {
        if (
          s.actorType === 'platformAdmin' &&
          s.actorId === adminId &&
          s.firmId === null &&
          s.revokedAt === null
        ) {
          s.revokedAt = new Date(clock.getTime());
          s.revocationReason = reason;
          count += 1;
        }
      }
      return count;
    },
    bcryptRounds: 4,
  });

  const platformFirmService = createPlatformFirmService({
    store: firmStore,
    auditService,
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

  const verifyLivePrincipal = sessionService.createLivePrincipalVerifier();
  const app = createApp({
    logger: createLogger({ enabled: false }),
    rateLimit: { enabled: false },
    auth: {
      credentialsService,
      sessionService,
      jwtConfig: JWT_CONFIG,
      cookiePolicy: { secure: false, sameSite: 'lax', apiPrefix: '/api/v1' },
      rateLimit: { enabled: false },
    },
    platformAdmins: {
      platformAdminService,
      jwtConfig: JWT_CONFIG,
      authorityVerifier,
      verifyLivePrincipal,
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
      fullName: `${userType} ${email}`,
      normalizedEmail: email.toLowerCase(),
      normalizedMobile: null,
      passwordHash: firmHash,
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
    auditEvents,
    seedFirmUser,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('P015.4 platform-vs-firm session isolation & exit-gate regression suite', () => {
  it('1. prevents accidental firm context inheritance across cookies, headers, private routes, repositories, and jobs', async () => {
    const b = await buildBoundaryApp();
    const h = createMultiFirmIsolationHarness();

    try {
      const saLogin = await request(b.app).post('/api/v1/auth/platform/login').send({
        email: 'root@platform.example',
        password: ADMIN_PW,
      });
      expect(saLogin.status).toBe(200);
      const saToken = saLogin.body.data.accessToken as string;
      const saCookies = parseCookies(saLogin.headers['set-cookie']);
      const saRefresh = saCookies.get(PLATFORM_REFRESH_COOKIE_NAME) ?? '';
      const saCsrf = saCookies.get(CSRF_COOKIE_NAME) ?? '';

      const firmCreate = await request(b.app)
        .post('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${saToken}`)
        .send({
          firmCode: 'ISOLATE_A',
          shortCode: 'ISA',
          legalName: 'Isolate Firm A LLP',
          activateImmediately: true,
        });
      const firmAId = firmCreate.body.data.firm.id as string;
      b.seedFirmUser(firmAId, 'fa@isolate.example', 'firmAdmin');

      const faLogin = await request(b.app).post('/api/v1/auth/firm/login').send({
        firmCode: 'ISOLATE_A',
        identifier: 'fa@isolate.example',
        password: FIRM_PW,
      });
      const faCookies = parseCookies(faLogin.headers['set-cookie']);
      const faRefresh = faCookies.get(FIRM_REFRESH_COOKIE_NAME) ?? '';

      // Valid firm refresh cookie riding alongside platform Bearer token never leaks firm context
      const saMeWithFirmCookie = await request(b.app)
        .get('/api/v1/platform/admins/me')
        .set('Authorization', `Bearer ${saToken}`)
        .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${faRefresh}`);
      expect(saMeWithFirmCookie.status).toBe(200);
      expect(saMeWithFirmCookie.body.data.admin.firmId).toBeUndefined();

      const saFirmsWithFirmCookie = await request(b.app)
        .get('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${saToken}`)
        .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${faRefresh}`);
      expect(saFirmsWithFirmCookie.status).toBe(200);

      // Platform refresh cookie cannot mint a firm session on /auth/firm/refresh
      const crossRefresh = await request(b.app)
        .post('/api/v1/auth/firm/refresh')
        .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${saRefresh}; ${CSRF_COOKIE_NAME}=${saCsrf}`)
        .set(CSRF_HEADER_NAME, saCsrf);
      expect([401, 403]).toContain(crossRefresh.status);

      // Spoofed firmId/firm_id/tenantId/tenant_id/X-Firm-Id/X-Tenant-Id rejected without echo
      const spoofedCalls = await Promise.all([
        request(b.app)
          .get(`/api/v1/platform/firms?firmId=${firmAId}`)
          .set('Authorization', `Bearer ${saToken}`),
        request(b.app)
          .get(`/api/v1/platform/admins?tenant_id=${firmAId}`)
          .set('Authorization', `Bearer ${saToken}`),
        request(b.app)
          .get('/api/v1/platform/firms')
          .set('Authorization', `Bearer ${saToken}`)
          .set('X-Firm-Id', firmAId),
        request(b.app)
          .get('/api/v1/platform/admins')
          .set('Authorization', `Bearer ${saToken}`)
          .set('X-Tenant-Id', firmAId),
        request(b.app)
          .post('/api/v1/platform/firms')
          .set('Authorization', `Bearer ${saToken}`)
          .send({
            firmCode: 'BAD_SPOOF',
            shortCode: 'BSP',
            legalName: 'Bad Spoof LLP',
            firm_id: firmAId,
          }),
        request(b.app)
          .post('/api/v1/platform/admins')
          .set('Authorization', `Bearer ${saToken}`)
          .send({
            adminName: 'Bad',
            email: 'bad@platform.example',
            password: ADMIN_PW,
            tenantId: firmAId,
          }),
      ]);
      for (const res of spoofedCalls) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
        expect(JSON.stringify(res.body)).not.toContain(firmAId);
      }

      // Platform JWT cannot hit firm private endpoint
      const saOnFirmProfile = await request(b.app)
        .get('/api/v1/firm/profile')
        .set('Authorization', `Bearer ${saToken}`);
      expect(saOnFirmProfile.status).toBe(403);

      // Inside PlatformContext: private repo, service context, job enqueue, and runWithTenantContext all fail closed
      await runWithPlatformContext(h.contexts.platformAdmin, async () => {
        expect(() => resolveServiceTenantContext()).toThrow(
          expect.objectContaining({
            statusCode: 403,
            code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          }),
        );
        expect(() => runWithTenantContext(h.contexts.firmA, () => 'nope')).toThrow(
          expect.objectContaining({
            statusCode: 403,
            code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          }),
        );
        await expect(
          h.privateRepos.projects.findMany({}, { context: h.contexts.firmA }),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
        await expect(
          enqueueTenantJob(h.queue, 'pdf.render', { reportType: 'case' }),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });

        // Hold H-05 safe baseline: restricted case hidden by default, private $lookup blocked
        const visibleCases = (await h.sharedRepos.sharedCases.findMany(
          {},
          { platformRead: true },
        )) as Array<{ _id: { toHexString(): string } }>;
        expect(
          visibleCases.some((c) => c._id.toHexString() === HARNESS_IDS.shared.caseRestrictedA),
        ).toBe(false);
        await expect(
          h.sharedRepos.sharedCases.aggregate(
            [
              {
                $lookup: {
                  from: COLLECTIONS.PROJECTS,
                  localField: '_id',
                  foreignField: 'sharedCaseId',
                  as: 'projects',
                },
              },
            ],
            { platformRead: true },
          ),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      });
    } finally {
      await h.close();
    }
  });

  it('2. enforces least-privilege permissions and invalidates stale tokens immediately on permission revocation', async () => {
    const b = await buildBoundaryApp();

    const loginAs = async (email: string) => {
      const res = await request(b.app).post('/api/v1/auth/platform/login').send({
        email,
        password: ADMIN_PW,
      });
      expect(res.status).toBe(200);
      return res.body.data.accessToken as string;
    };

    const [rootToken, leastToken, firmsOnlyToken, adminsOnlyToken] = await Promise.all([
      loginAs('root@platform.example'),
      loginAs('least@platform.example'),
      loginAs('firms@platform.example'),
      loginAs('admins@platform.example'),
    ]);

    // Least-privilege admin: /auth/me + /platform/admins/me succeed, all mutations/lists denied
    expect(
      (await request(b.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${leastToken}`))
        .status,
    ).toBe(200);
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/admins/me')
          .set('Authorization', `Bearer ${leastToken}`)
      ).status,
    ).toBe(200);

    for (const deniedRes of await Promise.all([
      request(b.app).get('/api/v1/platform/firms').set('Authorization', `Bearer ${leastToken}`),
      request(b.app).get('/api/v1/platform/admins').set('Authorization', `Bearer ${leastToken}`),
      request(b.app)
        .post('/api/v1/platform/firms')
        .set('Authorization', `Bearer ${leastToken}`)
        .send({ firmCode: 'DENY_F', shortCode: 'DNF', legalName: 'Denied Firm LLP' }),
      request(b.app)
        .post('/api/v1/platform/admins')
        .set('Authorization', `Bearer ${leastToken}`)
        .send({ adminName: 'X', email: 'x@p.example', password: ADMIN_PW }),
    ])) {
      expect(deniedRes.status).toBe(403);
    }

    // manageFirms-only vs managePlatformAdmins-only separation
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/firms')
          .set('Authorization', `Bearer ${firmsOnlyToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/admins')
          .set('Authorization', `Bearer ${firmsOnlyToken}`)
      ).status,
    ).toBe(403);

    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/admins')
          .set('Authorization', `Bearer ${adminsOnlyToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/firms')
          .set('Authorization', `Bearer ${adminsOnlyToken}`)
      ).status,
    ).toBe(403);

    // Revoking manageFirms bumps authzVersion -> existing firmsOnlyToken immediately rejected (401)
    const revokeRes = await request(b.app)
      .patch(`/api/v1/platform/admins/${FIRMS_ONLY_ADMIN_ID}`)
      .set('Authorization', `Bearer ${rootToken}`)
      .send({ platformPermissions: { manageFirms: false } });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.admin.authzVersion).toBe(2);

    const staleCall = await request(b.app)
      .get('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${firmsOnlyToken}`);
    expect(staleCall.status).toBe(401);
  });

  it('3. satisfies Phase 015 exit gate and isolates concurrent Platform Admin, Firm A, and Firm B requests', async () => {
    const b = await buildBoundaryApp();

    const saLogin = await request(b.app).post('/api/v1/auth/platform/login').send({
      email: 'root@platform.example',
      password: ADMIN_PW,
    });
    const saToken = saLogin.body.data.accessToken as string;

    // Create pending Firm A + active Firm B
    const createA = await request(b.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({ firmCode: 'EXIT_A', shortCode: 'EXA', legalName: 'Exit Gate Firm A LLP' });
    const firmAId = createA.body.data.firm.id as string;
    b.seedFirmUser(firmAId, 'admin@exita.example', 'firmAdmin');

    const createB = await request(b.app)
      .post('/api/v1/platform/firms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        firmCode: 'EXIT_B',
        shortCode: 'EXB',
        legalName: 'Exit Gate Firm B LLP',
        activateImmediately: true,
      });
    const firmBId = createB.body.data.firm.id as string;
    b.seedFirmUser(firmBId, 'admin@exitb.example', 'firmAdmin');

    // Pending Firm A cannot sign in (403 FIRM_SUSPENDED)
    const pendingLogin = await request(b.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'EXIT_A',
      identifier: 'admin@exita.example',
      password: FIRM_PW,
    });
    expect(pendingLogin.status).toBe(403);
    expect(pendingLogin.body.error.code).toBe(ERROR_CODES.FIRM_SUSPENDED);

    // Activate Firm A -> login succeeds and firm admin is blocked on /platform/*
    await request(b.app)
      .post(`/api/v1/platform/firms/${firmAId}/activate`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'KYC approved' });

    const [faLogin, fbLogin] = await Promise.all([
      request(b.app).post('/api/v1/auth/firm/login').send({
        firmCode: 'EXIT_A',
        identifier: 'admin@exita.example',
        password: FIRM_PW,
      }),
      request(b.app).post('/api/v1/auth/firm/login').send({
        firmCode: 'EXIT_B',
        identifier: 'admin@exitb.example',
        password: FIRM_PW,
      }),
    ]);
    const faToken = faLogin.body.data.accessToken as string;
    const fbToken = fbLogin.body.data.accessToken as string;
    const faCookieHeader = cookieHeaderFromLines(faLogin.headers['set-cookie']);
    const faCsrf = parseCookies(faLogin.headers['set-cookie']).get(CSRF_COOKIE_NAME) ?? '';

    expect(
      (await request(b.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${faToken}`))
        .status,
    ).toBe(200);
    expect(
      (await request(b.app).get('/api/v1/platform/firms').set('Authorization', `Bearer ${faToken}`))
        .status,
    ).toBe(403);
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/admins')
          .set('Authorization', `Bearer ${faToken}`)
      ).status,
    ).toBe(403);

    // 4. Concurrent multi-actor isolation (Platform Admin + Firm A + Firm B)
    const [concPlatform, concA, concB] = await Promise.all([
      request(b.app).get('/api/v1/platform/firms').set('Authorization', `Bearer ${saToken}`),
      request(b.app).get('/api/v1/firm/profile').set('Authorization', `Bearer ${faToken}`),
      request(b.app).get('/api/v1/firm/profile').set('Authorization', `Bearer ${fbToken}`),
    ]);
    expect(concPlatform.status).toBe(200);
    expect(concA.status).toBe(200);
    expect(concA.body.data.firm.firmCode).toBe('EXIT_A');
    expect(concB.status).toBe(200);
    expect(concB.body.data.firm.firmCode).toBe('EXIT_B');

    // Suspend Firm A -> Firm A blocked immediately, Super Admin session remains active
    b.advanceClock(60_000);
    await request(b.app)
      .post(`/api/v1/platform/firms/${firmAId}/suspend`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Audit hold' });

    expect(
      (await request(b.app).get('/api/v1/firm/profile').set('Authorization', `Bearer ${faToken}`))
        .status,
    ).toBe(401);
    expect(
      [401, 403].includes(
        (
          await request(b.app)
            .post('/api/v1/auth/firm/refresh')
            .set('Cookie', faCookieHeader)
            .set(CSRF_HEADER_NAME, faCsrf)
        ).status,
      ),
    ).toBe(true);
    expect(
      (
        await request(b.app).post('/api/v1/auth/firm/login').send({
          firmCode: 'EXIT_A',
          identifier: 'admin@exita.example',
          password: FIRM_PW,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(b.app)
          .get('/api/v1/platform/admins/me')
          .set('Authorization', `Bearer ${saToken}`)
      ).status,
    ).toBe(200);

    // Reactivate -> Firm A logs in again
    b.advanceClock(60_000);
    await request(b.app)
      .post(`/api/v1/platform/firms/${firmAId}/reactivate`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Hold lifted' });

    const faRelogin = await request(b.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'EXIT_A',
      identifier: 'admin@exita.example',
      password: FIRM_PW,
    });
    expect(faRelogin.status).toBe(200);

    // Archive -> permanently blocked, persisted read-only, full zero-IP/device audit trail
    b.advanceClock(60_000);
    await request(b.app)
      .post(`/api/v1/platform/firms/${firmAId}/archive`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ reason: 'Dissolved' });

    expect(
      (
        await request(b.app)
          .get('/api/v1/firm/profile')
          .set('Authorization', `Bearer ${faRelogin.body.data.accessToken as string}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(b.app).post('/api/v1/auth/firm/login').send({
          firmCode: 'EXIT_A',
          identifier: 'admin@exita.example',
          password: FIRM_PW,
        })
      ).status,
    ).toBe(403);

    const persisted = await request(b.app)
      .get(`/api/v1/platform/firms/${firmAId}`)
      .set('Authorization', `Bearer ${saToken}`);
    expect(persisted.status).toBe(200);
    expect(persisted.body.data.firm.status).toBe('archived');

    const auditRes = await request(b.app)
      .get(`/api/v1/platform/firms/${firmAId}/audit-events?page=1&limit=20`)
      .set('Authorization', `Bearer ${saToken}`);
    expect(auditRes.status).toBe(200);
    const actions = (auditRes.body.data.items as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'platform_firm.created',
        'platform_firm.activated',
        'platform_firm.suspended',
        'platform_firm.reactivated',
        'platform_firm.archived',
      ]),
    );
    for (const ev of auditRes.body.data.items as Array<{ firmId: null }>) {
      expect(ev.firmId).toBeNull();
    }
    expect(findLeakKeys(auditRes.body)).toEqual([]);
  });
});
