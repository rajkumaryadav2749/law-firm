import { timingSafeEqual } from 'node:crypto';

import type { RequestHandler } from 'express';

import { AppError } from '@/utils/appError.js';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@/utils/authCookies.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export interface CsrfMiddlewareOptions {
  allowedOrigins?: readonly string[];
  skipPaths?: readonly string[];
}

function constantTimeTokenMatch(cookieToken: string, headerToken: string): boolean {
  if (!CSRF_TOKEN_PATTERN.test(cookieToken) || !CSRF_TOKEN_PATTERN.test(headerToken)) {
    return false;
  }
  const cookieBuf = Buffer.from(cookieToken, 'utf8');
  const headerBuf = Buffer.from(headerToken, 'utf8');
  if (cookieBuf.length !== headerBuf.length) {
    return false;
  }
  return timingSafeEqual(cookieBuf, headerBuf);
}

/**
 * Modern Double-Submit Cookie + Origin check CSRF middleware (replaces
 * deprecated `csurf`). Safe methods pass immediately; mutating requests must
 * satisfy Origin allow-list (when Origin header is sent and allow-list provided)
 * AND match the non-HttpOnly `lferp_csrf` cookie with `X-CSRF-Token` header.
 */
export function createCsrfMiddleware(options: CsrfMiddlewareOptions = {}): RequestHandler {
  const allowedOriginSet =
    options.allowedOrigins && options.allowedOrigins.length > 0
      ? new Set(options.allowedOrigins)
      : null;
  const skipPathSet = new Set(options.skipPaths ?? []);

  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    if (skipPathSet.has(req.path)) {
      next();
      return;
    }

    const origin = req.get('origin');
    if (origin && allowedOriginSet && !allowedOriginSet.has(origin)) {
      next(AppError.forbidden('CSRF origin check failed'));
      return;
    }

    const cookies = req.cookies as Record<string, unknown> | undefined;
    const rawCookieToken = cookies?.[CSRF_COOKIE_NAME];
    const rawHeaderToken = req.get(CSRF_HEADER_NAME);

    if (typeof rawCookieToken !== 'string' || typeof rawHeaderToken !== 'string') {
      next(AppError.forbidden('Invalid or missing CSRF token'));
      return;
    }

    if (!constantTimeTokenMatch(rawCookieToken, rawHeaderToken)) {
      next(AppError.forbidden('Invalid or missing CSRF token'));
      return;
    }

    next();
  };
}
