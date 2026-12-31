import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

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
  createPlatformAdminService,
  type PlatformAdminPublicDto,
  type PlatformAdminStore,
} from '@/services/platformAdmin.service.js';
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const ROOT_ADMIN_ID = '65f300000000000000000901';
const LIMITED_ADMIN_ID = '65f300000000000000000902';
const FIRM_ID = '65f300000000000000000001';
const FIRM_USER_ID = '65f300000000000000000101';
const ROLE_ID = '65f300000000000000000010';
const SESSION_ID = '65f300000000000000000777';
const STRONG_PW = 'Valid@Pass9876';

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

function buildTestPlatformApp() {
  const now = new Date('2026-12-31T06:00:00.000Z');
  const admins = new Map<string, PlatformAdminPublicDto>([
    [
      ROOT_ADMIN_ID,
      {
        id: ROOT_ADMIN_ID,
        adminName: 'Super Root',
        email: 'root@platform.example',
        normalizedEmail: 'root@platform.example',
        platformPermissions: createDefaultPlatformPermissions({
          manageFirms: true,
          managePlatformAdmins: true,
          viewPlatformAudit: true,
        }),
        mfaEnabled: true,
        status: 'active',
        authzVersion: 1,
        mustResetPassword: false,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      LIMITED_ADMIN_ID,
      {
        id: LIMITED_ADMIN_ID,
        adminName: 'Health Viewer',
        email: 'viewer@platform.example',
        normalizedEmail: 'viewer@platform.example',
        platformPermissions: createDefaultPlatformPermissions({
          viewPlatformHealth: true,
        }),
        mfaEnabled: true,
        status: 'active',
        authzVersion: 1,
        mustResetPassword: false,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const auditEvents: AuditEventRecord[] = [];
  const revoked: string[] = [];

  const store: PlatformAdminStore = {
    async findById(id) {
      const hit = admins.get(id);
      return hit ? { ...hit, platformPermissions: { ...hit.platformPermissions } } : null;
    },
    async findByNormalizedEmail(email) {
      for (const a of admins.values()) {
        if (a.normalizedEmail === email) {
          return { ...a, platformPermissions: { ...a.platformPermissions } };
        }
      }
      return null;
    },
    async list(params) {
      let items = [...admins.values()];
      if (params.status) items = items.filter((a) => a.status === params.status);
      if (params.search) {
        const needle = params.search.toLowerCase();
        items = items.filter(
          (a) =>
            a.adminName.toLowerCase().includes(needle) ||
            a.normalizedEmail.toLowerCase().includes(needle),
        );
      }
      return {
        items: items.slice((params.page - 1) * params.limit, params.page * params.limit),
        total: items.length,
      };
    },
    async countActiveAdmins() {
      return [...admins.values()].filter((a) => a.status === 'active').length;
    },
    async countActiveAdminsWithManagePlatformAdmins() {
      return [...admins.values()].filter(
        (a) => a.status === 'active' && a.platformPermissions.managePlatformAdmins,
      ).length;
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const created: PlatformAdminPublicDto = {
        id,
        adminName: input.adminName,
        email: input.email,
        normalizedEmail: input.normalizedEmail,
        platformPermissions: { ...input.platformPermissions },
        mfaEnabled: input.mfaEnabled,
        status: input.status,
        authzVersion: input.authzVersion,
        mustResetPassword: input.mustResetPassword,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      };
      admins.set(id, created);
      return { ...created, platformPermissions: { ...created.platformPermissions } };
    },
    async updateById(id, patch) {
      const current = admins.get(id);
      if (!current) return null;
      const updated: PlatformAdminPublicDto = {
        ...current,
        ...patch,
        platformPermissions: patch.platformPermissions
          ? { ...patch.platformPermissions }
          : { ...current.platformPermissions },
        updatedAt: new Date(now.getTime() + 1000),
      };
      admins.set(id, updated);
      return { ...updated, platformPermissions: { ...updated.platformPermissions } };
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

  const authorityVerifier: PlatformAdminAuthorityVerifier = async (adminId) => {
    const a = admins.get(adminId);
    if (!a) return null;
    return {
      id: a.id,
      status: a.status,
      authzVersion: a.authzVersion,
      platformPermissions: { ...a.platformPermissions },
    };
  };

  const platformAdminService = createPlatformAdminService({
    store,
    auditService: createAuditEventService(auditStore, () => now),
    sessionRevoker: vi.fn(async (adminId) => {
      revoked.push(adminId);
      return 1;
    }),
    bcryptRounds: 4,
  });

  const app = createApp({
    logger: createLogger({ enabled: false }),
    platformAdmins: {
      platformAdminService,
      jwtConfig: JWT_CONFIG,
      authorityVerifier,
    },
  });

  return { app, auditEvents, revoked };
}

describe('/api/v1/platform/admins HTTP integration suite', () => {
  const rootToken = signPlatformAccessToken(
    { sub: ROOT_ADMIN_ID, sid: SESSION_ID, authzVersion: 1, mustResetPassword: false },
    JWT_CONFIG,
  );
  const viewerToken = signPlatformAccessToken(
    { sub: LIMITED_ADMIN_ID, sid: SESSION_ID, authzVersion: 1, mustResetPassword: false },
    JWT_CONFIG,
  );

  it('supports full /me, list, create, get, permission update, and status command lifecycle with clean envelopes & OOS-16 audits', async () => {
    const { app, auditEvents, revoked } = buildTestPlatformApp();

    const meRes = await request(app)
      .get('/api/v1/platform/admins/me')
      .set('Authorization', `Bearer ${rootToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.success).toBe(true);
    expect(meRes.body.data.admin.id).toBe(ROOT_ADMIN_ID);
    expect(meRes.body.data.admin.firmId).toBeUndefined();
    expect(findLeakKeys(meRes.body)).toEqual([]);

    const createRes = await request(app)
      .post('/api/v1/platform/admins')
      .set('Authorization', `Bearer ${rootToken}`)
      .send({
        adminName: 'Governance Operator',
        email: 'gov@platform.example',
        password: STRONG_PW,
        platformPermissions: { manageGlobalMasters: true },
      });
    expect(createRes.status).toBe(201);
    const createdId = createRes.body.data.admin.id as string;
    expect(createRes.body.data.admin.platformPermissions.manageGlobalMasters).toBe(true);
    expect(createRes.body.data.admin.platformPermissions.managePlatformAdmins).toBe(false);
    expect(findLeakKeys(createRes.body)).toEqual([]);

    const listRes = await request(app)
      .get('/api/v1/platform/admins?page=1&limit=10')
      .set('Authorization', `Bearer ${rootToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta.total).toBe(3);
    expect(findLeakKeys(listRes.body)).toEqual([]);

    const getRes = await request(app)
      .get(`/api/v1/platform/admins/${createdId}`)
      .set('Authorization', `Bearer ${rootToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.admin.normalizedEmail).toBe('gov@platform.example');

    const patchRes = await request(app)
      .patch(`/api/v1/platform/admins/${createdId}`)
      .set('Authorization', `Bearer ${rootToken}`)
      .send({ platformPermissions: { approveSharedChanges: true } });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.admin.authzVersion).toBe(2);
    expect(patchRes.body.data.admin.platformPermissions.approveSharedChanges).toBe(true);

    const statusRes = await request(app)
      .post(`/api/v1/platform/admins/${createdId}/status`)
      .set('Authorization', `Bearer ${rootToken}`)
      .send({ status: 'locked', reason: 'Security review' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.admin.status).toBe('locked');
    expect(statusRes.body.data.admin.authzVersion).toBe(3);
    expect(revoked).toEqual([createdId]);

    expect(auditEvents).toHaveLength(3);
    for (const event of auditEvents) {
      expect(event.firmId).toBeNull();
      expect(findLeakKeys(event)).toEqual([]);
    }
  });

  it('rejects firm JWTs (403), limited platform admins on management routes (403), and spoofed tenant inputs', async () => {
    const { app } = buildTestPlatformApp();

    // Limited platform admin can call /me (200) but gets 403 on management routes
    const viewerMe = await request(app)
      .get('/api/v1/platform/admins/me')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerMe.status).toBe(200);

    const viewerForbidden = await Promise.all([
      request(app).get('/api/v1/platform/admins').set('Authorization', `Bearer ${viewerToken}`),
      request(app)
        .post('/api/v1/platform/admins')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ adminName: 'X', email: 'x@p.example', password: STRONG_PW }),
      request(app)
        .get(`/api/v1/platform/admins/${ROOT_ADMIN_ID}`)
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app)
        .patch(`/api/v1/platform/admins/${ROOT_ADMIN_ID}`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ adminName: 'Nope' }),
      request(app)
        .post(`/api/v1/platform/admins/${ROOT_ADMIN_ID}/status`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ status: 'inactive' }),
    ]);
    for (const res of viewerForbidden) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.FORBIDDEN);
    }

    // All firm user types blocked (403)
    for (const userType of ['firmAdmin', 'user', 'staff'] as const) {
      const firmToken = signFirmAccessToken(
        {
          sub: FIRM_USER_ID,
          sid: SESSION_ID,
          firmId: FIRM_ID,
          firmCode: 'FA',
          userType,
          roleTemplateId: ROLE_ID,
          authzVersion: 1,
          mustResetPassword: false,
        },
        JWT_CONFIG,
      );
      const res = await request(app)
        .get('/api/v1/platform/admins/me')
        .set('Authorization', `Bearer ${firmToken}`);
      expect(res.status).toBe(403);
    }

    // Spoofed firmId / firm_id / x-firm-id rejected fail-closed
    const spoofed = await Promise.all([
      request(app)
        .get(`/api/v1/platform/admins?firmId=${FIRM_ID}`)
        .set('Authorization', `Bearer ${rootToken}`),
      request(app)
        .get('/api/v1/platform/admins')
        .set('Authorization', `Bearer ${rootToken}`)
        .set('X-Firm-Id', FIRM_ID),
      request(app)
        .post('/api/v1/platform/admins')
        .set('Authorization', `Bearer ${rootToken}`)
        .send({
          adminName: 'Bad',
          email: 'bad@platform.example',
          password: STRONG_PW,
          firm_id: FIRM_ID,
        }),
    ]);
    for (const res of spoofed) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect(findLeakKeys(res.body)).toEqual([]);
    }
  });
});
