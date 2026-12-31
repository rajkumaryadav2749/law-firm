import mongoose, {
  type ClientSession,
  type Model,
  type PipelineStage,
  type PopulateOptions,
  type ProjectionType,
  type QueryFilter,
  type Types,
} from 'mongoose';

import {
  COLLECTION_REGISTRY,
  type CollectionMetadata,
  COLLECTIONS,
} from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import { toObjectId } from '@/utils/mongooseConventions.js';
import {
  assertSharedDirectoryReadCollection,
  buildCaseSearchAliasesFirstStageMatch,
  buildGlobalReferenceReadFilter,
  buildSharedCaseVisibilityFilter,
  buildSharedClientVisibilityFilter,
  CASE_RELATED_LINK_FORBIDDEN_FIELDS,
  CASE_RELATED_LINK_PUBLIC_PROJECTION,
  CASE_SEARCH_ALIAS_FORBIDDEN_FIELDS,
  CASE_SEARCH_ALIAS_PUBLIC_PROJECTION,
  type ResolvedSharedReadContext,
  resolveSharedReadContext,
  SHARED_CASE_FORBIDDEN_FIELDS,
  SHARED_CASE_PUBLIC_PROJECTION,
  SHARED_CLIENT_FORBIDDEN_FIELDS,
  SHARED_CLIENT_PUBLIC_PROJECTION,
  type SharedDirectoryReadCollection,
  type SharedDirectoryReadContextOptions,
  type SharedVisibilityMode,
  toSharedCasePublicDto,
  toSharedClientPublicDto,
} from '@/utils/sharedDirectoryGuard.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { type GlobalReferenceVerifier } from '@/utils/tenantScope.js';

const COLLECTION_METADATA_MAP = new Map<string, CollectionMetadata>(
  COLLECTION_REGISTRY.map((entry) => [entry.name, entry]),
);

const DEFAULT_MAX_SCAN_DEPTH = 16;

/**
 * Keys forbidden inside firm caller filters on shared-directory reads:
 * tenant-spoof keys + visibility/restriction override keys.
 */
const FORBIDDEN_SHARED_FILTER_KEYS = new Set<string>([
  'firmid',
  'firm_id',
  'tenantid',
  'tenant_id',
  'sharingconsent',
  'privateownerfirmid',
  'isrestricted',
  'creatorfirmid',
  'authorizedfirmids',
]);

const FORBIDDEN_AGGREGATION_STAGES = new Set<string>([
  '$out',
  '$merge',
  '$unionWith',
  '$graphLookup',
  '$collStats',
  '$currentOp',
  '$indexStats',
  '$listSessions',
  '$listLocalSessions',
  '$planCacheStats',
  '$changeStream',
]);

const LOOKUP_VISIBILITY_COLLECTIONS = new Set<string>([
  COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
  COLLECTIONS.SHARED_CLIENTS,
  COLLECTIONS.SHARED_CASES,
  COLLECTIONS.CASE_SEARCH_ALIASES,
]);

export interface SharedPopulateSpec {
  path: string;
  collectionName: SharedDirectoryReadCollection;
  model?: string;
  mode?: SharedVisibilityMode;
  select?: string | string[] | Record<string, 0 | 1 | boolean>;
  match?: Record<string, unknown>;
  options?: Record<string, unknown>;
  populate?: SharedPopulateSpec | SharedPopulateSpec[];
}

export interface SharedReadBaseOptions extends SharedDirectoryReadContextOptions {
  mode?: SharedVisibilityMode;
  includeActiveStatus?: boolean;
  session?: ClientSession;
}

export interface SharedFindOneOptions<TDoc> extends SharedReadBaseOptions {
  projection?: ProjectionType<TDoc>;
  lean?: boolean;
  populate?: SharedPopulateSpec | SharedPopulateSpec[];
}

export interface SharedFindManyOptions<TDoc> extends SharedFindOneOptions<TDoc> {
  sort?: Record<string, 1 | -1>;
  limit?: number;
  skip?: number;
}

export interface SharedDirectoryRepositoryOptions {
  collectionName?: string;
}

