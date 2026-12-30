import axios, { type AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

import { clientEnv } from '@/config/env';
import { type AuthActor, useAuthStore } from '@/store/authStore';

export const CSRF_COOKIE_NAME = 'lferp_csrf' as const;
export const CSRF_HEADER_NAME = 'X-CSRF-Token' as const;

const MUTATING_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const SKIP_REFRESH_FRAGMENTS = [
  '/auth/firm/login',
  '/auth/platform/login',
  '/auth/firm/refresh',
  '/auth/platform/refresh',
  '/auth/firm/logout',
  '/auth/platform/logout',
  '/auth/password-reset/',
  '/auth/invite/',
] as const;

export interface ApiErrorDetail {
  field: string;
  issue: string;
}

export interface ApiSuccessEnvelope<TData> {
  success: true;
  data: TData;
  requestId: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    retryable?: boolean;
  };
  requestId?: string;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: readonly ApiErrorDetail[];
  readonly requestId: string;

  constructor(options: {
    code: string;
    status: number;
    message: string;
    details?: readonly ApiErrorDetail[];
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiClientError';
    this.code = options.code;
    this.status = options.status;
    this.details = options.details ?? [];
    this.requestId = options.requestId ?? '';
  }
}

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _authRetried?: boolean;
}

/**
 * Extracts a named cookie value safely from a raw cookie header string.
 */
export function readCookieValue(cookieHeader: string, name: string): string | null {
  if (!cookieHeader || !name) {
    return null;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const rawValue = trimmed.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

/**
 * Normalizes any thrown Axios or network error into a typed `ApiClientError`.
 */
export function extractApiError(err: unknown): ApiClientError {
  if (err instanceof ApiClientError) {
    return err;
  }

  if (axios.isAxiosError(err)) {
    const axiosErr = err as AxiosError<ApiErrorEnvelope>;
    const status = axiosErr.response?.status ?? 0;
    const body = axiosErr.response?.data;
    if (body && body.success === false && body.error) {
      return new ApiClientError({
        code: body.error.code || 'INTERNAL_ERROR',
        status,
        message: body.error.message || 'Request failed. Please try again.',
        details: body.error.details ?? [],
        requestId: body.requestId ?? '',
      });
    }
    return new ApiClientError({
      code: status === 0 ? 'NETWORK_ERROR' : 'INTERNAL_ERROR',
      status,
      message:
        status === 0
          ? 'Unable to reach the server. Please check your connection and retry.'
          : 'An unexpected server error occurred. Please try again.',
    });
  }

  return new ApiClientError({
    code: 'INTERNAL_ERROR',
    status: 0,
    message: err instanceof Error ? err.message : 'An unexpected error occurred.',
  });
}

function shouldSkipRefresh(url: string | undefined): boolean {
  if (!url) return true;
  return SKIP_REFRESH_FRAGMENTS.some((fragment) => url.includes(fragment));
}

export function attachApiInterceptors(instance: AxiosInstance): AxiosInstance {
  let inflightRefresh: Promise<string> | null = null;

  instance.interceptors.request.use((config) => {
    const { accessToken } = useAuthStore.getState();
    if (accessToken) {
      config.headers.set('Authorization', `Bearer ${accessToken}`);
    }

    const method = (config.method ?? 'get').toLowerCase();
    if (MUTATING_METHODS.has(method) && typeof document !== 'undefined') {
      const csrfToken = readCookieValue(document.cookie, CSRF_COOKIE_NAME);
      if (csrfToken) {
        config.headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }

    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (rawError: unknown) => {
      const normalized = extractApiError(rawError);
      const originalConfig = axios.isAxiosError(rawError)
        ? (rawError.config as RetryableRequestConfig | undefined)
        : undefined;

      if (
        normalized.status !== 401 ||
        normalized.code !== 'UNAUTHORIZED' ||
        !originalConfig ||
        originalConfig._authRetried ||
        shouldSkipRefresh(originalConfig.url)
      ) {
        return Promise.reject(normalized);
      }

      originalConfig._authRetried = true;
      const currentActor = useAuthStore.getState().actor;
      const scopePath = currentActor?.actorType === 'platformAdmin' ? 'platform' : 'firm';

      try {
        if (!inflightRefresh) {
          inflightRefresh = instance
            .post<ApiSuccessEnvelope<{ accessToken: string; actor: AuthActor }>>(
              `/auth/${scopePath}/refresh`,
              {},
            )
            .then((refreshRes) => {
              const { accessToken, actor } = refreshRes.data.data;
              useAuthStore.getState().setAuthenticated({ accessToken, actor });
              return accessToken;
            })
            .finally(() => {
              inflightRefresh = null;
            });
        }

        const freshAccessToken = await inflightRefresh;
        originalConfig.headers.set('Authorization', `Bearer ${freshAccessToken}`);
        return await instance.request(originalConfig);
      } catch (refreshErr) {
        const refreshError = extractApiError(refreshErr);
        if (refreshError.code === 'ACCOUNT_INACTIVE') {
          useAuthStore.getState().clearSession('disabled', refreshError.message);
        } else if (refreshError.code === 'FIRM_SUSPENDED') {
          useAuthStore.getState().clearSession('firmSuspended', refreshError.message);
        } else {
          useAuthStore.getState().clearSession('expired', refreshError.message);
        }
        return Promise.reject(refreshError);
      }
    },
  );

  return instance;
}

export const apiClient: AxiosInstance = attachApiInterceptors(
  axios.create({
    baseURL: clientEnv.VITE_API_BASE_URL,
    withCredentials: true,
    timeout: 15_000,
    headers: {
      'Content-Type': 'application/json',
    },
  }),
);
