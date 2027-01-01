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
import { createFirmSettingsService } from '@/services/firmSettings.service.js';
import {
  createPermissionEvaluationService,
  type PermissionRoleTemplateRecord,
  type PermissionUserAuthzRecord,
} from '@/services/permissionEvaluation.service.js';
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: '1'.repeat(64),
  firmRefreshSecret: '2'.repeat(64),
  platformAccessSecret: '3'.repeat(64),
  platformRefreshSecret: '4'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '682000000000000000000001';
const FIRM_B = '682000000000000000000002';
const ADMIN_A = '682000000000000000000101';
const VIEWER_A = '682000000000000000000102';
const STAFF_A = '682000000000000000000103';
const ADMIN_B = '682000000000000000000201';
const SA_ID = '682000000000000000000901';

const TPL_ADMIN_A = '682000000000000000000801';
const TPL_VIEWER_A = '682000000000000000000802';
const TPL_STAFF_A = '682000000000000000000803';
const TPL_ADMIN_B = '682000000000000000000804';

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function makeChain(execFn: () => unknown) {
  const c = {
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

function buildApiHarness() {
  const rows: Array<Record<string, unknown>> = [];
  const audits: AuditEventRecord[] = [];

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
        createdAt: new Date('2026-12-31T10:00:00.000Z'),
        updatedAt: new Date('2026-12-31T10:00:00.000Z'),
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
        hit.updatedAt = new Date('2026-12-31T11:00:00.000Z');
        return cloneRow(hit);
      }),
  };

  const viewerPerms = structuredClone(preset('seniorAssociate').permissions);
  viewerPerms.FIRM_MASTER.VIEW = true;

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
      TPL_VIEWER_A,
      {
        id: TPL_VIEWER_A,
        firmId: FIRM_A,
        name: 'Viewer Masked',
        isActive: true,
        permissions: viewerPerms,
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
      TPL_STAFF_A,
      {
        id: TPL_STAFF_A,
        firmId: FIRM_A,
        name: 'Staff No View',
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
      VIEWER_A,
      {
        id: VIEWER_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_VIEWER_A,
        permissionOverrides: {},
        fieldVisibility: { canViewTaxAndBankDetails: false },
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
        before: input.before,
        after: input.after,
        requestId: input.requestId,
        createdAt: input.createdAt,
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
        sid: '682000000000000000000777',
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
      sid: '682000000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );

  return { app, audits, tokenFor, saToken };
}

describe('/api/v1/firm-settings integration suite (019.1)', () => {
  it('supports GET defaults, PATCH profile/bank/GSTIN/PAN/terms/categories, optimistic 409, RBAC-007 masking, tenant isolation, OOS-11 guards, and OpenAPI parity', async () => {
    const h = buildApiHarness();
    const adminAToken = h.tokenFor(ADMIN_A);
    const viewerAToken = h.tokenFor(VIEWER_A);
    const staffAToken = h.tokenFor(STAFF_A);
    const adminBToken = h.tokenFor(ADMIN_B);

    // 1. Firm Admin A loads initialized defaults (version 1)
    const getInit = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(getInit.status).toBe(200);
    expect(getInit.body.data.settings.firmId).toBe(FIRM_A);
    expect(getInit.body.data.settings.version).toBe(1);
    expect(getInit.body.data.settings.currency).toBe('INR');
    expect(getInit.body.data.settings.timezone).toBe('Asia/Kolkata');
    expect(getInit.body.data.settings.financialYearStartMonth).toBe(4);
    expect(getInit.body.data.settings.expenseCategories).toHaveLength(7);
    expect(getInit.body.data.settings.approvalFlags.expense).toBe(false);
    expect(getInit.body.data.settings.approvalFlags.invoiceFinalization).toBe(true);
    expect(getInit.body.data.settings.privacyFlags.allowGroupFinanceSummary).toBe(false);

    // 2. Firm Admin A updates profile/bank/GSTIN/PAN/terms/categories -> version 2
    const patchOk = await request(h.app)
      .patch('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        officeAddress: {
          line1: '101 Chambers',
          city: 'Mumbai',
          state: 'Maharashtra',
          stateCode: '27',
          pincode: '400001',
        },
        contact: { phone: '+91-22-40001234', email: 'desk@fa.in' },
        pan: 'ABCDE1234F',
        primaryGstin: '27ABCDE1234F1Z5',
        bankAccount: {
          accountHolderName: 'Firm A LLP',
          bankName: 'HDFC Bank',
          branchName: 'Fort',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
          accountType: 'current',
        },
        invoiceTermsAndConditions: 'Pay within 30 days',
        defaultInvoiceDueDays: 21,
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.data.settings.version).toBe(2);
    expect(patchOk.body.data.settings.pan).toBe('ABCDE1234F');
    expect(patchOk.body.data.settings.primaryGstin).toBe('27ABCDE1234F1Z5');
    expect(patchOk.body.data.settings.bankAccount.accountNumber).toBe('123456789012');

    // 3. Stale expectedVersion -> 409 CONFLICT_STALE_VERSION
    const stale = await request(h.app)
      .patch('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ expectedVersion: 1, defaultInvoiceDueDays: 45 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);

    // 4. OOS-11 & locked-locale rejections -> 400 VALIDATION_ERROR
    for (const badBody of [
      { expectedVersion: 2, bankAccounts: [] },
      { expectedVersion: 2, secondaryGstin: '27ABCDE1234F1Z5' },
      { expectedVersion: 2, currency: 'USD' },
      { expectedVersion: 2, financialYearStartMonth: 1 },
      { expectedVersion: 2, pan: 'ABCDE1234F', primaryGstin: '27ZZZZZ9999Z1Z5' },
    ]) {
      const res = await request(h.app)
        .patch('/api/v1/firm-settings')
        .set('Authorization', `Bearer ${adminAToken}`)
        .send(badBody);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }

    // 5. RBAC-007 & TEN-03 masking: user with FIRM_MASTER.VIEW + canViewTaxAndBankDetails=false gets MASKED fields
    const maskedGet = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${viewerAToken}`);
    expect(maskedGet.status).toBe(200);
    expect(maskedGet.body.data.settings.pan).toBe('XXXXXX234F');
    expect(maskedGet.body.data.settings.primaryGstin).toBe('27XXXXXXXXXX1Z5');
    expect(maskedGet.body.data.settings.bankAccount.accountNumber).toBe('********9012');
    expect(maskedGet.body.data.settings.bankAccount.ifscCode).toBe('HDFC*******');
    const maskedRaw = JSON.stringify(maskedGet.body);
    expect(maskedRaw).not.toContain('ABCDE1234F');
    expect(maskedRaw).not.toContain('27ABCDE1234F1Z5');
    expect(maskedRaw).not.toContain('123456789012');
    expect(maskedRaw).not.toContain('HDFC0001234');

    // 6. Non-admin PATCH -> 403; staff without VIEW -> 403; platformAdmin -> 403
    expect(
      (
        await request(h.app)
          .patch('/api/v1/firm-settings')
          .set('Authorization', `Bearer ${viewerAToken}`)
          .send({ expectedVersion: 2, defaultInvoiceDueDays: 10 })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/api/v1/firm-settings')
          .set('Authorization', `Bearer ${staffAToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/api/v1/firm-settings')
          .set('Authorization', `Bearer ${h.saToken}`)
      ).status,
    ).toBe(403);

    // 7. Spoofed firmId/x-firm-id -> 403 TENANT_ISOLATION_VIOLATION
    const spoofHeader = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('x-firm-id', FIRM_B);
    expect(spoofHeader.status).toBe(403);
    expect(spoofHeader.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    const spoofBody = await request(h.app)
      .patch('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ expectedVersion: 2, firmId: FIRM_B, defaultInvoiceDueDays: 10 });
    expect(spoofBody.status).toBe(403);
    expect(spoofBody.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    // 8. Firm Admin B sees strictly Firm B's isolated defaults (zero Firm A data)
    const firmBGet = await request(h.app)
      .get('/api/v1/firm-settings')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(firmBGet.status).toBe(200);
    expect(firmBGet.body.data.settings.firmId).toBe(FIRM_B);
    expect(firmBGet.body.data.settings.version).toBe(1);
    expect(firmBGet.body.data.settings.pan).toBeNull();
    expect(firmBGet.body.data.settings.bankAccount).toBeNull();
    expect(firmBGet.body.data.settings.numberingPrefixes.filePrefix).toBe('FB');

    // 9. Zero DELETE hard-delete route
    expect(
      (
        await request(h.app)
          .delete('/api/v1/firm-settings')
          .set('Authorization', `Bearer ${adminAToken}`)
      ).status,
    ).toBe(404);

    // 10. OpenAPI 3.1 parity includes /api/v1/firm-settings (GET & PATCH)
    const specRes = await request(h.app).get('/api/v1/openapi.json');
    expect(specRes.status).toBe(200);
    expect(specRes.body.paths['/api/v1/firm-settings'].get).toBeDefined();
    expect(specRes.body.paths['/api/v1/firm-settings'].patch).toBeDefined();

    // 11. OOS-16 & RBAC-007 audit hygiene
    expect(h.audits).toHaveLength(1);
    const auditRaw = JSON.stringify(h.audits[0]);
    expect(auditRaw).not.toContain('ABCDE1234F');
    expect(auditRaw).not.toContain('123456789012');
    expect(auditRaw).not.toContain('ipAddress');
    expect(auditRaw).not.toContain('userAgent');
  });
});
