import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  isActionApplicable,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionMatrix,
  STARTER_ROLE_TEMPLATE_PRESETS,
} from '@/constants/permissions.js';
import {
  createPermissionEvaluationService,
  type PermissionEvaluationStore,
  type PermissionRoleTemplateRecord,
  type PermissionUserAuthzRecord,
} from '@/services/permissionEvaluation.service.js';
import { AppError } from '@/utils/appError.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A = '65fd00000000000000000001';
const FIRM_B = '65fd00000000000000000002';
const ADMIN_A1 = '65fd00000000000000000101';
const ADMIN_A2 = '65fd00000000000000000102';
const SENIOR_A = '65fd00000000000000000103';
const ACCT_A = '65fd00000000000000000104';
const CLERK_A = '65fd00000000000000000105';
const OTHER_USER = '65fd00000000000000000199';
const PROJ_1 = '65fd00000000000000000501';
const PROJ_2 = '65fd00000000000000000502';

function presetByKey(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function makeCtx(params: {
  firmId?: string;
  actorId: string;
  userType: 'firmAdmin' | 'user' | 'staff';
  roleTemplateId: string;
  authzVersion?: number;
}) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      firmId: params.firmId ?? FIRM_A,
      firmCode: 'FA',
      actorId: params.actorId,
      sessionId: '65fd00000000000000000901',
      userType: params.userType,
      roleTemplateId: params.roleTemplateId,
      authzVersion: params.authzVersion ?? 1,
      mustResetPassword: false,
    },
    { requestId: 'req-eval-1', correlationId: 'cor-eval-1', source: 'httpSession' },
  );
}

function buildMatrixAllTrueTampered(): PermissionMatrix {
  const matrix = {} as PermissionMatrix;
  for (const mod of PERMISSION_MODULES) {
    matrix[mod] = {
      VIEW: true,
      ADD: true,
      EDIT: true,
      DELETE: true,
      APPROVE: true,
      EXPORT: true,
    };
  }
  return matrix;
}

