import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { STARTER_ROLE_TEMPLATE_PRESETS } from '@/constants/permissions.js';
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
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIXED_NOW = new Date('2026-12-31T10:00:00.000Z'); // 2026-12-31 15:30 IST

const FIRM_A = '683200000000000000000001';
const FIRM_B = '683200000000000000000002';
const ADMIN_A = '683200000000000000000101';
const ADMIN_A_NO_DIFFS = '683200000000000000000104';
const USER_A = '683200000000000000000102';
const STAFF_A = '683200000000000000000103';
const ADMIN_B = '683200000000000000000201';
const SA_ID = '683200000000000000000901';

const TPL_ADMIN_A = '683200000000000000000801';
const TPL_USER_A = '683200000000000000000802';
const TPL_STAFF_A = '683200000000000000000803';
const TPL_ADMIN_B = '683200000000000000000804';

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function makeChain(execFn: () => unknown) {
  const c = {
    select: () => c,
    session: () => c,
    lean: () => c,
    exec: async () => execFn(),
  };
  return c;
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

function buildGovernanceApiHarness() {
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
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = rows.find((r) => matches(r, filter));
        return hit ? cloneRow(hit) : null;
      }),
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

  const userPerms = structuredClone(preset('seniorAssociate').permissions);
  userPerms.FIRM_MASTER.VIEW = true;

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
      TPL_USER_A,
      {
        id: TPL_USER_A,
        firmId: FIRM_A,
        name: 'Senior Associate',
        isActive: true,
        permissions: userPerms,
        fieldVisibilityDefaults: { ...preset('seniorAssociate').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_STAFF_A,
      {
        id: TPL_STAFF_A,
        firmId: FIRM_A,
        name: 'Court Clerk',
        isActive: true,
        permissions: structuredClone(preset('courtClerk').permissions),
        fieldVisibilityDefaults: { ...preset('courtClerk').fieldVisibilityDefaults },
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
      ADMIN_A_NO_DIFFS,
      {
        id: ADMIN_A_NO_DIFFS,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN_A,
        permissionOverrides: {},
        fieldVisibility: { canViewAuditDiffs: false },
        assignedProjectIdsCache: [],
      },
    ],
    [
      USER_A,
      {
        id: USER_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_USER_A,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
    [
      STAFF_A,
      {
        id: STAFF_A,
        firmId: FIRM_A,
        userType: 'staff',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_STAFF_A,
        permissionOverrides: {},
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

  const firmSettingsService = createFirmSettingsService({
    store: {
      repository: createFirmSettingsRepository(modelStub as unknown as Model<FirmSettingsDocument>),
    },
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

  const app = createApp({
    logger: createLogger({ enabled: false }),
    enableOpenApiDocs: true,
    firmSettings: {
      firmSettingsService,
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
        sid: '683200000000000000000777',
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
      sid: '683200000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );

  return {
    app,
    audits,
    tokenFor,
    saToken,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('/api/v1/firm-settings governance toggle & audit endpoints (019.3)', () => {
  it('supports approval & privacy toggles, prospective scheduling, optimistic 409, audit diff redaction, cross-firm isolation, RBAC, OOS-16, and OpenAPI parity', async () => {
    const h = buildGovernanceApiHarness();
    const adminAToken = h.tokenFor(ADMIN_A);
    const adminANoDiffsToken = h.tokenFor(ADMIN_A_NO_DIFFS);
    const userAToken = h.tokenFor(USER_A);
    const staffAToken = h.tokenFor(STAFF_A);
    const adminBToken = h.tokenFor(ADMIN_B);

    // 1. GET /firm-settings returns effectiveApprovalFlags & approvalFlagAliases alongside defaults
    const getInit = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(getInit.status).toBe(200);
    expect(getInit.body.data.settings.version).toBe(1);
    expect(getInit.body.data.settings.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
    expect(getInit.body.data.settings.privacyFlags).toEqual({
      allowGroupFinanceSummary: false,
    });
    expect(getInit.body.data.effectiveApprovalFlags.aliases).toEqual({
      expenseRequiresApproval: false,
      counselFeeOverrideRequiresApproval: true,
      invoiceFinalizationRequiresApproval: true,
      financialAdjustmentRequiresApproval: true,
      creditNoteRequiresApproval: true,
    });
    expect(getInit.body.data.approvalFlagAliases).toEqual({
      expense: 'expenseRequiresApproval',
      counselFeeOverride: 'counselFeeOverrideRequiresApproval',
      invoiceFinalization: 'invoiceFinalizationRequiresApproval',
      financialAdjustment: 'financialAdjustmentRequiresApproval',
      creditNote: 'creditNoteRequiresApproval',
    });

    // 2. Immediate approval flag toggle (v1 -> v2)
    const patchImmediate = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        approvalFlags: { expense: true, creditNote: false },
        reason: 'Immediate governance adjustment for Firm A',
      });
    expect(patchImmediate.status).toBe(200);
    expect(patchImmediate.body.data.settings.version).toBe(2);
    expect(patchImmediate.body.data.settings.approvalFlags.expense).toBe(true);
    expect(patchImmediate.body.data.settings.approvalFlags.creditNote).toBe(false);
    expect(patchImmediate.body.data.effectiveApprovalFlags.flags.expense).toBe(true);

    // 3. Future-dated approval flag scheduling preserves current active flag (v2 -> v3)
    h.advanceClock(60_000);
    const patchScheduled = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 2,
        approvalFlags: { financialAdjustment: false },
        effectiveFrom: '2027-02-01',
        reason: 'Scheduled February workflow transition',
      });
    expect(patchScheduled.status).toBe(200);
    expect(patchScheduled.body.data.settings.version).toBe(3);
    expect(patchScheduled.body.data.settings.approvalFlags.financialAdjustment).toBe(true);
    expect(
      patchScheduled.body.data.settings.scheduledApprovalChanges.financialAdjustment.targetValue,
    ).toBe(false);
    expect(
      patchScheduled.body.data.settings.scheduledApprovalChanges.financialAdjustment.effectiveFrom,
    ).toBe('2027-02-01');

    // 4. Backdated effectiveFrom returns 400 VALIDATION_ERROR
    const backdated = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 3,
        approvalFlags: { invoiceFinalization: false },
        effectiveFrom: '2026-12-30',
        reason: 'Attempting invalid backdated toggle',
      });
    expect(backdated.status).toBe(400);
    expect(backdated.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // 5. Stale optimistic lock returns 409 CONFLICT_STALE_VERSION
    const staleApprovals = await request(h.app)
      .patch('/api/v1/firm-settings/approvals')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 2,
        approvalFlags: { invoiceFinalization: false },
        reason: 'Stale approval toggle attempt',
      });
    expect(staleApprovals.status).toBe(409);
    expect(staleApprovals.body.error.code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);

    // 6. Privacy flag opt-in toggle (v3 -> v4) & stale 409
    h.advanceClock(60_000);
    const patchPrivacy = await request(h.app)
      .patch('/api/v1/firm-settings/privacy')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 3,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Enable aggregated group summary for Firm A',
      });
    expect(patchPrivacy.status).toBe(200);
    expect(patchPrivacy.body.data.settings.version).toBe(4);
    expect(patchPrivacy.body.data.settings.privacyFlags.allowGroupFinanceSummary).toBe(true);
    expect(patchPrivacy.body.data.settings.allowGroupFinanceSummaryUpdatedBy).toBe(ADMIN_A);

    const stalePrivacy = await request(h.app)
      .patch('/api/v1/firm-settings/privacy')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 3,
        privacyFlags: { allowGroupFinanceSummary: false },
        reason: 'Stale privacy toggle attempt',
      });
    expect(stalePrivacy.status).toBe(409);
    expect(stalePrivacy.body.error.code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);

    // 7. Firm B creates its own audit event (strict tenant isolation)
    const patchFirmB = await request(h.app)
      .patch('/api/v1/firm-settings/privacy')
      .set('Authorization', `Bearer ${adminBToken}`)
      .send({
        expectedVersion: 1,
        privacyFlags: { allowGroupFinanceSummary: true },
        reason: 'Firm B independent opt-in',
      });
    expect(patchFirmB.status).toBe(200);

    // 8. GET /audit-events with canViewAuditDiffs=true returns full diffs, zero IP/device, Firm A only
    const auditsFull = await request(h.app)
      .get('/api/v1/firm-settings/audit-events?page=1&limit=10&sortOrder=desc')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(auditsFull.status).toBe(200);
    expect(auditsFull.body.meta).toMatchObject({ page: 1, limit: 10, total: 3, totalPages: 1 });
    expect(auditsFull.body.data.items.every((e: { firmId: string }) => e.firmId === FIRM_A)).toBe(
      true,
    );
    expect(auditsFull.body.data.items[0].action).toBe('firm_settings.privacy_flags_updated');
    expect(auditsFull.body.data.items[0].before).toEqual({
      allowGroupFinanceSummary: false,
      version: 3,
    });
    expect(auditsFull.body.data.items[0].after).toEqual({
      allowGroupFinanceSummary: true,
      reason: 'Enable aggregated group summary for Firm A',
      version: 4,
    });

    const rawAuditText = JSON.stringify(auditsFull.body).toLowerCase();
    for (const forbidden of ['ipaddress', '"ip"', 'useragent', 'deviceid']) {
      expect(rawAuditText).not.toContain(forbidden);
    }

    // 9. GET /audit-events with canViewAuditDiffs=false strips before/after (RBAC-007)
    const auditsRedacted = await request(h.app)
      .get('/api/v1/firm-settings/audit-events')
      .set('Authorization', `Bearer ${adminANoDiffsToken}`);
    expect(auditsRedacted.status).toBe(200);
    expect(auditsRedacted.body.data.items).toHaveLength(3);
    for (const item of auditsRedacted.body.data.items as Array<Record<string, unknown>>) {
      expect(item).not.toHaveProperty('before');
      expect(item).not.toHaveProperty('after');
    }

    // 10. RBAC & tenant spoofing protections
    for (const token of [userAToken, staffAToken, h.saToken]) {
      const r1 = await request(h.app)
        .patch('/api/v1/firm-settings/approvals')
        .set('Authorization', `Bearer ${token}`)
        .send({ expectedVersion: 4, approvalFlags: { expense: false }, reason: 'Denied role' });
      expect(r1.status).toBe(403);

      const r2 = await request(h.app)
        .patch('/api/v1/firm-settings/privacy')
        .set('Authorization', `Bearer ${token}`)
        .send({
          expectedVersion: 4,
          privacyFlags: { allowGroupFinanceSummary: false },
          reason: 'Denied role',
        });
      expect(r2.status).toBe(403);

      const r3 = await request(h.app)
        .get('/api/v1/firm-settings/audit-events')
        .set('Authorization', `Bearer ${token}`);
      expect(r3.status).toBe(403);
    }

    const spoofHeader = await request(h.app)
      .patch('/api/v1/firm-settings/privacy')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('x-firm-id', FIRM_B)
      .send({
        expectedVersion: 4,
        privacyFlags: { allowGroupFinanceSummary: false },
        reason: 'Header spoof attempt',
      });
    expect(spoofHeader.status).toBe(403);
    expect(spoofHeader.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    const unauth = await request(h.app).get('/api/v1/firm-settings/audit-events');
    expect(unauth.status).toBe(401);

    // 11. Zero hard-delete routes exist
    expect(
      (
        await request(h.app)
          .delete('/api/v1/firm-settings/approvals')
          .set('Authorization', `Bearer ${adminAToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .delete('/api/v1/firm-settings/privacy')
          .set('Authorization', `Bearer ${adminAToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .delete('/api/v1/firm-settings/audit-events')
          .set('Authorization', `Bearer ${adminAToken}`)
      ).status,
    ).toBe(404);

    // 12. OpenAPI 3.1 parity
    const openapiRes = await request(h.app).get('/api/v1/openapi.json');
    expect(openapiRes.status).toBe(200);
    expect(openapiRes.body.paths['/api/v1/firm-settings/approvals']?.patch).toBeDefined();
    expect(openapiRes.body.paths['/api/v1/firm-settings/privacy']?.patch).toBeDefined();
    expect(openapiRes.body.paths['/api/v1/firm-settings/audit-events']?.get).toBeDefined();
  });
});
