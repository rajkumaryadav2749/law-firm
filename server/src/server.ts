import { createApp } from '@/app.js';
import { connectDb, disconnectDb } from '@/config/db.js';
import { EnvValidationError, getSafeEnvSummary, getServerEnv } from '@/config/env.js';
import { createLogger } from '@/config/logger.js';
import { createAuditEventService } from '@/services/auditEvent.service.js';
import {
  createAuthCredentialsService,
  createMongooseAuthIdentityStore,
} from '@/services/authCredentials.service.js';
import {
  createAuthSessionService,
  createMongooseAuthSessionStore,
} from '@/services/authSession.service.js';
import { createFirmSettingsService } from '@/services/firmSettings.service.js';
import { createPermissionEvaluationService } from '@/services/permissionEvaluation.service.js';
import { createPlatformAdminService } from '@/services/platformAdmin.service.js';
import { createPlatformFirmService } from '@/services/platformFirm.service.js';
import { createProjectAssignmentService } from '@/services/projectAssignment.service.js';
import { createRoleTemplateService } from '@/services/roleTemplate.service.js';
import { createSequenceCounterService } from '@/services/sequenceCounter.service.js';
import { createUserService } from '@/services/user.service.js';
import { buildCookiePolicyFromEnv } from '@/utils/authCookies.js';
import { setupGracefulShutdown } from '@/utils/gracefulShutdown.js';
import { buildJwtConfigFromEnv } from '@/utils/jwt.js';

async function bootstrap(): Promise<void> {
  let env;
  try {
    env = getServerEnv();
  } catch (err) {
    if (err instanceof EnvValidationError) {
      process.stderr.write(`${err.message}\n`);
    } else {
      process.stderr.write(
        `Failed to load server environment: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
    process.exit(1);
  }

  const logger = createLogger({
    level: env.LOG_LEVEL,
    environment: env.NODE_ENV,
  });

  try {
    await connectDb({
      uri: env.MONGODB_URI,
      dbName: env.MONGODB_DB_NAME,
      nodeEnv: env.NODE_ENV,
      slowQueryThresholdMs: env.SLOW_QUERY_THRESHOLD_MS,
      logger,
    });
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'Database bootstrap error' },
      'Server failed to start because MongoDB connection failed',
    );
    process.exit(1);
  }

  const jwtConfig = buildJwtConfigFromEnv(env);
  const cookiePolicy = buildCookiePolicyFromEnv(env);
  const identityStore = createMongooseAuthIdentityStore();
  const sessionStore = createMongooseAuthSessionStore();
  const sessionService = createAuthSessionService({
    sessionStore,
    identityStore,
    jwtConfig,
  });
  const credentialsService = createAuthCredentialsService({
    store: identityStore,
    onCredentialsInvalidated: async (event) => {
      await sessionService.revokeAllActorSessions({
        actorType: event.actorType,
        actorId: event.actorId,
        firmId: event.firmId,
        reason: event.reason,
      });
    },
  });

  const verifyLivePrincipal = sessionService.createLivePrincipalVerifier();
  const auditService = createAuditEventService();
  const platformAdminService = createPlatformAdminService({ auditService });
  const platformFirmService = createPlatformFirmService({ auditService });
  const userService = createUserService({ auditService });
  const roleTemplateService = createRoleTemplateService({ auditService });
  const projectAssignmentService = createProjectAssignmentService({ auditService });
  const firmSettingsService = createFirmSettingsService({ auditService });
  const sequenceCounterService = createSequenceCounterService({ auditService });
  const permissionService = createPermissionEvaluationService();

  const app = createApp({
    apiPrefix: env.API_PREFIX,
    corsOrigins: env.corsOrigins,
    trustProxy: env.TRUST_PROXY,
    logger,
    ignoreHealthLive: env.NODE_ENV === 'production',
    enableOpenApiDocs: env.ENABLE_OPENAPI_DOCS,
    rateLimit: {
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      limit: env.RATE_LIMIT_MAX,
    },
    auth: {
      credentialsService,
      sessionService,
      jwtConfig,
      cookiePolicy,
      allowedOrigins: env.corsOrigins,
      rateLimit: {
        windowMs: env.RATE_LIMIT_WINDOW_MS,
        limit: env.AUTH_RATE_LIMIT_MAX,
      },
    },
    platformAdmins: {
      platformAdminService,
      jwtConfig,
      verifyLivePrincipal,
    },
    platformFirms: {
      platformFirmService,
      userService,
      jwtConfig,
      verifyLivePrincipal,
    },
    firmProfile: {
      platformFirmService,
      jwtConfig,
      verifyLivePrincipal,
    },
    users: {
      userService,
      roleTemplateService,
      jwtConfig,
      verifyLivePrincipal,
    },
    roleTemplates: {
      roleTemplateService,
      jwtConfig,
      verifyLivePrincipal,
    },
    projectAssignments: {
      projectAssignmentService,
      jwtConfig,
      verifyLivePrincipal,
    },
    firmSettings: {
      firmSettingsService,
      sequenceCounterService,
      permissionService,
      jwtConfig,
      verifyLivePrincipal,
    },
  });

  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        apiPrefix: env.API_PREFIX,
        env: getSafeEnvSummary(env),
      },
      'API server listening',
    );
  });

  const shutdownController = setupGracefulShutdown(server, {
    logger,
    onShutdown: async () => {
      await disconnectDb(logger);
    },
  });

  process.on('unhandledRejection', (reason) => {
    const detail = reason instanceof Error ? reason.name : 'NonErrorRejection';
    logger.error({ errType: detail }, 'Fatal unhandledRejection; initiating shutdown.');
    void shutdownController.shutdown('SIGTERM');
  });

  process.on('uncaughtException', (err) => {
    logger.error({ errType: err.name }, 'Fatal uncaughtException; initiating shutdown.');
    void shutdownController.shutdown('SIGTERM');
  });
}

void bootstrap();
