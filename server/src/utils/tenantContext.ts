import { AsyncLocalStorage } from 'node:async_hooks';

import type { Types } from 'mongoose';

import type { UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { FirmAuthContext, PlatformAuthContext } from '@/types/express.js';
import { AppError } from '@/utils/appError.js';
import { toObjectId } from '@/utils/mongooseConventions.js';

export type ExecutionSource = 'httpSession' | 'backgroundJob';

export interface TenantContext {
  scope: 'firm';
  actorType: 'firmUser';
  firmId: Types.ObjectId;
  firmIdHex: string;
  firmCode: string;
  actorId: Types.ObjectId;
  actorIdHex: string;
  userType: UserType;
  roleTemplateId: Types.ObjectId;
  roleTemplateIdHex: string;
  authzVersion: number;
  sessionId: string;
  requestId: string;
  correlationId: string;
  source: ExecutionSource;
}

export interface PlatformContext {
  scope: 'platform';
  actorType: 'platformAdmin';
  firmId: null;
  actorId: Types.ObjectId;
  actorIdHex: string;
  authzVersion: number;
  sessionId: string;
  requestId: string;
  correlationId: string;
  source: ExecutionSource;
}

export type ExecutionContext = Readonly<TenantContext> | Readonly<PlatformContext>;

export interface ContextTraceMetadata {
  requestId: string;
  correlationId: string;
  source?: ExecutionSource;
}

/**
 * Module-private AsyncLocalStorage holding the verified execution context for
 * the active HTTP request or background job. Never exposed directly.
 */
const executionContextStorage = new AsyncLocalStorage<ExecutionContext>();

/**
 * Builds an immutable firm `TenantContext` strictly from a server-verified
 * `FirmAuthContext`. Never trusts client-supplied tenant identifiers.
 */
export function buildTenantContextFromAuth(
  auth: FirmAuthContext,
  trace: ContextTraceMetadata,
): Readonly<TenantContext> {
  if (auth.actorType !== 'firmUser') {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const firmId = toObjectId(auth.firmId, 'firmId');
  const actorId = toObjectId(auth.actorId, 'actorId');
  const roleTemplateId = toObjectId(auth.roleTemplateId, 'roleTemplateId');

  return Object.freeze({
    scope: 'firm',
    actorType: 'firmUser',
    firmId,
    firmIdHex: firmId.toHexString(),
    firmCode: auth.firmCode,
    actorId,
    actorIdHex: actorId.toHexString(),
    userType: auth.userType,
    roleTemplateId,
    roleTemplateIdHex: roleTemplateId.toHexString(),
    authzVersion: auth.authzVersion,
    sessionId: auth.sessionId,
    requestId: trace.requestId,
    correlationId: trace.correlationId,
    source: trace.source ?? 'httpSession',
  });
}

/**
 * Builds an immutable `PlatformContext` strictly from a server-verified
 * `PlatformAuthContext`, enforcing `firmId === null`.
 */
export function buildPlatformContextFromAuth(
  auth: PlatformAuthContext,
  trace: ContextTraceMetadata,
): Readonly<PlatformContext> {
  if (auth.actorType !== 'platformAdmin' || auth.firmId !== null) {
    throw AppError.forbidden('Platform administrator context is required');
  }

  const actorId = toObjectId(auth.actorId, 'actorId');

  return Object.freeze({
    scope: 'platform',
    actorType: 'platformAdmin',
    firmId: null,
    actorId,
    actorIdHex: actorId.toHexString(),
    authzVersion: auth.authzVersion,
    sessionId: auth.sessionId,
    requestId: trace.requestId,
    correlationId: trace.correlationId,
    source: trace.source ?? 'httpSession',
  });
}

export function runWithTenantContext<T>(context: Readonly<TenantContext>, fn: () => T): T {
  const active = executionContextStorage.getStore();
  if (active?.scope === 'platform') {
    throw AppError.forbidden(
      'Firm tenant context cannot be inherited inside a platform session',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (context.scope !== 'firm' || context.actorType !== 'firmUser') {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  return executionContextStorage.run(context, fn);
}

export function runWithPlatformContext<T>(context: Readonly<PlatformContext>, fn: () => T): T {
  const active = executionContextStorage.getStore();
  if (active?.scope === 'firm') {
    throw AppError.forbidden(
      'Platform context cannot be entered inside a firm tenant session',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (
    context.scope !== 'platform' ||
    context.actorType !== 'platformAdmin' ||
    context.firmId !== null
  ) {
    throw AppError.forbidden('Platform administrator context is required');
  }
  return executionContextStorage.run(context, fn);
}

export function getExecutionContext(): ExecutionContext | undefined {
  return executionContextStorage.getStore();
}

/**
 * Returns the active firm `TenantContext`, or `undefined` when outside any
 * execution context OR when inside a `platform` context.
 */
export function getOptionalTenantContext(): Readonly<TenantContext> | undefined {
  const ctx = executionContextStorage.getStore();
  if (!ctx || ctx.scope !== 'firm') {
    return undefined;
  }
  return ctx;
}

/**
 * Fails closed with `403 TENANT_ISOLATION_VIOLATION` when called outside a
 * verified firm context or from a `platformAdmin` context.
 */
export function requireTenantContext(): Readonly<TenantContext> {
  const ctx = executionContextStorage.getStore();
  if (!ctx || ctx.scope !== 'firm') {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  return ctx;
}

/**
 * Fails closed with `403 FORBIDDEN` when called outside a verified
 * `platformAdmin` context or from a firm tenant context.
 */
export function requirePlatformContext(): Readonly<PlatformContext> {
  const ctx = executionContextStorage.getStore();
  if (!ctx || ctx.scope !== 'platform' || ctx.firmId !== null) {
    throw AppError.forbidden('Platform administrator context is required');
  }
  return ctx;
}

/**
 * Verifies a candidate `firmId` matches the active session-derived tenant
 * without leaking the expected `firmId` in error messages.
 */
export function assertMatchesActiveTenant(candidateFirmId: string | Types.ObjectId): void {
  const active = requireTenantContext();
  let candidateHex: string;
  try {
    candidateHex = toObjectId(candidateFirmId, 'firmId').toHexString();
  } catch {
    throw AppError.forbidden(
      'Resource does not belong to the active firm tenant',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (candidateHex !== active.firmIdHex) {
    throw AppError.forbidden(
      'Resource does not belong to the active firm tenant',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}
