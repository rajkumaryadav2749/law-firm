import {
  ERROR_CODE_DEFAULT_STATUS,
  ERROR_CODE_RETRYABLE,
  ERROR_CODES,
  type ErrorCode,
} from '@/constants/errorCodes.js';

export interface ErrorDetail {
  field: string;
  issue: string;
}

export interface AppErrorOptions {
  code: ErrorCode;
  message: string;
  statusCode?: number;
  details?: ErrorDetail[];
  retryable?: boolean;
  isOperational?: boolean;
  cause?: unknown;
}

/**
 * Operational application error mapped deterministically to the standardized
 * REST `/api/v1` error envelope by `errorHandler`.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: readonly ErrorDetail[] | undefined;
  readonly retryable: boolean;
  readonly isOperational: boolean;

  constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.code = options.code;
    this.statusCode = options.statusCode ?? ERROR_CODE_DEFAULT_STATUS[options.code];
    this.details = options.details;
    this.retryable = options.retryable ?? ERROR_CODE_RETRYABLE[options.code];
    this.isOperational = options.isOperational ?? true;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  static badRequest(message: string, details?: ErrorDetail[]): AppError {
    return new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      message,
      statusCode: 400,
      details,
    });
  }

  static validationError(message = 'Request validation failed', details?: ErrorDetail[]): AppError {
    return new AppError({
      code: ERROR_CODES.VALIDATION_ERROR,
      message,
      statusCode: 400,
      details,
    });
  }

  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError({
      code: ERROR_CODES.UNAUTHORIZED,
      message,
      statusCode: 401,
    });
  }

  static forbidden(message = 'Access denied', code: ErrorCode = ERROR_CODES.FORBIDDEN): AppError {
    return new AppError({
      code,
      message,
      statusCode: 403,
    });
  }

  static notFound(
    message = 'Resource not found',
    code: ErrorCode = ERROR_CODES.NOT_FOUND,
  ): AppError {
    return new AppError({
      code,
      message,
      statusCode: 404,
    });
  }

  static conflict(
    message: string,
    code: ErrorCode = ERROR_CODES.CONFLICT_STALE_VERSION,
    details?: ErrorDetail[],
  ): AppError {
    return new AppError({
      code,
      message,
      statusCode: 409,
      details,
    });
  }

  static rateLimited(message = 'Too many requests. Please try again later.'): AppError {
    return new AppError({
      code: ERROR_CODES.RATE_LIMITED,
      message,
      statusCode: 429,
      retryable: true,
    });
  }

  static internal(message = 'An unexpected error occurred', cause?: unknown): AppError {
    return new AppError({
      code: ERROR_CODES.INTERNAL_ERROR,
      message,
      statusCode: 500,
      isOperational: false,
      cause,
    });
  }
}
