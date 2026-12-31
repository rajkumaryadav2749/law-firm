import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';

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
import {
  type AuthSessionRecord,
  type AuthSessionStore,
  createAuthSessionService,
} from '@/services/authSession.service.js';
import { AppError } from '@/utils/appError.js';
import {
  type JwtConfig,
  signFirmAccessToken,
  signFirmRefreshToken,
  verifyFirmAccessToken,
} from '@/utils/jwt.js';
import { hashPassword } from '@/utils/password.js';

const FIRM_A_ID = '65f100000000000000000001';
const FIRM_B_ID = '65f100000000000000000002';
const ROLE_ID = '65f100000000000000000010';
const USER_A_ID = '65f100000000000000000101';
const USER_B_ID = '65f100000000000000000102';
const ADMIN_ID = '65f100000000000000000901';

const PASS_A = 'FirmA#Secret2026!';
const PASS_B = 'FirmB#Secret2026!';
const PASS_NEW = 'Rotated#Secret2027!';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

interface MemoryFixture {
  now: Date;
  firms: Map<string, FirmSummaryRecord>;
  users: Map<string, FirmUserAuthRecord>;
  admins: Map<string, PlatformAdminAuthRecord>;
  sessions: Map<string, AuthSessionRecord>;
  invites: AuthTokenDeliveryPayload[];
  resets: AuthTokenDeliveryPayload[];
  identityStore: AuthIdentityStore;
  sessionStore: AuthSessionStore;
  credentialsService: ReturnType<typeof createAuthCredentialsService>;
  sessionService: ReturnType<typeof createAuthSessionService>;
}

