import request from 'supertest';
import { describe, expect, it } from 'vitest';

import app from '@/app.js';

describe('health API integration', () => {
  it('returns 200 OK envelope without x-powered-by header on GET /api/v1/health/live', async () => {
    const response = await request(app).get('/api/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        service: 'law-firm-erp-api',
      },
    });
    expect(typeof response.body.data.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(response.body.data.timestamp))).toBe(false);
  });

  it('returns 404 NOT_FOUND envelope for unknown API routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
      },
    });
  });
});
