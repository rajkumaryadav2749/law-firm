import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  APPROVED_PLATFORM_ADMIN_ACTIONS,
  type ApprovedPlatformAdminAction,
  assertPlatformContextIsolated,
  isApprovedPlatformAdminAction,
  requireApprovedPlatformAction,
} from '@/middlewares/platformActionGuard.js';
import type { PlatformAdminAuthorityVerifier } from '@/middlewares/platformAuthority.js';
import { createDefaultPlatformPermissions } from '@/models/platform/platformAdmin.model.js';
import { AppError } from '@/utils/appError.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const ADMIN_ID = '65f600000000000000000901';
const FIRM_ID = '65f600000000000000000001';
const USER_ID = '65f600000000000000000101';
const ROLE_ID = '65f600000000000000000010';
const SESSION_ID = '65f600000000000000000777';

const platformCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-p1', correlationId: 'corr-p1' },
);

const firmCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_ID,
    firmCode: 'FA',
    userType: 'firmAdmin',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-f1', correlationId: 'corr-f1' },
);

function makePlatformRequest(overrides: Partial<Request> = {}): Request {
  return {
    auth: {
      actorType: 'platformAdmin',
      actorId: ADMIN_ID,
      sessionId: SESSION_ID,
      firmId: null,
      authzVersion: 1,
      mustResetPassword: false,
    },
    platformContext: platformCtx,
    tenant: undefined,
    ...overrides,
  } as unknown as Request;
}

function invokeMiddleware(
  handler: ReturnType<typeof requireApprovedPlatformAction>,
  req: Request,
): Promise<unknown> {
  return new Promise((resolve) => {
    handler(req, {} as Response, (err?: unknown) => resolve(err));
  });
}

describe('platformActionGuard & non-inheritance context invariants', () => {
  it('validates the 16-key APPROVED_PLATFORM_ADMIN_ACTIONS registry and rejects unapproved actions fail-closed', () => {
    const keys = Object.keys(APPROVED_PLATFORM_ADMIN_ACTIONS);
    expect(keys).toHaveLength(16);
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.admin.readSelf']).toBeNull();
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.admin.create']).toBe('managePlatformAdmins');
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.firm.create']).toBe('manageFirms');
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.firm.archive']).toBe('manageFirms');
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.firm.auditRead']).toBe('manageFirms');
    expect(APPROVED_PLATFORM_ADMIN_ACTIONS['platform.firm.provisionAdmin']).toBe('manageFirms');

    expect(isApprovedPlatformAdminAction('platform.firm.suspend')).toBe(true);
    expect(isApprovedPlatformAdminAction('platform.firm.delete')).toBe(false);
    expect(isApprovedPlatformAdminAction('toString')).toBe(false);
    expect(isApprovedPlatformAdminAction('__proto__')).toBe(false);

    expect(() =>
      requireApprovedPlatformAction('platform.firm.hardDelete' as ApprovedPlatformAdminAction),
    ).toThrow(AppError);

    try {
      requireApprovedPlatformAction('platform.firm.hardDelete' as ApprovedPlatformAdminAction);
      expect.unreachable('Expected unapproved action error');
    } catch (err) {
      expect((err as AppError).statusCode).toBe(403);
      expect((err as AppError).code).toBe(ERROR_CODES.FORBIDDEN);
    }
  });

  it('blocks nested runWithTenantContext inside PlatformContext and runWithPlatformContext inside TenantContext', () => {
    runWithPlatformContext(platformCtx, () => {
      try {
        runWithTenantContext(firmCtx, () => 'should-never-run');
        expect.unreachable('Expected non-inheritance error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(403);
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      }
    });

    runWithTenantContext(firmCtx, () => {
      try {
        runWithPlatformContext(platformCtx, () => 'should-never-run');
        expect.unreachable('Expected escalation block');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(403);
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      }
    });
  });

  it('rejects any leaked req.tenant, non-null firmId, or firm AsyncLocalStorage context via assertPlatformContextIsolated', () => {
    // Clean isolated platform context passes
    runWithPlatformContext(platformCtx, () => {
      expect(() => assertPlatformContextIsolated(makePlatformRequest())).not.toThrow();
    });

    // Missing AsyncLocalStorage context fails closed
    expect(() => assertPlatformContextIsolated(makePlatformRequest())).toThrow(
      expect.objectContaining({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION }),
    );

    // Leaked req.tenant inside platform ALS fails closed
    runWithPlatformContext(platformCtx, () => {
      expect(() => assertPlatformContextIsolated(makePlatformRequest({ tenant: firmCtx }))).toThrow(
        expect.objectContaining({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION }),
      );

      expect(() =>
        assertPlatformContextIsolated(
          makePlatformRequest({
            auth: {
              actorType: 'platformAdmin',
              actorId: ADMIN_ID,
              sessionId: SESSION_ID,
              firmId: FIRM_ID as unknown as null,
              authzVersion: 1,
              mustResetPassword: false,
            },
          }),
        ),
      ).toThrow(
        expect.objectContaining({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION }),
      );

      expect(() =>
        assertPlatformContextIsolated(makePlatformRequest({ platformContext: undefined })),
      ).toThrow(
        expect.objectContaining({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION }),
      );
    });

    // Active firm ALS fails closed even when req fields look like platformAdmin
    runWithTenantContext(firmCtx, () => {
      expect(() => assertPlatformContextIsolated(makePlatformRequest())).toThrow(
        expect.objectContaining({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION }),
      );
    });
  });

  it('allows least-privilege active admin on readSelf while denying firm/admin mutation actions (403)', async () => {
    const leastPrivVerifier: PlatformAdminAuthorityVerifier = vi.fn(async (id: string) => ({
      id,
      status: 'active' as const,
      authzVersion: 1,
      platformPermissions: createDefaultPlatformPermissions(),
    }));

    const readSelfHandler = requireApprovedPlatformAction(
      'platform.admin.readSelf',
      leastPrivVerifier,
    );
    const createFirmHandler = requireApprovedPlatformAction(
      'platform.firm.create',
      leastPrivVerifier,
    );
    const createAdminHandler = requireApprovedPlatformAction(
      'platform.admin.create',
      leastPrivVerifier,
    );

    await runWithPlatformContext(platformCtx, async () => {
      const reqSelf = makePlatformRequest();
      const selfErr = await invokeMiddleware(readSelfHandler, reqSelf);
      expect(selfErr).toBeUndefined();
      expect(reqSelf.platformAction).toBe('platform.admin.readSelf');
      expect(reqSelf.tenant).toBeUndefined();

      const reqFirm = makePlatformRequest();
      const firmErr = await invokeMiddleware(createFirmHandler, reqFirm);
      expect(firmErr).toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });
      expect(reqFirm.platformAction).toBeUndefined();

      const reqAdmin = makePlatformRequest();
      const adminErr = await invokeMiddleware(createAdminHandler, reqAdmin);
      expect(adminErr).toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });
      expect(reqAdmin.platformAction).toBeUndefined();
    });
  });
});
