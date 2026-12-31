import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import {
  createPlatformFirmService,
  type FirmGovernanceAuditReader,
  PLATFORM_FIRM_AUDIT_TARGET_TYPE,
  type PlatformFirmDto,
  type PlatformFirmStore,
} from '@/services/platformFirm.service.js';
import { buildPlatformContextFromAuth, buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const ROOT_ADMIN_ID = '65f400000000000000000901';
const FIRM_ADMIN_USER_ID = '65f400000000000000000101';
const ROLE_ID = '65f400000000000000000010';
const SESSION_ID = '65f400000000000000000777';
const MISSING_FIRM_ID = '65f400000000000000000999';

const TRACKING_KEYS = new Set(['ip', 'ipaddress', 'useragent', 'deviceid']);

function findTrackingKeys(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(findTrackingKeys);
  const hits: string[] = [];
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (TRACKING_KEYS.has(k.toLowerCase())) hits.push(k);
    hits.push(...findTrackingKeys(v));
  }
  return hits;
}

const platformCtx = buildPlatformContextFromAuth(
  {
    actorType: 'platformAdmin',
    actorId: ROOT_ADMIN_ID,
    sessionId: SESSION_ID,
    firmId: null,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-firm-1', correlationId: 'corr-firm-1' },
);

function createFirmHarness() {
  let clock = new Date('2026-12-31T08:00:00.000Z');
  const firms = new Map<string, PlatformFirmDto>();
  const auditEvents: AuditEventRecord[] = [];
  const revokedCalls: Array<{ firmId: string; reason: string }> = [];

  const store: PlatformFirmStore = {
    async findById(id) {
      const hit = firms.get(id);
      return hit ? { ...hit } : null;
    },
    async findByFirmCode(code) {
      for (const firm of firms.values()) {
        if (firm.firmCode === code) return { ...firm };
      }
      return null;
    },
    async findByShortCode(code) {
      for (const firm of firms.values()) {
        if (firm.shortCode === code) return { ...firm };
      }
      return null;
    },
    async list(params) {
      let items = [...firms.values()];
      if (params.status) {
        items = items.filter((f) => f.status === params.status);
      }
      if (params.search) {
        const needle = params.search.toLowerCase();
        items = items.filter(
          (f) =>
            f.firmCode.toLowerCase().includes(needle) ||
            f.shortCode.toLowerCase().includes(needle) ||
            f.legalName.toLowerCase().includes(needle) ||
            f.displayName.toLowerCase().includes(needle),
        );
      }
      const total = items.length;
      const start = (params.page - 1) * params.limit;
      return {
        items: items.slice(start, start + params.limit).map((f) => ({ ...f })),
        total,
      };
    },
    async create(input) {
      const id = new Types.ObjectId().toHexString();
      const created: PlatformFirmDto = {
        id,
        firmCode: input.firmCode,
        shortCode: input.shortCode,
        legalName: input.legalName,
        displayName: input.displayName,
        status: input.status,
        onboardedAt: input.onboardedAt,
        archivedAt: input.archivedAt,
        createdAt: new Date(clock.getTime()),
        updatedAt: new Date(clock.getTime()),
      };
      firms.set(id, created);
      return { ...created };
    },
    async updateById(id, patch) {
      const existing = firms.get(id);
      if (!existing) return null;
      const updated: PlatformFirmDto = {
        ...existing,
        ...patch,
        updatedAt: new Date(clock.getTime()),
      };
      firms.set(id, updated);
      return { ...updated };
    },
  };

  const auditStore: AuditEventStore = {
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
      auditEvents.push(rec);
      return rec;
    },
  };

  const auditReader: FirmGovernanceAuditReader = {
    async listForFirm(firmId, params) {
      const filtered = auditEvents.filter(
        (ev) =>
          ev.firmId === null &&
          ev.targetType === PLATFORM_FIRM_AUDIT_TARGET_TYPE &&
          ev.targetId === firmId,
      );
      const start = (params.page - 1) * params.limit;
      return {
        items: filtered.slice(start, start + params.limit),
        total: filtered.length,
      };
    },
  };

  const sessionRevoker = vi.fn(async (firmId: string, reason: string) => {
    revokedCalls.push({ firmId, reason });
    return 2;
  });

  const auditService = createAuditEventService(auditStore, () => clock);
  const service = createPlatformFirmService({
    store,
    auditService,
    auditReader,
    sessionRevoker,
    now: () => clock,
  });

  return {
    service,
    store,
    firms,
    auditEvents,
    revokedCalls,
    sessionRevoker,
    advanceClock(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('platformFirm.service & PlatformFirmModel invariants', () => {
  it('enforces immutable firmCode and shortCode predicates on PlatformFirmModel post-pending and unique indexes', () => {
    const firmCodePath = PlatformFirmModel.schema.path('firmCode') as {
      options: { immutable?: (this: { status: string }) => boolean };
    };
    const shortCodePath = PlatformFirmModel.schema.path('shortCode') as {
      options: { immutable?: (this: { status: string }) => boolean };
    };

    expect(typeof firmCodePath.options.immutable).toBe('function');
    expect(typeof shortCodePath.options.immutable).toBe('function');

    expect(firmCodePath.options.immutable?.call({ status: 'pending' })).toBe(false);
    expect(shortCodePath.options.immutable?.call({ status: 'pending' })).toBe(false);

    for (const lockedStatus of ['active', 'suspended', 'archived']) {
      expect(firmCodePath.options.immutable?.call({ status: lockedStatus })).toBe(true);
      expect(shortCodePath.options.immutable?.call({ status: lockedStatus })).toBe(true);
    }

    const indexNames = PlatformFirmModel.schema
      .indexes()
      .map(([, opts]) => (opts as { name?: string }).name);
    expect(indexNames).toContain('uq_platform_firms_firm_code');
    expect(indexNames).toContain('uq_platform_firms_short_code');
  });

  it('creates pending & immediately-active firms, normalizes codes, rejects duplicates (incl. 11000 race), and emits OOS-16 audits', async () => {
    const h = createFirmHarness();

    expect('deleteFirm' in h.service).toBe(false);
    expect('removeFirm' in h.service).toBe(false);

    const pendingFirm = await h.service.createFirm(platformCtx, {
      firmCode: '  alpha_law  ',
      shortCode: ' alp ',
      legalName: 'Alpha Legal LLP',
    });
    expect(pendingFirm.firmCode).toBe('ALPHA_LAW');
    expect(pendingFirm.shortCode).toBe('ALP');
    expect(pendingFirm.displayName).toBe('Alpha Legal LLP');
    expect(pendingFirm.status).toBe('pending');
    expect(pendingFirm.onboardedAt).toBeNull();
    expect(pendingFirm.archivedAt).toBeNull();

    h.advanceClock(60_000);
    const activeFirm = await h.service.createFirm(platformCtx, {
      firmCode: 'beta_law',
      shortCode: 'bet',
      legalName: 'Beta Chambers LLP',
      displayName: 'Beta Chambers',
      activateImmediately: true,
      reason: 'VIP pilot',
    });
    expect(activeFirm.status).toBe('active');
    expect(activeFirm.displayName).toBe('Beta Chambers');
    expect(activeFirm.onboardedAt).toBeInstanceOf(Date);
    expect(activeFirm.archivedAt).toBeNull();

    // Duplicate firmCode / shortCode -> 409
    await expect(
      h.service.createFirm(platformCtx, {
        firmCode: 'alpha_law',
        shortCode: 'xyz',
        legalName: 'Other LLP',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

    await expect(
      h.service.createFirm(platformCtx, {
        firmCode: 'gamma_law',
        shortCode: 'bet',
        legalName: 'Gamma LLP',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

    // Simulate MongoDB duplicate key 11000 race during create
    const raceStore: PlatformFirmStore = {
      ...h.store,
      async create() {
        const dupErr = new Error('E11000 duplicate key') as Error & { code: number };
        dupErr.code = 11000;
        throw dupErr;
      },
    };
    const raceService = createPlatformFirmService({
      store: raceStore,
      auditService: createAuditEventService(
        {
          async append(input) {
            return {
              id: new Types.ObjectId().toHexString(),
              firmId: null,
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
          },
        },
        () => new Date(),
      ),
    });
    await expect(
      raceService.createFirm(platformCtx, {
        firmCode: 'race_law',
        shortCode: 'rce',
        legalName: 'Race LLP',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

    expect(h.auditEvents).toHaveLength(2);
    for (const ev of h.auditEvents) {
      expect(ev.firmId).toBeNull();
      expect(ev.actorType).toBe('platformAdmin');
      expect(ev.targetType).toBe(PLATFORM_FIRM_AUDIT_TARGET_TYPE);
      expect(ev.action).toBe('platform_firm.created');
      expect(findTrackingKeys(ev)).toEqual([]);
    }
  });

  it('allows code edits while pending, blocks firmCode/shortCode edits post-activation, and blocks edits when archived', async () => {
    const h = createFirmHarness();
    const first = await h.service.createFirm(platformCtx, {
      firmCode: 'first_firm',
      shortCode: 'fst',
      legalName: 'First Firm LLP',
    });
    const second = await h.service.createFirm(platformCtx, {
      firmCode: 'second_firm',
      shortCode: 'snd',
      legalName: 'Second Firm LLP',
    });

    // Pending firm may edit firmCode & shortCode
    const renamedPending = await h.service.updateFirm(platformCtx, first.id, {
      firmCode: 'first_v2',
      shortCode: 'fs2',
    });
    expect(renamedPending.firmCode).toBe('FIRST_V2');
    expect(renamedPending.shortCode).toBe('FS2');

    // Pending collision check -> 409
    await expect(
      h.service.updateFirm(platformCtx, first.id, { firmCode: second.firmCode }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.updateFirm(platformCtx, first.id, { shortCode: second.shortCode }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Activate first firm -> firmCode & shortCode become immutable
    await h.service.activateFirm(platformCtx, first.id);

    await expect(
      h.service.updateFirm(platformCtx, first.id, { firmCode: 'FIRST_V3' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.updateFirm(platformCtx, first.id, { shortCode: 'FS3' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Same-value code no-op + displayName/legalName update succeeds
    const metaUpdated = await h.service.updateFirm(platformCtx, first.id, {
      firmCode: 'first_v2',
      shortCode: 'fs2',
      displayName: 'First Chambers',
      legalName: 'First Chambers Legal LLP',
    });
    expect(metaUpdated.displayName).toBe('First Chambers');
    expect(metaUpdated.legalName).toBe('First Chambers Legal LLP');

    // Suspended firm also rejects code mutations
    await h.service.suspendFirm(platformCtx, first.id, { reason: 'Compliance hold' });
    await expect(
      h.service.updateFirm(platformCtx, first.id, { firmCode: 'NOPE' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.updateFirm(platformCtx, first.id, { shortCode: 'NOP' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Archived firm rejects all edits
    await h.service.archiveFirm(platformCtx, first.id, { reason: 'Closed permanently' });
    await expect(
      h.service.updateFirm(platformCtx, first.id, { displayName: 'Blocked' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Missing firm -> 404
    await expect(
      h.service.updateFirm(platformCtx, MISSING_FIRM_ID, { displayName: 'Ghost' }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('enforces full pending/active/suspended/archived state machine, revokes sessions, preserves onboardedAt, and rejects invalid transitions', async () => {
    const h = createFirmHarness();
    const pending = await h.service.createFirm(platformCtx, {
      firmCode: 'life_firm',
      shortCode: 'lif',
      legalName: 'Lifecycle Legal LLP',
    });

    // Invalid transitions from pending
    await expect(
      h.service.suspendFirm(platformCtx, pending.id, { reason: 'Too early' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.reactivateFirm(platformCtx, pending.id, { reason: 'Not suspended' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // pending -> active sets onboardedAt
    const activated = await h.service.activateFirm(platformCtx, pending.id, {
      reason: 'KYC cleared',
    });
    expect(activated.status).toBe('active');
    const originalOnboardedAt = activated.onboardedAt;
    expect(originalOnboardedAt).toBeInstanceOf(Date);

    // Invalid transitions from active
    await expect(h.service.activateFirm(platformCtx, pending.id)).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(
      h.service.reactivateFirm(platformCtx, pending.id, { reason: 'Already active' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // active -> suspended revokes sessions and logs revokedSessionCount
    h.advanceClock(300_000);
    const suspended = await h.service.suspendFirm(platformCtx, pending.id, {
      reason: 'Audit pause',
    });
    expect(suspended.status).toBe('suspended');
    expect(h.revokedCalls).toEqual([{ firmId: pending.id, reason: 'adminRevoked' }]);
    const suspendAudit = h.auditEvents.find((ev) => ev.action === 'platform_firm.suspended');
    expect(suspendAudit?.after).toMatchObject({
      status: 'suspended',
      reason: 'Audit pause',
      revokedSessionCount: 2,
    });

    // Invalid transitions from suspended
    await expect(h.service.activateFirm(platformCtx, pending.id)).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(
      h.service.suspendFirm(platformCtx, pending.id, { reason: 'Already suspended' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // suspended -> active preserves original onboardedAt
    h.advanceClock(300_000);
    const reactivated = await h.service.reactivateFirm(platformCtx, pending.id, {
      reason: 'Review cleared',
    });
    expect(reactivated.status).toBe('active');
    expect(reactivated.onboardedAt?.toISOString()).toBe(originalOnboardedAt?.toISOString());

    // active -> archived sets archivedAt, revokes sessions, keeps record persisted
    h.advanceClock(300_000);
    const archived = await h.service.archiveFirm(platformCtx, pending.id, {
      reason: 'Firm wound up',
    });
    expect(archived.status).toBe('archived');
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(h.firms.has(pending.id)).toBe(true);
    expect(h.revokedCalls).toHaveLength(2);

    // Also allow pending -> archived directly
    const pendingToArchive = await h.service.createFirm(platformCtx, {
      firmCode: 'draft_drop',
      shortCode: 'drp',
      legalName: 'Dropped Draft LLP',
    });
    const dropped = await h.service.archiveFirm(platformCtx, pendingToArchive.id, {
      reason: 'Withdrawn application',
    });
    expect(dropped.status).toBe('archived');

    // Terminal archived rejects every lifecycle command
    await expect(h.service.activateFirm(platformCtx, pending.id)).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(
      h.service.suspendFirm(platformCtx, pending.id, { reason: 'No' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.reactivateFirm(platformCtx, pending.id, { reason: 'No' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.archiveFirm(platformCtx, pending.id, { reason: 'Already archived' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Missing firm -> 404 on lifecycle methods
    await expect(h.service.activateFirm(platformCtx, MISSING_FIRM_ID)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(
      h.service.suspendFirm(platformCtx, MISSING_FIRM_ID, { reason: 'Missing' }),
    ).rejects.toMatchObject({ statusCode: 404 });

    for (const ev of h.auditEvents) {
      expect(ev.firmId).toBeNull();
      expect(findTrackingKeys(ev)).toEqual([]);
    }
  });

  it('lists firms, scopes own-firm summary strictly to firmAdmin, and filters governance audit history cleanly', async () => {
    const h = createFirmHarness();
    const firmA = await h.service.createFirm(platformCtx, {
      firmCode: 'alpha',
      shortCode: 'alp',
      legalName: 'Alpha Legal LLP',
      activateImmediately: true,
    });
    const firmB = await h.service.createFirm(platformCtx, {
      firmCode: 'beta',
      shortCode: 'bet',
      legalName: 'Beta Legal LLP',
    });

    // Inject a private firm audit event targeting firmA.id that MUST NOT appear in governance audit reader
    h.auditEvents.push({
      id: new Types.ObjectId().toHexString(),
      firmId: firmA.id,
      actorType: 'firmUser',
      actorUserId: FIRM_ADMIN_USER_ID,
      actorRole: 'firmAdmin',
      action: 'invoice.finalized',
      targetType: PLATFORM_FIRM_AUDIT_TARGET_TYPE,
      targetId: firmA.id,
      summary: 'Private event',
      before: null,
      after: null,
      requestId: 'req-priv',
      createdAt: new Date(),
    });

    const listRes = await h.service.listFirms(platformCtx, {
      page: 1,
      limit: 10,
      sortOrder: 'desc',
      status: 'active',
      search: 'alp',
    });
    expect(listRes.items.map((f) => f.id)).toEqual([firmA.id]);
    expect(listRes.meta.total).toBe(1);

    const detail = await h.service.getFirmById(platformCtx, firmB.id);
    expect(detail.firmCode).toBe('BETA');
    await expect(h.service.getFirmById(platformCtx, MISSING_FIRM_ID)).rejects.toMatchObject({
      statusCode: 404,
    });

    const firmAdminCtx = buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: FIRM_ADMIN_USER_ID,
        sessionId: SESSION_ID,
        firmId: firmA.id,
        firmCode: firmA.firmCode,
        userType: 'firmAdmin',
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-fa', correlationId: 'corr-fa' },
    );
    const ownProfile = await h.service.getOwnFirmProfile(firmAdminCtx);
    expect(ownProfile).toEqual({
      id: firmA.id,
      firmCode: 'ALPHA',
      shortCode: 'ALP',
      legalName: 'Alpha Legal LLP',
      displayName: 'Alpha Legal LLP',
      status: 'active',
      onboardedAt: firmA.onboardedAt,
    });
    expect('archivedAt' in ownProfile).toBe(false);
    expect('adminUserIds' in ownProfile).toBe(false);

    for (const deniedType of ['user', 'staff'] as const) {
      const deniedCtx = buildTenantContextFromAuth(
        {
          actorType: 'firmUser',
          actorId: FIRM_ADMIN_USER_ID,
          sessionId: SESSION_ID,
          firmId: firmA.id,
          firmCode: firmA.firmCode,
          userType: deniedType,
          roleTemplateId: ROLE_ID,
          authzVersion: 1,
          mustResetPassword: false,
        },
        { requestId: 'req-denied', correlationId: 'corr-denied' },
      );
      await expect(h.service.getOwnFirmProfile(deniedCtx)).rejects.toMatchObject({
        statusCode: 403,
      });
    }

    const audits = await h.service.listFirmGovernanceAuditEvents(platformCtx, firmA.id, {
      page: 1,
      limit: 10,
    });
    expect(audits.items).toHaveLength(1);
    expect(audits.items[0]?.firmId).toBeNull();
    expect(audits.items[0]?.action).toBe('platform_firm.created');

    await expect(
      h.service.listFirmGovernanceAuditEvents(platformCtx, MISSING_FIRM_ID, {
        page: 1,
        limit: 10,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
