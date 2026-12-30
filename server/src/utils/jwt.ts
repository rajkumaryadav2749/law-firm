import jwt from 'jsonwebtoken';
import { z } from 'zod';

import type { ServerEnv } from '@/config/env.js';
import { USER_TYPES, type UserType } from '@/constants/enums.js';
import { AppError } from '@/utils/appError.js';

export const FIRM_JWT_ISSUER = 'law-firm-erp:firm' as const;
export const PLATFORM_JWT_ISSUER = 'law-firm-erp:platform' as const;
export const FIRM_ACCESS_AUDIENCE = 'law-firm-erp:firm-api' as const;
export const FIRM_REFRESH_AUDIENCE = 'law-firm-erp:firm-refresh' as const;
export const PLATFORM_ACCESS_AUDIENCE = 'law-firm-erp:platform-api' as const;
export const PLATFORM_REFRESH_AUDIENCE = 'law-firm-erp:platform-refresh' as const;

const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;
const DURATION_PATTERN = /^(\d+)([smhd])$/;

const UNIT_TO_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export interface JwtConfig {
  firmAccessSecret: string;
  firmRefreshSecret: string;
  platformAccessSecret: string;
  platformRefreshSecret: string;
  accessTtl: string;
  refreshTtl: string;
}

export interface FirmAccessTokenInput {
  sub: string;
  sid: string;
  firmId: string;
  firmCode: string;
  userType: UserType;
  roleTemplateId: string;
  authzVersion: number;
  mustResetPassword: boolean;
}

export interface FirmAccessTokenClaims extends FirmAccessTokenInput {
  actorType: 'firmUser';
  tokenUse: 'access';
  iss: typeof FIRM_JWT_ISSUER;
  aud: typeof FIRM_ACCESS_AUDIENCE;
  iat?: number;
  exp?: number;
}

export interface FirmRefreshTokenInput {
  sub: string;
  sid: string;
  jti: string;
  firmId: string;
}

export interface FirmRefreshTokenClaims extends FirmRefreshTokenInput {
  actorType: 'firmUser';
  tokenUse: 'refresh';
  iss: typeof FIRM_JWT_ISSUER;
  aud: typeof FIRM_REFRESH_AUDIENCE;
  iat?: number;
  exp?: number;
}

export interface PlatformAccessTokenInput {
  sub: string;
  sid: string;
  authzVersion: number;
  mustResetPassword: boolean;
}

export interface PlatformAccessTokenClaims extends PlatformAccessTokenInput {
  actorType: 'platformAdmin';
  tokenUse: 'access';
  firmId: null;
  iss: typeof PLATFORM_JWT_ISSUER;
  aud: typeof PLATFORM_ACCESS_AUDIENCE;
  iat?: number;
  exp?: number;
}

export interface PlatformRefreshTokenInput {
  sub: string;
  sid: string;
  jti: string;
}

export interface PlatformRefreshTokenClaims extends PlatformRefreshTokenInput {
  actorType: 'platformAdmin';
  tokenUse: 'refresh';
  firmId: null;
  iss: typeof PLATFORM_JWT_ISSUER;
  aud: typeof PLATFORM_REFRESH_AUDIENCE;
  iat?: number;
  exp?: number;
}

const objectIdSchema = z.string().regex(OBJECT_ID_HEX_PATTERN);

const firmAccessClaimsSchema = z.object({
  sub: objectIdSchema,
  sid: objectIdSchema,
  actorType: z.literal('firmUser'),
  tokenUse: z.literal('access'),
  firmId: objectIdSchema,
  firmCode: z.string().min(2).max(20),
  userType: z.enum(USER_TYPES),
  roleTemplateId: objectIdSchema,
  authzVersion: z.number().int().min(1),
  mustResetPassword: z.boolean(),
  iss: z.literal(FIRM_JWT_ISSUER),
  aud: z.literal(FIRM_ACCESS_AUDIENCE),
  iat: z.number().int().optional(),
  exp: z.number().int().optional(),
});

const firmRefreshClaimsSchema = z.object({
  sub: objectIdSchema,
  sid: objectIdSchema,
  jti: z.string().min(16).max(128),
  actorType: z.literal('firmUser'),
  tokenUse: z.literal('refresh'),
  firmId: objectIdSchema,
  iss: z.literal(FIRM_JWT_ISSUER),
  aud: z.literal(FIRM_REFRESH_AUDIENCE),
  iat: z.number().int().optional(),
  exp: z.number().int().optional(),
});

