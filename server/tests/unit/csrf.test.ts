import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { createCsrfMiddleware } from '@/middlewares/csrf.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, generateCsrfToken } from '@/utils/authCookies.js';

function buildCsrfTestApp(options?: { allowedOrigins?: readonly string[] }) {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(cookieParser());
  app.use(express.json());
  app.use(createCsrfMiddleware({ allowedOrigins: options?.allowedOrigins }));
  app.get('/ping', (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/mutate', (_req, res) => {
    res.json({ mutated: true });
  });
  app.use(createErrorHandler(createLogger({ enabled: false })));
  return app;
}

describe('CSRF double-submit and origin middleware', () => {
  it('allows safe methods without CSRF cookie or header', async () => {
    const app = buildCsrfTestApp({ allowedOrigins: ['https://app.lexerp.in'] });

    const getRes = await request(app).get('/ping');
    expect(getRes.status).toBe(200);

    const headRes = await request(app).head('/ping');
    expect(headRes.status).toBe(200);

    const optionsRes = await request(app).options('/mutate');
    expect(optionsRes.status).toBe(200);
  });

  it('accepts mutating requests with valid matching cookie/header tokens and allowed Origin', async () => {
    const app = buildCsrfTestApp({ allowedOrigins: ['https://app.lexerp.in'] });
    const token = generateCsrfToken();

    const res = await request(app)
      .post('/mutate')
      .set('Origin', 'https://app.lexerp.in')
      .set('Cookie', `${CSRF_COOKIE_NAME}=${token}`)
      .set(CSRF_HEADER_NAME, token)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mutated: true });
  });

  it('rejects missing, mismatched, malformed, and wrong-origin mutating requests with 403 without echoing cookie token', async () => {
    const app = buildCsrfTestApp({ allowedOrigins: ['https://app.lexerp.in'] });
    const token = generateCsrfToken();
    const otherToken = generateCsrfToken();

    const missingCookie = await request(app).post('/mutate').set(CSRF_HEADER_NAME, token).send({});
    expect(missingCookie.status).toBe(403);
    expect(missingCookie.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const missingHeader = await request(app)
      .post('/mutate')
      .set('Cookie', `${CSRF_COOKIE_NAME}=${token}`)
      .send({});
    expect(missingHeader.status).toBe(403);
    expect(JSON.stringify(missingHeader.body)).not.toContain(token);

    const mismatched = await request(app)
      .post('/mutate')
      .set('Cookie', `${CSRF_COOKIE_NAME}=${token}`)
      .set(CSRF_HEADER_NAME, otherToken)
      .send({});
    expect(mismatched.status).toBe(403);
    expect(JSON.stringify(mismatched.body)).not.toContain(token);

    const tooShort = await request(app)
      .post('/mutate')
      .set('Cookie', `${CSRF_COOKIE_NAME}=short`)
      .set(CSRF_HEADER_NAME, 'short')
      .send({});
    expect(tooShort.status).toBe(403);

    const badOrigin = await request(app)
      .post('/mutate')
      .set('Origin', 'https://evil.example')
      .set('Cookie', `${CSRF_COOKIE_NAME}=${token}`)
      .set(CSRF_HEADER_NAME, token)
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.message).toMatch(/origin/i);
    expect(JSON.stringify(badOrigin.body)).not.toContain(token);
  });
});
