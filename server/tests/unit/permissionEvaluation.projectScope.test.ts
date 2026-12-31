import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { STARTER_ROLE_TEMPLATE_PRESETS } from '@/constants/permissions.js';
import {
  type ActiveProjectAssignmentAuthzRecord,
  createPermissionEvaluationService,
  type PermissionEvaluationStore,
} from '@/services/permissionEvaluation.service.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const FIRM_A = '65fd10000000000000000001';
const ADMIN_A = '65fd10000000000000000101';
const SENIOR_A = '65fd10000000000000000102';
const CLERK_A = '65fd10000000000000000103';
const TPL_ADMIN = '65fd10000000000000000801';
const TPL_SENIOR = '65fd10000000000000000802';
const TPL_CLERK = '65fd10000000000000000803';
const PROJ_1 = '65fd10000000000000000501';
const PROJ_2 = '65fd10000000000000000502';
const PROJ_STALE = '65fd10000000000000000503';

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function makeCtx(
  actorId: string,
  userType: 'firmAdmin' | 'user' | 'staff',
  roleTemplateId: string,
) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      firmId: FIRM_A,
      firmCode: 'FA',
      actorId,
      sessionId: 'sess-pe-ps',
      userType,
      roleTemplateId,
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: 'req-pe-ps', correlationId: 'corr-pe-ps' },
  );
}

function buildLiveStore(assignments: Map<string, ActiveProjectAssignmentAuthzRecord>) {
  const findActiveProjectAssignment = vi.fn(
    async (firmId: string, userId: string, projectId: string) =>
      assignments.get(`${firmId}:${userId}:${projectId}`) ?? null,
  );
  const legacyIsProjectAssigned = vi.fn(async () => true);

  const store: PermissionEvaluationStore = {
    async findFirmStatus(firmId) {
      return firmId === FIRM_A ? { id: FIRM_A, status: 'active' } : null;
    },
    async findUserAuthzRecord(firmId, userId) {
      if (firmId !== FIRM_A) return null;
      if (userId === ADMIN_A) {
        return {
          id: ADMIN_A,
          firmId: FIRM_A,
          userType: 'firmAdmin',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: TPL_ADMIN,
          permissionOverrides: {} as Record<string, Record<string, boolean>>,
          assignedProjectIdsCache: [],
        };
      }
      if (userId === SENIOR_A) {
        return {
          id: SENIOR_A,
          firmId: FIRM_A,
          userType: 'user',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: TPL_SENIOR,
          permissionOverrides: { COURT_TRANSACTIONS: { EDIT: true } },
          // Deliberately stale cache still containing PROJ_STALE!
          assignedProjectIdsCache: [PROJ_1, PROJ_2, PROJ_STALE],
        };
      }
      if (userId === CLERK_A) {
        return {
          id: CLERK_A,
          firmId: FIRM_A,
          userType: 'staff',
          status: 'active',
          authzVersion: 1,
          roleTemplateId: TPL_CLERK,
          permissionOverrides: {} as Record<string, Record<string, boolean>>,
          assignedProjectIdsCache: [PROJ_1],
        };
      }
      return null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      if (firmId !== FIRM_A) return null;
      if (roleTemplateId === TPL_ADMIN) {
        return {
          id: TPL_ADMIN,
          firmId: FIRM_A,
          name: 'Firm Admin',
          isActive: true,
          permissions: structuredClone(preset('firmAdmin').permissions),
        };
      }
      if (roleTemplateId === TPL_SENIOR) {
        return {
          id: TPL_SENIOR,
          firmId: FIRM_A,
          name: 'Senior Associate',
          isActive: true,
          permissions: structuredClone(preset('seniorAssociate').permissions),
        };
      }
      if (roleTemplateId === TPL_CLERK) {
        return {
          id: TPL_CLERK,
          firmId: FIRM_A,
          name: 'Court Clerk',
          isActive: true,
          permissions: structuredClone(preset('courtClerk').permissions),
        };
      }
      return null;
    },
    findActiveProjectAssignment,
    isProjectAssigned: legacyIsProjectAssigned,
  };

  return {
    service: createPermissionEvaluationService(store),
    findActiveProjectAssignment,
    legacyIsProjectAssigned,
  };
}

