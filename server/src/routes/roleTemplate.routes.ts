import { type RequestHandler, Router } from 'express';

import { createRoleTemplateController } from '@/controllers/roleTemplate.controller.js';
import { type LivePrincipalVerifier, requireFirmAuth } from '@/middlewares/authenticate.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { RoleTemplateService } from '@/services/roleTemplate.service.js';
import { AppError } from '@/utils/appError.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  createRoleTemplateSchema,
  listRoleTemplatesQuerySchema,
  roleTemplateIdParamsSchema,
  roleTemplateOptionalReasonSchema,
  roleTemplateRequiredReasonSchema,
  updateRoleTemplateSchema,
} from '@/validations/roleTemplate.validation.js';

export interface RoleTemplateRouterDeps {
  roleTemplateService: RoleTemplateService;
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
 * Mounts `/api/v1/role-templates/*` strictly restricted to verified `firmAdmin`
 * callers within their session `firmId`.
 */
export function createRoleTemplateRouter(deps: RoleTemplateRouterDeps): Router {
  const router = Router();
  const controller = createRoleTemplateController({
    roleTemplateService: deps.roleTemplateService,
  });

  const guards = [
    requireFirmAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requireFirmTenantContext(),
    requireFirmAdminRole,
  ];

  router.get(
    '/',
    ...guards,
    validateRequest({ query: listRoleTemplatesQuerySchema }),
    controller.listTemplates,
  );
  router.post(
    '/',
    ...guards,
    validateRequest({ body: createRoleTemplateSchema }),
    controller.createTemplate,
  );
  // Mount `/seed-defaults` strictly before `/:id` so Express never parses it as an ObjectId param.
  router.post('/seed-defaults', ...guards, controller.seedDefaults);
  router.get(
    '/:id',
    ...guards,
    validateRequest({ params: roleTemplateIdParamsSchema }),
    controller.getTemplateById,
  );
  router.patch(
    '/:id',
    ...guards,
    validateRequest({ params: roleTemplateIdParamsSchema, body: updateRoleTemplateSchema }),
    controller.updateTemplate,
  );
  router.post(
    '/:id/activate',
    ...guards,
    validateRequest({ params: roleTemplateIdParamsSchema, body: roleTemplateOptionalReasonSchema }),
    controller.activateTemplate,
  );
  router.post(
    '/:id/deactivate',
    ...guards,
    validateRequest({ params: roleTemplateIdParamsSchema, body: roleTemplateRequiredReasonSchema }),
    controller.deactivateTemplate,
  );

  return router;
}
