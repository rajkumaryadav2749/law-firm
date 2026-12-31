import type { Request, RequestHandler } from 'express';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  runWithPlatformContext,
  runWithTenantContext,
} from '@/utils/tenantContext.js';

export const FORBIDDEN_TENANT_INPUT_KEYS = ['firmId', 'firm_id', 'tenantId', 'tenant_id'] as const;
export const FORBIDDEN_TENANT_HEADERS = ['x-firm-id', 'x-tenant-id'] as const;

const FORBIDDEN_KEY_SET = new Set<string>(
  FORBIDDEN_TENANT_INPUT_KEYS.map((key) => key.toLowerCase()),
);
const DEFAULT_MAX_SCAN_DEPTH = 8;

export interface SpoofedTenantScanOptions {
  allowMatchingParamFirmId?: boolean;
  maxDepth?: number;
}

function scanObjectForTenantKeys(
  value: unknown,
  pathPrefix: string,
  depth: number,
  maxDepth: number,
  visited: WeakSet<object>,
  found: string[],
): void {
  if (depth > maxDepth || value === null || typeof value !== 'object') {
    return;
  }

  if (visited.has(value)) {
    return;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanObjectForTenantKeys(value[i], `${pathPrefix}[${i}]`, depth + 1, maxDepth, visited, found);
    }
    return;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const location = `${pathPrefix}.${key}`;
    if (FORBIDDEN_KEY_SET.has(key.toLowerCase())) {
      found.push(location);
      continue;
    }
    scanObjectForTenantKeys(entry, location, depth + 1, maxDepth, visited, found);
  }
}

/**
 * Inspects request body (recursive, bounded, circular-safe), query, headers,
 * and params for client-supplied tenant scope keys. Returns safe field paths
 * only — NEVER returns raw spoofed values.
 */
export function findSpoofedTenantFields(
  req: Request,
  options: SpoofedTenantScanOptions = {},
): string[] {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_SCAN_DEPTH;
  const allowMatchingParamFirmId = options.allowMatchingParamFirmId ?? false;
  const found: string[] = [];
  const visited = new WeakSet<object>();

  scanObjectForTenantKeys(req.body, 'body', 0, maxDepth, visited, found);

  if (req.query && typeof req.query === 'object') {
    for (const key of Object.keys(req.query as Record<string, unknown>)) {
      if (FORBIDDEN_KEY_SET.has(key.toLowerCase())) {
        found.push(`query.${key}`);
      }
    }
  }

  if (req.headers && typeof req.headers === 'object') {
    for (const headerName of FORBIDDEN_TENANT_HEADERS) {
      if (req.headers[headerName] !== undefined) {
        found.push(`header.${headerName}`);
      }
    }
  }

  if (req.params && typeof req.params === 'object') {
    for (const [key, rawValue] of Object.entries(req.params as Record<string, unknown>)) {
      if (!FORBIDDEN_KEY_SET.has(key.toLowerCase())) {
        continue;
      }
      if (
        allowMatchingParamFirmId &&
        req.auth?.actorType === 'firmUser' &&
        typeof rawValue === 'string' &&
        rawValue === req.auth.firmId
      ) {
        continue;
      }
      found.push(`params.${key}`);
    }
  }

  return found;
}

/**
 * Rejects any request carrying client-supplied tenant identifiers (`firmId`,
 * `firm_id`, `tenantId`, `tenant_id`, `X-Firm-Id`, `X-Tenant-Id`) with
 * `403 TENANT_ISOLATION_VIOLATION` and zero value echo.
 */
export function rejectSpoofedTenantScope(options: SpoofedTenantScanOptions = {}): RequestHandler {
  return (req, _res, next) => {
    const spoofed = findSpoofedTenantFields(req, options);
    if (spoofed.length > 0) {
      next(
        AppError.forbidden(
          'Tenant scope cannot be supplied by the client',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        ),
      );
      return;
    }
    next();
  };
}

/**
 * Establishes the immutable server-derived firm `TenantContext` inside
 * `AsyncLocalStorage` and rejects spoofed client tenant fields and
 * `platformAdmin` tokens unconditionally. Must follow `requireFirmAuth`.
 */
export function requireFirmTenantContext(options: SpoofedTenantScanOptions = {}): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(AppError.unauthorized('Authentication required'));
      return;
    }

    if (req.auth.actorType !== 'firmUser') {
      next(
        AppError.forbidden('Firm tenant context required', ERROR_CODES.TENANT_ISOLATION_VIOLATION),
      );
      return;
    }

    const spoofed = findSpoofedTenantFields(req, options);
    if (spoofed.length > 0) {
      next(
        AppError.forbidden(
          'Tenant scope cannot be supplied by the client',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        ),
      );
      return;
    }

    const tenantContext = buildTenantContextFromAuth(req.auth, {
      requestId: req.requestId ?? '',
      correlationId: req.correlationId ?? '',
      source: 'httpSession',
    });

    req.tenant = tenantContext;
    req.platformContext = undefined;

    runWithTenantContext(tenantContext, () => {
      next();
    });
  };
}

/**
 * Establishes the immutable `PlatformContext` (`firmId: null`) inside
 * `AsyncLocalStorage` for Super Admin routes. Must follow `requirePlatformAdminAuth`.
 */
export function requirePlatformAdminContext(): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(AppError.unauthorized('Authentication required'));
      return;
    }

    if (req.auth.actorType !== 'platformAdmin' || req.auth.firmId !== null) {
      next(AppError.forbidden('Platform administrator context is required'));
      return;
    }

    const platformContext = buildPlatformContextFromAuth(req.auth, {
      requestId: req.requestId ?? '',
      correlationId: req.correlationId ?? '',
      source: 'httpSession',
    });

    req.tenant = undefined;
    req.platformContext = platformContext;

    runWithPlatformContext(platformContext, () => {
      next();
    });
  };
}
