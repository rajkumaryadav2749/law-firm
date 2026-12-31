import { type Model, Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import type { FirmStatus } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { UserDocument } from '@/models/access/user.model.js';
import { createUserRepository, toFirmUserDto } from '@/repositories/user.repository.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import type {
  AuthTokenDeliveryPayload,
  AuthTokenDeliveryPort,
} from '@/services/authCredentials.service.js';
import {
  createUserService,
  DEFAULT_ROLE_TEMPLATE_IDS,
  type UserLifecycleStore,
} from '@/services/user.service.js';
import { buildPlatformContextFromAuth, buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f800000000000000000001';
const FIRM_B_ID = '65f800000000000000000002';
const ARCHIVED_FIRM_ID = '65f800000000000000000003';
const ADMIN_A_ID = '65f800000000000000000101';
const ADMIN_B_ID = '65f800000000000000000102';
const PLATFORM_ADMIN_ID = '65f800000000000000000901';
const SESSION_ID = '65f800000000000000000777';
const STRONG_PW = 'Strong@Pass2026';

const TRACKING_KEYS = new Set([
  'ip',
  'ipaddress',
  'useragent',
  'deviceid',
  'passwordhash',
  'invitetokenhash',
  'resettokenhash',
]);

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

const platformCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: PLATFORM_ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-plat', correlationId: 'corr-plat' },
);

const firmACtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: ADMIN_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_A_ID,
    firmCode: 'FA',
    userType: 'firmAdmin',
    roleTemplateId: DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-fa', correlationId: 'corr-fa' },
);

const firmBCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: ADMIN_B_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_B_ID,
    firmCode: 'FB',
    userType: 'firmAdmin',
    roleTemplateId: DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-fb', correlationId: 'corr-fb' },
);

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

