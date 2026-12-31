import { Router } from 'express';

import { createPlatformFirmController } from '@/controllers/platformFirm.controller.js';
import {
  type LivePrincipalVerifier,
  requireFirmAuth,
  requirePlatformAdminAuth,
} from '@/middlewares/authenticate.js';
import { requireApprovedPlatformAction } from '@/middlewares/platformActionGuard.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import {
  rejectSpoofedTenantScope,
  requireFirmTenantContext,
  requirePlatformAdminContext,
} from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { PlatformFirmService } from '@/services/platformFirm.service.js';
import type { UserService } from '@/services/user.service.js';
import { AppError } from '@/utils/appError.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  activateFirmCommandSchema,
  createPlatformFirmSchema,
  firmReasonCommandSchema,
  listFirmAuditQuerySchema,
  listPlatformFirmsQuerySchema,
  platformFirmIdParamsSchema,
  updatePlatformFirmSchema,
} from '@/validations/platformFirm.validation.js';
import { provisionFirmAdminSchema } from '@/validations/user.validation.js';

export interface PlatformFirmRouterDeps {
  platformFirmService: PlatformFirmService;
  userService?: UserService;
  jwtConfig: JwtConfig;
  authorityVerifier?: PlatformAdminAuthorityVerifier;
  verifyLivePrincipal?: LivePrincipalVerifier;
}

export interface OwnFirmProfileRouterDeps {
  platformFirmService: PlatformFirmService;
  jwtConfig: JwtConfig;
  verifyLivePrincipal?: LivePrincipalVerifier;
}

/**
 * Mounts Super Admin firm registry & lifecycle endpoints at `/api/v1/platform/firms`.
 * Every route enforces isolated `PlatformContext`, zero spoofed tenant fields,
 * and an explicit approved administrative action mapped to `manageFirms`.
 */
export function createPlatformFirmRouter(deps: PlatformFirmRouterDeps): Router {
  const router = Router();
  const controller = createPlatformFirmController({
    platformFirmService: deps.platformFirmService,
    userService: deps.userService,
  });

  const baseGuards = [
    requirePlatformAdminAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requirePlatformAdminContext(),
    rejectSpoofedTenantScope(),
  ];

  router.get(
    '/',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.list', deps.authorityVerifier),
    validateRequest({ query: listPlatformFirmsQuerySchema }),
    controller.listFirms,
  );
  router.post(
    '/',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.create', deps.authorityVerifier),
    validateRequest({ body: createPlatformFirmSchema }),
    controller.createFirm,
  );
  router.get(
    '/:id',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.read', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema }),
    controller.getFirmById,
  );
  router.patch(
    '/:id',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.update', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, body: updatePlatformFirmSchema }),
    controller.updateFirm,
  );
  router.post(
    '/:id/activate',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.activate', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, body: activateFirmCommandSchema }),
    controller.activateFirm,
  );
  router.post(
    '/:id/suspend',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.suspend', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, body: firmReasonCommandSchema }),
    controller.suspendFirm,
  );
  router.post(
    '/:id/reactivate',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.reactivate', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, body: firmReasonCommandSchema }),
    controller.reactivateFirm,
  );
  router.post(
    '/:id/archive',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.archive', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, body: firmReasonCommandSchema }),
    controller.archiveFirm,
  );
  router.get(
    '/:id/audit-events',
    ...baseGuards,
    requireApprovedPlatformAction('platform.firm.auditRead', deps.authorityVerifier),
    validateRequest({ params: platformFirmIdParamsSchema, query: listFirmAuditQuerySchema }),
    controller.listFirmAuditEvents,
  );
  if (deps.userService) {
    router.post(
      '/:id/admins',
      ...baseGuards,
      requireApprovedPlatformAction('platform.firm.provisionAdmin', deps.authorityVerifier),
      validateRequest({ params: platformFirmIdParamsSchema, body: provisionFirmAdminSchema }),
      controller.provisionFirmAdmin,
    );
  }

  return router;
}

/**
 * Mounts read-only own-firm summary endpoint at `/api/v1/firm/profile`
 * strictly for `firmAdmin` actors scoped to their verified session `firmId`.
 */
export function createOwnFirmProfileRouter(deps: OwnFirmProfileRouterDeps): Router {
  const router = Router();
  const controller = createPlatformFirmController({
    platformFirmService: deps.platformFirmService,
  });

  router.get(
    '/profile',
    requireFirmAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requireFirmTenantContext(),
    (req, _res, next) => {
      if (!req.tenant || req.tenant.userType !== 'firmAdmin') {
        next(AppError.forbidden('Firm administrator access is required'));
        return;
      }
      next();
    },
    controller.getOwnFirmProfile,
  );

  return router;
}
