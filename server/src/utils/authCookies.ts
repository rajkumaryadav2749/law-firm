import { randomBytes } from 'node:crypto';

import type { CookieOptions, Request, Response } from 'express';

import type { ServerEnv } from '@/config/env.js';
import type { SessionActorType } from '@/constants/enums.js';
import { AppError } from '@/utils/appError.js';

export const FIRM_REFRESH_COOKIE_NAME = 'lferp_firm_rt' as const;
export const PLATFORM_REFRESH_COOKIE_NAME = 'lferp_platform_rt' as const;
export const CSRF_COOKIE_NAME = 'lferp_csrf' as const;
export const CSRF_HEADER_NAME = 'x-csrf-token' as const;

export type CookieSameSite = 'strict' | 'lax' | 'none';

export interface CookiePolicyConfig {
  secure: boolean;
  sameSite: CookieSameSite;
  domain?: string;
  apiPrefix: string;
}

function assertCookiePolicy(policy: CookiePolicyConfig): void {
  if (policy.sameSite === 'none' && !policy.secure) {
    throw AppError.validationError('Cookie policy invalid: sameSite="none" requires secure=true');
  }
}

function normalizeApiPrefix(apiPrefix: string): string {
  const trimmed = apiPrefix.trim();
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
}

/**
 * Builds cookie policy strictly from validated `ServerEnv` keys
 * (`COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN`, `API_PREFIX`).
 */
export function buildCookiePolicyFromEnv(env: ServerEnv): CookiePolicyConfig {
  const policy: CookiePolicyConfig = {
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAMESITE,
    apiPrefix: normalizeApiPrefix(env.API_PREFIX),
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
  assertCookiePolicy(policy);
  return policy;
}

export function getRefreshCookieName(actorType: SessionActorType): string {
  return actorType === 'firmUser' ? FIRM_REFRESH_COOKIE_NAME : PLATFORM_REFRESH_COOKIE_NAME;
}

export function buildRefreshCookieOptions(
  policy: CookiePolicyConfig,
  maxAgeMs?: number,
): CookieOptions {
  assertCookiePolicy(policy);
  const options: CookieOptions = {
    httpOnly: true,
    secure: policy.secure,
    sameSite: policy.sameSite,
    path: `${normalizeApiPrefix(policy.apiPrefix)}/auth`,
    ...(policy.domain ? { domain: policy.domain } : {}),
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
  return options;
}

export function buildCsrfCookieOptions(
  policy: CookiePolicyConfig,
  maxAgeMs?: number,
): CookieOptions {
  assertCookiePolicy(policy);
  const options: CookieOptions = {
    httpOnly: false,
    secure: policy.secure,
    sameSite: policy.sameSite,
    path: '/',
    ...(policy.domain ? { domain: policy.domain } : {}),
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
  return options;
}

/**
 * Generates a 32-byte cryptographically random base64url CSRF double-submit token.
 */
export function generateCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

export function setRefreshTokenCookie(
  res: Response,
  actorType: SessionActorType,
  rawToken: string,
  maxAgeMs: number,
  policy: CookiePolicyConfig,
): void {
  res.cookie(
    getRefreshCookieName(actorType),
    rawToken,
    buildRefreshCookieOptions(policy, maxAgeMs),
  );
}

export function clearRefreshTokenCookie(
  res: Response,
  actorType: SessionActorType,
  policy: CookiePolicyConfig,
): void {
  res.clearCookie(getRefreshCookieName(actorType), buildRefreshCookieOptions(policy));
}

export function setCsrfCookie(
  res: Response,
  csrfToken: string,
  maxAgeMs: number,
  policy: CookiePolicyConfig,
): void {
  res.cookie(CSRF_COOKIE_NAME, csrfToken, buildCsrfCookieOptions(policy, maxAgeMs));
}

export function clearCsrfCookie(res: Response, policy: CookiePolicyConfig): void {
  res.clearCookie(CSRF_COOKIE_NAME, buildCsrfCookieOptions(policy));
}

/**
 * Safely extracts the refresh token cookie for the specified actor scope.
 */
export function extractRefreshTokenCookie(
  req: Request,
  actorType: SessionActorType,
): string | null {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const raw = cookies?.[getRefreshCookieName(actorType)];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}
