import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type AuthIdentityStore,
  type AuthTokenDeliveryPayload,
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
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  FIRM_REFRESH_COOKIE_NAME,
  PLATFORM_REFRESH_COOKIE_NAME,
} from '@/utils/authCookies.js';
import type { JwtConfig } from '@/utils/jwt.js';
import { hashPassword } from '@/utils/password.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const USER_INVITED_ID = '65f000000000000000000105';
const ADMIN_ID = '65f000000000000000000901';

const PASSWORD_A = 'FirmA#Pass2026';
const PASSWORD_B = 'FirmB#Pass2026';
const PASSWORD_ADMIN = 'Admin#Pass2026';
const PASSWORD_NEW = 'Rotated#Pass2027';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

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

function getSetCookieLine(
  setCookieHeader: string[] | string | undefined,
  name: string,
): string | undefined {
  const lines = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return lines.find((line) => line.startsWith(`${name}=`));
}

describe('/api/v1/auth integration suite', () => {
  let now: Date;
  let deliveredResets: AuthTokenDeliveryPayload[];
  let deliveredInvites: AuthTokenDeliveryPayload[];
  let credentialsService: ReturnType<typeof createAuthCredentialsService>;
  let app: ReturnType<typeof createApp>;

  async function buildFixture(authRateLimitMax = 50) {
    now = new Date('2026-12-30T10:00:00.000Z');
    deliveredResets = [];
    deliveredInvites = [];

    const [hashA, hashB, hashAdmin] = await Promise.all([
      hashPassword(PASSWORD_A, 4),
      hashPassword(PASSWORD_B, 4),
      hashPassword(PASSWORD_ADMIN, 4),
    ]);

    const firms: FirmSummaryRecord[] = [
      { id: FIRM_A_ID, firmCode: 'FA', shortCode: 'FA', displayName: 'Firm A', status: 'active' },
      { id: FIRM_B_ID, firmCode: 'FB', shortCode: 'FB', displayName: 'Firm B', status: 'active' },
    ];
    const users: FirmUserAuthRecord[] = [
      {
        id: USER_A_ID,
        firmId: FIRM_A_ID,
        userType: 'user',
        fullName: 'Meera A',
        normalizedEmail: 'meera@chambers.in',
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
        id: USER_B_ID,
        firmId: FIRM_B_ID,
        userType: 'firmAdmin',
        fullName: 'Meera B',
        normalizedEmail: 'meera@chambers.in',
        normalizedMobile: null,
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
      {
        id: USER_INVITED_ID,
        firmId: FIRM_A_ID,
        userType: 'staff',
        fullName: 'Invited Clerk',
        normalizedEmail: 'clerk@chambers.in',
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
    ];
    const admins: PlatformAdminAuthRecord[] = [
      {
        id: ADMIN_ID,
        adminName: 'Root SA',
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
    ];

    const findUser = (firmId: string, id: string) =>
      users.find((u) => u.firmId === firmId && u.id === id);
    const findAdmin = (id: string) => admins.find((a) => a.id === id);

    const identityStore: AuthIdentityStore = {
      async findFirmByCode(code) {
        return firms.find((f) => f.firmCode === code) ?? null;
      },
      async findFirmById(id) {
        return firms.find((f) => f.id === id) ?? null;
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
      async findFirmUserByResetTokenHash(firmId, tokenHash, ts) {
        return (
          users.find(
            (u) =>
              u.firmId === firmId &&
              u.resetTokenHash === tokenHash &&
              u.resetTokenExpiresAt !== null &&
              u.resetTokenExpiresAt.getTime() > ts.getTime(),
          ) ?? null
        );
      },
      async findFirmUserByInviteTokenHash(firmId, tokenHash, ts) {
        return (
          users.find(
            (u) =>
              u.firmId === firmId &&
              u.inviteTokenHash === tokenHash &&
              u.inviteTokenExpiresAt !== null &&
              u.inviteTokenExpiresAt.getTime() > ts.getTime(),
          ) ?? null
        );
      },
      async findPlatformAdminByEmail(email) {
        return admins.find((a) => a.normalizedEmail === email) ?? null;
      },
      async findPlatformAdminById(id) {
        return findAdmin(id) ?? null;
      },
      async findPlatformAdminByResetTokenHash(tokenHash, ts) {
        return (
          admins.find(
            (a) =>
              a.resetTokenHash === tokenHash &&
              a.resetTokenExpiresAt !== null &&
              a.resetTokenExpiresAt.getTime() > ts.getTime(),
          ) ?? null
        );
      },
      async findPlatformAdminByInviteTokenHash(tokenHash, ts) {
        return (
          admins.find(
            (a) =>
              a.inviteTokenHash === tokenHash &&
              a.inviteTokenExpiresAt !== null &&
              a.inviteTokenExpiresAt.getTime() > ts.getTime(),
          ) ?? null
        );
      },
      async recordFailedAttempt(actorType, actorId, firmId, attempts, lockoutUntil) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (target) {
          target.failedLoginAttempts = attempts;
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
      async setResetToken(actorType, actorId, firmId, hash, expiresAt) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (target) {
          target.resetTokenHash = hash;
          target.resetTokenExpiresAt = expiresAt;
        }
      },
      async setInviteToken(actorType, actorId, firmId, hash, expiresAt) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (target) {
          target.inviteTokenHash = hash;
          target.inviteTokenExpiresAt = expiresAt;
        }
      },
      async consumeResetTokenAndUpdatePassword(actorType, actorId, firmId, tokenHash, newHash, ts) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (
          !target ||
          target.resetTokenHash !== tokenHash ||
          !target.resetTokenExpiresAt ||
          target.resetTokenExpiresAt.getTime() <= ts.getTime()
        ) {
          return false;
        }
        target.passwordHash = newHash;
        target.resetTokenHash = null;
        target.resetTokenExpiresAt = null;
        target.failedLoginAttempts = 0;
        target.lockoutUntil = null;
        target.mustResetPassword = false;
        target.authzVersion += 1;
        return true;
      },
      async consumeInviteTokenAndActivate(actorType, actorId, firmId, tokenHash, newHash, ts) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (
          !target ||
          target.inviteTokenHash !== tokenHash ||
          !target.inviteTokenExpiresAt ||
          target.inviteTokenExpiresAt.getTime() <= ts.getTime()
        ) {
          return false;
        }
        target.passwordHash = newHash;
        target.status = 'active';
        target.inviteTokenHash = null;
        target.inviteTokenExpiresAt = null;
        target.mustResetPassword = false;
        target.authzVersion += 1;
        return true;
      },
      async updatePassword(actorType, actorId, firmId, newHash) {
        const target = actorType === 'firmUser' ? findUser(firmId!, actorId) : findAdmin(actorId);
        if (target) {
          target.passwordHash = newHash;
          target.mustResetPassword = false;
          target.authzVersion += 1;
        }
      },
    };

    const sessions = new Map<string, AuthSessionRecord>();
    let seq = 0;
    const sessionStore: AuthSessionStore = {
      async createSession(input) {
        seq += 1;
        const rec: AuthSessionRecord = {
          ...input,
          revokedAt: null,
          revocationReason: null,
          rotatedToSessionId: null,
          createdAt: new Date(input.lastActivityAt.getTime() + seq),
        };
        sessions.set(rec.id, rec);
        return { ...rec };
      },
      async findSessionById(id) {
        const rec = sessions.get(id);
        return rec ? { ...rec } : null;
      },
      async listActiveSessionsForActor(actorType, actorId, firmId, ts) {
        return [...sessions.values()]
          .filter(
            (s) =>
              s.actorType === actorType &&
              s.actorId === actorId &&
              s.firmId === firmId &&
              s.revokedAt === null &&
              s.expiresAt.getTime() > ts.getTime() &&
              s.idleExpiresAt.getTime() > ts.getTime(),
          )
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
      async revokeSession(id, revokedAt, reason, rotatedTo = null) {
        const s = sessions.get(id);
        if (!s || s.revokedAt !== null) return false;
        s.revokedAt = revokedAt;
        s.revocationReason = reason;
        s.rotatedToSessionId = rotatedTo;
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

    const sessionService = createAuthSessionService({
      sessionStore,
      identityStore,
      jwtConfig: JWT_CONFIG,
      now: () => now,
    });

    credentialsService = createAuthCredentialsService({
      store: identityStore,
      bcryptRounds: 4,
      now: () => now,
      tokenDelivery: {
        deliverResetToken: vi.fn(async (payload) => {
          deliveredResets.push(payload);
        }),
        deliverInviteToken: vi.fn(async (payload) => {
          deliveredInvites.push(payload);
        }),
      },
      onCredentialsInvalidated: async (event) => {
        await sessionService.revokeAllActorSessions({
          actorType: event.actorType,
          actorId: event.actorId,
          firmId: event.firmId,
          reason: event.reason,
        });
      },
    });

    app = createApp({
      logger: createLogger({ enabled: false }),
      enableOpenApiDocs: true,
      corsOrigins: ['http://localhost:5173'],
      rateLimit: { enabled: false },
      auth: {
        credentialsService,
        sessionService,
        jwtConfig: JWT_CONFIG,
        cookiePolicy: { secure: false, sameSite: 'lax', apiPrefix: '/api/v1' },
        allowedOrigins: ['http://localhost:5173'],
        rateLimit: { windowMs: 60_000, limit: authRateLimitMax },
      },
    });
  }

  beforeEach(async () => {
    await buildFixture();
  });

  it('isolates FA/FB logins (L-07), sets HttpOnly refresh cookies without JSON leakage, and serves /me', async () => {
    const loginA = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: PASSWORD_A });

    expect(loginA.status).toBe(200);
    expect(loginA.body.data.accessToken).toBeTypeOf('string');
    expect(loginA.body.data.refreshToken).toBeUndefined();
    expect(loginA.body.data.actor.firmId).toBe(FIRM_A_ID);

    const rtLineA = getSetCookieLine(loginA.headers['set-cookie'], FIRM_REFRESH_COOKIE_NAME);
    expect(rtLineA).toMatch(/HttpOnly/i);
    expect(rtLineA).toMatch(/Path=\/api\/v1\/auth/i);

    const loginB = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FB', identifier: 'meera@chambers.in', password: PASSWORD_B });
    expect(loginB.status).toBe(200);
    expect(loginB.body.data.actor.firmId).toBe(FIRM_B_ID);

    const meA = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginA.body.data.accessToken}`);
    expect(meA.status).toBe(200);
    expect(meA.body.data.actor.firmId).toBe(FIRM_A_ID);
    expect('passwordHash' in meA.body.data.actor).toBe(false);

    const saLogin = await request(app)
      .post('/api/v1/auth/platform/login')
      .send({ email: 'root@platform.in', password: PASSWORD_ADMIN });
    expect(saLogin.status).toBe(200);
    expect(saLogin.body.data.actor.firmId).toBeNull();
    const cookiesA = parseCookies(loginA.headers['set-cookie']);
    const cookiesSA = parseCookies(saLogin.headers['set-cookie']);

    // Cross-issuer refresh cookie cannot refresh platform route
    const crossRefresh = await request(app)
      .post('/api/v1/auth/platform/refresh')
      .set(
        'Cookie',
        `${PLATFORM_REFRESH_COOKIE_NAME}=${cookiesA.get(FIRM_REFRESH_COOKIE_NAME)}; ${CSRF_COOKIE_NAME}=${cookiesSA.get(CSRF_COOKIE_NAME)}`,
      )
      .set(CSRF_HEADER_NAME, cookiesSA.get(CSRF_COOKIE_NAME)!);
    expect(crossRefresh.status).toBe(401);
  });

  it('requires CSRF on refresh, rotates session, and revokes family on refresh replay', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: PASSWORD_A });
    const c1 = parseCookies(loginRes.headers['set-cookie']);
    const rt1 = c1.get(FIRM_REFRESH_COOKIE_NAME)!;
    const csrf1 = c1.get(CSRF_COOKIE_NAME)!;

    const noCsrf = await request(app)
      .post('/api/v1/auth/firm/refresh')
      .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${rt1}; ${CSRF_COOKIE_NAME}=${csrf1}`);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const rotated = await request(app)
      .post('/api/v1/auth/firm/refresh')
      .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${rt1}; ${CSRF_COOKIE_NAME}=${csrf1}`)
      .set(CSRF_HEADER_NAME, csrf1);
    expect(rotated.status).toBe(200);
    const c2 = parseCookies(rotated.headers['set-cookie']);
    const csrf2 = c2.get(CSRF_COOKIE_NAME)!;
    const access2 = rotated.body.data.accessToken as string;

    // Replay superseded refresh cookie rt1 -> triggers reuse detection revoking access2!
    const replay = await request(app)
      .post('/api/v1/auth/firm/refresh')
      .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${rt1}; ${CSRF_COOKIE_NAME}=${csrf2}`)
      .set(CSRF_HEADER_NAME, csrf2);
    expect(replay.status).toBe(401);

    const meAfterReplay = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${access2}`);
    expect(meAfterReplay.status).toBe(401);
  });

  it('handles logout, reset confirm revocation, invite accept, and change password', async () => {
    const login = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: PASSWORD_A });
    const cookies = parseCookies(login.headers['set-cookie']);
    const access = login.body.data.accessToken as string;
    const rt = cookies.get(FIRM_REFRESH_COOKIE_NAME)!;
    const csrf = cookies.get(CSRF_COOKIE_NAME)!;

    const logout = await request(app)
      .post('/api/v1/auth/firm/logout')
      .set('Cookie', `${FIRM_REFRESH_COOKIE_NAME}=${rt}; ${CSRF_COOKIE_NAME}=${csrf}`)
      .set(CSRF_HEADER_NAME, csrf);
    expect(logout.status).toBe(200);
    expect(logout.body.data).toEqual({ loggedOut: true });

    const meAfterLogout = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${access}`);
    expect(meAfterLogout.status).toBe(401);

    // Login again, then reset password -> revokes active session
    const login2 = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: PASSWORD_A });
    const access2 = login2.body.data.accessToken as string;

    const resetReq = await request(app)
      .post('/api/v1/auth/password-reset/request')
      .send({ actorType: 'firmUser', firmCode: 'FA', identifier: 'meera@chambers.in' });
    expect(resetReq.status).toBe(200);
    expect(resetReq.body.data).toEqual({ accepted: true });

    const resetConfirm = await request(app).post('/api/v1/auth/password-reset/confirm').send({
      actorType: 'firmUser',
      firmCode: 'FA',
      token: deliveredResets[0]!.rawToken,
      newPassword: PASSWORD_NEW,
    });
    expect(resetConfirm.status).toBe(200);
    expect(resetConfirm.body.data).toEqual({ reset: true });

    const meAfterReset = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${access2}`);
    expect(meAfterReset.status).toBe(401);

    // Change password revokes active session and clears cookies
    const login3 = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: PASSWORD_NEW });
    const c3 = parseCookies(login3.headers['set-cookie']);
    const changeRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${login3.body.data.accessToken}`)
      .set('Cookie', `${CSRF_COOKIE_NAME}=${c3.get(CSRF_COOKIE_NAME)}`)
      .set(CSRF_HEADER_NAME, c3.get(CSRF_COOKIE_NAME)!)
      .send({ currentPassword: PASSWORD_NEW, newPassword: PASSWORD_A });
    expect(changeRes.status).toBe(200);
    expect(changeRes.body.data).toEqual({ changed: true });

    const meAfterChange = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${login3.body.data.accessToken}`);
    expect(meAfterChange.status).toBe(401);

    // Invite accept activates invited user for login
    await credentialsService.issueInviteToken({
      actorType: 'firmUser',
      firmId: FIRM_A_ID,
      firmCode: 'FA',
      actorId: USER_INVITED_ID,
    });
    const accept = await request(app).post('/api/v1/auth/invite/accept').send({
      actorType: 'firmUser',
      firmCode: 'FA',
      token: deliveredInvites[0]!.rawToken,
      newPassword: PASSWORD_NEW,
    });
    expect(accept.status).toBe(200);
    expect(accept.body.data).toEqual({ activated: true });

    const invitedLogin = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'clerk@chambers.in', password: PASSWORD_NEW });
    expect(invitedLogin.status).toBe(200);
  });

  it('throttles brute-force attempts via auth rate limiter (429) and documents routes in OpenAPI 3.1', async () => {
    const openapiRes = await request(app).get('/api/v1/openapi.json');
    expect(openapiRes.status).toBe(200);
    expect(openapiRes.body.paths['/api/v1/auth/firm/login']).toBeDefined();
    expect(openapiRes.body.paths['/api/v1/auth/platform/login']).toBeDefined();
    expect(openapiRes.body.paths['/api/v1/auth/me']).toBeDefined();
    expect(openapiRes.body.components.securitySchemes.bearerAuth).toBeDefined();

    await buildFixture(2);
    const r1 = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: 'Wrong#Password1' });
    const r2 = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: 'Wrong#Password1' });
    const r3 = await request(app)
      .post('/api/v1/auth/firm/login')
      .send({ firmCode: 'FA', identifier: 'meera@chambers.in', password: 'Wrong#Password1' });
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe(ERROR_CODES.RATE_LIMITED);
  });
});
