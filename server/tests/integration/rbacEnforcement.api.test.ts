import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { InProcessJobQueue } from '@/config/queue.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  isActionApplicable,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionModuleCode,
  STARTER_ROLE_TEMPLATE_PRESETS,
} from '@/constants/permissions.js';
import {
  createTenantJobHandler,
  enqueueTenantJob,
  type TenantJobIdentityVerifier,
} from '@/jobs/tenantJobContext.js';
import { requireFirmAuth } from '@/middlewares/authenticate.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import {
  createRbacJobAuthorizer,
  redactResponseForRequest,
  requirePermission,
} from '@/middlewares/requirePermission.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import {
  createPermissionEvaluationService,
  type PermissionEvaluationStore,
  type PermissionRoleTemplateRecord,
  type PermissionUserAuthzRecord,
} from '@/services/permissionEvaluation.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { type JwtConfig, signFirmAccessToken } from '@/utils/jwt.js';
import { isBlockedByPanelCeiling } from '@/utils/permissionResolution.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '65fe00000000000000000001';
const ADMIN_1 = '65fe00000000000000000101';
const ADMIN_2 = '65fe00000000000000000102';
const ASSOC_1 = '65fe00000000000000000103';
const CLERK_1 = '65fe00000000000000000104';

const TPL_ADMIN = '65fe00000000000000000801';
const TPL_ASSOC = '65fe00000000000000000802';
const TPL_CLERK = '65fe00000000000000000803';

