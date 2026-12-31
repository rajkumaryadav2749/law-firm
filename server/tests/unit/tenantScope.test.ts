import { type ClientSession, Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import * as dbModule from '@/config/db.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { FORBIDDEN_TENANT_INPUT_KEYS } from '@/middlewares/tenantContext.js';
import { AppError } from '@/utils/appError.js';
import { toDecimal128 } from '@/utils/money.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  requireTenantContext,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';
import {
  assertNoTenantFieldMutation,
  assertPrivateRecordOwnedByTenant,
  assertSameFirmReferences,
  findTenantScopeKeyPaths,
  resolveServiceTenantContext,
  runInTenantTransaction,
  stripOrRejectTenantFields,
  TENANT_SCOPE_KEYS,
} from '@/utils/tenantScope.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';
const REF_CLIENT_ID = '65f00000000000000000c001';
const REF_PROJECT_ID = '65f00000000000000000d001';
const REF_SHARED_CLIENT_ID = '65f00000000000000000e001';

const firmACtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_A_ID,
    firmCode: 'FA',
    userType: 'firmAdmin',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-a', correlationId: 'corr-a' },
);

const firmBCtx = buildTenantContextFromAuth(
  {
    actorType: 'firmUser',
    actorId: USER_A_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_B_ID,
    firmCode: 'FB',
    userType: 'user',
    roleTemplateId: ROLE_ID,
    authzVersion: 1,
    mustResetPassword: false,
  },
  { requestId: 'req-b', correlationId: 'corr-b' },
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

describe('tenantScope service helpers', () => {
  it('stays aligned with middleware anti-spoofing keys', () => {
    expect(TENANT_SCOPE_KEYS).toEqual(FORBIDDEN_TENANT_INPUT_KEYS);
  });

  it('resolves TenantContext fail-closed and rejects mismatches and PlatformContext', () => {
    expect(() => resolveServiceTenantContext()).toThrow(AppError);
    expect(resolveServiceTenantContext(firmACtx)).toBe(firmACtx);

    runWithPlatformContext(platformCtx, () => {
      expect(() => resolveServiceTenantContext()).toThrow(AppError);
      expect(() => resolveServiceTenantContext(firmACtx)).toThrow(AppError);
    });

    runWithTenantContext(firmACtx, () => {
      expect(resolveServiceTenantContext()).toBe(firmACtx);
      expect(resolveServiceTenantContext(firmACtx)).toBe(firmACtx);
      try {
        resolveServiceTenantContext(firmBCtx);
        expect.unreachable('Expected mismatch error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
        expect((err as AppError).statusCode).toBe(403);
        expect((err as AppError).message).not.toContain(FIRM_A_ID);
        expect((err as AppError).message).not.toContain(FIRM_B_ID);
      }
    });

    const corruptedCtx = { ...firmACtx, firmIdHex: FIRM_B_ID };
    expect(() => resolveServiceTenantContext(corruptedCtx)).toThrow(AppError);
  });

  it('detects, rejects, or strips tenant keys safely while preserving BSON leaves and handling cycles/depth', () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const clean = {
      amount: toDecimal128('100.50'),
      id: new Types.ObjectId(REF_PROJECT_ID),
      date: new Date('2026-12-30T00:00:00.000Z'),
      pattern: /abc/i,
      bytes: Buffer.from('ok'),
      circular,
    };
    expect(findTenantScopeKeyPaths(clean)).toEqual([]);
    expect(() => assertNoTenantFieldMutation(clean)).not.toThrow();

    const dirty = {
      name: 'Order',
      nested: { 'meta.firm_id': FIRM_B_ID },
      $rename: { title: 'tenantId' },
      $expr: { $eq: ['$firmId', FIRM_B_ID] },
    };
    const paths = findTenantScopeKeyPaths(dirty, {
      checkDollarRefs: true,
      checkRenameTargets: true,
    });
    expect(paths).toContain('input.nested.meta.firm_id');
    expect(paths).toContain('input.$rename.title->target');
    expect(paths).toContain('input.$expr.$eq[0](exprRef)');

    expect(() => stripOrRejectTenantFields({ name: 'X', firmId: FIRM_B_ID })).toThrow(AppError);

    const stripped = stripOrRejectTenantFields(
      { name: 'X', firmId: FIRM_B_ID, nested: { tenant_id: FIRM_B_ID, keep: true } },
      { mode: 'strip' },
    );
    expect(stripped).toEqual({ name: 'X', nested: { keep: true } });

    // Depth-limit fails closed
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 6; i += 1) {
      deep = { child: deep };
    }
    expect(() => findTenantScopeKeyPaths(deep, { maxDepth: 3 })).toThrow(AppError);
  });

  it('asserts private record ownership without leaking IDs', () => {
    runWithTenantContext(firmACtx, () => {
      expect(() =>
        assertPrivateRecordOwnedByTenant({ firmId: new Types.ObjectId(FIRM_A_ID) }),
      ).not.toThrow();
      expect(() => assertPrivateRecordOwnedByTenant({ firmId: FIRM_A_ID })).not.toThrow();

      for (const bad of [
        null,
        undefined,
        {},
        { firmId: 'invalid' },
        { firmId: new Types.ObjectId(FIRM_B_ID) },
        { firmId: FIRM_B_ID },
      ]) {
        try {
          assertPrivateRecordOwnedByTenant(bad as { firmId?: unknown });
          expect.unreachable('Expected ownership failure');
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
          expect((err as AppError).statusCode).toBe(403);
          expect((err as AppError).message).not.toContain(FIRM_A_ID);
          expect((err as AppError).message).not.toContain(FIRM_B_ID);
        }
      }
    });
  });

  it('validates same-firm private references and isolates global references cleanly', async () => {
    const ownedPrivate = new Set<string>([REF_CLIENT_ID, REF_PROJECT_ID]);
    const verifier = vi.fn(async (ref: { field: string; id: Types.ObjectId }, ctx) => {
      expect(ctx.firmIdHex).toBe(FIRM_A_ID);
      return ownedPrivate.has(ref.id.toHexString());
    });

    await runWithTenantContext(firmACtx, async () => {
      await assertSameFirmReferences(
        [
          { field: 'clientProfileId', id: REF_CLIENT_ID },
          { field: 'projectId', id: new Types.ObjectId(REF_PROJECT_ID) },
          { scope: 'global', field: 'sharedClientId', id: REF_SHARED_CLIENT_ID },
        ],
        verifier,
      );
      expect(verifier).toHaveBeenCalledTimes(2);

      // Cross-firm ID returns neutral 404 by default without leaking ID or existence
      try {
        await assertSameFirmReferences(
          [{ field: 'projectId', id: '65f00000000000000000f999' }],
          verifier,
        );
        expect.unreachable('Expected 404');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(404);
        expect((err as AppError).code).toBe(ERROR_CODES.NOT_FOUND);
        expect((err as AppError).message).toBe('Referenced resource not found');
      }

      // Optional forbidden mode
      try {
        await assertSameFirmReferences(
          [{ field: 'projectId', id: '65f00000000000000000f999' }],
          verifier,
          { onMismatch: 'forbidden' },
        );
        expect.unreachable('Expected 403');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(403);
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      }

      // Private field cannot spoof scope: 'global' to skip verification
      await expect(
        assertSameFirmReferences(
          [{ scope: 'global', field: 'projectId' as 'sharedClientId', id: REF_PROJECT_ID }],
          verifier,
        ),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      });

      // Global verifier hook denies invisible shared ref
      await expect(
        assertSameFirmReferences(
          [{ scope: 'global', field: 'sharedClientId', id: REF_SHARED_CLIENT_ID }],
          verifier,
          { globalVerifier: async () => false },
        ),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
      });

      // Malformed ObjectId throws 400 validation error
      await expect(
        assertSameFirmReferences([{ field: 'projectId', id: 'not-valid' }], verifier),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.VALIDATION_ERROR,
      });
    });
  });

  it('preserves verified TenantContext across runInTenantTransaction callbacks', async () => {
    const fakeSession = { id: 'session-tx-1' } as unknown as ClientSession;
    const txSpy = vi
      .spyOn(dbModule, 'withDbTransaction')
      .mockImplementation(async (work) => work(fakeSession));

    const result = await runInTenantTransaction(async (session, ctx) => {
      await Promise.resolve();
      const active = requireTenantContext();
      expect(session).toBe(fakeSession);
      expect(active.firmIdHex).toBe(FIRM_A_ID);
      expect(ctx.firmIdHex).toBe(FIRM_A_ID);
      return `${active.firmCode}:${ctx.actorIdHex}`;
    }, firmACtx);

    expect(result).toBe(`FA:${USER_A_ID}`);
    expect(txSpy).toHaveBeenCalledTimes(1);

    await expect(runInTenantTransaction(async () => 'nope')).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    });
  });
});
