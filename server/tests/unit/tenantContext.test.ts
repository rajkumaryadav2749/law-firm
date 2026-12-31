import type { Request } from 'express';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { findSpoofedTenantFields } from '@/middlewares/tenantContext.js';
import { AppError } from '@/utils/appError.js';
import {
  assertMatchesActiveTenant,
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  getExecutionContext,
  getOptionalTenantContext,
  requirePlatformContext,
  requireTenantContext,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';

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
    actorId: USER_B_ID,
    sessionId: SESSION_ID,
    firmId: FIRM_B_ID,
    firmCode: 'FB',
    userType: 'user',
    roleTemplateId: ROLE_ID,
    authzVersion: 2,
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

describe('tenantContext AsyncLocalStorage helpers', () => {
  it('propagates immutable firm context across async/await and setTimeout without cross-bleed', async () => {
    expect(Object.isFrozen(firmACtx)).toBe(true);
    expect(Object.isFrozen(platformCtx)).toBe(true);

    const results = await Promise.all([
      runWithTenantContext(firmACtx, async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        const active = requireTenantContext();
        return `${active.firmCode}:${active.firmIdHex}:${getExecutionContext()?.scope}`;
      }),
      runWithTenantContext(firmBCtx, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const active = requireTenantContext();
        return `${active.firmCode}:${active.firmIdHex}:${getExecutionContext()?.scope}`;
      }),
    ]);

    expect(results).toEqual([`FA:${FIRM_A_ID}:firm`, `FB:${FIRM_B_ID}:firm`]);
    expect(getExecutionContext()).toBeUndefined();
  });

  it('enforces fail-closed scope boundaries between firm and platform contexts', () => {
    expect(getOptionalTenantContext()).toBeUndefined();
    expect(() => requireTenantContext()).toThrow(AppError);
    expect(() => requireTenantContext()).toThrow(/Firm tenant context is required/);
    expect(() => requirePlatformContext()).toThrow(AppError);

    try {
      requireTenantContext();
    } catch (err) {
      expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect((err as AppError).statusCode).toBe(403);
    }

    runWithPlatformContext(platformCtx, () => {
      expect(getOptionalTenantContext()).toBeUndefined();
      expect(requirePlatformContext().firmId).toBeNull();
      expect(() => requireTenantContext()).toThrow(AppError);
    });

    runWithTenantContext(firmACtx, () => {
      expect(() => requirePlatformContext()).toThrow(AppError);
      expect(() => assertMatchesActiveTenant(FIRM_A_ID)).not.toThrow();
      expect(() => assertMatchesActiveTenant(new mongoose.Types.ObjectId(FIRM_A_ID))).not.toThrow();

      try {
        assertMatchesActiveTenant(FIRM_B_ID);
        expect.unreachable('Expected mismatch error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
        expect((err as AppError).message).not.toContain(FIRM_A_ID);
      }

      try {
        assertMatchesActiveTenant('not-an-objectid');
        expect.unreachable('Expected invalid ID error');
      } catch (err) {
        expect((err as AppError).code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      }
    });
  });

  it('detects spoofed tenant fields recursively, handles circular objects, and respects allowMatchingParamFirmId', () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const cleanReq = {
      body: { title: 'Hearing Note', nested: { safe: true }, circular },
      query: { page: '1' },
      headers: { authorization: 'Bearer token' },
      params: { id: '123' },
    } as unknown as Request;
    expect(findSpoofedTenantFields(cleanReq)).toEqual([]);

    const spoofedReq = {
      body: {
        firmId: FIRM_B_ID,
        items: [{ nested: { firm_id: FIRM_B_ID } }],
        deep: { l1: { l2: { l3: { tenantId: FIRM_B_ID } } } },
      },
      query: { firmId: FIRM_B_ID },
      headers: { 'x-firm-id': FIRM_B_ID, 'x-tenant-id': FIRM_B_ID },
      params: { firmId: FIRM_B_ID },
    } as unknown as Request;

    const found = findSpoofedTenantFields(spoofedReq);
    expect(found).toContain('body.firmId');
    expect(found).toContain('body.items[0].nested.firm_id');
    expect(found).toContain('body.deep.l1.l2.l3.tenantId');
    expect(found).toContain('query.firmId');
    expect(found).toContain('header.x-firm-id');
    expect(found).toContain('header.x-tenant-id');
    expect(found).toContain('params.firmId');
    expect(JSON.stringify(found)).not.toContain(FIRM_B_ID);

    const ownParamReq = {
      body: {},
      query: {},
      headers: {},
      params: { firmId: FIRM_A_ID },
      auth: {
        actorType: 'firmUser',
        actorId: USER_A_ID,
        sessionId: SESSION_ID,
        firmId: FIRM_A_ID,
        firmCode: 'FA',
        userType: 'user',
        roleTemplateId: ROLE_ID,
        authzVersion: 1,
        mustResetPassword: false,
      },
    } as unknown as Request;
    expect(findSpoofedTenantFields(ownParamReq)).toEqual(['params.firmId']);
    expect(findSpoofedTenantFields(ownParamReq, { allowMatchingParamFirmId: true })).toEqual([]);
  });
});
