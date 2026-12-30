import app from '@/app.js';
import { EnvValidationError, getServerEnv } from '@/config/env.js';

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

const server = app.listen(env.PORT, () => {
  console.log(
    `API server listening on port ${env.PORT} (${env.NODE_ENV}, prefix ${env.API_PREFIX})`,
  );
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
