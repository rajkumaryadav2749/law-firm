import { Router } from 'express';

import { buildOpenApiDocument } from '@/config/openapi.js';
import type { ReadinessChecker } from '@/controllers/health.controller.js';
import { type AuthRouterDeps, createAuthRouter } from '@/routes/auth.routes.js';
import {
  createFirmSettingsRouter,
  type FirmSettingsRouterDeps,
} from '@/routes/firmSettings.routes.js';
import { createHealthRouter } from '@/routes/health.routes.js';
import {
  createPlatformAdminRouter,
  type PlatformAdminRouterDeps,
} from '@/routes/platformAdmin.routes.js';
import {
  createOwnFirmProfileRouter,
  createPlatformFirmRouter,
  type OwnFirmProfileRouterDeps,
  type PlatformFirmRouterDeps,
} from '@/routes/platformFirm.routes.js';
import {
  createProjectAssignmentRouter,
  type ProjectAssignmentRouterDeps,
} from '@/routes/projectAssignment.routes.js';
import {
  createRoleTemplateRouter,
  type RoleTemplateRouterDeps,
} from '@/routes/roleTemplate.routes.js';
import { createUserRouter, type UserRouterDeps } from '@/routes/user.routes.js';

export interface CreateApiRouterOptions {
  apiPrefix?: string;
  enableOpenApiDocs?: boolean;
  checkReadiness?: ReadinessChecker;
  auth?: AuthRouterDeps;
  platformAdmins?: PlatformAdminRouterDeps;
  platformFirms?: PlatformFirmRouterDeps;
  firmProfile?: OwnFirmProfileRouterDeps;
  users?: UserRouterDeps;
  roleTemplates?: RoleTemplateRouterDeps;
  projectAssignments?: ProjectAssignmentRouterDeps;
  firmSettings?: FirmSettingsRouterDeps;
}

/**
 * Builds the versioned `/api/v1` router. OpenAPI 3.1 JSON stays fail-closed
 * (`404`) unless `enableOpenApiDocs` is explicitly `true`.
 */
export function createApiRouter(options: CreateApiRouterOptions = {}): Router {
  const apiRouter = Router();
  const apiPrefix = options.apiPrefix ?? '/api/v1';

  apiRouter.use(createHealthRouter({ checkReadiness: options.checkReadiness }));

  if (options.auth) {
    apiRouter.use('/auth', createAuthRouter(options.auth));
  }

  if (options.platformAdmins) {
    apiRouter.use('/platform/admins', createPlatformAdminRouter(options.platformAdmins));
  }

  if (options.platformFirms) {
    apiRouter.use('/platform/firms', createPlatformFirmRouter(options.platformFirms));
  }

  if (options.firmProfile) {
    apiRouter.use('/firm', createOwnFirmProfileRouter(options.firmProfile));
  }

  if (options.users) {
    apiRouter.use('/users', createUserRouter(options.users));
  }

  if (options.roleTemplates) {
    apiRouter.use('/role-templates', createRoleTemplateRouter(options.roleTemplates));
  }

  if (options.projectAssignments) {
    apiRouter.use(
      '/project-assignments',
      createProjectAssignmentRouter(options.projectAssignments),
    );
  }

  if (options.firmSettings) {
    apiRouter.use('/firm-settings', createFirmSettingsRouter(options.firmSettings));
  }

  if (options.enableOpenApiDocs === true) {
    apiRouter.get('/openapi.json', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(buildOpenApiDocument({ apiPrefix }));
    });
  }

  return apiRouter;
}

const defaultApiRouter = createApiRouter({ enableOpenApiDocs: false });

export default defaultApiRouter;
