import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';

import { parseServerEnv } from '@/config/env.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import {
  assertValidJwtConfig,
  buildJwtConfigFromEnv,
  FIRM_ACCESS_AUDIENCE,
  FIRM_JWT_ISSUER,
  FIRM_REFRESH_AUDIENCE,
  type JwtConfig,
  parseDurationToMs,
  PLATFORM_ACCESS_AUDIENCE,
  PLATFORM_JWT_ISSUER,
  PLATFORM_REFRESH_AUDIENCE,
  signFirmAccessToken,
  signFirmRefreshToken,
  signPlatformAccessToken,
  signPlatformRefreshToken,
  verifyFirmAccessToken,
  verifyFirmRefreshToken,
  verifyPlatformAccessToken,
  verifyPlatformRefreshToken,
} from '@/utils/jwt.js';

const FIRM_ID = '65f000000000000000000001';
const ROLE_ID = '65f000000000000000000010';
const USER_ID = '65f000000000000000000101';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';
const JTI = 'jti-0123456789abcdef0123456789';

const TEST_JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

function expectUnauthorized(fn: () => unknown): void {
  expect(fn).toThrow(AppError);
  try {
    fn();
  } catch (err) {
    expect((err as AppError).code).toBe(ERROR_CODES.UNAUTHORIZED);
    expect((err as AppError).statusCode).toBe(401);
  }
}

