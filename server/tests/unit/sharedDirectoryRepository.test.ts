import { type Model, type PipelineStage, Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  createSharedDirectoryGlobalRefVerifier,
  createSharedDirectoryRepository,
  SharedDirectoryRepository,
} from '@/repositories/sharedDirectoryRepository.js';
import { AppError } from '@/utils/appError.js';
import {
  SHARED_CASE_PUBLIC_PROJECTION,
  SHARED_CLIENT_PUBLIC_PROJECTION,
} from '@/utils/sharedDirectoryGuard.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';
import { assertSameFirmReferences } from '@/utils/tenantScope.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const FIRM_C_ID = '65f000000000000000000003';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';

const CLIENT_PUBLIC_ID = '65f00000000000000000c001';
const CLIENT_PRIVATE_A_ID = '65f00000000000000000c002';
const CASE_PUBLIC_ID = '65f00000000000000000d001';
const CASE_RESTRICTED_A_ID = '65f00000000000000000d002';
const GLOBAL_FORUM_ID = '65f00000000000000000e001';
const PROJECT_A_ID = '65f00000000000000000a001';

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
    actorId: USER_B_ID,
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
  return {
    session: vi.fn().mockReturnThis(),
    populate: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  if (Array.isArray(filter.$and)) {
    return filter.$and.every((sub) => matchesFilter(doc, sub as Record<string, unknown>));
  }
  if (Array.isArray(filter.$or)) {
    return filter.$or.some((sub) => matchesFilter(doc, sub as Record<string, unknown>));
  }
  for (const [key, expected] of Object.entries(filter)) {
    const actual = doc[key];
    if (expected instanceof Types.ObjectId) {
      if (Array.isArray(actual)) {
        if (!actual.some((item) => item instanceof Types.ObjectId && item.equals(expected))) {
          return false;
        }
      } else if (!(actual instanceof Types.ObjectId && actual.equals(expected))) {
        return false;
      }
      continue;
    }
    if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function createFakeSharedModel(collectionName: string, docs: Array<Record<string, unknown>> = []) {
  const findOne = vi.fn((filter: Record<string, unknown>, _projection?: unknown) => {
    const hit = docs.find((d) => matchesFilter(d, filter)) ?? null;
    return createChainableQuery(hit ? { ...hit } : null);
  });
  const find = vi.fn((filter: Record<string, unknown>, _projection?: unknown) => {
    const hits = docs.filter((d) => matchesFilter(d, filter)).map((d) => ({ ...d }));
    return createChainableQuery(hits);
  });
  const countDocuments = vi.fn((filter: Record<string, unknown>) =>
    createChainableQuery(docs.filter((d) => matchesFilter(d, filter)).length),
  );
  const exists = vi.fn((filter: Record<string, unknown>) => {
    const hit = docs.find((d) => matchesFilter(d, filter));
    return createChainableQuery(hit ? { _id: hit._id } : null);
  });
  const aggregate = vi.fn((_pipeline: PipelineStage[]) => createChainableQuery([]));

  const model = {
    collection: { name: collectionName },
    findOne,
    find,
    countDocuments,
    exists,
    aggregate,
  } as unknown as Model<Record<string, unknown>>;

  return { model, mocks: { findOne, find, countDocuments, exists, aggregate } };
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

describe('SharedDirectoryRepository (read-only global directory repository)', () => {
  it('enforces read-only surface, collection allowlist, and fail-closed missing context', async () => {
    const { model: privateModel } = createFakeSharedModel(COLLECTIONS.CLIENT_PROFILES);
    expectTenantViolation(() => createSharedDirectoryRepository(privateModel));

    const { model: secretModel } = createFakeSharedModel(COLLECTIONS.PLATFORM_ADMINS);
    expectTenantViolation(() => new SharedDirectoryRepository(secretModel));

    const { model: sharedClientModel } = createFakeSharedModel(COLLECTIONS.SHARED_CLIENTS);
    expectTenantViolation(
      () =>
        new SharedDirectoryRepository(sharedClientModel, {
          collectionName: COLLECTIONS.SHARED_CASES,
        }),
    );

    const repo = createSharedDirectoryRepository(sharedClientModel);
    expect('create' in repo).toBe(false);
    expect('updateById' in repo).toBe(false);
    expect('updateOne' in repo).toBe(false);
    expect('updateMany' in repo).toBe(false);
    expect('softDelete' in repo).toBe(false);
    expect('softDeleteById' in repo).toBe(false);
    expect('deleteOne' in repo).toBe(false);
    expect('deleteMany' in repo).toBe(false);

    await expectTenantViolationAsync(() => repo.findById(CLIENT_PUBLIC_ID));
    await expectTenantViolationAsync(() => repo.findOne({}));
    await expectTenantViolationAsync(() => repo.findMany({}));
    await expectTenantViolationAsync(() => repo.count({}));
    await expectTenantViolationAsync(() => repo.exists({}));
    await expectTenantViolationAsync(() => repo.aggregate([{ $limit: 5 }]));
  });

  it('guards shared_clients reads with sharingConsent visibility, default projection, pagination bounds, and DTO sanitization', async () => {
    const { model, mocks } = createFakeSharedModel(COLLECTIONS.SHARED_CLIENTS, [
      {
        _id: new Types.ObjectId(CLIENT_PUBLIC_ID),
        sharedClientCode: 'SC-0001',
        clientName: 'Public Co',
        clientType: 'corporate',
        sharingConsent: true,
        status: 'active',
        gstin: 'LEAK-GSTIN',
        privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID),
        projects: ['leak-project'],
      },
      {
        _id: new Types.ObjectId(CLIENT_PRIVATE_A_ID),
        sharedClientCode: 'SC-0002',
        clientName: 'Private Co A',
        clientType: 'individual',
        sharingConsent: false,
        privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID),
        status: 'active',
      },
    ]);
    const repo = createSharedDirectoryRepository(model);

    await runWithTenantContext(firmACtx, async () => {
      const visibleA = (await repo.findMany(
        {},
        { sort: { sharedClientCode: 1 }, skip: 0, limit: 10 },
      )) as Array<Record<string, unknown>>;
      expect(visibleA).toHaveLength(2);
      expect(mocks.find.mock.calls[0]?.[1]).toEqual(SHARED_CLIENT_PUBLIC_PROJECTION);
      expect(visibleA[0]?.privateOwnerFirmId).toBeUndefined();
      expect(visibleA[0]?.gstin).toBeUndefined();
      expect(visibleA[0]?.projects).toBeUndefined();

      await expect(repo.findMany({}, { limit: 0 })).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
      });
      await expect(repo.findMany({}, { skip: -1 })).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
      });

      // Exclusion-only projection becomes allowlist minus exclusion
      await repo.findOne({}, { projection: { addresses: 0 } });
      const effectiveProj = mocks.findOne.mock.calls[0]?.[1] as Record<string, number>;
      expect(effectiveProj.addresses).toBeUndefined();
      expect(effectiveProj.privateOwnerFirmId).toBeUndefined();
      expect(effectiveProj.sharedClientCode).toBe(1);

      // globalSearch excludes sharingConsent: false even for owner
      const globalHits = await repo.findMany({}, { mode: 'globalSearch' });
      expect(globalHits).toHaveLength(1);
    });

    await runWithTenantContext(firmBCtx, async () => {
      expect(await repo.findById(CLIENT_PRIVATE_A_ID)).toBeNull();
      expect(await repo.exists({ _id: new Types.ObjectId(CLIENT_PRIVATE_A_ID) })).toBe(false);
      expect(await repo.count({})).toBe(1);
      await expect(repo.findByIdOrThrow(CLIENT_PRIVATE_A_ID)).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: 'Resource not found',
      });
    });

    // Platform read supports explicit includeNonActiveForPlatform without leaking into globalSearch
    await runWithPlatformContext(platformCtx, async () => {
      const platHits = await repo.findMany(
        {},
        { platformRead: true, includeNonActiveForPlatform: true },
      );
      expect(platHits).toHaveLength(2);
      const platGlobal = await repo.findMany({}, { platformRead: true, mode: 'globalSearch' });
      expect(platGlobal).toHaveLength(1);
    });
  });

  it('prepends visibility $match at stage [0] on shared_cases and case_search_aliases before sort/limit/count/project', async () => {
    const { model: caseModel, mocks: caseMocks } = createFakeSharedModel(COLLECTIONS.SHARED_CASES);
    const { model: aliasModel, mocks: aliasMocks } = createFakeSharedModel(
      COLLECTIONS.CASE_SEARCH_ALIASES,
    );
    const caseRepo = createSharedDirectoryRepository(caseModel);
    const aliasRepo = createSharedDirectoryRepository(aliasModel);

    await runWithTenantContext(firmACtx, async () => {
      await caseRepo.aggregate([{ $sort: { createdAt: -1 } }, { $limit: 10 }]);
      const casePipeline = caseMocks.aggregate.mock.calls[0]?.[0] as PipelineStage[];
      expect(casePipeline[0]).toEqual({
        $match: {
          status: 'active',
          $or: [
            { isRestricted: false },
            { isRestricted: true, creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
            { isRestricted: true, authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
          ],
        },
      });
      expect(casePipeline[1]).toEqual({ $sort: { createdAt: -1 } });

      await aliasRepo.aggregate([{ $match: { normalizedValue: 'acme' } }, { $count: 'total' }]);
      const aliasPipeline = aliasMocks.aggregate.mock.calls[0]?.[0] as PipelineStage[];
      expect(aliasPipeline[0]).toEqual({
        $match: {
          $or: [
            { isRestricted: false },
            { creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
            { authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
          ],
        },
      });
      expect(aliasPipeline[1]).toEqual({ $match: { normalizedValue: 'acme' } });

      await aliasRepo.aggregate([{ $project: { aliasValue: 1 } }], { mode: 'globalSearch' });
      const aliasGlobalPipeline = aliasMocks.aggregate.mock.calls[1]?.[0] as PipelineStage[];
      expect(aliasGlobalPipeline[0]).toEqual({ $match: { isRestricted: false } });

      // Default case projection omits creatorFirmId and authorizedFirmIds
      await caseRepo.findMany({});
      expect(caseMocks.find.mock.calls[0]?.[1]).toEqual(SHARED_CASE_PUBLIC_PROJECTION);
    });

    // PlatformContext defaults Hold H-05 fail-closed
    await runWithPlatformContext(platformCtx, async () => {
      await aliasRepo.aggregate([{ $limit: 5 }], { platformRead: true });
      const platAliasPipeline = aliasMocks.aggregate.mock.calls[2]?.[0] as PipelineStage[];
      expect(platAliasPipeline[0]).toEqual({ $match: { isRestricted: false } });
    });
  });

  it('rejects caller filter tampering, forbidden projections, private $lookup, unsafe stages, and private .populate()', async () => {
    const { model: caseModel, mocks: caseMocks } = createFakeSharedModel(COLLECTIONS.SHARED_CASES);
    const { model: clientModel } = createFakeSharedModel(COLLECTIONS.SHARED_CLIENTS);
    const caseRepo = createSharedDirectoryRepository(caseModel);
    const clientRepo = createSharedDirectoryRepository(clientModel);

    await runWithTenantContext(firmACtx, async () => {
      const badFilters: Array<Record<string, unknown>> = [
        { isRestricted: true },
        { $or: [{ causeTitle: 'X' }, { isRestricted: true }] },
        { creatorFirmId: FIRM_B_ID },
        { authorizedFirmIds: FIRM_B_ID },
        { sharingConsent: false },
        { privateOwnerFirmId: FIRM_B_ID },
        { firmId: FIRM_B_ID },
        { firm_id: FIRM_B_ID },
        { $expr: { $eq: ['$creatorFirmId', FIRM_B_ID] } },
      ];
      for (const bad of badFilters) {
        await expectTenantViolationAsync(() => caseRepo.findMany(bad));
        await expectTenantViolationAsync(() => clientRepo.count(bad));
      }

      // Forbidden projections
      await expectTenantViolationAsync(() =>
        caseRepo.findMany({}, { projection: { authorizedFirmIds: 1 } }),
      );
      await expectTenantViolationAsync(() =>
        caseRepo.findOne({}, { projection: 'causeTitle creatorFirmId' }),
      );
      await expectTenantViolationAsync(() =>
        clientRepo.findMany({}, { projection: ['sharedClientCode', 'privateOwnerFirmId'] }),
      );
      await expectTenantViolationAsync(() =>
        clientRepo.findMany({}, { projection: { projects: 1, client_profiles: 1 } }),
      );

      // Private / platform / unguarded lookups and dangerous stages
      const unsafePipelines: PipelineStage[][] = [
        [{} as PipelineStage],
        [{ $out: 'dump' }],
        [{ $merge: { into: 'dump' } }],
        [{ $unionWith: { coll: COLLECTIONS.PROJECTS } }],
        [
          {
            $graphLookup: {
              from: COLLECTIONS.SHARED_CASES,
              startWith: '$_id',
              connectFromField: '_id',
              connectToField: '_id',
              as: 'g',
            },
          },
        ],
        [
          {
            $facet: {
              nested: [
                {
                  $lookup: {
                    from: COLLECTIONS.PROJECTS,
                    localField: '_id',
                    foreignField: 'sharedCaseId',
                    as: 'p',
                  },
                },
              ],
            },
          } as unknown as PipelineStage,
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CLIENT_PROFILES,
              localField: '_id',
              foreignField: 'sharedClientId',
              as: 'cp',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.PROJECT_RELATED_LINKS,
              localField: '_id',
              foreignField: 'toSharedCaseId',
              as: 'prl',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.INVOICES,
              localField: '_id',
              foreignField: '_id',
              as: 'inv',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.SHARED_CLIENTS,
              localField: 'clientId',
              foreignField: '_id',
              as: 'sc',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.SHARED_CLIENTS,
              pipeline: [{ $match: { status: 'active' } }],
              as: 'sc',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.SHARED_CASES,
              pipeline: [{ $match: { status: 'active' } }],
              as: 'cases',
            },
          },
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
              pipeline: [],
              as: 'grm',
            },
          },
        ],
        [{ $project: { authorizedFirmIds: 1 } }],
        [{ $project: { leaked: '$creatorFirmId' } }],
      ];

      for (const bad of unsafePipelines) {
        await expectTenantViolationAsync(() => caseRepo.aggregate(bad));
      }

      // Safe global_reference_masters (simple & active pipeline), firmAccessible shared_clients, and shared_cases lookups succeed
      await caseRepo.aggregate([
        {
          $lookup: {
            from: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
            localField: 'forumId',
            foreignField: '_id',
            as: 'forum',
          },
        },
        {
          $lookup: {
            from: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
            pipeline: [{ $match: { status: 'active' } }, { $project: { name: 1 } }],
            as: 'activeForums',
          },
        },
        {
          $lookup: {
            from: COLLECTIONS.SHARED_CLIENTS,
            pipeline: [
              {
                $match: {
                  status: 'active',
                  $or: [
                    { sharingConsent: true },
                    { sharingConsent: false, privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID) },
                  ],
                },
              },
              { $project: { sharedClientCode: 1 } },
            ],
            as: 'client',
          },
        },
        {
          $lookup: {
            from: COLLECTIONS.SHARED_CASES,
            pipeline: [
              {
                $match: {
                  status: 'active',
                  $or: [
                    { isRestricted: false },
                    { isRestricted: true, creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
                    { isRestricted: true, authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
                  ],
                },
              },
              { $project: { sharedCaseCode: 1 } },
            ],
            as: 'linkedCase',
          },
        },
      ]);
      expect(caseMocks.aggregate).toHaveBeenCalledTimes(1);

      // Private populate rejected; nested allowed populate succeeds
      await expectTenantViolationAsync(() =>
        caseRepo.findById(CASE_PUBLIC_ID, {
          populate: {
            path: 'projects',
            collectionName: COLLECTIONS.PROJECTS as unknown as typeof COLLECTIONS.SHARED_CASES,
          },
        }),
      );
      await caseRepo.findById(CASE_PUBLIC_ID, {
        populate: {
          path: 'forumId',
          collectionName: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
          populate: {
            path: 'parentId',
            collectionName: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
          },
        },
      });
    });
  });

  it('integrates createSharedDirectoryGlobalRefVerifier seamlessly with assertSameFirmReferences (014.2)', async () => {
    const sharedClientsRepo = createSharedDirectoryRepository(
      createFakeSharedModel(COLLECTIONS.SHARED_CLIENTS, [
        {
          _id: new Types.ObjectId(CLIENT_PUBLIC_ID),
          sharingConsent: true,
          status: 'active',
        },
        {
          _id: new Types.ObjectId(CLIENT_PRIVATE_A_ID),
          sharingConsent: false,
          privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID),
          status: 'active',
        },
      ]).model,
    );
    const sharedCasesRepo = createSharedDirectoryRepository(
      createFakeSharedModel(COLLECTIONS.SHARED_CASES, [
        {
          _id: new Types.ObjectId(CASE_PUBLIC_ID),
          isRestricted: false,
          status: 'active',
        },
        {
          _id: new Types.ObjectId(CASE_RESTRICTED_A_ID),
          isRestricted: true,
          creatorFirmId: new Types.ObjectId(FIRM_A_ID),
          authorizedFirmIds: [new Types.ObjectId(FIRM_C_ID)],
          status: 'active',
        },
      ]).model,
    );
    const mastersRepo = createSharedDirectoryRepository(
      createFakeSharedModel(COLLECTIONS.GLOBAL_REFERENCE_MASTERS, [
        { _id: new Types.ObjectId(GLOBAL_FORUM_ID), status: 'active' },
      ]).model,
    );

    const globalVerifier = createSharedDirectoryGlobalRefVerifier({
      sharedClients: sharedClientsRepo,
      sharedCases: sharedCasesRepo,
      globalReferenceMasters: mastersRepo,
    });
    const privateVerifier = vi.fn(async ({ id }: { field: string; id: Types.ObjectId }) =>
      id.equals(new Types.ObjectId(PROJECT_A_ID)),
    );

    await runWithTenantContext(firmACtx, async () => {
      await assertSameFirmReferences(
        [
          { field: 'projectId', id: PROJECT_A_ID },
          { scope: 'global', field: 'sharedClientId', id: CLIENT_PRIVATE_A_ID },
          { scope: 'global', field: 'sharedCaseId', id: CASE_RESTRICTED_A_ID },
          { scope: 'global', field: 'globalReferenceId', id: GLOBAL_FORUM_ID },
        ],
        privateVerifier,
        { globalVerifier },
      );
    });

    await runWithTenantContext(firmBCtx, async () => {
      await assertSameFirmReferences(
        [
          { scope: 'global', field: 'sharedClientId', id: CLIENT_PUBLIC_ID },
          { scope: 'global', field: 'sharedCaseId', id: CASE_PUBLIC_ID },
          { scope: 'global', field: 'globalReferenceId', id: GLOBAL_FORUM_ID },
        ],
        privateVerifier,
        { globalVerifier },
      );

      await expect(
        assertSameFirmReferences(
          [{ scope: 'global', field: 'sharedClientId', id: CLIENT_PRIVATE_A_ID }],
          privateVerifier,
          { globalVerifier },
        ),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: 'Referenced resource not found',
      });

      await expect(
        assertSameFirmReferences(
          [{ scope: 'global', field: 'sharedCaseId', id: CASE_RESTRICTED_A_ID }],
          privateVerifier,
          { globalVerifier },
        ),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: 'Referenced resource not found',
      });
    });

    // Unconfigured verifiers fail closed
    const emptyVerifier = createSharedDirectoryGlobalRefVerifier({});
    for (const field of ['sharedClientId', 'sharedCaseId', 'globalReferenceId'] as const) {
      await expectTenantViolationAsync(() =>
        emptyVerifier({ field, id: new Types.ObjectId(CLIENT_PUBLIC_ID) }, firmACtx),
      );
    }
  });
});
