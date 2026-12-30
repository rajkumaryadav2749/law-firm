import { describe, expect, it } from 'vitest';

import { FORBIDDEN_CLIENT_ENV_KEY_PATTERN, parseClientEnv } from '@/config/env';

describe('client environment validation', () => {
  it('applies safe local defaults when optional variables are absent or blank', () => {
    expect(parseClientEnv({})).toEqual({
      VITE_API_BASE_URL: 'http://localhost:5000/api/v1',
      VITE_APP_NAME: 'Multi-Firm Law Firm Management System',
      VITE_APP_ENV: 'local',
      VITE_SHOW_PROTOTYPE_BANNER: true,
    });

    expect(
      parseClientEnv({
        VITE_API_BASE_URL: '   ',
        VITE_APP_NAME: '',
        VITE_APP_ENV: ' ',
        VITE_SHOW_PROTOTYPE_BANNER: '',
      }),
    ).toEqual({
      VITE_API_BASE_URL: 'http://localhost:5000/api/v1',
      VITE_APP_NAME: 'Multi-Firm Law Firm Management System',
      VITE_APP_ENV: 'local',
      VITE_SHOW_PROTOTYPE_BANNER: true,
    });
  });

  it('parses strict boolean strings and rejects ambiguous values', () => {
    expect(parseClientEnv({ VITE_SHOW_PROTOTYPE_BANNER: 'false' }).VITE_SHOW_PROTOTYPE_BANNER).toBe(
      false,
    );
    expect(parseClientEnv({ VITE_SHOW_PROTOTYPE_BANNER: '0' }).VITE_SHOW_PROTOTYPE_BANNER).toBe(
      false,
    );
    expect(parseClientEnv({ VITE_SHOW_PROTOTYPE_BANNER: 'true' }).VITE_SHOW_PROTOTYPE_BANNER).toBe(
      true,
    );
    expect(parseClientEnv({ VITE_SHOW_PROTOTYPE_BANNER: '1' }).VITE_SHOW_PROTOTYPE_BANNER).toBe(
      true,
    );
    expect(() => parseClientEnv({ VITE_SHOW_PROTOTYPE_BANNER: 'yes' })).toThrow(
      /VITE_SHOW_PROTOTYPE_BANNER/,
    );
  });

  it('blocks secret-like VITE_* keys via FORBIDDEN_CLIENT_ENV_KEY_PATTERN', () => {
    const forbidden = [
      'VITE_JWT_SECRET',
      'VITE_DB_PASSWORD',
      'VITE_PRIVATE_KEY',
      'VITE_MONGODB_URI',
      'VITE_REDIS_URL',
      'VITE_S3_ACCESS_KEY_ID',
      'VITE_REFRESH_TOKEN_HASH',
    ];

    for (const key of forbidden) {
      expect(FORBIDDEN_CLIENT_ENV_KEY_PATTERN.test(key)).toBe(true);
      expect(() => parseClientEnv({ [key]: 'should-fail' })).toThrow(/Forbidden secret-like/);
    }

    expect(() => parseClientEnv({ MONGODB_URI: 'ignored-non-vite-key' })).not.toThrow();
  });

  it('enforces non-localhost API URLs in staging/production and disables prototype banner in production', () => {
    expect(() =>
      parseClientEnv({
        VITE_APP_ENV: 'staging',
      }),
    ).toThrow(/VITE_API_BASE_URL/);

    expect(() =>
      parseClientEnv({
        VITE_APP_ENV: 'production',
        VITE_API_BASE_URL: 'http://127.0.0.1:5000/api/v1',
        VITE_SHOW_PROTOTYPE_BANNER: 'false',
      }),
    ).toThrow(/localhost/);

    expect(() =>
      parseClientEnv({
        VITE_APP_ENV: 'production',
        VITE_API_BASE_URL: 'https://api.example.com/api/v1',
        VITE_SHOW_PROTOTYPE_BANNER: 'true',
      }),
    ).toThrow(/Must be false in production/);

    expect(
      parseClientEnv({
        VITE_APP_ENV: 'production',
        VITE_API_BASE_URL: 'https://api.example.com/api/v1',
        VITE_SHOW_PROTOTYPE_BANNER: 'false',
      }),
    ).toEqual({
      VITE_APP_ENV: 'production',
      VITE_API_BASE_URL: 'https://api.example.com/api/v1',
      VITE_APP_NAME: 'Multi-Firm Law Firm Management System',
      VITE_SHOW_PROTOTYPE_BANNER: false,
    });
  });

  it('rejects non-HTTP URLs for VITE_API_BASE_URL', () => {
    expect(() => parseClientEnv({ VITE_API_BASE_URL: 'ftp://api.example.com' })).toThrow(
      /http:\/\/ or https:\/\//,
    );
  });
});
