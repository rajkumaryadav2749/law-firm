import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ENV_PATH = path.resolve(__dirname, '..', '..', '.env');

const PLACEHOLDER_PATTERN = /<username>|<password>|<cluster>|replace-with|changeme/i;
const TTL_PATTERN = /^\d+[smhd]$/;
const MONGO_URI_PATTERN = /^mongodb(\+srv)?:\/\//i;
const REDIS_URI_PATTERN = /^rediss?:\/\//i;

const SENSITIVE_KEYS = [
  'MONGODB_URI',
  'JWT_FIRM_ACCESS_SECRET',
  'JWT_FIRM_REFRESH_SECRET',
  'JWT_PLATFORM_ACCESS_SECRET',
  'JWT_PLATFORM_REFRESH_SECRET',
  'FIELD_ENCRYPTION_KEY',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'REDIS_URL',
] as const;

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

function strictBooleanWithDefault(defaultValue: boolean) {
  return z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') {
        return defaultValue;
      }
      if (typeof value === 'boolean') {
        return value;
      }
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
      }
      return value;
    },
    z.boolean({ message: 'Expected boolean string ("true", "false", "1", or "0")' }),
  );
}

function optionalTrimmedString() {
  return z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalhostHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseCorsOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function maskConnectionUri(uri: string): string {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) {
    return '[REDACTED]';
  }
  const authorityStart = schemeEnd + 3;
  const slashIdx = uri.indexOf('/', authorityStart);
  const queryIdx = uri.indexOf('?', authorityStart);
  let authorityEnd = uri.length;
  if (slashIdx !== -1 && slashIdx < authorityEnd) authorityEnd = slashIdx;
  if (queryIdx !== -1 && queryIdx < authorityEnd) authorityEnd = queryIdx;

  const atIdx = uri.lastIndexOf('@', authorityEnd - 1);
  if (atIdx < authorityStart) {
    return uri;
  }
  return `${uri.slice(0, authorityStart)}***:***${uri.slice(atIdx)}`;
}

function sanitizeIssueMessage(message: string, rawEnv: NodeJS.ProcessEnv): string {
  let safe = message;
  for (const key of SENSITIVE_KEYS) {
    const rawVal = rawEnv[key];
    if (typeof rawVal === 'string' && rawVal.length > 0) {
      safe = safe.split(rawVal).join('[REDACTED]');
    }
  }
  return safe;
}