function buildTestStore(overrides?: {
  firmStatus?: 'pending' | 'active' | 'suspended' | 'archived' | null;
  users?: Map<string, PermissionUserAuthzRecord>;
  templates?: Map<string, PermissionRoleTemplateRecord>;
  isProjectAssigned?: PermissionEvaluationStore['isProjectAssigned'];
}) {
  const tplFirmAdminId = '65fd00000000000000000801';
  const tplSeniorId = '65fd00000000000000000802';
  const tplAcctId = '65fd00000000000000000803';
  const tplClerkId = '65fd00000000000000000804';

  const templates =
    overrides?.templates ??
    new Map<string, PermissionRoleTemplateRecord>([
      [
        tplFirmAdminId,
        {
          id: tplFirmAdminId,
          firmId: FIRM_A,
          name: 'Firm Admin',
          isActive: true,
          permissions: structuredClone(presetByKey('firmAdmin').permissions),
          fieldVisibilityDefaults: { ...presetByKey('firmAdmin').fieldVisibilityDefaults },
        },
      ],
      [
        tplSeniorId,
        {
          id: tplSeniorId,
          firmId: FIRM_A,
          name: 'Senior Associate',
          isActive: true,
          permissions: structuredClone(presetByKey('seniorAssociate').permissions),
          fieldVisibilityDefaults: { ...presetByKey('seniorAssociate').fieldVisibilityDefaults },
        },
      ],
      [
        tplAcctId,
        {
          id: tplAcctId,
          firmId: FIRM_A,
          name: 'Accountant',
          isActive: true,
          permissions: structuredClone(presetByKey('accountant').permissions),
          fieldVisibilityDefaults: { ...presetByKey('accountant').fieldVisibilityDefaults },
        },
      ],
      [
        tplClerkId,
        {
          id: tplClerkId,
          firmId: FIRM_A,
          name: 'Court Clerk',
          isActive: true,
          permissions: structuredClone(presetByKey('courtClerk').permissions),
          fieldVisibilityDefaults: { ...presetByKey('courtClerk').fieldVisibilityDefaults },
        },
      ],
    ]);

  const users =
    overrides?.users ??
    new Map<string, PermissionUserAuthzRecord>([
      [
        ADMIN_A1,
        {
          id: ADMIN_A1,
          firmId: FIRM_A,
          userType: 'firmAdmin',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: tplFirmAdminId,
          permissionOverrides: {},
          assignedProjectIdsCache: [],
        },
      ],
      [
        ADMIN_A2,
        {
          id: ADMIN_A2,
          firmId: FIRM_A,
          userType: 'firmAdmin',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: tplFirmAdminId,
          permissionOverrides: {},
          assignedProjectIdsCache: [],
        },
      ],
      [
        SENIOR_A,
        {
          id: SENIOR_A,
          firmId: FIRM_A,
          userType: 'user',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: tplSeniorId,
          permissionOverrides: {},
          assignedProjectIdsCache: [PROJ_1],
        },
      ],
      [
        ACCT_A,
        {
          id: ACCT_A,
          firmId: FIRM_A,
          userType: 'user',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: tplAcctId,
          permissionOverrides: {},
          assignedProjectIdsCache: [PROJ_1],
        },
      ],
      [
        CLERK_A,
        {
          id: CLERK_A,
          firmId: FIRM_A,
          userType: 'staff',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: tplClerkId,
          permissionOverrides: {},
          assignedProjectIdsCache: [PROJ_1],
        },
      ],
    ]);

  const store: PermissionEvaluationStore = {
    async findFirmStatus(firmId) {
      if (overrides?.firmStatus === null) return null;
      return firmId === FIRM_A
        ? { id: FIRM_A, status: overrides?.firmStatus ?? 'active' }
        : { id: firmId, status: 'active' };
    },
    async findUserAuthzRecord(firmId, userId) {
      const user = users.get(userId);
      return user && user.firmId === firmId ? { ...user } : null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      const tpl = templates.get(roleTemplateId);
      return tpl && tpl.firmId === firmId ? { ...tpl } : null;
    },
    ...(overrides?.isProjectAssigned ? { isProjectAssigned: overrides.isProjectAssigned } : {}),
  };

  return {
    store,
    users,
    templates,
    ids: { tplFirmAdminId, tplSeniorId, tplAcctId, tplClerkId },
    service: createPermissionEvaluationService(store),
  };
}

