import { createHash } from 'node:crypto';

import type { StructuredLogger } from '@/config/logger.js';
import { SCHEMA_MIGRATIONS_COLLECTION } from '@/constants/collections.js';
import type { CollectionGovernanceSpec } from '@/models/validators/collectionValidators.js';

export interface PlannedMigrationAction {
  type: 'createCollection' | 'collMod' | 'createIndex';
  collection: string;
  detail: string;
}

export interface MigrationDbCollection {
  createIndex(
    key: Record<string, 1 | -1>,
    options?: {
      name?: string;
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
    },
  ): Promise<string>;
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  insertOne(doc: Record<string, unknown>): Promise<unknown>;
  find(filter: Record<string, unknown>): {
    toArray(): Promise<Array<Record<string, unknown>>>;
  };
}

export interface MigrationDbAdapter {
  listCollections(filter: { name: string }): {
    toArray(): Promise<Array<{ name: string }>>;
  };
  createCollection(name: string, options?: Record<string, unknown>): Promise<unknown>;
  command(cmd: Record<string, unknown>): Promise<unknown>;
  collection(name: string): MigrationDbCollection;
}

export interface MigrationContext {
  db: MigrationDbAdapter;
  dryRun: boolean;
  plannedActions: PlannedMigrationAction[];
}

export interface DatabaseMigration {
  readonly id: string;
  readonly description: string;
  readonly checksum: string;
  describeActions(): readonly PlannedMigrationAction[];
  up(ctx: MigrationContext): Promise<void>;
}

export interface RunMigrationsResult {
  dryRun: boolean;
  applied: string[];
  skipped: string[];
  plannedActions: PlannedMigrationAction[];
}

export interface MigrationStatusEntry {
  id: string;
  description: string;
  status: 'applied' | 'pending';
  checksum: string;
  appliedAt: string | null;
}

/**
 * Computes a deterministic SHA-256 checksum for a migration specification so
 * silent edits to already-applied migrations are caught immediately.
 */
export function computeMigrationChecksum(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Applies a collection's MongoDB-native `$jsonSchema` validator (`createCollection`
 * or `collMod`) and creates all declared indexes idempotently.
 */
export async function applyCollectionGovernance(
  db: MigrationDbAdapter,
  spec: CollectionGovernanceSpec,
  options: { dryRun?: boolean } = {},
): Promise<PlannedMigrationAction[]> {
  const dryRun = options.dryRun ?? false;
  const actions: PlannedMigrationAction[] = [];

  if (dryRun) {
    actions.push({
      type: 'createCollection',
      collection: spec.collection,
      detail: `Ensure validator (${spec.validationLevel}/${spec.validationAction})`,
    });
    for (const indexSpec of spec.indexes) {
      actions.push({
        type: 'createIndex',
        collection: spec.collection,
        detail: `${indexSpec.name}${indexSpec.unique ? ' [unique]' : ''}`,
      });
    }
    return actions;
  }

  const existing = await db.listCollections({ name: spec.collection }).toArray();
  if (existing.length === 0) {
    await db.createCollection(spec.collection, {
      validator: spec.validator,
      validationLevel: spec.validationLevel,
      validationAction: spec.validationAction,
    });
    actions.push({
      type: 'createCollection',
      collection: spec.collection,
      detail: `Created with validator (${spec.validationLevel}/${spec.validationAction})`,
    });
  } else {
    await db.command({
      collMod: spec.collection,
      validator: spec.validator,
      validationLevel: spec.validationLevel,
      validationAction: spec.validationAction,
    });
    actions.push({
      type: 'collMod',
      collection: spec.collection,
      detail: `Updated validator (${spec.validationLevel}/${spec.validationAction})`,
    });
  }

  const coll = db.collection(spec.collection);
  for (const indexSpec of spec.indexes) {
    await coll.createIndex(indexSpec.key, {
      name: indexSpec.name,
      ...(indexSpec.unique !== undefined ? { unique: indexSpec.unique } : {}),
      ...(indexSpec.partialFilterExpression !== undefined
        ? { partialFilterExpression: indexSpec.partialFilterExpression }
        : {}),
    });
    actions.push({
      type: 'createIndex',
      collection: spec.collection,
      detail: `${indexSpec.name}${indexSpec.unique ? ' [unique]' : ''}`,
    });
  }

  return actions;
}

