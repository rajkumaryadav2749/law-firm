import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type PlatformAdminAuthorityRecord,
  type PlatformAdminAuthorityVerifier,
  requireActivePlatformAdmin,
  requirePlatformPermission,
} from '@/middlewares/platformAuthority.js';
import { createDefaultPlatformPermissions } from '@/models/platform/platformAdmin.model.js';
import { AppError } from '@/utils/appError.js';
import { buildPlatformContextFromAuth, buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const ADMIN_ID = '65f200000000000000000901';
const FIRM_ID = '65f200000000000000000001';
const USER_ID = '65f200000000000000000101';
const ROLE_ID = '65f200000000000000000010';
const SESSION_ID = '65f200000000000000000777';

const platformAuth = {
  actorType: 'platformAdmin' as const,
  actorId: ADMIN_ID,
  sessionId: SESSION_ID,
  firmId: null,
  authzVersion: 2,
  mustResetPassword: false,
};

const platformCtx = buildPlatformContextFromAuth(platformAuth, {
  requestId: 'req-plat-1',
  correlationId: 'corr-plat-1',
});

function invokeMiddleware(
  mw: ReturnType<typeof requirePlatformPermission>,
  req: Partial<Request>,
): Promise<{ error: unknown; req: Partial<Request> }> {
  return new Promise((resolve) => {
    const next = (err?: unknown) => {
      resolve({ error: err, req });
    };
    void mw(req as Request, {} as Response, next);
  });
}

function makeVerifier(record: PlatformAdminAuthorityRecord | null): PlatformAdminAuthorityVerifier {
  return vi.fn(async () => record);
}

describe('platformAuthority middleware (requirePlatformPermission)', () => {
  it('rejects unauthenticated callers (401) and firm user callers (403) without invoking verifier', async () => {
    const verifier = makeVerifier(null);
    const guard = requirePlatformPermission('managePlatformAdmins', { verifier });

    const unauthed = await invokeMiddleware(guard, {});
    expect(unauthed.error).toBeInstanceOf(AppError);
    expect((unauthed.error as AppError).statusCode).toBe(401);
    expect((unauthed.error as AppError).code).toBe(ERROR_CODES.UNAUTHORIZED);

    for (const userType of ['firmAdmin', 'user', 'staff'] as const) {
      const firmAuth = {
        actorType: 'firmUser' as const,
        actorId: USER_ID,
        sessionId: SESSION_ID,
        firmId: FIRM_ID,
        firmCode: 'FA',
        userType,
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      };
      const tenant = buildTenantContextFromAuth(firmAuth, {
        requestId: 'req-f',
        correlationId: 'corr-f',
      });
      const res = await invokeMiddleware(guard, { auth: firmAuth, tenant });
      expect(res.error).toBeInstanceOf(AppError);
      expect((res.error as AppError).statusCode).toBe(403);
      expect((res.error as AppError).code).toBe(ERROR_CODES.FORBIDDEN);
    }

    const missingPlatformCtx = await invokeMiddleware(guard, { auth: platformAuth });
    expect((missingPlatformCtx.error as AppError).statusCode).toBe(403);

    expect(verifier).not.toHaveBeenCalled();
  });

  it('rejects missing, inactive/locked, stale authzVersion, and insufficient permissions fail-closed', async () => {
    const cases: Array<{
      name: string;
      record: PlatformAdminAuthorityRecord | null;
      required: 'managePlatformAdmins' | readonly ['manageFirms', 'viewPlatformAudit'];
      expectedStatus: number;
      expectedCode: string;
    }> = [
      {
        name: 'missing admin record',
        record: null,
        required: 'managePlatformAdmins',
        expectedStatus: 401,
        expectedCode: ERROR_CODES.UNAUTHORIZED,
      },
      {
        name: 'inactive admin',
        record: {
          id: ADMIN_ID,
          status: 'inactive',
          authzVersion: 2,
          platformPermissions: createDefaultPlatformPermissions({ managePlatformAdmins: true }),
        },
        required: 'managePlatformAdmins',
        expectedStatus: 401,
        expectedCode: ERROR_CODES.ACCOUNT_INACTIVE,
      },
      {
        name: 'locked admin',
        record: {
          id: ADMIN_ID,
          status: 'locked',
          authzVersion: 2,
          platformPermissions: createDefaultPlatformPermissions({ managePlatformAdmins: true }),
        },
        required: 'managePlatformAdmins',
        expectedStatus: 401,
        expectedCode: ERROR_CODES.ACCOUNT_INACTIVE,
      },
      {
        name: 'stale authzVersion',
        record: {
          id: ADMIN_ID,
          status: 'active',
          authzVersion: 3,
          platformPermissions: createDefaultPlatformPermissions({ managePlatformAdmins: true }),
        },
        required: 'managePlatformAdmins',
        expectedStatus: 401,
        expectedCode: ERROR_CODES.UNAUTHORIZED,
      },
      {
        name: 'missing single required permission',
        record: {
          id: ADMIN_ID,
          status: 'active',
          authzVersion: 2,
          platformPermissions: createDefaultPlatformPermissions({ viewPlatformHealth: true }),
        },
        required: 'managePlatformAdmins',
        expectedStatus: 403,
        expectedCode: ERROR_CODES.FORBIDDEN,
      },
      {
        name: 'missing one of multiple required permissions',
        record: {
          id: ADMIN_ID,
          status: 'active',
          authzVersion: 2,
          platformPermissions: createDefaultPlatformPermissions({ manageFirms: true }),
        },
        required: ['manageFirms', 'viewPlatformAudit'],
        expectedStatus: 403,
        expectedCode: ERROR_CODES.FORBIDDEN,
      },
    ];

    for (const c of cases) {
      const guard = requirePlatformPermission(c.required, { verifier: makeVerifier(c.record) });
      const res = await invokeMiddleware(guard, {
        auth: platformAuth,
        platformContext: platformCtx,
      });
      expect(res.error, c.name).toBeInstanceOf(AppError);
      expect((res.error as AppError).statusCode, c.name).toBe(c.expectedStatus);
      expect((res.error as AppError).code, c.name).toBe(c.expectedCode);
      expect(res.req.tenant).toBeUndefined();
    }
  });

  it('allows active platformAdmin with required permission(s) and attaches frozen snapshot with no tenant context', async () => {
    const verifier = makeVerifier({
      id: ADMIN_ID,
      status: 'active',
      authzVersion: 2,
      platformPermissions: createDefaultPlatformPermissions({
        manageFirms: true,
        managePlatformAdmins: true,
        viewPlatformAudit: true,
      }),
    });

    const res = await invokeMiddleware(
      requirePlatformPermission(['manageFirms', 'viewPlatformAudit'], { verifier }),
      {
        auth: platformAuth,
        platformContext: platformCtx,
      },
    );
    expect(res.error).toBeUndefined();
    expect(res.req.tenant).toBeUndefined();
    expect(res.req.platformContext?.firmId).toBeNull();
    expect(Object.isFrozen(res.req.platformPermissions)).toBe(true);
    expect(res.req.platformPermissions?.manageFirms).toBe(true);
    expect(res.req.platformPermissions?.mergeSharedRecords).toBe(false);

    // Active-only check permits least-privilege admin on /me
    const selfVerifier = makeVerifier({
      id: ADMIN_ID,
      status: 'active',
      authzVersion: 2,
      platformPermissions: createDefaultPlatformPermissions(),
    });
    const selfRes = await invokeMiddleware(requireActivePlatformAdmin({ verifier: selfVerifier }), {
      auth: platformAuth,
      platformContext: platformCtx,
    });
    expect(selfRes.error).toBeUndefined();
    expect(selfRes.req.platformPermissions?.managePlatformAdmins).toBe(false);
  });
});
