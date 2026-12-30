import { describe, expect, it, vi } from 'vitest';

import { SCHEMA_MIGRATIONS_COLLECTION } from '@/constants/collections.js';
import {
  FOUNDATION_MIGRATION_ID,
  foundationValidatorsAndIndexesMigration,
} from '@/models/migrations/001-foundation-validators-and-indexes.js';
import {
  applyCollectionGovernance,
  computeMigrationChecksum,
  type DatabaseMigration,
  getMigrationStatus,
  type MigrationDbAdapter,
  runMigrations,
} from '@/models/migrations/migrationRunner.js';
import { FOUNDATION_COLLECTION_SPECS } from '@/models/validators/collectionValidators.js';

interface MockDbState {
  adapter: MigrationDbAdapter;
  existingCollections: Set<string>;
  docsByCollection: Map<string, Array<Record<string, unknown>>>;
  createCollectionSpy: ReturnType<typeof vi.fn>;
  commandSpy: ReturnType<typeof vi.fn>;
  createIndexSpy: ReturnType<typeof vi.fn>;
  insertOneSpy: ReturnType<typeof vi.fn>;
}

function createMockMigrationDb(initialCollections: readonly string[] = []): MockDbState {
  const existingCollections = new Set<string>(initialCollections);
  const docsByCollection = new Map<string, Array<Record<string, unknown>>>();

  const createCollectionSpy = vi.fn(async (name: string, _options?: Record<string, unknown>) => {
    existingCollections.add(name);
  });
  const commandSpy = vi.fn(async (_cmd: Record<string, unknown>) => ({ ok: 1 }));
  const createIndexSpy = vi.fn(
    async (
      _key: Record<string, 1 | -1>,
      options?: {
        name?: string;
        unique?: boolean;
        partialFilterExpression?: Record<string, unknown>;
      },
      _collectionName?: string,
    ) => options?.name ?? 'idx_mock',
  );
  const insertOneSpy = vi.fn(async (collectionName: string, doc: Record<string, unknown>) => {
    const list = docsByCollection.get(collectionName) ?? [];
    list.push({ ...doc });
    docsByCollection.set(collectionName, list);
  });

  const adapter: MigrationDbAdapter = {
    listCollections(filter) {
      return {
        async toArray() {
          return existingCollections.has(filter.name) ? [{ name: filter.name }] : [];
        },
      };
    },
    async createCollection(name, options) {
      await createCollectionSpy(name, options);
    },
    async command(cmd) {
      return commandSpy(cmd);
    },
    collection(name) {
      return {
        createIndex(key, options) {
          return createIndexSpy(key, options, name);
        },
        async findOne(filter) {
          const list = docsByCollection.get(name) ?? [];
          return (
            list.find((doc) =>
              Object.entries(filter).every(([key, value]) => doc[key] === value),
            ) ?? null
          );
        },
        async insertOne(doc) {
          return insertOneSpy(name, doc);
        },
        find(filter) {
          return {
            async toArray() {
              const list = docsByCollection.get(name) ?? [];
              return list.filter((doc) =>
                Object.entries(filter).every(([key, value]) => doc[key] === value),
              );
            },
          };
        },
      };
    },
  };

  return {
    adapter,
    existingCollections,
    docsByCollection,
    createCollectionSpy,
    commandSpy,
    createIndexSpy,
    insertOneSpy,
  };
}

