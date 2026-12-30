import type { Request, RequestHandler } from 'express';

import type { SessionActorType } from '@/constants/enums.js';
import type {
  AuthenticatedRequestContext,
  FirmAuthContext,
  PlatformAuthContext,
} from '@/types/express.js';
import { AppError } from '@/utils/appError.js';
import { type JwtConfig, verifyFirmAccessToken, verifyPlatformAccessToken } from '@/utils/jwt.js';

const BEARER_TOKEN_PATTERN = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

/**
 * Optional server-side hook invoked after cryptographic JWT verification
 * (plugged in during `013.3` to check revoked `login_sessions`, inactive users,
 * suspended firms, and stale `authzVersion`).
 */
export type LivePrincipalVerifier = (claims: AuthenticatedRequestContext) => Promise<void>;

export interface AuthenticateMiddlewareOptions {
  jwtConfig: JwtConfig;
  allowedActorTypes: readonly SessionActorType[];
  verifyLivePrincipal?: LivePrincipalVerifier;
}

export interface ScopedAuthMiddlewareOptions {
  jwtConfig: JwtConfig;
  verifyLivePrincipal?: LivePrincipalVerifier;
}

/**
 * Extracts a JWT strictly from the `Authorization: Bearer <token>` header.
 * Rejects missing headers, non-Bearer schemes, extra whitespace, and query/body tokens.
 */
export function extractBearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) {
    return null;
  }
  const match = BEARER_TOKEN_PATTERN.exec(header);
  return match?.[1] ?? null;
}

function toFirmAuthContext(token: string, jwtConfig: JwtConfig): FirmAuthContext | null {
  try {
    const claims = verifyFirmAccessToken(token, jwtConfig);
    return {
      actorType: 'firmUser',
      actorId: claims.sub,
      sessionId: claims.sid,
      firmId: claims.firmId,
      firmCode: claims.firmCode,
      userType: claims.userType,
      roleTemplateId: claims.roleTemplateId,
      authzVersion: claims.authzVersion,
      mustResetPassword: claims.mustResetPassword,
    };
  } catch {
    return null;
  }
}

function toPlatformAuthContext(token: string, jwtConfig: JwtConfig): PlatformAuthContext | null {
  try {
    const claims = verifyPlatformAccessToken(token, jwtConfig);
    return {
      actorType: 'platformAdmin',
      actorId: claims.sub,
      sessionId: claims.sid,
      firmId: null,
      authzVersion: claims.authzVersion,
      mustResetPassword: claims.mustResetPassword,
    };
  } catch {
    return null;
  }
}

/**
 * Verifies a Bearer access JWT against the allowed issuer(s) without trusting
 * client-supplied `firmId` or headers. Cross-issuer valid tokens return `403 FORBIDDEN`
 * per `AUTH-004` strict authority separation; invalid/expired tokens return `401`.
 */
export function createAuthenticateMiddleware(
  options: AuthenticateMiddlewareOptions,
): RequestHandler {
  const allowFirm = options.allowedActorTypes.includes('firmUser');
  const allowPlatform = options.allowedActorTypes.includes('platformAdmin');

  return async (req, _res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        throw AppError.unauthorized('Authentication required');
      }

      let context: AuthenticatedRequestContext | null = null;

      if (allowFirm) {
        context = toFirmAuthContext(token, options.jwtConfig);
      }
      if (!context && allowPlatform) {
        context = toPlatformAuthContext(token, options.jwtConfig);
      }

      if (!context) {
        if (allowFirm && !allowPlatform && toPlatformAuthContext(token, options.jwtConfig)) {
          throw AppError.forbidden('Platform admin token is not permitted on firm routes');
        }
        if (allowPlatform && !allowFirm && toFirmAuthContext(token, options.jwtConfig)) {
          throw AppError.forbidden('Firm user token is not permitted on platform routes');
        }
        throw AppError.unauthorized('Invalid or expired authentication token');
      }

      if (options.verifyLivePrincipal) {
        await options.verifyLivePrincipal(context);
      }

      req.auth = context;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireFirmAuth(options: ScopedAuthMiddlewareOptions): RequestHandler {
  return createAuthenticateMiddleware({
    ...options,
    allowedActorTypes: ['firmUser'],
  });
}

export function requirePlatformAdminAuth(options: ScopedAuthMiddlewareOptions): RequestHandler {
  return createAuthenticateMiddleware({
    ...options,
    allowedActorTypes: ['platformAdmin'],
  });
}
