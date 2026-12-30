import request from 'supertest';
import { describe, expect, it } from 'vitest';

import app, { createApp } from '@/app.js';

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('health API & middleware integration', () => {
  it('returns 200 OK envelope with request/correlation IDs, helmet headers, and no x-powered-by', async () => {
    const response = await request(app).get('/api/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-request-id']).toMatch(UUID_V4_PATTERN);
    expect(response.headers['x-correlation-id']).toBe(response.headers['x-request-id']);
    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        service: 'law-firm-erp-api',
      },
      requestId: response.headers['x-request-id'],
    });
    expect(typeof response.body.data.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(response.body.data.timestamp))).toBe(false);
  });

  it('echoes safe incoming request/correlation IDs and replaces invalid ones', async () => {
    const safeRes = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'req_valid-12345')
      .set('X-Correlation-Id', 'corr_valid-67890');

    expect(safeRes.status).toBe(200);
    expect(safeRes.headers['x-request-id']).toBe('req_valid-12345');
    expect(safeRes.headers['x-correlation-id']).toBe('corr_valid-67890');
    expect(safeRes.body.requestId).toBe('req_valid-12345');

    const badRes = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'bad id with spaces!');

    expect(badRes.status).toBe(200);
    expect(badRes.headers['x-request-id']).toMatch(UUID_V4_PATTERN);
    expect(badRes.headers['x-request-id']).not.toBe('bad id with spaces!');
  });

  it('enforces CORS allow-list strictly and returns 403 FORBIDDEN for disallowed origins', async () => {
    const customApp = createApp({ corsOrigins: ['https://allowed.example'] });

    const allowedRes = await request(customApp)
      .get('/api/v1/health/live')
      .set('Origin', 'https://allowed.example');
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('https://allowed.example');
    expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');

    const deniedRes = await request(customApp)
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil.example');
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body).toMatchObject({
      success: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Origin not allowed by CORS policy',
        retryable: false,
      },
      requestId: deniedRes.headers['x-request-id'],
    });
  });

  it('returns 400 VALIDATION_ERROR envelope on malformed JSON bodies', async () => {
    const response = await request(app)
      .post('/api/v1/health/live')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Malformed JSON request body',
        retryable: false,
      },
      requestId: response.headers['x-request-id'],
    });
  });

  it('returns 404 NOT_FOUND envelope with requestId for unknown API routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-request-id']).toMatch(UUID_V4_PATTERN);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found: GET /api/v1/does-not-exist',
        retryable: false,
      },
      requestId: response.headers['x-request-id'],
    });
  });

  it('serves GET /api/v1/health/ready with 200 when ready, 503 when unready, and bypasses rate limits', async () => {
    const readyApp = createApp({
      checkReadiness: async () => ({ ok: true }),
      rateLimit: { windowMs: 60_000, limit: 1 },
    });

    for (let i = 0; i < 3; i += 1) {
      const okRes = await request(readyApp).get('/api/v1/health/ready');
      expect(okRes.status).toBe(200);
      expect(okRes.body).toMatchObject({
        success: true,
        data: {
          status: 'ready',
          service: 'law-firm-erp-api',
          checks: { database: 'up' },
        },
        requestId: okRes.headers['x-request-id'],
      });
    }

    const unreadyApp = createApp({
      checkReadiness: async () => ({ ok: false }),
    });
    const failRes = await request(unreadyApp).get('/api/v1/health/ready');
    expect(failRes.status).toBe(503);
    expect(failRes.body).toEqual({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Service dependencies are not ready',
        retryable: true,
      },
      requestId: failRes.headers['x-request-id'],
    });
    expect(JSON.stringify(failRes.body)).not.toMatch(/mongodb/i);
  });
});
