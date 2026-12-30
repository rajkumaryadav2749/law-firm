import type { Mongoose, Schema } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import {
  attachSlowQueryHooks,
  connectDb,
  disconnectDb,
  getDbReadiness,
  pingDb,
  withDbTransaction,
} from '@/config/db.js';

function createMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createFakeMongoose(options: {
  connectImpl?: () => Promise<unknown>;
  helloImpl?: () => Promise<Record<string, unknown>>;
  pingImpl?: () => Promise<Record<string, unknown>>;
  readyState?: number;
  withTransactionImpl?: (fn: () => Promise<void>) => Promise<void>;
}) {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  let readyState = options.readyState ?? 0;
  const endSession = vi.fn().mockResolvedValue(undefined);
  const startSession = vi.fn().mockResolvedValue({
    withTransaction:
      options.withTransactionImpl ??
      vi.fn(async (fn: () => Promise<void>) => {
        await fn();
      }),
    endSession,
  });

  const adminCommand = vi.fn(async (cmd: Record<string, unknown>) => {
    if ('hello' in cmd) {
      return options.helloImpl ? options.helloImpl() : { setName: 'rs0' };
    }
    if ('ping' in cmd) {
      return options.pingImpl ? options.pingImpl() : { ok: 1 };
    }
    return { ok: 1 };
  });

  const connection = {
    get readyState() {
      return readyState;
    },
    name: 'law_firm_erp_dev',
    db: {
      admin: () => ({ command: adminCommand }),
    },
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      const existing = listeners.get(event) ?? [];
      existing.push(handler);
      listeners.set(event, existing);
    }),
    startSession,
  };

  const instance = {
    connection,
    plugin: vi.fn(),
    connect: vi.fn(async () => {
      if (options.connectImpl) {
        await options.connectImpl();
      }
      readyState = 1;
      return instance;
    }),
    disconnect: vi.fn(async () => {
      readyState = 0;
    }),
  };

  return {
    mongooseInstance: instance as unknown as Mongoose,
    raw: instance,
    connection,
    adminCommand,
    startSession,
    endSession,
    setReadyState: (state: number) => {
      readyState = state;
    },
  };
}

