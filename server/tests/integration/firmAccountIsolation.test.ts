import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { UserDocument } from '@/models/access/user.model.js';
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
} from '@/services/authCredentials.service.js';
import {
  type AuthSessionRecord,
  type AuthSessionStore,
  createAuthSessionService,
} from '@/services/authSession.service.js';
import {
  createPlatformFirmService,
  type PlatformFirmDto,
  type PlatformFirmStore,
} from '@/services/platformFirm.service.js';
import {
  createUserService,
  DEFAULT_ROLE_TEMPLATE_IDS,
  type UserLifecycleStore,
} from '@/services/user.service.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  FIRM_REFRESH_COOKIE_NAME,
} from '@/utils/authCookies.js';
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

const FIRM_A_ID = '65f200000000000000000001';
const FIRM_B_ID = '65f200000000000000000002';

const SHARED_EMAIL_A = 'Partner.Shared@Chambers.in';
const SHARED_EMAIL_B = 'partner.shared@chambers.in';
const SHARED_MOBILE_A = '+91 98111-55555';
const SHARED_MOBILE_B = '+919811155555';

const PASS_A = 'FirmA#Pass123!';
const PASS_B = 'FirmB#Pass456!';
const PASS_CO_ADMIN = 'CoAdmin#Pass999!';
const PASS_ONLY_A = 'OnlyA#Pass789!';
const PASS_RESET_A = 'FirmA#Reset2027!';
const PASS_CHANGED_A = 'FirmA#Changed2028!';

const LEAK_KEYS = new Set([
  'passwordhash',
  'invitetokenhash',
  'resettokenhash',
  'refreshtokenhash',
  'ip',
  'ipaddress',
  'useragent',
  'deviceid',
]);

function findLeakKeys(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(findLeakKeys);
  const hits: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (LEAK_KEYS.has(k.toLowerCase())) hits.push(k);
    hits.push(...findLeakKeys(v));
  }
  return hits;
}

