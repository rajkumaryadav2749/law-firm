import { connectDb, disconnectDb } from '@/config/db.js';
import { EnvValidationError, getServerEnv } from '@/config/env.js';
import { createLogger } from '@/config/logger.js';
import { ALL_MIGRATIONS } from '@/models/migrations/index.js';
import {
  getMigrationStatus,
  type MigrationDbAdapter,
  runMigrations,
} from '@/models/migrations/migrationRunner.js';
import { FOUNDATION_COLLECTION_SPECS } from '@/models/validators/collectionValidators.js';

type CliMode = 'dry-run' | 'status' | 'up';

function parseCliMode(argv: readonly string[]): CliMode {
  if (argv.includes('--dry-run')) return 'dry-run';
  if (argv.includes('--status')) return 'status';
  if (argv.includes('--up')) return 'up';
  return 'dry-run';
}

async function main(): Promise<void> {
  const mode = parseCliMode(process.argv.slice(2));

  if (mode === 'dry-run') {
    const summary = await runMigrations({} as MigrationDbAdapter, ALL_MIGRATIONS, {
      dryRun: true,
    });
    const output = {
      mode: 'dry-run',
      migrationCount: ALL_MIGRATIONS.length,
      migrations: ALL_MIGRATIONS.map((m) => ({
        id: m.id,
        description: m.description,
        checksum: m.checksum,
      })),
      collectionValidatorCount: FOUNDATION_COLLECTION_SPECS.length,
      indexCount: FOUNDATION_COLLECTION_SPECS.reduce((sum, spec) => sum + spec.indexes.length, 0),
      plannedActionCount: summary.plannedActions.length,
      plannedActions: summary.plannedActions,
    };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    return;
  }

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

  const logger = createLogger({ level: env.LOG_LEVEL, environment: env.NODE_ENV });
  const connected = await connectDb({
    uri: env.MONGODB_URI,
    dbName: env.MONGODB_DB_NAME,
    nodeEnv: env.NODE_ENV,
    slowQueryThresholdMs: env.SLOW_QUERY_THRESHOLD_MS,
    logger,
  });

  try {
    const db = connected.connection.db;
    if (!db) {
      throw new Error('Connected Mongoose instance has no attached database handle');
    }
    const adapter = db as unknown as MigrationDbAdapter;

    if (mode === 'status') {
      const status = await getMigrationStatus(adapter, ALL_MIGRATIONS);
      process.stdout.write(`${JSON.stringify({ mode: 'status', status }, null, 2)}\n`);
      return;
    }

    const result = await runMigrations(adapter, ALL_MIGRATIONS, { dryRun: false, logger });
    process.stdout.write(
      `${JSON.stringify(
        {
          mode: 'up',
          applied: result.applied,
          skipped: result.skipped,
          actionCount: result.plannedActions.length,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await disconnectDb(logger);
  }
}

void main().catch((err: unknown) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
