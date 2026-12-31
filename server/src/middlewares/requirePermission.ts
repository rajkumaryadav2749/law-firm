import type { Request, RequestHandler } from 'express';
import type { Types } from 'mongoose';

import type { PermissionActionCode, PermissionModuleCode } from '@/constants/permissions.js';
import type { TenantJobAuthorizeHook } from '@/jobs/tenantJobContext.js';
import {
  createPermissionEvaluationService,
  type PermissionEvaluationService,
  type PermissionRecordContext,
} from '@/services/permissionEvaluation.service.js';
import { AppError } from '@/utils/appError.js';
import {
  type ProjectScopeLookupPort,
  resolveAssignedProjectScope,
  resolveScopedProjectFilterIds,
} from '@/utils/projectScope.js';
import {
  createDefaultFieldVisibilityFlags,
  redactSensitiveFields,
  type RedactSensitiveOptions,
} from '@/utils/sensitiveFieldRedaction.js';
import type { TenantContext } from '@/utils/tenantContext.js';

export interface RequirePermissionOptions {
  permissionService?: PermissionEvaluationService;
  resolveRecord?: (
    req: Request,
  ) => PermissionRecordContext | undefined | Promise<PermissionRecordContext | undefined>;
  requireAssignedProject?: boolean;
  allowCreatorEditException?: boolean;
}

export interface RbacJobAuthorizerConfig<TPayload> {
  module: PermissionModuleCode;
  action: PermissionActionCode;
  getRecord?: (
    data: TPayload,
    context: Readonly<TenantContext>,
  ) => PermissionRecordContext | undefined | Promise<PermissionRecordContext | undefined>;
  requireAssignedProject?: boolean;
  allowCreatorEditException?: boolean;
  projectScopeLookup?: ProjectScopeLookupPort;
  getProjectIds?: (
    data: TPayload,
    context: Readonly<TenantContext>,
  ) =>
    | readonly (string | Types.ObjectId)[]
    | string
    | Types.ObjectId
    | null
    | undefined
    | Promise<readonly (string | Types.ObjectId)[] | string | Types.ObjectId | null | undefined>;
  requireExplicitProjectIds?: boolean;
  notFoundBehavior?: 'notFound' | 'forbidden';
}

let defaultPermissionService: PermissionEvaluationService | null = null;

function getDefaultPermissionService(): PermissionEvaluationService {
  if (!defaultPermissionService) {
    defaultPermissionService = createPermissionEvaluationService();
  }
  return defaultPermissionService;
}

/**
 * Express middleware executing the deterministic 9-step server-side RBAC
 * engine strictly from verified `req.tenant` / `AsyncLocalStorage` context.
 * Never trusts React UI visibility flags, client headers, or request body roles.
 */
export function requirePermission(
  module: PermissionModuleCode,
  action: PermissionActionCode,
  options: RequirePermissionOptions = {},
): RequestHandler {
  const permissionService = options.permissionService ?? getDefaultPermissionService();

  return async (req, _res, next) => {
    try {
      const record = options.resolveRecord ? await options.resolveRecord(req) : undefined;
      const snapshot = await permissionService.assertAllowed({
        module,
        action,
        record,
        requireAssignedProject: options.requireAssignedProject,
        allowCreatorEditException: options.allowCreatorEditException,
        explicitContext: req.tenant,
      });

      req.authz = Object.freeze({
        firmId: snapshot.firmId,
        actorId: snapshot.actorId,
        userType: snapshot.userType,
        roleTemplateId: snapshot.roleTemplateId,
        authzVersion: snapshot.authzVersion,
        effectivePermissions: snapshot.effectivePermissions,
        effectiveFieldVisibility: snapshot.effectiveFieldVisibility,
        lastGrantSource: snapshot.source,
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Server-side DTO redactor bound to `req.authz.effectiveFieldVisibility`.
 * Fails closed to all-`false` least-privilege flags if `req.authz` is missing.
 */
export function redactResponseForRequest<T>(
  req: Request,
  payload: T,
  options?: RedactSensitiveOptions,
): Partial<T> {
  const flags = req.authz?.effectiveFieldVisibility ?? createDefaultFieldVisibilityFlags();
  return redactSensitiveFields(payload, flags, options);
}

/**
 * Adapts `PermissionEvaluationService` to `createTenantJobHandler`'s
 * `authorizeJob` hook (`server/src/jobs/tenantJobContext.ts`), re-verifying live
 * RBAC permission (and optional `projectIds[]` assignment scope) inside
 * background workers before PDF/Excel export execution.
 */
export function createRbacJobAuthorizer<TPayload>(
  permissionService: PermissionEvaluationService,
  config: RbacJobAuthorizerConfig<TPayload>,
): TenantJobAuthorizeHook<TPayload> {
  if (config.getProjectIds || config.requireExplicitProjectIds) {
    return createProjectScopedRbacJobAuthorizer(permissionService, config);
  }
  return async (context, data) => {
    const record = config.getRecord ? await config.getRecord(data, context) : undefined;
    await permissionService.assertAllowed({
      module: config.module,
      action: config.action,
      record,
      requireAssignedProject: config.requireAssignedProject,
      allowCreatorEditException: config.allowCreatorEditException,
      explicitContext: context,
    });
    return true;
  };
}

/**
 * Worker authorization hook that re-verifies BOTH live RBAC (`module`, `action`)
 * AND live `project_assignments` scope (single `projectId` or multi-project
 * `projectIds[]` list) at worker execution time. Fails closed if ANY requested
 * project was unassigned or restricted between enqueue and execution (`TEN-007`).
 */
export function createProjectScopedRbacJobAuthorizer<TPayload>(
  permissionService: PermissionEvaluationService,
  config: RbacJobAuthorizerConfig<TPayload>,
): TenantJobAuthorizeHook<TPayload> {
  return async (context, data) => {
    const baseRecord = config.getRecord ? await config.getRecord(data, context) : undefined;
    const scope = await resolveAssignedProjectScope(config.projectScopeLookup, context);
    const rawProjectIds = config.getProjectIds
      ? await config.getProjectIds(data, context)
      : undefined;

    if (rawProjectIds !== undefined && rawProjectIds !== null) {
      const validatedIds = resolveScopedProjectFilterIds(scope, rawProjectIds, {
        rejectOutOfScope: true,
        notFoundBehavior: config.notFoundBehavior ?? 'forbidden',
      });

      if (scope.scope === 'assignedOnly' && validatedIds !== null) {
        if (validatedIds.length === 0) {
          throw AppError.forbidden('At least one assigned project is required for this job');
        }
        for (const projectId of validatedIds) {
          await permissionService.assertAllowed({
            module: config.module,
            action: config.action,
            record: { ...(baseRecord ?? {}), projectId },
            requireAssignedProject: true,
            allowCreatorEditException: config.allowCreatorEditException,
            explicitContext: context,
          });
        }
        return true;
      }

      await permissionService.assertAllowed({
        module: config.module,
        action: config.action,
        record: baseRecord,
        requireAssignedProject: false,
        allowCreatorEditException: config.allowCreatorEditException,
        explicitContext: context,
      });
      return true;
    }

    if (config.requireExplicitProjectIds === true && scope.scope === 'assignedOnly') {
      throw AppError.forbidden('At least one assigned project is required for this job');
    }

    await permissionService.assertAllowed({
      module: config.module,
      action: config.action,
      record: baseRecord,
      requireAssignedProject: config.requireAssignedProject,
      allowCreatorEditException: config.allowCreatorEditException,
      explicitContext: context,
    });
    return true;
  };
}
