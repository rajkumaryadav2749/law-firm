import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';

describe('Phase P011 API foundation exit gate', () => {
  it('serves OpenAPI 3.1.0 JSON when enableOpenApiDocs is true and returns 404 when false', async () => {
    const enabledApp = createApp({ enableOpenApiDocs: true });
    const enabledRes = await request(enabledApp).get('/api/v1/openapi.json');

    expect(enabledRes.status).toBe(200);
    expect(enabledRes.headers['cache-control']).toBe('no-store');
    expect(enabledRes.body.openapi).toBe('3.1.0');
    expect(enabledRes.body.paths['/api/v1/health/live']).toBeDefined();

    const disabledApp = createApp({ enableOpenApiDocs: false });
    const disabledRes = await request(disabledApp).get('/api/v1/openapi.json');

    expect(disabledRes.status).toBe(404);
    expect(disabledRes.body.error.code).toBe('NOT_FOUND');
  });

  it('returns canonical 429 RATE_LIMITED envelope after limit while exempting /health/live', async () => {
    const limitedApp = createApp({
      rateLimit: { windowMs: 60_000, limit: 2 },
    });

    // Liveness probes must NEVER be rate-limited even across repeated calls
    for (let i = 0; i < 4; i += 1) {
      const liveRes = await request(limitedApp).get('/api/v1/health/live');
      expect(liveRes.status).toBe(200);
      expect(liveRes.headers['x-request-id']).toBeTruthy();
      expect(liveRes.headers['x-correlation-id']).toBeTruthy();
    }

    const first = await request(limitedApp).get('/api/v1/unknown-a');
    expect(first.status).toBe(404);
    expect(first.headers['ratelimit']).toBeDefined();

    const second = await request(limitedApp).get('/api/v1/unknown-b');
    expect(second.status).toBe(404);

    const throttled = await request(limitedApp).get('/api/v1/unknown-c');
    expect(throttled.status).toBe(429);
    expect(throttled.body).toEqual({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please try again later.',
        retryable: true,
      },
      requestId: throttled.headers['x-request-id'],
    });
  });

  it('rejects malformed JSON bodies cleanly through central errorHandler without secret echo', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/health/live')
      .set('Content-Type', 'application/json')
      .send('{"password":"NeverEchoMe"');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('NeverEchoMe');
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });
});
