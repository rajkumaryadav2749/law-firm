import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

import { getDefaultLogger, type StructuredLogger } from '@/config/logger.js';
import { ERROR_CODES, type ErrorCode } from '@/constants/errorCodes.js';
import { AppError, type ErrorDetail } from '@/utils/appError.js';
import { sanitizeLogValue } from '@/utils/logRedaction.js';

interface ErrorEnvelope {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: readonly ErrorDetail[];
    retryable: boolean;
  };
  requestId: string;
}

function isMalformedJsonError(err: unknown): boolean {
  if (!(err instanceof SyntaxError)) {
    return false;
  }
  const candidate = err as SyntaxError & { status?: unknown; type?: unknown };
  return (candidate.status === 400 || candidate.type === 'entity.parse.failed') && 'body' in err;
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const candidate = err as { type?: unknown; status?: unknown };
  return candidate.type === 'entity.too.large' || candidate.status === 413;
}

function formatZodDetails(error: ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    issue: issue.message,
  }));
}

/**
 * Terminal 404 handler for unmatched API routes.
 */
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(AppError.notFound(`Route not found: ${req.method} ${req.path}`));
}

/**
 * Creates the central Express 4-argument error handler wired to the provided
 * structured logger (never leaks stack traces, internal paths, raw inputs,
 * driver errors, or credentials to clients or logs).
 */
export function createErrorHandler(logger?: StructuredLogger): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const activeLogger = logger ?? getDefaultLogger();
    const requestId = req.requestId ?? '';
    const correlationId = req.correlationId ?? requestId;

    let statusCode = 500;
    let code: ErrorCode = ERROR_CODES.INTERNAL_ERROR;
    let message = 'An unexpected error occurred';
    let details: readonly ErrorDetail[] | undefined;
    let retryable = true;

    if (err instanceof AppError) {
      statusCode = err.statusCode;
      code = err.code;
      message = err.isOperational ? err.message : 'An unexpected error occurred';
      details = err.isOperational ? err.details : undefined;
      retryable = err.retryable;
    } else if (err instanceof ZodError) {
      statusCode = 400;
      code = ERROR_CODES.VALIDATION_ERROR;
      message = 'Request validation failed';
      details = formatZodDetails(err);
      retryable = false;
    } else if (isMalformedJsonError(err)) {
      statusCode = 400;
      code = ERROR_CODES.VALIDATION_ERROR;
      message = 'Malformed JSON request body';
      retryable = false;
    } else if (isPayloadTooLargeError(err)) {
      statusCode = 413;
      code = ERROR_CODES.VALIDATION_ERROR;
      message = 'Request payload exceeds maximum allowed size';
      retryable = false;
    }

    if (statusCode >= 500) {
      const errType = err instanceof Error ? err.name : typeof err;
      const rawMessage = err instanceof Error ? err.message : String(err);
      activeLogger.error(
        {
          requestId,
          correlationId,
          code,
          statusCode,
          errType,
          errMessage: sanitizeLogValue(rawMessage),
        },
        'Unhandled request error',
      );
    } else {
      activeLogger.warn(
        {
          requestId,
          correlationId,
          code,
          statusCode,
          ...(details && details.length > 0 ? { issueCount: details.length } : {}),
        },
        'Operational request error',
      );
    }

    const body: ErrorEnvelope = {
      success: false,
      error: {
        code,
        message,
        ...(details && details.length > 0 ? { details } : {}),
        retryable,
      },
      requestId,
    };

    res.status(statusCode).json(body);
  };
}

export const errorHandler: ErrorRequestHandler = createErrorHandler();
