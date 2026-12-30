import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import mongoose from 'mongoose';

import { assertSafeLocalSeedEnvironment, isLocalhostMongoUri } from '@/seeds/guard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const PROBE_COLLECTION = '__tx_probe';
const ROLLBACK_SENTINEL = 'INTENTIONAL_ROLLBACK_TEST';

interface HelloResponse {
  setName?: string;
  isWritablePrimary?: boolean;
}

interface ProbeDoc {
  probeRunId: string;
  step: number;
  createdAt: Date;
}

function isAlreadyInitializedError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 23
  );
}

async function waitForPrimary(db: mongoose.mongo.Db, timeoutMs = 15_000): Promise<HelloResponse> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hello = (await db.admin().command({ hello: 1 })) as HelloResponse;
    if (hello.setName && hello.isWritablePrimary) {
      return hello;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for local single-node replica set rs0 to elect a primary.');
}

async function main(): Promise<void> {
  const initLocal = process.argv.includes('--init-local');
  const rawUri = process.env.MONGODB_URI;
  let maskedUri: string | null = null;

  try {
    const validated = assertSafeLocalSeedEnvironment({
      nodeEnv: process.env.NODE_ENV,
      mongoUri: rawUri,
      requireUri: true,
    });
    const databaseName = validated.databaseName;
    maskedUri = validated.maskedUri;

    const uri = rawUri!.trim();
    console.log(`Connecting to ${maskedUri} (db: ${databaseName})...`);

    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });

    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB database handle unavailable after connect.');
    }

    let hello = (await db.admin().command({ hello: 1 })) as HelloResponse;

    if (!hello.setName) {
      if (initLocal && isLocalhostMongoUri(uri)) {
        console.log('Initializing local single-node replica set "rs0" (127.0.0.1:27017)...');
        try {
          await db.admin().command({
            replSetInitiate: {
              _id: 'rs0',
              members: [{ _id: 0, host: '127.0.0.1:27017' }],
            },
          });
        } catch (err) {
          if (!isAlreadyInitializedError(err)) {
            throw err;
          }
        }
        hello = await waitForPrimary(db);
      } else {
        throw new Error(
          'Connected MongoDB instance is NOT a replica set (missing hello.setName). Multi-document ACID transactions (ADR-005) require a MongoDB Atlas replica set or local rs0 initiated via --init-local (localhost only).',
        );
      }
    }

    const probe = db.collection<ProbeDoc>(PROBE_COLLECTION);
    const probeRunId = randomUUID();

    try {
      // 1. Multi-document commit probe
      const commitSession = await mongoose.startSession();
      try {
        await commitSession.withTransaction(async () => {
          await probe.insertMany(
            [
              { probeRunId, step: 1, createdAt: new Date() },
              { probeRunId, step: 2, createdAt: new Date() },
            ],
            { session: commitSession },
          );
        });
      } finally {
        await commitSession.endSession();
      }

      const committedCount = await probe.countDocuments({ probeRunId });
      if (committedCount !== 2) {
        throw new Error(`Commit probe failed: expected 2 documents, found ${committedCount}.`);
      }

      // 2. Intentional rollback probe
      const rollbackSession = await mongoose.startSession();
      try {
        await rollbackSession.withTransaction(async () => {
          await probe.insertOne(
            { probeRunId, step: 3, createdAt: new Date() },
            { session: rollbackSession },
          );
          throw new Error(ROLLBACK_SENTINEL);
        });
      } catch (err) {
        if (!(err instanceof Error && err.message === ROLLBACK_SENTINEL)) {
          throw err;
        }
      } finally {
        await rollbackSession.endSession();
      }

      const rolledBackCount = await probe.countDocuments({ probeRunId, step: 3 });
      if (rolledBackCount !== 0) {
        throw new Error(`Rollback probe failed: expected 0 documents, found ${rolledBackCount}.`);
      }

      console.log(
        JSON.stringify(
          {
            status: 'PASS',
            replicaSetName: hello.setName,
            databaseName,
            commitTest: 'PASS',
            rollbackTest: 'PASS',
          },
          null,
          2,
        ),
      );
    } finally {
      await probe.deleteMany({ probeRunId }).catch(() => undefined);
      const remaining = await probe.countDocuments({}).catch(() => -1);
      if (remaining === 0) {
        await probe.drop().catch(() => undefined);
      }
    }
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    const safeMessage = rawUri && maskedUri ? rawMessage.split(rawUri).join(maskedUri) : rawMessage;
    console.error(`Replica-set verification failed: ${safeMessage}`);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => undefined);
    }
  }
}

void main();