async function ensureMigrationsCollection(db: MigrationDbAdapter): Promise<MigrationDbCollection> {
  const existing = await db.listCollections({ name: SCHEMA_MIGRATIONS_COLLECTION }).toArray();
  if (existing.length === 0) {
    await db.createCollection(SCHEMA_MIGRATIONS_COLLECTION);
  }
  const coll = db.collection(SCHEMA_MIGRATIONS_COLLECTION);
  await coll.createIndex({ migrationId: 1 }, { name: 'uq_schema_migrations_id', unique: true });
  return coll;
}

/**
 * Runs pending migrations in strict lexicographical order, enforcing checksum
 * immutability against `_schema_migrations`.
 */
export async function runMigrations(
  db: MigrationDbAdapter,
  migrations: readonly DatabaseMigration[],
  options: { dryRun?: boolean; logger?: Pick<StructuredLogger, 'info' | 'warn' | 'error'> } = {},
): Promise<RunMigrationsResult> {
  const dryRun = options.dryRun ?? false;
  const sorted = [...migrations].sort((a, b) => a.id.localeCompare(b.id));
  const applied: string[] = [];
  const skipped: string[] = [];
  const plannedActions: PlannedMigrationAction[] = [];

  if (dryRun) {
    for (const migration of sorted) {
      plannedActions.push(...migration.describeActions());
    }
    return { dryRun: true, applied, skipped, plannedActions };
  }

  const migrationsColl = await ensureMigrationsCollection(db);

  for (const migration of sorted) {
    const existing = await migrationsColl.findOne({ migrationId: migration.id });
    if (existing) {
      if (existing.checksum !== migration.checksum) {
        throw new Error(
          `Migration checksum mismatch for "${migration.id}": recorded ${String(existing.checksum)}, current ${migration.checksum}. Never mutate an already-applied migration.`,
        );
      }
      skipped.push(migration.id);
      options.logger?.info({ migrationId: migration.id }, 'Migration already applied; skipping');
      continue;
    }

    const ctx: MigrationContext = {
      db,
      dryRun: false,
      plannedActions,
    };
    await migration.up(ctx);

    await migrationsColl.insertOne({
      migrationId: migration.id,
      description: migration.description,
      checksum: migration.checksum,
      appliedAt: new Date(),
    });
    applied.push(migration.id);
    options.logger?.info({ migrationId: migration.id }, 'Migration applied successfully');
  }

  return { dryRun: false, applied, skipped, plannedActions };
}

/**
 * Reports applied vs. pending migration status without applying changes.
 */
export async function getMigrationStatus(
  db: MigrationDbAdapter,
  migrations: readonly DatabaseMigration[],
): Promise<MigrationStatusEntry[]> {
  const sorted = [...migrations].sort((a, b) => a.id.localeCompare(b.id));
  const existing = await db.listCollections({ name: SCHEMA_MIGRATIONS_COLLECTION }).toArray();
  const appliedDocs =
    existing.length === 0
      ? []
      : await db.collection(SCHEMA_MIGRATIONS_COLLECTION).find({}).toArray();

  const appliedMap = new Map<string, Record<string, unknown>>();
  for (const doc of appliedDocs) {
    if (typeof doc.migrationId === 'string') {
      appliedMap.set(doc.migrationId, doc);
    }
  }

  return sorted.map((migration) => {
    const record = appliedMap.get(migration.id);
    const appliedAtRaw = record?.appliedAt;
    const appliedAt =
      appliedAtRaw instanceof Date
        ? appliedAtRaw.toISOString()
        : typeof appliedAtRaw === 'string'
          ? appliedAtRaw
          : null;

    return {
      id: migration.id,
      description: migration.description,
      status: record ? 'applied' : 'pending',
      checksum: migration.checksum,
      appliedAt,
    };
  });
}
