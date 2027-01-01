import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { STARTER_ROLE_TEMPLATE_PRESETS } from '@/constants/permissions.js';
import type { SequenceCounterDocument } from '@/models/documents-audit/sequenceCounter.model.js';
import type { FirmSettingsDocument } from '@/models/platform/firmSettings.model.js';
import { createFirmSettingsRepository } from '@/repositories/firmSettings.repository.js';
import { type AuditEventRecord, createAuditEventService } from '@/services/auditEvent.service.js';
import {
  createFirmSettingsService,
  FIRM_SETTINGS_AUDIT_TARGET_TYPE,
} from '@/services/firmSettings.service.js';
import {
  createPermissionEvaluationService,
  type PermissionRoleTemplateRecord,
  type PermissionUserAuthzRecord,
} from '@/services/permissionEvaluation.service.js';
import {
  createMongooseSequenceCounterStore,
  createSequenceCounterService,
} from '@/services/sequenceCounter.service.js';
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';
import { buildPlatformContextFromAuth, buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'e'.repeat(64),
  firmRefreshSecret: 'f'.repeat(64),
  platformAccessSecret: '1'.repeat(64),
  platformRefreshSecret: '2'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIXED_NOW = new Date('2026-12-31T10:00:00.000Z'); // 2026-12-31 15:30 IST

const FIRM_A = '686000000000000000000001';
const FIRM_B = '686000000000000000000002';
const ADMIN_A = '686000000000000000000101';
const ASSOC_A = '686000000000000000000102';
const ADMIN_B = '686000000000000000000201';
const SA_ID = '686000000000000000000901';

const TPL_ADMIN_A = '686000000000000000000801';
const TPL_ASSOC_A = '686000000000000000000802';
const TPL_ADMIN_B = '686000000000000000000803';

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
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

function makeChain(execFn: () => unknown) {
  const c = {
    select: () => c,
    sort: () => c,
    session: () => c,
    lean: () => c,
    exec: async () => execFn(),
  };
  return c;
}

function buildTenantCtx(firmId: string, actorId: string, firmCode: string, tplId: string) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      actorId,
      firmId,
      firmCode,
      sessionId: '686000000000000000000777',
      userType: 'firmAdmin',
      roleTemplateId: tplId,
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: `req-${firmCode}`, correlationId: `req-${firmCode}` },
  );
}