describe('dual-issuer JWT utilities', () => {
  it('parses duration strings and positive seconds consistently', () => {
    expect(parseDurationToMs('30s')).toBe(30_000);
    expect(parseDurationToMs('15m')).toBe(900_000);
    expect(parseDurationToMs('2h')).toBe(7_200_000);
    expect(parseDurationToMs('7d')).toBe(604_800_000);
    expect(parseDurationToMs(90)).toBe(90_000);

    expect(() => parseDurationToMs('0m')).toThrow(AppError);
    expect(() => parseDurationToMs('15w')).toThrow(AppError);
    expect(() => parseDurationToMs(-5)).toThrow(AppError);
  });

  it('builds validated JwtConfig from ServerEnv and rejects duplicate/short secrets', () => {
    const env = parseServerEnv({
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/law_firm_erp_test',
      CORS_ORIGIN: 'http://localhost:5173',
      JWT_FIRM_ACCESS_SECRET: TEST_JWT_CONFIG.firmAccessSecret,
      JWT_FIRM_REFRESH_SECRET: TEST_JWT_CONFIG.firmRefreshSecret,
      JWT_PLATFORM_ACCESS_SECRET: TEST_JWT_CONFIG.platformAccessSecret,
      JWT_PLATFORM_REFRESH_SECRET: TEST_JWT_CONFIG.platformRefreshSecret,
    });

    expect(buildJwtConfigFromEnv(env)).toEqual(TEST_JWT_CONFIG);

    expect(() =>
      assertValidJwtConfig({
        ...TEST_JWT_CONFIG,
        firmRefreshSecret: TEST_JWT_CONFIG.firmAccessSecret,
      }),
    ).toThrow(/distinct/);

    expect(() =>
      assertValidJwtConfig({
        ...TEST_JWT_CONFIG,
        platformAccessSecret: 'too-short',
      }),
    ).toThrow(/at least 32 characters/);
  });

  it('round-trips all 4 token types with exact issuer/audience claims', () => {
    const firmAccess = signFirmAccessToken(
      {
        sub: USER_ID,
        sid: SESSION_ID,
        firmId: FIRM_ID,
        firmCode: 'FA',
        userType: 'firmAdmin',
        roleTemplateId: ROLE_ID,
        authzVersion: 3,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    );
    const verifiedFirmAccess = verifyFirmAccessToken(firmAccess, TEST_JWT_CONFIG);
    expect(verifiedFirmAccess).toMatchObject({
      sub: USER_ID,
      sid: SESSION_ID,
      actorType: 'firmUser',
      tokenUse: 'access',
      firmId: FIRM_ID,
      firmCode: 'FA',
      userType: 'firmAdmin',
      roleTemplateId: ROLE_ID,
      authzVersion: 3,
      mustResetPassword: false,
      iss: FIRM_JWT_ISSUER,
      aud: FIRM_ACCESS_AUDIENCE,
    });

    const firmRefresh = signFirmRefreshToken(
      { sub: USER_ID, sid: SESSION_ID, jti: JTI, firmId: FIRM_ID },
      TEST_JWT_CONFIG,
    );
    expect(verifyFirmRefreshToken(firmRefresh, TEST_JWT_CONFIG)).toMatchObject({
      sub: USER_ID,
      sid: SESSION_ID,
      jti: JTI,
      firmId: FIRM_ID,
      actorType: 'firmUser',
      tokenUse: 'refresh',
      iss: FIRM_JWT_ISSUER,
      aud: FIRM_REFRESH_AUDIENCE,
    });

    const platformAccess = signPlatformAccessToken(
      { sub: ADMIN_ID, sid: SESSION_ID, authzVersion: 2, mustResetPassword: true },
      TEST_JWT_CONFIG,
    );
    expect(verifyPlatformAccessToken(platformAccess, TEST_JWT_CONFIG)).toMatchObject({
      sub: ADMIN_ID,
      sid: SESSION_ID,
      actorType: 'platformAdmin',
      tokenUse: 'access',
      firmId: null,
      authzVersion: 2,
      mustResetPassword: true,
      iss: PLATFORM_JWT_ISSUER,
      aud: PLATFORM_ACCESS_AUDIENCE,
    });

    const platformRefresh = signPlatformRefreshToken(
      { sub: ADMIN_ID, sid: SESSION_ID, jti: JTI },
      TEST_JWT_CONFIG,
    );
    expect(verifyPlatformRefreshToken(platformRefresh, TEST_JWT_CONFIG)).toMatchObject({
      sub: ADMIN_ID,
      sid: SESSION_ID,
      jti: JTI,
      actorType: 'platformAdmin',
      tokenUse: 'refresh',
      firmId: null,
      iss: PLATFORM_JWT_ISSUER,
      aud: PLATFORM_REFRESH_AUDIENCE,
    });
  });

  it('blocks cross-issuer reuse, access-vs-refresh misuse, tampered sigs, alg:none, expiry, and non-null platform firmId', () => {
    const firmAccess = signFirmAccessToken(
      {
        sub: USER_ID,
        sid: SESSION_ID,
        firmId: FIRM_ID,
        firmCode: 'FA',
        userType: 'user',
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    );
    const firmRefresh = signFirmRefreshToken(
      { sub: USER_ID, sid: SESSION_ID, jti: JTI, firmId: FIRM_ID },
      TEST_JWT_CONFIG,
    );
    const platformAccess = signPlatformAccessToken(
      { sub: ADMIN_ID, sid: SESSION_ID, authzVersion: 1, mustResetPassword: false },
      TEST_JWT_CONFIG,
    );
    const platformRefresh = signPlatformRefreshToken(
      { sub: ADMIN_ID, sid: SESSION_ID, jti: JTI },
      TEST_JWT_CONFIG,
    );

    expectUnauthorized(() => verifyPlatformAccessToken(firmAccess, TEST_JWT_CONFIG));
    expectUnauthorized(() => verifyFirmAccessToken(platformAccess, TEST_JWT_CONFIG));
    expectUnauthorized(() => verifyFirmAccessToken(firmRefresh, TEST_JWT_CONFIG));
    expectUnauthorized(() => verifyFirmRefreshToken(firmAccess, TEST_JWT_CONFIG));
    expectUnauthorized(() => verifyPlatformAccessToken(platformRefresh, TEST_JWT_CONFIG));
    expectUnauthorized(() => verifyPlatformRefreshToken(platformAccess, TEST_JWT_CONFIG));

    const tampered = `${firmAccess.slice(0, -1)}${firmAccess.endsWith('a') ? 'b' : 'a'}`;
    expectUnauthorized(() => verifyFirmAccessToken(tampered, TEST_JWT_CONFIG));

    const algNoneToken = jwt.sign(
      {
        sid: SESSION_ID,
        actorType: 'firmUser',
        tokenUse: 'access',
        firmId: FIRM_ID,
        firmCode: 'FA',
        userType: 'user',
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
      '',
      {
        algorithm: 'none',
        issuer: FIRM_JWT_ISSUER,
        audience: FIRM_ACCESS_AUDIENCE,
        subject: USER_ID,
      },
    );
    expectUnauthorized(() => verifyFirmAccessToken(algNoneToken, TEST_JWT_CONFIG));

    const expiredToken = jwt.sign(
      {
        sid: SESSION_ID,
        actorType: 'platformAdmin',
        tokenUse: 'access',
        firmId: null,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG.platformAccessSecret,
      {
        algorithm: 'HS256',
        issuer: PLATFORM_JWT_ISSUER,
        audience: PLATFORM_ACCESS_AUDIENCE,
        subject: ADMIN_ID,
        expiresIn: -10,
      },
    );
    expectUnauthorized(() => verifyPlatformAccessToken(expiredToken, TEST_JWT_CONFIG));

    const badPlatformWithFirmId = jwt.sign(
      {
        sid: SESSION_ID,
        actorType: 'platformAdmin',
        tokenUse: 'access',
        firmId: FIRM_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG.platformAccessSecret,
      {
        algorithm: 'HS256',
        issuer: PLATFORM_JWT_ISSUER,
        audience: PLATFORM_ACCESS_AUDIENCE,
        subject: ADMIN_ID,
        expiresIn: 60,
      },
    );
    expectUnauthorized(() => verifyPlatformAccessToken(badPlatformWithFirmId, TEST_JWT_CONFIG));
  });
});
