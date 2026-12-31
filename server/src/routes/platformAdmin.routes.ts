import { Router } from 'express';

import { createPlatformAdminController } from '@/controllers/platformAdmin.controller.js';
import {
  type LivePrincipalVerifier,
  requirePlatformAdminAuth,
} from '@/middlewares/authenticate.js';
import { requireApprovedPlatformAction } from '@/middlewares/platformActionGuard.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import {
  rejectSpoofedTenantScope,
  requirePlatformAdminContext,
} from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { PlatformAdminService } from '@/services/platformAdmin.service.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  changePlatformAdminStatusSchema,
  createPlatformAdminSchema,
  listPlatformAdminsQuerySchema,
  platformAdminIdParamsSchema,
  updatePlatformAdminSchema,
} from '@/validations/platformAdmin.validation.js';

export interface PlatformAdminRouterDeps {
  platformAdminService: PlatformAdminService;
  jwtConfig: JwtConfig;
  authorityVerifier?: PlatformAdminAuthorityVerifier;
  verifyLivePrincipal?: LivePrincipalVerifier;
}

/**
 * Mounts `/api/v1/platform/admins/*` routes strictly isolated to platform
 * administrators (`firmId: null`). Every route executes behind an explicit
 * approved-action guard with non-inheritance verification.
 */
export function createPlatformAdminRouter(deps: PlatformAdminRouterDeps): Router {
  const router = Router();
  const controller = createPlatformAdminController({
    platformAdminService: deps.platformAdminService,
  });

  const baseGuards = [
    requirePlatformAdminAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requirePlatformAdminContext(),
    rejectSpoofedTenantScope(),
  ];

  // Mount `/me` strictly before `/:id` so Express never parses "me" as an ObjectId param.
  router.get(
    '/me',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.readSelf', deps.authorityVerifier),
    controller.getMe,
  );

  router.get(
    '/',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.list', deps.authorityVerifier),
    validateRequest({ query: listPlatformAdminsQuerySchema }),
    controller.listAdmins,
  );
  router.post(
    '/',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.create', deps.authorityVerifier),
    validateRequest({ body: createPlatformAdminSchema }),
    controller.createAdmin,
  );
  router.get(
    '/:id',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.read', deps.authorityVerifier),
    validateRequest({ params: platformAdminIdParamsSchema }),
    controller.getAdminById,
  );
  router.patch(
    '/:id',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.update', deps.authorityVerifier),
    validateRequest({ params: platformAdminIdParamsSchema, body: updatePlatformAdminSchema }),
    controller.updateAdmin,
  );
  router.post(
    '/:id/status',
    ...baseGuards,
    requireApprovedPlatformAction('platform.admin.changeStatus', deps.authorityVerifier),
    validateRequest({ params: platformAdminIdParamsSchema, body: changePlatformAdminStatusSchema }),
    controller.changeStatus,
  );

  return router;
}
