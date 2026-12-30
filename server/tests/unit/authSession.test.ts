import { beforeEach, describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import type {
  AuthIdentityStore,
  FirmSummaryRecord,
  FirmUserAuthRecord,
  PlatformAdminAuthRecord,
} from '@/services/authCredentials.service.js';
import {
  type AuthSessionRecord,
  type AuthSessionStore,
  createAuthSessionService,
} from '@/services/authSession.service.js';
import { AppError } from '@/utils/appError.js';
import { type JwtConfig, verifyFirmAccessToken } from '@/utils/jwt.js';

const FIRM_A_ID = '65f000000000000000000001';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const ADMIN_ID = '65f000000000000000000901';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

function createMemorySessionStore(): {
  store: AuthSessionStore;
  sessions: Map<string, AuthSessionRecord>;
} {
  const sessions = new Map<string, AuthSessionRecord>();
  let seq = 0;

  const store: AuthSessionStore = {
    async createSession(input) {
      seq += 1;
      const record: AuthSessionRecord = {
        ...input,
        revokedAt: null,
        revocationReason: null,
        rotatedToSessionId: null,
        createdAt: new Date(input.lastActivityAt.getTime() + seq),
      };
      sessions.set(record.id, record);
      return { ...record };
    },
    async findSessionById(sessionId) {
      const s = sessions.get(sessionId);
      return s ? { ...s } : null;
    },
    async listActiveSessionsForActor(actorType, actorId, firmId, now) {
      return [...sessions.values()]
        .filter(
          (s) =>
            s.actorType === actorType &&
            s.actorId === actorId &&
            s.firmId === firmId &&
            s.revokedAt === null &&
            s.expiresAt.getTime() > now.getTime() &&
            s.idleExpiresAt.getTime() > now.getTime(),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((s) => ({ ...s }));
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

  return { store, sessions };
}

function createMemoryIdentityStore(state: {
  firm: FirmSummaryRecord;
  user: FirmUserAuthRecord;
  admin: PlatformAdminAuthRecord;
}): AuthIdentityStore {
  return {
    async findFirmByCode(code) {
      return state.firm.firmCode === code ? state.firm : null;
    },
    async findFirmById(id) {
      return state.firm.id === id ? state.firm : null;
    },
    async findFirmUserByIdentifier(firmId, identifier) {
      if (state.user.firmId !== firmId) return null;
      return identifier.kind === 'email' && state.user.normalizedEmail === identifier.normalized
        ? state.user
        : null;
    },
    async findFirmUserById(firmId, userId) {
      return state.user.firmId === firmId && state.user.id === userId ? state.user : null;
    },
    async findFirmUserByResetTokenHash() {
      return null;
    },
    async findFirmUserByInviteTokenHash() {
      return null;
    },
    async findPlatformAdminByEmail(email) {
      return state.admin.normalizedEmail === email ? state.admin : null;
    },
    async findPlatformAdminById(id) {
      return state.admin.id === id ? state.admin : null;
    },
    async findPlatformAdminByResetTokenHash() {
      return null;
    },
    async findPlatformAdminByInviteTokenHash() {
      return null;
    },
    async recordFailedAttempt() {},
    async recordSuccessfulLogin() {},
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
}

describe('authSession service', () => {
  let now: Date;
  let state: {
    firm: FirmSummaryRecord;
    user: FirmUserAuthRecord;
    admin: PlatformAdminAuthRecord;
  };
  let memSessions: ReturnType<typeof createMemorySessionStore>;
  let service: ReturnType<typeof createAuthSessionService>;

  beforeEach(() => {
    now = new Date('2026-12-30T10:00:00.000Z');
    state = {
      firm: {
        id: FIRM_A_ID,
        firmCode: 'FA',
        shortCode: 'FA',
        displayName: 'Firm A',
        status: 'active',
      },
      user: {
        id: USER_A_ID,
        firmId: FIRM_A_ID,
        userType: 'user',
        fullName: 'Meera A',
        normalizedEmail: 'meera@firma.in',
        normalizedMobile: null,
        passwordHash: '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO',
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
      admin: {
        id: ADMIN_ID,
        adminName: 'Root SA',
        normalizedEmail: 'root@platform.in',
        passwordHash: '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO',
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
    };
    memSessions = createMemorySessionStore();
    service = createAuthSessionService({
      sessionStore: memSessions.store,
      identityStore: createMemoryIdentityStore(state),
      jwtConfig: JWT_CONFIG,
      policy: {
        absoluteTtlMs: 24 * 60 * 60 * 1000,
        idleTtlMs: 2 * 60 * 60 * 1000,
        maxConcurrentSessions: 2,
      },
      now: () => now,
    });
  });

  const firmIdentity = () => ({
    actorType: 'firmUser' as const,
    actorId: USER_A_ID,
    firmId: FIRM_A_ID,
    firmCode: 'FA',
    firmDisplayName: 'Firm A',
    userType: 'user' as const,
    roleTemplateId: ROLE_ID,
    authzVersion: state.user.authzVersion,
    mustResetPassword: false,
    fullName: 'Meera A',
  });

  it('enforces concurrent-session cap by revoking oldest session first', async () => {
    const s1 = await service.issueSession(firmIdentity());
    const s2 = await service.issueSession(firmIdentity());
    const s3 = await service.issueSession(firmIdentity());

    expect(memSessions.sessions.get(s1.sessionId)?.revocationReason).toBe('concurrentCapExceeded');
    expect(memSessions.sessions.get(s2.sessionId)?.revokedAt).toBeNull();
    expect(memSessions.sessions.get(s3.sessionId)?.revokedAt).toBeNull();
  });

  it('rotates preserving absolute expiresAt, slides idleExpiresAt, and revokes entire family on replay', async () => {
    const first = await service.issueSession(firmIdentity());
    const originalExpiresAt = memSessions.sessions.get(first.sessionId)!.expiresAt.getTime();

    now = new Date(now.getTime() + 60 * 60 * 1000);
    const second = await service.rotateSession({
      actorType: 'firmUser',
      rawRefreshToken: first.refreshToken,
    });

    const oldRec = memSessions.sessions.get(first.sessionId)!;
    const newRec = memSessions.sessions.get(second.sessionId)!;
    expect(oldRec.revocationReason).toBe('rotated');
    expect(oldRec.rotatedToSessionId).toBe(second.sessionId);
    expect(newRec.familyId).toBe(oldRec.familyId);
    expect(newRec.expiresAt.getTime()).toBe(originalExpiresAt);
    expect(newRec.idleExpiresAt.getTime()).toBe(now.getTime() + 2 * 60 * 60 * 1000);

    // Replaying old refresh token revokes the entire family including the successor!
    await expect(
      service.rotateSession({
        actorType: 'firmUser',
        rawRefreshToken: first.refreshToken,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });

    expect(memSessions.sessions.get(second.sessionId)?.revocationReason).toBe('tokenReuseDetected');
  });

  it('enforces idle expiry and absolute expiry strictly', async () => {
    const s1 = await service.issueSession(firmIdentity());
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000 + 1);

    await expect(
      service.rotateSession({ actorType: 'firmUser', rawRefreshToken: s1.refreshToken }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(memSessions.sessions.get(s1.sessionId)?.revocationReason).toBe('expired');

    const s2 = await service.issueSession(firmIdentity());
    // Step forward inside idle windows until absolute expiry is reached
    for (let i = 0; i < 12; i += 1) {
      now = new Date(now.getTime() + 2 * 60 * 60 * 1000 - 10_000);
      await service
        .rotateSession({ actorType: 'firmUser', rawRefreshToken: s2.refreshToken })
        .catch(() => undefined);
      break;
    }
    const s3 = await service.issueSession(firmIdentity());
    const rec3 = memSessions.sessions.get(s3.sessionId)!;
    // Set idle beyond absolute to test absolute check directly
    rec3.idleExpiresAt = new Date(rec3.expiresAt.getTime() + 60_000);
    now = new Date(rec3.expiresAt.getTime() + 1);
    await expect(
      service.rotateSession({ actorType: 'firmUser', rawRefreshToken: s3.refreshToken }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(memSessions.sessions.get(s3.sessionId)?.revocationReason).toBe('expired');
  });

  it('verifies live session, inactive user, suspended firm, stale authzVersion, and revokeAll', async () => {
    const verifier = service.createLivePrincipalVerifier();
    const issued = await service.issueSession(firmIdentity());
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

    await expect(verifier(authCtx)).resolves.toBeUndefined();

    state.user.authzVersion = 2;
    await expect(verifier(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );
    state.user.authzVersion = 1;

    state.user.status = 'inactive';
    await expect(verifier(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.ACCOUNT_INACTIVE,
    );
    state.user.status = 'active';

    state.firm.status = 'suspended';
    await expect(verifier(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.FIRM_SUSPENDED,
    );
    state.firm.status = 'active';

    const revokedCount = await service.revokeAllActorSessions({
      actorType: 'firmUser',
      actorId: USER_A_ID,
      firmId: FIRM_A_ID,
      reason: 'passwordReset',
    });
    expect(revokedCount).toBe(1);
    await expect(verifier(authCtx)).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.code === ERROR_CODES.UNAUTHORIZED,
    );
  });
});
