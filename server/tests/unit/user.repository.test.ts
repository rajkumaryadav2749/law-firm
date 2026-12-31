import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { UserDocument } from '@/models/access/user.model.js';
import {
  createUserRepository,
  toFirmUserDto,
  type UserRepository,
} from '@/repositories/user.repository.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f700000000000000000001';
const FIRM_B_ID = '65f700000000000000000002';
const ROLE_ID = '65f700000000000000000010';
const ACTOR_A_ID = '65f700000000000000000101';
const ACTOR_B_ID = '65f700000000000000000102';
const ADMIN_ID = '65f700000000000000000901';
const SESSION_ID = '65f700000000000000000777';
const FAKE_HASH = '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO';

const firmACtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: ACTOR_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_A_ID,
    firmCode: 'FA',
    userType: 'firmAdmin',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-a', correlationId: 'corr-a' },
);

const firmBCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: ACTOR_B_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_B_ID,
    firmCode: 'FB',
    userType: 'firmAdmin',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-b', correlationId: 'corr-b' },
);

const platformCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-p', correlationId: 'corr-p' },
);

type StoredUser = Record<string, unknown> & {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (condition instanceof Types.ObjectId) {
    return value instanceof Types.ObjectId && value.toHexString() === condition.toHexString();
  }
  if (condition instanceof RegExp) {
    return typeof value === 'string' && condition.test(value);
  }
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    const condObj = condition as Record<string, unknown>;
    if ('$ne' in condObj) {
      const target = condObj.$ne;
      if (target instanceof Types.ObjectId && value instanceof Types.ObjectId) {
        return value.toHexString() !== target.toHexString();
      }
      return value !== target;
    }
    if ('$in' in condObj && Array.isArray(condObj.$in)) {
      return condObj.$in.some((item) => matchesCondition(value, item));
    }
  }
  return value === condition;
}

function matchesFilter(doc: StoredUser, filter: Record<string, unknown>): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and' && Array.isArray(cond)) {
      if (!cond.every((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (key === '$or' && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (!matchesCondition(doc[key], cond)) return false;
  }
  return true;
}

function applyProjection(doc: StoredUser, projection: unknown): Record<string, unknown> {
  if (!projection || typeof projection !== 'object') {
    return { ...doc };
  }
  const proj = projection as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, flag] of Object.entries(proj)) {
    if (flag === 1 || flag === true) {
      out[key] = doc[key];
    }
  }
  return out;
}

