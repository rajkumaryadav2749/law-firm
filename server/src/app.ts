import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';

import { createHttpLogger, getDefaultLogger } from '@/config/logger.js';
import type { ReadinessChecker } from '@/controllers/health.controller.js';
import { createErrorHandler, notFoundHandler } from '@/middlewares/errorHandler.js';
import { createApiRateLimiter, type RateLimiterOptions } from '@/middlewares/rateLimit.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import type { AuthRouterDeps } from '@/routes/auth.routes.js';
import type { FirmSettingsRouterDeps } from '@/routes/firmSettings.routes.js';
import { createApiRouter } from '@/routes/index.js';
import type { PlatformAdminRouterDeps } from '@/routes/platformAdmin.routes.js';
import type {
  OwnFirmProfileRouterDeps,
  PlatformFirmRouterDeps,
} from '@/routes/platformFirm.routes.js';
import type { ProjectAssignmentRouterDeps } from '@/routes/projectAssignment.routes.js';
import type { RoleTemplateRouterDeps } from '@/routes/roleTemplate.routes.js';
import type { UserRouterDeps } from '@/routes/user.routes.js';
import { AppError } from '@/utils/appError.js';

export interface CreateAppOptions {
  apiPrefix?: string;
  corsOrigins?: readonly string[];
  trustProxy?: boolean;
  logger?: Logger;
  ignoreHealthLive?: boolean;
  enableOpenApiDocs?: boolean;
  rateLimit?: Omit<RateLimiterOptions, 'apiPrefix'>;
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

const DEFAULT_CORS_ORIGINS = ['http://localhost:5173'] as const;

function parseFallbackCorsOrigins(raw: string | undefined): readonly string[] {
  if (!raw || raw.trim() === '') {
    return DEFAULT_CORS_ORIGINS;
  }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return entries.length > 0 ? entries : DEFAULT_CORS_ORIGINS;
}

/**
 * Pure Express 5 application factory (never calls `listen()` or opens DB
 * connections) so Supertest integration suites can execute offline cleanly.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const apiPrefix = options.apiPrefix ?? process.env.API_PREFIX ?? '/api/v1';
  const allowedOrigins = new Set(
    options.corsOrigins ?? parseFallbackCorsOrigins(process.env.CORS_ORIGIN),
  );
  const trustProxy = options.trustProxy ?? false;
  const activeLogger = options.logger ?? getDefaultLogger();
  const enableOpenApiDocs = options.enableOpenApiDocs ?? false;

  const instance = express();

  // 1. Proxy & hardened headers baseline
  instance.set('trust proxy', trustProxy);
  instance.disable('x-powered-by');

  // 2. Request & correlation IDs first so logs, responses, and errors carry them
  instance.use(requestContextMiddleware);

  // 3. Structured HTTP logging (minimal privacy-safe serializers; zero body/headers/IP)
  instance.use(
    createHttpLogger(activeLogger, {
      ignoreHealthLive: options.ignoreHealthLive ?? false,
    }),
  );

  // 4. Security headers
  instance.use(helmet());

  // 5. Strict CORS allow-list (never wildcard "*" with credentials)
  instance.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(AppError.forbidden('Origin not allowed by CORS policy'));
      },
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-CSRF-Token',
        'X-Request-Id',
        'X-Correlation-Id',
        'Idempotency-Key',
      ],
      exposedHeaders: ['X-Request-Id', 'X-Correlation-Id'],
    }),
  );

  // 6. Bounded body parsers
  instance.use(express.json({ limit: '1mb' }));
  instance.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // 7. Cookie parser (required for rotating HttpOnly refresh sessions in P013)
  instance.use(cookieParser());

  // 8. Baseline API rate limiter (skips liveness probes)
  instance.use(
    createApiRateLimiter({
      apiPrefix,
      ...options.rateLimit,
    }),
  );

  // 9. Versioned REST API router
  instance.use(
    apiPrefix,
    createApiRouter({
      apiPrefix,
      enableOpenApiDocs,
      checkReadiness: options.checkReadiness,
      auth: options.auth,
      platformAdmins: options.platformAdmins,
      platformFirms: options.platformFirms,
      firmProfile: options.firmProfile,
      users: options.users,
      roleTemplates: options.roleTemplates,
      projectAssignments: options.projectAssignments,
      firmSettings: options.firmSettings,
    }),
  );

  // 10. 404 handler & 11. Central error handler (MUST stay last)
  instance.use(notFoundHandler);
  instance.use(createErrorHandler(activeLogger));

  return instance;
}

export const app = createApp();

export default app;
