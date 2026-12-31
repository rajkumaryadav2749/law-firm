import { type Model, Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { createEmptyPermissionMatrix } from '@/constants/permissions.js';
import type { RoleTemplateDocument } from '@/models/access/roleTemplate.model.js';
import { createRoleTemplateRepository } from '@/repositories/roleTemplate.repository.js';
import {
  type AuditEventRecord,
  type AuditEventStore,
  createAuditEventService,
} from '@/services/auditEvent.service.js';
import {
  createRoleTemplateService,
  type RoleTemplateUserLinkPort,
  type RoleTemplateUserSnapshot,
} from '@/services/roleTemplate.service.js';
import { AppError } from '@/utils/appError.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const FIRM_A = '65fa00000000000000000001';
const FIRM_B = '65fa00000000000000000002';
const ADMIN_A = '65fa00000000000000000101';
const ADMIN_B = '65fa00000000000000000201';
const STAFF_A = '65fa00000000000000000105';
const ASSOC_A = '65fa00000000000000000106';

const ctxAdminA = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    firmId: FIRM_A,
    firmCode: 'FA',
    actorId: ADMIN_A,
    sessionId: '65fa00000000000000000701',
    userType: 'firmAdmin',
    roleTemplateId: '000000000000000000000001',
    authzVersion: 1,
    mustResetPassword: false,
  },
  {
    requestId: 'req-a1',
    correlationId: 'cor-a1',
    source: 'httpSession',
  },
);

const ctxAdminB = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    firmId: FIRM_B,
    firmCode: 'FB',
    actorId: ADMIN_B,
    sessionId: '65fa00000000000000000702',
    userType: 'firmAdmin',
    roleTemplateId: '000000000000000000000001',
    authzVersion: 1,
    mustResetPassword: false,
  },
  {
    requestId: 'req-b1',
    correlationId: 'cor-b1',
    source: 'httpSession',
  },
);

type StoredTemplateRow = Record<string, unknown> & {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  name: string;
  normalizedName: string;
  createdAt: Date;
  updatedAt: Date;
};

function matchesCond(value: unknown, cond: unknown): boolean {
  if (cond instanceof Types.ObjectId) {
    return value instanceof Types.ObjectId && value.toHexString() === cond.toHexString();
  }
  if (cond instanceof RegExp) return typeof value === 'string' && cond.test(value);
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const obj = cond as Record<string, unknown>;
    if ('$ne' in obj) {
      const target = obj.$ne;
      if (target instanceof Types.ObjectId && value instanceof Types.ObjectId) {
        return value.toHexString() !== target.toHexString();
      }
      return value !== target;
    }
  }
  return value === cond;
}