function buildExitGateHarness() {
  const settingsRows: Array<Record<string, unknown>> = [];
  const counterRows = new Map<string, Record<string, unknown>>();
  const audits: AuditEventRecord[] = [];
  let clock = new Date(FIXED_NOW.getTime());

  const matchesSettings = (row: Record<string, unknown>, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([k, v]) => {
      const actual = row[k];
      if (actual instanceof Types.ObjectId && v instanceof Types.ObjectId) {
        return actual.equals(v);
      }
      return actual === v;
    });

  const settingsModelStub = {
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
          const hit = settingsRows.find((r) => matchesSettings(r, filter));
          if (!hit) return null;
          if (!projection) return cloneRow(hit);
          const projected: Record<string, unknown> = { _id: cloneValue(hit._id) };
          if (projection.firmId) projected.firmId = cloneValue(hit.firmId);
          if (projection['privacyFlags.allowGroupFinanceSummary']) {
            const p = hit.privacyFlags as { allowGroupFinanceSummary?: boolean } | undefined;
            projected.privacyFlags = {
              allowGroupFinanceSummary: Boolean(p?.allowGroupFinanceSummary),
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
      settingsRows.push(created);
      return [cloneRow(created)];
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $inc?: Record<string, number> },
    ) =>
      makeChain(() => {
        const hit = settingsRows.find((r) => matchesSettings(r, filter));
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

  const counterKey = (filter: Record<string, unknown>) => {
    const firmId = filter.firmId instanceof Types.ObjectId ? filter.firmId.toHexString() : 'null';
    return `${String(filter.scopeType)}:${firmId}:${String(filter.numberType)}:${String(filter.financialYear)}`;
  };

  const counterModelStub = {
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = counterRows.get(counterKey(filter));
        return hit ? cloneRow(hit) : null;
      }),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = counterRows.get(counterKey(filter));
        if (!hit) return null;
        const formatted = filter['reservedCancelledNumbers.formattedNumber'];
        if (typeof formatted === 'string') {
          const list = (hit.reservedCancelledNumbers as Array<{ formattedNumber: string }>) ?? [];
          return list.some((item) => item.formattedNumber === formatted) ? { _id: hit._id } : null;
        }
        return { _id: hit._id };
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() =>
        [...counterRows.values()]
          .filter((row) => {
            if (filter.scopeType && row.scopeType !== filter.scopeType) return false;
            if (
              filter.firmId instanceof Types.ObjectId &&
              (!(row.firmId instanceof Types.ObjectId) || !row.firmId.equals(filter.firmId))
            ) {
              return false;
            }
            if (filter.financialYear && row.financialYear !== filter.financialYear) return false;
            return true;
          })
          .map((row) => cloneRow(row)),
      ),
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: {
        $inc?: Record<string, number>;
        $setOnInsert?: Record<string, unknown>;
        $set?: Record<string, unknown>;
        $push?: { reservedCancelledNumbers?: Record<string, unknown> };
      },
      options?: { upsert?: boolean },
    ) =>
      makeChain(() => {
        const key = counterKey(filter);
        let row = counterRows.get(key);
        if (!row) {
          if (!options?.upsert) return null;
          row = {
            _id: new Types.ObjectId(),
            ...cloneRow(filter),
            ...cloneRow(update.$setOnInsert ?? {}),
            currentValue: 0,
            reservedCancelledNumbers: [],
            updatedAt: new Date(clock.getTime()),
          };
          counterRows.set(key, row);
        }
        if (update.$inc) {
          for (const [k, delta] of Object.entries(update.$inc)) {
            row[k] = Number(row[k] ?? 0) + delta;
          }
        }
        if (update.$set) Object.assign(row, cloneRow(update.$set));
        if (update.$push?.reservedCancelledNumbers) {
          const list = (row.reservedCancelledNumbers as Array<Record<string, unknown>>) ?? [];
          list.push(cloneRow(update.$push.reservedCancelledNumbers));
          row.reservedCancelledNumbers = list;
        }
        row.updatedAt = new Date(clock.getTime());
        return cloneRow(row);
      }),
  };

  const assocPerms = structuredClone(preset('seniorAssociate').permissions);
  assocPerms.FIRM_MASTER.VIEW = true;

  const templates = new Map<string, PermissionRoleTemplateRecord>([
    [
      TPL_ADMIN_A,
      {
        id: TPL_ADMIN_A,
        firmId: FIRM_A,
        name: 'Firm Admin A',
        isActive: true,
        permissions: structuredClone(preset('firmAdmin').permissions),
        fieldVisibilityDefaults: { ...preset('firmAdmin').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_ASSOC_A,
      {
        id: TPL_ASSOC_A,
        firmId: FIRM_A,
        name: 'Associate Masked',
        isActive: true,
        permissions: assocPerms,
        fieldVisibilityDefaults: {
          canViewInternalSynopsis: false,
          canViewBillingTotals: false,
          canViewProjectProfitLoss: false,
          canViewCounselFees: false,
          canViewTaxAndBankDetails: false,
          canViewAuditDiffs: false,
        },
      },
    ],
    [
      TPL_ADMIN_B,
      {
        id: TPL_ADMIN_B,
        firmId: FIRM_B,
        name: 'Firm Admin B',
        isActive: true,
        permissions: structuredClone(preset('firmAdmin').permissions),
        fieldVisibilityDefaults: { ...preset('firmAdmin').fieldVisibilityDefaults },
      },
    ],
  ]);

  const users = new Map<string, PermissionUserAuthzRecord>([
    [
      ADMIN_A,
      {
        id: ADMIN_A,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN_A,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
    [
      ASSOC_A,
      {
        id: ASSOC_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ASSOC_A,
        permissionOverrides: {},
        fieldVisibility: { canViewTaxAndBankDetails: false },
        assignedProjectIdsCache: [],
      },
    ],
    [
      ADMIN_B,
      {
        id: ADMIN_B,
        firmId: FIRM_B,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN_B,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
  ]);

  const permissionService = createPermissionEvaluationService({
    async findFirmStatus(firmId) {
      return firmId === FIRM_A || firmId === FIRM_B ? { id: firmId, status: 'active' } : null;
    },
    async findUserAuthzRecord(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? { ...u } : null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      const t = templates.get(roleTemplateId);
      return t && t.firmId === firmId ? { ...t } : null;
    },
  });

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

  const settingsRepository = createFirmSettingsRepository(
    settingsModelStub as unknown as Model<FirmSettingsDocument>,
  );

  const firmSettingsService = createFirmSettingsService({
    store: { repository: settingsRepository },
    firmSummary: {
      async findShortCodeByFirmId(firmId) {
        return firmId === FIRM_A ? 'FA' : firmId === FIRM_B ? 'FB' : null;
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

  const sequenceCounterService = createSequenceCounterService({
    store: createMongooseSequenceCounterStore(
      counterModelStub as unknown as Model<SequenceCounterDocument>,
    ),
    settingsPort: {
      async getNumberingPrefixes(firmId, fallbackFirmCode) {
        const row = settingsRows.find(
          (r) => r.firmId instanceof Types.ObjectId && r.firmId.toHexString() === firmId,
        );
        if (row?.numberingPrefixes) {
          return cloneValue(row.numberingPrefixes) as FirmSettingsDocument['numberingPrefixes'];
        }
        return {
          filePrefix: fallbackFirmCode ?? 'FILE',
          invoicePrefix: 'INV',
          receiptPrefix: 'RCPT',
          creditNotePrefix: 'CN',
          counselPaymentPrefix: 'CPAY',
          journalPrefix: 'JRN',
          adjustmentPrefix: 'ADJ',
          sequencePadding: 3,
          separator: '/',
        };
      },
    },
    auditService,
    now: () => new Date(clock.getTime()),
  });

  const app = createApp({
    logger: createLogger({ enabled: false }),
    enableOpenApiDocs: true,
    firmSettings: {
      firmSettingsService,
      sequenceCounterService,
      permissionService,
      jwtConfig: JWT_CONFIG,
    },
  });

  const tokenFor = (userId: string) => {
    const u = users.get(userId)!;
    return signFirmAccessToken(
      {
        sub: u.id,
        firmId: u.firmId,
        firmCode: u.firmId === FIRM_A ? 'FA' : 'FB',
        sid: '686000000000000000000777',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
  };

  const saToken = signPlatformAccessToken(
    {
      sub: SA_ID,
      sid: '686000000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );

  const platformCtx = buildPlatformContextFromAuth(
    {
      actorType: 'platformAdmin',
      actorId: SA_ID,
      firmId: null,
      sessionId: '686000000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: 'req-sa-exit', correlationId: 'req-sa-exit' },
  );

  return {
    app,
    audits,
    firmSettingsService,
    sequenceCounterService,
    tokenFor,
    saToken,
    platformCtx,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('Phase 019 two-firm exit-gate integration suite (TEN-03/04/05, OOS-11, C16-11, C22-05, RC-06, RBAC-007, OOS-16)', () => {
  it('enforces complete Firm A vs Firm B isolation across profile, FY numbering, reserved cancellations, policies, opt-in gate, masking, and audits', async () => {
    const h = buildExitGateHarness();
    const adminAToken = h.tokenFor(ADMIN_A);
    const assocAToken = h.tokenFor(ASSOC_A);
    const adminBToken = h.tokenFor(ADMIN_B);
    const ctxAdminA = buildTenantCtx(FIRM_A, ADMIN_A, 'FA', TPL_ADMIN_A);
    const ctxAdminB = buildTenantCtx(FIRM_B, ADMIN_B, 'FB', TPL_ADMIN_B);

    // --- 1. Independent Profile, Tax, Single Bank & Categories (TEN-03, OOS-11) ---
    const initA = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(initA.status).toBe(200);
    expect(initA.body.data.settings.version).toBe(1);
    expect(initA.body.data.settings.expenseCategories).toHaveLength(7);
    expect(initA.body.data.settings.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
    expect(initA.body.data.settings.privacyFlags).toEqual({ allowGroupFinanceSummary: false });

    const patchProfileA = await request(h.app)
      .patch('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        officeAddress: {
          line1: '101 Fort Chambers',
          line2: 'Dalal Street',
          city: 'Mumbai',
          state: 'Maharashtra',
          stateCode: '27',
          pincode: '400001',
          country: 'India',
        },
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
        invoiceTermsAndConditions: 'Payment due within 30 days.',
        expenseCategories: [
          ...initA.body.data.settings.expenseCategories,
          { code: 'TRAVEL_LOCAL', label: 'Local Travel', isSystemDefault: false, isActive: true },
        ],
      });
    expect(patchProfileA.status).toBe(200);
    expect(patchProfileA.body.data.settings.version).toBe(2);
    expect(patchProfileA.body.data.settings.expenseCategories).toHaveLength(8);

    // Firm B remains at clean version 1 defaults with zero Firm A data
    const initB = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(initB.status).toBe(200);
    expect(initB.body.data.settings.version).toBe(1);
    expect(initB.body.data.settings.pan).toBeNull();
    expect(initB.body.data.settings.primaryGstin).toBeNull();
    expect(initB.body.data.settings.bankAccount).toBeNull();
    expect(initB.body.data.settings.expenseCategories).toHaveLength(7);

    // Stale expectedVersion=1 on Firm A rejected with 409 CONFLICT_STALE_VERSION
    const staleProfileA = await request(h.app)
      .patch('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        invoiceTermsAndConditions: 'Stale overwrite attempt',
      });
    expect(staleProfileA.status).toBe(409);
    expect(staleProfileA.body.error.code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);

    // --- 2. Independent FY Numbering, Prefixes & Reserved Cancellations (TEN-04, C16-11, D-08) ---
    const patchPrefixesA = await request(h.app)
      .patch('/api/v1/firm-settings/numbering')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 2,
        numberingPrefixes: {
          filePrefix: 'FA-FILE',
          invoicePrefix: 'FA-INV',
          receiptPrefix: 'FA-RCP',
        },
      });
    expect(patchPrefixesA.status).toBe(200);
    expect(patchPrefixesA.body.data.settings.version).toBe(3);

    const inv1 = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-12-31',
      explicitContext: ctxAdminA,
    });
    const inv2 = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-12-31',
      explicitContext: ctxAdminA,
    });
    const inv3 = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-12-31',
      explicitContext: ctxAdminA,
    });
    expect([inv1.formattedNumber, inv2.formattedNumber, inv3.formattedNumber]).toEqual([
      'FA-INV/2026-27/001',
      'FA-INV/2026-27/002',
      'FA-INV/2026-27/003',
    ]);

    // Permanently reserve cancelled 002 -> next allocation continues at 004
    const reserved = await h.sequenceCounterService.reserveCancelledFirmNumber({
      numberType: 'invoice',
      financialYear: '2026-27',
      sequenceValue: 2,
      formattedNumber: inv2.formattedNumber,
      reason: 'Cancelled draft number after client name correction',
      explicitContext: ctxAdminA,
    });
    expect(reserved.alreadyReserved).toBe(false);

    const inv4 = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-12-31',
      explicitContext: ctxAdminA,
    });
    expect(inv4.formattedNumber).toBe('FA-INV/2026-27/004');
    expect(
      await h.sequenceCounterService.isFirmNumberReservedCancelled({
        numberType: 'invoice',
        financialYear: '2026-27',
        formattedNumber: 'FA-INV/2026-27/002',
        explicitContext: ctxAdminA,
      }),
    ).toBe(true);

    // Roll into FY 2027-28 starting at 001
    const invNextFy = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2027-04-01',
      explicitContext: ctxAdminA,
    });
    expect(invNextFy.formattedNumber).toBe('FA-INV/2027-28/001');

    // Firm B independently starts at 001 with its own defaults
    const invB1 = await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-12-31',
      explicitContext: ctxAdminB,
    });
    expect(invB1.formattedNumber).toBe('INV/2026-27/001');

    const countersA = await request(h.app)
      .get('/api/v1/firm-settings/numbering/counters?financialYear=2026-27')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(countersA.status).toBe(200);
    const invCounterA = countersA.body.data.counters.find(
      (c: { numberType: string }) => c.numberType === 'invoice',
    );
    expect(invCounterA).toMatchObject({
      prefix: 'FA-INV',
      currentValue: 4,
      nextFormattedPreview: 'FA-INV/2026-27/005',
      reservedCancelledCount: 1,
    });

    const countersB = await request(h.app)
      .get('/api/v1/firm-settings/numbering/counters?financialYear=2026-27')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(countersB.status).toBe(200);
    const invCounterB = countersB.body.data.counters.find(
      (c: { numberType: string }) => c.numberType === 'invoice',
    );
    expect(invCounterB).toMatchObject({
      prefix: 'INV',
      currentValue: 1,
      nextFormattedPreview: 'INV/2026-27/002',
      reservedCancelledCount: 0,
    });

    // --- 3. Independent Policy Defaults, Prospective Scheduling & Opt-In Gate ---
    const backdated = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 3,
        approvalFlags: { expense: true },
        effectiveFrom: '2026-12-30',
        reason: 'Invalid past date test',
      });
    expect(backdated.status).toBe(400);

    const toggleExpenseA = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 3,
        approvalFlags: { expense: true },
        reason: 'Enable expense approval for Firm A',
      });
    expect(toggleExpenseA.status).toBe(200);
    expect(toggleExpenseA.body.data.settings.version).toBe(4);
    expect(toggleExpenseA.body.data.settings.approvalFlags.expense).toBe(true);

    h.advanceClock(60_000);
    const scheduleInvoiceA = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 4,
        approvalFlags: { invoiceFinalization: false },
        effectiveFrom: '2027-02-01',
        reason: 'Future invoice approval relaxation',
      });
    expect(scheduleInvoiceA.status).toBe(200);
    expect(scheduleInvoiceA.body.data.settings.version).toBe(5);
    expect(scheduleInvoiceA.body.data.settings.approvalFlags.invoiceFinalization).toBe(true);
    expect(
      scheduleInvoiceA.body.data.settings.scheduledApprovalChanges.invoiceFinalization
        .effectiveFrom,
    ).toBe('2027-02-01');

    h.advanceClock(60_000);
    const optInA = await request(h.app)
      .patch('/api/v1/firm-settings/privacy')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 5,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Group CFO aggregate visibility opt-in',
      });
    expect(optInA.status).toBe(200);
    expect(optInA.body.data.settings.version).toBe(6);

    // Super Admin opt-in gate: Firm A allows aggregatedSummaryOnly, Firm B remains denied
    expect(
      await h.firmSettingsService.checkPlatformGroupFinanceSummaryOptIn(
        h.platformCtx,
        FIRM_A,
        'active',
      ),
    ).toEqual({
      allowed: true,
      reason: 'EXPLICIT_FIRM_OPT_IN',
      summaryScope: 'aggregatedSummaryOnly',
      underlyingDetailsAccessible: false,
    });
    expect(
      await h.firmSettingsService.checkPlatformGroupFinanceSummaryOptIn(
        h.platformCtx,
        FIRM_B,
        'active',
      ),
    ).toEqual({
      allowed: false,
      reason: 'FIRM_OPTED_OUT',
      summaryScope: 'none',
      underlyingDetailsAccessible: false,
    });

    // --- 4. RBAC Masking & Audit Isolation (RBAC-007, OOS-16) ---
    const maskedViewA = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${assocAToken}`);
    expect(maskedViewA.status).toBe(200);
    expect(maskedViewA.body.data.settings.pan).not.toBe('ABCDE1234F');
    expect(maskedViewA.body.data.settings.primaryGstin).not.toBe('27ABCDE1234F1Z5');
    expect(maskedViewA.body.data.settings.bankAccount.accountNumber).not.toBe('123456789012');

    // Associate cannot mutate any settings endpoints
    for (const [path, body] of [
      ['/api/v1/firm-settings', { expectedVersion: 6, invoiceTermsAndConditions: 'No' }],
      [
        '/api/v1/firm-settings/numbering',
        { expectedVersion: 6, numberingPrefixes: { filePrefix: 'XX' } },
      ],
      [
        '/api/v1/firm-settings/approvals',
        { expectedVersion: 6, approvalFlags: { expense: false }, reason: 'Denied' },
      ],
      [
        '/api/v1/firm-settings/privacy',
        {
          expectedVersion: 6,
          privacyFlags: { allowGroupFinanceSummary: false },
          reason: 'Denied',
        },
      ],
    ] as const) {
      const denied = await request(h.app)
        .patch(path)
        .set('Authorization', `Bearer ${assocAToken}`)
        .send(body);
      expect(denied.status).toBe(403);
    }

    // Super Admin cannot access firm-private settings routes directly
    const saDenied = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${h.saToken}`);
    expect(saDenied.status).toBe(403);

    // Firm B audit trail has ZERO Firm A entries
    const auditB = await request(h.app)
      .get('/api/v1/firm-settings/audit-events')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(auditB.status).toBe(200);
    expect(auditB.body.data.items).toHaveLength(0);

    const auditA = await request(h.app)
      .get('/api/v1/firm-settings/audit-events')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(auditA.status).toBe(200);
    expect(auditA.body.data.items.length).toBeGreaterThanOrEqual(4);
    expect(auditA.body.data.items.every((e: { firmId: string }) => e.firmId === FIRM_A)).toBe(true);

    // OOS-16: Zero IP/device metadata across all API responses & audit records
    const combinedSerialized = JSON.stringify({
      initA: initA.body,
      patchProfileA: patchProfileA.body,
      countersA: countersA.body,
      auditA: auditA.body,
      maskedViewA: maskedViewA.body,
      rawAudits: h.audits,
    }).toLowerCase();
    for (const forbidden of ['ipaddress', '"ip"', 'useragent', 'deviceid']) {
      expect(combinedSerialized).not.toContain(forbidden);
    }
  });
});
