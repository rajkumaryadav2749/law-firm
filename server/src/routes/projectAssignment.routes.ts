import { type RequestHandler, Router } from 'express';

import { createProjectAssignmentController } from '@/controllers/projectAssignment.controller.js';
import { type LivePrincipalVerifier, requireFirmAuth } from '@/middlewares/authenticate.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { ProjectAssignmentService } from '@/services/projectAssignment.service.js';
import { AppError } from '@/utils/appError.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  createProjectAssignmentSchema,
  listMyProjectAssignmentsQuerySchema,
  listProjectAssignmentsQuerySchema,
  projectAssignmentIdParamsSchema,
  unassignProjectAssignmentSchema,
  updateProjectAssignmentSchema,
} from '@/validations/projectAssignment.validation.js';

export interface ProjectAssignmentRouterDeps {
  projectAssignmentService: ProjectAssignmentService;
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
 * Mounts `/api/v1/project-assignments/*` strictly scoped to the verified firm
 * `TenantContext`. Self route (`/me`) allows `firmAdmin | user | staff`;
 * management & lifecycle routes strictly require `userType === 'firmAdmin'`.
 * Zero hard-delete `DELETE` route (`AUTH-05`).
 */
export function createProjectAssignmentRouter(deps: ProjectAssignmentRouterDeps): Router {
  const router = Router();
  const controller = createProjectAssignmentController({
    projectAssignmentService: deps.projectAssignmentService,
  });

  const baseGuards = [
    requireFirmAuth({
      jwtConfig: deps.jwtConfig,
      verifyLivePrincipal: deps.verifyLivePrincipal,
    }),
    requireFirmTenantContext(),
  ];

  // Mount `/me` strictly before `/:id` so Express never parses "me" as an ObjectId param.
  router.get(
    '/me',
    ...baseGuards,
    validateRequest({ query: listMyProjectAssignmentsQuerySchema }),
    controller.listMyAssignments,
  );

  router.get(
    '/',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ query: listProjectAssignmentsQuerySchema }),
    controller.listAssignments,
  );
  router.post(
    '/',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ body: createProjectAssignmentSchema }),
    controller.createAssignment,
  );
  router.get(
    '/:id',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({ params: projectAssignmentIdParamsSchema }),
    controller.getAssignmentById,
  );
  router.patch(
    '/:id',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({
      params: projectAssignmentIdParamsSchema,
      body: updateProjectAssignmentSchema,
    }),
    controller.updateAssignment,
  );
  router.post(
    '/:id/unassign',
    ...baseGuards,
    requireFirmAdminRole,
    validateRequest({
      params: projectAssignmentIdParamsSchema,
      body: unassignProjectAssignmentSchema,
    }),
    controller.unassignAssignment,
  );

  return router;
}