const platformAccessClaimsSchema = z.object({
  sub: objectIdSchema,
  sid: objectIdSchema,
  actorType: z.literal('platformAdmin'),
  tokenUse: z.literal('access'),
  firmId: z.null(),
  authzVersion: z.number().int().min(1),
  mustResetPassword: z.boolean(),
  iss: z.literal(PLATFORM_JWT_ISSUER),
  aud: z.literal(PLATFORM_ACCESS_AUDIENCE),
  iat: z.number().int().optional(),
  exp: z.number().int().optional(),
});

const platformRefreshClaimsSchema = z.object({
  sub: objectIdSchema,
  sid: objectIdSchema,
  jti: z.string().min(16).max(128),
  actorType: z.literal('platformAdmin'),
  tokenUse: z.literal('refresh'),
  firmId: z.null(),
  iss: z.literal(PLATFORM_JWT_ISSUER),
  aud: z.literal(PLATFORM_REFRESH_AUDIENCE),
  iat: z.number().int().optional(),
  exp: z.number().int().optional(),
});

/**
 * Parses a duration string (`15m`, `7d`, `1h`, `30s`) or positive number of
 * seconds into milliseconds so JWT TTLs, cookie `maxAge`, and session expiry match.
 */
export function parseDurationToMs(ttl: string | number): number {
  if (typeof ttl === 'number') {
    if (!Number.isFinite(ttl) || ttl <= 0) {
      throw AppError.validationError('Duration seconds must be a positive finite number');
    }
    return Math.floor(ttl * 1_000);
  }

  const trimmed = ttl.trim();
  const match = DURATION_PATTERN.exec(trimmed);
  if (!match) {
    throw AppError.validationError(`Invalid duration "${ttl}". Expected e.g. 30s, 15m, 1h, or 7d`);
  }
  const amount = Number(match[1]);
  const unit = match[2]!;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw AppError.validationError(`Invalid duration amount in "${ttl}"`);
  }
  return amount * UNIT_TO_MS[unit]!;
}

function toExpiresInSeconds(ttl: string): number {
  const ms = parseDurationToMs(ttl);
  if (ms < 1_000) {
    throw AppError.validationError(`JWT TTL "${ttl}" must be at least 1 second`);
  }
  return Math.floor(ms / 1_000);
}

/**
 * Defense-in-depth validation guaranteeing all 4 dual-issuer JWT secrets are
 * present, >= 32 characters, mutually distinct, and paired with valid TTLs.
 */
export function assertValidJwtConfig(config: JwtConfig): void {
  const entries: Array<[string, string]> = [
    ['firmAccessSecret', config.firmAccessSecret],
    ['firmRefreshSecret', config.firmRefreshSecret],
    ['platformAccessSecret', config.platformAccessSecret],
    ['platformRefreshSecret', config.platformRefreshSecret],
  ];

  const seen = new Map<string, string>();
  for (const [name, value] of entries) {
    if (typeof value !== 'string' || value.length < 32) {
      throw AppError.validationError(`JWT config "${name}" must be at least 32 characters`);
    }
    const existing = seen.get(value);
    if (existing) {
      throw AppError.validationError(`JWT config "${name}" must be distinct from "${existing}"`);
    }
    seen.set(value, name);
  }

  toExpiresInSeconds(config.accessTtl);
  toExpiresInSeconds(config.refreshTtl);
}

/**
 * Builds and validates a `JwtConfig` directly from `ServerEnv` (1-to-1 with env.ts).
 */
export function buildJwtConfigFromEnv(env: ServerEnv): JwtConfig {
  const config: JwtConfig = {
    firmAccessSecret: env.JWT_FIRM_ACCESS_SECRET,
    firmRefreshSecret: env.JWT_FIRM_REFRESH_SECRET,
    platformAccessSecret: env.JWT_PLATFORM_ACCESS_SECRET,
    platformRefreshSecret: env.JWT_PLATFORM_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtl: env.JWT_REFRESH_TTL,
  };
  assertValidJwtConfig(config);
  return config;
}

function invalidTokenError(): AppError {
  return AppError.unauthorized('Invalid or expired authentication token');
}

