import { Writable } from 'node:stream';

import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '@/app.js';
import { createLogger } from '@/config/logger.js';
import { REDACT_PLACEHOLDER } from '@/utils/logRedaction.js';

function createMemoryLogSink() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });

  const getLines = (): Record<string, unknown>[] =>
    chunks
      .join('')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  const getRaw = (): string => chunks.join('');

  return { stream, getLines, getRaw };
}

describe('structured pino logger & pino-http integration', () => {
  it('emits valid JSON with ISO timestamp, service/env metadata, and built-in redaction', () => {
    const sink = createMemoryLogSink();
    const logger = createLogger({
      level: 'info',
      environment: 'production',
      destination: sink.stream,
    });

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer top.secret.jwt',
            cookie: 'refresh=cookie-secret',
          },
        },
        res: {
          headers: {
            'set-cookie': 'refresh=new-cookie-secret',
          },
        },
        password: 'PlainPassword99',
        internalSynopsis: 'Sensitive strategy',
        bankAccount: { accountNumber: '9876543210' },
        pan: 'ABCDE1234F',
        gstin: '27ABCDE1234F1Z5',
        paymentSecret: 'pay-key',
      },
      'redaction probe',
    );

    const raw = sink.getRaw();
    expect(raw).not.toContain('top.secret.jwt');
    expect(raw).not.toContain('cookie-secret');
    expect(raw).not.toContain('PlainPassword99');
    expect(raw).not.toContain('Sensitive strategy');
    expect(raw).not.toContain('9876543210');
    expect(raw).not.toContain('ABCDE1234F');
    expect(raw).not.toContain('27ABCDE1234F1Z5');
    expect(raw).not.toContain('pay-key');

    const [entry] = sink.getLines();
    expect(entry).toMatchObject({
      service: 'law-firm-erp-api',
      env: 'production',
      msg: 'redaction probe',
      password: REDACT_PLACEHOLDER,
      internalSynopsis: REDACT_PLACEHOLDER,
      pan: REDACT_PLACEHOLDER,
      gstin: REDACT_PLACEHOLDER,
      paymentSecret: REDACT_PLACEHOLDER,
    });
    expect(typeof entry?.time).toBe('string');
    expect(Number.isNaN(Date.parse(String(entry?.time)))).toBe(false);
    expect(entry?.pid).toBeUndefined();
    expect(entry?.hostname).toBeUndefined();
  });

  it('correlates requestId/correlationId and never logs secrets, body, cookies, user-agent, or IP', async () => {
    const sink = createMemoryLogSink();
    const logger = createLogger({
      level: 'info',
      environment: 'test',
      destination: sink.stream,
    });
    const app = createApp({ logger });

    const response = await request(app)
      .post('/api/v1/unknown?token=querysecret&page=1')
      .set('Authorization', 'Bearer fake.jwt.token')
      .set('Cookie', 'refresh=supersecretcookie')
      .set('X-Api-Key', 'secret-api-key-123')
      .set('User-Agent', 'TestDevice/1.0')
      .set('X-Request-Id', 'req_logger-12345')
      .set('X-Correlation-Id', 'corr_logger-67890')
      .set('Content-Type', 'application/json')
      .send('{"password":"MyPassword123","internalSynopsis":"Secret strategy","pan":"ABCDE1234F"');

    expect(response.status).toBe(400);
    expect(response.headers['x-request-id']).toBe('req_logger-12345');
    expect(response.headers['x-correlation-id']).toBe('corr_logger-67890');

    const raw = sink.getRaw();
    expect(raw).not.toContain('fake.jwt.token');
    expect(raw).not.toContain('supersecretcookie');
    expect(raw).not.toContain('secret-api-key-123');
    expect(raw).not.toContain('TestDevice/1.0');
    expect(raw).not.toContain('querysecret');
    expect(raw).not.toContain('MyPassword123');
    expect(raw).not.toContain('Secret strategy');
    expect(raw).not.toContain('ABCDE1234F');
    expect(raw).not.toContain('remoteAddress');
    expect(raw).not.toContain('remotePort');
    expect(raw).not.toContain('user-agent');

    const lines = sink.getLines();
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line.requestId).toBe('req_logger-12345');
      expect(line.correlationId).toBe('corr_logger-67890');
    }

    const httpLog = lines.find((line) => typeof line.req === 'object' && line.req !== null);
    expect(httpLog).toBeDefined();
    expect(httpLog?.req).toEqual({
      id: 'req_logger-12345',
      method: 'POST',
      url: '/api/v1/unknown?token=[REDACTED]&page=1',
    });
    expect(httpLog?.res).toEqual({ statusCode: 400 });
  });

  it('logs 200 liveness requests with correlated requestId metadata', async () => {
    const sink = createMemoryLogSink();
    const logger = createLogger({
      level: 'info',
      environment: 'production',
      destination: sink.stream,
    });
    const app = createApp({ logger });

    // Force a disallowed-origin CORS 403 and also verify liveness route logs cleanly
    const liveRes = await request(app).get('/api/v1/health/live');
    expect(liveRes.status).toBe(200);

    const errLogLines = sink.getLines();
    expect(errLogLines.length).toBeGreaterThanOrEqual(1);
    const liveLog = errLogLines.find(
      (line) =>
        typeof line.req === 'object' &&
        line.req !== null &&
        (line.req as { url?: string }).url === '/api/v1/health/live',
    );
    expect(liveLog).toBeDefined();
    expect(liveLog?.requestId).toBe(liveRes.headers['x-request-id']);
  });
});
