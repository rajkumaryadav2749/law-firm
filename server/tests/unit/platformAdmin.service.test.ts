import mongoose, { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AuditEventModel } from '@/models/documents-audit/auditEvent.model.js';
import {
  createDefaultPlatformPermissions,
  PlatformAdminModel,
} from '@/models/platform/platformAdmin.model.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
  sanitizeAuditSnapshot,
} from '@/services/auditEvent.service.js';
import {
  createPlatformAdminService,
  type PlatformAdminPublicDto,
  type PlatformAdminStore,
} from '@/services/platformAdmin.service.js';
import { buildPlatformContextFromAuth } from '@/utils/tenantContext.js';

const ROOT_ADMIN_ID = '65f200000000000000000901';
const SECOND_ADMIN_ID = '65f200000000000000000902';
const SESSION_ID = '65f200000000000000000777';
const STRONG_PW = 'Strong@Pass123';

const rootCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: ROOT_ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-admin-1', correlationId: 'corr-admin-1' },
);

function createInMemoryHarness() {
  const admins = new Map<string, PlatformAdminPublicDto>();
  const storedHashes = new Map<string, string>();
  const auditEvents: AuditEventRecord[] = [];
  const revokedSessions: Array<{ adminId: string; reason: string }> = [];

  const now = new Date('2026-12-31T06:00:00.000Z');
  admins.set(ROOT_ADMIN_ID, {
    id: ROOT_ADMIN_ID,
    adminName: 'Root Admin',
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
  });

  const store: PlatformAdminStore = {
    async findById(id) {
      const found = admins.get(id);
      return found ? { ...found, platformPermissions: { ...found.platformPermissions } } : null;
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
      if (params.status) {
        items = items.filter((a) => a.status === params.status);
      }
      if (params.search) {
        const needle = params.search.toLowerCase();
        items = items.filter(
          (a) =>
            a.adminName.toLowerCase().includes(needle) ||
            a.normalizedEmail.toLowerCase().includes(needle),
        );
      }
      const total = items.length;
      const start = (params.page - 1) * params.limit;
      return {
        items: items.slice(start, start + params.limit),
        total,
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
      const id = SECOND_ADMIN_ID;
      storedHashes.set(id, input.passwordHash);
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
        updatedAt: new Date(now.getTime() + 1_000),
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

  const auditService = createAuditEventService(auditStore, () => now);
  const sessionRevoker = vi.fn(async (adminId: string, reason: string) => {
    revokedSessions.push({ adminId, reason });
    return 1;
  });

  const service = createPlatformAdminService({
    store,
    auditService,
    sessionRevoker,
    bcryptRounds: 4,
  });

  return {
    service,
    admins,
    storedHashes,
    auditEvents,
    revokedSessions,
    auditService,
    sessionRevoker,
  };
}

describe('platformAdmin.service & auditEvent invariants', () => {
  it('enforces managePlatformAdmins in PlatformAdminModel defaults and append-only OOS-16 rules in AuditEventModel', async () => {
    const admin = new PlatformAdminModel({
      adminName: 'Ops Admin',
      email: 'ops@platform.example',
      normalizedEmail: 'ops@platform.example',
      passwordHash: '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO',
    });
    await admin.validate();
    expect(admin.platformPermissions.managePlatformAdmins).toBe(false);
    expect(admin.platformPermissions.mergeSharedRecords).toBe(false);

    // Reject IP/device tracking keys inside audit snapshots (OOS-16)
    const badAudit = new AuditEventModel({
      firmId: null,
      actorType: 'platformAdmin',
      actorUserId: new Types.ObjectId(ROOT_ADMIN_ID),
      actorRole: 'platformAdmin',
      action: 'platformAdmin.created',
      targetType: 'platformAdmin',
      targetId: SECOND_ADMIN_ID,
      summary: 'Test audit',
      after: { ipAddress: '10.0.0.1' },
      requestId: 'req-1',
    });
    await expect(badAudit.validate()).rejects.toThrow(/IP and device tracking/);

    // Platform audit event cannot carry non-null firmId
    const wrongScope = new AuditEventModel({
      firmId: new mongoose.Types.ObjectId(),
      actorType: 'platformAdmin',
      actorUserId: new Types.ObjectId(ROOT_ADMIN_ID),
      actorRole: 'platformAdmin',
      action: 'platformAdmin.created',
      targetType: 'platformAdmin',
      targetId: SECOND_ADMIN_ID,
      summary: 'Wrong scope',
      requestId: 'req-2',
    });
    await expect(wrongScope.validate()).rejects.toThrow(/firmId set to null/);

    // Verify zero TTL indexes on audit_events (H-10)
    const ttlIndexes = AuditEventModel.schema
      .indexes()
      .filter(([, opts]) => 'expireAfterSeconds' in (opts as Record<string, unknown>));
    expect(ttlIndexes).toEqual([]);

    // Sanitizer strips tracking keys and hashes while redacting secrets
    const sanitized = sanitizeAuditSnapshot({
      adminName: 'Alice',
      passwordHash: 'secret-hash',
      ip: '1.2.3.4',
      ipAddress: '1.2.3.4',
      userAgent: 'Mozilla/5.0',
      deviceId: 'dev-1',
      pan: 'ABCDE1234F',
      nested: { refreshToken: 'raw-tok', keep: true },
    });
    expect(sanitized).toEqual({
      adminName: 'Alice',
      pan: '[REDACTED]',
      nested: { keep: true },
    });
  });

  it('creates admin with bcrypt hash, least-privilege defaults, unique email (409), and redacted firmId:null audit', async () => {
    const h = createInMemoryHarness();

    const created = await h.service.createPlatformAdmin(rootCtx, {
      adminName: 'Second Admin',
      email: 'SECOND@Platform.Example',
      password: STRONG_PW,
    });

    expect(created.normalizedEmail).toBe('second@platform.example');
    expect(created.platformPermissions.managePlatformAdmins).toBe(false);
    expect(created.platformPermissions.manageFirms).toBe(false);
    expect('passwordHash' in created).toBe(false);
    expect('firmId' in created).toBe(false);
    expect(h.storedHashes.get(created.id)).toMatch(/^\$2[aby]\$04\$/);
    expect(h.storedHashes.get(created.id)).not.toBe(STRONG_PW);

    expect(h.auditEvents).toHaveLength(1);
    expect(h.auditEvents[0]?.firmId).toBeNull();
    expect(h.auditEvents[0]?.action).toBe('platformAdmin.created');
    expect(JSON.stringify(h.auditEvents[0])).not.toContain(STRONG_PW);
    expect(JSON.stringify(h.auditEvents[0])).not.toContain('passwordHash');

    // Duplicate normalized email -> 409
    await expect(
      h.service.createPlatformAdmin(rootCtx, {
        adminName: 'Dup Admin',
        email: 'second@platform.example',
        password: STRONG_PW,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.CONFLICT_STALE_VERSION,
    });
  });

  it('bumps authzVersion on permission edits, revokes sessions on disable, and blocks self/last-admin lockout', async () => {
    const h = createInMemoryHarness();

    // Cannot deactivate/lock self or strip managePlatformAdmins from last active manager
    await expect(
      h.service.changePlatformAdminStatus(rootCtx, ROOT_ADMIN_ID, { status: 'inactive' }),
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      h.service.updatePlatformAdmin(rootCtx, ROOT_ADMIN_ID, {
        platformPermissions: { managePlatformAdmins: false },
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Create second admin (no managePlatformAdmins yet)
    const second = await h.service.createPlatformAdmin(rootCtx, {
      adminName: 'Second Admin',
      email: 'second@platform.example',
      password: STRONG_PW,
    });
    expect(second.authzVersion).toBe(1);

    // Grant manageGlobalMasters -> bumps authzVersion
    const updated = await h.service.updatePlatformAdmin(rootCtx, second.id, {
      platformPermissions: { manageGlobalMasters: true },
    });
    expect(updated.authzVersion).toBe(2);
    expect(updated.platformPermissions.manageGlobalMasters).toBe(true);

    // Metadata-only update does NOT bump authzVersion
    const renamed = await h.service.updatePlatformAdmin(rootCtx, second.id, {
      adminName: 'Second Admin Renamed',
    });
    expect(renamed.authzVersion).toBe(2);

    // Deactivate second admin -> bumps authzVersion and revokes sessions
    const disabled = await h.service.changePlatformAdminStatus(rootCtx, second.id, {
      status: 'inactive',
      reason: 'Offboarded',
    });
    expect(disabled.status).toBe('inactive');
    expect(disabled.authzVersion).toBe(3);
    expect(h.revokedSessions).toEqual([{ adminId: second.id, reason: 'adminRevoked' }]);

    // Reject firmId in audit service for platformAdmin
    await expect(
      h.auditService.recordAuditEvent({
        firmId: '65f200000000000000000001',
        actorType: 'platformAdmin',
        actorUserId: ROOT_ADMIN_ID,
        actorRole: 'platformAdmin',
        action: 'bad.scope',
        targetType: 'platformAdmin',
        summary: 'Should fail',
        requestId: 'req-bad',
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });
  });
});
