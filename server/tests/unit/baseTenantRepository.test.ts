import mongoose, { type ClientSession, type Model, type PipelineStage, Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  assertPrivateOrScopedCollection,
  BaseTenantRepository,
  buildTenantAggregationPipeline,
  buildTenantFilter,
  buildTenantScopedPopulate,
  createTenantRepository,
} from '@/repositories/baseTenantRepository.js';
import { AppError } from '@/utils/appError.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

interface TestProjectDoc {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  title: string;
  status: string;
  isDeleted?: boolean;
  deletedAt?: Date | null;
  deletedBy?: Types.ObjectId | null;
  archiveReason?: string | null;
}

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const DOC_A_ID = '65f00000000000000000a001';
const DOC_B_ID = '65f00000000000000000b001';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';

const firmACtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_A_ID,
    firmCode: 'FA',
    userType: 'firmAdmin',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-a', correlationId: 'corr-a' },
);

const firmBCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_B_ID,
    firmCode: 'FB',
    userType: 'user',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-b', correlationId: 'corr-b' },
);

const platformCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-p', correlationId: 'corr-p' },
);

function createChainableQuery<T>(result: T) {
  const chain = {
    session: vi.fn().mockReturnThis(),
    populate: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
  return chain;
}

function createFakeModel(collectionName: string = COLLECTIONS.PROJECTS) {
  const store: TestProjectDoc[] = [
    {
      _id: new Types.ObjectId(DOC_A_ID),
      firmId: new Types.ObjectId(FIRM_A_ID),
      title: 'Firm A Matter',
      status: 'active',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(DOC_B_ID),
      firmId: new Types.ObjectId(FIRM_B_ID),
      title: 'Firm B Confidential Matter',
      status: 'active',
      isDeleted: false,
    },
  ];

  const matchesFirmFilter = (doc: TestProjectDoc, filter: Record<string, unknown>): boolean => {
    if (Array.isArray(filter.$and)) {
      return filter.$and.every((part) => matchesFirmFilter(doc, part as Record<string, unknown>));
    }
    if (Array.isArray(filter.$or)) {
      return filter.$or.some((part) => matchesFirmFilter(doc, part as Record<string, unknown>));
    }
    if (filter.firmId instanceof Types.ObjectId && !doc.firmId.equals(filter.firmId)) {
      return false;
    }
    if (filter._id instanceof Types.ObjectId && !doc._id.equals(filter._id)) {
      return false;
    }
    if (typeof filter.status === 'string' && doc.status !== filter.status) {
      return false;
    }
    if (
      filter.isDeleted &&
      typeof filter.isDeleted === 'object' &&
      '$ne' in (filter.isDeleted as Record<string, unknown>) &&
      doc.isDeleted === (filter.isDeleted as Record<string, unknown>).$ne
    ) {
      return false;
    }
    return true;
  };

  const findOneMock = vi.fn((filter: Record<string, unknown>) => {
    const found = store.find((d) => matchesFirmFilter(d, filter)) ?? null;
    return createChainableQuery(found);
  });

  const findMock = vi.fn((filter: Record<string, unknown>) => {
    const found = store.filter((d) => matchesFirmFilter(d, filter));
    return createChainableQuery(found);
  });

  const countDocumentsMock = vi.fn((filter: Record<string, unknown>) => {
    const count = store.filter((d) => matchesFirmFilter(d, filter)).length;
    return createChainableQuery(count);
  });

  const existsMock = vi.fn((filter: Record<string, unknown>) => {
    const found = store.find((d) => matchesFirmFilter(d, filter));
    return createChainableQuery(found ? { _id: found._id } : null);
  });

  const createMock = vi.fn(async (docs: Array<Record<string, unknown>>) => {
    return docs.map((doc) => ({ _id: new Types.ObjectId(), ...doc }));
  });

  const findOneAndUpdateMock = vi.fn(
    (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const idx = store.findIndex((d) => matchesFirmFilter(d, filter));
      if (idx === -1) {
        return createChainableQuery(null);
      }
      const current = store[idx]!;
      const $set = (update.$set as Record<string, unknown> | undefined) ?? {};
      const updated = { ...current, ...$set };
      store[idx] = updated;
      return createChainableQuery(updated);
    },
  );

  const aggregateMock = vi.fn((_pipeline: PipelineStage[]) => createChainableQuery([]));

  const model = {
    collection: { name: collectionName },
    findOne: findOneMock,
    find: findMock,
    countDocuments: countDocumentsMock,
    exists: existsMock,
    create: createMock,
    findOneAndUpdate: findOneAndUpdateMock,
    aggregate: aggregateMock,
  } as unknown as Model<TestProjectDoc>;

  return {
    model,
    store,
    mocks: {
      findOne: findOneMock,
      find: findMock,
      countDocuments: countDocumentsMock,
      exists: existsMock,
      create: createMock,
      findOneAndUpdate: findOneAndUpdateMock,
      aggregate: aggregateMock,
    },
  };
}

function expectTenantViolation(fn: () => unknown): void {
  try {
    fn();
    expect.unreachable('Expected TENANT_ISOLATION_VIOLATION');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).statusCode).toBe(403);
    expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
    expect((err as AppError).message).not.toContain(FIRM_A_ID);
    expect((err as AppError).message).not.toContain(FIRM_B_ID);
  }
}

