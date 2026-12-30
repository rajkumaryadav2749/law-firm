import { z } from 'zod';

declare global {
  interface ImportMeta {
    readonly env?: Record<string, unknown>;
  }
}

export const FORBIDDEN_CLIENT_ENV_KEY_PATTERN =
  /(SECRET|PASSWORD|PRIVATE_KEY|MONGODB_URI|REDIS_URL|ACCESS_KEY|TOKEN_HASH)/i;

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
    z.boolean({ message: 'Expected boolean value ("true", "false", "1", or "0")' }),
  );
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalhostUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

const clientEnvSchema = z
  .object({
    VITE_API_BASE_URL: z
      .string()
      .trim()
      .refine(isValidHttpUrl, 'Must be a valid http:// or https:// URL')
      .optional(),
    VITE_APP_NAME: z
      .string()
      .trim()
      .min(1, 'Must not be empty')
      .default('Multi-Firm Law Firm Management System'),
    VITE_APP_ENV: z.enum(['local', 'development', 'staging', 'production']).default('local'),
    VITE_SHOW_PROTOTYPE_BANNER: strictBooleanWithDefault(true),
  })
  .superRefine((env, ctx) => {
    const isStagingOrProd = env.VITE_APP_ENV === 'staging' || env.VITE_APP_ENV === 'production';

    if (isStagingOrProd) {
      if (!env.VITE_API_BASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['VITE_API_BASE_URL'],
          message: 'Required in staging and production',
        });
      } else if (isLocalhostUrl(env.VITE_API_BASE_URL)) {
        ctx.addIssue({
          code: 'custom',
          path: ['VITE_API_BASE_URL'],
          message: 'Must not point to localhost or 127.0.0.1 in staging or production',
        });
      }
    }

    if (env.VITE_APP_ENV === 'production' && env.VITE_SHOW_PROTOTYPE_BANNER) {
      ctx.addIssue({
        code: 'custom',
        path: ['VITE_SHOW_PROTOTYPE_BANNER'],
        message: 'Must be false in production',
      });
    }
  });

export interface ClientEnv {
  VITE_API_BASE_URL: string;
  VITE_APP_NAME: string;
  VITE_APP_ENV: 'local' | 'development' | 'staging' | 'production';
  VITE_SHOW_PROTOTYPE_BANNER: boolean;
}

/**
 * Validates public client VITE_* environment variables and blocks any
 * accidentally exposed secret-like VITE_* key names from entering the bundle.
 */
export function parseClientEnv(rawEnv: Record<string, unknown>): ClientEnv {
  const forbiddenKeys = Object.keys(rawEnv).filter(
    (key) => key.startsWith('VITE_') && FORBIDDEN_CLIENT_ENV_KEY_PATTERN.test(key),
  );
  if (forbiddenKeys.length > 0) {
    throw new Error(
      `Forbidden secret-like client environment key(s) detected: ${forbiddenKeys.join(', ')}. Never expose backend secrets via VITE_* variables.`,
    );
  }

  const normalizedInput = {
    VITE_API_BASE_URL:
      typeof rawEnv.VITE_API_BASE_URL === 'string' && rawEnv.VITE_API_BASE_URL.trim() === ''
        ? undefined
        : rawEnv.VITE_API_BASE_URL,
    VITE_APP_NAME:
      typeof rawEnv.VITE_APP_NAME === 'string' && rawEnv.VITE_APP_NAME.trim() === ''
        ? undefined
        : rawEnv.VITE_APP_NAME,
    VITE_APP_ENV:
      typeof rawEnv.VITE_APP_ENV === 'string' && rawEnv.VITE_APP_ENV.trim() === ''
        ? undefined
        : rawEnv.VITE_APP_ENV,
    VITE_SHOW_PROTOTYPE_BANNER: rawEnv.VITE_SHOW_PROTOTYPE_BANNER,
  };

  const result = clientEnvSchema.safeParse(normalizedInput);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid client environment configuration:\n${details}`);
  }

  return {
    VITE_API_BASE_URL: result.data.VITE_API_BASE_URL ?? 'http://localhost:5000/api/v1',
    VITE_APP_NAME: result.data.VITE_APP_NAME,
    VITE_APP_ENV: result.data.VITE_APP_ENV,
    VITE_SHOW_PROTOTYPE_BANNER: result.data.VITE_SHOW_PROTOTYPE_BANNER,
  };
}

export const clientEnv: ClientEnv = parseClientEnv(import.meta.env ?? {});
