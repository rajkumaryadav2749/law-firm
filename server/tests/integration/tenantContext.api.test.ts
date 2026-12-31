import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { requireFirmAuth, requirePlatformAdminAuth } from '@/middlewares/authenticate.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import {
  rejectSpoofedTenantScope,
  requireFirmTenantContext,
  requirePlatformAdminContext,
} from '@/middlewares/tenantContext.js';
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';
import {
  getOptionalTenantContext,
  requirePlatformContext,
  requireTenantContext,
} from '@/utils/tenantContext.js';

const FIRM_A_ID = '65f000000000000000000001';
const FIRM_B_ID = '65f000000000000000000002';
const ROLE_ID = '65f000000000000000000010';
const USER_A_ID = '65f000000000000000000101';
const USER_B_ID = '65f000000000000000000102';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

function buildTenantTestApp() {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());

  app.post(
    '/firm/items',
    requireFirmAuth({ jwtConfig: JWT_CONFIG }),
    requireFirmTenantContext(),
    async (req, res) => {
      const delayMs = req.body?.delayMs === 25 ? 25 : 2;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const active = requireTenantContext();
      res.status(200).json({
        reqFirmId: req.tenant?.firmIdHex,
        alsFirmId: active.firmIdHex,
        firmCode: active.firmCode,
      });
    },
  );

  app.post('/firm/unauthed-tenant-guard', requireFirmTenantContext(), (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/firm/platform-spoof-guard', rejectSpoofedTenantScope(), (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/platform/unauthed-guard', requirePlatformAdminContext(), (_req, res) => {
    res.json({ ok: true });
  });

  app.get(
    '/platform/overview',
    requirePlatformAdminAuth({ jwtConfig: JWT_CONFIG }),
    requirePlatformAdminContext(),
    async (req, res) => {
      await Promise.resolve();
      const platform = requirePlatformContext();
      res.status(200).json({
        reqFirmId: req.platformContext?.firmId,
        alsFirmId: platform.firmId,
        tenantInsidePlatform: getOptionalTenantContext() ?? null,
      });
    },
  );

  app.use(createErrorHandler(createLogger({ enabled: false })));
  return app;
}

describe('tenantContext HTTP integration suite', () => {
  const app = buildTenantTestApp();
  const tokenA = signFirmAccessToken(
    {
      sub: USER_A_ID,
      sid: SESSION_ID,
      firmId: FIRM_A_ID,
      firmCode: 'FA',
      userType: 'user',
      roleTemplateId: ROLE_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );
  const tokenB = signFirmAccessToken(
    {
      sub: USER_B_ID,
      sid: SESSION_ID,
      firmId: FIRM_B_ID,
      firmCode: 'FB',
      userType: 'user',
      roleTemplateId: ROLE_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );
  const tokenPlatform = signPlatformAccessToken(
    {
      sub: ADMIN_ID,
      sid: SESSION_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    JWT_CONFIG,
  );

  it('resolves isolated AsyncLocalStorage tenant context across concurrent Firm A & B requests', async () => {
    const [resA, resB] = await Promise.all([
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Matter A', delayMs: 25 }),
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ title: 'Matter B', delayMs: 2 }),
    ]);

    expect(resA.status).toBe(200);
    expect(resA.body).toEqual({
      reqFirmId: FIRM_A_ID,
      alsFirmId: FIRM_A_ID,
      firmCode: 'FA',
    });

    expect(resB.status).toBe(200);
    expect(resB.body).toEqual({
      reqFirmId: FIRM_B_ID,
      alsFirmId: FIRM_B_ID,
      firmCode: 'FB',
    });
  });

  it('rejects client-supplied firmId/firm_id/tenantId/X-Firm-Id/X-Tenant-Id even when matching own firm', async () => {
    const vectors = [
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ firmId: FIRM_B_ID }),
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ firmId: FIRM_A_ID }),
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ nested: { firm_id: FIRM_B_ID } }),
      request(app)
        .post(`/firm/items?firmId=${FIRM_B_ID}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({}),
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Firm-Id', FIRM_B_ID)
        .send({}),
      request(app)
        .post('/firm/items')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Tenant-Id', FIRM_B_ID)
        .send({}),
      request(app).post('/firm/platform-spoof-guard').send({ tenantId: FIRM_B_ID }),
    ];

    const responses = await Promise.all(vectors);
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect(JSON.stringify(res.body)).not.toContain(FIRM_B_ID);
      expect(JSON.stringify(res.body)).not.toContain(FIRM_A_ID);
    }
  });

  it('enforces unauthenticated 401 and strict separation between platformAdmin and firmUser contexts', async () => {
    const unauthedFirm = await request(app).post('/firm/items').send({});
    expect(unauthedFirm.status).toBe(401);

    const guardNoAuthFirm = await request(app).post('/firm/unauthed-tenant-guard').send({});
    expect(guardNoAuthFirm.status).toBe(401);

    const guardNoAuthPlatform = await request(app).get('/platform/unauthed-guard');
    expect(guardNoAuthPlatform.status).toBe(401);

    const platformOnFirm = await request(app)
      .post('/firm/items')
      .set('Authorization', `Bearer ${tokenPlatform}`)
      .send({});
    expect(platformOnFirm.status).toBe(403);

    const platformOk = await request(app)
      .get('/platform/overview')
      .set('Authorization', `Bearer ${tokenPlatform}`);
    expect(platformOk.status).toBe(200);
    expect(platformOk.body).toEqual({
      reqFirmId: null,
      alsFirmId: null,
      tenantInsidePlatform: null,
    });
  });
});
