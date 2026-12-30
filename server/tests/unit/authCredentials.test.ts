import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type AuthIdentityStore,
  type AuthTokenDeliveryPayload,
  type AuthTokenDeliveryPort,
  createAuthCredentialsService,
  type FirmSummaryRecord,
  type FirmUserAuthRecord,
  type PlatformAdminAuthRecord,
} from '@/services/authCredentials.service.js';
import { AppError } from '@/utils/appError.js';
import { hashPassword } from '@/utils/password.js';
import {
  acceptInviteSchema,
  changePasswordSchema,
  confirmPasswordResetSchema,
  firmLoginSchema,
  platformAdminLoginSchema,
  requestPasswordResetSchema,
} from '@/validations/auth.validation.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const FIRM_S_ID = '65f000000000000000000003';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const USER_S_ID = '65f000000000000000000103';
const USER_INACTIVE_ID = '65f000000000000000000104';
const USER_INVITED_ID = '65f000000000000000000105';
const ADMIN_ID = '65f000000000000000000901';

const PASSWORD_A = 'FirmA#Pass2026';
const PASSWORD_B = 'FirmB#Pass2026';
const PASSWORD_ADMIN = 'Admin#Pass2026';
const PASSWORD_NEW = 'Rotated#Pass2027';

function createInMemoryStore(fixtures: {
  firms: FirmSummaryRecord[];
  users: FirmUserAuthRecord[];
  admins: PlatformAdminAuthRecord[];
}): AuthIdentityStore {
  const firms = fixtures.firms.map((f) => ({ ...f }));
  const users = fixtures.users.map((u) => ({ ...u }));
  const admins = fixtures.admins.map((a) => ({ ...a }));

  const findUser = (firmId: string, actorId: string) =>
    users.find((u) => u.firmId === firmId && u.id === actorId);
  const findAdmin = (actorId: string) => admins.find((a) => a.id === actorId);

  return {
    async findFirmByCode(firmCode) {
      return firms.find((f) => f.firmCode === firmCode) ?? null;
    },
    async findFirmById(firmId) {
      return firms.find((f) => f.id === firmId) ?? null;
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      return (
        users.find((u) =>
          identifier.kind === 'email'
            ? u.firmId === firmId && u.normalizedEmail === identifier.normalized
            : u.firmId === firmId && u.normalizedMobile === identifier.normalized,
        ) ?? null
      );
    },
    async findFirmUserById(firmId, userId) {
      return findUser(firmId, userId) ?? null;
    },
    async findFirmUserByResetTokenHash(firmId, tokenHash, now) {
      return (
        users.find(
          (u) =>
            u.firmId === firmId &&
            u.resetTokenHash === tokenHash &&
            u.resetTokenExpiresAt !== null &&
            u.resetTokenExpiresAt.getTime() > now.getTime(),
        ) ?? null
      );
    },
    async findFirmUserByInviteTokenHash(firmId, tokenHash, now) {
      return (
        users.find(
          (u) =>
            u.firmId === firmId &&
            u.inviteTokenHash === tokenHash &&
            u.inviteTokenExpiresAt !== null &&
            u.inviteTokenExpiresAt.getTime() > now.getTime(),
        ) ?? null
      );
    },
    async findPlatformAdminByEmail(normalizedEmail) {
      return admins.find((a) => a.normalizedEmail === normalizedEmail) ?? null;
    },
    async findPlatformAdminById(adminId) {
      return findAdmin(adminId) ?? null;
    },
    async findPlatformAdminByResetTokenHash(tokenHash, now) {
      return (
        admins.find(
          (a) =>
            a.resetTokenHash === tokenHash &&
            a.resetTokenExpiresAt !== null &&
            a.resetTokenExpiresAt.getTime() > now.getTime(),
        ) ?? null
      );
    },
    async findPlatformAdminByInviteTokenHash(tokenHash, now) {
      return (
        admins.find(
          (a) =>
            a.inviteTokenHash === tokenHash &&
            a.inviteTokenExpiresAt !== null &&
            a.inviteTokenExpiresAt.getTime() > now.getTime(),
        ) ?? null
      );
    },
    async recordFailedAttempt(actorType, actorId, firmId, nextAttempts, lockoutUntil) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (target) {
        target.failedLoginAttempts = nextAttempts;
        target.lockoutUntil = lockoutUntil;
      }
    },
    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (target) {
        target.failedLoginAttempts = 0;
        target.lockoutUntil = null;
        target.lastLoginAt = loginAt;
      }
    },
    async setResetToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (target) {
        target.resetTokenHash = tokenHash;
        target.resetTokenExpiresAt = expiresAt;
      }
    },
    async setInviteToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (target) {
        target.inviteTokenHash = tokenHash;
        target.inviteTokenExpiresAt = expiresAt;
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
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (
        !target ||
        target.resetTokenHash !== expectedTokenHash ||
        !target.resetTokenExpiresAt ||
        target.resetTokenExpiresAt.getTime() <= now.getTime()
      ) {
        return false;
      }
      target.passwordHash = newPasswordHash;
      target.resetTokenHash = null;
      target.resetTokenExpiresAt = null;
      target.failedLoginAttempts = 0;
      target.lockoutUntil = null;
      target.mustResetPassword = false;
      target.authzVersion += 1;
      return true;
    },
    async consumeInviteTokenAndActivate(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      now,
    ) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (
        !target ||
        target.inviteTokenHash !== expectedTokenHash ||
        !target.inviteTokenExpiresAt ||
        target.inviteTokenExpiresAt.getTime() <= now.getTime()
      ) {
        return false;
      }
      target.passwordHash = newPasswordHash;
      target.status = 'active';
      target.inviteTokenHash = null;
      target.inviteTokenExpiresAt = null;
      target.failedLoginAttempts = 0;
      target.lockoutUntil = null;
      target.mustResetPassword = false;
      target.authzVersion += 1;
      return true;
    },
    async updatePassword(actorType, actorId, firmId, newPasswordHash) {
      const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
      if (target) {
        target.passwordHash = newPasswordHash;
        target.mustResetPassword = false;
        target.resetTokenHash = null;
        target.resetTokenExpiresAt = null;
        target.authzVersion += 1;
      }
    },
  };
}

