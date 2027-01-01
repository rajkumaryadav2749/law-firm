import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type FirmSettingsDocument,
  FirmSettingsModel,
} from '@/models/platform/firmSettings.model.js';
import { createFirmSettingsRepository } from '@/repositories/firmSettings.repository.js';
import { type AuditEventRecord, createAuditEventService } from '@/services/auditEvent.service.js';
import {
  createFirmSettingsService,
  FIRM_SETTINGS_AUDIT_TARGET_TYPE,
} from '@/services/firmSettings.service.js';
import { buildPlatformContextFromAuth, buildTenantContextFromAuth } from '@/utils/tenantContext.js';
import {
  updateFirmApprovalFlagsSchema,
  updateFirmPrivacyFlagsSchema,
} from '@/validations/firmSettings.validation.js';

const FIRM_A = '683100000000000000000001';
const FIRM_B = '683100000000000000000002';
const ADMIN_A = '683100000000000000000101';
const USER_A = '683100000000000000000102';
const STAFF_A = '683100000000000000000103';
const ADMIN_B = '683100000000000000000201';
const SA_ID = '683100000000000000000901';
const TPL_ID = '683100000000000000000801';

// Fixed reference clock: 2026-12-31 15:30 IST (10:00 UTC)
const FIXED_NOW = new Date('2026-12-31T10:00:00.000Z');

function buildFirmCtx(
  firmId: string,
  actorId: string,
  firmCode: string,
  userType: 'firmAdmin' | 'user' | 'staff' = 'firmAdmin',
) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      actorId,
      firmId,
      firmCode,
      sessionId: '683100000000000000000777',
      userType,
      roleTemplateId: TPL_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: `req-${actorId.slice(-3)}`, correlationId: `req-${actorId.slice(-3)}` },
  );
}

function buildPlatformCtx() {
  return buildPlatformContextFromAuth(
    {
      actorType: 'platformAdmin',
      actorId: SA_ID,
      firmId: null,
      sessionId: '683100000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: 'req-sa-1', correlationId: 'req-sa-1' },
  );
}

function makeChain(execFn: () => unknown) {
  const chain = {
    select: () => chain,
    session: () => chain,
    lean: () => chain,
    exec: async () => execFn(),
  };
  return chain;
}

function cloneValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Types.ObjectId) return new Types.ObjectId(value.toHexString());
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => cloneValue(item));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = cloneValue(v);
    }
    return out;
  }
  return value;
}

function cloneRow(row: Record<string, unknown>): Record<string, unknown> {
  return cloneValue(row) as Record<string, unknown>;
}

