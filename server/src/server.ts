import { createApp } from '@/app.js';
import { EnvValidationError, getSafeEnvSummary, getServerEnv } from '@/config/env.js';
import { createLogger } from '@/config/logger.js';
import { setupGracefulShutdown } from '@/utils/gracefulShutdown.js';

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

const shutdownController = setupGracefulShutdown(server, { logger });

process.on('unhandledRejection', (reason) => {
  const detail = reason instanceof Error ? reason.name : 'NonErrorRejection';
  logger.error({ errType: detail }, 'Fatal unhandledRejection; initiating shutdown.');
  void shutdownController.shutdown('SIGTERM');
});

process.on('uncaughtException', (err) => {
  logger.error({ errType: err.name }, 'Fatal uncaughtException; initiating shutdown.');
  void shutdownController.shutdown('SIGTERM');
});