function expectAppErrorCode(err: unknown, code: string): void {
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
}

describe('authCredentials service', () => {
  let currentTime = new Date('2026-12-30T10:00:00.000Z');
  let deliveredResets: AuthTokenDeliveryPayload[];
  let deliveredInvites: AuthTokenDeliveryPayload[];
  let delivery: AuthTokenDeliveryPort;
  let store: AuthIdentityStore;
  let service: ReturnType<typeof createAuthCredentialsService>;

  beforeEach(async () => {
    currentTime = new Date('2026-12-30T10:00:00.000Z');
    deliveredResets = [];
    deliveredInvites = [];
    delivery = {
      deliverResetToken: vi.fn(async (payload) => {
        deliveredResets.push(payload);
      }),
      deliverInviteToken: vi.fn(async (payload) => {
        deliveredInvites.push(payload);
      }),
    };

    const [hashA, hashB, hashAdmin] = await Promise.all([
      hashPassword(PASSWORD_A, 4),
      hashPassword(PASSWORD_B, 4),
      hashPassword(PASSWORD_ADMIN, 4),
    ]);

    store = createInMemoryStore({
      firms: [
        { id: FIRM_A_ID, firmCode: 'FA', shortCode: 'FA', displayName: 'Firm A', status: 'active' },
        { id: FIRM_B_ID, firmCode: 'FB', shortCode: 'FB', displayName: 'Firm B', status: 'active' },
        {
          id: FIRM_S_ID,
          firmCode: 'FS',
          shortCode: 'FS',
          displayName: 'Suspended Firm',
          status: 'suspended',
        },
      ],
      users: [
        {
          id: USER_A_ID,
          firmId: FIRM_A_ID,
          userType: 'user',
          fullName: 'Meera Firm A',
          normalizedEmail: 'meera@chambers.in',
          normalizedMobile: '+919876543210',
          passwordHash: hashA,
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
        },
        {
          id: USER_B_ID,
          firmId: FIRM_B_ID,
          userType: 'firmAdmin',
          fullName: 'Meera Firm B',
          normalizedEmail: 'meera@chambers.in',
          normalizedMobile: '+919876543210',
          passwordHash: hashB,
          roleTemplateId: ROLE_ID,
          status: 'active',
          authzVersion: 2,
          mustResetPassword: false,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
          lastLoginAt: null,
        },
        {
          id: USER_S_ID,
          firmId: FIRM_S_ID,
          userType: 'user',
          fullName: 'Suspended Tenant User',
          normalizedEmail: 'user@suspended.in',
          normalizedMobile: null,
          passwordHash: hashA,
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
        },
        {
          id: USER_INACTIVE_ID,
          firmId: FIRM_A_ID,
          userType: 'staff',
          fullName: 'Inactive Clerk',
          normalizedEmail: 'inactive@chambers.in',
          normalizedMobile: null,
          passwordHash: hashA,
          roleTemplateId: ROLE_ID,
          status: 'inactive',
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
        {
          id: USER_INVITED_ID,
          firmId: FIRM_A_ID,
          userType: 'user',
          fullName: 'Invited Associate',
          normalizedEmail: 'invitee@chambers.in',
          normalizedMobile: null,
          passwordHash: hashA,
          roleTemplateId: ROLE_ID,
          status: 'invited',
          authzVersion: 1,
          mustResetPassword: true,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
          lastLoginAt: null,
        },
      ],
      admins: [
        {
          id: ADMIN_ID,
          adminName: 'Super Admin',
          normalizedEmail: 'root@platform.in',
          passwordHash: hashAdmin,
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
    });

    service = createAuthCredentialsService({
      store,
      tokenDelivery: delivery,
      bcryptRounds: 4,
      now: () => currentTime,
    });
  });

  it('resolves identical email/mobile strictly per firm (L-07) and isolates platform admin logins', async () => {
    const firmAByEmail = await service.verifyFirmUserLogin({
      firmCode: 'fa',
      identifier: 'MEERA@CHAMBERS.IN',
      password: PASSWORD_A,
    });
    expect(firmAByEmail.actorType).toBe('firmUser');
    expect(firmAByEmail.firmId).toBe(FIRM_A_ID);
    expect(firmAByEmail.actorId).toBe(USER_A_ID);
    expect('passwordHash' in firmAByEmail).toBe(false);

    const firmBByMobile = await service.verifyFirmUserLogin({
      firmCode: 'FB',
      identifier: '+91 98765-43210',
      password: PASSWORD_B,
    });
    expect(firmBByMobile.firmId).toBe(FIRM_B_ID);
    expect(firmBByMobile.actorId).toBe(USER_B_ID);

    const admin = await service.verifyPlatformAdminLogin({
      email: 'ROOT@PLATFORM.IN',
      password: PASSWORD_ADMIN,
    });
    expect(admin.actorType).toBe('platformAdmin');
    expect(admin.firmId).toBeNull();
    expect(admin.actorId).toBe(ADMIN_ID);

    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'FA',
        identifier: 'root@platform.in',
        password: PASSWORD_ADMIN,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });

    await expect(
      service.verifyPlatformAdminLogin({
        email: 'meera@chambers.in',
        password: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });
  });

  it('locks account on 5th failed attempt and recovers after 15-minute lockout expires', async () => {
    for (let i = 0; i < 5; i += 1) {
      await expect(
        service.verifyFirmUserLogin({
          firmCode: 'FA',
          identifier: 'meera@chambers.in',
          password: 'Wrong#Password1',
        }),
      ).rejects.toSatisfy((err) => {
        expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
        return true;
      });
    }

    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'FA',
        identifier: 'meera@chambers.in',
        password: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.RATE_LIMITED);
      return true;
    });

    currentTime = new Date(currentTime.getTime() + 15 * 60 * 1000 + 1000);
    const recovered = await service.verifyFirmUserLogin({
      firmCode: 'FA',
      identifier: 'meera@chambers.in',
      password: PASSWORD_A,
    });
    expect(recovered.actorId).toBe(USER_A_ID);

    const stored = await store.findFirmUserById(FIRM_A_ID, USER_A_ID);
    expect(stored?.failedLoginAttempts).toBe(0);
    expect(stored?.lockoutUntil).toBeNull();
  });

  it('returns FIRM_SUSPENDED and ACCOUNT_INACTIVE only after password proof, avoiding unauthenticated probing', async () => {
    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'FS',
        identifier: 'user@suspended.in',
        password: 'Wrong#Password1',
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });

    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'FS',
        identifier: 'user@suspended.in',
        password: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.FIRM_SUSPENDED);
      return true;
    });

    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'FA',
        identifier: 'inactive@chambers.in',
        password: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.ACCOUNT_INACTIVE);
      return true;
    });

    await expect(
      service.verifyFirmUserLogin({
        firmCode: 'NOFIRM',
        identifier: 'meera@chambers.in',
        password: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });
  });

  it('supports zero-enumeration password reset, single-use enforcement, expiry, and authzVersion bump', async () => {
    const unknown = await service.requestPasswordReset({
      actorType: 'firmUser',
      firmCode: 'FA',
      identifier: 'ghost@chambers.in',
    });
    expect(unknown).toEqual({ accepted: true });
    expect(deliveredResets).toHaveLength(0);

    const known = await service.requestPasswordReset({
      actorType: 'firmUser',
      firmCode: 'FA',
      identifier: 'meera@chambers.in',
    });
    expect(known).toEqual({ accepted: true });
    expect(deliveredResets).toHaveLength(1);
    const firstToken = deliveredResets[0]!.rawToken;

    const storedAfterReq = await store.findFirmUserById(FIRM_A_ID, USER_A_ID);
    expect(storedAfterReq?.resetTokenHash).not.toBe(firstToken);
    expect(storedAfterReq?.resetTokenHash).toMatch(/^[0-9a-f]{64}$/);

    const confirmed = await service.confirmPasswordReset({
      actorType: 'firmUser',
      firmCode: 'FA',
      token: firstToken,
      newPassword: PASSWORD_NEW,
    });
    expect(confirmed).toEqual({ reset: true });

    const updated = await store.findFirmUserById(FIRM_A_ID, USER_A_ID);
    expect(updated?.authzVersion).toBe(2);
    expect(updated?.failedLoginAttempts).toBe(0);
    expect(updated?.resetTokenHash).toBeNull();

    await expect(
      service.confirmPasswordReset({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: firstToken,
        newPassword: 'Another#Pass2028',
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });

    await service.requestPasswordReset({
      actorType: 'platformAdmin',
      identifier: 'root@platform.in',
    });
    const adminToken = deliveredResets[1]!.rawToken;
    currentTime = new Date(currentTime.getTime() + 31 * 60 * 1000);
    await expect(
      service.confirmPasswordReset({
        actorType: 'platformAdmin',
        token: adminToken,
        newPassword: PASSWORD_NEW,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });
  });

  it('issues and accepts single-use invites transitioning invited -> active', async () => {
    const issued = await service.issueInviteToken({
      actorType: 'firmUser',
      firmId: FIRM_A_ID,
      firmCode: 'FA',
      actorId: USER_INVITED_ID,
    });
    expect(issued.issued).toBe(true);
    expect('rawToken' in issued).toBe(false);
    expect(deliveredInvites).toHaveLength(1);
    const inviteToken = deliveredInvites[0]!.rawToken;

    const accepted = await service.acceptInvite({
      actorType: 'firmUser',
      firmCode: 'FA',
      token: inviteToken,
      newPassword: PASSWORD_NEW,
    });
    expect(accepted).toEqual({ accepted: true });

    const user = await store.findFirmUserById(FIRM_A_ID, USER_INVITED_ID);
    expect(user?.status).toBe('active');
    expect(user?.mustResetPassword).toBe(false);
    expect(user?.authzVersion).toBe(2);

    await expect(
      service.acceptInvite({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: inviteToken,
        newPassword: 'Another#Pass2028',
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });
  });

  it('validates changePassword current proof, forbids reuse, and increments authzVersion', async () => {
    await expect(
      service.changePassword({
        actorType: 'firmUser',
        actorId: USER_A_ID,
        firmId: FIRM_A_ID,
        currentPassword: 'Wrong#Password1',
        newPassword: PASSWORD_NEW,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.UNAUTHORIZED);
      return true;
    });

    await expect(
      service.changePassword({
        actorType: 'firmUser',
        actorId: USER_A_ID,
        firmId: FIRM_A_ID,
        currentPassword: PASSWORD_A,
        newPassword: PASSWORD_A,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.VALIDATION_ERROR);
      return true;
    });

    await expect(
      service.changePassword({
        actorType: 'platformAdmin',
        actorId: ADMIN_ID,
        firmId: FIRM_A_ID,
        currentPassword: PASSWORD_ADMIN,
        newPassword: PASSWORD_NEW,
      }),
    ).rejects.toSatisfy((err) => {
      expectAppErrorCode(err, ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      return true;
    });

    const changed = await service.changePassword({
      actorType: 'firmUser',
      actorId: USER_A_ID,
      firmId: FIRM_A_ID,
      currentPassword: PASSWORD_A,
      newPassword: PASSWORD_NEW,
    });
    expect(changed).toEqual({ changed: true });

    const user = await store.findFirmUserById(FIRM_A_ID, USER_A_ID);
    expect(user?.authzVersion).toBe(2);
  });

  it('validates strict Zod auth DTO schemas and rejects injected firmId or extra keys', () => {
    expect(
      firmLoginSchema.safeParse({
        firmCode: 'FA',
        identifier: 'meera@chambers.in',
        password: PASSWORD_A,
      }).success,
    ).toBe(true);
    expect(
      firmLoginSchema.safeParse({
        firmCode: 'FA',
        identifier: 'meera@chambers.in',
        password: PASSWORD_A,
        firmId: FIRM_B_ID,
      }).success,
    ).toBe(false);

    expect(
      platformAdminLoginSchema.safeParse({
        email: 'root@platform.in',
        password: PASSWORD_ADMIN,
        roleTemplateId: ROLE_ID,
      }).success,
    ).toBe(false);

    expect(
      requestPasswordResetSchema.safeParse({
        actorType: 'firmUser',
        identifier: 'meera@chambers.in',
      }).success,
    ).toBe(false);
    expect(
      requestPasswordResetSchema.safeParse({
        actorType: 'platformAdmin',
        firmCode: 'FA',
        identifier: 'root@platform.in',
      }).success,
    ).toBe(false);
    expect(
      confirmPasswordResetSchema.safeParse({
        actorType: 'platformAdmin',
        token: 'opaque-token',
        newPassword: PASSWORD_NEW,
      }).success,
    ).toBe(true);
    expect(
      acceptInviteSchema.safeParse({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: 'opaque-token',
        newPassword: PASSWORD_NEW,
      }).success,
    ).toBe(true);
    expect(
      changePasswordSchema.safeParse({
        currentPassword: PASSWORD_A,
        newPassword: PASSWORD_NEW,
        authzVersion: 99,
      }).success,
    ).toBe(false);
  });
});
