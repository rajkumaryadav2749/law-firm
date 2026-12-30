import axios, {
  type AxiosAdapter,
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  acceptInvite,
  confirmPasswordReset,
  fetchCurrentActor,
  loginFirm,
  loginPlatformAdmin,
  logoutSession,
  refreshSession,
  requestPasswordReset,
} from '@/features/auth/authApi';
import {
  apiClient,
  ApiClientError,
  attachApiInterceptors,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  extractApiError,
  readCookieValue,
} from '@/lib/apiClient';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

const SAMPLE_FIRM_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65f000000000000000000101',
  sessionId: '65f000000000000000000777',
  firmId: '65f000000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Firm A',
  userType: 'firmAdmin',
  roleTemplateId: '65f000000000000000000010',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera A',
};

function makeAxiosError(
  config: InternalAxiosRequestConfig,
  status: number,
  code: string,
  message: string,
): AxiosError {
  return new AxiosError(message, 'ERR_BAD_RESPONSE', config, undefined, {
    data: { success: false, error: { code, message }, requestId: 'req-123' },
    status,
    statusText: 'Error',
    headers: {},
    config,
  });
}

describe('apiClient interceptors and helpers', () => {
  beforeEach(() => {
    useAuthStore.getState().resetAuthState();
    document.cookie = `${CSRF_COOKIE_NAME}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    localStorage.clear();
    sessionStorage.clear();
  });

  it('extracts cookie values safely and normalizes API, network, and generic errors', () => {
    expect(readCookieValue('foo=bar; lferp_csrf=token%2B123; baz=qux', 'lferp_csrf')).toBe(
      'token+123',
    );
    expect(readCookieValue('foo=bar; malformed=%E0%A4%A', 'malformed')).toBe('%E0%A4%A');
    expect(readCookieValue('foo=bar; empty', 'empty')).toBeNull();
    expect(readCookieValue('', 'lferp_csrf')).toBeNull();
    expect(readCookieValue('foo=bar', 'missing')).toBeNull();

    const direct = new ApiClientError({ code: 'FORBIDDEN', status: 403, message: 'No access' });
    expect(extractApiError(direct)).toBe(direct);

    const cfg = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
    const envelopeErr = extractApiError(makeAxiosError(cfg, 429, 'RATE_LIMITED', 'Slow down'));
    expect(envelopeErr).toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
      message: 'Slow down',
      requestId: 'req-123',
    });

    const netErr = extractApiError(new AxiosError('Network Error', 'ERR_NETWORK', cfg));
    expect(netErr.code).toBe('NETWORK_ERROR');
    expect(netErr.status).toBe(0);

    const generic500 = extractApiError(
      new AxiosError('Boom', 'ERR_BAD_RESPONSE', cfg, undefined, {
        data: 'plain-text',
        status: 500,
        statusText: 'Server Error',
        headers: {},
        config: cfg,
      }),
    );
    expect(generic500.code).toBe('INTERNAL_ERROR');
    expect(generic500.status).toBe(500);

    expect(extractApiError(new Error('Oops')).message).toBe('Oops');
    expect(extractApiError('raw').code).toBe('INTERNAL_ERROR');
  });

  it('attaches Bearer token from memory store and CSRF header on mutating methods only (zero web storage)', async () => {
    useAuthStore.getState().setAuthenticated({
      accessToken: 'mem-token-1',
      actor: SAMPLE_FIRM_ACTOR,
    });
    document.cookie = `${CSRF_COOKIE_NAME}=csrf-token-value-12345678901234567890; path=/`;

    const seen: Array<{ method: string; auth?: string; csrf?: string }> = [];
    const adapter: AxiosAdapter = async (config) => {
      seen.push({
        method: (config.method ?? 'get').toLowerCase(),
        auth: config.headers.get('Authorization') as string | undefined,
        csrf: config.headers.get(CSRF_HEADER_NAME) as string | undefined,
      });
      return {
        data: { success: true, data: { ok: true }, requestId: 'r1' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const client = attachApiInterceptors(axios.create({ baseURL: 'http://api.test', adapter }));
    await client.get('/items');
    await client.post('/items', { name: 'test' });

    expect(seen[0]).toEqual({ method: 'get', auth: 'Bearer mem-token-1', csrf: undefined });
    expect(seen[1]).toEqual({
      method: 'post',
      auth: 'Bearer mem-token-1',
      csrf: 'csrf-token-value-12345678901234567890',
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('performs single-flight silent 401 refresh for concurrent requests and retries once', async () => {
    useAuthStore.getState().setAuthenticated({
      accessToken: 'expired-token',
      actor: SAMPLE_FIRM_ACTOR,
    });

    let refreshCalls = 0;
    const adapter = vi.fn<AxiosAdapter>(async (config) => {
      if (config.url === '/auth/firm/refresh') {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          data: {
            success: true,
            data: { accessToken: 'fresh-token', actor: SAMPLE_FIRM_ACTOR },
            requestId: 'rf',
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }

      const authHeader = config.headers.get('Authorization');
      if (authHeader === 'Bearer expired-token') {
        throw makeAxiosError(config, 401, 'UNAUTHORIZED', 'Expired');
      }
      return {
        data: { success: true, data: { url: config.url }, requestId: 'ok' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    });

    const client = attachApiInterceptors(axios.create({ baseURL: 'http://api.test', adapter }));
    const [r1, r2] = await Promise.all([client.get('/a'), client.get('/b')]);

    expect(refreshCalls).toBe(1);
    expect(r1.data.data).toEqual({ url: '/a' });
    expect(r2.data.data).toEqual({ url: '/b' });
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('maps refresh failures to disabled, firmSuspended, and expired states and skips refresh on login routes', async () => {
    const scenarios: Array<{
      code: string;
      status: number;
      expectedStatus: 'disabled' | 'firmSuspended' | 'expired';
      actorType: 'firmUser' | 'platformAdmin';
    }> = [
      { code: 'ACCOUNT_INACTIVE', status: 401, expectedStatus: 'disabled', actorType: 'firmUser' },
      {
        code: 'FIRM_SUSPENDED',
        status: 403,
        expectedStatus: 'firmSuspended',
        actorType: 'firmUser',
      },
      { code: 'UNAUTHORIZED', status: 401, expectedStatus: 'expired', actorType: 'platformAdmin' },
    ];

    for (const scenario of scenarios) {
      useAuthStore.getState().setAuthenticated({
        accessToken: 'old',
        actor:
          scenario.actorType === 'firmUser'
            ? SAMPLE_FIRM_ACTOR
            : {
                actorType: 'platformAdmin',
                actorId: '65f000000000000000000901',
                sessionId: '65f000000000000000000777',
                firmId: null,
                authzVersion: 1,
                mustResetPassword: false,
                adminName: 'Root SA',
                mfaEnabled: true,
              },
      });

      const refreshPath =
        scenario.actorType === 'platformAdmin' ? '/auth/platform/refresh' : '/auth/firm/refresh';
      let refreshHit = false;
      const adapter: AxiosAdapter = async (config) => {
        if (config.url === refreshPath) {
          refreshHit = true;
          throw makeAxiosError(config, scenario.status, scenario.code, 'Denied');
        }
        throw makeAxiosError(config, 401, 'UNAUTHORIZED', 'Expired');
      };

      const client = attachApiInterceptors(axios.create({ baseURL: 'http://api.test', adapter }));
      await expect(client.get('/protected')).rejects.toMatchObject({ code: scenario.code });
      expect(refreshHit).toBe(true);
      expect(useAuthStore.getState().status).toBe(scenario.expectedStatus);
      expect(useAuthStore.getState().accessToken).toBeNull();
    }

    let loginRefreshCalled = false;
    const loginAdapter: AxiosAdapter = async (config) => {
      if (config.url?.includes('/refresh')) loginRefreshCalled = true;
      throw makeAxiosError(config, 401, 'UNAUTHORIZED', 'Invalid credentials');
    };
    const loginClient = attachApiInterceptors(
      axios.create({ baseURL: 'http://api.test', adapter: loginAdapter }),
    );
    await expect(loginClient.post('/auth/firm/login', {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(loginRefreshCalled).toBe(false);
  });

  it('calls exact backend auth endpoints across all authApi methods', async () => {
    const originalAdapter = apiClient.defaults.adapter;
    const calls: Array<{ method: string; url: string }> = [];
    apiClient.defaults.adapter = async (config) => {
      calls.push({
        method: (config.method ?? 'get').toLowerCase(),
        url: config.url ?? '',
      });
      return {
        data: { success: true, data: { ok: true }, requestId: 'req-api' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    try {
      await loginFirm({ firmCode: 'FA', identifier: 'a@b.in', password: 'Password#123' });
      await loginPlatformAdmin({ email: 'sa@b.in', password: 'Password#123' });
      await refreshSession('firmUser');
      await refreshSession('platformAdmin');
      await logoutSession('firmUser');
      await logoutSession('platformAdmin');
      await fetchCurrentActor();
      await requestPasswordReset({ actorType: 'firmUser', firmCode: 'FA', identifier: 'a@b.in' });
      await confirmPasswordReset({
        actorType: 'platformAdmin',
        token: 'tok',
        newPassword: 'Password#123',
      });
      await acceptInvite({ actorType: 'platformAdmin', token: 'inv', newPassword: 'Password#123' });

      expect(calls).toEqual([
        { method: 'post', url: '/auth/firm/login' },
        { method: 'post', url: '/auth/platform/login' },
        { method: 'post', url: '/auth/firm/refresh' },
        { method: 'post', url: '/auth/platform/refresh' },
        { method: 'post', url: '/auth/firm/logout' },
        { method: 'post', url: '/auth/platform/logout' },
        { method: 'get', url: '/auth/me' },
        { method: 'post', url: '/auth/password-reset/request' },
        { method: 'post', url: '/auth/password-reset/confirm' },
        { method: 'post', url: '/auth/invite/accept' },
      ]);
    } finally {
      apiClient.defaults.adapter = originalAdapter;
    }
  });
});
