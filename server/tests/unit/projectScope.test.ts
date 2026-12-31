import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  assertProjectInScope,
  buildProjectScopedFilter,
  filterExportRowsByProjectScope,
  filterRecordsByProjectScope,
  isProjectIdInScope,
  prependProjectScopedAggregationMatch,
  type ProjectScopeLookupPort,
  resolveAssignedProjectScope,
  resolveScopedProjectFilterIds,
} from '@/utils/projectScope.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A = '65ff00000000000000000001';
const FIRM_B = '65ff00000000000000000002';
const ADMIN_A = '65ff00000000000000000010';
const ASSOC_A = '65ff00000000000000000011';
const STAFF_A = '65ff00000000000000000012';
const P1 = '65ff00000000000000000101';
const P2 = '65ff00000000000000000102';
const P3 = '65ff00000000000000000103';

function makeCtx(actorId: string, userType: 'firmAdmin' | 'user' | 'staff', firmId = FIRM_A) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      firmId,
      firmCode: 'FA',
      actorId,
      sessionId: 'sess-scope-unit',
      userType,
      roleTemplateId: '000000000000000000000001',
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: 'req-scope-unit', correlationId: 'corr-scope-unit' },
  );
}

describe('projectScope utility helpers (018.2)', () => {
  it('resolves allFirmProjects for firmAdmin without lookup, assignedOnly deduplicated for user/staff, and fails closed without firm context', async () => {
    const lookupFn = vi.fn(async () => [P1.toUpperCase(), P1, P2, 'invalid-id']);
    const lookup: ProjectScopeLookupPort = { listActiveProjectIdsForUser: lookupFn };

    // firmAdmin skips lookup and returns frozen allFirmProjects
    const adminScope = await resolveAssignedProjectScope(lookup, makeCtx(ADMIN_A, 'firmAdmin'));
    expect(adminScope.scope).toBe('allFirmProjects');
    expect(Object.isFrozen(adminScope)).toBe(true);
    expect(lookupFn).not.toHaveBeenCalled();

    // user gets frozen, deduplicated valid ObjectIds
    const userScope = await resolveAssignedProjectScope(lookup, makeCtx(ASSOC_A, 'user'));
    expect(userScope.scope).toBe('assignedOnly');
    if (userScope.scope === 'assignedOnly') {
      expect(userScope.allowedProjectIdStrings).toEqual([P1, P2]);
      expect(userScope.allowedProjectIds.map((id) => id.toHexString())).toEqual([P1, P2]);
      expect(Object.isFrozen(userScope)).toBe(true);
      expect(Object.isFrozen(userScope.allowedProjectIds)).toBe(true);
      expect(Object.isFrozen(userScope.allowedProjectIdStrings)).toBe(true);
    }
    expect(lookupFn).toHaveBeenCalledWith(FIRM_A, ASSOC_A);

    // staff with zero assignments
    const emptyLookup: ProjectScopeLookupPort = { listActiveProjectIdsForUser: async () => [] };
    const staffScope = await resolveAssignedProjectScope(emptyLookup, makeCtx(STAFF_A, 'staff'));
    expect(staffScope.scope).toBe('assignedOnly');
    if (staffScope.scope === 'assignedOnly') {
      expect(staffScope.allowedProjectIds).toEqual([]);
      expect(staffScope.allowedProjectIdStrings).toEqual([]);
    }

    // Missing execution context -> 403 TENANT_ISOLATION_VIOLATION
    await expect(resolveAssignedProjectScope(lookup)).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    // PlatformContext -> 403 TENANT_ISOLATION_VIOLATION
    const platformCtx = buildPlatformContextFromAuth(
      {
        actorType: 'platformAdmin',
        actorId: '65ff00000000000000000999',
        sessionId: 'sess-sa',
        firmId: null,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-sa', correlationId: 'corr-sa' },
    );
    await expect(
      runWithPlatformContext(platformCtx, () =>
        resolveAssignedProjectScope(lookup, makeCtx(ASSOC_A, 'user')),
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    // Mismatched explicit context vs active ALS context -> 403
    await expect(
      runWithTenantContext(makeCtx(ASSOC_A, 'user', FIRM_A), () =>
        resolveAssignedProjectScope(lookup, makeCtx(ASSOC_A, 'user', FIRM_B)),
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });
  });

  it('builds safe project-scoped filters, prevents operator-precedence escapes, and blocks tenant spoofing', async () => {
    const adminScope = await resolveAssignedProjectScope(
      { listActiveProjectIdsForUser: async () => [] },
      makeCtx(ADMIN_A, 'firmAdmin'),
    );
    const userScope = await resolveAssignedProjectScope(
      { listActiveProjectIdsForUser: async () => [P1, P2] },
      makeCtx(ASSOC_A, 'user'),
    );

    // firmAdmin pass-through
    expect(buildProjectScopedFilter(adminScope, { status: 'active' })).toEqual({
      status: 'active',
    });

    // assignedOnly default on projectId (includeNullProject defaults to false)
    const simple = buildProjectScopedFilter(userScope, { status: 'open' });
    expect(simple).toEqual({
      status: 'open',
      projectId: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] },
    });

    // Custom projectField `_id` for projects collection
    const byId = buildProjectScopedFilter(userScope, {}, { projectField: '_id' });
    expect(byId).toEqual({
      _id: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] },
    });

    // Caller specifying projectId directly is intersected via root $and
    const explicitConflict = buildProjectScopedFilter(userScope, {
      projectId: new Types.ObjectId(P3),
    });
    expect(explicitConflict).toEqual({
      $and: [
        { projectId: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] } },
        { projectId: new Types.ObjectId(P3) },
      ],
    });

    // Caller $or is safely wrapped under root $and
    const orConflict = buildProjectScopedFilter(userScope, {
      $or: [{ projectId: new Types.ObjectId(P3) }, { title: 'Match' }],
    });
    expect(orConflict).toEqual({
      $and: [
        { projectId: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] } },
        { $or: [{ projectId: new Types.ObjectId(P3) }, { title: 'Match' }] },
      ],
    });

    // Opt-in includeNullProject wraps scope in $or and ANDs caller filter
    const withNull = buildProjectScopedFilter(
      userScope,
      { activityType: 'meeting' },
      { includeNullProject: true },
    );
    expect(withNull).toEqual({
      $and: [
        {
          $or: [
            { projectId: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] } },
            { projectId: null },
          ],
        },
        { activityType: 'meeting' },
      ],
    });

    // Spoofed firmId / firm_id rejected with 403 TENANT_ISOLATION_VIOLATION (even for firmAdmin)
    expect(() => buildProjectScopedFilter(adminScope, { firmId: FIRM_B })).toThrow(
      expect.objectContaining({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      }),
    );
    expect(() => buildProjectScopedFilter(userScope, { firm_id: FIRM_B })).toThrow(
      expect.objectContaining({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      }),
    );
  });

  it('prepends aggregation $match stage, validates scope assertions, intersects requested IDs, and post-filters records/export rows', async () => {
    const adminScope = await resolveAssignedProjectScope(
      { listActiveProjectIdsForUser: async () => [] },
      makeCtx(ADMIN_A, 'firmAdmin'),
    );
    const userScope = await resolveAssignedProjectScope(
      { listActiveProjectIdsForUser: async () => [P1, P2] },
      makeCtx(ASSOC_A, 'user'),
    );

    // Aggregation stage [0]
    const basePipeline = [{ $group: { _id: '$projectId', total: { $sum: 1 } } }];
    expect(prependProjectScopedAggregationMatch(adminScope, basePipeline)).toEqual(basePipeline);
    expect(prependProjectScopedAggregationMatch(userScope, basePipeline)).toEqual([
      { $match: { projectId: { $in: [new Types.ObjectId(P1), new Types.ObjectId(P2)] } } },
      ...basePipeline,
    ]);

    // isProjectIdInScope & assertProjectInScope
    expect(isProjectIdInScope(adminScope, P3)).toBe(true);
    expect(isProjectIdInScope(adminScope, 'bad')).toBe(false);
    expect(isProjectIdInScope(userScope, P1.toUpperCase())).toBe(true);
    expect(isProjectIdInScope(userScope, P3)).toBe(false);
    expect(isProjectIdInScope(userScope, null)).toBe(false);

    expect(() => assertProjectInScope(userScope, P3)).toThrow(
      expect.objectContaining({ statusCode: 404, code: ERROR_CODES.NOT_FOUND }),
    );
    expect(() => assertProjectInScope(userScope, P3, { notFoundBehavior: 'forbidden' })).toThrow(
      expect.objectContaining({ statusCode: 403, code: ERROR_CODES.FORBIDDEN }),
    );

    // resolveScopedProjectFilterIds
    expect(resolveScopedProjectFilterIds(adminScope)).toBeNull();
    expect(resolveScopedProjectFilterIds(adminScope, [P3, P3])).toEqual([P3]);
    expect(resolveScopedProjectFilterIds(userScope)).toEqual([P1, P2]);
    expect(resolveScopedProjectFilterIds(userScope, [P1, P3])).toEqual([P1]);
    expect(resolveScopedProjectFilterIds(userScope, [P3])).toEqual([]);
    expect(() =>
      resolveScopedProjectFilterIds(userScope, [P1, P3], { rejectOutOfScope: true }),
    ).toThrow(expect.objectContaining({ statusCode: 404 }));
    expect(() =>
      resolveScopedProjectFilterIds(userScope, [P1, P3], {
        rejectOutOfScope: true,
        notFoundBehavior: 'forbidden',
      }),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
    expect(() => resolveScopedProjectFilterIds(userScope, ['not-hex'])).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );

    // Record & export post-filters
    const rows = [
      { id: 'r1', projectId: P1, fileNumber: 'FA-01' },
      { id: 'r2', projectId: P3, fileNumber: 'FA-03' },
      { id: 'r3', projectId: null as string | null, fileNumber: 'INTERNAL' },
    ];
    expect(filterRecordsByProjectScope(rows, adminScope, (r) => r.projectId)).toHaveLength(3);
    expect(filterRecordsByProjectScope(rows, userScope, (r) => r.projectId)).toEqual([rows[0]]);
    expect(
      filterRecordsByProjectScope(rows, userScope, (r) => r.projectId, {
        includeNullProject: true,
      }),
    ).toEqual([rows[0], rows[2]]);
    expect(filterExportRowsByProjectScope(rows, userScope)).toEqual([rows[0]]);
    expect(filterExportRowsByProjectScope(rows, userScope, 'projectId')).toEqual([rows[0]]);
  });
});
