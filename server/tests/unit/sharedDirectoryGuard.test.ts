import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import {
  assertCaseRelatedLinkVisible,
  assertSharedCaseVisible,
  assertSharedClientVisible,
  assertSharedDirectoryReadCollection,
  buildCaseSearchAliasesFirstStageMatch,
  buildGlobalReferenceReadFilter,
  buildSharedCaseVisibilityFilter,
  buildSharedClientVisibilityFilter,
  filterVisibleCaseRelatedLinks,
  isSharedCaseVisibleToFirm,
  isSharedClientVisibleToFirm,
  resolveSharedReadContext,
  SHARED_CASE_PUBLIC_PROJECTION,
  SHARED_CLIENT_PUBLIC_PROJECTION,
  SHARED_DIRECTORY_READ_COLLECTIONS,
  toSharedCasePublicDto,
  toSharedClientPublicDto,
} from '@/utils/sharedDirectoryGuard.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const FIRM_C_ID = '65f000000000000000000003';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';
const CASE_PUBLIC_ID = '65f00000000000000000ca01';
const CASE_RESTRICTED_A_ID = '65f00000000000000000ca02';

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

const firmCCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_B_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_C_ID,
    firmCode: 'FC',
    userType: 'user',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-c', correlationId: 'corr-c' },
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

function expectForbiddenTenant(fn: () => unknown): void {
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

function expectNeutralNotFound(fn: () => unknown): void {
  try {
    fn();
    expect.unreachable('Expected neutral 404 NOT_FOUND');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).statusCode).toBe(404);
    expect((err as AppError).code).toBe(ERROR_CODES.NOT_FOUND);
    expect((err as AppError).message).toBe('Resource not found');
  }
}

