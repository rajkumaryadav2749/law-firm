import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { SequenceCounterDocument } from '@/models/documents-audit/sequenceCounter.model.js';
import { createDefaultNumberingPrefixes } from '@/models/platform/firmSettings.model.js';
import { type AuditEventRecord, createAuditEventService } from '@/services/auditEvent.service.js';
import {
  createMongooseSequenceCounterStore,
  createSequenceCounterService,
  formatFirmSequenceNumber,
  formatPlatformSequenceNumber,
  resolveIndianFinancialYear,
} from '@/services/sequenceCounter.service.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A = '684000000000000000000001';
const FIRM_B = '684000000000000000000002';
const ADMIN_A = '684000000000000000000101';
const ADMIN_B = '684000000000000000000201';
const SA_ID = '684000000000000000000901';
const TPL_ID = '684000000000000000000801';

function buildFirmCtx(firmId: string, actorId: string, firmCode: string) {
  return buildTenantContextFromAuth(
    {
      actorType: 'firmUser',
      actorId,
      firmId,
      firmCode,
      sessionId: '684000000000000000000777',
      userType: 'firmAdmin',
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
      sessionId: '684000000000000000000999',
      authzVersion: 1,
      mustResetPassword: false,
    },
    { requestId: 'req-sa', correlationId: 'req-sa' },
  );
}

function keyOf(filter: Record<string, unknown>): string {
  const firmId = filter.firmId instanceof Types.ObjectId ? filter.firmId.toHexString() : 'null';
  return `${String(filter.scopeType)}:${firmId}:${String(filter.numberType)}:${String(filter.financialYear)}`;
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

function createAtomicMemoryHarness(options: { simulateUpsertRaceOnce?: boolean } = {}) {
  const counters = new Map<string, Record<string, unknown>>();
  const audits: AuditEventRecord[] = [];
  const firmPrefixes = new Map([
    [FIRM_A, { ...createDefaultNumberingPrefixes('FA'), invoicePrefix: 'FA-INV' }],
    [FIRM_B, { ...createDefaultNumberingPrefixes('FB'), invoicePrefix: 'FB-INV' }],
  ]);
  let raceFired = false;

  const modelStub = {
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = counters.get(keyOf(filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const list: Array<Record<string, unknown>> = [];
        for (const row of counters.values()) {
          if (filter.scopeType && row.scopeType !== filter.scopeType) continue;
          if (
            filter.firmId instanceof Types.ObjectId &&
            (!(row.firmId instanceof Types.ObjectId) || !row.firmId.equals(filter.firmId))
          ) {
            continue;
          }
          if (filter.financialYear && row.financialYear !== filter.financialYear) continue;
          list.push({ ...row });
        }
        return list;
      }),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const row = counters.get(keyOf(filter));
        if (!row) return null;
        const target = filter['reservedCancelledNumbers.formattedNumber'];
        const list = (row.reservedCancelledNumbers ?? []) as Array<{ formattedNumber: string }>;
        return list.some((e) => e.formattedNumber === target) ? { _id: row._id } : null;
      }),
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: {
        $inc?: Record<string, number>;
        $setOnInsert?: Record<string, unknown>;
        $push?: { reservedCancelledNumbers?: Record<string, unknown> };
      },
      opts?: { upsert?: boolean },
    ) =>
      makeChain(() => {
        const k = keyOf(filter);
        let row = counters.get(k);

        if (update.$inc && typeof update.$inc.currentValue === 'number') {
          if (!row && opts?.upsert) {
            if (options.simulateUpsertRaceOnce && !raceFired) {
              raceFired = true;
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
              counters.set(k, row);
              throw Object.assign(new Error('E11000 duplicate key on upsert'), { code: 11000 });
            }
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
            counters.set(k, row);
          }
          if (!row) return null;
          row.currentValue = Number(row.currentValue) + update.$inc.currentValue;
          row.updatedAt = new Date('2026-12-31T10:00:00.000Z');
          return {
            ...row,
            reservedCancelledNumbers: [
              ...((row.reservedCancelledNumbers ?? []) as Array<Record<string, unknown>>),
            ],
          };
        }

        if (update.$push?.reservedCancelledNumbers) {
          if (!row) return null;
          const entry = update.$push.reservedCancelledNumbers;
          const existing = (row.reservedCancelledNumbers ?? []) as Array<{
            formattedNumber: string;
            sequenceValue: number;
          }>;
          const minVal = (filter.currentValue as { $gte?: number } | undefined)?.$gte ?? 0;
          if (Number(row.currentValue) < minVal) return null;
          if (
            existing.some(
              (e) =>
                e.formattedNumber === entry.formattedNumber ||
                e.sequenceValue === entry.sequenceValue,
            )
          ) {
            return null;
          }
          row.reservedCancelledNumbers = [...existing, entry];
          row.updatedAt = new Date('2026-12-31T10:05:00.000Z');
          return {
            ...row,
            reservedCancelledNumbers: [
              ...(row.reservedCancelledNumbers as Array<Record<string, unknown>>),
            ],
          };
        }
        return null;
      }),
  };

  const store = createMongooseSequenceCounterStore(
    modelStub as unknown as Model<SequenceCounterDocument>,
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
        before: input.before,
        after: input.after,
        requestId: input.requestId,
        createdAt: input.createdAt,
      };
      audits.push(rec);
      return rec;
    },
  });

  const service = createSequenceCounterService({
    store,
    settingsPort: {
      async getNumberingPrefixes(firmId, fallback) {
        return firmPrefixes.get(firmId) ?? createDefaultNumberingPrefixes(fallback);
      },
    },
    auditService,
    now: () => new Date('2026-12-31T10:05:00.000Z'),
  });

  return { service, firmPrefixes, audits };
}

