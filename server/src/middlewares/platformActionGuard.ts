import type { Request, RequestHandler } from 'express';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type PlatformAdminAuthorityVerifier,
  type PlatformPermissionKey,
  requireActivePlatformAdmin,
  requirePlatformPermission,
} from '@/middlewares/platformAuthority.js';
import { AppError } from '@/utils/appError.js';
import { getExecutionContext, getOptionalTenantContext } from '@/utils/tenantContext.js';

/**
 * Canonical allow-list of approved Super Admin administrative actions and
 * their required live `platformPermissions` flag (`null` strictly for
 * self-profile read). Any action string outside this registry fails closed.
 */
export const APPROVED_PLATFORM_ADMIN_ACTIONS = {
  'platform.admin.readSelf': null,
  'platform.admin.list': 'managePlatformAdmins',
  'platform.admin.read': 'managePlatformAdmins',
  'platform.admin.create': 'managePlatformAdmins',
  'platform.admin.update': 'managePlatformAdmins',
  'platform.admin.changeStatus': 'managePlatformAdmins',
  'platform.firm.list': 'manageFirms',
  'platform.firm.read': 'manageFirms',
  'platform.firm.create': 'manageFirms',
  'platform.firm.update': 'manageFirms',
  'platform.firm.activate': 'manageFirms',
  'platform.firm.suspend': 'manageFirms',
  'platform.firm.reactivate': 'manageFirms',
  'platform.firm.archive': 'manageFirms',
  'platform.firm.auditRead': 'manageFirms',
  'platform.firm.provisionAdmin': 'manageFirms',
} as const satisfies Record<string, PlatformPermissionKey | null>;

export type ApprovedPlatformAdminAction = keyof typeof APPROVED_PLATFORM_ADMIN_ACTIONS;

export function isApprovedPlatformAdminAction(
  action: string,
): action is ApprovedPlatformAdminAction {
  return Object.prototype.hasOwnProperty.call(APPROVED_PLATFORM_ADMIN_ACTIONS, action);
}

/**
 * Fail-closed runtime guard guaranteeing a Super Admin request carries strictly
 * isolated `platform` scope (`firmId: null`) with zero firm/tenant context
 * leaked onto Express `req` or `AsyncLocalStorage`.
 */
export function assertPlatformContextIsolated(req: Request): void {
  if (!req.auth || req.auth.actorType !== 'platformAdmin' || req.auth.firmId !== null) {
    throw AppError.forbidden(
      'Platform session cannot inherit firm context',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (req.tenant !== undefined) {
    throw AppError.forbidden(
      'Platform session cannot carry firm tenant context',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (
    !req.platformContext ||
    req.platformContext.scope !== 'platform' ||
    req.platformContext.firmId !== null
  ) {
    throw AppError.forbidden(
      'Isolated platform execution context is required',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const activeContext = getExecutionContext();
  if (
    !activeContext ||
    activeContext.scope !== 'platform' ||
    activeContext.firmId !== null ||
    getOptionalTenantContext() !== undefined
  ) {
    throw AppError.forbidden(
      'Platform session cannot inherit firm execution context',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

/**
 * Enforces:
 * 1. Action key exists in `APPROVED_PLATFORM_ADMIN_ACTIONS` (fails closed `403`).
 * 2. Strict non-inheritance of firm/tenant context on `req` and `AsyncLocalStorage`.
 * 3. Live `platformAdmin` status, `authzVersion`, and mapped permission check.
 * 4. Read-only `req.platformAction` audit metadata (never sets `req.tenant`/`firmId`).
 */
export function requireApprovedPlatformAction(
  action: ApprovedPlatformAdminAction,
  verifier?: PlatformAdminAuthorityVerifier,
): RequestHandler {
  if (!isApprovedPlatformAdminAction(action)) {
    throw AppError.forbidden('Unapproved platform administrative action');
  }

  const requiredPermission: PlatformPermissionKey | null = APPROVED_PLATFORM_ADMIN_ACTIONS[action];
  const permissionGuard =
    requiredPermission === null
      ? requireActivePlatformAdmin({ verifier })
      : requirePlatformPermission(requiredPermission, { verifier });

  return (req, res, next) => {
    if (!isApprovedPlatformAdminAction(action)) {
      next(AppError.forbidden('Unapproved platform administrative action'));
      return;
    }

    try {
      assertPlatformContextIsolated(req);
    } catch (err) {
      next(err);
      return;
    }

    permissionGuard(req, res, (err?: unknown) => {
      if (err !== undefined) {
        next(err);
        return;
      }
      req.platformAction = action;
      next();
    });
  };
}
