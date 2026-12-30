import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { z, type ZodError } from 'zod';

import {
  ERROR_CODE_DEFAULT_STATUS,
  ERROR_CODE_RETRYABLE,
  ERROR_CODES,
} from '@/constants/errorCodes.js';
import { createErrorHandler, errorHandler } from '@/middlewares/errorHandler.js';
import { AppError } from '@/utils/appError.js';

function createMockRes(headersSent = false) {
  let statusCode = 200;
  let jsonPayload: unknown = undefined;

  const res = {
    headersSent,
    status: vi.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    json: vi.fn((payload: unknown) => {
      jsonPayload = payload;
      return res;
    }),
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getJson: () => jsonPayload,
  };
}

function createMockReq(requestId = 'req-test-0001'): Request {
  return { requestId, correlationId: requestId } as unknown as Request;
}

describe('canonical errorCodes and errorHandler', () => {
  it('defines the exact 18 canonical error codes from docs/06 Section C.1', () => {
    const keys = Object.keys(ERROR_CODES);
    expect(keys).toHaveLength(18);
    expect(keys).toEqual([
      'VALIDATION_ERROR',
      'UNAUTHORIZED',
      'ACCOUNT_INACTIVE',
      'FIRM_SUSPENDED',
      'FORBIDDEN',
      'ACTION_NOT_APPLICABLE',
      'PANEL_CEILING_DENIED',
      'SELF_APPROVAL_FORBIDDEN',
      'TENANT_ISOLATION_VIOLATION',
      'NOT_FOUND',
      'CONFLICT_STALE_VERSION',
      'IDEMPOTENCY_CONFLICT',
      'OVERPAYMENT_FORBIDDEN',
      'UNALLOCATED_REMAINDER_FORBIDDEN',
      'ACTIVITY_ALREADY_LOCKED',
      'FEE_VERSION_NOT_FOUND',
      'RATE_LIMITED',
      'INTERNAL_ERROR',
    ]);
    expect(Object.keys(ERROR_CODE_DEFAULT_STATUS)).toHaveLength(18);
    expect(Object.keys(ERROR_CODE_RETRYABLE)).toHaveLength(18);
  });

  it('maps operational AppError instances deterministically', () => {
    const { res, getStatus, getJson } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;
    const err = AppError.conflict('Stale version', ERROR_CODES.CONFLICT_STALE_VERSION, [
      { field: 'version', issue: 'expected 3' },
    ]);

    errorHandler(err, createMockReq('req-conflict-1'), res, next);

    expect(getStatus()).toBe(409);
    expect(getJson()).toEqual({
      success: false,
      error: {
        code: 'CONFLICT_STALE_VERSION',
        message: 'Stale version',
        details: [{ field: 'version', issue: 'expected 3' }],
        retryable: false,
      },
      requestId: 'req-conflict-1',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('maps ZodError to 400 VALIDATION_ERROR without leaking submitted secret values', () => {
    const schema = z.object({
      password: z.string().min(12),
      email: z.string().email(),
    });
    const fakeSecret = 'S3cr3tPw!';
    const parsed = schema.safeParse({ password: fakeSecret, email: 'not-an-email' });
    expect(parsed.success).toBe(false);

    const { res, getStatus, getJson } = createMockRes();
    errorHandler(parsed.error as ZodError, createMockReq('req-zod-1'), res, vi.fn());

    const payload = getJson();
    expect(getStatus()).toBe(400);
    expect(payload).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        retryable: false,
      },
      requestId: 'req-zod-1',
    });
    expect(JSON.stringify(payload)).not.toContain(fakeSecret);
    expect(JSON.stringify(payload)).not.toContain('not-an-email');
  });

  it('maps malformed JSON SyntaxError (400) and entity.too.large (413) to VALIDATION_ERROR', () => {
    const malformed = Object.assign(new SyntaxError('Unexpected token'), {
      status: 400,
      body: '{"bad":',
    });
    const first = createMockRes();
    errorHandler(malformed, createMockReq('req-json-1'), first.res, vi.fn());
    expect(first.getStatus()).toBe(400);
    expect(first.getJson()).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON request body', retryable: false },
      requestId: 'req-json-1',
    });

    const tooLarge = { type: 'entity.too.large', status: 413 };
    const second = createMockRes();
    errorHandler(tooLarge, createMockReq('req-size-1'), second.res, vi.fn());
    expect(second.getStatus()).toBe(413);
    expect(second.getJson()).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request payload exceeds maximum allowed size',
        retryable: false,
      },
      requestId: 'req-size-1',
    });
  });

  it('masks unknown errors and non-operational AppError as generic 500 INTERNAL_ERROR', () => {
    const first = createMockRes();
    errorHandler(
      new Error('secret db password leak at /internal/path.ts'),
      createMockReq('req-err-1'),
      first.res,
      vi.fn(),
    );
    expect(first.getStatus()).toBe(500);
    expect(first.getJson()).toEqual({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        retryable: true,
      },
      requestId: 'req-err-1',
    });
    expect(JSON.stringify(first.getJson())).not.toContain('secret db password');
    expect(JSON.stringify(first.getJson())).not.toContain('stack');

    const second = createMockRes();
    errorHandler(
      AppError.internal('sensitive internal detail'),
      createMockReq('req-err-2'),
      second.res,
      vi.fn(),
    );
    expect(second.getStatus()).toBe(500);
    expect(JSON.stringify(second.getJson())).not.toContain('sensitive internal detail');
  });

  it('delegates to next(err) when res.headersSent is already true', () => {
    const { res } = createMockRes(true);
    const next = vi.fn() as unknown as NextFunction;
    const err = new Error('late failure');

    errorHandler(err, createMockReq('req-sent-1'), res, next);

    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('covers AppError helper factories cleanly', () => {
    expect(AppError.badRequest('bad').statusCode).toBe(400);
    expect(AppError.validationError().code).toBe('VALIDATION_ERROR');
    expect(AppError.unauthorized().statusCode).toBe(401);
    expect(AppError.forbidden('denied', ERROR_CODES.PANEL_CEILING_DENIED).code).toBe(
      'PANEL_CEILING_DENIED',
    );
    expect(AppError.notFound().statusCode).toBe(404);
    expect(AppError.rateLimited().retryable).toBe(true);
  });

  it('logs 5xx via logger.error (sanitized) and 4xx via logger.warn without raw values', () => {
    const logger = {
      fatal: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
    };
    const handler = createErrorHandler(logger);

    const fiveHundred = createMockRes();
    handler(
      new Error('failed connecting mongodb://admin:supersecret@127.0.0.1:27017/erp_dev'),
      createMockReq('req-500-1'),
      fiveHundred.res,
      vi.fn(),
    );
    expect(logger.error).toHaveBeenCalledOnce();
    const errorCallPayload = JSON.stringify(logger.error.mock.calls[0]?.[0]);
    expect(errorCallPayload).not.toContain('supersecret');
    expect(errorCallPayload).toContain('mongodb://***:***@127.0.0.1:27017/erp_dev');

    const fourHundred = createMockRes();
    const schema = z.object({ token: z.string().min(10) });
    const parsed = schema.safeParse({ token: 'tiny-val' });
    expect(parsed.success).toBe(false);
    handler(parsed.error as ZodError, createMockReq('req-400-1'), fourHundred.res, vi.fn());
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.warn.mock.calls[0]?.[0])).not.toContain('tiny-val');
  });
});