function parseSetCookies(setCookieHeader: string[] | string | undefined): {
  cookieHeader: string;
  csrfToken: string;
  refreshToken: string;
} {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const pairs: string[] = [];
  let csrfToken = '';
  let refreshToken = '';

  for (const raw of list) {
    const [pair] = raw.split(';');
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = pair.slice(0, eqIndex).trim();
    const val = pair.slice(eqIndex + 1).trim();
    pairs.push(`${name}=${val}`);
    if (name === CSRF_COOKIE_NAME) csrfToken = decodeURIComponent(val);
    if (name === FIRM_REFRESH_COOKIE_NAME) refreshToken = decodeURIComponent(val);
  }

  return { cookieHeader: pairs.join('; '), csrfToken, refreshToken };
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

async function buildIsolationHarness() {
  const clock = new Date('2026-12-31T10:00:00.000Z');
  const [hashA, hashB, hashCoAdmin, hashOnlyA] = await Promise.all([
    hashPassword(PASS_A, 4),
    hashPassword(PASS_B, 4),
    hashPassword(PASS_CO_ADMIN, 4),
    hashPassword(PASS_ONLY_A, 4),
  ]);

  const firms = new Map<string, PlatformFirmDto>([
    [
      FIRM_A_ID,
      {
        id: FIRM_A_ID,
        firmCode: 'FA',
        shortCode: 'FA',
        legalName: 'Alpha Chambers LLP',
        displayName: 'Alpha Chambers',
        status: 'active',
        onboardedAt: clock,
        archivedAt: null,
        createdAt: clock,
        updatedAt: clock,
      },
    ],
    [
      FIRM_B_ID,
      {
        id: FIRM_B_ID,
        firmCode: 'FB',
        shortCode: 'FB',
        legalName: 'Beta Advocates LLP',
        displayName: 'Beta Advocates',
        status: 'active',
        onboardedAt: clock,
        archivedAt: null,
        createdAt: clock,
        updatedAt: clock,
      },
    ],
  ]);

  const sharedAId = new Types.ObjectId();
  const sharedBId = new Types.ObjectId();
  const coAdminAId = new Types.ObjectId();
  const onlyAId = new Types.ObjectId();

  const users: StoredUserRow[] = [
    {
      _id: sharedAId,
      firmId: new Types.ObjectId(FIRM_A_ID),
      userType: 'firmAdmin',
      fullName: 'Partner Shared (Firm A)',
      email: SHARED_EMAIL_A,
      normalizedEmail: 'partner.shared@chambers.in',
      mobile: SHARED_MOBILE_A,
      normalizedMobile: '+919811155555',
      passwordHash: hashA,
      roleTemplateId: new Types.ObjectId(DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin),
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      failedLoginAttempts: 0,
      lockoutUntil: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      lastLoginAt: null,
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: sharedBId,
      firmId: new Types.ObjectId(FIRM_B_ID),
      userType: 'firmAdmin',
      fullName: 'Partner Shared (Firm B)',
      email: SHARED_EMAIL_B,
      normalizedEmail: 'partner.shared@chambers.in',
      mobile: SHARED_MOBILE_B,
      normalizedMobile: '+919811155555',
      passwordHash: hashB,
      roleTemplateId: new Types.ObjectId(DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin),
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      failedLoginAttempts: 0,
      lockoutUntil: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      lastLoginAt: null,
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: coAdminAId,
      firmId: new Types.ObjectId(FIRM_A_ID),
      userType: 'firmAdmin',
      fullName: 'Co-Admin Firm A',
      email: 'co.admin@chambers.in',
      normalizedEmail: 'co.admin@chambers.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: hashCoAdmin,
      roleTemplateId: new Types.ObjectId(DEFAULT_ROLE_TEMPLATE_IDS.firmAdmin),
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      failedLoginAttempts: 0,
      lockoutUntil: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      lastLoginAt: null,
      createdAt: clock,
      updatedAt: clock,
    },
    {
      _id: onlyAId,
      firmId: new Types.ObjectId(FIRM_A_ID),
      userType: 'user',
      fullName: 'Firm A Only Associate',
      email: 'only.firma@chambers.in',
      normalizedEmail: 'only.firma@chambers.in',
      mobile: null,
      normalizedMobile: null,
      passwordHash: hashOnlyA,
      roleTemplateId: new Types.ObjectId(DEFAULT_ROLE_TEMPLATE_IDS.user),
      status: 'active',
      mustResetPassword: false,
      authzVersion: 1,
      assignedProjectIdsCache: [],
      failedLoginAttempts: 0,
      lockoutUntil: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      lastLoginAt: null,
      createdAt: clock,
      updatedAt: clock,
    },
  ];

  const sessions = new Map<string, AuthSessionRecord>();
  const auditEvents: AuditEventRecord[] = [];
  const deliveredResets: AuthTokenDeliveryPayload[] = [];
  const deliveredInvites: AuthTokenDeliveryPayload[] = [];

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
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = users.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        Object.assign(hit, update.$set ?? {}, { updatedAt: clock });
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
    async findPlatformAdminByEmail() {
      return null;
    },
    async findPlatformAdminById() {
      return null;
    },
    async findPlatformAdminByResetTokenHash() {
      return null;
    },
    async findPlatformAdminByInviteTokenHash() {
      return null;
    },
    async recordFailedAttempt(actorType, actorId, firmId, nextAttempts, lockoutUntil) {
      if (actorType !== 'firmUser') return;
      const hit = users.find(
        (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
      );
      if (hit) {
        hit.failedLoginAttempts = nextAttempts;
        hit.lockoutUntil = lockoutUntil;
      }
    },
    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      if (actorType !== 'firmUser') return;
      const hit = users.find(
        (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
      );
      if (hit) {
        hit.failedLoginAttempts = 0;
        hit.lockoutUntil = null;
        hit.lastLoginAt = loginAt;
      }
    },
    async setResetToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      if (actorType !== 'firmUser') return;
      const hit = users.find(
        (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
      );
      if (hit) {
        hit.resetTokenHash = tokenHash;
        hit.resetTokenExpiresAt = expiresAt;
      }
    },
    async setInviteToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      if (actorType !== 'firmUser') return;
      const hit = users.find(
        (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
      );
      if (hit) {
        hit.inviteTokenHash = tokenHash;
        hit.inviteTokenExpiresAt = expiresAt;
      }
    },
    async consumeResetTokenAndUpdatePassword(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      now,
    ) {
      if (actorType !== 'firmUser') return false;
      const hit = users.find(
        (u) =>
          u._id.toHexString() === actorId &&
          u.firmId.toHexString() === firmId &&
          u.resetTokenHash === expectedTokenHash &&
          u.resetTokenExpiresAt instanceof Date &&
          u.resetTokenExpiresAt.getTime() > now.getTime(),
      );
      if (!hit) return false;
      hit.passwordHash = newPasswordHash;
      hit.resetTokenHash = null;
      hit.resetTokenExpiresAt = null;
      hit.failedLoginAttempts = 0;
      hit.lockoutUntil = null;
      hit.mustResetPassword = false;
      hit.authzVersion = (hit.authzVersion as number) + 1;
      return true;
    },
    async consumeInviteTokenAndActivate() {
      return false;
    },
    async updatePassword(actorType, actorId, firmId, newPasswordHash) {
      if (actorType !== 'firmUser') return;
      const hit = users.find(
        (u) => u._id.toHexString() === actorId && u.firmId.toHexString() === firmId,
      );
      if (hit) {
        hit.passwordHash = newPasswordHash;
        hit.mustResetPassword = false;
        hit.resetTokenHash = null;
        hit.resetTokenExpiresAt = null;
        hit.authzVersion = (hit.authzVersion as number) + 1;
      }
    },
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
    async revokeSession(id, revokedAt, reason, rotatedToSessionId = null) {
      const s = sessions.get(id);
      if (!s || s.revokedAt !== null) return false;
      s.revokedAt = revokedAt;
      s.revocationReason = reason;
      s.rotatedToSessionId = rotatedToSessionId;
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

  const tokenDelivery: AuthTokenDeliveryPort = {
    async deliverResetToken(payload) {
      deliveredResets.push(payload);
    },
    async deliverInviteToken(payload) {
      deliveredInvites.push(payload);
    },
  };

  const sessionService = createAuthSessionService({
    sessionStore,
    identityStore,
    jwtConfig: JWT_CONFIG,
    now: () => clock,
  });

  const credentialsService = createAuthCredentialsService({
    store: identityStore,
    tokenDelivery,
    onCredentialsInvalidated: async (event) => {
      await sessionService.revokeAllActorSessions({
        actorType: event.actorType,
        actorId: event.actorId,
        firmId: event.firmId,
        reason: event.reason,
      });
    },
    bcryptRounds: 4,
    now: () => clock,
  });

  const auditService = createAuditEventService(auditStore, () => clock);
  const platformFirmService = createPlatformFirmService({
    store: firmStore,
    auditService,
    now: () => clock,
  });
  const userService = createUserService({
    store: userLifecycleStore,
    auditService,
    tokenDelivery,
    sessionRevoker: async (firmId, userId, reason) =>
      sessionService.revokeAllActorSessions({
        actorType: 'firmUser',
        actorId: userId,
        firmId,
        reason,
      }),
    bcryptRounds: 4,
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
    platformFirms: {
      platformFirmService,
      userService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
    firmProfile: {
      platformFirmService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
    users: {
      userService,
      jwtConfig: JWT_CONFIG,
      verifyLivePrincipal,
    },
  });

  return {
    app,
    firms,
    users,
    sessions,
    auditEvents,
    deliveredResets,
    deliveredInvites,
    sharedAId: sharedAId.toHexString(),
    sharedBId: sharedBId.toHexString(),
    onlyAId: onlyAId.toHexString(),
  };
}

describe('One-firm-per-account/session & anti-firm-switching security suite (016.3)', () => {
  it('enforces L-07 separate per-firm auth, anti-firm-switching (RC-08), concurrency, and OOS-16 hygiene', async () => {
    const h = await buildIsolationHarness();

    // 1. Separate per-firm authentication with identical email & mobile
    const loginA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_A,
    });
    expect(loginA.status).toBe(200);
    expect(loginA.body.data.actor.firmId).toBe(FIRM_A_ID);
    expect(loginA.body.data.actor.firmCode).toBe('FA');
    expect(loginA.body.data.actor.actorId).toBe(h.sharedAId);
    const tokenA = loginA.body.data.accessToken as string;
    const cookiesA = parseSetCookies(loginA.headers['set-cookie']);

    const loginB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: SHARED_EMAIL_B,
      password: PASS_B,
    });
    expect(loginB.status).toBe(200);
    expect(loginB.body.data.actor.firmId).toBe(FIRM_B_ID);
    expect(loginB.body.data.actor.firmCode).toBe('FB');
    expect(loginB.body.data.actor.actorId).toBe(h.sharedBId);
    expect(loginB.body.data.actor.actorId).not.toBe(loginA.body.data.actor.actorId);
    const tokenB = loginB.body.data.accessToken as string;

    // Cross-firm password & firm-A-only user produce identical generic 401
    const wrongPwOnB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: SHARED_EMAIL_B,
      password: PASS_A,
    });
    const wrongPwOnA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_B,
    });
    const onlyAOnB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: 'only.firma@chambers.in',
      password: PASS_ONLY_A,
    });
    expect(wrongPwOnB.status).toBe(401);
    expect(wrongPwOnA.status).toBe(401);
    expect(onlyAOnB.status).toBe(401);
    expect(onlyAOnB.body.error.message).toBe(wrongPwOnB.body.error.message);

    // Mobile login binds strictly to matching firm + own password (exact normalized format '+919811155555')
    const mobA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_MOBILE_A,
      password: PASS_A,
    });
    const mobB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: SHARED_MOBILE_B,
      password: PASS_B,
    });
    const mobAWrongPw = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_MOBILE_B,
      password: PASS_B,
    });
    const mobMissingPrefix = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: '9811155555',
      password: PASS_B,
    });
    expect(mobA.status).toBe(200);
    expect(mobA.body.data.actor.firmCode).toBe('FA');
    expect(mobB.status).toBe(200);
    expect(mobB.body.data.actor.firmCode).toBe('FB');
    expect(mobAWrongPw.status).toBe(401);
    expect(mobMissingPrefix.status).toBe(401);

    // 2. Concurrent dual-firm requests exhibit zero AsyncLocalStorage bleed
    const [meA, meB, profA, profB, selfA, selfB] = await Promise.all([
      request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`),
      request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenB}`),
      request(h.app).get('/api/v1/firm/profile').set('Authorization', `Bearer ${tokenA}`),
      request(h.app).get('/api/v1/firm/profile').set('Authorization', `Bearer ${tokenB}`),
      request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenA}`),
      request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenB}`),
    ]);
    expect(meA.body.data.actor.firmId).toBe(FIRM_A_ID);
    expect(meB.body.data.actor.firmId).toBe(FIRM_B_ID);
    expect(profA.body.data.firm.firmCode).toBe('FA');
    expect(profB.body.data.firm.firmCode).toBe('FB');
    expect(selfA.body.data.user.id).toBe(h.sharedAId);
    expect(selfB.body.data.user.id).toBe(h.sharedBId);

    // 3. Anti-firm-switching routes (RC-08) & OpenAPI hygiene (RC-08, OOS-06)
    for (const switchPath of [
      '/api/v1/auth/switch-firm',
      '/api/v1/auth/firm/switch',
      '/api/v1/firm/switch',
      '/api/v1/users/switch-firm',
    ]) {
      const res = await request(h.app)
        .post(switchPath)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ firmCode: 'FB', firmId: FIRM_B_ID });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
    }

    const openApiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openApiRes.status).toBe(200);
    for (const routePath of Object.keys(openApiRes.body.paths as Record<string, unknown>)) {
      expect(routePath.toLowerCase()).not.toMatch(/switch|impersonat|bulk|csv/);
    }

    // Spoofed tenant keys/headers rejected with 403 without echoing Firm B ID
    const spoofChecks = await Promise.all([
      request(h.app)
        .get(`/api/v1/firm/profile?firmId=${FIRM_B_ID}`)
        .set('Authorization', `Bearer ${tokenA}`),
      request(h.app)
        .get(`/api/v1/users/me?tenant_id=${FIRM_B_ID}`)
        .set('Authorization', `Bearer ${tokenA}`),
      request(h.app)
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Firm-Id', FIRM_B_ID),
      request(h.app)
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Tenant-Id', FIRM_B_ID),
      request(h.app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fullName: 'Tamper', firm_id: FIRM_B_ID }),
      request(h.app)
        .patch(`/api/v1/users/${h.onlyAId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fullName: 'Tamper', tenantId: FIRM_B_ID }),
    ]);
    for (const res of spoofChecks) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect(JSON.stringify(res.body)).not.toContain(FIRM_B_ID);
    }

    // Unknown firmCode / targetFirmId rejected by strict DTO validation (400)
    for (const res of await Promise.all([
      request(h.app)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fullName: 'Attempt', firmCode: 'FB' }),
      request(h.app)
        .patch(`/api/v1/users/${h.onlyAId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fullName: 'Attempt', targetFirmId: FIRM_B_ID }),
    ])) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }

    // Firm A refresh cookie rotates strictly into Firm A even with X-Firm-Id / firmCode: 'FB'
    const refreshRes = await request(h.app)
      .post('/api/v1/auth/firm/refresh')
      .set('Cookie', cookiesA.cookieHeader)
      .set(CSRF_HEADER_NAME, cookiesA.csrfToken)
      .set('X-Firm-Id', FIRM_B_ID)
      .send({ firmCode: 'FB' });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.actor.firmId).toBe(FIRM_A_ID);
    expect(refreshRes.body.data.actor.firmCode).toBe('FA');

    // OOS-16 & secret leak hygiene check across responses, sessions, and audit events
    for (const payload of [
      loginA.body,
      loginB.body,
      refreshRes.body,
      meA.body,
      profA.body,
      selfA.body,
    ]) {
      expect(findLeakKeys(payload)).toEqual([]);
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain(PASS_A);
      expect(serialized).not.toContain(PASS_B);
      expect(serialized).not.toContain(cookiesA.refreshToken);
    }
    for (const s of h.sessions.values()) {
      const { refreshTokenHash, ...sessionMeta } = s;
      expect(refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(refreshTokenHash).not.toBe(cookiesA.refreshToken);
      expect(findLeakKeys(sessionMeta)).toEqual([]);
    }
    for (const ev of h.auditEvents) {
      expect(findLeakKeys(ev)).toEqual([]);
    }
  });

  it('keeps lockout, self/admin reset, change-password, deactivate, lock, and firm suspension strictly isolated per firm', async () => {
    const h = await buildIsolationHarness();

    const loginA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_A,
    });
    const loginB = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FB',
      identifier: SHARED_EMAIL_B,
      password: PASS_B,
    });
    const loginCoAdmin = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: 'co.admin@chambers.in',
      password: PASS_CO_ADMIN,
    });

    let tokenA = loginA.body.data.accessToken as string;
    const tokenB = loginB.body.data.accessToken as string;
    const coAdminToken = loginCoAdmin.body.data.accessToken as string;

    // A. Brute-force lockout in Firm A (429) leaves Firm B login healthy (200)
    for (let i = 0; i < 5; i += 1) {
      await request(h.app).post('/api/v1/auth/firm/login').send({
        firmCode: 'FA',
        identifier: SHARED_EMAIL_A,
        password: 'Wrong#Password!',
      });
    }
    expect(
      (
        await request(h.app).post('/api/v1/auth/firm/login').send({
          firmCode: 'FA',
          identifier: SHARED_EMAIL_A,
          password: PASS_A,
        })
      ).status,
    ).toBe(429);
    expect(
      (
        await request(h.app).post('/api/v1/auth/firm/login').send({
          firmCode: 'FB',
          identifier: SHARED_EMAIL_B,
          password: PASS_B,
        })
      ).status,
    ).toBe(200);

    // B. Self-service password reset in Firm A rejects Firm B confirm, revokes ONLY Firm A
    await request(h.app).post('/api/v1/auth/password-reset/request').send({
      actorType: 'firmUser',
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
    });
    const selfResetToken = h.deliveredResets[0]!.rawToken;
    expect(
      (
        await request(h.app).post('/api/v1/auth/password-reset/confirm').send({
          actorType: 'firmUser',
          firmCode: 'FB',
          token: selfResetToken,
          newPassword: PASS_RESET_A,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(h.app).post('/api/v1/auth/password-reset/confirm').send({
          actorType: 'firmUser',
          firmCode: 'FA',
          token: selfResetToken,
          newPassword: PASS_RESET_A,
        })
      ).status,
    ).toBe(200);
    expect(
      (await request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(401);
    expect(
      (await request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenB}`)).status,
    ).toBe(200);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenB}`))
        .status,
    ).toBe(200);

    // Re-login Firm A with reset password & test admin-triggered password reset
    const reLoginA = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_RESET_A,
    });
    expect(reLoginA.status).toBe(200);
    tokenA = reLoginA.body.data.accessToken as string;

    const adminResetRes = await request(h.app)
      .post(`/api/v1/users/${h.sharedAId}/reset-password`)
      .set('Authorization', `Bearer ${coAdminToken}`)
      .send({ reason: 'Firm A rotation check' });
    expect(adminResetRes.status).toBe(200);
    const adminResetToken = h.deliveredResets[1]!.rawToken;
    expect(JSON.stringify(adminResetRes.body)).not.toContain(adminResetToken);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenA}`))
        .status,
    ).toBe(401);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenB}`))
        .status,
    ).toBe(200);

    // Confirm admin reset in Firm A, log in, then test POST /auth/change-password
    expect(
      (
        await request(h.app).post('/api/v1/auth/password-reset/confirm').send({
          actorType: 'firmUser',
          firmCode: 'FA',
          token: adminResetToken,
          newPassword: PASS_A,
        })
      ).status,
    ).toBe(200);
    const reLoginA2 = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_A,
    });
    tokenA = reLoginA2.body.data.accessToken as string;
    const cookiesA2 = parseSetCookies(reLoginA2.headers['set-cookie']);

    const changeRes = await request(h.app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Cookie', cookiesA2.cookieHeader)
      .set(CSRF_HEADER_NAME, cookiesA2.csrfToken)
      .send({ currentPassword: PASS_A, newPassword: PASS_CHANGED_A });
    expect(changeRes.status).toBe(200);
    expect(
      (await request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(401);
    expect(
      (await request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenB}`)).status,
    ).toBe(200);

    // C. Locking and deactivating Firm A shared partner leaves Firm B active (200)
    const reLoginA3 = await request(h.app).post('/api/v1/auth/firm/login').send({
      firmCode: 'FA',
      identifier: SHARED_EMAIL_A,
      password: PASS_CHANGED_A,
    });
    tokenA = reLoginA3.body.data.accessToken as string;

    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${h.sharedAId}/lock`)
          .set('Authorization', `Bearer ${coAdminToken}`)
          .send({ reason: 'Review lock' })
      ).status,
    ).toBe(200);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenA}`))
        .status,
    ).toBe(401);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenB}`))
        .status,
    ).toBe(200);

    expect(
      (
        await request(h.app)
          .post(`/api/v1/users/${h.sharedAId}/deactivate`)
          .set('Authorization', `Bearer ${coAdminToken}`)
          .send({ reason: 'Resigned from Firm A' })
      ).status,
    ).toBe(200);
    expect(
      (await request(h.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenB}`)).status,
    ).toBe(200);

    // D. Suspending Firm A blocks Firm A co-admin (403) while Firm B stays 200
    h.firms.get(FIRM_A_ID)!.status = 'suspended';
    const suspendedRes = await request(h.app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${coAdminToken}`);
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.body.error.code).toBe(ERROR_CODES.FIRM_SUSPENDED);
    expect(
      (await request(h.app).get('/api/v1/users/me').set('Authorization', `Bearer ${tokenB}`))
        .status,
    ).toBe(200);

    // Zero raw secrets or IP/device keys in any audit event
    for (const ev of h.auditEvents) {
      expect(findLeakKeys(ev)).toEqual([]);
      const serialized = JSON.stringify(ev);
      expect(serialized).not.toContain(selfResetToken);
      expect(serialized).not.toContain(adminResetToken);
      expect(serialized).not.toContain(PASS_CHANGED_A);
    }
  });
});
