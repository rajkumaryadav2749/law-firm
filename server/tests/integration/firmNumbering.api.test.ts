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
import { createFirmSettingsService } from '@/services/firmSettings.service.js';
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
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '685000000000000000000001';
const FIRM_B = '685000000000000000000002';
const ADMIN_A = '685000000000000000000101';
const USER_A = '685000000000000000000102';
const STAFF_A = '685000000000000000000103';
const ADMIN_B = '685000000000000000000201';
const SA_ID = '685000000000000000000901';

const TPL_ADMIN_A = '685000000000000000000801';
const TPL_USER_A = '685000000000000000000802';
const TPL_STAFF_A = '685000000000000000000803';
const TPL_ADMIN_B = '685000000000000000000804';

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
    sort: () => c,
    session: () => c,
    lean: () => c,
    exec: async () => execFn(),
  };
  return c;
}

function buildHarness() {
  const settingsRows: Array<Record<string, unknown>> = [];
  const counterRows = new Map<string, Record<string, unknown>>();
  const audits: AuditEventRecord[] = [];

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
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = settingsRows.find((r) => matchesSettings(r, filter));
        return hit ? cloneRow(hit) : null;
      }),
    async create(docs: Array<Record<string, unknown>>) {
      const created = {
        ...cloneRow(docs[0]!),
        _id: new Types.ObjectId(),
        createdAt: new Date('2026-12-31T10:00:00.000Z'),
        updatedAt: new Date('2026-12-31T10:00:00.000Z'),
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
        hit.updatedAt = new Date('2026-12-31T11:00:00.000Z');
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
          .map(cloneRow),
      ),
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $inc?: Record<string, number>; $setOnInsert?: Record<string, unknown> },
      opts?: { upsert?: boolean },
    ) =>
      makeChain(() => {
        const k = counterKey(filter);
        let row = counterRows.get(k);
        if (!row && opts?.upsert) {
          row = {
            _id: new Types.ObjectId(),
            scopeType: filter.scopeType,
            firmId: filter.firmId,
            numberType: filter.numberType,
            financialYear: filter.financialYear,
            currentValue: 0,
            ...(update.$setOnInsert ?? {}),
            reservedCancelledNumbers: [],
            updatedAt: new Date('2026-12-31T10:00:00.000Z'),
          };
          counterRows.set(k, row);
        }
        if (!row) return null;
        if (update.$inc?.currentValue) {
          row.currentValue = Number(row.currentValue) + update.$inc.currentValue;
        }
        return cloneRow(row);
      }),
    exists: () => makeChain(() => null),
  };

  const templates = new Map<string, PermissionRoleTemplateRecord>([
    [
      TPL_ADMIN_A,
      {
        id: TPL_ADMIN_A,
        firmId: FIRM_A,
        name: 'Admin A',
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
        name: 'User A',
        isActive: true,
        permissions: structuredClone(preset('seniorAssociate').permissions),
        fieldVisibilityDefaults: { ...preset('seniorAssociate').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_STAFF_A,
      {
        id: TPL_STAFF_A,
        firmId: FIRM_A,
        name: 'Staff A',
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
        name: 'Admin B',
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

  const settingsRepo = createFirmSettingsRepository(
    settingsModelStub as unknown as Model<FirmSettingsDocument>,
  );
  const firmSettingsService = createFirmSettingsService({
    store: { repository: settingsRepo },
    firmSummary: {
      async findShortCodeByFirmId(firmId) {
        return firmId === FIRM_A ? 'FA' : firmId === FIRM_B ? 'FB' : null;
      },
    },
    auditService,
  });
  const sequenceCounterService = createSequenceCounterService({
    store: createMongooseSequenceCounterStore(
      counterModelStub as unknown as Model<SequenceCounterDocument>,
    ),
    settingsPort: {
      async getNumberingPrefixes(firmId) {
        const hit = settingsRows.find(
          (r) => r.firmId instanceof Types.ObjectId && r.firmId.toHexString() === firmId,
        );
        return (
          (hit?.numberingPrefixes as FirmSettingsDocument['numberingPrefixes'] | undefined) ?? {
            filePrefix: firmId === FIRM_A ? 'FA' : 'FB',
            invoicePrefix: 'INV',
            receiptPrefix: 'RCPT',
            creditNotePrefix: 'CN',
            counselPaymentPrefix: 'CPAY',
            journalPrefix: 'JRN',
            adjustmentPrefix: 'ADJ',
            sequencePadding: 3,
            separator: '/',
          }
        );
      },
    },
    auditService,
  });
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
        sid: '685000000000000000000777',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
  };

  const contextFor = (userId: string) => {
    const u = users.get(userId)!;
    return buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: u.id,
        firmId: u.firmId,
        firmCode: u.firmId === FIRM_A ? 'FA' : 'FB',
        sessionId: '685000000000000000000777',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      { requestId: 'req-num', correlationId: 'req-num' },
    );
  };

  const saToken = signPlatformAccessToken(
    {
      sub: SA_ID,
      sid: '685000000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );

  return { app, audits, sequenceCounterService, tokenFor, contextFor, saToken };
}

describe('/api/v1/firm-settings/numbering integration suite (019.2)', () => {
  it('updates prefixes with pairwise uniqueness & optimistic 409, isolates two-firm counters, rejects non-admin/platform/spoofed calls, and matches OpenAPI 3.1', async () => {
    const h = buildHarness();
    const adminAToken = h.tokenFor(ADMIN_A);
    const adminBToken = h.tokenFor(ADMIN_B);
    const userAToken = h.tokenFor(USER_A);
    const staffAToken = h.tokenFor(STAFF_A);

    // 1. Seed initial Firm A counter for FY 2026-27
    await h.sequenceCounterService.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-04-10',
      explicitContext: h.contextFor(ADMIN_A),
    });

    // 2. Pairwise prefix collision within same firm -> 400 VALIDATION_ERROR
    const collision = await request(h.app)
      .patch('/api/v1/firm-settings/numbering')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        numberingPrefixes: { invoicePrefix: 'FA' },
      });
    expect(collision.status).toBe(400);
    expect(collision.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // 3. Valid prefix update increments version -> 2
    const patchOk = await request(h.app)
      .patch('/api/v1/firm-settings/numbering')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        numberingPrefixes: {
          invoicePrefix: 'fa-inv',
          sequencePadding: 4,
          separator: '-',
        },
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.data.settings.version).toBe(2);
    expect(patchOk.body.data.settings.numberingPrefixes.invoicePrefix).toBe('FA-INV');
    expect(patchOk.body.data.settings.numberingPrefixes.sequencePadding).toBe(4);
    expect(patchOk.body.data.settings.numberingPrefixes.separator).toBe('-');

    // 4. Stale expectedVersion -> 409 CONFLICT_STALE_VERSION
    const stale = await request(h.app)
      .patch('/api/v1/firm-settings/numbering')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        expectedVersion: 1,
        numberingPrefixes: { receiptPrefix: 'FA-RCP' },
      });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe(ERROR_CODES.CONFLICT_STALE_VERSION);

    // 5. Firm A counters show currentValue=1 and updated next preview (zero Firm B/platform leak)
    const countersA = await request(h.app)
      .get('/api/v1/firm-settings/numbering/counters?financialYear=2026-27')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(countersA.status).toBe(200);
    expect(countersA.body.data.financialYear).toBe('2026-27');
    const invA = (
      countersA.body.data.counters as Array<{
        numberType: string;
        currentValue: number;
        nextFormattedPreview: string;
      }>
    ).find((c) => c.numberType === 'invoice')!;
    expect(invA.currentValue).toBe(1);
    expect(invA.nextFormattedPreview).toBe('FA-INV-2026-27-0002');
    expect(JSON.stringify(countersA.body)).not.toContain('sharedClient');

    // 6. Firm B sees completely isolated defaults (currentValue=0)
    const countersB = await request(h.app)
      .get('/api/v1/firm-settings/numbering/counters?financialYear=2026-27')
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(countersB.status).toBe(200);
    const invB = (
      countersB.body.data.counters as Array<{
        numberType: string;
        currentValue: number;
        nextFormattedPreview: string;
      }>
    ).find((c) => c.numberType === 'invoice')!;
    expect(invB.currentValue).toBe(0);
    expect(invB.nextFormattedPreview).toBe('INV/2026-27/001');

    // 7. Invalid FY query -> 400 VALIDATION_ERROR
    expect(
      (
        await request(h.app)
          .get('/api/v1/firm-settings/numbering/counters?financialYear=2026-29')
          .set('Authorization', `Bearer ${adminAToken}`)
      ).status,
    ).toBe(400);

    // 8. Non-admin, platformAdmin, and spoofed firmId/x-firm-id -> 403
    for (const token of [userAToken, staffAToken, h.saToken]) {
      expect(
        (
          await request(h.app)
            .patch('/api/v1/firm-settings/numbering')
            .set('Authorization', `Bearer ${token}`)
            .send({ expectedVersion: 2, numberingPrefixes: { receiptPrefix: 'X-RCP' } })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(h.app)
            .get('/api/v1/firm-settings/numbering/counters')
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(403);
    }

    const spoofHeader = await request(h.app)
      .get('/api/v1/firm-settings/numbering/counters')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('x-firm-id', FIRM_B);
    expect(spoofHeader.status).toBe(403);
    expect(spoofHeader.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    // 9. OpenAPI 3.1 parity & OOS-16 audit hygiene
    const spec = await request(h.app).get('/api/v1/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.paths['/api/v1/firm-settings/numbering'].patch).toBeDefined();
    expect(spec.body.paths['/api/v1/firm-settings/numbering/counters'].get).toBeDefined();

    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]?.action).toBe('firm_settings.numbering_updated');
    expect(JSON.stringify(h.audits[0])).not.toContain('ipAddress');
    expect(JSON.stringify(h.audits[0])).not.toContain('userAgent');
  });
});
