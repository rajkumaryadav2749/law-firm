import type { RequestHandler } from 'express';

import type { AccountStatus } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  createDefaultPlatformPermissions,
  PLATFORM_PERMISSION_KEYS,
  PlatformAdminModel,
  type PlatformAdminPermissions,
  type PlatformPermissionKey,
} from '@/models/platform/platformAdmin.model.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';

export { PLATFORM_PERMISSION_KEYS, type PlatformPermissionKey };

export interface PlatformAdminAuthorityRecord {
  id: string;
  status: AccountStatus;
  authzVersion: number;
  platformPermissions: PlatformAdminPermissions;
}

/**
 * Injectable port for live platform admin authority re-verification.
 * Never loads or returns `passwordHash`, reset tokens, or invite tokens.
 */
export type PlatformAdminAuthorityVerifier = (
  adminId: string,
) => Promise<PlatformAdminAuthorityRecord | null>;

export interface RequirePlatformPermissionOptions {
  verifier?: PlatformAdminAuthorityVerifier;
}

/**
 * Default Mongoose-backed verifier querying minimal authorization fields via `.lean()`.
 */
export function createMongoosePlatformAdminAuthorityVerifier(): PlatformAdminAuthorityVerifier {
  return async (adminId: string) => {
    if (!isValidObjectIdHex(adminId)) {
      return null;
    }
    const admin = await PlatformAdminModel.findOne({ _id: toObjectId(adminId, 'adminId') })
      .select({ _id: 1, status: 1, authzVersion: 1, platformPermissions: 1 })
      .lean()
      .exec();

    if (!admin) {
      return null;
    }

    return {
      id: admin._id.toHexString(),
      status: admin.status,
      authzVersion: admin.authzVersion,
      platformPermissions: createDefaultPlatformPermissions(admin.platformPermissions),
    };
  };
}

/**
 * Enforces live Super Admin authority and granular `platformPermissions` checks.
 * Must follow `requirePlatformAdminAuth` and `requirePlatformAdminContext`.
 *
 * Invariants:
 * - Rejects unauthenticated (`401`) and firm-user callers (`403 FORBIDDEN`).
 * - Rejects missing, inactive/locked (`401 ACCOUNT_INACTIVE`), or stale `authzVersion` (`401`).
 * - Rejects missing required permission flag(s) (`403 FORBIDDEN`).
 * - Never sets `req.tenant` or any `firmId`.
 */
export function requirePlatformPermission(
  permission: PlatformPermissionKey | readonly PlatformPermissionKey[],
  options: RequirePlatformPermissionOptions = {},
): RequestHandler {
  const requiredPermissions: readonly PlatformPermissionKey[] = Array.isArray(permission)
    ? permission
    : [permission];
  const verifier = options.verifier ?? createMongoosePlatformAdminAuthorityVerifier();

  return async (req, _res, next) => {
    try {
      if (!req.auth) {
        throw AppError.unauthorized('Authentication required');
      }

      if (
        req.auth.actorType !== 'platformAdmin' ||
        req.auth.firmId !== null ||
        req.tenant !== undefined
      ) {
        throw AppError.forbidden('Platform administrator authority is required');
      }

      if (
        !req.platformContext ||
        req.platformContext.scope !== 'platform' ||
        req.platformContext.firmId !== null
      ) {
        throw AppError.forbidden('Platform administrator context is required');
      }

      const liveAdmin = await verifier(req.auth.actorId);
      if (!liveAdmin) {
        throw AppError.unauthorized('Invalid or expired authentication token');
      }

      if (liveAdmin.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive. Contact the platform administrator.',
          statusCode: 401,
        });
      }

      if (liveAdmin.authzVersion !== req.auth.authzVersion) {
        throw AppError.unauthorized('Session permissions are stale; please refresh session');
      }

      const normalizedPermissions = createDefaultPlatformPermissions(liveAdmin.platformPermissions);

      for (const permKey of requiredPermissions) {
        if (normalizedPermissions[permKey] !== true) {
          throw AppError.forbidden('Insufficient platform administrator permissions');
        }
      }

      req.platformPermissions = Object.freeze(normalizedPermissions);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Convenience guard requiring an active, fresh-`authzVersion` `platformAdmin`
 * without requiring a specific elevated mutation permission (e.g. `GET /me`).
 */
export function requireActivePlatformAdmin(
  options: RequirePlatformPermissionOptions = {},
): RequestHandler {
  return requirePlatformPermission([], options);
}