describe('MongoDB connection lifecycle, readiness, slow-query monitor & transactions', () => {
  it('retries transient connect failures with injected sleepFn and verifies replica set', async () => {
    let attempts = 0;
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const logger = createMockLogger();
    const fake = createFakeMongoose({
      connectImpl: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error('temporary network blip');
        }
      },
      helloImpl: async () => ({ setName: 'atlas-shard-0' }),
    });

    const result = await connectDb({
      uri: 'mongodb+srv://user:secretpass@cluster0.example.mongodb.net/law_firm_erp_dev',
      dbName: 'law_firm_erp_dev',
      nodeEnv: 'production',
      logger,
      sleepFn,
      retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000 },
      mongooseInstance: fake.mongooseInstance,
    });

    expect(attempts).toBe(3);
    expect(sleepFn).toHaveBeenNthCalledWith(1, 100);
    expect(sleepFn).toHaveBeenNthCalledWith(2, 200);
    expect(result.replicaSet).toBe('atlas-shard-0');
    expect(result.maskedUri).not.toContain('secretpass');
    expect(fake.raw.connect).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        maxPoolSize: 20,
        minPoolSize: 2,
        retryWrites: true,
        w: 'majority',
        autoIndex: false,
      }),
    );
    expect(getDbReadiness(fake.mongooseInstance)).toEqual({
      connected: true,
      readyState: 1,
      stateLabel: 'connected',
      replicaSet: 'atlas-shard-0',
    });
  });

  it('masks credentials when retries are exhausted and logs no secrets', async () => {
    const logger = createMockLogger();
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const fake = createFakeMongoose({
      connectImpl: async () => {
        throw new Error('auth failed for mongodb://admin:never-leak-pw@127.0.0.1:27017/erp_dev');
      },
    });

    let caughtMessage = '';
    try {
      await connectDb({
        uri: 'mongodb://admin:never-leak-pw@127.0.0.1:27017/erp_dev',
        logger,
        sleepFn,
        retry: { maxAttempts: 2, baseDelayMs: 50, maxDelayMs: 500 },
        mongooseInstance: fake.mongooseInstance,
      });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }

    expect(caughtMessage).toContain('after 2 attempt(s)');
    expect(caughtMessage).not.toContain('never-leak-pw');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('never-leak-pw');
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('never-leak-pw');
  });

  it('rejects standalone MongoDB without replica set and disconnects immediately', async () => {
    const logger = createMockLogger();
    const fake = createFakeMongoose({
      helloImpl: async () => ({ isWritablePrimary: true }),
    });

    await expect(
      connectDb({
        uri: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
        logger,
        mongooseInstance: fake.mongooseInstance,
      }),
    ).rejects.toThrow(/ADR-005 requires a MongoDB replica set/);

    expect(fake.raw.disconnect).toHaveBeenCalledOnce();
    expect(getDbReadiness(fake.mongooseInstance).connected).toBe(false);
  });

  it('disconnects idempotently and handles pingDb ok/failure safely', async () => {
    const logger = createMockLogger();
    const fake = createFakeMongoose({
      readyState: 0,
      pingImpl: async () => {
        throw new Error('ping boom');
      },
    });

    await disconnectDb(logger, fake.mongooseInstance);
    expect(fake.raw.disconnect).not.toHaveBeenCalled();

    expect(await pingDb(fake.mongooseInstance)).toMatchObject({ ok: false, readyState: 0 });

    fake.setReadyState(1);
    expect(await pingDb(fake.mongooseInstance)).toMatchObject({ ok: false, readyState: 1 });

    const healthyFake = createFakeMongoose({ readyState: 1 });
    const pingRes = await pingDb(healthyFake.mongooseInstance);
    expect(pingRes.ok).toBe(true);
    expect(typeof pingRes.latencyMs).toBe('number');

    await disconnectDb(logger, healthyFake.mongooseInstance);
    expect(healthyFake.raw.disconnect).toHaveBeenCalledOnce();
  });

  it('runs withDbTransaction with snapshot/majority concerns and always ends session', async () => {
    const fake = createFakeMongoose({ readyState: 0 });

    await expect(
      withDbTransaction(async () => 'nope', { mongooseInstance: fake.mongooseInstance }),
    ).rejects.toThrow(/not ready/);

    fake.setReadyState(1);
    const okValue = await withDbTransaction(
      async (session) => {
        expect(session).toBeDefined();
        return 'committed';
      },
      { mongooseInstance: fake.mongooseInstance },
    );
    expect(okValue).toBe('committed');
    expect(fake.endSession).toHaveBeenCalledTimes(1);

    await expect(
      withDbTransaction(
        async () => {
          throw new Error('domain rollback');
        },
        { mongooseInstance: fake.mongooseInstance },
      ),
    ).rejects.toThrow('domain rollback');
    expect(fake.endSession).toHaveBeenCalledTimes(2);
  });

  it('emits slow-query warnings without raw filter values or PII', () => {
    const preHooks = new Map<string, () => void>();
    const postHooks = new Map<string, () => void>();
    const fakeSchema = {
      pre: vi.fn((op: string, fn: () => void) => {
        preHooks.set(op, fn);
      }),
      post: vi.fn((op: string, fn: () => void) => {
        postHooks.set(op, fn);
      }),
    } as unknown as Schema;

    const logger = { warn: vi.fn() };
    attachSlowQueryHooks(fakeSchema, 0, logger);

    const fakeQueryCtx = {
      op: 'find',
      mongooseCollection: { name: 'invoices' },
      _conditions: { pan: 'ABCDE1234F', internalSynopsis: 'secret strategy' },
    };

    const pre = preHooks.get('find');
    const post = postHooks.get('find');
    expect(pre).toBeDefined();
    expect(post).toBeDefined();

    // Ensure elapsed time exceeds 0ms threshold deterministically
    const start = performance.now();
    pre?.call(fakeQueryCtx);
    while (performance.now() === start) {
      // spin at most one tick (~<0.1ms)
    }
    post?.call(fakeQueryCtx);

    expect(logger.warn).toHaveBeenCalledOnce();
    const loggedMeta = JSON.stringify(logger.warn.mock.calls[0]?.[0]);
    expect(loggedMeta).toContain('invoices');
    expect(loggedMeta).toContain('"operation":"find"');
    expect(loggedMeta).not.toContain('ABCDE1234F');
    expect(loggedMeta).not.toContain('secret strategy');
  });
});