async function createFixture(): Promise<MemoryFixture> {
  const now = new Date('2026-12-31T10:00:00.000Z');
  const [hashA, hashB, hashAdmin] = await Promise.all([
    hashPassword(PASS_A, 4),
    hashPassword(PASS_B, 4),
    hashPassword('Platform#Admin2026!', 4),
  ]);

  const firms = new Map<string, FirmSummaryRecord>([
    [
      FIRM_A_ID,
      { id: FIRM_A_ID, firmCode: 'FA', shortCode: 'FA', displayName: 'Firm A', status: 'active' },
    ],
    [
      FIRM_B_ID,
      { id: FIRM_B_ID, firmCode: 'FB', shortCode: 'FB', displayName: 'Firm B', status: 'active' },
    ],
  ]);

  const users = new Map<string, FirmUserAuthRecord>([
    [
      USER_A_ID,
      {
        id: USER_A_ID,
        firmId: FIRM_A_ID,
        userType: 'user',
        fullName: 'Shared Counsel A',
        normalizedEmail: 'same@chambers.in',
        normalizedMobile: '+919811155555',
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
    ],
    [
      USER_B_ID,
      {
        id: USER_B_ID,
        firmId: FIRM_B_ID,
        userType: 'user',
        fullName: 'Shared Counsel B',
        normalizedEmail: 'same@chambers.in',
        normalizedMobile: '+919811155555',
        passwordHash: hashB,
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
    ],
  ]);

  const admins = new Map<string, PlatformAdminAuthRecord>([
    [
      ADMIN_ID,
      {
        id: ADMIN_ID,
        adminName: 'Root SA',
        normalizedEmail: 'sa@platform.in',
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
  ]);

  const sessions = new Map<string, AuthSessionRecord>();
  const invites: AuthTokenDeliveryPayload[] = [];
  const resets: AuthTokenDeliveryPayload[] = [];

  const identityStore: AuthIdentityStore = {
    async findFirmByCode(code) {
      for (const f of firms.values()) {
        if (f.firmCode === code) return { ...f };
      }
      return null;
    },
    async findFirmById(id) {
      const f = firms.get(id);
      return f ? { ...f } : null;
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      for (const u of users.values()) {
        if (
          u.firmId === firmId &&
          (identifier.kind === 'email'
            ? u.normalizedEmail === identifier.normalized
            : u.normalizedMobile === identifier.normalized)
        ) {
          return { ...u };
        }
      }
      return null;
    },
    async findFirmUserById(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? { ...u } : null;
    },
    async findFirmUserByResetTokenHash(firmId, tokenHash, at) {
      for (const u of users.values()) {
        if (
          u.firmId === firmId &&
          u.resetTokenHash === tokenHash &&
          u.resetTokenExpiresAt &&
          u.resetTokenExpiresAt.getTime() > at.getTime()
        ) {
          return { ...u };
        }
      }
      return null;
    },
    async findFirmUserByInviteTokenHash(firmId, tokenHash, at) {
      for (const u of users.values()) {
        if (
          u.firmId === firmId &&
          u.inviteTokenHash === tokenHash &&
          u.inviteTokenExpiresAt &&
          u.inviteTokenExpiresAt.getTime() > at.getTime()
        ) {
          return { ...u };
        }
      }
      return null;
    },
    async findPlatformAdminByEmail(email) {
      for (const a of admins.values()) {
        if (a.normalizedEmail === email) return { ...a };
      }
      return null;
    },
    async findPlatformAdminById(id) {
      const a = admins.get(id);
      return a ? { ...a } : null;
    },
    async findPlatformAdminByResetTokenHash() {
      return null;
    },
    async findPlatformAdminByInviteTokenHash() {
      return null;
    },
    async recordFailedAttempt(actorType, actorId, firmId, nextAttempts, lockoutUntil) {
      if (actorType !== 'firmUser') return;
      const u = users.get(actorId);
      if (u && u.firmId === firmId) {
        u.failedLoginAttempts = nextAttempts;
        u.lockoutUntil = lockoutUntil;
      }
    },
    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      if (actorType !== 'firmUser') return;
      const u = users.get(actorId);
      if (u && u.firmId === firmId) {
        u.failedLoginAttempts = 0;
        u.lockoutUntil = null;
        u.lastLoginAt = loginAt;
      }
    },
    async setResetToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      if (actorType !== 'firmUser') return;
      const u = users.get(actorId);
      if (u && u.firmId === firmId) {
        u.resetTokenHash = tokenHash;
        u.resetTokenExpiresAt = expiresAt;
      }
    },
    async setInviteToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      if (actorType !== 'firmUser') return;
      const u = users.get(actorId);
      if (u && u.firmId === firmId) {
        u.inviteTokenHash = tokenHash;
        u.inviteTokenExpiresAt = expiresAt;
      }
    },
    async consumeResetTokenAndUpdatePassword(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      at,
    ) {
      if (actorType !== 'firmUser') return false;
      const u = users.get(actorId);
      if (
        !u ||
        u.firmId !== firmId ||
        u.resetTokenHash !== expectedTokenHash ||
        !u.resetTokenExpiresAt ||
        u.resetTokenExpiresAt.getTime() <= at.getTime()
      ) {
        return false;
      }
      u.passwordHash = newPasswordHash;
      u.resetTokenHash = null;
      u.resetTokenExpiresAt = null;
      u.failedLoginAttempts = 0;
      u.lockoutUntil = null;
      u.mustResetPassword = false;
      u.authzVersion += 1;
      return true;
    },
    async consumeInviteTokenAndActivate(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      at,
    ) {
      if (actorType !== 'firmUser') return false;
      const u = users.get(actorId);
      if (
        !u ||
        u.firmId !== firmId ||
        u.inviteTokenHash !== expectedTokenHash ||
        !u.inviteTokenExpiresAt ||
        u.inviteTokenExpiresAt.getTime() <= at.getTime()
      ) {
        return false;
      }
      u.passwordHash = newPasswordHash;
      u.status = 'active';
      u.inviteTokenHash = null;
      u.inviteTokenExpiresAt = null;
      u.failedLoginAttempts = 0;
      u.lockoutUntil = null;
      u.mustResetPassword = false;
      u.authzVersion += 1;
      return true;
    },
    async updatePassword(actorType, actorId, firmId, newPasswordHash) {
      if (actorType !== 'firmUser') return;
      const u = users.get(actorId);
      if (u && u.firmId === firmId) {
        u.passwordHash = newPasswordHash;
        u.mustResetPassword = false;
        u.resetTokenHash = null;
        u.resetTokenExpiresAt = null;
        u.authzVersion += 1;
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
        createdAt: now,
      };
      sessions.set(rec.id, rec);
      return { ...rec };
    },
    async findSessionById(id) {
      const s = sessions.get(id);
      return s ? { ...s } : null;
    },
    async listActiveSessionsForActor(actorType, actorId, firmId) {
      return [...sessions.values()]
        .filter(
          (s) =>
            s.actorType === actorType &&
            s.actorId === actorId &&
            s.firmId === firmId &&
            s.revokedAt === null,
        )
        .map((s) => ({ ...s }));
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

  const tokenDelivery: AuthTokenDeliveryPort = {
    async deliverInviteToken(payload) {
      invites.push(payload);
    },
    async deliverResetToken(payload) {
      resets.push(payload);
    },
  };

  const sessionService = createAuthSessionService({
    sessionStore,
    identityStore,
    jwtConfig: JWT_CONFIG,
    now: () => now,
  });

  const credentialsService = createAuthCredentialsService({
    store: identityStore,
    tokenDelivery,
    bcryptRounds: 4,
    now: () => now,
  });

  return {
    now,
    firms,
    users,
    admins,
    sessions,
    invites,
    resets,
    identityStore,
    sessionStore,
    credentialsService,
    sessionService,
  };
}

describe('session & credential strict single-firm binding (016.3)', () => {
  let fx: MemoryFixture;

  beforeEach(async () => {
    fx = await createFixture();
  });

  it('rejects valid Firm A access JWT when session or live user/firm belongs to Firm B', async () => {
    const identityA = await fx.credentialsService.verifyFirmUserLogin({
      firmCode: 'FA',
      identifier: 'same@chambers.in',
      password: PASS_A,
    });
    const issued = await fx.sessionService.issueSession(identityA);
    const claims = verifyFirmAccessToken(issued.accessToken, JWT_CONFIG);
    const authCtx = {
      actorType: 'firmUser' as const,
      actorId: claims.sub,
      sessionId: claims.sid,
      firmId: claims.firmId,
      firmCode: claims.firmCode,
      userType: claims.userType,
      roleTemplateId: claims.roleTemplateId,
      authzVersion: claims.authzVersion,
      mustResetPassword: claims.mustResetPassword,
    };

    // Baseline passes
    const verifier = fx.sessionService.createLivePrincipalVerifier();
    await expect(verifier(authCtx)).resolves.toBeUndefined();

    // Case 1: Stored session firmId tampered to Firm B
    fx.sessions.get(issued.sessionId)!.firmId = FIRM_B_ID;
    await expect(verifier(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );
    fx.sessions.get(issued.sessionId)!.firmId = FIRM_A_ID;

    // Case 2: Store adapter mistakenly returns Firm B user record for Firm A lookup
    const badUserStore: AuthIdentityStore = {
      ...fx.identityStore,
      async findFirmUserById() {
        return { ...fx.users.get(USER_B_ID)! };
      },
    };
    const badUserSessionService = createAuthSessionService({
      sessionStore: fx.sessionStore,
      identityStore: badUserStore,
      jwtConfig: JWT_CONFIG,
      now: () => fx.now,
    });
    await expect(badUserSessionService.createLivePrincipalVerifier()(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );
    await expect(badUserSessionService.getCurrentActor(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );

    // Case 3: Store adapter mistakenly returns Firm B firm summary for Firm A lookup
    const badFirmStore: AuthIdentityStore = {
      ...fx.identityStore,
      async findFirmById() {
        return { ...fx.firms.get(FIRM_B_ID)! };
      },
    };
    const badFirmSessionService = createAuthSessionService({
      sessionStore: fx.sessionStore,
      identityStore: badFirmStore,
      jwtConfig: JWT_CONFIG,
      now: () => fx.now,
    });
    await expect(badFirmSessionService.createLivePrincipalVerifier()(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );

    // Case 4: Platform Admin live record ID mismatch fails closed
    const badAdminStore: AuthIdentityStore = {
      ...fx.identityStore,
      async findPlatformAdminById() {
        return { ...fx.admins.get(ADMIN_ID)!, id: new Types.ObjectId().toHexString() };
      },
    };
    const adminIdentity = await fx.credentialsService.verifyPlatformAdminLogin({
      email: 'sa@platform.in',
      password: 'Platform#Admin2026!',
    });
    const adminIssued = await fx.sessionService.issueSession(adminIdentity);
    const badAdminSessionService = createAuthSessionService({
      sessionStore: fx.sessionStore,
      identityStore: badAdminStore,
      jwtConfig: JWT_CONFIG,
      now: () => fx.now,
    });
    await expect(
      badAdminSessionService.createLivePrincipalVerifier()({
        actorType: 'platformAdmin',
        actorId: ADMIN_ID,
        sessionId: adminIssued.sessionId,
        firmId: null,
        authzVersion: 1,
        mustResetPassword: false,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );

    // Access token forged for Firm B reusing Firm A sessionId fails closed
    const forgedAccess = signFirmAccessToken(
      {
        sub: USER_A_ID,
        sid: issued.sessionId,
        firmId: FIRM_B_ID,
        firmCode: 'FB',
        userType: 'user',
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
    const forgedClaims = verifyFirmAccessToken(forgedAccess, JWT_CONFIG);
    await expect(
      verifier({
        actorType: 'firmUser',
        actorId: forgedClaims.sub,
        sessionId: forgedClaims.sid,
        firmId: forgedClaims.firmId,
        firmCode: forgedClaims.firmCode,
        userType: forgedClaims.userType,
        roleTemplateId: forgedClaims.roleTemplateId,
        authzVersion: forgedClaims.authzVersion,
        mustResetPassword: forgedClaims.mustResetPassword,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );
  });

  it('rejects refresh rotation & logout when refresh token firmId mismatches session or live user', async () => {
    const identityA = await fx.credentialsService.verifyFirmUserLogin({
      firmCode: 'FA',
      identifier: 'same@chambers.in',
      password: PASS_A,
    });
    const issued = await fx.sessionService.issueSession(identityA);

    // Refresh token carrying Firm B firmId referencing Firm A's sessionId
    const crossFirmRefresh = signFirmRefreshToken(
      {
        sub: USER_A_ID,
        sid: issued.sessionId,
        jti: 'cross-firm-jti-0000000001',
        firmId: FIRM_B_ID,
      },
      JWT_CONFIG,
    );

    // logoutSession must NOT revoke Firm A's session on mismatched firmId claim
    await fx.sessionService.logoutSession({
      actorType: 'firmUser',
      rawRefreshToken: crossFirmRefresh,
    });
    expect(fx.sessions.get(issued.sessionId)?.revokedAt).toBeNull();

    // rotateSession must revoke family and reject with 401
    await expect(
      fx.sessionService.rotateSession({
        actorType: 'firmUser',
        rawRefreshToken: crossFirmRefresh,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(fx.sessions.get(issued.sessionId)?.revocationReason).toBe('tokenReuseDetected');

    // Also prove live user firmId mismatch fails closed in rotateSession
    const issued2 = await fx.sessionService.issueSession(identityA);
    const mismatchedLiveUserStore: AuthIdentityStore = {
      ...fx.identityStore,
      async findFirmUserById() {
        return { ...fx.users.get(USER_B_ID)! };
      },
    };
    const badRotateService = createAuthSessionService({
      sessionStore: fx.sessionStore,
      identityStore: mismatchedLiveUserStore,
      jwtConfig: JWT_CONFIG,
      now: () => fx.now,
    });
    await expect(
      badRotateService.rotateSession({
        actorType: 'firmUser',
        rawRefreshToken: issued2.refreshToken,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(fx.sessions.get(issued2.sessionId)?.revocationReason).toBe('tokenReuseDetected');
  });

  it('revokes strictly Firm A sessions in revokeAllActorSessions leaving Firm B untouched', async () => {
    const idA = await fx.credentialsService.verifyFirmUserLogin({
      firmCode: 'FA',
      identifier: 'same@chambers.in',
      password: PASS_A,
    });
    const idB = await fx.credentialsService.verifyFirmUserLogin({
      firmCode: 'FB',
      identifier: 'same@chambers.in',
      password: PASS_B,
    });

    const sessionA = await fx.sessionService.issueSession(idA);
    const sessionB = await fx.sessionService.issueSession(idB);
    // Synthetic worst-case: even if a Firm B session carried USER_A_ID as actorId
    const syntheticFirmBSameActorId = new Types.ObjectId().toHexString();
    fx.sessions.set(syntheticFirmBSameActorId, {
      ...fx.sessions.get(sessionB.sessionId)!,
      id: syntheticFirmBSameActorId,
      actorId: USER_A_ID,
      firmId: FIRM_B_ID,
    });

    const revoked = await fx.sessionService.revokeAllActorSessions({
      actorType: 'firmUser',
      actorId: USER_A_ID,
      firmId: FIRM_A_ID,
      reason: 'passwordReset',
    });

    expect(revoked).toBe(1);
    expect(fx.sessions.get(sessionA.sessionId)?.revocationReason).toBe('passwordReset');
    expect(fx.sessions.get(sessionB.sessionId)?.revokedAt).toBeNull();
    expect(fx.sessions.get(syntheticFirmBSameActorId)?.revokedAt).toBeNull();
  });

  it('scopes invite/reset tokens strictly by firmCode and preserves single-use integrity', async () => {
    const firmBHashBefore = fx.users.get(USER_B_ID)!.passwordHash;
    fx.users.get(USER_A_ID)!.status = 'invited';

    await fx.credentialsService.issueInviteToken({
      actorType: 'firmUser',
      firmId: FIRM_A_ID,
      firmCode: 'FA',
      actorId: USER_A_ID,
    });
    const inviteToken = fx.invites[0]!.rawToken;

    // Presenting Firm A invite token under Firm B fails
    await expect(
      fx.credentialsService.acceptInvite({
        actorType: 'firmUser',
        firmCode: 'FB',
        token: inviteToken,
        newPassword: PASS_NEW,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(fx.users.get(USER_B_ID)!.passwordHash).toBe(firmBHashBefore);
    expect(fx.users.get(USER_A_ID)!.status).toBe('invited');

    // Presenting Firm A invite token under Firm A succeeds once
    await expect(
      fx.credentialsService.acceptInvite({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: inviteToken,
        newPassword: PASS_NEW,
      }),
    ).resolves.toEqual({ accepted: true });
    expect(fx.users.get(USER_A_ID)!.status).toBe('active');
    expect(fx.users.get(USER_B_ID)!.passwordHash).toBe(firmBHashBefore);

    // Replay under Firm A fails
    await expect(
      fx.credentialsService.acceptInvite({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: inviteToken,
        newPassword: 'Another#Password2028!',
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });

    // Password reset scoped strictly to Firm A
    await fx.credentialsService.requestPasswordReset({
      actorType: 'firmUser',
      firmCode: 'FA',
      identifier: 'same@chambers.in',
    });
    const resetToken = fx.resets[0]!.rawToken;

    await expect(
      fx.credentialsService.confirmPasswordReset({
        actorType: 'firmUser',
        firmCode: 'FB',
        token: resetToken,
        newPassword: PASS_A,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(fx.users.get(USER_B_ID)!.passwordHash).toBe(firmBHashBefore);

    await expect(
      fx.credentialsService.confirmPasswordReset({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: resetToken,
        newPassword: PASS_A,
      }),
    ).resolves.toEqual({ reset: true });
    expect(fx.users.get(USER_B_ID)!.passwordHash).toBe(firmBHashBefore);

    // Replay reset token fails
    await expect(
      fx.credentialsService.confirmPasswordReset({
        actorType: 'firmUser',
        firmCode: 'FA',
        token: resetToken,
        newPassword: PASS_NEW,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });

    // Defense-in-depth: mismatched store return fails closed on login & changePassword
    const leakyStore: AuthIdentityStore = {
      ...fx.identityStore,
      async findFirmUserByIdentifier() {
        return { ...fx.users.get(USER_B_ID)! };
      },
      async findFirmUserById() {
        return { ...fx.users.get(USER_B_ID)! };
      },
    };
    const guardedCreds = createAuthCredentialsService({
      store: leakyStore,
      bcryptRounds: 4,
      now: () => fx.now,
    });
    await expect(
      guardedCreds.verifyFirmUserLogin({
        firmCode: 'FA',
        identifier: 'same@chambers.in',
        password: PASS_B,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    await expect(
      guardedCreds.changePassword({
        actorType: 'firmUser',
        actorId: USER_A_ID,
        firmId: FIRM_A_ID,
        currentPassword: PASS_B,
        newPassword: PASS_NEW,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
  });

  it('locks ONLY Firm A account after 5 failed attempts while Firm B login succeeds with 0 failures', async () => {
    for (let i = 0; i < 5; i += 1) {
      await expect(
        fx.credentialsService.verifyFirmUserLogin({
          firmCode: 'FA',
          identifier: 'same@chambers.in',
          password: 'Wrong#Password!',
        }),
      ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    }

    await expect(
      fx.credentialsService.verifyFirmUserLogin({
        firmCode: 'FA',
        identifier: 'same@chambers.in',
        password: PASS_A,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.RATE_LIMITED });
    expect(fx.users.get(USER_A_ID)!.failedLoginAttempts).toBe(5);
    expect(fx.users.get(USER_A_ID)!.lockoutUntil).not.toBeNull();

    // Firm B account sharing the exact same email & mobile is unaffected
    expect(fx.users.get(USER_B_ID)!.failedLoginAttempts).toBe(0);
    expect(fx.users.get(USER_B_ID)!.lockoutUntil).toBeNull();
    const idB = await fx.credentialsService.verifyFirmUserLogin({
      firmCode: 'FB',
      identifier: 'same@chambers.in',
      password: PASS_B,
    });
    expect(idB.firmId).toBe(FIRM_B_ID);
    expect(idB.actorId).toBe(USER_B_ID);
  });
});