function buildGovernanceHarness() {
  const rows: Array<Record<string, unknown>> = [];
  const audits: AuditEventRecord[] = [];
  let clock = new Date(FIXED_NOW.getTime());

  const matches = (row: Record<string, unknown>, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([k, v]) => {
      const actual = row[k];
      if (actual instanceof Types.ObjectId && v instanceof Types.ObjectId) {
        return actual.equals(v);
      }
      return actual === v;
    });

  const modelStub = {
    collection: { name: COLLECTIONS.FIRM_SETTINGS },
    findOne: (filter: Record<string, unknown>) => {
      let projection: Record<string, 1> | null = null;
      const chain = {
        select(proj: Record<string, 1>) {
          projection = proj;
          return chain;
        },
        session: () => chain,
        lean: () => chain,
        exec: async () => {
          const hit = rows.find((r) => matches(r, filter));
          if (!hit) return null;
          if (!projection) return cloneRow(hit);
          // Respect minimal projection strictly for findPrivacyFlagsForPlatformGate tests
          const projected: Record<string, unknown> = { _id: cloneValue(hit._id) };
          if (projection.firmId) projected.firmId = cloneValue(hit.firmId);
          if (projection['privacyFlags.allowGroupFinanceSummary']) {
            const privacy = hit.privacyFlags as { allowGroupFinanceSummary?: boolean } | undefined;
            projected.privacyFlags = {
              allowGroupFinanceSummary: Boolean(privacy?.allowGroupFinanceSummary),
            };
          }
          return projected;
        },
      };
      return chain;
    },
    async create(docs: Array<Record<string, unknown>>) {
      const created = {
        ...cloneRow(docs[0]!),
        _id: new Types.ObjectId(),
        createdAt: new Date(clock.getTime()),
        updatedAt: new Date(clock.getTime()),
      };
      rows.push(created);
      return [cloneRow(created)];
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $inc?: Record<string, number> },
    ) =>
      makeChain(() => {
        const hit = rows.find((r) => matches(r, filter));
        if (!hit) return null;
        if (update.$set) Object.assign(hit, cloneRow(update.$set));
        if (update.$inc) {
          for (const [k, delta] of Object.entries(update.$inc)) {
            hit[k] = Number(hit[k] ?? 0) + delta;
          }
        }
        hit.updatedAt = new Date(clock.getTime());
        return cloneRow(hit);
      }),
  };

  const repository = createFirmSettingsRepository(
    modelStub as unknown as Model<FirmSettingsDocument>,
  );
  const auditService = createAuditEventService({
    async append(input) {
      const rec: AuditEventRecord = {
        id: new Types.ObjectId().toHexString(),
        firmId: input.firmId ? input.firmId.toHexString() : null,
        actorType: input.actorType,
        actorUserId: input.actorUserId ? input.actorUserId.toHexString() : null,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        summary: input.summary,
        before: input.before ? (cloneValue(input.before) as Record<string, unknown>) : null,
        after: input.after ? (cloneValue(input.after) as Record<string, unknown>) : null,
        requestId: input.requestId,
        createdAt: new Date(clock.getTime()),
      };
      audits.push(rec);
      return rec;
    },
  });

  const service = createFirmSettingsService({
    store: { repository },
    firmSummary: {
      async findShortCodeByFirmId(firmId) {
        return firmId === FIRM_A ? 'FA' : 'FB';
      },
    },
    auditService,
    auditReader: {
      async listForFirmSettings(firmId, params) {
        const filtered = audits
          .filter((a) => a.firmId === firmId && a.targetType === FIRM_SETTINGS_AUDIT_TARGET_TYPE)
          .sort((a, b) =>
            params.sortOrder === 'asc'
              ? a.createdAt.getTime() - b.createdAt.getTime()
              : b.createdAt.getTime() - a.createdAt.getTime(),
          );
        const start = (params.page - 1) * params.limit;
        return {
          items: filtered.slice(start, start + params.limit),
          total: filtered.length,
        };
      },
    },
    now: () => new Date(clock.getTime()),
  });

  return {
    rows,
    audits,
    repository,
    service,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('firm_settings governance model, service & platform opt-in gate (019.3)', () => {
  it('validates scheduledApprovalChanges on FirmSettingsModel and rejects unknown keys or invalid dates', async () => {
    const validDoc = new FirmSettingsModel({
      firmId: new Types.ObjectId(FIRM_A),
      scheduledApprovalChanges: {
        creditNote: {
          targetValue: false,
          effectiveFrom: '2027-02-01',
          scheduledAt: FIXED_NOW,
          scheduledBy: new Types.ObjectId(ADMIN_A),
          reason: 'Upcoming February workflow update',
        },
      },
    });
    await expect(validDoc.validate()).resolves.toBeUndefined();

    const badDateDoc = new FirmSettingsModel({
      firmId: new Types.ObjectId(FIRM_A),
      scheduledApprovalChanges: {
        expense: {
          targetValue: true,
          effectiveFrom: '2027-02-30',
          scheduledAt: FIXED_NOW,
          scheduledBy: new Types.ObjectId(ADMIN_A),
          reason: 'Impossible date check',
        },
      },
    });
    await expect(badDateDoc.validate()).rejects.toThrow(/effectiveFrom|YYYY-MM-DD/i);

    const badKeyDoc = new FirmSettingsModel({
      firmId: new Types.ObjectId(FIRM_A),
      scheduledApprovalChanges: {
        unknownFlag: {
          targetValue: true,
          effectiveFrom: '2027-02-01',
          scheduledAt: FIXED_NOW,
          scheduledBy: new Types.ObjectId(ADMIN_A),
          reason: 'Unknown flag key test',
        },
      } as never,
    });
    await expect(badKeyDoc.validate()).rejects.toThrow(/StrictModeError|unknownFlag/i);
  });

  it('supports strict Zod validation for approval & privacy toggle payloads', () => {
    expect(
      updateFirmApprovalFlagsSchema.safeParse({
        expectedVersion: 1,
        approvalFlags: { expense: true },
        reason: 'Require partner approval for expenses',
      }).success,
    ).toBe(true);

    // Rejects firmId spoofing, empty approvalFlags, short reason, and non-boolean flag
    expect(
      updateFirmApprovalFlagsSchema.safeParse({
        expectedVersion: 1,
        firmId: FIRM_B,
        approvalFlags: { expense: true },
        reason: 'Spoof attempt',
      }).success,
    ).toBe(false);
    expect(
      updateFirmApprovalFlagsSchema.safeParse({
        expectedVersion: 1,
        approvalFlags: {},
        reason: 'Empty flags',
      }).success,
    ).toBe(false);
    expect(
      updateFirmApprovalFlagsSchema.safeParse({
        expectedVersion: 1,
        approvalFlags: { expense: 'yes' },
        reason: 'Bad type',
      }).success,
    ).toBe(false);
    expect(
      updateFirmPrivacyFlagsSchema.safeParse({
        expectedVersion: 1,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'No',
      }).success,
    ).toBe(false);
  });

  it('handles future scheduling, immediate override clearing, backdate rejection, and OOS-16 audit trail', async () => {
    const h = buildGovernanceHarness();
    const ctxA = buildFirmCtx(FIRM_A, ADMIN_A, 'FA');

    // Initialize default settings (v1)
    const initial = await h.service.getFirmSettings(ctxA);
    expect(initial.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
    expect(initial.scheduledApprovalChanges).toEqual({});

    // Backdated effectiveFrom rejected (400) without mutating or auditing
    await expect(
      h.service.updateFirmApprovalFlags(
        {
          expectedVersion: 1,
          approvalFlags: { expense: true },
          effectiveFrom: '2026-12-30',
          reason: 'Should fail because past date',
        },
        ctxA,
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });
    expect(h.audits).toHaveLength(0);

    // Schedule creditNote=false & expense=true prospectively (2027-02-01)
    const scheduled = await h.service.updateFirmApprovalFlags(
      {
        expectedVersion: 1,
        approvalFlags: { creditNote: false, expense: true },
        effectiveFrom: '2027-02-01',
        reason: 'FY Q4 policy rollout',
      },
      ctxA,
    );
    expect(scheduled.version).toBe(2);
    // Base active flags remain unchanged until 2027-02-01
    expect(scheduled.approvalFlags.creditNote).toBe(true);
    expect(scheduled.approvalFlags.expense).toBe(false);
    expect(scheduled.scheduledApprovalChanges.creditNote?.targetValue).toBe(false);
    expect(scheduled.scheduledApprovalChanges.creditNote?.effectiveFrom).toBe('2027-02-01');
    expect(scheduled.scheduledApprovalChanges.creditNote?.scheduledBy).toBe(ADMIN_A);
    expect(scheduled.scheduledApprovalChanges.expense?.targetValue).toBe(true);
    expect(scheduled.lastPolicyChangeAt).toEqual(FIXED_NOW);

    // Immediate update on expense=true updates active flag and clears scheduled expense only
    h.advanceClock(60_000);
    const immediate = await h.service.updateFirmApprovalFlags(
      {
        expectedVersion: 2,
        approvalFlags: { expense: true },
        reason: 'Enable expense approval immediately',
      },
      ctxA,
    );
    expect(immediate.version).toBe(3);
    expect(immediate.approvalFlags.expense).toBe(true);
    expect(immediate.scheduledApprovalChanges.expense).toBeUndefined();
    expect(immediate.scheduledApprovalChanges.creditNote?.targetValue).toBe(false);

    // Audit records exact before/after, mode, effectiveFrom, reason, zero IP/device
    expect(h.audits).toHaveLength(2);
    expect(h.audits[0]!.action).toBe('firm_settings.approval_flags_updated');
    expect(h.audits[0]!.after?.mode).toBe('scheduled');
    expect(h.audits[0]!.after?.effectiveFrom).toBe('2027-02-01');
    expect(h.audits[1]!.after?.mode).toBe('immediate');
    expect(h.audits[1]!.after?.reason).toBe('Enable expense approval immediately');

    const serialized = JSON.stringify(h.audits).toLowerCase();
    for (const forbidden of ['ipaddress', '"ip"', 'useragent', 'deviceid']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('toggles privacyFlags with actor/timestamp metadata, optimistic 409 lock, and RBAC checks', async () => {
    const h = buildGovernanceHarness();
    const ctxAdminA = buildFirmCtx(FIRM_A, ADMIN_A, 'FA');
    const ctxUserA = buildFirmCtx(FIRM_A, USER_A, 'FA', 'user');
    const ctxStaffA = buildFirmCtx(FIRM_A, STAFF_A, 'FA', 'staff');

    const initial = await h.service.getFirmSettings(ctxAdminA);
    expect(initial.privacyFlags.allowGroupFinanceSummary).toBe(false);
    expect(initial.allowGroupFinanceSummaryUpdatedAt).toBeNull();
    expect(initial.allowGroupFinanceSummaryUpdatedBy).toBeNull();

    // Non-admin firm users cannot mutate toggles or read governance audit trail
    await expect(
      h.service.updateFirmApprovalFlags(
        { expectedVersion: 1, approvalFlags: { expense: true }, reason: 'User attempt' },
        ctxUserA,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      h.service.updateFirmPrivacyFlags(
        {
          expectedVersion: 1,
          privacyFlags: { allowGroupFinanceSummary: true },
          reason: 'Staff attempt',
        },
        ctxStaffA,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      h.service.listFirmSettingsAuditEvents({ page: 1, limit: 20, sortOrder: 'desc' }, ctxUserA),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Opt in (v1 -> v2)
    const optedIn = await h.service.updateFirmPrivacyFlags(
      {
        expectedVersion: 1,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Group CFO monthly aggregate review',
      },
      ctxAdminA,
    );
    expect(optedIn.version).toBe(2);
    expect(optedIn.privacyFlags.allowGroupFinanceSummary).toBe(true);
    expect(optedIn.allowGroupFinanceSummaryUpdatedAt).toEqual(FIXED_NOW);
    expect(optedIn.allowGroupFinanceSummaryUpdatedBy).toBe(ADMIN_A);

    // Stale optimistic version returns 409 CONFLICT_STALE_VERSION
    await expect(
      h.service.updateFirmPrivacyFlags(
        {
          expectedVersion: 1,
          privacyFlags: { allowGroupFinanceSummary: false },
          reason: 'Stale write attempt',
        },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

    // Opt back out (v2 -> v3)
    h.advanceClock(120_000);
    const optedOut = await h.service.updateFirmPrivacyFlags(
      {
        expectedVersion: 2,
        privacyFlags: { allowGroupFinanceSummary: false },
        reason: 'Revoke group summary visibility',
      },
      ctxAdminA,
    );
    expect(optedOut.version).toBe(3);
    expect(optedOut.privacyFlags.allowGroupFinanceSummary).toBe(false);

    // Firm A audit trail excludes Firm B
    const ctxAdminB = buildFirmCtx(FIRM_B, ADMIN_B, 'FB');
    await h.service.updateFirmPrivacyFlags(
      {
        expectedVersion: 1,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Firm B opt-in',
      },
      ctxAdminB,
    );

    const listA = await h.service.listFirmSettingsAuditEvents(
      { page: 1, limit: 10, sortOrder: 'desc' },
      ctxAdminA,
    );
    expect(listA.meta.total).toBe(2);
    expect(listA.items.every((item) => item.firmId === FIRM_A)).toBe(true);
    expect(listA.items[0]!.before?.allowGroupFinanceSummary).toBe(true);
    expect(listA.items[0]!.after?.allowGroupFinanceSummary).toBe(false);
    expect(listA.items[0]!.after?.reason).toBe('Revoke group summary visibility');
  });

  it('enforces platform-only opt-in gate with minimal projection and fail-closed defaults', async () => {
    const h = buildGovernanceHarness();
    const ctxAdminA = buildFirmCtx(FIRM_A, ADMIN_A, 'FA');
    const platformCtx = buildPlatformCtx();

    // Rejects firm TenantContext
    await expect(
      h.service.checkPlatformGroupFinanceSummaryOptIn(
        ctxAdminA as unknown as ReturnType<typeof buildPlatformCtx>,
        FIRM_A,
        'active',
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });

    // Uninitialized firm fails closed (FIRM_OPTED_OUT)
    expect(await h.repository.findPrivacyFlagsForPlatformGate('not-an-object-id')).toBeNull();
    expect(
      await h.service.checkPlatformGroupFinanceSummaryOptIn(platformCtx, FIRM_A, 'active'),
    ).toEqual({
      allowed: false,
      reason: 'FIRM_OPTED_OUT',
      summaryScope: 'none',
      underlyingDetailsAccessible: false,
    });

    // Save private PAN/bank fields on Firm A, keep opt-in false
    await h.service.updateFirmProfileSettings(
      {
        expectedVersion: 1,
        pan: 'ABCDE1234F',
        primaryGstin: '27ABCDE1234F1Z5',
        bankAccount: {
          accountHolderName: 'Firm A Legal LLP',
          bankName: 'HDFC Bank',
          branchName: 'Fort',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
          accountType: 'current',
        },
      },
      ctxAdminA,
    );

    // Minimal projection leaks ZERO PAN/GSTIN/bank fields
    const gateProjection = await h.repository.findPrivacyFlagsForPlatformGate(FIRM_A);
    expect(gateProjection).toEqual({
      firmId: FIRM_A,
      privacyFlags: { allowGroupFinanceSummary: false },
    });
    expect(Object.keys(gateProjection!)).toEqual(['firmId', 'privacyFlags']);

    // Opt in -> aggregatedSummaryOnly only, suspended -> denied
    await h.service.updateFirmPrivacyFlags(
      {
        expectedVersion: 2,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Explicit opt-in for group dashboard',
      },
      ctxAdminA,
    );
    expect(
      await h.service.checkPlatformGroupFinanceSummaryOptIn(platformCtx, FIRM_A, 'active'),
    ).toEqual({
      allowed: true,
      reason: 'EXPLICIT_FIRM_OPT_IN',
      summaryScope: 'aggregatedSummaryOnly',
      underlyingDetailsAccessible: false,
    });
    expect(
      await h.service.checkPlatformGroupFinanceSummaryOptIn(platformCtx, FIRM_A, 'suspended'),
    ).toEqual({
      allowed: false,
      reason: 'FIRM_NOT_ACTIVE',
      summaryScope: 'none',
      underlyingDetailsAccessible: false,
    });
  });
});