export interface SharedDirectoryGlobalRefVerifierDeps {
  sharedClients?: Pick<SharedDirectoryRepository<Record<string, unknown>>, 'exists'>;
  sharedCases?: Pick<SharedDirectoryRepository<Record<string, unknown>>, 'exists'>;
  globalReferenceMasters?: Pick<SharedDirectoryRepository<Record<string, unknown>>, 'exists'>;
  mode?: SharedVisibilityMode;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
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

function isAtomicLeaf(value: unknown): boolean {
  return (
    value instanceof mongoose.Types.ObjectId ||
    value instanceof Date ||
    value instanceof RegExp ||
    Buffer.isBuffer(value) ||
    isDecimal128Like(value)
  );
}

function pathHasForbiddenKey(rawPath: string, forbiddenSet: ReadonlySet<string>): boolean {
  const normalized = rawPath.startsWith('$') ? rawPath.slice(1) : rawPath;
  if (normalized === '') {
    return false;
  }
  return normalized.split('.').some((segment) => forbiddenSet.has(segment.trim().toLowerCase()));
}

function getForbiddenFieldsForCollection(collectionName: string): ReadonlySet<string> {
  switch (collectionName) {
    case COLLECTIONS.SHARED_CLIENTS:
      return SHARED_CLIENT_FORBIDDEN_FIELDS;
    case COLLECTIONS.SHARED_CASES:
      return SHARED_CASE_FORBIDDEN_FIELDS;
    case COLLECTIONS.CASE_SEARCH_ALIASES:
      return CASE_SEARCH_ALIAS_FORBIDDEN_FIELDS;
    case COLLECTIONS.CASE_RELATED_LINKS:
      return CASE_RELATED_LINK_FORBIDDEN_FIELDS;
    default:
      return new Set(['firmId', 'firm_id', 'tenantId', 'tenant_id']);
  }
}

function getDefaultPublicProjection(
  collectionName: string,
): Readonly<Record<string, 1>> | undefined {
  switch (collectionName) {
    case COLLECTIONS.SHARED_CLIENTS:
      return SHARED_CLIENT_PUBLIC_PROJECTION;
    case COLLECTIONS.SHARED_CASES:
      return SHARED_CASE_PUBLIC_PROJECTION;
    case COLLECTIONS.CASE_SEARCH_ALIASES:
      return CASE_SEARCH_ALIAS_PUBLIC_PROJECTION;
    case COLLECTIONS.CASE_RELATED_LINKS:
      return CASE_RELATED_LINK_PUBLIC_PROJECTION;
    default:
      return undefined;
  }
}

function scanForForbiddenKeys(
  value: unknown,
  forbiddenSet: ReadonlySet<string>,
  depth: number,
  maxDepth: number,
  inExpr: boolean,
  visited: WeakSet<object>,
): void {
  if (depth > maxDepth) {
    throw AppError.forbidden(
      'Nested input exceeded safe shared-directory inspection depth',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (value === null || value === undefined) {
    return;
  }

  if (typeof value === 'string') {
    if (inExpr && value.startsWith('$') && pathHasForbiddenKey(value, forbiddenSet)) {
      throw AppError.forbidden(
        'Forbidden visibility or tenant field reference in shared-directory query',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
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
      for (const item of value) {
        scanForForbiddenKeys(item, forbiddenSet, depth + 1, maxDepth, inExpr, visited);
      }
      return;
    }

    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (pathHasForbiddenKey(key, forbiddenSet)) {
        throw AppError.forbidden(
          'Visibility override or tenant scope keys are forbidden in shared-directory filters',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      scanForForbiddenKeys(
        entry,
        forbiddenSet,
        depth + 1,
        maxDepth,
        inExpr || key === '$expr',
        visited,
      );
    }
  } finally {
    visited.delete(value);
  }
}

function assertCleanSharedCallerFilter(filter: unknown): asserts filter is Record<string, unknown> {
  if (!isPlainRecord(filter)) {
    throw AppError.forbidden(
      'Shared-directory filter must be a plain object',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  scanForForbiddenKeys(
    filter,
    FORBIDDEN_SHARED_FILTER_KEYS,
    0,
    DEFAULT_MAX_SCAN_DEPTH,
    false,
    new WeakSet<object>(),
  );
}

function normalizeProjectionObject(
  projection: unknown,
  collectionName: string,
): Record<string, 0 | 1> | undefined {
  const defaultProjection = getDefaultPublicProjection(collectionName);
  const forbiddenFields = getForbiddenFieldsForCollection(collectionName);
  const forbiddenLower = new Set<string>([...forbiddenFields].map((f) => f.toLowerCase()));

  if (projection === undefined || projection === null) {
    return defaultProjection ? { ...defaultProjection } : undefined;
  }

  const parsed: Record<string, 0 | 1> = {};
  if (typeof projection === 'string') {
    const tokens = projection.trim().split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      if (token.startsWith('-')) {
        parsed[token.slice(1)] = 0;
      } else {
        const key = token.startsWith('+') ? token.slice(1) : token;
        parsed[key] = 1;
      }
    }
  } else if (Array.isArray(projection)) {
    for (const item of projection) {
      if (typeof item !== 'string' || item.trim() === '') {
        throw AppError.validationError('Invalid projection field entry');
      }
      const trimmed = item.trim();
      if (trimmed.startsWith('-')) {
        parsed[trimmed.slice(1)] = 0;
      } else {
        parsed[trimmed.startsWith('+') ? trimmed.slice(1) : trimmed] = 1;
      }
    }
  } else if (isPlainRecord(projection)) {
    for (const [key, value] of Object.entries(projection)) {
      if (value === 1 || value === true) {
        parsed[key] = 1;
      } else if (value === 0 || value === false) {
        parsed[key] = 0;
      } else {
        throw AppError.forbidden(
          'Unsupported projection expression on shared-directory read',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
    }
  } else {
    throw AppError.validationError('Invalid projection specification');
  }

  let hasInclusion = false;
  for (const [key, flag] of Object.entries(parsed)) {
    if (flag === 1) {
      hasInclusion = true;
      if (pathHasForbiddenKey(key, forbiddenLower)) {
        throw AppError.forbidden(
          'Projection requests forbidden private or cross-firm fields',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
    }
  }

  if (hasInclusion) {
    return parsed;
  }

  // Exclusion-only projection on allowlisted collections becomes allowlist minus exclusions
  // so unallowlisted private/ownership fields are never implicitly returned.
  if (defaultProjection) {
    const safeAllowlist: Record<string, 0 | 1> = { ...defaultProjection };
    for (const [key, flag] of Object.entries(parsed)) {
      if (flag === 0 && key in safeAllowlist) {
        delete safeAllowlist[key];
      }
    }
    return safeAllowlist;
  }

  return parsed;
}

function buildVisibilityPredicateForCollection(
  collectionName: SharedDirectoryReadCollection,
  resolved: ResolvedSharedReadContext,
  mode: SharedVisibilityMode,
  includeActiveStatus: boolean,
): Record<string, unknown> {
  switch (collectionName) {
    case COLLECTIONS.SHARED_CLIENTS:
      return buildSharedClientVisibilityFilter(resolved.context, mode, {
        includeNonActiveForPlatform: resolved.includeNonActiveForPlatform,
      });
    case COLLECTIONS.SHARED_CASES:
      return buildSharedCaseVisibilityFilter(resolved.context, mode, {
        includeNonActiveForPlatform: resolved.includeNonActiveForPlatform,
        allowRestrictedForPlatform: resolved.allowRestrictedForPlatform,
      });
    case COLLECTIONS.CASE_SEARCH_ALIASES:
      return buildCaseSearchAliasesFirstStageMatch(resolved.context, {
        mode,
        includeActiveStatus,
        includeNonActiveForPlatform: resolved.includeNonActiveForPlatform,
        allowRestrictedForPlatform: resolved.allowRestrictedForPlatform,
      });
    case COLLECTIONS.GLOBAL_REFERENCE_MASTERS:
      return resolved.scope === 'platform' && resolved.includeNonActiveForPlatform
        ? {}
        : { status: 'active' };
    case COLLECTIONS.CASE_RELATED_LINKS:
      return resolved.scope === 'platform' && resolved.includeNonActiveForPlatform
        ? {}
        : { status: 'active' };
  }
}

function combineVisibilityAndCallerFilter(
  visibilityGuard: Record<string, unknown>,
  callerFilter: Record<string, unknown>,
): Record<string, unknown> {
  const guardKeys = Object.keys(visibilityGuard);
  const callerKeys = Object.keys(callerFilter);

  if (guardKeys.length === 0) {
    return { ...callerFilter };
  }
  if (callerKeys.length === 0) {
    return { ...visibilityGuard };
  }
  return {
    $and: [{ ...visibilityGuard }, { ...callerFilter }],
  };
}

function sanitizeOutputDocument(collectionName: string, doc: unknown): unknown {
  if (!isPlainRecord(doc)) {
    return doc;
  }
  if (collectionName === COLLECTIONS.SHARED_CLIENTS) {
    return toSharedClientPublicDto(doc);
  }
  if (collectionName === COLLECTIONS.SHARED_CASES) {
    return toSharedCasePublicDto(doc);
  }
  return doc;
}

function objectIdMatchesFirm(value: unknown, firmIdHex: string): boolean {
  return (
    value instanceof mongoose.Types.ObjectId && value.toHexString().toLowerCase() === firmIdHex
  );
}

function assertExactSharedClientLookupMatch(
  match: Record<string, unknown>,
  resolved: ResolvedSharedReadContext,
  mode: SharedVisibilityMode,
): void {
  if (resolved.scope === 'platform') {
    if (mode === 'globalSearch' && match.sharingConsent !== true) {
      throw AppError.forbidden(
        'Unsafe $lookup stage: globalSearch shared_clients lookup must require sharingConsent: true',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    if (!resolved.includeNonActiveForPlatform && match.status !== 'active') {
      throw AppError.forbidden(
        'Unsafe $lookup stage: shared_clients lookup must require status: active',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    return;
  }

  if (match.status !== 'active') {
    throw AppError.forbidden(
      'Unsafe $lookup stage: shared_clients lookup must require status: active',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (match.sharingConsent === true) {
    return;
  }

  if (mode === 'firmAccessible' && Array.isArray(match.$or) && match.$or.length === 2) {
    const firmHex = resolved.context.firmIdHex.toLowerCase();
    const hasPublicBranch = match.$or.some(
      (b) => isPlainRecord(b) && Object.keys(b).length === 1 && b.sharingConsent === true,
    );
    const hasOwnPrivateBranch = match.$or.some(
      (b) =>
        isPlainRecord(b) &&
        Object.keys(b).length === 2 &&
        b.sharingConsent === false &&
        objectIdMatchesFirm(b.privateOwnerFirmId, firmHex),
    );
    if (hasPublicBranch && hasOwnPrivateBranch) {
      return;
    }
  }

  throw AppError.forbidden(
    'Unsafe $lookup stage: shared_clients sub-pipeline must enforce visibility guard in stage [0]',
    ERROR_CODES.TENANT_ISOLATION_VIOLATION,
  );
}

function assertExactSharedCaseOrAliasLookupMatch(
  match: Record<string, unknown>,
  resolved: ResolvedSharedReadContext,
  mode: SharedVisibilityMode,
  requireActiveStatus: boolean,
): void {
  if (requireActiveStatus && !resolved.includeNonActiveForPlatform && match.status !== 'active') {
    throw AppError.forbidden(
      'Unsafe $lookup stage: shared_cases lookup must require status: active',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (resolved.scope === 'platform') {
    if (
      (mode === 'globalSearch' || !resolved.allowRestrictedForPlatform) &&
      match.isRestricted !== false
    ) {
      throw AppError.forbidden(
        'Unsafe $lookup stage: restricted cases are forbidden in this lookup context',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    return;
  }

  if (match.isRestricted === false) {
    return;
  }

  if (mode === 'firmAccessible' && Array.isArray(match.$or) && match.$or.length === 3) {
    const firmHex = resolved.context.firmIdHex.toLowerCase();
    const hasPublic = match.$or.some(
      (b) => isPlainRecord(b) && Object.keys(b).length === 1 && b.isRestricted === false,
    );
    const hasCreator = match.$or.some(
      (b) =>
        isPlainRecord(b) &&
        objectIdMatchesFirm(b.creatorFirmId, firmHex) &&
        (Object.keys(b).length === 1 || (Object.keys(b).length === 2 && b.isRestricted === true)),
    );
    const hasAuthorized = match.$or.some(
      (b) =>
        isPlainRecord(b) &&
        objectIdMatchesFirm(b.authorizedFirmIds, firmHex) &&
        (Object.keys(b).length === 1 || (Object.keys(b).length === 2 && b.isRestricted === true)),
    );
    if (hasPublic && hasCreator && hasAuthorized) {
      return;
    }
  }

  throw AppError.forbidden(
    'Unsafe $lookup stage: restricted-case sub-pipeline must enforce visibility guard in stage [0]',
    ERROR_CODES.TENANT_ISOLATION_VIOLATION,
  );
}

function assertSafeProjectStage(projectSpec: unknown, collectionName: string): void {
  if (!isPlainRecord(projectSpec)) {
    throw AppError.forbidden(
      'Unsafe $project stage on shared-directory aggregation',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  const forbiddenLower = new Set<string>(
    [...getForbiddenFieldsForCollection(collectionName)].map((f) => f.toLowerCase()),
  );
  for (const [key, value] of Object.entries(projectSpec)) {
    if (value !== 0 && value !== false && pathHasForbiddenKey(key, forbiddenLower)) {
      throw AppError.forbidden(
        'Aggregation $project references forbidden private or cross-firm fields',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    if (value !== 0 && value !== false) {
      scanForForbiddenKeys(value, forbiddenLower, 0, DEFAULT_MAX_SCAN_DEPTH, true, new WeakSet());
    }
  }
}

function assertSafeSharedLookupStage(
  lookupConfig: unknown,
  resolved: ResolvedSharedReadContext,
  mode: SharedVisibilityMode,
): void {
  if (!isPlainRecord(lookupConfig)) {
    throw AppError.forbidden(
      'Unsafe $lookup configuration rejected',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const fromCollection = lookupConfig.from;
  if (typeof fromCollection !== 'string' || fromCollection.trim() === '') {
    throw AppError.forbidden(
      'Unsafe $lookup stage: missing target collection',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const targetMeta = COLLECTION_METADATA_MAP.get(fromCollection);
  if (
    !targetMeta ||
    targetMeta.scope !== 'global' ||
    !LOOKUP_VISIBILITY_COLLECTIONS.has(fromCollection)
  ) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: collection "${fromCollection}" is forbidden from shared-directory read path`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (fromCollection === COLLECTIONS.GLOBAL_REFERENCE_MASTERS) {
    if (lookupConfig.pipeline === undefined) {
      return;
    }
    if (!Array.isArray(lookupConfig.pipeline)) {
      throw AppError.forbidden(
        'Unsafe $lookup pipeline configuration rejected',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    if (lookupConfig.pipeline.length === 0) {
      if (!resolved.includeNonActiveForPlatform) {
        throw AppError.forbidden(
          'Unsafe $lookup stage: global_reference_masters pipeline must require status: active',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      return;
    }
    const first = lookupConfig.pipeline[0];
    if (
      !resolved.includeNonActiveForPlatform &&
      (!isPlainRecord(first) || !isPlainRecord(first.$match) || first.$match.status !== 'active')
    ) {
      throw AppError.forbidden(
        'Unsafe $lookup stage: global_reference_masters pipeline must require status: active',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    validateSharedAggregationStages(lookupConfig.pipeline.slice(1), fromCollection, resolved, mode);
    return;
  }

  const subPipeline = lookupConfig.pipeline;
  if (!Array.isArray(subPipeline) || subPipeline.length === 0) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: "${fromCollection}" requires a visibility-guarded pipeline`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const firstStage = subPipeline[0];
  if (!isPlainRecord(firstStage) || !isPlainRecord(firstStage.$match)) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: first stage for "${fromCollection}" must be a visibility $match`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (fromCollection === COLLECTIONS.SHARED_CLIENTS) {
    assertExactSharedClientLookupMatch(firstStage.$match, resolved, mode);
  } else if (fromCollection === COLLECTIONS.SHARED_CASES) {
    assertExactSharedCaseOrAliasLookupMatch(firstStage.$match, resolved, mode, true);
  } else {
    assertExactSharedCaseOrAliasLookupMatch(firstStage.$match, resolved, mode, false);
  }

  validateSharedAggregationStages(subPipeline.slice(1), fromCollection, resolved, mode);
}

function validateSharedAggregationStages(
  stages: readonly unknown[],
  collectionName: string,
  resolved: ResolvedSharedReadContext,
  mode: SharedVisibilityMode,
): void {
  for (const stage of stages) {
    if (!isPlainRecord(stage)) {
      throw AppError.forbidden(
        'Aggregation stage must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    const stageKeys = Object.keys(stage);
    if (stageKeys.length === 0) {
      throw AppError.forbidden(
        'Empty aggregation stage is not permitted',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    for (const operator of stageKeys) {
      if (FORBIDDEN_AGGREGATION_STAGES.has(operator)) {
        throw AppError.forbidden(
          `Aggregation stage "${operator}" is forbidden in shared-directory queries`,
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }

      if (operator === '$lookup') {
        assertSafeSharedLookupStage(stage.$lookup, resolved, mode);
        continue;
      }

      if (operator === '$project') {
        assertSafeProjectStage(stage.$project, collectionName);
        continue;
      }

      if (operator === '$facet') {
        const facetMap = stage.$facet;
        if (!isPlainRecord(facetMap)) {
          throw AppError.forbidden(
            'Unsafe $facet stage configuration rejected',
            ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          );
        }
        for (const facetPipeline of Object.values(facetMap)) {
          if (!Array.isArray(facetPipeline)) {
            throw AppError.forbidden(
              'Unsafe $facet sub-pipeline rejected',
              ERROR_CODES.TENANT_ISOLATION_VIOLATION,
            );
          }
          validateSharedAggregationStages(facetPipeline, collectionName, resolved, mode);
        }
        continue;
      }

      scanForForbiddenKeys(
        stage[operator],
        FORBIDDEN_SHARED_FILTER_KEYS,
        0,
        DEFAULT_MAX_SCAN_DEPTH,
        true,
        new WeakSet<object>(),
      );
    }
  }
}

function buildSafeSharedPopulate(
  input: SharedPopulateSpec | SharedPopulateSpec[],
  resolved: ResolvedSharedReadContext,
  defaultMode: SharedVisibilityMode,
): PopulateOptions | PopulateOptions[] {
  const buildOne = (spec: SharedPopulateSpec): PopulateOptions => {
    if (!spec || typeof spec.path !== 'string' || spec.path.trim() === '') {
      throw AppError.validationError('Populate path must be a non-empty string');
    }

    const meta = assertSharedDirectoryReadCollection(spec.collectionName);
    const targetMode = spec.mode ?? defaultMode;
    const callerMatch = spec.match ?? {};
    assertCleanSharedCallerFilter(callerMatch);

    const visibilityGuard =
      meta.name === COLLECTIONS.GLOBAL_REFERENCE_MASTERS
        ? buildGlobalReferenceReadFilter(callerMatch, {
            includeInactive: resolved.includeNonActiveForPlatform,
            platformRead: resolved.scope === 'platform',
            context: resolved.scope === 'firm' ? resolved.context : undefined,
          })
        : combineVisibilityAndCallerFilter(
            buildVisibilityPredicateForCollection(
              meta.name as SharedDirectoryReadCollection,
              resolved,
              targetMode,
              false,
            ),
            callerMatch,
          );

    const safeSelect = normalizeProjectionObject(spec.select, meta.name);
    const populateOption: PopulateOptions = {
      path: spec.path,
      match: visibilityGuard,
      ...(spec.model !== undefined ? { model: spec.model } : {}),
      ...(safeSelect !== undefined ? { select: safeSelect } : {}),
      ...(spec.options !== undefined ? { options: spec.options } : {}),
    };

    if (spec.populate !== undefined) {
      populateOption.populate = buildSafeSharedPopulate(spec.populate, resolved, defaultMode);
    }

    return populateOption;
  };

  return Array.isArray(input) ? input.map(buildOne) : buildOne(input);
}

function validatePaginationBounds(limit?: number, skip?: number): void {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw AppError.validationError('limit must be a positive integer');
  }
  if (skip !== undefined && (!Number.isInteger(skip) || skip < 0)) {
    throw AppError.validationError('skip must be a non-negative integer');
  }
}

/**
 * Strictly read-only repository restricted to the 5 allowlisted shared-directory
 * collections (`global_reference_masters`, `shared_clients`, `shared_cases`,
 * `case_search_aliases`, `case_related_links`).
 *
 * Intentionally exposes ZERO write methods (`create`, `update`, `softDelete`, `delete`).
 *
 * Note for `case_related_links`: callers must additionally filter/verify both
 * endpoint cases via `assertCaseRelatedLinkVisible` / `filterVisibleCaseRelatedLinks`
 * (`CASE-05`).
 */
export class SharedDirectoryRepository<TDoc = Record<string, unknown>> {
  readonly model: Model<TDoc>;
  readonly collectionMetadata: CollectionMetadata;
  readonly collectionName: SharedDirectoryReadCollection;

  constructor(model: Model<TDoc>, options: SharedDirectoryRepositoryOptions = {}) {
    const modelCollectionName = model.collection?.name ?? '';
    if (!modelCollectionName) {
      throw AppError.forbidden(
        'Model collection name is required to construct SharedDirectoryRepository',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    if (options.collectionName !== undefined && options.collectionName !== modelCollectionName) {
      throw AppError.forbidden(
        'Repository collectionName does not match the bound Mongoose model',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    this.collectionMetadata = assertSharedDirectoryReadCollection(modelCollectionName);
    this.collectionName = this.collectionMetadata.name as SharedDirectoryReadCollection;
    this.model = model;
  }

  private buildGuardedFilter(
    callerFilter: QueryFilter<TDoc> | Record<string, unknown>,
    options: SharedReadBaseOptions,
  ): {
    filter: Record<string, unknown>;
    resolved: ResolvedSharedReadContext;
    mode: SharedVisibilityMode;
  } {
    const resolved = resolveSharedReadContext(options);
    const mode = options.mode ?? 'firmAccessible';
    const filterRecord = callerFilter as Record<string, unknown>;
    assertCleanSharedCallerFilter(filterRecord);

    if (this.collectionName === COLLECTIONS.GLOBAL_REFERENCE_MASTERS) {
      return {
        filter: buildGlobalReferenceReadFilter(filterRecord, {
          includeInactive: resolved.includeNonActiveForPlatform,
          platformRead: resolved.scope === 'platform',
          context: resolved.scope === 'firm' ? resolved.context : undefined,
        }),
        resolved,
        mode,
      };
    }

    const visibilityGuard = buildVisibilityPredicateForCollection(
      this.collectionName,
      resolved,
      mode,
      options.includeActiveStatus === true,
    );

    return {
      filter: combineVisibilityAndCallerFilter(visibilityGuard, filterRecord),
      resolved,
      mode,
    };
  }

  async findById(
    id: string | Types.ObjectId,
    options: SharedFindOneOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const objectId = toObjectId(id, 'id');
    const { filter, resolved, mode } = this.buildGuardedFilter({ _id: objectId }, options);
    const safeProjection = normalizeProjectionObject(options.projection, this.collectionName);

    let query = this.model.findOne(filter as QueryFilter<TDoc>, safeProjection);
    if (options.session) {
      query = query.session(options.session);
    }
    if (options.populate) {
      query = query.populate(buildSafeSharedPopulate(options.populate, resolved, mode));
    }

    const result = (options.lean ?? true) ? await query.lean().exec() : await query.exec();
    return result ? sanitizeOutputDocument(this.collectionName, result) : null;
  }

  async findByIdOrThrow(
    id: string | Types.ObjectId,
    options: SharedFindOneOptions<TDoc> = {},
  ): Promise<unknown> {
    const found = await this.findById(id, options);
    if (!found) {
      throw AppError.notFound('Resource not found');
    }
    return found;
  }

  async findOne(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: SharedFindOneOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const { filter: guardedFilter, resolved, mode } = this.buildGuardedFilter(filter, options);
    const safeProjection = normalizeProjectionObject(options.projection, this.collectionName);

    let query = this.model.findOne(guardedFilter as QueryFilter<TDoc>, safeProjection);
    if (options.session) {
      query = query.session(options.session);
    }
    if (options.populate) {
      query = query.populate(buildSafeSharedPopulate(options.populate, resolved, mode));
    }

    const result = (options.lean ?? true) ? await query.lean().exec() : await query.exec();
    return result ? sanitizeOutputDocument(this.collectionName, result) : null;
  }

  async findMany(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: SharedFindManyOptions<TDoc> = {},
  ): Promise<unknown[]> {
    validatePaginationBounds(options.limit, options.skip);
    const { filter: guardedFilter, resolved, mode } = this.buildGuardedFilter(filter, options);
    const safeProjection = normalizeProjectionObject(options.projection, this.collectionName);

    let query = this.model.find(guardedFilter as QueryFilter<TDoc>, safeProjection);
    if (options.sort) {
      query = query.sort(options.sort);
    }
    if (options.skip !== undefined) {
      query = query.skip(options.skip);
    }
    if (options.limit !== undefined) {
      query = query.limit(options.limit);
    }
    if (options.session) {
      query = query.session(options.session);
    }
    if (options.populate) {
      query = query.populate(buildSafeSharedPopulate(options.populate, resolved, mode));
    }

    const results = (options.lean ?? true) ? await query.lean().exec() : await query.exec();
    return results.map((doc) => sanitizeOutputDocument(this.collectionName, doc));
  }

  async count(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: SharedReadBaseOptions = {},
  ): Promise<number> {
    const { filter: guardedFilter } = this.buildGuardedFilter(filter, options);
    let query = this.model.countDocuments(guardedFilter as QueryFilter<TDoc>);
    if (options.session) {
      query = query.session(options.session);
    }
    return query.exec();
  }

  async exists(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: SharedReadBaseOptions = {},
  ): Promise<boolean> {
    const { filter: guardedFilter } = this.buildGuardedFilter(filter, options);
    let query = this.model.exists(guardedFilter as QueryFilter<TDoc>);
    if (options.session) {
      query = query.session(options.session);
    }
    const found = await query.exec();
    return Boolean(found);
  }

  async aggregate<TResult = unknown>(
    pipeline: readonly PipelineStage[],
    options: SharedReadBaseOptions = {},
  ): Promise<TResult[]> {
    if (!Array.isArray(pipeline)) {
      throw AppError.forbidden(
        'Aggregation pipeline must be an array',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    const resolved = resolveSharedReadContext(options);
    const mode = options.mode ?? 'firmAccessible';
    validateSharedAggregationStages(pipeline, this.collectionName, resolved, mode);

    const visibilityGuard = buildVisibilityPredicateForCollection(
      this.collectionName,
      resolved,
      mode,
      options.includeActiveStatus === true,
    );

    const guardedPipeline: PipelineStage[] =
      Object.keys(visibilityGuard).length > 0
        ? [{ $match: visibilityGuard }, ...pipeline]
        : [...pipeline];

    const aggregation = this.model.aggregate<TResult>(guardedPipeline);
    if (options.session) {
      aggregation.session(options.session);
    }
    return aggregation.exec();
  }
}

export function createSharedDirectoryRepository<TDoc = Record<string, unknown>>(
  model: Model<TDoc>,
  options?: SharedDirectoryRepositoryOptions,
): SharedDirectoryRepository<TDoc> {
  return new SharedDirectoryRepository<TDoc>(model, options);
}

/**
 * Interoperability adapter plugging shared-directory visibility verification
 * into `assertSameFirmReferences(..., { globalVerifier })` from `tenantScope.ts`.
 * Fails closed (`403 TENANT_ISOLATION_VIOLATION`) if a required repository is
 * omitted rather than silently trusting the reference.
 */
export function createSharedDirectoryGlobalRefVerifier(
  deps: SharedDirectoryGlobalRefVerifierDeps,
): GlobalReferenceVerifier {
  const mode = deps.mode ?? 'firmAccessible';

  return async (
    reference: {
      field: 'sharedClientId' | 'sharedCaseId' | 'globalReferenceId';
      id: Types.ObjectId;
    },
    context: Readonly<TenantContext>,
  ): Promise<boolean> => {
    switch (reference.field) {
      case 'sharedClientId':
        if (!deps.sharedClients) {
          throw AppError.forbidden(
            'Shared client visibility verifier is not configured',
            ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          );
        }
        return deps.sharedClients.exists({ _id: reference.id }, { context, mode });

      case 'sharedCaseId':
        if (!deps.sharedCases) {
          throw AppError.forbidden(
            'Shared case visibility verifier is not configured',
            ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          );
        }
        return deps.sharedCases.exists({ _id: reference.id }, { context, mode });

      case 'globalReferenceId':
        if (!deps.globalReferenceMasters) {
          throw AppError.forbidden(
            'Global reference master verifier is not configured',
            ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          );
        }
        return deps.globalReferenceMasters.exists({ _id: reference.id }, { context });

      default:
        return false;
    }
  };
}
