import { type RequestHandler, Router } from 'express';

import { createFirmSettingsController } from '@/controllers/firmSettings.controller.js';
import { type LivePrincipalVerifier, requireFirmAuth } from '@/middlewares/authenticate.js';
import { requirePermission } from '@/middlewares/requirePermission.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { FirmSettingsService } from '@/services/firmSettings.service.js';
import type { PermissionEvaluationService } from '@/services/permissionEvaluation.service.js';
import {
  createSequenceCounterService,
  type SequenceCounterService,
} from '@/services/sequenceCounter.service.js';
import { AppError } from '@/utils/appError.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  listFirmSettingsAuditQuerySchema,
  listNumberingCountersQuerySchema,
  updateFirmApprovalFlagsSchema,
  updateFirmNumberingPrefixesSchema,
  updateFirmPrivacyFlagsSchema,
  updateFirmProfileSettingsSchema,
} from '@/validations/firmSettings.validation.js';

export interface FirmSettingsRouterDeps {
  firmSettingsService: FirmSettingsService;
  sequenceCounterService?: SequenceCounterService;
  permissionService?: PermissionEvaluationService;
  jwtConfig: JwtConfig;
  verifyLivePrincipal?: LivePrincipalVerifier;
}

const requireFirmAdminRole: RequestHandler = (req, _res, next) => {
  if (!req.tenant || req.tenant.userType !== 'firmAdmin') {
    next(AppError.forbidden('Firm administrator access is required'));
    return;
  }
  next();
};

/**
 * Mounts `/api/v1/firm-settings` strictly scoped to the verified firm
 * `TenantContext` (`TEN-03`, `TEN-04`, `TEN-05`, `OOS-11`, `RBAC-007`).
 * - `GET /`: requires `FIRM_MASTER.VIEW` (masks PAN/GSTIN/bank for callers
 *   with `canViewTaxAndBankDetails === false`; returns computed effective flags).
 * - `PATCH /`, `/numbering`, `/approvals`, `/privacy`: strictly restricted to
 *   `firmAdmin` (+ `FIRM_MASTER.EDIT` when `permissionService` is wired) with
 *   optimistic `expectedVersion` locking and append-only `audit_events`.
 * - `GET /audit-events`: Firm Admin paginated `firm_settings` audit trail
 *   (diff redaction governed by `canViewAuditDiffs`). Zero hard-delete routes.
 */
export function createFirmSettingsRouter(deps: FirmSettingsRouterDeps): Router {
  const router = Router();
  const controller = createFirmSettingsController({
    firmSettingsService: deps.firmSettingsService,
    sequenceCounterService: deps.sequenceCounterService ?? createSequenceCounterService(),
  });

  const baseGuards = [
    requireFirmAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requireFirmTenantContext(),
  ];

  const viewGuard: RequestHandler = deps.permissionService
    ? requirePermission('FIRM_MASTER', 'VIEW', { permissionService: deps.permissionService })
    : requireFirmAdminRole;

  const editGuards: RequestHandler[] = deps.permissionService
    ? [
        requireFirmAdminRole,
        requirePermission('FIRM_MASTER', 'EDIT', { permissionService: deps.permissionService }),
      ]
    : [requireFirmAdminRole];

  router.get('/', ...baseGuards, viewGuard, controller.getFirmSettings);
  router.patch(
    '/',
    ...baseGuards,
    ...editGuards,
    validateRequest({ body: updateFirmProfileSettingsSchema }),
    controller.updateFirmProfileSettings,
  );
  router.patch(
    '/numbering',
    ...baseGuards,
    ...editGuards,
    validateRequest({ body: updateFirmNumberingPrefixesSchema }),
    controller.updateFirmNumberingPrefixes,
  );
  router.get(
    '/numbering/counters',
    ...baseGuards,
    requireFirmAdminRole,
    viewGuard,
    validateRequest({ query: listNumberingCountersQuerySchema }),
    controller.listFirmNumberingCounters,
  );
  router.patch(
    '/approvals',
    ...baseGuards,
    ...editGuards,
    validateRequest({ body: updateFirmApprovalFlagsSchema }),
    controller.updateFirmApprovalFlags,
  );
  router.patch(
    '/privacy',
    ...baseGuards,
    ...editGuards,
    validateRequest({ body: updateFirmPrivacyFlagsSchema }),
    controller.updateFirmPrivacyFlags,
  );
  router.get(
    '/audit-events',
    ...baseGuards,
    requireFirmAdminRole,
    viewGuard,
    validateRequest({ query: listFirmSettingsAuditQuerySchema }),
    controller.listFirmSettingsAuditEvents,
  );

  return router;
}
