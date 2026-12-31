import type { Request, RequestHandler } from 'express';
import type { Types } from 'mongoose';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import {
  assertProjectInScope,
  type AssignedProjectScope,
  type ProjectScopeLookupPort,
  resolveAssignedProjectScope,
} from '@/utils/projectScope.js';

export type ProjectIdResolver = (
  req: Request,
) =>
  string | Types.ObjectId | null | undefined | Promise<string | Types.ObjectId | null | undefined>;

export interface RequireAssignedProjectAccessOptions {
  lookup?: ProjectScopeLookupPort;
  notFoundBehavior?: 'notFound' | 'forbidden';
  allowMissingProjectId?: boolean;
}

function hasMatchingAttachedScope(req: Request): req is Request & {
  projectScope: Readonly<AssignedProjectScope>;
} {
  if (!req.projectScope || !req.tenant) {
    return false;
  }
  return (
    req.projectScope.firmId.toHexString().toLowerCase() === req.tenant.firmIdHex.toLowerCase() &&
    req.projectScope.actorId.toHexString().toLowerCase() === req.tenant.actorIdHex.toLowerCase() &&
    req.projectScope.userType === req.tenant.userType
  );
}

/**
 * Resolves the authoritative live `AssignedProjectScope` strictly from verified
 * `req.tenant` and attaches the frozen scope object onto `req.projectScope`.
 * Fails closed with `403 TENANT_ISOLATION_VIOLATION` when unauthenticated or
 * called from a `platformAdmin` context.
 */
export function attachProjectScope(lookup?: ProjectScopeLookupPort): RequestHandler {
  return async (req, _res, next) => {
    try {
      req.projectScope = await resolveAssignedProjectScope(lookup, req.tenant);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Fail-closed accessor returning the verified `req.projectScope`.
 * Throws `403 TENANT_ISOLATION_VIOLATION` if `attachProjectScope` /
 * `requireAssignedProjectAccess` has not populated the scope on the request.
 */
export function requireProjectScopeForRequest(req: Request): Readonly<AssignedProjectScope> {
  if (!hasMatchingAttachedScope(req)) {
    throw AppError.forbidden(
      'Project access scope has not been established for this request',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  return req.projectScope;
}

/**
 * Express middleware enforcing assigned-project access (`AUTH-05`, `TEN-007`)
 * for detail, transaction, document, and action routes targeting a project ID.
 * Reuses a matching `req.projectScope` when already attached; otherwise resolves
 * live active assignments. Defaults to neutral `404 NOT_FOUND` to avoid
 * unassigned project existence side-channels.
 */
export function requireAssignedProjectAccess(
  resolveProjectId: ProjectIdResolver,
  options: RequireAssignedProjectAccessOptions = {},
): RequestHandler {
  return async (req, _res, next) => {
    try {
      const scope = hasMatchingAttachedScope(req)
        ? req.projectScope
        : await resolveAssignedProjectScope(options.lookup, req.tenant);
      req.projectScope = scope;

      const targetProjectId = await resolveProjectId(req);
      if (targetProjectId === null || targetProjectId === undefined || targetProjectId === '') {
        if (options.allowMissingProjectId === true) {
          next();
          return;
        }
      }

      assertProjectInScope(scope, targetProjectId, {
        notFoundBehavior: options.notFoundBehavior,
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}
