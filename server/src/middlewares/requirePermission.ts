import type { Request, RequestHandler } from 'express';

import type { PermissionActionCode, PermissionModuleCode } from '@/constants/permissions.js';
import type { TenantJobAuthorizeHook } from '@/jobs/tenantJobContext.js';
import {
  createPermissionEvaluationService,
  type PermissionEvaluationService,
  type PermissionRecordContext,
} from '@/services/permissionEvaluation.service.js';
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
 * RBAC permission inside background workers before PDF/Excel export execution.
 */
export function createRbacJobAuthorizer<TPayload>(
  permissionService: PermissionEvaluationService,
  config: RbacJobAuthorizerConfig<TPayload>,
): TenantJobAuthorizeHook<TPayload> {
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