describe('permissionEvaluation live project_assignments & restrict-only overrides (018.2)', () => {
  it('supersedes stale assignedProjectIdsCache and legacy isProjectAssigned with live findActiveProjectAssignment', async () => {
    const assignments = new Map<string, ActiveProjectAssignmentAuthzRecord>([
      [
        `${FIRM_A}:${SENIOR_A}:${PROJ_1}`,
        { id: 'pa-1', assignmentRole: 'associate', permissionsOverride: null },
      ],
    ]);
    const h = buildLiveStore(assignments);
    const seniorCtx = makeCtx(SENIOR_A, 'user', TPL_SENIOR);

    // PROJ_STALE is present in stale cache & legacy hook returns true, yet live assignment ended -> DENY
    const staleResult = await h.service.evaluate({
      module: 'PROJECT_MASTER',
      action: 'VIEW',
      record: { projectId: PROJ_STALE },
      explicitContext: seniorCtx,
    });
    expect(staleResult).toMatchObject({
      allowed: false,
      denyReason: 'PROJECT_NOT_ASSIGNED',
      errorCode: ERROR_CODES.FORBIDDEN,
      httpStatus: 403,
    });
    expect(h.findActiveProjectAssignment).toHaveBeenCalledWith(FIRM_A, SENIOR_A, PROJ_STALE);
    expect(h.legacyIsProjectAssigned).not.toHaveBeenCalled();

    // firmAdmin never needs a project_assignments row
    const adminCtx = makeCtx(ADMIN_A, 'firmAdmin', TPL_ADMIN);
    expect(
      await h.service.evaluate({
        module: 'PROJECT_MASTER',
        action: 'VIEW',
        record: { projectId: PROJ_STALE },
        explicitContext: adminCtx,
      }),
    ).toMatchObject({ allowed: true });
  });

  it('enforces restrict-only project overrides unconditionally (beats template, user override & creatorEditException) and ignores tampered true grants', async () => {
    const assignments = new Map<string, ActiveProjectAssignmentAuthzRecord>([
      [
        `${FIRM_A}:${SENIOR_A}:${PROJ_1}`,
        {
          id: 'pa-1',
          assignmentRole: 'associate',
          permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
        },
      ],
      [
        `${FIRM_A}:${SENIOR_A}:${PROJ_2}`,
        {
          id: 'pa-2',
          assignmentRole: 'caseManager',
          permissionsOverride: null,
        },
      ],
      [
        `${FIRM_A}:${CLERK_A}:${PROJ_1}`,
        {
          id: 'pa-3',
          assignmentRole: 'clerk',
          // Simulate corrupted/tampered DB row carrying `true` elevation
          permissionsOverride: {
            CLIENT_BILLING: { APPROVE: true },
            COURT_TRANSACTIONS: { EDIT: false },
          } as unknown as ActiveProjectAssignmentAuthzRecord['permissionsOverride'],
        },
      ],
    ]);
    const h = buildLiveStore(assignments);
    const seniorCtx = makeCtx(SENIOR_A, 'user', TPL_SENIOR);
    const clerkCtx = makeCtx(CLERK_A, 'staff', TPL_CLERK);

    // Senior has template EDIT=true AND user override EDIT=true AND is creator, yet PROJ_1 restriction denies EDIT!
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'EDIT',
        record: { projectId: PROJ_1, createdBy: SENIOR_A },
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'PROJECT_ASSIGNMENT_RESTRICTED',
      errorCode: ERROR_CODES.FORBIDDEN,
      httpStatus: 403,
    });

    // Same Senior on PROJ_1 can still VIEW (unrestricted action)
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'VIEW',
        record: { projectId: PROJ_1 },
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({ allowed: true });

    // Same Senior on PROJ_2 (no restriction) CAN EDIT!
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'EDIT',
        record: { projectId: PROJ_2, createdBy: SENIOR_A },
        explicitContext: seniorCtx,
      }),
    ).toMatchObject({ allowed: true });

    // Clerk on PROJ_1 cannot use creatorEditException when EDIT: false restriction exists
    expect(
      await h.service.evaluate({
        module: 'COURT_TRANSACTIONS',
        action: 'EDIT',
        record: { projectId: PROJ_1, createdBy: CLERK_A },
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'PROJECT_ASSIGNMENT_RESTRICTED',
      errorCode: ERROR_CODES.FORBIDDEN,
      httpStatus: 403,
    });

    // Tampered `CLIENT_BILLING.APPROVE: true` on Clerk's DB assignment MUST NEVER elevate permission!
    expect(
      await h.service.evaluate({
        module: 'CLIENT_BILLING',
        action: 'APPROVE',
        record: { projectId: PROJ_1 },
        explicitContext: clerkCtx,
      }),
    ).toMatchObject({
      allowed: false,
      denyReason: 'PERMISSION_DENIED',
      errorCode: ERROR_CODES.FORBIDDEN,
      httpStatus: 403,
    });
  });
});
