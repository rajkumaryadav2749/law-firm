import { type RequestHandler, Router } from 'express';

import { createRoleTemplateController } from '@/controllers/roleTemplate.controller.js';
import { createUserController } from '@/controllers/user.controller.js';
import { type LivePrincipalVerifier, requireFirmAuth } from '@/middlewares/authenticate.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { RoleTemplateService } from '@/services/roleTemplate.service.js';
import type { UserService } from '@/services/user.service.js';
import { AppError } from '@/utils/appError.js';
import type { JwtConfig } from '@/utils/jwt.js';
import { assignUserRolePermissionsSchema } from '@/validations/roleTemplate.validation.js';
import {
  createFirmUserSchema,
  listUsersQuerySchema,
  updateFirmUserProfileSchema,
  updateSelfProfileSchema,
  userIdParamsSchema,
  userOptionalReasonSchema,
  userRequiredReasonSchema,
} from '@/validations/user.validation.js';

export interface UserRouterDeps {
  userService: UserService;
  roleTemplateService?: RoleTemplateService;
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
 * Mounts `/api/v1/users/*` strictly scoped to the verified firm `TenantContext`.
 * Self routes (`/me`) allow `firmAdmin | user | staff`; management & lifecycle
 * routes strictly require `userType === 'firmAdmin'`.
 * Zero bulk CSV import (`OOS-06`) and zero multi-firm switching (`RC-08`).
 */
export function createUserRouter(deps: UserRouterDeps): Router {
  const router = Router();
  const controller = createUserController({ userService: deps.userService });

  const baseGuards = [
    requireFirmAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requireFirmTenantContext(),
  ];

  // Mount `/me` strictly before `/:id` so Express never parses "me" as an ObjectId param.
  router.get('/me', ...baseGuards, controller.getMe);
  router.patch(
    '/me',
    ...baseGuards,
    validateRequest({ body: updateSelfProfileSchema }),
    controller.updateMe,
  );

  const roleTemplateController = deps.roleTemplateService
    ? createRoleTemplateController({ roleTemplateService: deps.roleTemplateService })
    : null;

  if (roleTemplateController) {
    router.get('/me/permissions', ...baseGuards, roleTemplateController.getSelfPermissions);
  }

  router.get(
    '/',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ query: listUsersQuerySchema }),
    controller.listUsers,
  );
  router.post(
    '/',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ body: createFirmUserSchema }),
    controller.createUser,
  );
  router.get(
    '/:id',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema }),
    controller.getUserById,
  );
  router.patch(
    '/:id',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: updateFirmUserProfileSchema }),
    controller.updateUser,
  );
  router.post(
    '/:id/activate',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: userOptionalReasonSchema }),
    controller.activateUser,
  );
  router.post(
    '/:id/deactivate',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: userRequiredReasonSchema }),
    controller.deactivateUser,
  );
  router.post(
    '/:id/lock',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: userRequiredReasonSchema }),
    controller.lockUser,
  );
  router.post(
    '/:id/unlock',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: userOptionalReasonSchema }),
    controller.unlockUser,
  );
  router.post(
    '/:id/reset-password',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: userIdParamsSchema, body: userRequiredReasonSchema }),
    controller.resetPassword,
  );

  if (roleTemplateController) {
    router.get(
      '/:id/permissions',
      ...baseGuards,
      requireFirmAdminRole,
      validateRequest({ params: userIdParamsSchema }),
      roleTemplateController.getUserPermissions,
    );
    router.patch(
      '/:id/permissions',
      ...baseGuards,
      requireFirmAdminRole,
      validateRequest({ params: userIdParamsSchema, body: assignUserRolePermissionsSchema }),
      roleTemplateController.updateUserPermissions,
    );
  }

  return router;
}
