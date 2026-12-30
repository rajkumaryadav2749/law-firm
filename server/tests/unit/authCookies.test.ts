import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { parseServerEnv } from '@/config/env.js';
import {
  buildCookiePolicyFromEnv,
  buildCsrfCookieOptions,
  buildRefreshCookieOptions,
  clearCsrfCookie,
  clearRefreshTokenCookie,
  CSRF_COOKIE_NAME,
  extractRefreshTokenCookie,
  FIRM_REFRESH_COOKIE_NAME,
  generateCsrfToken,
  getRefreshCookieName,
  PLATFORM_REFRESH_COOKIE_NAME,
  setCsrfCookie,
  setRefreshTokenCookie,
} from '@/utils/authCookies.js';

describe('authCookies helpers', () => {
  it('builds cookie policy from exact ServerEnv keys and enforces sameSite=none requires secure', () => {
    const env = parseServerEnv({
      NODE_ENV: 'staging',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/law_firm_erp_staging',
      CORS_ORIGIN: 'https://staging.lexerp.in',
      JWT_FIRM_ACCESS_SECRET: 'a'.repeat(64),
      JWT_FIRM_REFRESH_SECRET: 'b'.repeat(64),
      JWT_PLATFORM_ACCESS_SECRET: 'c'.repeat(64),
      JWT_PLATFORM_REFRESH_SECRET: 'd'.repeat(64),
      FIELD_ENCRYPTION_KEY: 'e'.repeat(64),
      COOKIE_SECURE: 'true',
      COOKIE_SAMESITE: 'strict',
      COOKIE_DOMAIN: '.lexerp.in',
      API_PREFIX: '/api/v1/',
    });

    const policy = buildCookiePolicyFromEnv(env);
    expect(policy).toEqual({
      secure: true,
      sameSite: 'strict',
      domain: '.lexerp.in',
      apiPrefix: '/api/v1',
    });

    expect(() =>
      buildRefreshCookieOptions({
        secure: false,
        sameSite: 'none',
        apiPrefix: '/api/v1',
      }),
    ).toThrow(/sameSite="none" requires secure=true/);
  });

  it('builds HttpOnly refresh cookies scoped to /api/v1/auth and non-HttpOnly CSRF cookies', () => {
    const policy = { secure: true, sameSite: 'lax' as const, apiPrefix: '/api/v1' };

    expect(getRefreshCookieName('firmUser')).toBe(FIRM_REFRESH_COOKIE_NAME);
    expect(getRefreshCookieName('platformAdmin')).toBe(PLATFORM_REFRESH_COOKIE_NAME);

    expect(buildRefreshCookieOptions(policy, 604_800_000)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 604_800_000,
    });

    expect(buildCsrfCookieOptions(policy, 604_800_000)).toEqual({
      httpOnly: false,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 604_800_000,
    });

    const csrfToken = generateCsrfToken();
    expect(csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('sets, clears, and extracts cookies safely for both firmUser and platformAdmin', () => {
    const policy = { secure: false, sameSite: 'lax' as const, apiPrefix: '/api/v1' };
    const res = {
      cookie: vi.fn(),
      clearCookie: vi.fn(),
    } as unknown as Response;

    setRefreshTokenCookie(res, 'firmUser', 'firm-rt-value', 1000, policy);
    expect(res.cookie).toHaveBeenCalledWith(
      FIRM_REFRESH_COOKIE_NAME,
      'firm-rt-value',
      expect.objectContaining({ httpOnly: true, path: '/api/v1/auth', maxAge: 1000 }),
    );

    clearRefreshTokenCookie(res, 'platformAdmin', policy);
    expect(res.clearCookie).toHaveBeenCalledWith(
      PLATFORM_REFRESH_COOKIE_NAME,
      expect.objectContaining({ httpOnly: true, path: '/api/v1/auth' }),
    );

    setCsrfCookie(res, 'csrf-value', 2000, policy);
    expect(res.cookie).toHaveBeenCalledWith(
      CSRF_COOKIE_NAME,
      'csrf-value',
      expect.objectContaining({ httpOnly: false, path: '/', maxAge: 2000 }),
    );

    clearCsrfCookie(res, policy);
    expect(res.clearCookie).toHaveBeenCalledWith(
      CSRF_COOKIE_NAME,
      expect.objectContaining({ httpOnly: false, path: '/' }),
    );

    const reqWithCookies = {
      cookies: {
        [FIRM_REFRESH_COOKIE_NAME]: '  rt-123  ',
        [PLATFORM_REFRESH_COOKIE_NAME]: '   ',
      },
    } as unknown as Request;
    expect(extractRefreshTokenCookie(reqWithCookies, 'firmUser')).toBe('rt-123');
    expect(extractRefreshTokenCookie(reqWithCookies, 'platformAdmin')).toBeNull();
    expect(extractRefreshTokenCookie({} as Request, 'firmUser')).toBeNull();
  });
});
