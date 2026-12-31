import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { InProcessJobQueue } from '@/config/queue.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  createMongooseTenantJobIdentityVerifier,
  createTenantJobHandler,
  enqueueTenantJob,
  executeWithReverifiedTenantJobContext,
  type TenantJobIdentityVerifier,
  type TenantJobPayloadWrapper,
  type TenantJobSecurityEnvelope,
  validateTenantJobSecurityEnvelope,
} from '@/jobs/tenantJobContext.js';
import { UserModel } from '@/models/access/user.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import { AppError } from '@/utils/appError.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  requireTenantContext,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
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
    authzVersion: 3,
    mustResetPassword: false,
  },
  { requestId: 'req-job-a', correlationId: 'corr-job-a' },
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
  { requestId: 'req-job-b', correlationId: 'corr-job-b' },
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

interface ExportData {
  reportKey: string;
}

async function waitForJobCompletion(queue: InProcessJobQueue, jobId: string) {
  for (let i = 0; i < 40; i += 1) {
    const status = await queue.getJobStatus(jobId);
    if (status && (status.status === 'completed' || status.status === 'failed')) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

function createInMemoryVerifier(overrides?: {
  firmStatus?: 'pending' | 'active' | 'suspended' | 'archived' | null;
  userStatus?: 'invited' | 'active' | 'inactive' | 'locked' | null;
  userFirmId?: string;
  userId?: string;
  userType?: 'firmAdmin' | 'user' | 'staff';
  authzVersion?: number;
}): TenantJobIdentityVerifier {
  const firms = new Map([
    [FIRM_A_ID, { id: FIRM_A_ID, firmCode: 'FA', status: 'active' as const }],
    [FIRM_B_ID, { id: FIRM_B_ID, firmCode: 'FB', status: 'active' as const }],
  ]);
  const users = new Map([
    [
      `${FIRM_A_ID}:${USER_A_ID}`,
      {
        id: USER_A_ID,
        firmId: FIRM_A_ID,
        userType: 'firmAdmin' as const,
        roleTemplateId: ROLE_ID,
        status: 'active' as const,
        authzVersion: 3,
      },
    ],
    [
      `${FIRM_B_ID}:${USER_B_ID}`,
      {
        id: USER_B_ID,
        firmId: FIRM_B_ID,
        userType: 'user' as const,
        roleTemplateId: ROLE_ID,
        status: 'active' as const,
        authzVersion: 1,
      },
    ],
  ]);

  return {
    async findFirmById(firmId) {
      const idHex = firmId.toHexString();
      if (overrides?.firmStatus === null && idHex === FIRM_A_ID) {
        return null;
      }
      const base = firms.get(idHex);
      if (!base) {
        return null;
      }
      return idHex === FIRM_A_ID &&
        overrides?.firmStatus !== undefined &&
        overrides.firmStatus !== null
        ? { ...base, status: overrides.firmStatus }
        : base;
    },
    async findFirmUserById(firmId, actorUserId) {
      const key = `${firmId.toHexString()}:${actorUserId.toHexString()}`;
      if (overrides?.userStatus === null && key === `${FIRM_A_ID}:${USER_A_ID}`) {
        return null;
      }
      const base = users.get(key);
      if (!base) {
        return null;
      }
      if (key !== `${FIRM_A_ID}:${USER_A_ID}`) {
        return base;
      }
      return {
        ...base,
        id: overrides?.userId ?? base.id,
        firmId: overrides?.userFirmId ?? base.firmId,
        userType: overrides?.userType ?? base.userType,
        status:
          overrides?.userStatus !== undefined && overrides.userStatus !== null
            ? overrides.userStatus
            : base.status,
        authzVersion: overrides?.authzVersion ?? base.authzVersion,
      };
    },
  };
}

describe('tenantJobContext background worker security & re-verification', () => {
  it('validates TenantJobSecurityEnvelope strictly and rejects malformed or platformAdmin envelopes', () => {
    const valid = validateTenantJobSecurityEnvelope({
      firmId: FIRM_A_ID,
      actorUserId: USER_A_ID,
      actorPanel: 'firmAdmin',
      authzVersionSnapshot: 3,
      requestId: 'req-123',
    });
    expect(Object.isFrozen(valid)).toBe(true);
    expect(valid.firmId).toBe(FIRM_A_ID);

    expect(() =>
      validateTenantJobSecurityEnvelope({
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'platformAdmin',
        authzVersionSnapshot: 1,
        requestId: 'req-123',
      }),
    ).toThrow(AppError);

    try {
      validateTenantJobSecurityEnvelope({
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'platformAdmin',
        authzVersionSnapshot: 1,
        requestId: 'req-123',
      });
    } catch (err) {
      expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect((err as AppError).statusCode).toBe(403);
    }

    const badEnvelopes: unknown[] = [
      null,
      {},
      {
        firmId: 'bad-id',
        actorUserId: USER_A_ID,
        actorPanel: 'user',
        authzVersionSnapshot: 1,
        requestId: 'req-1',
      },
      {
        firmId: FIRM_A_ID,
        actorUserId: 'bad-id',
        actorPanel: 'user',
        authzVersionSnapshot: 1,
        requestId: 'req-1',
      },
      {
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'user',
        authzVersionSnapshot: -1,
        requestId: 'req-1',
      },
      {
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'user',
        authzVersionSnapshot: 1.5,
        requestId: 'req-1',
      },
      {
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'user',
        authzVersionSnapshot: 1,
        requestId: '   ',
      },
      {
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'unknownRole',
        authzVersionSnapshot: 1,
        requestId: 'req-1',
      },
    ];
    for (const bad of badEnvelopes) {
      expect(() => validateTenantJobSecurityEnvelope(bad)).toThrow(AppError);
    }
  });

  it('derives envelope from active TenantContext, rejects spoofed payload/platform context, and runs concurrent Firm A/B jobs cleanly', async () => {
    const queue = new InProcessJobQueue();
    const executed: string[] = [];

    queue.registerHandler<TenantJobPayloadWrapper<ExportData>>(
      'export.excel',
      createTenantJobHandler<ExportData>(
        async (data, ctx) => {
          await new Promise((resolve) => setTimeout(resolve, ctx.firmCode === 'FA' ? 20 : 2));
          const active = requireTenantContext();
          expect(active.source).toBe('backgroundJob');
          expect(active.firmIdHex).toBe(ctx.firmIdHex);
          executed.push(`${active.firmCode}:${active.actorIdHex}:${data.reportKey}`);
        },
        {
          verifier: createInMemoryVerifier(),
          authorizeJob: async (ctx, data) => {
            expect(requireTenantContext().firmIdHex).toBe(ctx.firmIdHex);
            return data.reportKey.length > 0;
          },
        },
      ),
    );

    // Reject missing context & platform context
    await expect(
      enqueueTenantJob(queue, 'export.excel', { reportKey: 'pnl' }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    await runWithPlatformContext(platformCtx, async () => {
      await expect(
        enqueueTenantJob(queue, 'export.excel', { reportKey: 'pnl' }),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      });
    });

    // Reject spoofed tenant fields in business payload
    await runWithTenantContext(firmACtx, async () => {
      await expect(
        enqueueTenantJob(queue, 'export.excel', {
          reportKey: 'pnl',
          firmId: FIRM_B_ID,
        } as unknown as ExportData),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      });
    });

    const [jobA, jobB] = await Promise.all([
      runWithTenantContext(firmACtx, () =>
        enqueueTenantJob(queue, 'export.excel', { reportKey: 'firm-a-ledger' }),
      ),
      runWithTenantContext(firmBCtx, () =>
        enqueueTenantJob(queue, 'export.excel', { reportKey: 'firm-b-ledger' }),
      ),
    ]);

    const [statusA, statusB] = await Promise.all([
      waitForJobCompletion(queue, jobA.jobId),
      waitForJobCompletion(queue, jobB.jobId),
    ]);
    await queue.close();

    expect(statusA.status).toBe('completed');
    expect(statusB.status).toBe('completed');
    expect(executed.sort()).toEqual([
      `FA:${USER_A_ID}:firm-a-ledger`,
      `FB:${USER_B_ID}:firm-b-ledger`,
    ]);
  });

  it('fails closed without running handler on suspended/archived/missing firm, inactive/cross-firm user, stale authzVersion, or denied authorizeJob', async () => {
    const scenarios: Array<{
      name: string;
      envelope?: TenantJobSecurityEnvelope;
      verifier: TenantJobIdentityVerifier;
      authorizeJob?: (ctx: Readonly<unknown>, data: ExportData) => Promise<boolean>;
      expectedCode: string;
    }> = [
      {
        name: 'suspended firm',
        verifier: createInMemoryVerifier({ firmStatus: 'suspended' }),
        expectedCode: ERROR_CODES.FIRM_SUSPENDED,
      },
      {
        name: 'archived firm',
        verifier: createInMemoryVerifier({ firmStatus: 'archived' }),
        expectedCode: ERROR_CODES.FIRM_SUSPENDED,
      },
      {
        name: 'pending firm',
        verifier: createInMemoryVerifier({ firmStatus: 'pending' }),
        expectedCode: ERROR_CODES.FIRM_SUSPENDED,
      },
      {
        name: 'missing firm',
        verifier: createInMemoryVerifier({ firmStatus: null }),
        expectedCode: ERROR_CODES.FIRM_SUSPENDED,
      },
      {
        name: 'inactive user',
        verifier: createInMemoryVerifier({ userStatus: 'inactive' }),
        expectedCode: ERROR_CODES.ACCOUNT_INACTIVE,
      },
      {
        name: 'missing user',
        verifier: createInMemoryVerifier({ userStatus: null }),
        expectedCode: ERROR_CODES.ACCOUNT_INACTIVE,
      },
      {
        name: 'cross-firm user lookup miss',
        envelope: {
          firmId: FIRM_A_ID,
          actorUserId: USER_B_ID,
          actorPanel: 'user',
          authzVersionSnapshot: 1,
          requestId: 'req-x',
        },
        verifier: createInMemoryVerifier(),
        expectedCode: ERROR_CODES.ACCOUNT_INACTIVE,
      },
      {
        name: 'verifier returns wrong user firmId',
        verifier: createInMemoryVerifier({ userFirmId: FIRM_B_ID }),
        expectedCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      },
      {
        name: 'verifier returns wrong user id',
        verifier: createInMemoryVerifier({ userId: USER_B_ID }),
        expectedCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      },
      {
        name: 'actor panel mismatch after role change',
        verifier: createInMemoryVerifier({ userType: 'staff' }),
        expectedCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      },
      {
        name: 'stale authzVersionSnapshot',
        verifier: createInMemoryVerifier({ authzVersion: 4 }),
        expectedCode: ERROR_CODES.UNAUTHORIZED,
      },
      {
        name: 'authorizeJob denies execution',
        verifier: createInMemoryVerifier(),
        authorizeJob: async () => false,
        expectedCode: ERROR_CODES.FORBIDDEN,
      },
    ];

    for (const scenario of scenarios) {
      const handlerSpy = vi.fn(async () => undefined);
      const envelope: TenantJobSecurityEnvelope = scenario.envelope ?? {
        firmId: FIRM_A_ID,
        actorUserId: USER_A_ID,
        actorPanel: 'firmAdmin',
        authzVersionSnapshot: 3,
        requestId: 'req-scenario',
      };

      try {
        await executeWithReverifiedTenantJobContext(
          envelope,
          handlerSpy,
          {
            verifier: scenario.verifier,
            authorizeJob: scenario.authorizeJob,
          },
          { reportKey: 'pnl' },
        );
        expect.unreachable(`Expected failure for scenario: ${scenario.name}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe(scenario.expectedCode);
        expect(handlerSpy).not.toHaveBeenCalled();
      }
    }
  });

  it('rejects tampered queue securityContext or spoofed payload data inside InProcessJobQueue worker', async () => {
    const queue = new InProcessJobQueue();
    const handlerSpy = vi.fn(async () => undefined);

    queue.registerHandler<TenantJobPayloadWrapper<ExportData>>(
      'pdf.render',
      createTenantJobHandler<ExportData>(handlerSpy, {
        verifier: createInMemoryVerifier(),
      }),
    );

    const mismatchedJob = await queue.enqueue<TenantJobPayloadWrapper<ExportData>>(
      'pdf.render',
      {
        tenantEnvelope: {
          firmId: FIRM_A_ID,
          actorUserId: USER_A_ID,
          actorPanel: 'firmAdmin',
          authzVersionSnapshot: 3,
          requestId: 'req-tamper',
        },
        data: { reportKey: 'invoice' },
      },
      {
        actorType: 'firmUser',
        actorId: USER_A_ID,
        firmId: FIRM_B_ID, // desynced from tenantEnvelope!
        authzVersionSnapshot: 3,
        requestId: 'req-tamper',
      },
    );

    const platformJob = await queue.enqueue<TenantJobPayloadWrapper<ExportData>>(
      'pdf.render',
      {
        tenantEnvelope: {
          firmId: FIRM_A_ID,
          actorUserId: USER_A_ID,
          actorPanel: 'firmAdmin',
          authzVersionSnapshot: 3,
          requestId: 'req-plat',
        },
        data: { reportKey: 'invoice' },
      },
      {
        actorType: 'platformAdmin',
        actorId: ADMIN_ID,
        firmId: null,
        authzVersionSnapshot: 1,
        requestId: 'req-plat',
      },
    );

    const spoofedDataJob = await queue.enqueue<TenantJobPayloadWrapper<ExportData>>(
      'pdf.render',
      {
        tenantEnvelope: {
          firmId: FIRM_A_ID,
          actorUserId: USER_A_ID,
          actorPanel: 'firmAdmin',
          authzVersionSnapshot: 3,
          requestId: 'req-spoof',
        },
        data: { reportKey: 'invoice', firmId: FIRM_B_ID } as unknown as ExportData,
      },
      {
        actorType: 'firmUser',
        actorId: USER_A_ID,
        firmId: FIRM_A_ID,
        authzVersionSnapshot: 3,
        requestId: 'req-spoof',
      },
    );

    const [s1, s2, s3] = await Promise.all([
      waitForJobCompletion(queue, mismatchedJob.jobId),
      waitForJobCompletion(queue, platformJob.jobId),
      waitForJobCompletion(queue, spoofedDataJob.jobId),
    ]);
    await queue.close();

    expect(s1.status).toBe('failed');
    expect(s2.status).toBe('failed');
    expect(s3.status).toBe('failed');
    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('uses minimal lean projections and never selects passwordHash/tokens in default Mongoose verifier', async () => {
    const firmSelect = vi.fn().mockReturnValue({
      lean: () => ({
        exec: async () => ({
          _id: new Types.ObjectId(FIRM_A_ID),
          firmCode: 'FA',
          status: 'active',
        }),
      }),
    });
    const userSelect = vi.fn().mockReturnValue({
      lean: () => ({
        exec: async () => ({
          _id: new Types.ObjectId(USER_A_ID),
          firmId: new Types.ObjectId(FIRM_A_ID),
          userType: 'firmAdmin',
          roleTemplateId: new Types.ObjectId(ROLE_ID),
          status: 'active',
          authzVersion: 3,
        }),
      }),
    });

    const firmSpy = vi
      .spyOn(PlatformFirmModel, 'findOne')
      .mockReturnValue({ select: firmSelect } as never);
    const userSpy = vi.spyOn(UserModel, 'findOne').mockReturnValue({ select: userSelect } as never);

    const verifier = createMongooseTenantJobIdentityVerifier();
    const firm = await verifier.findFirmById(new Types.ObjectId(FIRM_A_ID));
    const user = await verifier.findFirmUserById(
      new Types.ObjectId(FIRM_A_ID),
      new Types.ObjectId(USER_A_ID),
    );

    expect(firmSpy).toHaveBeenCalledWith({ _id: new Types.ObjectId(FIRM_A_ID) });
    expect(userSpy).toHaveBeenCalledWith({
      _id: new Types.ObjectId(USER_A_ID),
      firmId: new Types.ObjectId(FIRM_A_ID),
    });

    const userProjection = userSelect.mock.calls[0]?.[0] as Record<string, number>;
    expect(Object.keys(userProjection).sort()).toEqual([
      '_id',
      'authzVersion',
      'firmId',
      'roleTemplateId',
      'status',
      'userType',
    ]);
    expect(userProjection.passwordHash).toBeUndefined();
    expect(userProjection.resetTokenHash).toBeUndefined();
    expect(userProjection.inviteTokenHash).toBeUndefined();

    expect(firm).toEqual({ id: FIRM_A_ID, firmCode: 'FA', status: 'active' });
    expect(user).toEqual({
      id: USER_A_ID,
      firmId: FIRM_A_ID,
      userType: 'firmAdmin',
      roleTemplateId: ROLE_ID,
      status: 'active',
      authzVersion: 3,
    });
  });
});
