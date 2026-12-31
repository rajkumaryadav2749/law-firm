import mongoose, { type ClientSession, type Types } from 'mongoose';

import { withDbTransaction, type WithDbTransactionOptions } from '@/config/db.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  getExecutionContext,
  requireTenantContext,
  runWithTenantContext,
  type TenantContext,
} from '@/utils/tenantContext.js';

/**
 * Aligned 1-to-1 with `FORBIDDEN_TENANT_INPUT_KEYS` in `middlewares/tenantContext.ts`.
 * Kept here so `utils/` never depends upward on `middlewares/`.
 */
export const TENANT_SCOPE_KEYS = ['firmId', 'firm_id', 'tenantId', 'tenant_id'] as const;

const TENANT_SCOPE_KEY_SET = new Set<string>(TENANT_SCOPE_KEYS.map((key) => key.toLowerCase()));
const DEFAULT_MAX_SCAN_DEPTH = 16;

export const GLOBAL_REFERENCE_FIELDS = [
  'sharedClientId',
  'sharedCaseId',
  'globalReferenceId',
] as const;

export type GlobalReferenceField = (typeof GLOBAL_REFERENCE_FIELDS)[number];

const GLOBAL_REFERENCE_FIELD_SET = new Set<string>(GLOBAL_REFERENCE_FIELDS);

export interface TenantKeyScanOptions {
  maxDepth?: number;
  pathPrefix?: string;
  checkDollarRefs?: boolean;
  checkRenameTargets?: boolean;
}

export interface AssertNoTenantMutationOptions extends TenantKeyScanOptions {
  message?: string;
}

export interface StripOrRejectOptions {
  mode?: 'reject' | 'strip';
  maxDepth?: number;
}

export interface PrivateReferenceCheck {
  scope?: 'private';
  field: string;
  id: string | Types.ObjectId;
}

export interface GlobalReferenceCheck {
  scope: 'global';
  field: GlobalReferenceField;
  id: string | Types.ObjectId;
}

export type ReferenceCheck = PrivateReferenceCheck | GlobalReferenceCheck;

export type SameFirmReferenceVerifier = (
  reference: { field: string; id: Types.ObjectId },
  context: Readonly<TenantContext>,
) => Promise<boolean>;

export type GlobalReferenceVerifier = (
  reference: { field: GlobalReferenceField; id: Types.ObjectId },
  context: Readonly<TenantContext>,
) => Promise<boolean>;

export interface AssertSameFirmReferencesOptions {
  expectedContext?: Readonly<TenantContext>;
  onMismatch?: 'notFound' | 'forbidden';
  globalVerifier?: GlobalReferenceVerifier;
}