describe('permissionEvaluation.service — 9-step deterministic engine (017.4)', () => {
  it('evaluates all 96 cells (16x6) accurately across Firm Admin (incl. tampered N/A=true), Senior Associate, Accountant, and Court Clerk', async () => {
    const h = buildTestStore();
    // Tamper Firm Admin raw DB matrix so even all 16 N/A cells are `true` — engine MUST still hard-deny them
    h.templates.get(h.ids.tplFirmAdminId)!.permissions = buildMatrixAllTrueTampered();

    const actors = [
      {
        ctx: makeCtx({
          actorId: ADMIN_A1,
          userType: 'firmAdmin',
          roleTemplateId: h.ids.tplFirmAdminId,
        }),
        userType: 'firmAdmin' as const,
        preset: presetByKey('firmAdmin').permissions,
      },
      {
        ctx: makeCtx({ actorId: SENIOR_A, userType: 'user', roleTemplateId: h.ids.tplSeniorId }),
        userType: 'user' as const,
        preset: presetByKey('seniorAssociate').permissions,
      },
      {
        ctx: makeCtx({ actorId: ACCT_A, userType: 'user', roleTemplateId: h.ids.tplAcctId }),
        userType: 'user' as const,
        preset: presetByKey('accountant').permissions,
      },
      {
        ctx: makeCtx({ actorId: CLERK_A, userType: 'staff', roleTemplateId: h.ids.tplClerkId }),
        userType: 'staff' as const,
        preset: presetByKey('courtClerk').permissions,
      },
    ];

    let naCount = 0;
    let applicableCount = 0;

    for (const mod of PERMISSION_MODULES) {
      for (const action of PERMISSION_ACTIONS) {
        const applicable = isActionApplicable(mod, action);
        if (applicable) applicableCount += 1;
        else naCount += 1;

        for (const actor of actors) {
          const result = await h.service.evaluate({
            module: mod,
            action,
            explicitContext: actor.ctx,
          });

          if (!applicable) {
            expect(result.allowed).toBe(false);
            expect(result.errorCode).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
            expect(result.denyReason).toBe('ACTION_NOT_APPLICABLE');
            continue;
          }

          if (mod === 'USER_STAFF_MANAGEMENT' && actor.userType !== 'firmAdmin') {
            expect(result.allowed).toBe(false);
            expect(result.errorCode).toBe(ERROR_CODES.PANEL_CEILING_DENIED);
            continue;
          }

          if (mod === 'PAYMENT_PAY' && actor.userType === 'staff') {
            expect(result.allowed).toBe(false);
            expect(result.errorCode).toBe(ERROR_CODES.PANEL_CEILING_DENIED);
            continue;
          }

          const expectedAllowed = actor.preset[mod][action];
          expect(result.allowed).toBe(expectedAllowed);
          if (expectedAllowed) {
            expect(result.source).toBe('template');
          } else {
            expect(result.errorCode).toBe(ERROR_CODES.FORBIDDEN);
            expect(result.denyReason).toBe('PERMISSION_DENIED');
          }
        }
      }
    }

    expect(naCount).toBe(16);
    expect(applicableCount).toBe(80);
  });

  it('enforces Step 1 fail-closed checks (missing context, platform context, mismatch, inactive firm/user, stale authzVersion)', async () => {
    const h = buildTestStore();
    const adminCtx = makeCtx({
      actorId: ADMIN_A1,
      userType: 'firmAdmin',
      roleTemplateId: h.ids.tplFirmAdminId,
    });

    // Missing execution context
    const missingCtx = await h.service.evaluate({ module: 'CLIENT_MASTER', action: 'VIEW' });
    expect(missingCtx).toMatchObject({
      allowed: false,
      denyReason: 'UNAUTHENTICATED',
      errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      httpStatus: 403,
    });

    // PlatformContext active
    const platformCtx = buildPlatformContextFromAuth(
      {
        actorType: 'platformAdmin',
        actorId: '65fd00000000000000000701',
        sessionId: '65fd00000000000000000702',
        firmId: null,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-sa', correlationId: 'cor-sa' },
    );
    const fromPlatform = await runWithPlatformContext(platformCtx, () =>
      h.service.evaluate({ module: 'CLIENT_MASTER', action: 'VIEW', explicitContext: adminCtx }),
    );
    expect(fromPlatform).toMatchObject({
      allowed: false,
      denyReason: 'PLATFORM_CONTEXT_FORBIDDEN',
      errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      httpStatus: 403,
    });

    // Explicit firmId mismatch against active AsyncLocalStorage context
    const otherFirmCtx = makeCtx({
      firmId: FIRM_B,
      actorId: ADMIN_A1,
      userType: 'firmAdmin',
      roleTemplateId: h.ids.tplFirmAdminId,
    });
    const mismatch = await runWithTenantContext(adminCtx, () =>
      h.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: otherFirmCtx,
      }),
    );
    expect(mismatch).toMatchObject({
      allowed: false,
      denyReason: 'TENANT_MISMATCH',
      errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    // Suspended firm
    const suspended = buildTestStore({ firmStatus: 'suspended' });
    expect(
      await suspended.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: adminCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'FIRM_INACTIVE',
      errorCode: ERROR_CODES.FIRM_SUSPENDED,
      httpStatus: 403,
    });

    // Inactive user
    h.users.get(ADMIN_A1)!.status = 'inactive';
    expect(
      await h.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: adminCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'USER_INACTIVE',
      errorCode: ERROR_CODES.ACCOUNT_INACTIVE,
      httpStatus: 401,
    });

    // Stale authzVersion
    h.users.get(ADMIN_A1)!.status = 'active';
    h.users.get(ADMIN_A1)!.authzVersion = 2;
    expect(
      await h.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: adminCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'STALE_AUTHZ_VERSION',
      errorCode: ERROR_CODES.UNAUTHORIZED,
      httpStatus: 401,
    });
  });

  it('enforces Step 3 (RBAC-001), Step 5 (RBAC-002/005), Step 6 (tenant), Step 7 (TEN-007), and Step 8 (RBAC-007)', async () => {
    const isProjectAssigned = vi.fn(async (_f: string, _u: string, p: string) => p === PROJ_1);
    const h = buildTestStore({ isProjectAssigned });

    const clerkCtx = makeCtx({
      actorId: CLERK_A,
      userType: 'staff',
      roleTemplateId: h.ids.tplClerkId,
    });
    const seniorCtx = makeCtx({
      actorId: SENIOR_A,
      userType: 'user',
      roleTemplateId: h.ids.tplSeniorId,
    });
    const adminCtx = makeCtx({
      actorId: ADMIN_A1,
      userType: 'firmAdmin',
      roleTemplateId: h.ids.tplFirmAdminId,
    });

    // RBAC-002 & RBAC-005 overrides on clerk
    h.users.get(CLERK_A)!.permissionOverrides = {
      EXPENSES: { ADD: false }, // explicit deny wins over template true
      DRAFTING: { DELETE: true }, // explicit allow grants non-ceiling cell
      PAYMENT_PAY: { ADD: true }, // blocked by staff panel ceiling
    };
    expect(
      await h.service.evaluate({
        module: 'EXPENSES',
        action: 'ADD',
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({ allowed: false, errorCode: ERROR_CODES.FORBIDDEN });
    expect(
      await h.service.evaluate({
        module: 'DRAFTING',
        action: 'DELETE',
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({ allowed: true, source: 'userAllowOverride' });
    expect(
      await h.service.evaluate({
        module: 'PAYMENT_PAY',
        action: 'ADD',
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({ allowed: false, errorCode: ERROR_CODES.PANEL_CEILING_DENIED });

    // Step 6 record firmId mismatch
    expect(
      await h.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        record: { firmId: FIRM_B },
        explicitContext: adminCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'TENANT_MISMATCH',
      errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    // Step 7 assigned-project scope (TEN-007) via live hook
    expect(
      await h.service.evaluate({
        module: 'PROJECT_MASTER',
        action: 'VIEW',
        record: { projectId: PROJ_1 },
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({ allowed: true });
    expect(
      await h.service.evaluate({
        module: 'PROJECT_MASTER',
        action: 'VIEW',
        record: { projectId: PROJ_2 },
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'PROJECT_NOT_ASSIGNED',
      errorCode: ERROR_CODES.FORBIDDEN,
    });
    expect(
      await h.service.evaluate({
        module: 'PROJECT_MASTER',
        action: 'VIEW',
        requireAssignedProject: true,
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'PROJECT_NOT_ASSIGNED',
    });
    expect(
      await h.service.evaluate({
        module: 'PROJECT_MASTER',
        action: 'VIEW',
        record: { projectId: PROJ_2 },
        explicitContext: adminCtx,
      }),
    ).toMatchObject({ allowed: true });

    // Step 8 redactForActor helper
    const redacted = await h.service.redactForActor(
      { clientSynopsis: 'Public', internalSynopsis: 'Secret', pan: 'ABCDE1234F' },
      clerkCtx,
    );
    expect(redacted).toEqual({ clientSynopsis: 'Public', pan: 'XXXXXX234F' });

    // Step 3 inactive / cross-firm role template fails closed
    h.templates.get(h.ids.tplClerkId)!.isActive = false;
    await expect(
      h.service.assertAllowed({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: clerkCtx,
      }),
    ).rejects.toThrow(AppError);
    expect(
      await h.service.evaluate({
        module: 'CLIENT_MASTER',
        action: 'VIEW',
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'MISSING_OR_INACTIVE_ROLE_TEMPLATE',
      errorCode: ERROR_CODES.FORBIDDEN,
    });

    h.templates.get(h.ids.tplClerkId)!.isActive = true;
    h.templates.get(h.ids.tplClerkId)!.firmId = FIRM_B;
    await expect(h.service.loadActorAuthzSnapshot(clerkCtx)).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.FORBIDDEN,
    });
  });

  it('enforces Step 9: L-08 creator edit exception, L-11 self-approval block, and immutability locks', async () => {
    const h = buildTestStore();
    const clerkCtx = makeCtx({
      actorId: CLERK_A,
      userType: 'staff',
      roleTemplateId: h.ids.tplClerkId,
    });
    const admin1Ctx = makeCtx({
      actorId: ADMIN_A1,
      userType: 'firmAdmin',
      roleTemplateId: h.ids.tplFirmAdminId,
    });
    const admin2Ctx = makeCtx({
      actorId: ADMIN_A2,
      userType: 'firmAdmin',
      roleTemplateId: h.ids.tplFirmAdminId,
    });

    // L-08: Clerk has COURT_TRANSACTIONS.EDIT === false, can edit own unlocked draft
    const ownDraft = await h.service.evaluate({
      module: 'COURT_TRANSACTIONS',
      action: 'EDIT',
      record: { projectId: PROJ_1, createdBy: CLERK_A },
      explicitContext: clerkCtx,
    });
    expect(ownDraft).toMatchObject({ allowed: true, source: 'creatorEditException' });

    // Disabled when allowCreatorEditException: false
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'EDIT',
        record: { projectId: PROJ_1, createdBy: CLERK_A },
        allowCreatorEditException: false,
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({ allowed: false, denyReason: 'PERMISSION_DENIED' });

    // Colleague's record denied
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'EDIT',
        record: { projectId: PROJ_1, createdBy: OTHER_USER },
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({ allowed: false, denyReason: 'PERMISSION_DENIED', httpStatus: 403 });

    // Locked records unconditionally return 409 ACTIVITY_ALREADY_LOCKED (even for firmAdmin & creator)
    for (const lockFlag of [
      { isApproved: true },
      { isFinalized: true },
      { isInvoiceLocked: true },
      { isPosted: true },
    ]) {
      expect(
        await h.service.evaluate({
          module: 'COURT_TRANSACTIONS',
          action: 'EDIT',
          record: { projectId: PROJ_1, createdBy: CLERK_A, ...lockFlag },
          explicitContext: clerkCtx,
        }),
      ).toMatchObject({
        allowed: false,
        denyReason: 'RECORD_LOCKED',
        errorCode: ERROR_CODES.ACTIVITY_ALREADY_LOCKED,
        httpStatus: 409,
      });

      expect(
        await h.service.evaluate({
          module: 'CLIENT_BILLING',
          action: 'DELETE',
          record: { ...lockFlag },
          explicitContext: admin1Ctx,
        }),
      ).toMatchObject({
        allowed: false,
        denyReason: 'RECORD_LOCKED',
        errorCode: ERROR_CODES.ACTIVITY_ALREADY_LOCKED,
        httpStatus: 409,
      });
    }

    // L-11: Firm Admin cannot self-approve own createdBy or requestedBy record
    expect(
      await h.service.evaluate({
        module: 'CLIENT_BILLING',
        action: 'APPROVE',
        record: { createdBy: ADMIN_A1 },
        explicitContext: admin1Ctx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'SELF_APPROVAL_FORBIDDEN',
      errorCode: ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
      httpStatus: 403,
    });
    expect(
      await h.service.evaluate({
        module: 'EXPENSES',
        action: 'APPROVE',
        record: { createdBy: OTHER_USER, requestedBy: ADMIN_A1 },
        explicitContext: admin1Ctx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'SELF_APPROVAL_FORBIDDEN',
      errorCode: ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
      httpStatus: 403,
    });

    // Second Firm Admin approves cleanly
    expect(
      await h.service.evaluate({
        module: 'CLIENT_BILLING',
        action: 'APPROVE',
        record: { createdBy: ADMIN_A1, requestedBy: ADMIN_A1 },
        explicitContext: admin2Ctx,
      }),
    ).toMatchObject({ allowed: true, source: 'template' });
  });
});