describe('migrationRunner', () => {
  it('computes deterministic SHA-256 checksums sensitive to payload changes', () => {
    const a1 = computeMigrationChecksum({ version: 1, fields: ['a', 'b'] });
    const a2 = computeMigrationChecksum({ version: 1, fields: ['a', 'b'] });
    const b = computeMigrationChecksum({ version: 1, fields: ['a', 'c'] });

    expect(a1).toMatch(/^[a-f0-9]{64}$/);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it('plans actions during dry-run with zero database mutations', async () => {
    const mock = createMockMigrationDb();

    const result = await runMigrations(mock.adapter, [foundationValidatorsAndIndexesMigration], {
      dryRun: true,
    });

    const expectedIndexCount = FOUNDATION_COLLECTION_SPECS.reduce(
      (sum, spec) => sum + spec.indexes.length,
      0,
    );

    expect(result.dryRun).toBe(true);
    expect(result.applied).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(result.plannedActions).toHaveLength(
      FOUNDATION_COLLECTION_SPECS.length + expectedIndexCount,
    );
    expect(mock.createCollectionSpy).not.toHaveBeenCalled();
    expect(mock.commandSpy).not.toHaveBeenCalled();
    expect(mock.createIndexSpy).not.toHaveBeenCalled();
    expect(mock.insertOneSpy).not.toHaveBeenCalled();
  });

  it('supports dry-run and collMod path in applyCollectionGovernance when collection exists', async () => {
    const spec = FOUNDATION_COLLECTION_SPECS[0]!;
    const mock = createMockMigrationDb([spec.collection]);

    const dryActions = await applyCollectionGovernance(mock.adapter, spec, { dryRun: true });
    expect(dryActions).toHaveLength(1 + spec.indexes.length);
    expect(mock.commandSpy).not.toHaveBeenCalled();

    const appliedActions = await applyCollectionGovernance(mock.adapter, spec, { dryRun: false });
    expect(appliedActions[0]?.type).toBe('collMod');
    expect(mock.createCollectionSpy).not.toHaveBeenCalled();
    expect(mock.commandSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        collMod: spec.collection,
        validationLevel: 'strict',
        validationAction: 'error',
      }),
    );
    expect(mock.createIndexSpy).toHaveBeenCalledTimes(spec.indexes.length);
  });

  it('applies migrations once, persists _schema_migrations, skips on re-run, and reports status', async () => {
    const mock = createMockMigrationDb();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const statusBefore = await getMigrationStatus(mock.adapter, [
      foundationValidatorsAndIndexesMigration,
    ]);
    expect(statusBefore).toEqual([
      {
        id: FOUNDATION_MIGRATION_ID,
        description: foundationValidatorsAndIndexesMigration.description,
        status: 'pending',
        checksum: foundationValidatorsAndIndexesMigration.checksum,
        appliedAt: null,
      },
    ]);

    const firstRun = await runMigrations(mock.adapter, [foundationValidatorsAndIndexesMigration], {
      logger,
    });
    expect(firstRun.dryRun).toBe(false);
    expect(firstRun.applied).toEqual([FOUNDATION_MIGRATION_ID]);
    expect(firstRun.skipped).toEqual([]);
    expect(mock.existingCollections.has(SCHEMA_MIGRATIONS_COLLECTION)).toBe(true);
    expect(mock.docsByCollection.get(SCHEMA_MIGRATIONS_COLLECTION)).toHaveLength(1);

    const statusAfter = await getMigrationStatus(mock.adapter, [
      foundationValidatorsAndIndexesMigration,
    ]);
    expect(statusAfter[0]?.status).toBe('applied');
    expect(statusAfter[0]?.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const secondRun = await runMigrations(mock.adapter, [foundationValidatorsAndIndexesMigration], {
      logger,
    });
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toEqual([FOUNDATION_MIGRATION_ID]);
  });

  it('throws on checksum mismatch when an already-applied migration was mutated', async () => {
    const mock = createMockMigrationDb();
    await runMigrations(mock.adapter, [foundationValidatorsAndIndexesMigration]);

    const mutated: DatabaseMigration = {
      ...foundationValidatorsAndIndexesMigration,
      checksum: computeMigrationChecksum({ mutated: true }),
    };

    await expect(runMigrations(mock.adapter, [mutated])).rejects.toThrow(
      /Migration checksum mismatch/,
    );
  });

  it('handles string appliedAt timestamps in getMigrationStatus', async () => {
    const mock = createMockMigrationDb([SCHEMA_MIGRATIONS_COLLECTION]);
    mock.docsByCollection.set(SCHEMA_MIGRATIONS_COLLECTION, [
      {
        migrationId: FOUNDATION_MIGRATION_ID,
        description: foundationValidatorsAndIndexesMigration.description,
        checksum: foundationValidatorsAndIndexesMigration.checksum,
        appliedAt: '2026-12-30T10:00:00.000Z',
      },
    ]);

    const status = await getMigrationStatus(mock.adapter, [
      foundationValidatorsAndIndexesMigration,
    ]);
    expect(status[0]?.status).toBe('applied');
    expect(status[0]?.appliedAt).toBe('2026-12-30T10:00:00.000Z');
  });
});
