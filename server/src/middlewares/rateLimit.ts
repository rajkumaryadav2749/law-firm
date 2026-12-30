import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';

import { ERROR_CODES } from '@/constants/errorCodes.js';

export interface RateLimiterOptions {
  enabled?: boolean;
  windowMs?: number;
  limit?: number;
  apiPrefix?: string;
}

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_API_LIMIT = 100;
const DEFAULT_AUTH_LIMIT = 10;
const DEFAULT_SENSITIVE_LIMIT = 20;

function sendRateLimitedEnvelope(req: Request, res: Response): void {
  res.status(429).json({
    success: false,
    error: {
      code: ERROR_CODES.RATE_LIMITED,
      message: 'Too many requests. Please try again later.',
      retryable: true,
    },
    requestId: req.requestId ?? '',
  });
}

function buildLimiter(
  options: RateLimiterOptions,
  defaults: { windowMs: number; limit: number },
  skipFn?: (req: Request) => boolean,
): RequestHandler {
  if (options.enabled === false) {
    return (_req, _res, next) => {
      next();
    };
  }

  return rateLimit({
    windowMs: options.windowMs ?? defaults.windowMs,
    limit: options.limit ?? defaults.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: skipFn,
    handler: (req, res) => {
      sendRateLimitedEnvelope(req, res);
    },
  });
}

/**
 * General API baseline rate limiter (skips container liveness probes so
 * health checks are never throttled).
 */
export function createApiRateLimiter(options: RateLimiterOptions = {}): RequestHandler {
  const apiPrefix = options.apiPrefix ?? '/api/v1';
  const healthLivePath = `${apiPrefix}/health/live`;
  const healthReadyPath = `${apiPrefix}/health/ready`;

  return buildLimiter(
    options,
    { windowMs: DEFAULT_WINDOW_MS, limit: DEFAULT_API_LIMIT },
    (req) =>
      req.path === healthLivePath ||
      req.path === healthReadyPath ||
      req.path === '/health/live' ||
      req.path === '/health/ready',
  );
}

/**
 * Stricter rate limiter preset ready for authentication endpoints (P013).
 */
export function createAuthRateLimiter(options: RateLimiterOptions = {}): RequestHandler {
  return buildLimiter(options, { windowMs: DEFAULT_WINDOW_MS, limit: DEFAULT_AUTH_LIMIT });
}

/**
 * Tighter rate limiter preset ready for exports, password-reset, and other
 * high-cost or abuse-sensitive endpoints.
 */
export function createSensitiveActionRateLimiter(options: RateLimiterOptions = {}): RequestHandler {
  return buildLimiter(options, { windowMs: DEFAULT_WINDOW_MS, limit: DEFAULT_SENSITIVE_LIMIT });
}
