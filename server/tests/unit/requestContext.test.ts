import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { requestContextMiddleware, resolveSafeTraceId } from '@/middlewares/requestContext.js';

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function runMiddleware(headers: Record<string, string | undefined>) {
  const responseHeaders = new Map<string, string>();
  const req = { headers } as unknown as Request;
  const res = {
    setHeader: vi.fn((key: string, value: string) => {
      responseHeaders.set(key.toLowerCase(), value);
    }),
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;

  requestContextMiddleware(req, res, next);
  return { req, responseHeaders, next };
}

describe('requestContextMiddleware', () => {
  it('propagates valid incoming X-Request-Id and X-Correlation-Id headers', () => {
    const { req, responseHeaders, next } = runMiddleware({
      'x-request-id': 'req_abc-123.45',
      'x-correlation-id': 'corr_xyz-678.90',
    });

    expect(req.requestId).toBe('req_abc-123.45');
    expect(req.correlationId).toBe('corr_xyz-678.90');
    expect(responseHeaders.get('x-request-id')).toBe('req_abc-123.45');
    expect(responseHeaders.get('x-correlation-id')).toBe('corr_xyz-678.90');
    expect(next).toHaveBeenCalledOnce();
  });

  it('defaults correlationId to requestId when correlation header is absent or invalid', () => {
    const { req, responseHeaders } = runMiddleware({
      'x-request-id': 'req_valid-9999',
      'x-correlation-id': 'bad\r\ninjected-header',
    });

    expect(req.requestId).toBe('req_valid-9999');
    expect(req.correlationId).toBe('req_valid-9999');
    expect(responseHeaders.get('x-correlation-id')).toBe('req_valid-9999');
  });

  it('generates UUID v4 for missing, short, oversized, or injected request IDs', () => {
    const invalidInputs = [
      undefined,
      'short',
      'a'.repeat(65),
      'bad\r\nSet-Cookie: evil=1',
      'has spaces inside',
      '<script>alert(1)</script>',
    ];

    for (const raw of invalidInputs) {
      expect(resolveSafeTraceId(raw)).toMatch(UUID_V4_PATTERN);
    }

    const { req, responseHeaders } = runMiddleware({
      'x-request-id': 'bad\r\ninjected',
    });
    expect(req.requestId).toMatch(UUID_V4_PATTERN);
    expect(req.correlationId).toBe(req.requestId);
    expect(responseHeaders.get('x-request-id')).toBe(req.requestId);
  });
});