const serverEnvSchema = z
  .object({
    // Runtime
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    APP_TIMEZONE: z
      .string()
      .trim()
      .min(1)
      .default('Asia/Kolkata')
      .refine(isValidTimezone, 'Must be a valid IANA timezone (e.g., Asia/Kolkata)'),
    API_PREFIX: z.string().trim().startsWith('/', 'Must start with "/"').default('/api/v1'),

    // Database
    MONGODB_URI: z
      .string()
      .trim()
      .min(1, 'Required')
      .regex(MONGO_URI_PATTERN, 'Must start with mongodb:// or mongodb+srv://'),
    MONGODB_DB_NAME: optionalTrimmedString(),

    // CORS, Proxy & Rate Limiting
    CORS_ORIGIN: z
      .string()
      .trim()
      .min(1, 'Required')
      .refine((raw) => {
        const origins = parseCorsOrigins(raw);
        return (
          origins.length > 0 && origins.every((origin) => origin === '*' || isValidHttpUrl(origin))
        );
      }, 'Must be "*" or one/more comma-separated http:// or https:// origins'),
    TRUST_PROXY: strictBooleanWithDefault(false),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

    // Dual-Issuer Auth, Sessions, Cookies & Field Encryption (ADR-006)
    JWT_FIRM_ACCESS_SECRET: z.string().min(32, 'Must be at least 32 characters'),
    JWT_FIRM_REFRESH_SECRET: z.string().min(32, 'Must be at least 32 characters'),
    JWT_PLATFORM_ACCESS_SECRET: z.string().min(32, 'Must be at least 32 characters'),
    JWT_PLATFORM_REFRESH_SECRET: z.string().min(32, 'Must be at least 32 characters'),
    FIELD_ENCRYPTION_KEY: z.preprocess(
      emptyToUndefined,
      z.string().min(32, 'Must be at least 32 characters').optional(),
    ),
    JWT_ACCESS_TTL: z
      .string()
      .trim()
      .regex(TTL_PATTERN, 'Must match duration pattern like 15m, 1h, or 7d')
      .default('15m'),
    JWT_REFRESH_TTL: z
      .string()
      .trim()
      .regex(TTL_PATTERN, 'Must match duration pattern like 15m, 1h, or 7d')
      .default('7d'),
    COOKIE_SECURE: strictBooleanWithDefault(false),
    COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('lax'),
    COOKIE_DOMAIN: optionalTrimmedString(),

    // Private Object Storage (ADR-007 — Local / AWS S3 / Cloudflare R2 / MinIO)
    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().trim().min(1).default('./storage'),
    S3_ENDPOINT: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .refine(isValidHttpUrl, 'Must be a valid http:// or https:// URL')
        .optional(),
    ),
    S3_REGION: z.string().trim().min(1).default('ap-south-1'),
    S3_BUCKET: optionalTrimmedString(),
    S3_ACCESS_KEY_ID: optionalTrimmedString(),
    S3_SECRET_ACCESS_KEY: optionalTrimmedString(),
    S3_FORCE_PATH_STYLE: strictBooleanWithDefault(false),
    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(25),
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(120),

    // Async Job Queue (ADR-009 — In-Process / BullMQ + Redis)
    QUEUE_PROVIDER: z.enum(['inprocess', 'redis']).default('inprocess'),
    REDIS_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .regex(REDIS_URI_PATTERN, 'Must start with redis:// or rediss://')
        .optional(),
    ),

    // Observability & OpenAPI
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SLOW_QUERY_THRESHOLD_MS: z.coerce.number().int().positive().default(200),
    ENABLE_OPENAPI_DOCS: strictBooleanWithDefault(false),
  })
  .superRefine((env, ctx) => {
    const add = (field: string, message: string): void => {
      ctx.addIssue({ code: 'custom', path: [field], message });
    };

    // 1. All 4 dual-issuer JWT secrets must be mutually distinct (ADR-006)
    const jwtEntries: Array<[string, string]> = [
      ['JWT_FIRM_ACCESS_SECRET', env.JWT_FIRM_ACCESS_SECRET],
      ['JWT_FIRM_REFRESH_SECRET', env.JWT_FIRM_REFRESH_SECRET],
      ['JWT_PLATFORM_ACCESS_SECRET', env.JWT_PLATFORM_ACCESS_SECRET],
      ['JWT_PLATFORM_REFRESH_SECRET', env.JWT_PLATFORM_REFRESH_SECRET],
    ];
    const seenSecrets = new Map<string, string>();
    for (const [key, value] of jwtEntries) {
      const priorKey = seenSecrets.get(value);
      if (priorKey) {
        add(key, `Must be distinct from ${priorKey}`);
      } else {
        seenSecrets.set(value, key);
      }
    }

    // 2. Conditional S3 / R2 / MinIO requirements
    if (env.STORAGE_PROVIDER === 's3') {
      if (!env.S3_BUCKET) add('S3_BUCKET', 'Required when STORAGE_PROVIDER=s3');
      if (!env.S3_ACCESS_KEY_ID) add('S3_ACCESS_KEY_ID', 'Required when STORAGE_PROVIDER=s3');
      if (!env.S3_SECRET_ACCESS_KEY) {
        add('S3_SECRET_ACCESS_KEY', 'Required when STORAGE_PROVIDER=s3');
      }
    }

    // 3. Conditional Redis requirement
    if (env.QUEUE_PROVIDER === 'redis' && !env.REDIS_URL) {
      add('REDIS_URL', 'Required when QUEUE_PROVIDER=redis');
    }

    // 4. SameSite=None requires Secure cookies
    if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
      add('COOKIE_SECURE', 'Must be true when COOKIE_SAMESITE=none');
    }

    // 5. Staging & production hardening rules
    const isStagingOrProd = env.NODE_ENV === 'staging' || env.NODE_ENV === 'production';
    if (isStagingOrProd) {
      const placeholderChecks: Array<[string, string | undefined]> = [
        ['MONGODB_URI', env.MONGODB_URI],
        ['JWT_FIRM_ACCESS_SECRET', env.JWT_FIRM_ACCESS_SECRET],
        ['JWT_FIRM_REFRESH_SECRET', env.JWT_FIRM_REFRESH_SECRET],
        ['JWT_PLATFORM_ACCESS_SECRET', env.JWT_PLATFORM_ACCESS_SECRET],
        ['JWT_PLATFORM_REFRESH_SECRET', env.JWT_PLATFORM_REFRESH_SECRET],
        ['FIELD_ENCRYPTION_KEY', env.FIELD_ENCRYPTION_KEY],
        ['S3_ACCESS_KEY_ID', env.S3_ACCESS_KEY_ID],
        ['S3_SECRET_ACCESS_KEY', env.S3_SECRET_ACCESS_KEY],
        ['REDIS_URL', env.REDIS_URL],
      ];
      for (const [key, value] of placeholderChecks) {
        if (value && PLACEHOLDER_PATTERN.test(value)) {
          add(key, 'Must not contain placeholder text in staging or production');
        }
      }

      if (!env.FIELD_ENCRYPTION_KEY) {
        add('FIELD_ENCRYPTION_KEY', 'Required in staging and production');
      }

      if (!env.COOKIE_SECURE) {
        add('COOKIE_SECURE', 'Must be true in staging and production');
      }

      const corsOrigins = parseCorsOrigins(env.CORS_ORIGIN);
      for (const origin of corsOrigins) {
        if (origin === '*') {
          add('CORS_ORIGIN', 'Wildcard "*" is forbidden in staging and production');
        } else if (isLocalhostHttpUrl(origin)) {
          add('CORS_ORIGIN', 'Localhost origins are forbidden in staging and production');
        }
      }
    }

    // 6. Strict production-only gates
    if (env.NODE_ENV === 'production') {
      if (env.ENABLE_OPENAPI_DOCS) {
        add('ENABLE_OPENAPI_DOCS', 'Must be false in production');
      }
      if (env.STORAGE_PROVIDER === 'local') {
        add('STORAGE_PROVIDER', 'Local storage is forbidden in production; use "s3"');
      }
      if (env.QUEUE_PROVIDER === 'inprocess') {
        add('QUEUE_PROVIDER', 'In-process queue is forbidden in production; use "redis"');
      }
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema> & {
  readonly corsOrigins: readonly string[];
};

export class EnvValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid server environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

/**
 * Pure validator with zero filesystem or global state side effects.
 * Never echoes raw secret values in thrown errors.
 */
export function parseServerEnv(rawEnv: NodeJS.ProcessEnv): ServerEnv {
  const result = serverEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const field = issue.path.join('.') || 'root';
      return `${field}: ${sanitizeIssueMessage(issue.message, rawEnv)}`;
    });
    throw new EnvValidationError(issues);
  }

  return Object.freeze({
    ...result.data,
    corsOrigins: Object.freeze(parseCorsOrigins(result.data.CORS_ORIGIN)),
  });
}