describe('sequenceCounter service — FY reset, concurrency, reservation & isolation (019.2)', () => {
  it('resolves April–March FY in Asia/Kolkata with zero shift and formats numbers without truncating overflow', () => {
    expect(resolveIndianFinancialYear('2026-03-31')).toBe('2025-26');
    expect(resolveIndianFinancialYear('2026-04-01')).toBe('2026-27');
    // 2026-03-31T18:29:59Z = 2026-03-31T23:59:59+05:30 (still FY 2025-26)
    expect(resolveIndianFinancialYear(new Date('2026-03-31T18:29:59.000Z'))).toBe('2025-26');
    // 2026-03-31T18:30:00Z = 2026-04-01T00:00:00+05:30 (rolled into FY 2026-27!)
    expect(resolveIndianFinancialYear(new Date('2026-03-31T18:30:00.000Z'))).toBe('2026-27');
    expect(() => resolveIndianFinancialYear('not-a-date')).toThrow();

    expect(
      formatFirmSequenceNumber({
        prefix: 'FA-INV',
        financialYear: '2026-27',
        sequenceValue: 1000,
        padding: 3,
        separator: '/',
      }),
    ).toBe('FA-INV/2026-27/1000');
    expect(formatPlatformSequenceNumber({ numberType: 'sharedClient', sequenceValue: 7 })).toBe(
      'SC-0007',
    );
    expect(formatPlatformSequenceNumber({ numberType: 'sharedCase', sequenceValue: 12 })).toBe(
      'SCA-0012',
    );
  });

  it('resets FY sequences on 1 April, allocates 25 concurrent firm & platform numbers gaplessly, and recovers upsert 11000 race', async () => {
    const h = createAtomicMemoryHarness({ simulateUpsertRaceOnce: true });
    const ctxA = buildFirmCtx(FIRM_A, ADMIN_A, 'FA');
    const ctxB = buildFirmCtx(FIRM_B, ADMIN_B, 'FB');

    // FY boundary: 2026-03-31 -> 2025-26 (001, 002), 2026-04-01 -> 2026-27 (001)
    const fyOld1 = await h.service.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-03-31',
      explicitContext: ctxA,
    });
    const fyOld2 = await h.service.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-03-31',
      explicitContext: ctxA,
    });
    const fyNew1 = await h.service.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-04-01',
      explicitContext: ctxA,
    });
    expect(fyOld1.formattedNumber).toBe('FA-INV/2025-26/001');
    expect(fyOld2.formattedNumber).toBe('FA-INV/2025-26/002');
    expect(fyNew1.formattedNumber).toBe('FA-INV/2026-27/001');

    // 25 concurrent Firm A receipt allocations -> strictly 1..25 with zero duplicates or gaps
    const firmBatch = await Promise.all(
      Array.from({ length: 25 }, () =>
        h.service.allocateFirmNumber({
          numberType: 'receipt',
          businessDate: '2026-04-15',
          explicitContext: ctxA,
        }),
      ),
    );
    expect(firmBatch.map((x) => x.sequenceValue).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect(new Set(firmBatch.map((x) => x.formattedNumber)).size).toBe(25);

    // 25 concurrent platform sharedClient allocations (firmId: null) -> SC-0001..SC-0025
    const platformBatch = await runWithPlatformContext(buildPlatformCtx(), () =>
      Promise.all(
        Array.from({ length: 25 }, () =>
          h.service.allocatePlatformNumber({ numberType: 'sharedClient' }),
        ),
      ),
    );
    expect(platformBatch.every((x) => x.scopeType === 'platform' && x.firmId === null)).toBe(true);
    expect(platformBatch.map((x) => x.sequenceValue).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );

    // Firm user session can also allocate platform sharedCase sequence (with firmId: null)
    const sharedCaseAlloc = await runWithTenantContext(ctxA, () =>
      h.service.allocatePlatformNumber({ numberType: 'sharedCase' }),
    );
    expect(sharedCaseAlloc.scopeType).toBe('platform');
    expect(sharedCaseAlloc.firmId).toBeNull();
    expect(sharedCaseAlloc.formattedNumber).toBe('SCA-0001');

    // Two-firm isolation: Firm B starts independently at 001
    const firmBFirst = await h.service.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-04-01',
      explicitContext: ctxB,
    });
    expect(firmBFirst.formattedNumber).toBe('FB-INV/2026-27/001');

    // Prefix change in Firm A never impacts Firm B counters
    h.firmPrefixes.set(FIRM_A, { ...h.firmPrefixes.get(FIRM_A)!, invoicePrefix: 'FA-NEW' });
    const firmBSecond = await h.service.allocateFirmNumber({
      numberType: 'invoice',
      businessDate: '2026-04-02',
      explicitContext: ctxB,
    });
    expect(firmBSecond.formattedNumber).toBe('FB-INV/2026-27/002');
  });

  it('permanently reserves cancelled numbers without decrementing or reusing, and rejects unauthenticated/wrong-scope calls', async () => {
    const h = createAtomicMemoryHarness();
    const ctxA = buildFirmCtx(FIRM_A, ADMIN_A, 'FA');

    const n1 = await h.service.allocateFirmNumber({
      numberType: 'creditNote',
      businessDate: '2026-05-01',
      explicitContext: ctxA,
    });
    const n2 = await h.service.allocateFirmNumber({
      numberType: 'creditNote',
      businessDate: '2026-05-01',
      explicitContext: ctxA,
    });
    const n3 = await h.service.allocateFirmNumber({
      numberType: 'creditNote',
      businessDate: '2026-05-01',
      explicitContext: ctxA,
    });
    expect([n1.sequenceValue, n2.sequenceValue, n3.sequenceValue]).toEqual([1, 2, 3]);

    // Reserve 002 permanently
    const firstReserve = await h.service.reserveCancelledFirmNumber({
      numberType: 'creditNote',
      financialYear: '2026-27',
      sequenceValue: 2,
      formattedNumber: n2.formattedNumber,
      reason: 'Cancelled credit note',
      explicitContext: ctxA,
    });
    expect(firstReserve.alreadyReserved).toBe(false);
    expect(
      await h.service.isFirmNumberReservedCancelled({
        numberType: 'creditNote',
        financialYear: '2026-27',
        formattedNumber: n2.formattedNumber,
        explicitContext: ctxA,
      }),
    ).toBe(true);

    // Re-reserving 002 is idempotent and emits no duplicate audit
    const dupReserve = await h.service.reserveCancelledFirmNumber({
      numberType: 'creditNote',
      financialYear: '2026-27',
      sequenceValue: 2,
      formattedNumber: n2.formattedNumber,
      reason: 'Retry cancel',
      explicitContext: ctxA,
    });
    expect(dupReserve.alreadyReserved).toBe(true);
    expect(h.audits).toHaveLength(1);
    expect(JSON.stringify(h.audits[0])).not.toContain('ipAddress');
    expect(JSON.stringify(h.audits[0])).not.toContain('userAgent');

    // Next allocation is strictly 004 (never reuses 002!)
    const n4 = await h.service.allocateFirmNumber({
      numberType: 'creditNote',
      businessDate: '2026-05-02',
      explicitContext: ctxA,
    });
    expect(n4.sequenceValue).toBe(4);

    // Cannot reserve unallocated value 999
    await expect(
      h.service.reserveCancelledFirmNumber({
        numberType: 'creditNote',
        financialYear: '2026-27',
        sequenceValue: 999,
        formattedNumber: 'CN/2026-27/999',
        reason: 'Future number invalid',
        explicitContext: ctxA,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });

    // Unauthenticated platform & wrong-scope allocations fail closed
    await expect(
      h.service.allocatePlatformNumber({ numberType: 'sharedClient' }),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      runWithPlatformContext(buildPlatformCtx(), () =>
        h.service.allocateFirmNumber({ numberType: 'invoice' }),
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });

    await expect(
      h.service.allocateFirmNumber({
        numberType: 'sharedClient' as unknown as 'invoice',
        explicitContext: ctxA,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });

    await expect(
      runWithPlatformContext(buildPlatformCtx(), () =>
        h.service.allocatePlatformNumber({
          numberType: 'invoice' as unknown as 'sharedClient',
        }),
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: ERROR_CODES.VALIDATION_ERROR });

    const listRes = await h.service.listActiveFirmCounters({ financialYear: '2026-27' }, ctxA);
    expect(listRes.counters).toHaveLength(7);
    const cnPreview = listRes.counters.find((c) => c.numberType === 'creditNote')!;
    expect(cnPreview.currentValue).toBe(4);
    expect(cnPreview.nextSequenceValue).toBe(5);
    expect(cnPreview.reservedCancelledCount).toBe(1);
  });
});