function createInMemoryUserModel(): {
  model: Model<UserDocument>;
  store: StoredUser[];
  forceNextDuplicateError: (flag: boolean) => void;
} {
  const store: StoredUser[] = [];
  let forceDup = false;
  let seq = 0;

  function assertPartialUnique(candidate: StoredUser, excludeId?: Types.ObjectId) {
    if (forceDup) {
      forceDup = false;
      const err = new Error('E11000 duplicate key') as Error & { code: number };
      err.code = 11000;
      throw err;
    }
    for (const existing of store) {
      if (excludeId && existing._id.toHexString() === excludeId.toHexString()) continue;
      if (existing.firmId.toHexString() !== candidate.firmId.toHexString()) continue;
      if (
        typeof candidate.normalizedEmail === 'string' &&
        existing.normalizedEmail === candidate.normalizedEmail
      ) {
        const err = new Error('E11000 duplicate normalizedEmail') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      if (
        typeof candidate.normalizedMobile === 'string' &&
        existing.normalizedMobile === candidate.normalizedMobile
      ) {
        const err = new Error('E11000 duplicate normalizedMobile') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
    }
  }

  function makeChain(
    executor: () => unknown,
    state: { sort?: Record<string, 1 | -1>; skip?: number; limit?: number } = {},
  ) {
    const chain = {
      sort(s: Record<string, 1 | -1>) {
        state.sort = s;
        return chain;
      },
      skip(n: number) {
        state.skip = n;
        return chain;
      },
      limit(n: number) {
        state.limit = n;
        return chain;
      },
      session() {
        return chain;
      },
      populate() {
        return chain;
      },
      lean() {
        return chain;
      },
      async exec() {
        return executor();
      },
    };
    return chain;
  }

  const stub = {
    collection: { name: COLLECTIONS.USERS },
    findOne(filter: Record<string, unknown>, projection?: unknown) {
      return makeChain(() => {
        const hit = store.find((d) => matchesFilter(d, filter));
        return hit ? applyProjection(hit, projection) : null;
      });
    },
    find(filter: Record<string, unknown>, projection?: unknown) {
      const state: { sort?: Record<string, 1 | -1>; skip?: number; limit?: number } = {};
      return makeChain(() => {
        let rows = store.filter((d) => matchesFilter(d, filter));
        if (state.sort) {
          const [sortField, dir] = Object.entries(state.sort)[0] ?? ['createdAt', -1];
          rows = [...rows].sort((a, b) => {
            const av = String(a[sortField] ?? '');
            const bv = String(b[sortField] ?? '');
            return av < bv ? -dir : av > bv ? dir : 0;
          });
        }
        if (state.skip !== undefined) rows = rows.slice(state.skip);
        if (state.limit !== undefined) rows = rows.slice(0, state.limit);
        return rows.map((r) => applyProjection(r, projection));
      }, state);
    },
    countDocuments(filter: Record<string, unknown>) {
      return makeChain(() => store.filter((d) => matchesFilter(d, filter)).length);
    },
    exists(filter: Record<string, unknown>) {
      return makeChain(() => {
        const hit = store.find((d) => matchesFilter(d, filter));
        return hit ? { _id: hit._id } : null;
      });
    },
    async create(docs: Record<string, unknown>[]) {
      const created: StoredUser[] = [];
      for (const input of docs) {
        seq += 1;
        const ts = new Date(Date.UTC(2026, 11, 31, 6, 0, seq));
        const row: StoredUser = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          lastLoginAt: null,
          failedLoginAttempts: 0,
          resetTokenHash: null,
          inviteTokenHash: null,
          createdAt: ts,
          updatedAt: ts,
        };
        assertPartialUnique(row);
        store.push(row);
        created.push({ ...row });
      }
      return created;
    },
    findOneAndUpdate(
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
      opts?: { projection?: unknown },
    ) {
      return makeChain(() => {
        const hit = store.find((d) => matchesFilter(d, filter));
        if (!hit) return null;
        const next: StoredUser = {
          ...hit,
          ...(update.$set ?? {}),
          updatedAt: new Date(hit.updatedAt.getTime() + 1000),
        };
        assertPartialUnique(next, hit._id);
        Object.assign(hit, next);
        return applyProjection(hit, opts?.projection);
      });
    },
  };

  return {
    model: stub as unknown as Model<UserDocument>,
    store,
    forceNextDuplicateError(flag: boolean) {
      forceDup = flag;
    },
  };
}

describe('UserRepository (L-07 per-firm uniqueness, tenant isolation & OOS-16 DTO)', () => {
  it('allows identical email/mobile in Firm A and Firm B (L-07) and rejects same-firm duplicates & 11000 races', async () => {
    const mem = createInMemoryUserModel();
    const repo: UserRepository = createUserRepository(mem.model);

    const userA = await runWithTenantContext(firmACtx, () =>
      repo.create({
        userType: 'user',
        fullName: 'Shared Identity A',
        email: 'Advocate.Shared@Firm.in',
        mobile: '+91 98000-00001',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      }),
    );

    const userB = await runWithTenantContext(firmBCtx, () =>
      repo.create({
        userType: 'user',
        fullName: 'Shared Identity B',
        email: 'advocate.shared@firm.in',
        mobile: '+919800000001',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      }),
    );

    expect(userA.id).not.toBe(userB.id);
    expect(userA.firmId).toBe(FIRM_A_ID);
    expect(userB.firmId).toBe(FIRM_B_ID);

    // Same-firm duplicate email (different casing/whitespace) -> 409
    await runWithTenantContext(firmACtx, async () => {
      await expect(
        repo.create({
          userType: 'staff',
          fullName: 'Dup Email',
          email: '  ADVOCATE.SHARED@firm.in  ',
          passwordHash: FAKE_HASH,
          roleTemplateId: ROLE_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

      // Same-firm duplicate mobile (different formatting) -> 409
      await expect(
        repo.create({
          userType: 'staff',
          fullName: 'Dup Mobile',
          mobile: '+91 (98000) 00001',
          passwordHash: FAKE_HASH,
          roleTemplateId: ROLE_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

      // MongoDB 11000 race condition -> 409
      mem.forceNextDuplicateError(true);
      await expect(
        repo.create({
          userType: 'staff',
          fullName: 'Race User',
          email: 'race@firm-a.in',
          passwordHash: FAKE_HASH,
          roleTemplateId: ROLE_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });
    });
  });

  it('supports multiple email-only and mobile-only users per firm and blocks empty identifier create/update', async () => {
    const mem = createInMemoryUserModel();
    const repo = createUserRepository(mem.model);

    await runWithTenantContext(firmACtx, async () => {
      const email1 = await repo.create({
        userType: 'user',
        fullName: 'Email One',
        email: 'e1@firm-a.in',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      });
      const email2 = await repo.create({
        userType: 'user',
        fullName: 'Email Two',
        email: 'e2@firm-a.in',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      });
      const mob1 = await repo.create({
        userType: 'staff',
        fullName: 'Mobile One',
        mobile: '9811111111',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      });
      const mob2 = await repo.create({
        userType: 'staff',
        fullName: 'Mobile Two',
        mobile: '9822222222',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
      });
      expect(new Set([email1.id, email2.id, mob1.id, mob2.id]).size).toBe(4);

      await expect(
        repo.create({
          userType: 'staff',
          fullName: 'Missing Both',
          passwordHash: FAKE_HASH,
          roleTemplateId: ROLE_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });

      await expect(repo.updateProfile(email1.id, { email: null })).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
      });

      await expect(repo.updateProfile(email1.id, { email: 'e2@firm-a.in' })).rejects.toMatchObject({
        statusCode: 409,
      });

      const updated = await repo.updateProfile(email1.id, {
        fullName: 'Email One Updated',
        email: 'e1@firm-a.in',
        mobile: '9833333333',
      });
      expect(updated?.fullName).toBe('Email One Updated');
      expect(updated?.mobile).toBe('9833333333');
    });
  });

  it('isolates all reads, counts, updates, search/pagination, and blocks cross-firm / platform / spoofed / secret access', async () => {
    const mem = createInMemoryUserModel();
    const repo = createUserRepository(mem.model);

    const firmAAdmin = await runWithTenantContext(firmACtx, () =>
      repo.create({
        userType: 'firmAdmin',
        fullName: 'Admin A (Lead)',
        email: 'same@shared.in',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
        status: 'active',
      }),
    );
    const firmBAdmin = await runWithTenantContext(firmBCtx, () =>
      repo.create({
        userType: 'firmAdmin',
        fullName: 'Admin B',
        email: 'same@shared.in',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
        status: 'active',
      }),
    );
    await runWithTenantContext(firmBCtx, () =>
      repo.create({
        userType: 'firmAdmin',
        fullName: 'Admin B Two',
        email: 'second@b.in',
        passwordHash: FAKE_HASH,
        roleTemplateId: ROLE_ID,
        status: 'active',
      }),
    );

    // Zero hard-delete or transfer methods exposed
    expect('deleteById' in repo).toBe(false);
    expect('deleteMany' in repo).toBe(false);

    // Missing context & PlatformContext fail closed
    await expect(repo.findById(firmAAdmin.id)).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });
    await runWithPlatformContext(platformCtx, async () => {
      await expect(repo.findById(firmAAdmin.id)).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      });
    });

    await runWithTenantContext(firmACtx, async () => {
      // Cross-firm read/update return null / neutral 404
      expect(await repo.findById(firmBAdmin.id)).toBeNull();
      await expect(repo.findByIdOrThrow(firmBAdmin.id)).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: 'Resource not found',
      });
      expect(await repo.updateProfile(firmBAdmin.id, { fullName: 'Hacked' })).toBeNull();

      // Same identifier resolves strictly to Firm A's doc
      expect((await repo.findByEmail('SAME@shared.in'))?.id).toBe(firmAAdmin.id);
      expect((await repo.findByIdentifier('same@shared.in'))?.id).toBe(firmAAdmin.id);
      expect(await repo.findByEmail('second@b.in')).toBeNull();
      expect(await repo.countActiveFirmAdmins()).toBe(1);

      // Regex-safe search & pagination
      const listRes = await repo.list({
        page: 1,
        limit: 10,
        status: 'active',
        userType: 'firmAdmin',
        search: '(Lead)',
        sortBy: 'fullName',
        sortOrder: 'asc',
      });
      expect(listRes.items.map((u) => u.id)).toEqual([firmAAdmin.id]);
      expect(listRes.meta.total).toBe(1);

      // Spoofed tenant keys & secret field injection rejected fail-closed
      await expect(
        repo.create({
          userType: 'user',
          fullName: 'Spoof',
          email: 'spoof@a.in',
          passwordHash: FAKE_HASH,
          roleTemplateId: ROLE_ID,
          firmId: FIRM_B_ID,
        }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });

      await expect(repo.updateProfile(firmAAdmin.id, { firm_id: FIRM_B_ID })).rejects.toMatchObject(
        { statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION },
      );

      await expect(
        repo.updateProfile(firmAAdmin.id, { passwordHash: 'injected-hash' }),
      ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });
    });

    // Safe DTO strips all secrets/lockout/tracking fields
    const dto = toFirmUserDto({
      _id: new Types.ObjectId(firmAAdmin.id),
      firmId: new Types.ObjectId(FIRM_A_ID),
      userType: 'firmAdmin',
      fullName: 'Admin A',
      email: 'a@firm.in',
      mobile: null,
      roleTemplateId: new Types.ObjectId(ROLE_ID),
      status: 'active',
      assignedProjectIdsCache: [],
      mustResetPassword: false,
      lastLoginAt: null,
      authzVersion: 1,
      passwordHash: 'secret',
      inviteTokenHash: 'secret-inv',
      resetTokenHash: 'secret-rst',
      failedLoginAttempts: 3,
      lockoutUntil: new Date(),
      ipAddress: '10.0.0.1',
      userAgent: 'TestBrowser',
      deviceId: 'dev-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const forbidden of [
      'passwordHash',
      'inviteTokenHash',
      'resetTokenHash',
      'failedLoginAttempts',
      'lockoutUntil',
      'ipAddress',
      'userAgent',
      'deviceId',
    ]) {
      expect(forbidden in dto).toBe(false);
    }
  });
});
