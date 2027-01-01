import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { FirmSettingsDocument } from '@/models/platform/firmSettings.model.js';
import { createFirmSettingsRepository } from '@/repositories/firmSettings.repository.js';
import { type AuditEventRecord, createAuditEventService } from '@/services/auditEvent.service.js';
import { createFirmSettingsService } from '@/services/firmSettings.service.js';
import { AppError } from '@/utils/appError.js';
import { createDefaultFieldVisibilityFlags } from '@/utils/sensitiveFieldRedaction.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
} from '@/utils/tenantContext.js';
import { updateFirmProfileSettingsSchema } from '@/validations/firmSettings.validation.js';

const FIRM_A = '681000000000000000000001';
const FIRM_B = '681000000000000000000002';
const ADMIN_A = '681000000000000000000101';
const USER_A = '681000000000000000000102';
const ADMIN_B = '681000000000000000000201';
const TPL_ID = '681000000000000000000801';
const LOGO_ID = '681000000000000000000901';

function buildCtx(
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
      sessionId: '681000000000000000000777',
      userType,
      roleTemplateId: TPL_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: `req-${actorId.slice(-3)}`, correlationId: `req-${actorId.slice(-3)}` },
  );
}

function makeChain(execFn: () => unknown) {
  const chain = {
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

function buildInMemoryHarness(options: { simulateRaceOnce?: boolean } = {}) {
  const rows: Array<Record<string, unknown>> = [];
  const audits: AuditEventRecord[] = [];
  let raceTriggered = false;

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
      const input = docs[0]!;
      const firmId = input.firmId as Types.ObjectId;
      if (options.simulateRaceOnce && !raceTriggered) {
        raceTriggered = true;
        rows.push({
          ...cloneRow(input),
          _id: new Types.ObjectId(),
          createdAt: new Date('2026-12-31T10:00:00.000Z'),
          updatedAt: new Date('2026-12-31T10:00:00.000Z'),
        });
        const dupErr = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        throw dupErr;
      }
      if (rows.some((r) => (r.firmId as Types.ObjectId).equals(firmId))) {
        const dupErr = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        throw dupErr;
      }
      const created = {
        ...cloneRow(input),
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
        if (update.$set) {
          Object.assign(hit, cloneRow(update.$set));
        }
        if (update.$inc) {
          for (const [k, delta] of Object.entries(update.$inc)) {
            hit[k] = Number(hit[k] ?? 0) + delta;
          }
        }
        hit.updatedAt = new Date('2026-12-31T11:00:00.000Z');
        return cloneRow(hit);
      }),
  };

  const repo = createFirmSettingsRepository(modelStub as unknown as Model<FirmSettingsDocument>);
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

  const service = createFirmSettingsService({
    store: { repository: repo },
    firmSummary: {
      async findShortCodeByFirmId(firmId) {
        return firmId === FIRM_A ? 'VRM' : firmId === FIRM_B ? 'SHD' : null;
      },
    },
    auditService,
  });

  return { service, repo, audits };
}