function verifyJwtPayload<T extends z.ZodTypeAny>(
  token: string,
  secret: string,
  issuer: string,
  audience: string,
  schema: T,
): z.infer<T> {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw invalidTokenError();
  }

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer,
      audience,
    });
  } catch {
    throw invalidTokenError();
  }

  if (typeof decoded !== 'object' || decoded === null) {
    throw invalidTokenError();
  }

  const parsed = schema.safeParse(decoded);
  if (!parsed.success) {
    throw invalidTokenError();
  }
  return parsed.data;
}

export function signFirmAccessToken(input: FirmAccessTokenInput, config: JwtConfig): string {
  assertValidJwtConfig(config);
  const { sub, ...rest } = input;
  return jwt.sign(
    {
      ...rest,
      actorType: 'firmUser',
      tokenUse: 'access',
    },
    config.firmAccessSecret,
    {
      algorithm: 'HS256',
      issuer: FIRM_JWT_ISSUER,
      audience: FIRM_ACCESS_AUDIENCE,
      subject: sub,
      expiresIn: toExpiresInSeconds(config.accessTtl),
    },
  );
}

export function verifyFirmAccessToken(token: string, config: JwtConfig): FirmAccessTokenClaims {
  return verifyJwtPayload(
    token,
    config.firmAccessSecret,
    FIRM_JWT_ISSUER,
    FIRM_ACCESS_AUDIENCE,
    firmAccessClaimsSchema,
  ) as FirmAccessTokenClaims;
}

export function signFirmRefreshToken(input: FirmRefreshTokenInput, config: JwtConfig): string {
  assertValidJwtConfig(config);
  const { sub, jti, ...rest } = input;
  return jwt.sign(
    {
      ...rest,
      actorType: 'firmUser',
      tokenUse: 'refresh',
    },
    config.firmRefreshSecret,
    {
      algorithm: 'HS256',
      issuer: FIRM_JWT_ISSUER,
      audience: FIRM_REFRESH_AUDIENCE,
      subject: sub,
      jwtid: jti,
      expiresIn: toExpiresInSeconds(config.refreshTtl),
    },
  );
}

export function verifyFirmRefreshToken(token: string, config: JwtConfig): FirmRefreshTokenClaims {
  return verifyJwtPayload(
    token,
    config.firmRefreshSecret,
    FIRM_JWT_ISSUER,
    FIRM_REFRESH_AUDIENCE,
    firmRefreshClaimsSchema,
  ) as FirmRefreshTokenClaims;
}

export function signPlatformAccessToken(
  input: PlatformAccessTokenInput,
  config: JwtConfig,
): string {
  assertValidJwtConfig(config);
  const { sub, ...rest } = input;
  return jwt.sign(
    {
      ...rest,
      actorType: 'platformAdmin',
      tokenUse: 'access',
      firmId: null,
    },
    config.platformAccessSecret,
    {
      algorithm: 'HS256',
      issuer: PLATFORM_JWT_ISSUER,
      audience: PLATFORM_ACCESS_AUDIENCE,
      subject: sub,
      expiresIn: toExpiresInSeconds(config.accessTtl),
    },
  );
}

export function verifyPlatformAccessToken(
  token: string,
  config: JwtConfig,
): PlatformAccessTokenClaims {
  return verifyJwtPayload(
    token,
    config.platformAccessSecret,
    PLATFORM_JWT_ISSUER,
    PLATFORM_ACCESS_AUDIENCE,
    platformAccessClaimsSchema,
  ) as PlatformAccessTokenClaims;
}

export function signPlatformRefreshToken(
  input: PlatformRefreshTokenInput,
  config: JwtConfig,
): string {
  assertValidJwtConfig(config);
  const { sub, jti, ...rest } = input;
  return jwt.sign(
    {
      ...rest,
      actorType: 'platformAdmin',
      tokenUse: 'refresh',
      firmId: null,
    },
    config.platformRefreshSecret,
    {
      algorithm: 'HS256',
      issuer: PLATFORM_JWT_ISSUER,
      audience: PLATFORM_REFRESH_AUDIENCE,
      subject: sub,
      jwtid: jti,
      expiresIn: toExpiresInSeconds(config.refreshTtl),
    },
  );
}

export function verifyPlatformRefreshToken(
  token: string,
  config: JwtConfig,
): PlatformRefreshTokenClaims {
  return verifyJwtPayload(
    token,
    config.platformRefreshSecret,
    PLATFORM_JWT_ISSUER,
    PLATFORM_REFRESH_AUDIENCE,
    platformRefreshClaimsSchema,
  ) as PlatformRefreshTokenClaims;
}