const PROJ_1 = '65fe00000000000000000501';
const PROJ_2 = '65fe00000000000000000502';

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function buildHarness() {
  const templates = new Map<string, PermissionRoleTemplateRecord>([
    [
      TPL_ADMIN,
      {
        id: TPL_ADMIN,
        firmId: FIRM_A,
        name: 'Firm Admin',
        isActive: true,
        permissions: structuredClone(preset('firmAdmin').permissions),
        fieldVisibilityDefaults: { ...preset('firmAdmin').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_ASSOC,
      {
        id: TPL_ASSOC,
        firmId: FIRM_A,
        name: 'Senior Associate',
        isActive: true,
        permissions: structuredClone(preset('seniorAssociate').permissions),
        fieldVisibilityDefaults: { ...preset('seniorAssociate').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_CLERK,
      {
        id: TPL_CLERK,
        firmId: FIRM_A,
        name: 'Court Clerk',
        isActive: true,
        permissions: structuredClone(preset('courtClerk').permissions),
        fieldVisibilityDefaults: { ...preset('courtClerk').fieldVisibilityDefaults },
      },
    ],
  ]);

  const users = new Map<string, PermissionUserAuthzRecord>([
    [
      ADMIN_1,
      {
        id: ADMIN_1,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
    [
      ADMIN_2,
      {
        id: ADMIN_2,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
    [
      ASSOC_1,
      {
        id: ASSOC_1,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ASSOC,
        permissionOverrides: {},
        assignedProjectIdsCache: [PROJ_1],
      },
    ],
    [
      CLERK_1,
      {
        id: CLERK_1,
        firmId: FIRM_A,
        userType: 'staff',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_CLERK,
        permissionOverrides: {},
        assignedProjectIdsCache: [PROJ_1],
      },
    ],
  ]);

  const store: PermissionEvaluationStore = {
    async findFirmStatus(firmId) {
      return firmId === FIRM_A ? { id: FIRM_A, status: 'active' } : null;
    },
    async findUserAuthzRecord(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? { ...u } : null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      const t = templates.get(roleTemplateId);
      return t && t.firmId === firmId ? { ...t } : null;
    },
  };

  const jobVerifier: TenantJobIdentityVerifier = {
    async findFirmById(firmId) {
      return firmId.toHexString() === FIRM_A
        ? { id: FIRM_A, firmCode: 'FA', status: 'active' }
        : null;
    },
    async findFirmUserById(firmId, userId) {
      const u = users.get(userId.toHexString());
      if (!u || u.firmId !== firmId.toHexString()) return null;
      return {
        id: u.id,
        firmId: u.firmId,
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        status: u.status,
        authzVersion: u.authzVersion,
      };
    },
  };

  const permissionService = createPermissionEvaluationService(store);
  const hearings = new Map<
    string,
    {
      id: string;
      projectId: string;
      createdBy: string;
      isApproved: boolean;
      clientSynopsis: string;
    }
  >([
    [
      'h-own',
      {
        id: 'h-own',
        projectId: PROJ_1,
        createdBy: CLERK_1,
        isApproved: false,
        clientSynopsis: 'Own draft',
      },
    ],
    [
      'h-other',
      {
        id: 'h-other',
        projectId: PROJ_1,
        createdBy: ASSOC_1,
        isApproved: false,
        clientSynopsis: 'Colleague draft',
      },
    ],
    [
      'h-locked',
      {
        id: 'h-locked',
        projectId: PROJ_1,
        createdBy: CLERK_1,
        isApproved: true,
        clientSynopsis: 'Approved',
      },
    ],
  ]);

  const invoices = new Map([
    [
      'inv-1',
      {
        id: 'inv-1',
        createdBy: ADMIN_1,
        requestedBy: ADMIN_1,
        status: 'pendingApproval',
      },
    ],
  ]);

  const logger = createLogger({ enabled: false });
  const app = express();
  app.use(express.json());
  app.use(requestContextMiddleware);

  const firmAuth = [requireFirmAuth({ jwtConfig: JWT_CONFIG }), requireFirmTenantContext()];

  // Mount parameterized probe covering all 16×6 module/action cells
  app.post('/api/v1/rbac-probe/:module/:action', ...firmAuth, (req, res, next) => {
    const mod = req.params.module as PermissionModuleCode;
    const act = req.params.action as PermissionActionCode;
    requirePermission(mod, act, { permissionService })(req, res, (err) => {
      if (err) {
        next(err);
        return;
      }
      sendSuccess(res, { allowed: true, source: req.authz?.lastGrantSource });
    });
  });

  // Hearing edit (L-08 creator edit exception + lock guard)
  app.patch(
    '/api/v1/hearings/:id',
    ...firmAuth,
    requirePermission('COURT_TRANSACTIONS', 'EDIT', {
      permissionService,
      resolveRecord: (req) => {
        const h = hearings.get(String(req.params.id));
        return h
          ? { projectId: h.projectId, createdBy: h.createdBy, isApproved: h.isApproved }
          : undefined;
      },
    }),
    (req, res) => {
      sendSuccess(res, { id: req.params.id, source: req.authz?.lastGrantSource });
    },
  );

  // Invoice approval (L-11 self-approval block)
  app.post(
    '/api/v1/invoices/:id/approve',
    ...firmAuth,
    requirePermission('CLIENT_BILLING', 'APPROVE', {
      permissionService,
      resolveRecord: (req) => {
        const inv = invoices.get(String(req.params.id));
        return inv ? { createdBy: inv.createdBy, requestedBy: inv.requestedBy } : undefined;
      },
    }),
    (req, res) => {
      sendSuccess(res, { approved: true, by: req.tenant?.actorIdHex });
    },
  );

  // Composite sensitive record (RBAC-007 server-side redaction)
  app.get(
    '/api/v1/composite-record',
    ...firmAuth,
    requirePermission('COURT_TRANSACTIONS', 'VIEW', { permissionService }),
    (req, res) => {
      const dto = {
        fileNumber: 'FA-26-001',
        clientSynopsis: 'Matter adjourned',
        internalSynopsis: 'Privileged strategy',
        counselPayableAmount: '25000.00',
        feeSnapshot: { rate: '25000.00' },
        grandTotal: '118000.00',
        accrualProfitLoss: '93000.00',
        pan: 'ABCDE1234F',
        gstin: '27ABCDE1234F1Z5',
        bankAccountNumber: '123456789012',
        before: { status: 'draft' },
        after: { status: 'approved' },
      };
      sendSuccess(res, redactResponseForRequest(req, dto));
    },
  );

  // Unprotected route calling redactResponseForRequest verifies fail-closed default
  app.get('/api/v1/unauthz-redact-check', ...firmAuth, (req, res) => {
    sendSuccess(
      res,
      redactResponseForRequest(req, {
        clientSynopsis: 'Open',
        internalSynopsis: 'Hidden',
        pan: 'ABCDE1234F',
      }),
    );
  });

  // Project-scoped route (TEN-007)
  app.get(
    '/api/v1/projects/:projectId',
    ...firmAuth,
    requirePermission('PROJECT_MASTER', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({ projectId: String(req.params.projectId) }),
    }),
    (req, res) => {
      sendSuccess(res, { projectId: req.params.projectId });
    },
  );

  app.use(createErrorHandler(logger));

  const tokenFor = (userId: string) => {
    const u = users.get(userId)!;
    return signFirmAccessToken(
      {
        sub: u.id,
        firmId: u.firmId,
        firmCode: 'FA',
        sid: '65fe00000000000000000999',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
  };

  return { app, users, templates, permissionService, jobVerifier, tokenFor };
}

describe('RBAC HTTP enforcement & worker re-verification suite (017.4)', () => {
  it('enforces all 96 cells independently of React UI or forged client headers/body', async () => {
    const h = buildHarness();
    const clerkToken = h.tokenFor(CLERK_1);
    const assocToken = h.tokenFor(ASSOC_1);
    const adminToken = h.tokenFor(ADMIN_1);

    // Override on associate: explicit deny beats template grant (RBAC-002)
    h.users.get(ASSOC_1)!.permissionOverrides = { EXPENSES: { ADD: false } };

    // Forged UI bypass headers & body ignored
    const forgedDeny = await request(h.app)
      .post('/api/v1/rbac-probe/EXPENSES/ADD')
      .set('Authorization', `Bearer ${assocToken}`)
      .set('X-UI-Permission', 'allow')
      .set('X-Role', 'firmAdmin')
      .set('X-User-Type', 'firmAdmin')
      .send({ role: 'firmAdmin', permissions: { EXPENSES: { ADD: true } } });
    expect(forgedDeny.status).toBe(403);
    expect(forgedDeny.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

    for (const mod of PERMISSION_MODULES) {
      for (const action of PERMISSION_ACTIONS) {
        const res = await request(h.app)
          .post(`/api/v1/rbac-probe/${mod}/${action}`)
          .set('Authorization', `Bearer ${clerkToken}`)
          .set('X-UI-Permission', 'allow');

        if (!isActionApplicable(mod, action)) {
          expect(res.status).toBe(403);
          expect(res.body.error.code).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
          continue;
        }
        if (isBlockedByPanelCeiling('staff', mod)) {
          expect(res.status).toBe(403);
          expect(res.body.error.code).toBe(ERROR_CODES.PANEL_CEILING_DENIED);
          continue;
        }
        const expected = preset('courtClerk').permissions[mod][action];
        expect(res.status).toBe(expected ? 200 : 403);
      }
    }

    // Admin still gets 403 ACTION_NOT_APPLICABLE on N/A cell
    const adminNa = await request(h.app)
      .post('/api/v1/rbac-probe/REPORTS_LEDGERS/ADD')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminNa.status).toBe(403);
    expect(adminNa.body.error.code).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
  });

  it('enforces RBAC-003 (L-08), RBAC-004 (L-11), TEN-007, RBAC-007 redaction, and OOS-16 hygiene', async () => {
    const h = buildHarness();
    const clerkToken = h.tokenFor(CLERK_1);
    const assocToken = h.tokenFor(ASSOC_1);
    const admin1Token = h.tokenFor(ADMIN_1);
    const admin2Token = h.tokenFor(ADMIN_2);

    // RBAC-003: Creator edit exception
    const ownEdit = await request(h.app)
      .patch('/api/v1/hearings/h-own')
      .set('Authorization', `Bearer ${clerkToken}`)
      .send({ clientSynopsis: 'Updated' });
    expect(ownEdit.status).toBe(200);
    expect(ownEdit.body.data.source).toBe('creatorEditException');

    const otherEdit = await request(h.app)
      .patch('/api/v1/hearings/h-other')
      .set('Authorization', `Bearer ${clerkToken}`)
      .send({ clientSynopsis: 'No' });
    expect(otherEdit.status).toBe(403);

    const lockedEdit = await request(h.app)
      .patch('/api/v1/hearings/h-locked')
      .set('Authorization', `Bearer ${clerkToken}`)
      .send({ clientSynopsis: 'Locked' });
    expect(lockedEdit.status).toBe(409);
    expect(lockedEdit.body.error.code).toBe(ERROR_CODES.ACTIVITY_ALREADY_LOCKED);

    // RBAC-004: Self-approval block
    const selfApprove = await request(h.app)
      .post('/api/v1/invoices/inv-1/approve')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe(ERROR_CODES.SELF_APPROVAL_FORBIDDEN);

    const peerApprove = await request(h.app)
      .post('/api/v1/invoices/inv-1/approve')
      .set('Authorization', `Bearer ${admin2Token}`);
    expect(peerApprove.status).toBe(200);

    // TEN-007: Assigned project gate
    expect(
      (
        await request(h.app)
          .get(`/api/v1/projects/${PROJ_1}`)
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .get(`/api/v1/projects/${PROJ_2}`)
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(403);

    // RBAC-007: Server-side DTO redaction
    const staffView = await request(h.app)
      .get('/api/v1/composite-record')
      .set('Authorization', `Bearer ${clerkToken}`);
    expect(staffView.status).toBe(200);
    expect(staffView.body.data.clientSynopsis).toBe('Matter adjourned');
    for (const secretKey of [
      'internalSynopsis',
      'counselPayableAmount',
      'feeSnapshot',
      'grandTotal',
      'accrualProfitLoss',
      'before',
      'after',
    ]) {
      expect(secretKey in staffView.body.data).toBe(false);
    }
    expect(staffView.body.data.pan).toBe('XXXXXX234F');
    expect(staffView.body.data.gstin).toBe('27XXXXXXXXXX1Z5');
    expect(staffView.body.data.bankAccountNumber).toBe('********9012');

    // Admin sees full unredacted payload
    const adminView = await request(h.app)
      .get('/api/v1/composite-record')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(adminView.status).toBe(200);
    expect(adminView.body.data.internalSynopsis).toBe('Privileged strategy');
    expect(adminView.body.data.pan).toBe('ABCDE1234F');
    expect(adminView.body.data.grandTotal).toBe('118000.00');

    // Fail-closed redaction when req.authz missing
    const noAuthzView = await request(h.app)
      .get('/api/v1/unauthz-redact-check')
      .set('Authorization', `Bearer ${admin1Token}`);
    expect(noAuthzView.status).toBe(200);
    expect(noAuthzView.body.data).toEqual({ clientSynopsis: 'Open', pan: 'XXXXXX234F' });

    // OOS-16 hygiene check across sampled responses
    for (const body of [ownEdit.body, otherEdit.body, selfApprove.body, staffView.body]) {
      expect(JSON.stringify(body).toLowerCase()).not.toMatch(
        /ipaddress|useragent|deviceid|passwordhash/,
      );
    }
  });

  it('re-verifies RBAC & fieldVisibility inside InProcessJobQueue worker and blocks revoked export jobs', async () => {
    const h = buildHarness();
    const queue = new InProcessJobQueue();
    let handlerRuns = 0;
    let exportedRow: Record<string, unknown> | null = null;

    const assocCtx = buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        firmId: FIRM_A,
        firmCode: 'FA',
        actorId: ASSOC_1,
        sessionId: '65fe00000000000000000900',
        userType: 'user',
        roleTemplateId: TPL_ASSOC,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-job-1', correlationId: 'cor-job-1', source: 'httpSession' },
    );

    const workerHandler = createTenantJobHandler<{ projectId: string }>(
      async (_data, context) => {
        handlerRuns += 1;
        exportedRow = (await h.permissionService.redactForActor(
          {
            fileNumber: 'FA-26-001',
            internalSynopsis: 'Assoc can view',
            counselPayableAmount: '25000.00',
            pan: 'ABCDE1234F',
          },
          context,
          { taxBankMode: 'strip' },
        )) as Record<string, unknown>;
      },
      {
        verifier: h.jobVerifier,
        authorizeJob: createRbacJobAuthorizer(h.permissionService, {
          module: 'REPORTS_LEDGERS',
          action: 'EXPORT',
          requireAssignedProject: true,
          getRecord: (data) => ({ projectId: data.projectId }),
        }),
      },
    );

    queue.registerHandler('export.excel', workerHandler);

    // 1. Permitted export completes and redacts disallowed fields
    const okJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectId: PROJ_1 },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(okJob.jobId))?.status).toBe('completed');
    expect(handlerRuns).toBe(1);
    expect(exportedRow).toEqual({
      fileNumber: 'FA-26-001',
      internalSynopsis: 'Assoc can view',
    });

    // 2. Revoking REPORTS_LEDGERS.EXPORT (even before authzVersion bump check OR with bump) fails closed
    h.users.get(ASSOC_1)!.permissionOverrides = { REPORTS_LEDGERS: { EXPORT: false } };
    const deniedSameVerJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectId: PROJ_1 },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(deniedSameVerJob.jobId))?.status).toBe('failed');
    expect(handlerRuns).toBe(1);

    h.users.get(ASSOC_1)!.authzVersion = 2;
    const deniedBumpedJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectId: PROJ_1 },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(deniedBumpedJob.jobId))?.status).toBe('failed');
    expect(handlerRuns).toBe(1);

    await queue.close();
  });
});