async function expectTenantViolationAsync(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    expect.unreachable('Expected TENANT_ISOLATION_VIOLATION');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).statusCode).toBe(403);
    expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
    expect((err as AppError).message).not.toContain(FIRM_A_ID);
    expect((err as AppError).message).not.toContain(FIRM_B_ID);
  }
}

describe('BaseTenantRepository & collection scope guards', () => {
  it('rejects global-only, unknown, and mismatched collections and allows private/platform-conditional ones', () => {
    for (const globalCol of [
      COLLECTIONS.PLATFORM_FIRMS,
      COLLECTIONS.PLATFORM_ADMINS,
      COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
      COLLECTIONS.SHARED_CLIENTS,
      COLLECTIONS.SHARED_CASES,
      COLLECTIONS.CASE_SEARCH_ALIASES,
    ]) {
      const { model } = createFakeModel(globalCol);
      expectTenantViolation(() => createTenantRepository(model));
    }

    const { model: unknownModel } = createFakeModel('rogue_unregistered_collection');
    expectTenantViolation(() => new BaseTenantRepository(unknownModel));

    const { model: projectsModel } = createFakeModel(COLLECTIONS.PROJECTS);
    expectTenantViolation(
      () => new BaseTenantRepository(projectsModel, { collectionName: COLLECTIONS.INVOICES }),
    );
    expectTenantViolation(
      () =>
        new BaseTenantRepository(projectsModel, {
          allowedGlobalLookups: [COLLECTIONS.SHARED_CLIENTS],
        }),
    );
    expectTenantViolation(
      () =>
        new BaseTenantRepository(projectsModel, {
          allowedGlobalLookups: [COLLECTIONS.PROJECTS],
        }),
    );

    expect(assertPrivateOrScopedCollection(COLLECTIONS.PROJECTS).scope).toBe('private');
    expect(assertPrivateOrScopedCollection(COLLECTIONS.AUDIT_EVENTS).scope).toBe('platform');
    expect(assertPrivateOrScopedCollection(COLLECTIONS.SEQUENCE_COUNTERS).scope).toBe('platform');
    expect(assertPrivateOrScopedCollection(COLLECTIONS.LOGIN_SESSIONS).scope).toBe('platform');

    const repo = createTenantRepository(projectsModel);
    // Intentionally omit destructive unscoped delete/update APIs
    expect('deleteMany' in repo).toBe(false);
    expect('deleteOne' in repo).toBe(false);
    expect('findByIdAndDelete' in repo).toBe(false);
    expect('updateMany' in repo).toBe(false);
  });

  it('fails closed when called without TenantContext, inside PlatformContext, or with mismatched explicit context', async () => {
    const { model } = createFakeModel(COLLECTIONS.PROJECTS);
    const repo = createTenantRepository(model);

    const operations: Array<() => Promise<unknown>> = [
      () => repo.findById(DOC_A_ID),
      () => repo.findByIdOrThrow(DOC_A_ID),
      () => repo.findOne({ status: 'active' }),
      () => repo.findMany({}),
      () => repo.count({}),
      () => repo.exists({}),
      () => repo.create({ title: 'X', status: 'draft' }),
      () => repo.updateById(DOC_A_ID, { $set: { title: 'Y' } }),
      () => repo.updateOne({ _id: new Types.ObjectId(DOC_A_ID) }, { $set: { title: 'Y' } }),
      () => repo.softDeleteById(DOC_A_ID, USER_A_ID),
      () => repo.aggregate([{ $match: { status: 'active' } }]),
    ];

    for (const op of operations) {
      await expectTenantViolationAsync(op);
      await runWithPlatformContext(platformCtx, async () => {
        await expectTenantViolationAsync(op);
      });
    }

    await runWithTenantContext(firmACtx, async () => {
      await expectTenantViolationAsync(() => repo.findById(DOC_A_ID, { context: firmBCtx }));
      await expectTenantViolationAsync(() =>
        repo.create({ title: 'X', status: 'draft' }, { context: firmBCtx }),
      );
    });
  });

  it('builds tenant-pinned filters safely including $or/$nor/$and wrapping and soft-delete defaults', () => {
    runWithTenantContext(firmACtx, () => {
      const simple = buildTenantFilter({ status: 'active' });
      expect(simple.firmId).toBeInstanceOf(Types.ObjectId);
      expect((simple.firmId as Types.ObjectId).toHexString()).toBe(FIRM_A_ID);
      expect(simple.isDeleted).toEqual({ $ne: true });
      expect(simple.status).toBe('active');

      const withOr = buildTenantFilter({ $or: [{ status: 'active' }, { status: 'draft' }] });
      expect(withOr).toEqual({
        $and: [
          { firmId: new Types.ObjectId(FIRM_A_ID), isDeleted: { $ne: true } },
          { $or: [{ status: 'active' }, { status: 'draft' }] },
        ],
      });

      const withNor = buildTenantFilter({ $nor: [{ status: 'archived' }] });
      expect(Array.isArray(withNor.$and)).toBe(true);

      const withDeletedConflict = buildTenantFilter({ isDeleted: true });
      expect(withDeletedConflict).toEqual({
        $and: [
          { firmId: new Types.ObjectId(FIRM_A_ID), isDeleted: { $ne: true } },
          { isDeleted: true },
        ],
      });

      const includeDeleted = buildTenantFilter({ status: 'active' }, { includeDeleted: true });
      expect(includeDeleted).toEqual({
        status: 'active',
        firmId: new Types.ObjectId(FIRM_A_ID),
      });

      const noSoftDelete = buildTenantFilter({ status: 'active' }, { supportsSoftDelete: false });
      expect(noSoftDelete).toEqual({
        status: 'active',
        firmId: new Types.ObjectId(FIRM_A_ID),
      });
    });
  });

  it('rejects spoofed firmId/firm_id/tenantId/tenant_id in filters, create payloads, and update operators', async () => {
    const { model } = createFakeModel(COLLECTIONS.PROJECTS);
    const repo = createTenantRepository(model);

    await runWithTenantContext(firmACtx, async () => {
      const badFilters: Array<Record<string, unknown>> = [
        { firmId: FIRM_B_ID },
        { firmId: FIRM_A_ID },
        { firm_id: FIRM_B_ID },
        { tenantId: FIRM_B_ID },
        { tenant_id: FIRM_B_ID },
        { 'meta.firmId': FIRM_B_ID },
        { $or: [{ status: 'active' }, { firmId: FIRM_B_ID }] },
        { $and: [{ nested: { tenant_id: FIRM_B_ID } }] },
        { $not: { firmId: FIRM_B_ID } },
        { $expr: { $eq: ['$firmId', FIRM_B_ID] } },
      ];
      for (const bad of badFilters) {
        expectTenantViolation(() => repo.buildFilter(bad));
        await expectTenantViolationAsync(() => repo.findOne(bad));
      }

      const badCreates: Array<Record<string, unknown>> = [
        { title: 'A', firmId: FIRM_B_ID },
        { title: 'A', firmId: FIRM_A_ID },
        { title: 'A', nested: { tenantId: FIRM_B_ID } },
      ];
      for (const bad of badCreates) {
        await expectTenantViolationAsync(() => repo.create(bad));
      }

      const badUpdates: unknown[] = [
        { firmId: FIRM_B_ID },
        { $set: { firmId: FIRM_B_ID } },
        { $setOnInsert: { firm_id: FIRM_B_ID } },
        { $unset: { tenantId: '' } },
        { $rename: { title: 'firmId' } },
        { $rename: { firmId: 'otherField' } },
        { $inc: { 'meta.tenant_id': 1 } },
        { $push: { items: { firmId: FIRM_B_ID } } },
        [{ $set: { status: 'closed' } }],
      ];
      for (const bad of badUpdates) {
        await expectTenantViolationAsync(() =>
          repo.updateById(DOC_A_ID, bad as Record<string, unknown>),
        );
        await expectTenantViolationAsync(() =>
          repo.updateOne({ status: 'active' }, bad as Record<string, unknown>),
        );
      }
    });
  });

  it('prevents cross-firm existence side channels and supports scoped CRUD, session, and soft-delete', async () => {
    const { model, store, mocks } = createFakeModel(COLLECTIONS.PROJECTS);
    const repo = createTenantRepository(model);
    const fakeSession = { id: 'tx-1' } as unknown as ClientSession;

    await runWithTenantContext(firmACtx, async () => {
      // Cross-firm valid _id behaves identically to non-existent document
      expect(await repo.findById(DOC_B_ID)).toBeNull();
      expect(await repo.exists({ _id: new Types.ObjectId(DOC_B_ID) })).toBe(false);
      expect(await repo.count({})).toBe(1);
      expect(await repo.updateById(DOC_B_ID, { $set: { title: 'Hacked' } })).toBeNull();
      expect(await repo.softDeleteById(DOC_B_ID, USER_A_ID)).toBeNull();
      expect(store[1]?.title).toBe('Firm B Confidential Matter');

      try {
        await repo.findByIdOrThrow(DOC_B_ID);
        expect.unreachable('Expected 404');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(404);
        expect((err as AppError).code).toBe(ERROR_CODES.NOT_FOUND);
        expect((err as AppError).message).toBe('Resource not found');
      }

      // Same-firm reads + pagination options
      const found = (await repo.findById(DOC_A_ID, { session: fakeSession })) as TestProjectDoc;
      expect(found._id.toHexString()).toBe(DOC_A_ID);
      const list = await repo.findMany(
        { status: 'active' },
        { sort: { status: 1, _id: 1 }, skip: 0, limit: 10, session: fakeSession },
      );
      expect(list).toHaveLength(1);
      await expect(repo.findMany({}, { limit: 0 })).rejects.toThrow(AppError);
      await expect(repo.findMany({}, { skip: -1 })).rejects.toThrow(AppError);

      // Create stamps verified firmId and passes array + session form
      const created = (await repo.create(
        { title: 'New Matter', status: 'draft' },
        { session: fakeSession },
      )) as Record<string, unknown>;
      expect((created.firmId as Types.ObjectId).toHexString()).toBe(FIRM_A_ID);
      expect(mocks.create).toHaveBeenCalledWith(
        [expect.objectContaining({ title: 'New Matter', firmId: new Types.ObjectId(FIRM_A_ID) })],
        { session: fakeSession },
      );

      // Soft delete updates only matching firmId and hides from subsequent default queries
      const deletedAt = new Date('2026-12-30T10:00:00.000Z');
      const softDeleted = (await repo.softDeleteById(DOC_A_ID, USER_A_ID, {
        deletedAt,
        archiveReason: 'Duplicate entry',
        session: fakeSession,
      })) as TestProjectDoc;
      expect(softDeleted.isDeleted).toBe(true);
      expect(softDeleted.deletedAt).toEqual(deletedAt);
      expect(softDeleted.deletedBy?.toHexString()).toBe(USER_A_ID);
      expect(softDeleted.archiveReason).toBe('Duplicate entry');
      expect(await repo.findById(DOC_A_ID)).toBeNull();
      expect(await repo.findById(DOC_A_ID, { includeDeleted: true })).not.toBeNull();
    });

    const { model: auditModel } = createFakeModel(COLLECTIONS.AUDIT_EVENTS);
    const immutableRepo = createTenantRepository(auditModel, { supportsSoftDelete: false });
    await runWithTenantContext(firmACtx, async () => {
      await expect(immutableRepo.softDeleteById(DOC_A_ID, USER_A_ID)).rejects.toThrow(AppError);
    });
  });

  it('guards aggregation pipelines against unsafe stages/unscoped lookups and enforces populate firmId match', async () => {
    const { model, mocks } = createFakeModel(COLLECTIONS.PROJECTS);
    const repo = createTenantRepository(model, {
      allowedGlobalLookups: [COLLECTIONS.GLOBAL_REFERENCE_MASTERS],
    });

    await runWithTenantContext(firmACtx, async () => {
      const guarded = buildTenantAggregationPipeline(
        [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        firmACtx,
      );
      expect(guarded[0]).toEqual({
        $match: { firmId: new Types.ObjectId(FIRM_A_ID), isDeleted: { $ne: true } },
      });

      const unsafePipelines: PipelineStage[][] = [
        [{ $out: 'stolen_collection' }],
        [{ $merge: { into: 'other_collection' } }],
        [{ $unionWith: { coll: COLLECTIONS.INVOICES } }],
        [
          {
            $graphLookup: {
              from: COLLECTIONS.PROJECTS,
              startWith: '$_id',
              connectFromField: 'parentId',
              connectToField: '_id',
              as: 'tree',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CLIENT_PROFILES,
              localField: 'primaryClientProfileId',
              foreignField: '_id',
              as: 'client',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CLIENT_PROFILES,
              pipeline: [{ $match: { firmId: FIRM_A_ID } }], // string instead of ObjectId
              as: 'client',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CLIENT_PROFILES,
              pipeline: [{ $match: { firmId: new Types.ObjectId(FIRM_B_ID) } }],
              as: 'client',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.SHARED_CLIENTS,
              pipeline: [],
              as: 'shared',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CASE_SEARCH_ALIASES,
              pipeline: [],
              as: 'aliases',
            },
          },
        ],
        [
          {
            $facet: {
              bad: [{ $merge: { into: 'leak' } }],
            },
          } as unknown as PipelineStage,
        ],
        [{ $match: { firmId: FIRM_B_ID } }],
      ];

      for (const bad of unsafePipelines) {
        await expectTenantViolationAsync(() => repo.aggregate(bad));
      }

      // Safe tenant-pinned private $lookup succeeds
      const safePrivateLookup: PipelineStage[] = [
        {
          $lookup: {
            from: COLLECTIONS.CLIENT_PROFILES,
            let: { cid: '$primaryClientProfileId' },
            pipeline: [
              { $match: { firmId: new Types.ObjectId(FIRM_A_ID), status: 'active' } },
              { $project: { internalClientCode: 1 } },
            ],
            as: 'client',
          },
        },
        {
          $lookup: {
            from: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
            localField: 'forumId',
            foreignField: '_id',
            as: 'forum',
          },
        },
      ];
      await repo.aggregate(safePrivateLookup);
      const passedPipeline = mocks.aggregate.mock.calls[0]?.[0] as PipelineStage[];
      expect(passedPipeline[0]).toEqual({
        $match: { firmId: new mongoose.Types.ObjectId(FIRM_A_ID), isDeleted: { $ne: true } },
      });

      // Populate guard attaches firmId + soft-delete match recursively
      const pop = buildTenantScopedPopulate({
        path: 'clientProfile',
        collectionName: COLLECTIONS.CLIENT_PROFILES,
        match: { $or: [{ status: 'active' }, { status: 'pending' }] },
        populate: {
          path: 'assignedUser',
          collectionName: COLLECTIONS.USERS,
          supportsSoftDelete: false,
        },
      });
      expect(pop).toEqual({
        path: 'clientProfile',
        match: {
          $and: [
            { firmId: new Types.ObjectId(FIRM_A_ID), isDeleted: { $ne: true } },
            { $or: [{ status: 'active' }, { status: 'pending' }] },
          ],
        },
        populate: {
          path: 'assignedUser',
          match: { firmId: new Types.ObjectId(FIRM_A_ID) },
        },
      });

      expectTenantViolation(() =>
        buildTenantScopedPopulate({
          path: 'clientProfile',
          match: { firmId: FIRM_B_ID },
        }),
      );
      expectTenantViolation(() =>
        buildTenantScopedPopulate({
          path: 'sharedCase',
          collectionName: COLLECTIONS.SHARED_CASES,
        }),
      );
    });
  });
});
