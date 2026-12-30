import { describe, expect, it } from 'vitest';

import {
  maskEmbeddedCredentials,
  PINO_REDACT_PATHS,
  REDACT_PLACEHOLDER,
  sanitizeLogValue,
  sanitizeRequestUrl,
  SENSITIVE_KEY_PATTERN,
} from '@/utils/logRedaction.js';

describe('logRedaction utilities', () => {
  it('exposes defense-in-depth Pino redact paths for headers and sensitive nested fields', () => {
    expect(PINO_REDACT_PATHS).toContain('req.headers.authorization');
    expect(PINO_REDACT_PATHS).toContain('req.headers.cookie');
    expect(PINO_REDACT_PATHS).toContain("req.headers['x-csrf-token']");
    expect(PINO_REDACT_PATHS).toContain("req.headers['x-api-key']");
    expect(PINO_REDACT_PATHS).toContain("res.headers['set-cookie']");
    expect(PINO_REDACT_PATHS).toContain('*.internalSynopsis');
    expect(PINO_REDACT_PATHS).toContain('*.*.password');
  });

  it('matches sensitive keys without false-positiving on normal words', () => {
    const mustRedact = [
      'password',
      'passwordHash',
      'accessToken',
      'refreshTokenHash',
      'jwtSecret',
      'x-api-key',
      'authorization',
      'cookie',
      'set-cookie',
      'otp',
      'mfa',
      'fieldEncryptionKey',
      'bankAccountNumber',
      'ifsc',
      'pan',
      'panNumber',
      'gstin',
      'cardNumber',
      'cvv',
      'upi',
      'paymentSecret',
      'transactionReference',
      'internalSynopsis',
      'confidentialNotes',
      'strategyNotes',
      'privateNotes',
      'mongodbUri',
      'redisUrl',
    ];
    for (const key of mustRedact) {
      expect(SENSITIVE_KEY_PATTERN.test(key), `expected "${key}" to match`).toBe(true);
    }

    const safeKeys = ['requestId', 'correlationId', 'firmId', 'panel', 'company', 'expanded'];
    for (const key of safeKeys) {
      expect(SENSITIVE_KEY_PATTERN.test(key), `expected "${key}" NOT to match`).toBe(false);
    }
  });

  it('recursively redacts sensitive fields, masks URI credentials, and guards circular/deep objects', () => {
    const circular: Record<string, unknown> = { label: 'root' };
    circular.self = circular;

    const payload = {
      user: {
        email: 'demo@synth.example',
        password: 'MyPassword123',
        refreshTokenHash: 'hash-abc',
        bank: {
          accountNumber: '123456789012',
          ifsc: 'HDFC0000123',
          pan: 'ABCDE1234F',
          gstin: '27ABCDE1234F1Z5',
        },
        paymentSecret: 'pay-secret',
        transactionReference: 'TXN-SECRET-99',
        internalSynopsis: 'Confidential litigation strategy',
        confidentialNotes: 'Private partner memo',
      },
      dbError: 'failed mongodb+srv://admin:p@ssword@cluster0.example.mongodb.net/erp_dev',
      redisError: 'redis://default:redispass@127.0.0.1:6379',
      circular,
      deep: { l1: { l2: { l3: { l4: { l5: { l6: { l7: 'hidden' } } } } } } },
    };

    const sanitized = sanitizeLogValue(payload) as Record<string, unknown>;
    const serialized = JSON.stringify(sanitized);

    expect(serialized).not.toContain('MyPassword123');
    expect(serialized).not.toContain('hash-abc');
    expect(serialized).not.toContain('123456789012');
    expect(serialized).not.toContain('HDFC0000123');
    expect(serialized).not.toContain('ABCDE1234F');
    expect(serialized).not.toContain('27ABCDE1234F1Z5');
    expect(serialized).not.toContain('pay-secret');
    expect(serialized).not.toContain('TXN-SECRET-99');
    expect(serialized).not.toContain('Confidential litigation strategy');
    expect(serialized).not.toContain('Private partner memo');
    expect(serialized).not.toContain('p@ssword');
    expect(serialized).not.toContain('redispass');

    expect(serialized).toContain(REDACT_PLACEHOLDER);
    expect(serialized).toContain('mongodb+srv://***:***@cluster0.example.mongodb.net/erp_dev');
    expect(serialized).toContain('redis://***:***@127.0.0.1:6379');
    expect(serialized).toContain('[Circular]');
    expect(serialized).toContain('[Truncated]');
  });

  it('masks embedded credentials across schemes including https user:pass@', () => {
    expect(maskEmbeddedCredentials('https://apiuser:apipass@example.com/hook?a=1')).toBe(
      'https://***:***@example.com/hook?a=1',
    );
    expect(maskEmbeddedCredentials('https://example.com/no-creds')).toBe(
      'https://example.com/no-creds',
    );
  });

  it('redacts sensitive query parameters while preserving safe pagination keys', () => {
    expect(
      sanitizeRequestUrl(
        '/api/v1/documents/download?token=abc123&page=2&X-Amz-Signature=sig999&limit=25&otp=4321#frag',
      ),
    ).toBe(
      '/api/v1/documents/download?token=[REDACTED]&page=2&X-Amz-Signature=[REDACTED]&limit=25&otp=[REDACTED]',
    );
    expect(sanitizeRequestUrl('/api/v1/health/live')).toBe('/api/v1/health/live');
    expect(sanitizeRequestUrl(undefined)).toBe('');
  });
});
