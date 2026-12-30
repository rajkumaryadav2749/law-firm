import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withDbTransaction } from '@/config/db.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { FOUNDATION_MIGRATION_ID } from '@/models/migrations/001-foundation-validators-and-indexes.js';
import { ALL_MIGRATIONS } from '@/models/migrations/index.js';
import {
  getMigrationStatus,
  type MigrationDbAdapter,
  runMigrations,
} from '@/models/migrations/migrationRunner.js';
import {
  formatUtcDateToDateOnly,
  isUtcMidnightDate,
  parseDateOnlyToUtcMidnight,
} from '@/utils/dateOnly.js';
import { fromDecimal128, toDecimal128 } from '@/utils/money.js';

import {
  connectIsolatedTestDb,
  isLiveTestDbConfigured,
  type IsolatedTestDbHandle,
} from '../helpers/testDb.js';

function getMongoErrorCode(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === 'number' ? code : undefined;
}

describe('P012 live replica-set DB integration suite', () => {
  let handle: IsolatedTestDbHandle | undefined;

  beforeAll(async () => {
    if (!isLiveTestDbConfigured()) {
      throw new Error(
        'LIVE TEST DB NOT CONFIGURED: Set MONGODB_TEST_URI or MONGODB_URI to a non-production MongoDB replica set before running `npm run test:db`.',
      );
    }
    handle = await connectIsolatedTestDb('p012-foundation');
  });

  afterAll(async () => {
    if (handle) {
      await handle.cleanup();
    }
  });

  function getDb() {
    if (!handle?.connection.db) {
      throw new Error('Isolated test DB handle is not initialized');
    }
    return handle.connection.db;
  }

  it('applies migration 001 idempotently and reports applied status', async () => {
    const adapter = getDb() as unknown as MigrationDbAdapter;

    const first = await runMigrations(adapter, ALL_MIGRATIONS);
    expect(first.applied).toEqual([FOUNDATION_MIGRATION_ID]);
    expect(first.skipped).toEqual([]);

    const second = await runMigrations(adapter, ALL_MIGRATIONS);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual([FOUNDATION_MIGRATION_ID]);

    const status = await getMigrationStatus(adapter, ALL_MIGRATIONS);
    expect(status[0]?.status).toBe('applied');
    expect(status[0]?.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('commits and rolls back real multi-document ACID transactions via withDbTransaction', async () => {
    const db = getDb();
    const probe = db.collection('__p012_tx_probe');
    const mongooseAdapter = { connection: handle!.connection } as unknown as typeof mongoose;

    await withDbTransaction(
      async (session) => {
        await probe.insertOne({ marker: 'committed' }, { session });
      },
      { mongooseInstance: mongooseAdapter },
    );

    await expect(
      withDbTransaction(
        async (session) => {
          await probe.insertOne({ marker: 'rolled-back' }, { session });
          throw new Error('Intentional rollback test');
        },
        { mongooseInstance: mongooseAdapter },
      ),
    ).rejects.toThrow('Intentional rollback test');

    expect(await probe.countDocuments({ marker: 'committed' })).toBe(1);
    expect(await probe.countDocuments({ marker: 'rolled-back' })).toBe(0);
  });

  it('round-trips exact Decimal128 values and UTC-midnight dateOnly values', async () => {
    const db = getDb();
    const probe = db.collection('__p012_scalar_probe');
    const effectiveDate = parseDateOnlyToUtcMidnight('2026-04-01');

    await probe.insertOne({
      key: 'round-trip',
      amount: toDecimal128('15250.25'),
      negZero: toDecimal128('-0.00'),
      effectiveDate,
    });

    const saved = await probe.findOne({ key: 'round-trip' });
    expect(saved).not.toBeNull();
    expect(fromDecimal128(saved?.amount as mongoose.Types.Decimal128)).toBe('15250.25');
    expect(fromDecimal128(saved?.negZero as mongoose.Types.Decimal128)).toBe('0.00');
    expect(saved?.effectiveDate).toBeInstanceOf(Date);
    expect(isUtcMidnightDate(saved?.effectiveDate as Date)).toBe(true);
    expect(formatUtcDateToDateOnly(saved?.effectiveDate as Date)).toBe('2026-04-01');
  });

  it('rejects schema violations with MongoDB code 121 ($jsonSchema)', async () => {
    const db = getDb();
    const firmId = new mongoose.Types.ObjectId();
    const projectId = new mongoose.Types.ObjectId();
    const actorId = new mongoose.Types.ObjectId();

    await expect(
      db.collection(COLLECTIONS.EXPENSES).insertOne({
        firmId,
        projectId,
        expenseDate: parseDateOnlyToUtcMidnight('2026-04-10'),
        category: 'courtFee',
        expenseAmount: 100.25,
        paidAmount: toDecimal128('0.00'),
        paymentStatus: 'unpaid',
        approvalStatus: 'notRequired',
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 121);

    await expect(
      db.collection(COLLECTIONS.LOGIN_SESSIONS).insertOne({
        actorType: 'platformAdmin',
        actorId,
        firmId,
        refreshTokenHash: '0123456789abcdef0123456789abcdef',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 121);

    await expect(
      db.collection(COLLECTIONS.LOGIN_SESSIONS).insertOne({
        actorType: 'firmUser',
        actorId,
        firmId: null,
        refreshTokenHash: '0123456789abcdef0123456789abcdef',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 121);
  });

  it('enforces E11000 unique and partial-unique constraints', async () => {
    const db = getDb();
    const firmId = new mongoose.Types.ObjectId();
    const projectId = new mongoose.Types.ObjectId();

    const projectClients = db.collection(COLLECTIONS.PROJECT_CLIENTS);
    await projectClients.insertOne({
      firmId,
      projectId,
      clientProfileId: new mongoose.Types.ObjectId(),
      isPrimary: true,
    });
    await expect(
      projectClients.insertOne({
        firmId,
        projectId,
        clientProfileId: new mongoose.Types.ObjectId(),
        isPrimary: true,
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 11000);
    await projectClients.insertOne({
      firmId,
      projectId,
      clientProfileId: new mongoose.Types.ObjectId(),
      isPrimary: false,
    });
    await projectClients.insertOne({
      firmId,
      projectId,
      clientProfileId: new mongoose.Types.ObjectId(),
      isPrimary: false,
    });

    const globalRef = db.collection(COLLECTIONS.GLOBAL_REFERENCE_MASTERS);
    await globalRef.insertOne({
      masterType: 'forum',
      parentId: null,
      name: 'Delhi High Court',
      normalizedName: 'delhi high court',
      status: 'active',
    });
    await expect(
      globalRef.insertOne({
        masterType: 'forum',
        parentId: null,
        name: 'Delhi High Court',
        normalizedName: 'delhi high court',
        status: 'active',
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 11000);

    const billables = db.collection(COLLECTIONS.BILLABLE_ACTIVITIES);
    const sharedSourceId = new mongoose.Types.ObjectId();
    const lineIdA = new mongoose.Types.ObjectId();
    const lineIdB = new mongoose.Types.ObjectId();

    await billables.insertOne({
      firmId,
      projectId,
      sourceType: 'courtTransaction',
      sourceId: sharedSourceId,
      sourceLineId: lineIdA,
      counselPayableAmount: toDecimal128('5000.00'),
      clientBillableAmount: toDecimal128('7500.00'),
      billingStatus: 'unbilled',
    });
    await billables.insertOne({
      firmId,
      projectId,
      sourceType: 'courtTransaction',
      sourceId: sharedSourceId,
      sourceLineId: lineIdB,
      counselPayableAmount: toDecimal128('3000.00'),
      clientBillableAmount: toDecimal128('4500.00'),
      billingStatus: 'unbilled',
    });
    await expect(
      billables.insertOne({
        firmId,
        projectId,
        sourceType: 'courtTransaction',
        sourceId: sharedSourceId,
        sourceLineId: lineIdA,
        counselPayableAmount: toDecimal128('5000.00'),
        clientBillableAmount: toDecimal128('7500.00'),
        billingStatus: 'unbilled',
      }),
    ).rejects.toSatisfy((err: unknown) => getMongoErrorCode(err) === 11000);
  });
});