describe('sharedDirectoryGuard visibility, allowlists, and DTO sanitizers', () => {
  it('enforces the exact 5-collection global-read allowlist and rejects private/secret/unknown collections', () => {
    expect(SHARED_DIRECTORY_READ_COLLECTIONS).toEqual([
      COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
      COLLECTIONS.SHARED_CLIENTS,
      COLLECTIONS.SHARED_CASES,
      COLLECTIONS.CASE_SEARCH_ALIASES,
      COLLECTIONS.CASE_RELATED_LINKS,
    ]);

    for (const allowed of SHARED_DIRECTORY_READ_COLLECTIONS) {
      expect(assertSharedDirectoryReadCollection(allowed).scope).toBe('global');
    }

    for (const rejected of [
      COLLECTIONS.PROJECTS,
      COLLECTIONS.CLIENT_PROFILES,
      COLLECTIONS.INVOICES,
      COLLECTIONS.PLATFORM_ADMINS,
      COLLECTIONS.LOGIN_SESSIONS,
      COLLECTIONS.PLATFORM_FIRMS,
      COLLECTIONS.SHARED_CHANGE_REQUESTS,
      COLLECTIONS.SHARED_MERGE_HISTORY,
      COLLECTIONS.AUDIT_EVENTS,
      'unknown_collection',
    ]) {
      expectForbiddenTenant(() => assertSharedDirectoryReadCollection(rejected));
    }
  });

  it('enforces shared_clients sharingConsent visibility (TEN-003, TEN-004) and neutral 404', () => {
    const publicClient = {
      sharingConsent: true,
      status: 'active',
    };
    const privateClientA = {
      sharingConsent: false,
      privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID),
      status: 'active',
    };
    const archivedPrivateA = {
      sharingConsent: false,
      privateOwnerFirmId: FIRM_A_ID,
      status: 'archived',
    };

    expect(buildSharedClientVisibilityFilter(firmACtx, 'globalSearch')).toEqual({
      sharingConsent: true,
      status: 'active',
    });
    expect(buildSharedClientVisibilityFilter(firmACtx, 'firmAccessible')).toEqual({
      status: 'active',
      $or: [
        { sharingConsent: true },
        { sharingConsent: false, privateOwnerFirmId: new Types.ObjectId(FIRM_A_ID) },
      ],
    });

    expect(isSharedClientVisibleToFirm(publicClient, FIRM_A_ID)).toBe(true);
    expect(isSharedClientVisibleToFirm(publicClient, FIRM_B_ID)).toBe(true);
    expect(isSharedClientVisibleToFirm(privateClientA, FIRM_A_ID)).toBe(true);
    expect(isSharedClientVisibleToFirm(privateClientA, FIRM_B_ID)).toBe(false);
    expect(isSharedClientVisibleToFirm(archivedPrivateA, FIRM_A_ID)).toBe(false);
    expect(isSharedClientVisibleToFirm(archivedPrivateA, FIRM_A_ID, { allowNonActive: true })).toBe(
      true,
    );
    expect(isSharedClientVisibleToFirm({ status: 'active' }, FIRM_A_ID)).toBe(false);
    expect(isSharedClientVisibleToFirm(null, FIRM_A_ID)).toBe(false);

    runWithTenantContext(firmACtx, () => {
      expect(() => assertSharedClientVisible(privateClientA)).not.toThrow();
    });
    runWithTenantContext(firmBCtx, () => {
      expect(() => assertSharedClientVisible(publicClient)).not.toThrow();
      expectNeutralNotFound(() => assertSharedClientVisible(privateClientA));
      expectNeutralNotFound(() => assertSharedClientVisible(null));
    });
  });

  it('enforces shared_cases isRestricted rules (TEN-005, TEN-006) and exact case_search_aliases first-stage $match (CASE-04)', () => {
    const publicCase = {
      isRestricted: false,
      status: 'active',
    };
    const restrictedCaseA = {
      isRestricted: true,
      creatorFirmId: new Types.ObjectId(FIRM_A_ID),
      authorizedFirmIds: [new Types.ObjectId(FIRM_C_ID)],
      status: 'active',
    };

    expect(buildSharedCaseVisibilityFilter(firmACtx, 'globalSearch')).toEqual({
      isRestricted: false,
      status: 'active',
    });
    expect(buildSharedCaseVisibilityFilter(firmACtx, 'firmAccessible')).toEqual({
      status: 'active',
      $or: [
        { isRestricted: false },
        { isRestricted: true, creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
        { isRestricted: true, authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
      ],
    });

    expect(buildCaseSearchAliasesFirstStageMatch(firmACtx)).toEqual({
      $or: [
        { isRestricted: false },
        { creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
        { authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
      ],
    });
    expect(buildCaseSearchAliasesFirstStageMatch(firmACtx, { mode: 'globalSearch' })).toEqual({
      isRestricted: false,
    });
    expect(buildCaseSearchAliasesFirstStageMatch(firmACtx, { includeActiveStatus: true })).toEqual({
      $or: [
        { isRestricted: false },
        { creatorFirmId: new Types.ObjectId(FIRM_A_ID) },
        { authorizedFirmIds: new Types.ObjectId(FIRM_A_ID) },
      ],
      status: 'active',
    });

    expect(isSharedCaseVisibleToFirm(publicCase, FIRM_B_ID)).toBe(true);
    expect(isSharedCaseVisibleToFirm(restrictedCaseA, FIRM_A_ID)).toBe(true);
    expect(isSharedCaseVisibleToFirm(restrictedCaseA, FIRM_C_ID)).toBe(true);
    expect(isSharedCaseVisibleToFirm(restrictedCaseA, FIRM_B_ID)).toBe(false);
    expect(isSharedCaseVisibleToFirm({ status: 'active' }, FIRM_A_ID)).toBe(false);

    runWithTenantContext(firmACtx, () => {
      expect(() => assertSharedCaseVisible(restrictedCaseA)).not.toThrow();
    });
    runWithTenantContext(firmCCtx, () => {
      expect(() => assertSharedCaseVisible(restrictedCaseA)).not.toThrow();
    });
    runWithTenantContext(firmBCtx, () => {
      expectNeutralNotFound(() => assertSharedCaseVisible(restrictedCaseA));
      expectNeutralNotFound(() => assertSharedCaseVisible(null));
    });
  });

  it('verifies BOTH endpoint cases on case_related_links (CASE-05)', () => {
    const endpointCases = new Map([
      [CASE_PUBLIC_ID, { isRestricted: false, status: 'active' }],
      [
        CASE_RESTRICTED_A_ID,
        {
          isRestricted: true,
          creatorFirmId: new Types.ObjectId(FIRM_A_ID),
          authorizedFirmIds: [new Types.ObjectId(FIRM_C_ID)],
          status: 'active',
        },
      ],
    ]);

    const publicToPublic = {
      fromSharedCaseId: CASE_PUBLIC_ID,
      toSharedCaseId: CASE_PUBLIC_ID,
      linkType: 'connected',
    };
    const publicToRestricted = {
      fromSharedCaseId: CASE_PUBLIC_ID,
      toSharedCaseId: CASE_RESTRICTED_A_ID,
      linkType: 'appealOf',
    };
    const missingEndpoint = {
      fromSharedCaseId: CASE_PUBLIC_ID,
      toSharedCaseId: '65f00000000000000000ca99',
      linkType: 'tagged',
    };

    runWithTenantContext(firmACtx, () => {
      expect(() => assertCaseRelatedLinkVisible(publicToRestricted, endpointCases)).not.toThrow();
      expect(
        filterVisibleCaseRelatedLinks(
          [publicToPublic, publicToRestricted, missingEndpoint],
          endpointCases,
        ),
      ).toEqual([publicToPublic, publicToRestricted]);
    });

    runWithTenantContext(firmBCtx, () => {
      expectNeutralNotFound(() => assertCaseRelatedLinkVisible(publicToRestricted, endpointCases));
      expectNeutralNotFound(() => assertCaseRelatedLinkVisible(missingEndpoint, endpointCases));
      expect(
        filterVisibleCaseRelatedLinks(
          [publicToPublic, publicToRestricted, missingEndpoint],
          endpointCases,
        ),
      ).toEqual([publicToPublic]);
    });

    runWithTenantContext(firmCCtx, () => {
      expect(() => assertCaseRelatedLinkVisible(publicToRestricted, endpointCases)).not.toThrow();
    });
  });

  it('strips all private and cross-firm fields in DTO sanitizers and public projections', () => {
    expect(SHARED_CLIENT_PUBLIC_PROJECTION.privateOwnerFirmId).toBeUndefined();
    expect(SHARED_CLIENT_PUBLIC_PROJECTION.gstin).toBeUndefined();
    expect(SHARED_CASE_PUBLIC_PROJECTION.creatorFirmId).toBeUndefined();
    expect(SHARED_CASE_PUBLIC_PROJECTION.authorizedFirmIds).toBeUndefined();
    expect(SHARED_CASE_PUBLIC_PROJECTION.internalSynopsis).toBeUndefined();

    const sanitizedClient = toSharedClientPublicDto({
      _id: new Types.ObjectId('65f00000000000000000c101'),
      sharedClientCode: 'SC-0001',
      clientType: 'corporate',
      clientName: 'Acme Corp',
      sharingConsent: true,
      status: 'active',
      privateOwnerFirmId: FIRM_A_ID,
      createdByFirmId: FIRM_A_ID,
      createdByUserId: USER_A_ID,
      firmId: FIRM_A_ID,
      clientProfiles: [{ internalClientCode: 'FA-CL-001' }],
      client_profiles: [],
      gstin: '27AAAAA0000A1Z5',
      pan: 'AAAAA0000A',
      billingNameOverride: 'Secret Billing',
      billingAddressOverride: 'Secret Addr',
      contactOverrides: { phone: '9999999999' },
      projects: ['proj1'],
      invoices: ['inv1'],
      payments: ['pay1'],
      notes: 'Private note',
    });

    expect(Object.keys(sanitizedClient).sort()).toEqual([
      '_id',
      'clientName',
      'clientType',
      'sharedClientCode',
      'sharingConsent',
      'status',
    ]);

    const sanitizedCase = toSharedCasePublicDto({
      _id: new Types.ObjectId(CASE_PUBLIC_ID),
      sharedCaseCode: 'SCA-0001',
      causeTitle: 'A vs B',
      isRestricted: true,
      status: 'active',
      creatorFirmId: FIRM_A_ID,
      authorizedFirmIds: [FIRM_C_ID],
      firmId: FIRM_A_ID,
      projects: ['proj1'],
      fileNumber: 'FA/2026-27/001',
      projectStatus: 'active',
      internalSynopsis: 'Privileged strategy',
      billingNotes: 'Fee note',
      project_related_links: ['link1'],
      counsel_profiles: ['counsel1'],
      invoices: ['inv1'],
      client_profiles: ['cp1'],
    });

    expect(Object.keys(sanitizedCase).sort()).toEqual([
      '_id',
      'causeTitle',
      'isRestricted',
      'sharedCaseCode',
      'status',
    ]);
  });

  it('enforces Hold H-05 safe PlatformContext baseline and global reference read guard', () => {
    // Missing context fails closed
    expectForbiddenTenant(() => resolveSharedReadContext());

    // Firm caller cannot request platformRead or platform override flags
    runWithTenantContext(firmACtx, () => {
      expectForbiddenTenant(() => resolveSharedReadContext({ platformRead: true }));
      expectForbiddenTenant(() => resolveSharedReadContext({ allowRestrictedForPlatform: true }));
      expectForbiddenTenant(() => resolveSharedReadContext({ includeNonActiveForPlatform: true }));
      expectForbiddenTenant(() =>
        buildSharedCaseVisibilityFilter(firmACtx, 'firmAccessible', {
          allowRestrictedForPlatform: true,
        }),
      );
      expectForbiddenTenant(() =>
        buildSharedClientVisibilityFilter(firmACtx, 'firmAccessible', {
          includeNonActiveForPlatform: true,
        }),
      );

      expect(buildGlobalReferenceReadFilter({ masterType: 'forum' })).toEqual({
        masterType: 'forum',
        status: 'active',
      });
      expect(buildGlobalReferenceReadFilter({ status: 'inactive' })).toEqual({
        $and: [{ status: 'active' }, { status: 'inactive' }],
      });
      expectForbiddenTenant(() => buildGlobalReferenceReadFilter({ firmId: FIRM_B_ID }));
      expectForbiddenTenant(() =>
        buildGlobalReferenceReadFilter({}, { includeInactive: true, platformRead: false }),
      );
    });

    // PlatformContext defaults fail-closed on isRestricted (Hold H-05)
    runWithPlatformContext(platformCtx, () => {
      expectForbiddenTenant(() => resolveSharedReadContext());
      expectForbiddenTenant(() =>
        resolveSharedReadContext({ platformRead: true, context: firmACtx }),
      );

      const defaultPlat = resolveSharedReadContext({ platformRead: true });
      expect(defaultPlat.allowRestrictedForPlatform).toBe(false);
      expect(buildSharedCaseVisibilityFilter(platformCtx, 'firmAccessible')).toEqual({
        isRestricted: false,
        status: 'active',
      });
      expect(buildCaseSearchAliasesFirstStageMatch(platformCtx)).toEqual({
        isRestricted: false,
      });
      expect(
        buildSharedCaseVisibilityFilter(platformCtx, 'firmAccessible', {
          allowRestrictedForPlatform: true,
        }),
      ).toEqual({ status: 'active' });
      // Even with override, globalSearch excludes isRestricted: true
      expect(
        buildSharedCaseVisibilityFilter(platformCtx, 'globalSearch', {
          allowRestrictedForPlatform: true,
        }),
      ).toEqual({ isRestricted: false, status: 'active' });

      expect(
        buildGlobalReferenceReadFilter(
          { masterType: 'judge' },
          { includeInactive: true, platformRead: true },
        ),
      ).toEqual({ masterType: 'judge' });
    });
  });
});