function matchesFilter(doc: StoredTemplateRow, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$and' && Array.isArray(v)) {
      if (!v.every((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (!matchesCond(doc[k], v)) return false;
  }
  return true;
}

function createHarness() {
  const clock = new Date('2026-12-31T10:00:00.000Z');
  const rows: StoredTemplateRow[] = [];
  const auditEvents: AuditEventRecord[] = [];
  const users = new Map<string, RoleTemplateUserSnapshot>([
    [
      STAFF_A,
      {
        id: STAFF_A,
        firmId: FIRM_A,
        userType: 'staff',
        fullName: 'Clerk A',
        status: 'active',
        roleTemplateId: '000000000000000000000003',
        permissionOverrides: {},
        authzVersion: 1,
      },
    ],
    [
      ASSOC_A,
      {
        id: ASSOC_A,
        firmId: FIRM_A,
        userType: 'user',
        fullName: 'Associate A',
        status: 'active',
        roleTemplateId: '000000000000000000000002',
        permissionOverrides: {},
        authzVersion: 1,
      },
    ],
  ]);

  const checkUnique = (candidate: StoredTemplateRow, excludeId?: Types.ObjectId) => {
    for (const r of rows) {
      if (excludeId && r._id.toHexString() === excludeId.toHexString()) continue;
      if (r.firmId.toHexString() !== candidate.firmId.toHexString()) continue;
      if (r.normalizedName === candidate.normalizedName || r.name === candidate.name) {
        const err = new Error('E11000') as Error & { code: number };
        err.code = 11000;
        throw err;
      }
    }
  };

  const makeChain = (execFn: () => unknown) => {
    const c = {
      sort: () => c,
      skip: () => c,
      limit: () => c,
      session: () => c,
      populate: () => c,
      lean: () => c,
      exec: async () => execFn(),
    };
    return c;
  };

  const modelStub = {
    collection: { name: COLLECTIONS.ROLE_TEMPLATES },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => rows.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r }))),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => rows.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      return docs.map((input) => {
        const row: StoredTemplateRow = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          name: input.name as string,
          normalizedName: input.normalizedName as string,
          createdAt: clock,
          updatedAt: clock,
        };
        checkUnique(row);
        rows.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = rows.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        const next: StoredTemplateRow = {
          ...hit,
          ...(update.$set ?? {}),
          updatedAt: new Date(clock.getTime() + 1000),
        };
        checkUnique(next, hit._id);
        Object.assign(hit, next);
        return { ...hit };
      }),
  } as unknown as Model<RoleTemplateDocument>;

  const repository = createRoleTemplateRepository(modelStub);

  const userLinks: RoleTemplateUserLinkPort = {
    async countAssignedUsers(firmId, roleTemplateId) {
      return [...users.values()].filter(
        (u) =>
          u.firmId === firmId &&
          u.roleTemplateId === roleTemplateId &&
          (u.status === 'active' || u.status === 'invited' || u.status === 'locked'),
      ).length;
    },
    async bumpAuthzVersionForTemplateUsers(firmId, roleTemplateId) {
      let count = 0;
      for (const u of users.values()) {
        if (u.firmId === firmId && u.roleTemplateId === roleTemplateId) {
          u.authzVersion += 1;
          count += 1;
        }
      }
      return count;
    },
    async findUserAuthzSnapshot(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? { ...u } : null;
    },
    async updateUserRoleAndOverrides(firmId, userId, patch) {
      const u = users.get(userId);
      if (!u || u.firmId !== firmId) return null;
      u.roleTemplateId = patch.roleTemplateId;
      u.permissionOverrides = patch.permissionOverrides;
      if (patch.fieldVisibility !== undefined) {
        u.fieldVisibility = patch.fieldVisibility;
      }
      u.authzVersion = patch.nextAuthzVersion;
      return { ...u };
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

  const service = createRoleTemplateService({
    store: { repository },
    userLinks,
    auditService: createAuditEventService(auditStore, () => clock),
  });

  return { service, users, auditEvents };
}

describe('roleTemplate.service (017.2)', () => {
  it('seeds D-05 defaults idempotently, isolates names across firms, and rejects duplicates inside one firm', async () => {
    const h = createHarness();

    const firstSeed = await h.service.seedDefaultRoleTemplates(ctxAdminA);
    expect(firstSeed.created).toHaveLength(5);
    expect(firstSeed.skipped).toHaveLength(0);

    const secondSeed = await h.service.seedDefaultRoleTemplates(ctxAdminA);
    expect(secondSeed.created).toHaveLength(0);
    expect(secondSeed.skipped).toHaveLength(5);

    // Firm B can independently create/seed templates with identical names
    const customMatrix = createEmptyPermissionMatrix();
    customMatrix.EXPENSES.VIEW = true;
    const firmBCustom = await h.service.createRoleTemplate(
      { name: 'Court Clerk', targetUserType: 'staff', permissions: customMatrix },
      ctxAdminB,
    );
    expect(firmBCustom.firmId).toBe(FIRM_B);

    // Duplicate case-insensitive name inside Firm A -> 409
    await expect(
      h.service.createRoleTemplate(
        { name: 'court clerk', targetUserType: 'staff', permissions: customMatrix },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT_STALE_VERSION });

    // Cross-firm lookup/update -> neutral 404
    await expect(h.service.getRoleTemplateById(firmBCustom.id, ctxAdminA)).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.NOT_FOUND,
    });
    await expect(
      h.service.updateRoleTemplate(firmBCustom.id, { description: 'Tamper' }, ctxAdminA),
    ).rejects.toMatchObject({ statusCode: 404, code: ERROR_CODES.NOT_FOUND });
  });

  it('bumps authzVersion on template edit, blocks deactivating assigned templates, and enforces ceilings/overrides', async () => {
    const h = createHarness();
    const seeded = await h.service.seedDefaultRoleTemplates(ctxAdminA);
    const seniorTemplate = seeded.created.find((t) => t.name === 'Senior Associate')!;
    const clerkTemplate = seeded.created.find((t) => t.name === 'Court Clerk')!;

    // Assign Senior Associate to ASSOC_A with explicit deny override on EXPENSES.ADD
    const assigned = await h.service.updateUserRoleAndOverrides(
      ASSOC_A,
      {
        roleTemplateId: seniorTemplate.id,
        permissionOverrides: { EXPENSES: { ADD: false }, DRAFTING: { DELETE: true } },
      },
      ctxAdminA,
    );
    expect(assigned.authzVersion).toBe(2);
    expect(assigned.effectivePermissions.EXPENSES.ADD).toBe(false);
    expect(assigned.resolvedMatrix.EXPENSES.ADD.source).toBe('userDenyOverride');
    expect(assigned.effectivePermissions.DRAFTING.DELETE).toBe(true);
    expect(assigned.resolvedMatrix.DRAFTING.DELETE.source).toBe('userAllowOverride');

    // Editing assigned template bumps authzVersion on ASSOC_A
    const nextMatrix = structuredClone(seniorTemplate.permissions);
    nextMatrix.CLIENT_MASTER.EDIT = true;
    const updatedTpl = await h.service.updateRoleTemplate(
      seniorTemplate.id,
      { permissions: nextMatrix },
      ctxAdminA,
    );
    expect(updatedTpl.affectedUsersCount).toBe(1);
    expect(h.users.get(ASSOC_A)!.authzVersion).toBe(3);

    // Cannot deactivate template assigned to ASSOC_A -> 409
    await expect(
      h.service.deactivateRoleTemplate(
        seniorTemplate.id,
        { reason: 'Retiring template' },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Deactivating unassigned clerkTemplate succeeds; duplicate fails; assigning inactive fails
    const deact = await h.service.deactivateRoleTemplate(
      clerkTemplate.id,
      { reason: 'Temporarily retired' },
      ctxAdminA,
    );
    expect(deact.isActive).toBe(false);
    await expect(
      h.service.deactivateRoleTemplate(clerkTemplate.id, { reason: 'Again' }, ctxAdminA),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      h.service.updateUserRoleAndOverrides(
        STAFF_A,
        { roleTemplateId: clerkTemplate.id },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    const react = await h.service.activateRoleTemplate(clerkTemplate.id, {}, ctxAdminA);
    expect(react.isActive).toBe(true);
    await expect(h.service.activateRoleTemplate(clerkTemplate.id, {}, ctxAdminA)).rejects.toThrow(
      AppError,
    );

    // Panel ceiling blocks staff PAYMENT_PAY:true and user USER_STAFF_MANAGEMENT:true
    await expect(
      h.service.updateUserRoleAndOverrides(
        STAFF_A,
        { roleTemplateId: clerkTemplate.id, permissionOverrides: { PAYMENT_PAY: { VIEW: true } } },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.PANEL_CEILING_DENIED });
    await expect(
      h.service.updateUserRoleAndOverrides(
        ASSOC_A,
        { permissionOverrides: { USER_STAFF_MANAGEMENT: { VIEW: true } } },
        ctxAdminA,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.PANEL_CEILING_DENIED });

    // resetOverrides clears explicit overrides and bumps authzVersion
    const resetRes = await h.service.updateUserRoleAndOverrides(
      ASSOC_A,
      { resetOverrides: true },
      ctxAdminA,
    );
    expect(resetRes.permissionOverrides).toEqual({});
    expect(resetRes.effectivePermissions.EXPENSES.ADD).toBe(true);
    expect(resetRes.authzVersion).toBe(4);

    // fieldVisibility updates merge cleanly, bump authzVersion, and reset to template defaults (RBAC-007)
    const fvUpdate = await h.service.updateUserRoleAndOverrides(
      ASSOC_A,
      { fieldVisibility: { canViewInternalSynopsis: true, canViewCounselFees: true } },
      ctxAdminA,
    );
    expect(fvUpdate.fieldVisibility.canViewInternalSynopsis).toBe(true);
    expect(fvUpdate.fieldVisibility.canViewCounselFees).toBe(true);
    expect(fvUpdate.effectiveFieldVisibility.canViewInternalSynopsis).toBe(true);
    expect(fvUpdate.effectiveFieldVisibility.canViewBillingTotals).toBe(false);
    expect(fvUpdate.authzVersion).toBe(5);

    const fvReset = await h.service.updateUserRoleAndOverrides(
      ASSOC_A,
      { resetFieldVisibilityToTemplate: true },
      ctxAdminA,
    );
    expect(fvReset.fieldVisibility).toEqual(seniorTemplate.fieldVisibilityDefaults);
    expect(fvReset.effectiveFieldVisibility.canViewCounselFees).toBe(false);
    expect(fvReset.authzVersion).toBe(6);

    // Audit events carry firmId and zero IP/device keys (OOS-16)
    expect(h.auditEvents.length).toBeGreaterThanOrEqual(5);
    for (const ev of h.auditEvents) {
      expect(ev.firmId).toBe(FIRM_A);
      expect(JSON.stringify(ev).toLowerCase()).not.toMatch(/ipaddress|useragent|deviceid/);
    }
  });
});
