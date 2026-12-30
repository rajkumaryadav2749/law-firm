import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';
export const CORRELATION_ID_HEADER = 'x-correlation-id';

const SAFE_TRACE_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Accepts an incoming request/correlation identifier ONLY when it matches a
 * strict safe allow-list; rejects CRLF, spaces, overly short/long, or special
 * characters to prevent log/header injection.
 */
export function resolveSafeTraceId(rawValue: unknown, fallback?: string): string {
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (SAFE_TRACE_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return fallback ?? randomUUID();
}

/**
 * Assigns validated `requestId` and `correlationId` onto `req` and echoes both
 * headers on every HTTP response (including 404s and error envelopes).
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = resolveSafeTraceId(req.headers[REQUEST_ID_HEADER]);
  const correlationId = resolveSafeTraceId(req.headers[CORRELATION_ID_HEADER], requestId);

  req.requestId = requestId;
  req.correlationId = correlationId;

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Correlation-Id', correlationId);

  next();
}
