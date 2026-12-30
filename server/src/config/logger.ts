import type { Request, Response } from 'express';
import pino, { type DestinationStream, type LevelWithSilent, type Logger } from 'pino';
import { type HttpLogger, pinoHttp } from 'pino-http';

import {
  maskEmbeddedCredentials,
  PINO_REDACT_PATHS,
  REDACT_PLACEHOLDER,
  sanitizeRequestUrl,
} from '@/utils/logRedaction.js';

export interface StructuredLogger {
  fatal(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  debug(obj: object, msg?: string): void;
  trace(obj: object, msg?: string): void;
}

export interface CreateLoggerOptions {
  level?: LevelWithSilent;
  service?: string;
  environment?: string;
  destination?: DestinationStream;
  enabled?: boolean;
}

export interface CreateHttpLoggerOptions {
  ignoreHealthLive?: boolean;
}

const VALID_LOG_LEVELS = new Set<LevelWithSilent>([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);

function resolveFallbackLogLevel(rawLevel: string | undefined): LevelWithSilent {
  if (rawLevel && VALID_LOG_LEVELS.has(rawLevel as LevelWithSilent)) {
    return rawLevel as LevelWithSilent;
  }
  return 'info';
}

function serializeSafeError(err: unknown, includeStack: boolean): Record<string, unknown> {
  if (!(err instanceof Error)) {
    return {
      type: typeof err,
      message: maskEmbeddedCredentials(String(err)),
    };
  }

  const candidate = err as Error & { code?: unknown; statusCode?: unknown };
  const serialized: Record<string, unknown> = {
    type: err.name,
    message: maskEmbeddedCredentials(err.message),
  };

  if (typeof candidate.code === 'string' || typeof candidate.code === 'number') {
    serialized.code = candidate.code;
  }
  if (typeof candidate.statusCode === 'number') {
    serialized.statusCode = candidate.statusCode;
  }
  if (includeStack && typeof err.stack === 'string') {
    serialized.stack = maskEmbeddedCredentials(err.stack);
  }
  return serialized;
}

/**
 * Creates a pure structured JSON Pino logger with ISO UTC timestamps, minimal
 * non-host base metadata (`service`, `env`), defense-in-depth redaction, and
 * privacy-safe serializers (zero IP/device/cookie/body leakage per OOS-16).
 */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const environment = options.environment ?? process.env.NODE_ENV ?? 'development';
  const level = options.level ?? resolveFallbackLogLevel(process.env.LOG_LEVEL);
  const enabled = options.enabled ?? (options.destination !== undefined || environment !== 'test');
  const includeStack = environment !== 'production';

  const loggerOptions: pino.LoggerOptions = {
    level,
    enabled,
    base: {
      service: options.service ?? 'law-firm-erp-api',
      env: environment,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: REDACT_PLACEHOLDER,
    },
    serializers: {
      err: (err: unknown) => serializeSafeError(err, includeStack),
      req: (req: Request) => ({
        id: req.requestId ?? '',
        method: req.method,
        url: sanitizeRequestUrl(req.url),
      }),
      res: (res: Response) => ({
        statusCode: res.statusCode,
      }),
    },
  };

  return options.destination ? pino(loggerOptions, options.destination) : pino(loggerOptions);
}

/**
 * Wraps `pino-http` using minimal serializers (`wrapSerializers: false`) so
 * `headers`, `cookies`, `body`, `remoteAddress`, `remotePort`, and `user-agent`
 * are NEVER logged (OOS-16). Must be mounted AFTER `requestContextMiddleware`.
 */
export function createHttpLogger(
  logger: Logger,
  options: CreateHttpLoggerOptions = {},
): HttpLogger<Request, Response> {
  const ignoreHealthLive = options.ignoreHealthLive ?? false;

  return pinoHttp<Request, Response>({
    logger,
    wrapSerializers: false,
    genReqId: (req) => req.requestId ?? '',
    customProps: (req) => ({
      requestId: req.requestId ?? '',
      correlationId: req.correlationId ?? '',
      ...(req.auth ? { actorType: req.auth.actorType, firmId: req.auth.firmId } : {}),
    }),
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) {
        return 'error';
      }
      if (res.statusCode >= 400) {
        return 'warn';
      }
      return 'info';
    },
    autoLogging: ignoreHealthLive
      ? {
          ignore: (req) => (req.url ?? '').startsWith('/api/v1/health/live'),
        }
      : true,
    serializers: {
      req: (req: Request) => ({
        id: req.requestId ?? '',
        method: req.method,
        url: sanitizeRequestUrl(req.url),
      }),
      res: (res: Response) => ({
        statusCode: res.statusCode,
      }),
      err: (err: unknown) => serializeSafeError(err, false),
    },
  });
}

let defaultLogger: Logger | null = null;

/**
 * Lazy shared logger getter that avoids calling `getServerEnv()` at import time.
 */
export function getDefaultLogger(): Logger {
  if (!defaultLogger) {
    defaultLogger = createLogger();
  }
  return defaultLogger;
}