let cachedEnv: ServerEnv | null = null;

/**
 * Loads `server/.env` (without overriding explicit shell/CI variables), validates
 * the environment via Zod, and caches the frozen result.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }
  dotenv.config({ path: SERVER_ENV_PATH, override: false, quiet: true });
  cachedEnv = parseServerEnv(process.env);
  return cachedEnv;
}

/**
 * Clears cached server environment (intended for isolated test suites only).
 */
export function resetServerEnvCache(): void {
  cachedEnv = null;
}

/**
 * Produces a diagnostic summary safe for structured logs with all secrets redacted.
 */
export function getSafeEnvSummary(env: ServerEnv): Record<string, unknown> {
  return {
    NODE_ENV: env.NODE_ENV,
    PORT: env.PORT,
    APP_TIMEZONE: env.APP_TIMEZONE,
    API_PREFIX: env.API_PREFIX,
    MONGODB_URI: maskConnectionUri(env.MONGODB_URI),
    MONGODB_DB_NAME: env.MONGODB_DB_NAME ?? null,
    corsOrigins: [...env.corsOrigins],
    TRUST_PROXY: env.TRUST_PROXY,
    RATE_LIMIT_WINDOW_MS: env.RATE_LIMIT_WINDOW_MS,
    RATE_LIMIT_MAX: env.RATE_LIMIT_MAX,
    AUTH_RATE_LIMIT_MAX: env.AUTH_RATE_LIMIT_MAX,
    JWT_FIRM_ACCESS_SECRET: '[REDACTED]',
    JWT_FIRM_REFRESH_SECRET: '[REDACTED]',
    JWT_PLATFORM_ACCESS_SECRET: '[REDACTED]',
    JWT_PLATFORM_REFRESH_SECRET: '[REDACTED]',
    FIELD_ENCRYPTION_KEY: env.FIELD_ENCRYPTION_KEY ? '[REDACTED]' : null,
    JWT_ACCESS_TTL: env.JWT_ACCESS_TTL,
    JWT_REFRESH_TTL: env.JWT_REFRESH_TTL,
    COOKIE_SECURE: env.COOKIE_SECURE,
    COOKIE_SAMESITE: env.COOKIE_SAMESITE,
    COOKIE_DOMAIN: env.COOKIE_DOMAIN ?? null,
    STORAGE_PROVIDER: env.STORAGE_PROVIDER,
    LOCAL_STORAGE_DIR: env.LOCAL_STORAGE_DIR,
    S3_ENDPOINT: env.S3_ENDPOINT ?? null,
    S3_REGION: env.S3_REGION,
    S3_BUCKET: env.S3_BUCKET ?? null,
    S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID ? '[REDACTED]' : null,
    S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY ? '[REDACTED]' : null,
    S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    MAX_UPLOAD_MB: env.MAX_UPLOAD_MB,
    SIGNED_URL_TTL_SECONDS: env.SIGNED_URL_TTL_SECONDS,
    QUEUE_PROVIDER: env.QUEUE_PROVIDER,
    REDIS_URL: env.REDIS_URL ? maskConnectionUri(env.REDIS_URL) : null,
    LOG_LEVEL: env.LOG_LEVEL,
    SLOW_QUERY_THRESHOLD_MS: env.SLOW_QUERY_THRESHOLD_MS,
    ENABLE_OPENAPI_DOCS: env.ENABLE_OPENAPI_DOCS,
  };
}
