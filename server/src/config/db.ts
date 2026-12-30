import { performance } from 'node:perf_hooks';

import mongoose, {
  type ClientSession,
  type Connection,
  type Mongoose,
  type Schema,
} from 'mongoose';

import type { StructuredLogger } from '@/config/logger.js';
import { maskMongoUri } from '@/seeds/guard.js';
import { maskEmbeddedCredentials } from '@/utils/logRedaction.js';

export const DEFAULT_DB_POOL_OPTIONS = {
  maxPoolSize: 20,
  minPoolSize: 2,
  serverSelectionTimeoutMS: 10_000,
  socketTimeoutMS: 45_000,
  connectTimeoutMS: 10_000,
  retryWrites: true,
  w: 'majority' as const,
} as const;

export const DEFAULT_DB_RETRY_OPTIONS = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 4_000,
} as const;

const DEFAULT_SLOW_QUERY_THRESHOLD_MS = 200;

const READY_STATE_LABELS: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

const MONITORED_QUERY_OPS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'countDocuments',
] as const;

const listenersRegistered = new WeakSet<object>();
const slowQueryRegistered = new WeakSet<object>();
const replicaSetByInstance = new WeakMap<object, string | null>();
const queryStartTimes = new WeakMap<object, number>();

export interface DbPoolOptions {
  maxPoolSize?: number;
  minPoolSize?: number;
  serverSelectionTimeoutMS?: number;
  socketTimeoutMS?: number;
  connectTimeoutMS?: number;
  retryWrites?: boolean;
  w?: 'majority' | number;
}

export interface DbRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface ConnectDbOptions {
  uri: string;
  dbName?: string;
  nodeEnv?: string;
  slowQueryThresholdMs?: number;
  logger?: Pick<StructuredLogger, 'info' | 'warn' | 'error'>;
  pool?: DbPoolOptions;
  retry?: DbRetryOptions;
  requireReplicaSet?: boolean;
  sleepFn?: (ms: number) => Promise<void>;
  mongooseInstance?: Mongoose;
}

export interface ConnectDbResult {
  connection: Connection;
  replicaSet: string | null;
  maskedUri: string;
  dbName: string | null;
}

export interface DbReadinessStatus {
  connected: boolean;
  readyState: number;
  stateLabel: string;
  replicaSet: string | null;
}

export interface DbPingResult extends DbReadinessStatus {
  ok: boolean;
  latencyMs?: number;
}

export interface WithDbTransactionOptions {
  mongooseInstance?: Mongoose;
}

interface QueryHookContext {
  op?: string;
  mongooseCollection?: { name?: string };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toStateLabel(readyState: number): string {
  return READY_STATE_LABELS[readyState] ?? 'unknown';
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return maskEmbeddedCredentials(raw);
}

/**
 * Attaches safe slow-query timing hooks to a Mongoose schema. Logs ONLY
 * `{ collection, operation, durationMs, thresholdMs }` — zero filter values,
 * documents, or PII.
 */
export function attachSlowQueryHooks(
  schema: Schema,
  thresholdMs: number = DEFAULT_SLOW_QUERY_THRESHOLD_MS,
  logger?: Pick<StructuredLogger, 'warn'>,
): void {
  for (const op of MONITORED_QUERY_OPS) {
    schema.pre(op, function (this: QueryHookContext) {
      queryStartTimes.set(this, performance.now());
    });

    schema.post(op, function (this: QueryHookContext) {
      const startedAt = queryStartTimes.get(this);
      queryStartTimes.delete(this);
      if (startedAt === undefined || !logger) {
        return;
      }
      const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
      if (durationMs > thresholdMs) {
        logger.warn(
          {
            collection: this.mongooseCollection?.name ?? 'unknown',
            operation: this.op ?? op,
            durationMs,
            thresholdMs,
          },
          'Slow MongoDB query detected',
        );
      }
    });
  }
}

/**
 * Registers the slow-query monitor as a global Mongoose plugin once per instance.
 */
export function registerSlowQueryMonitor(
  mongooseInstance: Mongoose = mongoose,
  thresholdMs: number = DEFAULT_SLOW_QUERY_THRESHOLD_MS,
  logger?: Pick<StructuredLogger, 'warn'>,
): void {
  if (slowQueryRegistered.has(mongooseInstance)) {
    return;
  }
  slowQueryRegistered.add(mongooseInstance);
  mongooseInstance.plugin((schema: Schema) => {
    attachSlowQueryHooks(schema, thresholdMs, logger);
  });
}

function attachConnectionListeners(
  connection: Connection,
  logger?: Pick<StructuredLogger, 'info' | 'warn' | 'error'>,
): void {
  if (listenersRegistered.has(connection)) {
    return;
  }
  listenersRegistered.add(connection);

  connection.on('disconnected', () => {
    logger?.warn({ state: 'disconnected' }, 'MongoDB disconnected');
  });
  connection.on('reconnected', () => {
    logger?.info({ state: 'connected' }, 'MongoDB reconnected');
  });
  connection.on('error', (err: unknown) => {
    logger?.error({ reason: sanitizeErrorMessage(err) }, 'MongoDB connection error');
  });
}

/**
 * Connects Mongoose using locked pool defaults, bounded exponential retry,
 * masked URI diagnostics, slow-query monitoring, and the ADR-005 replica-set gate.
 */
export async function connectDb(options: ConnectDbOptions): Promise<ConnectDbResult> {
  const mongooseInstance = options.mongooseInstance ?? mongoose;
  const maskedUri = maskMongoUri(options.uri);
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const requireReplicaSet = options.requireReplicaSet ?? true;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const logger = options.logger;

  const maxAttempts = Math.max(
    1,
    options.retry?.maxAttempts ?? DEFAULT_DB_RETRY_OPTIONS.maxAttempts,
  );
  const baseDelayMs = Math.max(
    0,
    options.retry?.baseDelayMs ?? DEFAULT_DB_RETRY_OPTIONS.baseDelayMs,
  );
  const maxDelayMs = Math.max(
    baseDelayMs,
    options.retry?.maxDelayMs ?? DEFAULT_DB_RETRY_OPTIONS.maxDelayMs,
  );

  registerSlowQueryMonitor(
    mongooseInstance,
    options.slowQueryThresholdMs ?? DEFAULT_SLOW_QUERY_THRESHOLD_MS,
    logger,
  );
  attachConnectionListeners(mongooseInstance.connection, logger);

  const connectOptions = {
    ...DEFAULT_DB_POOL_OPTIONS,
    ...options.pool,
    ...(options.dbName ? { dbName: options.dbName } : {}),
    autoIndex: nodeEnv !== 'production',
  };

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await mongooseInstance.connect(options.uri, connectOptions);
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const safeReason = sanitizeErrorMessage(err);
      if (attempt < maxAttempts) {
        const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
        logger?.warn(
          { attempt, maxAttempts, delayMs, uri: maskedUri, reason: safeReason },
          'MongoDB connection attempt failed; retrying',
        );
        await sleepFn(delayMs);
      } else {
        logger?.error(
          { attempt, maxAttempts, uri: maskedUri, reason: safeReason },
          'MongoDB connection failed after exhausting retries',
        );
      }
    }
  }

  if (lastError !== undefined) {
    replicaSetByInstance.set(mongooseInstance, null);
    throw new Error(
      `Failed to connect to MongoDB (${maskedUri}) after ${maxAttempts} attempt(s): ${sanitizeErrorMessage(lastError)}`,
    );
  }

  const connection = mongooseInstance.connection;
  let replicaSet: string | null = null;

  if (requireReplicaSet) {
    const db = connection.db;
    if (!db) {
      await disconnectDb(logger, mongooseInstance);
      throw new Error(
        `ADR-005 replica-set verification failed (${maskedUri}): connection opened without a database handle.`,
      );
    }

    const helloResult = await db.admin().command({ hello: 1 });
    const rawSetName = typeof helloResult.setName === 'string' ? helloResult.setName.trim() : '';

    if (!rawSetName) {
      await disconnectDb(logger, mongooseInstance);
      throw new Error(
        `ADR-005 requires a MongoDB replica set (Atlas or local rs0) for multi-document ACID transactions, but connected node (${maskedUri}) has no replica set.`,
      );
    }
    replicaSet = rawSetName;
  }

  replicaSetByInstance.set(mongooseInstance, replicaSet);
  logger?.info(
    {
      uri: maskedUri,
      dbName: options.dbName ?? connection.name ?? null,
      replicaSet,
      maxPoolSize: connectOptions.maxPoolSize,
      autoIndex: connectOptions.autoIndex,
    },
    'MongoDB connected',
  );

  return {
    connection,
    replicaSet,
    maskedUri,
    dbName: options.dbName ?? connection.name ?? null,
  };
}