function isDecimal128Like(value: unknown): boolean {
  if (value instanceof mongoose.Types.Decimal128) {
    return true;
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    '_bsontype' in value &&
    (value as { _bsontype?: unknown })._bsontype === 'Decimal128'
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function isAtomicLeaf(value: unknown): boolean {
  return (
    value instanceof mongoose.Types.ObjectId ||
    value instanceof Date ||
    value instanceof RegExp ||
    Buffer.isBuffer(value) ||
    isDecimal128Like(value)
  );
}

function isForbiddenSegment(segment: string): boolean {
  return TENANT_SCOPE_KEY_SET.has(segment.trim().toLowerCase());
}

function pathContainsForbiddenTenantKey(rawPath: string): boolean {
  const normalized = rawPath.startsWith('$') ? rawPath.slice(1) : rawPath;
  if (normalized === '') {
    return false;
  }
  return normalized.split('.').some((segment) => isForbiddenSegment(segment));
}

function validateExplicitTenantContext(
  explicitContext: Readonly<TenantContext>,
): Readonly<TenantContext> {
  if (
    !explicitContext ||
    explicitContext.scope !== 'firm' ||
    explicitContext.actorType !== 'firmUser'
  ) {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  let firmIdHex: string;
  try {
    firmIdHex = toObjectId(explicitContext.firmId, 'firmId').toHexString();
    toObjectId(explicitContext.actorId, 'actorId');
  } catch {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (
    typeof explicitContext.firmIdHex !== 'string' ||
    explicitContext.firmIdHex.toLowerCase() !== firmIdHex.toLowerCase()
  ) {
    throw AppError.forbidden(
      'Firm tenant context is inconsistent',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  return explicitContext;
}

/**
 * Resolves the authoritative firm `TenantContext` for service and repository
 * operations, failing closed when:
 * - called inside a `PlatformContext` (even if an explicit firm context is passed),
 * - no `TenantContext` is active and none is explicitly supplied, or
 * - both an explicit context and an active `AsyncLocalStorage` context exist with
 *   mismatched `firmId` values.
 */
export function resolveServiceTenantContext(
  explicitContext?: Readonly<TenantContext>,
): Readonly<TenantContext> {
  const active = getExecutionContext();

  if (active?.scope === 'platform') {
    throw AppError.forbidden(
      'Firm tenant context is required for private operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (explicitContext !== undefined) {
    const validated = validateExplicitTenantContext(explicitContext);
    if (active?.scope === 'firm' && active.firmIdHex !== validated.firmIdHex) {
      throw AppError.forbidden(
        'Explicit tenant context does not match active execution context',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    return validated;
  }

  return requireTenantContext();
}

function scanValueForTenantKeys(
  value: unknown,
  pathPrefix: string,
  depth: number,
  maxDepth: number,
  checkDollarRefs: boolean,
  checkRenameTargets: boolean,
  inExpr: boolean,
  visited: WeakSet<object>,
  found: string[],
): void {
  if (depth > maxDepth) {
    throw AppError.forbidden(
      'Nested input exceeded safe tenant-scope inspection depth',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (value === null || value === undefined) {
    return;
  }

  if (typeof value === 'string') {
    if (
      inExpr &&
      checkDollarRefs &&
      value.startsWith('$') &&
      pathContainsForbiddenTenantKey(value)
    ) {
      found.push(`${pathPrefix}(exprRef)`);
    }
    return;
  }

  if (typeof value !== 'object' || isAtomicLeaf(value)) {
    return;
  }

  if (visited.has(value)) {
    return;
  }
  visited.add(value);

  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        scanValueForTenantKeys(
          value[i],
          `${pathPrefix}[${i}]`,
          depth + 1,
          maxDepth,
          checkDollarRefs,
          checkRenameTargets,
          inExpr,
          visited,
          found,
        );
      }
      return;
    }

    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const location = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (pathContainsForbiddenTenantKey(key)) {
        found.push(location);
        continue;
      }

      if (checkRenameTargets && key === '$rename' && isPlainRecord(entry)) {
        for (const [sourceKey, targetValue] of Object.entries(entry)) {
          if (pathContainsForbiddenTenantKey(sourceKey)) {
            found.push(`${location}.${sourceKey}`);
          }
          if (typeof targetValue === 'string' && pathContainsForbiddenTenantKey(targetValue)) {
            found.push(`${location}.${sourceKey}->target`);
          }
        }
        continue;
      }

      scanValueForTenantKeys(
        entry,
        location,
        depth + 1,
        maxDepth,
        checkDollarRefs,
        checkRenameTargets,
        inExpr || key === '$expr',
        visited,
        found,
      );
    }
  } finally {
    visited.delete(value);
  }
}

/**
 * Recursively scans an object or array for forbidden tenant scope keys
 * (`firmId`, `firm_id`, `tenantId`, `tenant_id`), including dot-paths,
 * `$expr` string field references, and `$rename` targets. Circular-safe and
 * depth-bounded (fails closed if `maxDepth` is exceeded). Returns safe paths only.
 */
export function findTenantScopeKeyPaths(
  input: unknown,
  options: TenantKeyScanOptions = {},
): string[] {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_SCAN_DEPTH;
  const pathPrefix = options.pathPrefix ?? 'input';
  const checkDollarRefs = options.checkDollarRefs ?? false;
  const checkRenameTargets = options.checkRenameTargets ?? false;
  const found: string[] = [];

  scanValueForTenantKeys(
    input,
    pathPrefix,
    0,
    maxDepth,
    checkDollarRefs,
    checkRenameTargets,
    false,
    new WeakSet<object>(),
    found,
  );

  return found;
}

/**
 * Rejects any DTO, filter, payload, or update attempting to supply or mutate
 * `firmId`, `firm_id`, `tenantId`, or `tenant_id` with `403 TENANT_ISOLATION_VIOLATION`
 * and zero raw value echo.
 */
export function assertNoTenantFieldMutation(
  input: unknown,
  options: AssertNoTenantMutationOptions = {},
): void {
  const paths = findTenantScopeKeyPaths(input, options);
  if (paths.length > 0) {
    throw AppError.forbidden(
      options.message ?? 'Tenant scope fields cannot be supplied or modified',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

function stripTenantKeysRecursive(
  value: unknown,
  depth: number,
  maxDepth: number,
  visited: WeakSet<object>,
): unknown {
  if (depth > maxDepth) {
    throw AppError.forbidden(
      'Nested input exceeded safe tenant-scope sanitization depth',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (value === null || typeof value !== 'object' || isAtomicLeaf(value)) {
    return value;
  }

  if (visited.has(value)) {
    return value;
  }
  visited.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => stripTenantKeysRecursive(item, depth + 1, maxDepth, visited));
    }

    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (pathContainsForbiddenTenantKey(key)) {
        continue;
      }
      cleaned[key] = stripTenantKeysRecursive(entry, depth + 1, maxDepth, visited);
    }
    return cleaned;
  } finally {
    visited.delete(value);
  }
}

/**
 * Guard helper for service command DTOs. Defaults to `'reject'` (fail-closed
 * `403 TENANT_ISOLATION_VIOLATION`); callers may explicitly opt into `'strip'`.
 */
export function stripOrRejectTenantFields<T extends Record<string, unknown>>(
  input: T,
  options: StripOrRejectOptions = {},
): Omit<T, (typeof TENANT_SCOPE_KEYS)[number]> {
  const mode = options.mode ?? 'reject';
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_SCAN_DEPTH;

  if (mode === 'reject') {
    assertNoTenantFieldMutation(input, { maxDepth });
    return { ...input };
  }

  return stripTenantKeysRecursive(input, 0, maxDepth, new WeakSet<object>()) as Omit<
    T,
    (typeof TENANT_SCOPE_KEYS)[number]
  >;
}

function extractRecordFirmIdHex(rawFirmId: unknown): string | null {
  if (rawFirmId instanceof mongoose.Types.ObjectId) {
    return rawFirmId.toHexString();
  }
  if (isValidObjectIdHex(rawFirmId)) {
    return rawFirmId.toLowerCase();
  }
  return null;
}

/**
 * Verifies a fetched private document's `firmId` strictly matches the verified
 * `TenantContext` without disclosing expected or actual IDs in errors.
 */
export function assertPrivateRecordOwnedByTenant<T extends { firmId?: unknown }>(
  record: T | null | undefined,
  expectedContext?: Readonly<TenantContext>,
): asserts record is T {
  const ctx = resolveServiceTenantContext(expectedContext);
  if (!record || typeof record !== 'object') {
    throw AppError.forbidden(
      'Resource does not belong to the active firm tenant',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const candidateHex = extractRecordFirmIdHex(record.firmId);
  if (!candidateHex || candidateHex !== ctx.firmIdHex.toLowerCase()) {
    throw AppError.forbidden(
      'Resource does not belong to the active firm tenant',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

/**
 * Validates that every private foreign-key reference resolves inside the active
 * `firmId`, while permitting explicitly typed global references (`sharedClientId`,
 * `sharedCaseId`, `globalReferenceId`) to route through their dedicated visibility
 * checks (`014.3`). Fails closed with neutral `404` (default) or `403` without
 * revealing whether an ID exists in another firm.
 */
export async function assertSameFirmReferences(
  references: readonly ReferenceCheck[],
  verifier: SameFirmReferenceVerifier,
  options: AssertSameFirmReferencesOptions = {},
): Promise<void> {
  const ctx = resolveServiceTenantContext(options.expectedContext);
  const onMismatch = options.onMismatch ?? 'notFound';

  for (const reference of references) {
    const objectId = toObjectId(reference.id, reference.field);

    if (reference.scope === 'global') {
      if (!GLOBAL_REFERENCE_FIELD_SET.has(reference.field)) {
        throw AppError.forbidden(
          'Private reference cannot bypass same-firm verification',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      if (options.globalVerifier) {
        const visible = await options.globalVerifier({ field: reference.field, id: objectId }, ctx);
        if (!visible) {
          throw onMismatch === 'forbidden'
            ? AppError.forbidden(
                'Referenced resource is not accessible',
                ERROR_CODES.TENANT_ISOLATION_VIOLATION,
              )
            : AppError.notFound('Referenced resource not found');
        }
      }
      continue;
    }

    const ownedByFirm = await verifier({ field: reference.field, id: objectId }, ctx);
    if (!ownedByFirm) {
      throw onMismatch === 'forbidden'
        ? AppError.forbidden(
            'Referenced resource is not accessible',
            ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          )
        : AppError.notFound('Referenced resource not found');
    }
  }
}

/**
 * Executes a callback inside a MongoDB replica-set ACID transaction while
 * explicitly preserving the verified `TenantContext` across the transaction
 * boundary in `AsyncLocalStorage`.
 */
export async function runInTenantTransaction<T>(
  fn: (session: ClientSession, context: Readonly<TenantContext>) => Promise<T>,
  explicitContext?: Readonly<TenantContext>,
  options?: WithDbTransactionOptions,
): Promise<T> {
  const ctx = resolveServiceTenantContext(explicitContext);
  return withDbTransaction(async (session) => {
    return runWithTenantContext(ctx, () => fn(session, ctx));
  }, options);
}
