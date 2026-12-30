import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import mongoose from 'mongoose';

import {
  type DemoPackSummary,
  getDemoPackSummary,
  SYNTHETIC_DATA_LABEL,
  SYNTHETIC_DEV_PACK_VERSION,
} from '@/seeds/demo-pack.fixture.js';
import { assertSafeLocalSeedEnvironment } from '@/seeds/guard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const SEED_META_COLLECTION = '__dev_seed_meta';
const DEMO_META_DOC_ID = 'dev-demo-pack-v1';

interface SeedMetaDoc {
  _id: string;
  packVersion: string;
  dataLabel: string;
  syntheticOnly: true;
  summary: DemoPackSummary;
  updatedAt: Date;
}

interface HelloResponse {
  setName?: string;
}

export interface SeedModule {
  name: string;
  phase: string;
  run(
    db: mongoose.mongo.Db,
    session: mongoose.ClientSession,
  ): Promise<{ upserted: number; skipped: number }>;
  reset(db: mongoose.mongo.Db, session: mongoose.ClientSession): Promise<{ deleted: number }>;
}

const demoPackManifestModule: SeedModule = {
  name: 'demo-pack-manifest',
  phase: 'P008.2',
  async run(db, session) {
    const collection = db.collection<SeedMetaDoc>(SEED_META_COLLECTION);
    const summary = getDemoPackSummary();
    const res = await collection.updateOne(
      { _id: DEMO_META_DOC_ID },
      {
        $set: {
          packVersion: SYNTHETIC_DEV_PACK_VERSION,
          dataLabel: SYNTHETIC_DATA_LABEL,
          syntheticOnly: true,
          summary,
          updatedAt: new Date(),
        },
      },
      { upsert: true, session },
    );
    return {
      upserted: res.upsertedCount,
      skipped: res.upsertedCount === 0 ? 1 : 0,
    };
  },
  async reset(db, session) {
    const collection = db.collection<SeedMetaDoc>(SEED_META_COLLECTION);
    const res = await collection.deleteMany({}, { session });
    return { deleted: res.deletedCount };
  },
};

/**
 * Extensible local-only seed registry.
 * Later phases register real Mongoose-backed modules in dependency order:
 * - P015: platform_firms, platform_admins
 * - P016: users (with bcryptjs password hashes)
 * - P021: global_reference_masters
 * - P023: shared_clients
 * - P026: shared_cases & case_search_aliases
 * - P030+: client_profiles, counsel_profiles, projects
 */
export const SEED_MODULES: readonly SeedModule[] = [demoPackManifestModule];

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const reset = args.has('--reset');
  const rawUri = process.env.MONGODB_URI;
  let maskedUri: string | null = null;

  try {
    if (dryRun && reset) {
      throw new Error('Cannot combine --dry-run and --reset.');
    }

    const validated = assertSafeLocalSeedEnvironment({
      nodeEnv: process.env.NODE_ENV,
      mongoUri: rawUri,
      requireUri: !dryRun,
    });
    const databaseName = validated.databaseName;
    maskedUri = validated.maskedUri;

    const summary = getDemoPackSummary();

    if (dryRun) {
      console.log(
        JSON.stringify(
          {
            mode: 'dry-run',
            databaseName,
            maskedUri,
            registeredModules: SEED_MODULES.map((m) => ({ name: m.name, phase: m.phase })),
            summary,
          },
          null,
          2,
        ),
      );
      return;
    }

    const uri = rawUri!.trim();
    console.log(
      `Connecting for seed (${reset ? 'reset' : 'apply'}) to ${maskedUri} (db: ${databaseName})...`,
    );

    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });

    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB database handle unavailable after connect.');
    }

    const hello = (await db.admin().command({ hello: 1 })) as HelloResponse;
    if (!hello.setName) {
      throw new Error(
        'Replica set required for transaction-backed seeding (ADR-005). Run db:verify-rs first.',
      );
    }

    const session = await mongoose.startSession();
    try {
      if (reset) {
        const results: Array<{ name: string; deleted: number }> = [];
        await session.withTransaction(async () => {
          for (const mod of [...SEED_MODULES].reverse()) {
            const out = await mod.reset(db, session);
            results.push({ name: mod.name, deleted: out.deleted });
          }
        });
        console.log(JSON.stringify({ mode: 'reset', status: 'OK', results }, null, 2));
      } else {
        const results: Array<{ name: string; upserted: number; skipped: number }> = [];
        await session.withTransaction(async () => {
          for (const mod of SEED_MODULES) {
            const out = await mod.run(db, session);
            results.push({ name: mod.name, upserted: out.upserted, skipped: out.skipped });
          }
        });
        console.log(JSON.stringify({ mode: 'apply', status: 'OK', summary, results }, null, 2));
      }
    } finally {
      await session.endSession();
    }
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    const safeMessage = rawUri && maskedUri ? rawMessage.split(rawUri).join(maskedUri) : rawMessage;
    console.error(`Seed runner failed: ${safeMessage}`);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => undefined);
    }
  }
}

void main();