/**
 * Idempotently disconnects Mongoose and resets cached replica-set state.
 */
export async function disconnectDb(
  logger?: Pick<StructuredLogger, 'info' | 'warn' | 'error'>,
  mongooseInstance: Mongoose = mongoose,
): Promise<void> {
  replicaSetByInstance.set(mongooseInstance, null);
  if (mongooseInstance.connection.readyState === 0) {
    return;
  }
  await mongooseInstance.disconnect();
  logger?.info({ state: 'disconnected' }, 'MongoDB disconnected cleanly');
}

/**
 * Returns lightweight in-memory readiness metadata without hitting the database.
 */
export function getDbReadiness(mongooseInstance: Mongoose = mongoose): DbReadinessStatus {
  const readyState = mongooseInstance.connection.readyState;
  return {
    connected: readyState === 1,
    readyState,
    stateLabel: toStateLabel(readyState),
    replicaSet: replicaSetByInstance.get(mongooseInstance) ?? null,
  };
}

/**
 * Actively pings MongoDB for `/api/v1/health/ready` without ever throwing raw
 * driver exceptions to HTTP callers.
 */
export async function pingDb(mongooseInstance: Mongoose = mongoose): Promise<DbPingResult> {
  const base = getDbReadiness(mongooseInstance);
  const db = mongooseInstance.connection.db;
  if (!base.connected || !db) {
    return { ...base, ok: false };
  }

  const startedAt = performance.now();
  try {
    await db.admin().command({ ping: 1 });
    const latencyMs = Math.round((performance.now() - startedAt) * 100) / 100;
    return {
      ...base,
      ok: true,
      latencyMs,
    };
  } catch {
    return {
      ...base,
      ok: false,
    };
  }
}

/**
 * Runs multi-document ACID operations inside a MongoDB replica-set transaction
 * using snapshot readConcern and majority writeConcern (ADR-005). Always ends
 * the session in `finally`.
 */
export async function withDbTransaction<T>(
  work: (session: ClientSession) => Promise<T>,
  options: WithDbTransactionOptions = {},
): Promise<T> {
  const mongooseInstance = options.mongooseInstance ?? mongoose;
  const connection = mongooseInstance.connection;

  if (connection.readyState !== 1) {
    throw new Error('Cannot start MongoDB transaction: database connection is not ready');
  }

  const session = await connection.startSession();
  let result!: T;

  try {
    await session.withTransaction(
      async () => {
        result = await work(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      },
    );
    return result;
  } finally {
    await session.endSession();
  }
}
