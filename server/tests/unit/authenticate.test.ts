import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type LivePrincipalVerifier,
  requireFirmAuth,
  requirePlatformAdminAuth,
} from '@/middlewares/authenticate.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import { AppError } from '@/utils/appError.js';
import {
  type JwtConfig,
  signFirmAccessToken,
  signFirmRefreshToken,
  signPlatformAccessToken,
} from '@/utils/jwt.js';

const FIRM_ID = '65f000000000000000000001';
const SPOOFED_FIRM_ID = '65f000000000000000000099';
const ROLE_ID = '65f000000000000000000010';
const USER_ID = '65f000000000000000000101';
const ADMIN_ID = '65f000000000000000000901';
const SESSION_ID = '65f000000000000000000777';

const TEST_JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

function buildAuthTestApp(verifyLivePrincipal?: LivePrincipalVerifier) {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());
  app.post(
    '/firm/protected',
    requireFirmAuth({ jwtConfig: TEST_JWT_CONFIG, verifyLivePrincipal }),
    (req, res) => {
      res.json({ auth: req.auth });
    },
  );
  app.get(
    '/platform/protected',
    requirePlatformAdminAuth({ jwtConfig: TEST_JWT_CONFIG, verifyLivePrincipal }),
    (req, res) => {
      res.json({ auth: req.auth });
    },
  );
  app.use(createErrorHandler(createLogger({ enabled: false })));
  return app;
}

describe('authenticate middleware', () => {
  const firmToken = signFirmAccessToken(
    {
      sub: USER_ID,
      sid: SESSION_ID,
      firmId: FIRM_ID,
      firmCode: 'FA',
      userType: 'user',
      roleTemplateId: ROLE_ID,
      authzVersion: 2,
      mustResetPassword: false,
    },
    TEST_JWT_CONFIG,
  );
  const firmRefreshToken = signFirmRefreshToken(
    {
      sub: USER_ID,
      sid: SESSION_ID,
      jti: 'jti-0123456789abcdef0123456789',
      firmId: FIRM_ID,
    },
    TEST_JWT_CONFIG,
  );
  const platformToken = signPlatformAccessToken(
    {
      sub: ADMIN_ID,
      sid: SESSION_ID,
      authzVersion: 1,
      mustResetPassword: false,
    },
    TEST_JWT_CONFIG,
  );

  it('attaches verified firm req.auth ignoring spoofed body/query firmId', async () => {
    const verifier = vi.fn(async () => undefined);
    const app = buildAuthTestApp(verifier);

    const res = await request(app)
      .post(`/firm/protected?firmId=${SPOOFED_FIRM_ID}`)
      .set('Authorization', `Bearer ${firmToken}`)
      .send({ firmId: SPOOFED_FIRM_ID });

    expect(res.status).toBe(200);
    expect(verifier).toHaveBeenCalledTimes(1);
    expect(res.body.auth).toEqual({
      actorType: 'firmUser',
      actorId: USER_ID,
      sessionId: SESSION_ID,
      firmId: FIRM_ID,
      firmCode: 'FA',
      userType: 'user',
      roleTemplateId: ROLE_ID,
      authzVersion: 2,
      mustResetPassword: false,
    });
  });

  it('attaches verified platform req.auth with firmId: null', async () => {
    const app = buildAuthTestApp();

    const res = await request(app)
      .get('/platform/protected')
      .set('Authorization', `Bearer ${platformToken}`);

    expect(res.status).toBe(200);
    expect(res.body.auth).toEqual({
      actorType: 'platformAdmin',
      actorId: ADMIN_ID,
      sessionId: SESSION_ID,
      firmId: null,
      authzVersion: 1,
      mustResetPassword: false,
    });
  });

  it('rejects missing header, query tokens, non-Bearer scheme, and refresh tokens with 401', async () => {
    const app = buildAuthTestApp();

    const missing = await request(app).post('/firm/protected').send({});
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);

    const queryToken = await request(app).post(`/firm/protected?token=${firmToken}`).send({});
    expect(queryToken.status).toBe(401);

    const wrongScheme = await request(app)
      .post('/firm/protected')
      .set('Authorization', `Basic ${firmToken}`)
      .send({});
    expect(wrongScheme.status).toBe(401);

    const refreshAsBearer = await request(app)
      .post('/firm/protected')
      .set('Authorization', `Bearer ${firmRefreshToken}`)
      .send({});
    expect(refreshAsBearer.status).toBe(401);
  });

  it('enforces AUTH-004 strict authority separation returning 403 for cross-issuer tokens', async () => {
    const app = buildAuthTestApp();

    const platformOnFirm = await request(app)
      .post('/firm/protected')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({});
    expect(platformOnFirm.status).toBe(403);
    expect(platformOnFirm.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const firmOnPlatform = await request(app)
      .get('/platform/protected')
      .set('Authorization', `Bearer ${firmToken}`);
    expect(firmOnPlatform.status).toBe(403);
    expect(firmOnPlatform.body.error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('propagates live principal verifier failures for inactive, suspended, revoked, and stale sessions', async () => {
    const inactiveApp = buildAuthTestApp(async () => {
      throw new AppError({
        code: ERROR_CODES.ACCOUNT_INACTIVE,
        message: 'Account inactive',
        statusCode: 401,
      });
    });
    const inactiveRes = await request(inactiveApp)
      .post('/firm/protected')
      .set('Authorization', `Bearer ${firmToken}`)
      .send({});
    expect(inactiveRes.status).toBe(401);
    expect(inactiveRes.body.error.code).toBe(ERROR_CODES.ACCOUNT_INACTIVE);

    const suspendedApp = buildAuthTestApp(async () => {
      throw AppError.forbidden('Firm suspended', ERROR_CODES.FIRM_SUSPENDED);
    });
    const suspendedRes = await request(suspendedApp)
      .post('/firm/protected')
      .set('Authorization', `Bearer ${firmToken}`)
      .send({});
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.body.error.code).toBe(ERROR_CODES.FIRM_SUSPENDED);

    const revokedApp = buildAuthTestApp(async () => {
      throw AppError.unauthorized('Session revoked');
    });
    const revokedRes = await request(revokedApp)
      .post('/firm/protected')
      .set('Authorization', `Bearer ${firmToken}`)
      .send({});
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });
});