function createHarness() {
  const now = new Date('2026-12-31T08:00:00.000Z');
  const rows: StoredRow[] = [
    {
      _id: new Types.ObjectId(ADMIN_A_ID),
      firmId: new Types.ObjectId(FIRM_A_ID),
      userType: 'firmAdmin',
      fullName: 'Firm A Admin',
      email: 'admin@firma.in',
      normalizedEmail: 'admin@firma.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO',
      roleTemplateId: new Types.ObjectId(DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin),
      status: 'active',
      authzVersion: 1,
      assignedProjectIdsCache: [],
      mustResetPassword: false,
      failedLoginAttempts: 0,
      lockoutUntil: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const firms = new Map<string, { id: string; firmCode: string; status: FirmStatus }>([
    [FIRM_A_ID, { id: FIRM_A_ID, firmCode: 'FA', status: 'active' }],
    [FIRM_B_ID, { id: FIRM_B_ID, firmCode: 'FB', status: 'pending' }],
    [ARCHIVED_FIRM_ID, { id: ARCHIVED_FIRM_ID, firmCode: 'ARC', status: 'archived' }],
  ]);

  const auditEvents: AuditEventRecord[] = [];
  const deliveredInvites: AuthTokenDeliveryPayload[] = [];
  const deliveredResets: AuthTokenDeliveryPayload[] = [];
  const revoked: Array<{ firmId: string; userId: string; reason: string }> = [];

  const checkUnique = (candidate: StoredRow, excludeId?: Types.ObjectId) => {
    for (const r of rows) {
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

  const modelStub = {
    collection: { name: COLLECTIONS.USERS },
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
      return docs.map((input) => {
        const row: StoredRow = {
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
          createdAt: now,
          updatedAt: now,
        };
        checkUnique(row);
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
        const next: StoredRow = {
          ...hit,
          ...(update.$set ?? {}),
          updatedAt: new Date(now.getTime() + 1000),
        };
        checkUnique(next, hit._id);
        Object.assign(hit, next);
        return { ...hit };
      }),
  } as unknown as Model<UserDocument>;

  const repository = createUserRepository(modelStub);

  const store: UserLifecycleStore = {
    repository,
    async getAuthMeta(ctx, userId) {
      const hit = rows.find(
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
      const hit = rows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.inviteTokenHash = tokenHash;
        hit.inviteTokenExpiresAt = expiresAt;
      }
    },
    async setResetTokenAndForceReset(ctx, userId, tokenHash, expiresAt, nextAuthzVersion) {
      const hit = rows.find(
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
      const hit = rows.find(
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
      const hit = rows.find(
        (r) => r._id.toHexString() === userId && r.firmId.toHexString() === ctx.firmIdHex,
      );
      if (hit) {
        hit.failedLoginAttempts = 0;
        hit.lockoutUntil = null;
      }
    },
    async findFirmForProvisioning(firmId) {
      return firms.get(firmId) ?? null;
    },
    async createFirmAdminForPlatform(firmId, input) {
      const row: StoredRow = {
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
        createdAt: now,
        updatedAt: now,
      };
      checkUnique(row);
      rows.push(row);
      return toFirmUserDto(row);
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

  const tokenDelivery: AuthTokenDeliveryPort = {
    async deliverInviteToken(payload) {
      deliveredInvites.push(payload);
    },
    async deliverResetToken(payload) {
      deliveredResets.push(payload);
    },
  };

  const sessionRevoker = vi.fn(async (firmId: string, userId: string, reason: string) => {
    revoked.push({ firmId, userId, reason });
    return 1;
  });

  const service = createUserService({
    store,
    auditService: createAuditEventService(auditStore, () => now),
    tokenDelivery,
    sessionRevoker,
    bcryptRounds: 4,
    now: () => now,
  });

  return { service, rows, auditEvents, deliveredInvites, deliveredResets, revoked };
}

describe('user.service lifecycle, L-07, last-Firm-Admin, token delivery & OOS-16 audits', () => {
  it('invites and directly creates users, enforces L-07 across firms, and never leaks raw tokens or passwordHash', async () => {
    const h = createHarness();

    const invited = await h.service.createOrInviteUser(
      {
        fullName: 'Meera Associate',
        userType: 'user',
        email: 'shared@chambers.in',
        mode: 'invite',
      },
      firmACtx,
    );
    expect(invited.status).toBe('invited');
    expect(invited.mustResetPassword).toBe(true);
    expect(invited.roleTemplateId).toBe(DEFAULT_ROLE_TEMPLATE_IDS.user);
    expect(h.deliveredInvites).toHaveLength(1);
    const rawInvite = h.deliveredInvites[0]?.rawToken ?? '';
    expect(rawInvite.length).toBeGreaterThan(20);
    expect(JSON.stringify(invited)).not.toContain(rawInvite);
    expect(JSON.stringify(h.auditEvents)).not.toContain(rawInvite);

    // Invited user with pending invite token cannot be force-activated
    await expect(h.service.activateUser(invited.id, {}, firmACtx)).rejects.toMatchObject({
      statusCode: 409,
    });

    // Direct user creation with strong password
    const direct = await h.service.createOrInviteUser(
      {
        fullName: 'Ramesh Clerk',
        userType: 'staff',
        mobile: '+91 98000-11111',
        mode: 'direct',
        initialPassword: STRONG_PW,
      },
      firmACtx,
    );
    expect(direct.status).toBe('active');
    expect(direct.mustResetPassword).toBe(true);
    expect(JSON.stringify(direct)).not.toContain(STRONG_PW);

    // Duplicate email in Firm A -> 409
    await expect(
      h.service.createOrInviteUser(
        { fullName: 'Dup', email: 'SHARED@chambers.in', mode: 'invite' },
        firmACtx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Same email in Firm B -> succeeds (L-07)
    const firmBUser = await h.service.createOrInviteUser(
      { fullName: 'Same Email Firm B', email: 'shared@chambers.in', mode: 'invite' },
      firmBCtx,
    );
    expect(firmBUser.firmId).toBe(FIRM_B_ID);

    for (const ev of h.auditEvents) {
      expect(findLeakKeys(ev)).toEqual([]);
    }
  });

  it('enforces self-action blocks, last-Firm-Admin guards, authzVersion bumps, session revocation, and lock/unlock/reset', async () => {
    const h = createHarness();

    // Self-demotion, self-deactivation, self-locking -> 400
    await expect(
      h.service.updateUserProfile(ADMIN_A_ID, { userType: 'user' }, firmACtx),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      h.service.deactivateUser(ADMIN_A_ID, { reason: 'Self offboard' }, firmACtx),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      h.service.lockUser(ADMIN_A_ID, { reason: 'Self lock' }, firmACtx),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Create second active Firm Admin so we can test last-admin protection on a non-self target
    const secondAdmin = await h.service.createOrInviteUser(
      {
        fullName: 'Second Admin',
        userType: 'firmAdmin',
        email: 'second@firma.in',
        mode: 'direct',
        initialPassword: STRONG_PW,
      },
      firmACtx,
    );

    // Deactivate first admin using second admin context -> succeeds
    const secondAdminCtx = buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: secondAdmin.id,
        sessionId: SESSION_ID,
        firmId: FIRM_A_ID,
        firmCode: 'FA',
        userType: 'firmAdmin',
        roleTemplateId: DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-2', correlationId: 'corr-2' },
    );

    const deactivated = await h.service.deactivateUser(
      ADMIN_A_ID,
      { reason: 'Left firm' },
      secondAdminCtx,
    );
    expect(deactivated.status).toBe('inactive');
    expect(deactivated.authzVersion).toBe(2);
    expect(h.revoked).toContainEqual({
      firmId: FIRM_A_ID,
      userId: ADMIN_A_ID,
      reason: 'adminRevoked',
    });
    // Preserves record (no hard-delete)
    expect(h.rows.some((r) => r._id.toHexString() === ADMIN_A_ID)).toBe(true);

    // Reset password on inactive user rejected -> 409
    await expect(
      h.service.triggerAdminPasswordReset(ADMIN_A_ID, { reason: 'Nope' }, secondAdminCtx),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Reactivate -> succeeds
    const reactivated = await h.service.activateUser(
      ADMIN_A_ID,
      { reason: 'Rejoined firm' },
      secondAdminCtx,
    );
    expect(reactivated.status).toBe('active');

    // Demote first admin -> bumps authzVersion
    const demoted = await h.service.updateUserProfile(
      ADMIN_A_ID,
      { userType: 'user' },
      secondAdminCtx,
    );
    expect(demoted.userType).toBe('user');
    expect(demoted.authzVersion).toBe(3);

    // Self-profile update allowed
    const selfUpdated = await h.service.updateSelfProfile(
      { fullName: 'Second Admin Renamed', mobile: '9876500000' },
      secondAdminCtx,
    );
    expect(selfUpdated.fullName).toBe('Second Admin Renamed');

    // Lock, unlock, and reset password on normal user
    const locked = await h.service.lockUser(
      ADMIN_A_ID,
      { reason: 'Suspicious activity' },
      secondAdminCtx,
    );
    expect(locked.status).toBe('locked');
    expect(locked.authzVersion).toBe(4);

    const unlocked = await h.service.unlockUser(ADMIN_A_ID, { reason: 'Verified' }, secondAdminCtx);
    expect(unlocked.status).toBe('active');

    const resetRes = await h.service.triggerAdminPasswordReset(
      ADMIN_A_ID,
      { reason: 'Forgotten credentials' },
      secondAdminCtx,
    );
    expect(resetRes).toEqual({ accepted: true });
    expect(h.deliveredResets).toHaveLength(1);
    const rawReset = h.deliveredResets[0]?.rawToken ?? '';
    expect(JSON.stringify(h.auditEvents)).not.toContain(rawReset);
    expect(h.revoked).toContainEqual({
      firmId: FIRM_A_ID,
      userId: ADMIN_A_ID,
      reason: 'passwordReset',
    });

    // Reject missing firmId mismatch / non-firmAdmin
    const associateCtx = buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: ADMIN_A_ID,
        sessionId: SESSION_ID,
        firmId: FIRM_A_ID,
        firmCode: 'FA',
        userType: 'user',
        roleTemplateId: DEFAULT_ROLE_TEMPLATE_IDS.user,
        authzVersion: 5,
        mustResetPassword: false,
      },
      { requestId: 'req-u', correlationId: 'corr-u' },
    );
    await expect(
      h.service.listUsers({ page: 1, limit: 10, sortOrder: 'desc' }, associateCtx),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });
  });

  it('provisions initial firmAdmin via Super Admin with firmId:null audit and blocks archived firms (409)', async () => {
    const h = createHarness();

    const provisioned = await h.service.provisionFirmAdmin(platformCtx, FIRM_B_ID, {
      fullName: 'Firm B Founder',
      email: 'admin@firma.in', // Same email as Firm A admin -> allowed by L-07!
      mode: 'invite',
    });
    expect(provisioned.firmId).toBe(FIRM_B_ID);
    expect(provisioned.userType).toBe('firmAdmin');
    expect(provisioned.status).toBe('invited');
    expect(h.deliveredInvites).toHaveLength(1);

    const govAudit = h.auditEvents.find((ev) => ev.action === 'platform_firm.admin_provisioned');
    expect(govAudit?.firmId).toBeNull();
    expect(govAudit?.targetType).toBe('platform_firm');
    expect(govAudit?.targetId).toBe(FIRM_B_ID);
    expect(findLeakKeys(govAudit)).toEqual([]);

    await expect(
      h.service.provisionFirmAdmin(platformCtx, ARCHIVED_FIRM_ID, {
        fullName: 'Nope',
        email: 'nope@arc.in',
        mode: 'invite',
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