describe('firmSettings service (019.1)', () => {
  it('auto-initializes firm-specific defaults, handles concurrent 11000 init race, and updates with optimistic lock + redacted audits', async () => {
    const h = buildInMemoryHarness({ simulateRaceOnce: true });
    const ctxA = buildCtx(FIRM_A, ADMIN_A, 'FA');
    const ctxB = buildCtx(FIRM_B, ADMIN_B, 'FB');

    const initA = await h.service.getFirmSettings(ctxA);
    expect(initA.firmId).toBe(FIRM_A);
    expect(initA.version).toBe(1);
    expect(initA.currency).toBe('INR');
    expect(initA.timezone).toBe('Asia/Kolkata');
    expect(initA.financialYearStartMonth).toBe(4);
    expect(initA.numberingPrefixes.filePrefix).toBe('VRM');
    expect(initA.expenseCategories).toHaveLength(7);
    expect(initA.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
    expect(initA.privacyFlags).toEqual({ allowGroupFinanceSummary: false });

    const payload = updateFirmProfileSettingsSchema.parse({
      expectedVersion: 1,
      officeAddress: {
        line1: '101 Chambers',
        city: 'Mumbai',
        state: 'Maharashtra',
        stateCode: '27',
        pincode: '400001',
      },
      contact: {
        phone: '+91-22-55551111',
        email: 'Office@VermaLLP.in',
        website: 'https://vermallp.in',
      },
      pan: 'abcde1234f',
      primaryGstin: '27abcde1234f1z5',
      bankAccount: {
        accountHolderName: 'Verma LLP',
        bankName: 'HDFC Bank',
        branchName: 'Fort',
        accountNumber: '123456789012',
        ifscCode: 'hdfc0001234',
        accountType: 'current',
      },
      logoDocumentId: LOGO_ID,
      invoiceTermsAndConditions: 'Payment due within 30 days.',
      defaultInvoiceDueDays: 15,
      expenseCategories: [
        { code: 'XEROX', label: 'Xerox', isSystemDefault: false, isActive: true },
        { code: 'TRAVEL', label: 'Travel', isSystemDefault: false, isActive: true },
      ],
    });

    const updated = await h.service.updateFirmProfileSettings(payload, ctxA);
    expect(updated.version).toBe(2);
    expect(updated.pan).toBe('ABCDE1234F');
    expect(updated.primaryGstin).toBe('27ABCDE1234F1Z5');
    expect(updated.logoDocumentId).toBe(LOGO_ID);
    expect(updated.defaultInvoiceDueDays).toBe(15);
    expect(updated.updatedBy).toBe(ADMIN_A);
    // Preserves isSystemDefault for built-in XEROX even if caller sent false
    expect(updated.expenseCategories.find((c) => c.code === 'XEROX')?.isSystemDefault).toBe(true);
    expect(updated.expenseCategories.find((c) => c.code === 'TRAVEL')?.isSystemDefault).toBe(false);

    // Audit emitted with zero raw PAN/GSTIN/bank digits and zero IP/device keys (OOS-16)
    expect(h.audits).toHaveLength(1);
    const auditRaw = JSON.stringify(h.audits[0]);
    expect(auditRaw).not.toContain('ABCDE1234F');
    expect(auditRaw).not.toContain('27ABCDE1234F1Z5');
    expect(auditRaw).not.toContain('123456789012');
    expect(auditRaw).not.toContain('HDFC0001234');
    expect(auditRaw).not.toContain('ipAddress');
    expect(auditRaw).not.toContain('userAgent');
    expect(h.audits[0]?.firmId).toBe(FIRM_A);
    expect(h.audits[0]?.action).toBe('firm_settings.profile_updated');

    // Stale expectedVersion fails 409 CONFLICT_STALE_VERSION
    await expect(
      h.service.updateFirmProfileSettings({ expectedVersion: 1, defaultInvoiceDueDays: 45 }, ctxA),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.CONFLICT_STALE_VERSION,
    });

    // Partial PATCH changing only PAN against stored primaryGstin fails cross-consistency check
    await expect(
      h.service.updateFirmProfileSettings({ expectedVersion: 2, pan: 'ZZZZZ9999Z' }, ctxA),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
    });

    // Redacted helper masks tax & bank details for restricted viewers
    const redacted = await h.service.getRedactedFirmSettings(
      createDefaultFieldVisibilityFlags(),
      ctxA,
    );
    expect(redacted.pan).toBe('XXXXXX234F');
    expect(redacted.primaryGstin).toBe('27XXXXXXXXXX1Z5');
    expect(redacted.bankAccount?.accountNumber).toBe('********9012');
    expect(redacted.bankAccount?.ifscCode).toBe('HDFC*******');

    // Firm B remains strictly isolated at version 1 with SHD prefix
    const initB = await h.service.getFirmSettings(ctxB);
    expect(initB.firmId).toBe(FIRM_B);
    expect(initB.version).toBe(1);
    expect(initB.numberingPrefixes.filePrefix).toBe('SHD');
    expect(initB.pan).toBeNull();
    expect(initB.bankAccount).toBeNull();
  });

  it('rejects non-admin updates, missing context, PlatformContext, and repository firmId spoofing', async () => {
    const h = buildInMemoryHarness();
    const userCtx = buildCtx(FIRM_A, USER_A, 'FA', 'user');

    await expect(
      h.service.updateFirmProfileSettings(
        { expectedVersion: 1, invoiceTermsAndConditions: 'Tamper' },
        userCtx,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });

    await expect(h.service.getFirmSettings()).rejects.toBeInstanceOf(AppError);

    const platformCtx = buildPlatformContextFromAuth(
      {
        actorType: 'platformAdmin',
        actorId: '681000000000000000000999',
        firmId: null,
        sessionId: '681000000000000000000888',
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-plat', correlationId: 'req-plat' },
    );
    await expect(
      runWithPlatformContext(platformCtx, () => h.service.getFirmSettings()),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });

    const adminCtx = buildCtx(FIRM_A, ADMIN_A, 'FA');
    await expect(
      h.repo.updateWithOptimisticLock(1, { firmId: FIRM_B, defaultInvoiceDueDays: 10 }, ADMIN_A, {
        context: adminCtx,
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });
  });

  it('rejects OOS-11 violations, policy flags on profile PATCH, empty/duplicate categories, and invalid formats in Zod', () => {
    const cases: Array<Record<string, unknown>> = [
      { expectedVersion: 1 },
      { expectedVersion: 1, firmId: FIRM_B },
      { expectedVersion: 1, bankAccounts: [] },
      { expectedVersion: 1, secondaryGstin: '27ABCDE1234F1Z5' },
      { expectedVersion: 1, currency: 'USD' },
      { expectedVersion: 1, timezone: 'UTC' },
      { expectedVersion: 1, financialYearStartMonth: 1 },
      { expectedVersion: 1, approvalFlags: { expense: true } },
      { expectedVersion: 1, privacyFlags: { allowGroupFinanceSummary: true } },
      { expectedVersion: 1, pan: 'ABCDE1234F', primaryGstin: '27ZZZZZ9999Z1Z5' },
      { expectedVersion: 1, expenseCategories: [] },
      {
        expectedVersion: 1,
        expenseCategories: [{ code: 'ONLY', label: 'Only', isActive: false }],
      },
      {
        expectedVersion: 1,
        expenseCategories: [
          { code: 'DUP', label: 'One', isActive: true },
          { code: 'DUP', label: 'Two', isActive: true },
        ],
      },
    ];

    for (const payload of cases) {
      expect(updateFirmProfileSettingsSchema.safeParse(payload).success).toBe(false);
    }
  });
});
