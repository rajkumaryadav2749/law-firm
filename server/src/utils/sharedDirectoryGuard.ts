import mongoose, { type Types } from 'mongoose';

import {
  COLLECTION_REGISTRY,
  type CollectionMetadata,
  COLLECTIONS,
} from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex } from '@/utils/mongooseConventions.js';
import {
  getExecutionContext,
  type PlatformContext,
  type TenantContext,
} from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

/**
 * Exact 5-collection global-read allowlist permitted on the shared-directory
 * read path (`docs/02`, `docs/06` ADR-003 & Sec. G #7).
 */
export const SHARED_DIRECTORY_READ_COLLECTIONS = [
  COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
  COLLECTIONS.SHARED_CLIENTS,
  COLLECTIONS.SHARED_CASES,
  COLLECTIONS.CASE_SEARCH_ALIASES,
  COLLECTIONS.CASE_RELATED_LINKS,
] as const;

export type SharedDirectoryReadCollection = (typeof SHARED_DIRECTORY_READ_COLLECTIONS)[number];

const COLLECTION_METADATA_MAP = new Map<string, CollectionMetadata>(
  COLLECTION_REGISTRY.map((entry) => [entry.name, entry]),
);

const SHARED_DIRECTORY_READ_COLLECTION_SET = new Set<string>(SHARED_DIRECTORY_READ_COLLECTIONS);

export const SHARED_VISIBILITY_MODES = ['globalSearch', 'firmAccessible'] as const;
export type SharedVisibilityMode = (typeof SHARED_VISIBILITY_MODES)[number];

/**
 * Strict allowlist of public identity fields exposed from `shared_clients`.
 * Never includes private firm metadata, overrides, PAN/GSTIN, or link graphs.
 */
export const SHARED_CLIENT_PUBLIC_FIELDS = [
  '_id',
  'sharedClientCode',
  'clientType',
  'clientName',
  'organizationName',
  'phones',
  'emails',
  'addresses',
  'contactPersons',
  'sharingConsent',
  'status',
  'mergedIntoId',
  'createdAt',
  'updatedAt',
] as const;

export const SHARED_CLIENT_PUBLIC_PROJECTION: Readonly<Record<string, 1>> = Object.freeze(
  Object.fromEntries(SHARED_CLIENT_PUBLIC_FIELDS.map((field) => [field, 1 as const])),
);

export const SHARED_CLIENT_FORBIDDEN_FIELDS: ReadonlySet<string> = new Set([
  'privateOwnerFirmId',
  'createdByFirmId',
  'createdByUserId',
  'firmId',
  'firm_id',
  'tenantId',
  'tenant_id',
  'clientProfiles',
  'client_profiles',
  'gstin',
  'pan',
  'billingNameOverride',
  'billingAddressOverride',
  'contactOverrides',
  'internalClientCode',
  'projects',
  'invoices',
  'payments',
  'notes',
]);

/**
 * Strict allowlist of public case fields exposed from `shared_cases`.
 * Never discloses `creatorFirmId`, `authorizedFirmIds`, or private project data.
 */
export const SHARED_CASE_PUBLIC_FIELDS = [
  '_id',
  'sharedCaseCode',
  'caseTypeId',
  'subCaseTypeId',
  'forumId',
  'courtId',
  'benchId',
  'currentJudgeId',
  'causeTitle',
  'caseNumber',
  'caseYear',
  'filingDiaryNumber',
  'diaryYear',
  'cnrNumber',
  'petitioners',
  'respondents',
  'firNumber',
  'policeStation',
  'assessmentYear',
  'isRestricted',
  'status',
  'mergedIntoId',
  'createdAt',
  'updatedAt',
] as const;

export const SHARED_CASE_PUBLIC_PROJECTION: Readonly<Record<string, 1>> = Object.freeze(
  Object.fromEntries(SHARED_CASE_PUBLIC_FIELDS.map((field) => [field, 1 as const])),
);

export const SHARED_CASE_FORBIDDEN_FIELDS: ReadonlySet<string> = new Set([
  'creatorFirmId',
  'authorizedFirmIds',
  'createdByFirmId',
  'createdByUserId',
  'firmId',
  'firm_id',
  'tenantId',
  'tenant_id',
  'projects',
  'fileNumber',
  'projectStatus',
  'internalSynopsis',
  'clientSynopsis',
  'billingNotes',
  'project_related_links',
  'projectRelatedLinks',
  'counsel_profiles',
  'counselProfiles',
  'invoices',
  'client_profiles',
  'clientProfiles',
]);

export const CASE_SEARCH_ALIAS_PUBLIC_FIELDS = [
  '_id',
  'sharedCaseId',
  'aliasType',
  'aliasValue',
  'normalizedValue',
  'isRestricted',
  'status',
  'createdAt',
  'updatedAt',
] as const;

export const CASE_SEARCH_ALIAS_PUBLIC_PROJECTION: Readonly<Record<string, 1>> = Object.freeze(
  Object.fromEntries(CASE_SEARCH_ALIAS_PUBLIC_FIELDS.map((field) => [field, 1 as const])),
);

export const CASE_SEARCH_ALIAS_FORBIDDEN_FIELDS: ReadonlySet<string> = new Set([
  'creatorFirmId',
  'authorizedFirmIds',
  'firmId',
  'firm_id',
  'tenantId',
  'tenant_id',
  'projects',
  'client_profiles',
  'invoices',
]);

export const CASE_RELATED_LINK_PUBLIC_FIELDS = [
  '_id',
  'fromSharedCaseId',
  'linkType',
  'toSharedCaseId',
  'status',
  'createdAt',
  'updatedAt',
] as const;

export const CASE_RELATED_LINK_PUBLIC_PROJECTION: Readonly<Record<string, 1>> = Object.freeze(
  Object.fromEntries(CASE_RELATED_LINK_PUBLIC_FIELDS.map((field) => [field, 1 as const])),
);

export const CASE_RELATED_LINK_FORBIDDEN_FIELDS: ReadonlySet<string> = new Set([
  'creatorFirmId',
  'authorizedFirmIds',
  'firmId',
  'firm_id',
  'tenantId',
  'tenant_id',
  'projects',
  'project_related_links',
  'projectRelatedLinks',
]);

export interface SharedDirectoryReadContextOptions {
  context?: Readonly<TenantContext>;
  platformRead?: boolean;
  allowRestrictedForPlatform?: boolean;
  includeNonActiveForPlatform?: boolean;
}

export type ResolvedSharedReadContext =
  | {
      readonly scope: 'firm';
      readonly context: Readonly<TenantContext>;
      readonly allowRestrictedForPlatform: false;
      readonly includeNonActiveForPlatform: false;
    }
  | {
      readonly scope: 'platform';
      readonly context: Readonly<PlatformContext>;
      readonly allowRestrictedForPlatform: boolean;
      readonly includeNonActiveForPlatform: boolean;
    };

export interface SharedVisibilityFilterOptions {
  includeNonActiveForPlatform?: boolean;
  allowRestrictedForPlatform?: boolean;
}

export interface AliasFirstStageMatchOptions extends SharedVisibilityFilterOptions {
  mode?: SharedVisibilityMode;
  includeActiveStatus?: boolean;
}

export interface SharedVisibilityCheckOptions {
  allowNonActive?: boolean;
}

export interface SharedClientVisibilityRecord {
  sharingConsent?: unknown;
  privateOwnerFirmId?: unknown;
  status?: unknown;
}

export interface SharedCaseVisibilityRecord {
  isRestricted?: unknown;
  creatorFirmId?: unknown;
  authorizedFirmIds?: unknown;
  status?: unknown;
}

export interface CaseRelatedLinkRecord {
  fromSharedCaseId?: unknown;
  toSharedCaseId?: unknown;
  [key: string]: unknown;
}

export type SharedCaseEndpointLookup =
  | ReadonlyMap<string, SharedCaseVisibilityRecord | null | undefined>
  | Readonly<Record<string, SharedCaseVisibilityRecord | null | undefined>>;

export interface GlobalReferenceReadFilterOptions {
  includeInactive?: boolean;
  platformRead?: boolean;
  context?: Readonly<TenantContext>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function extractObjectIdHex(value: unknown): string | null {
  if (value instanceof mongoose.Types.ObjectId) {
    return value.toHexString().toLowerCase();
  }
  if (isValidObjectIdHex(value)) {
    return value.toLowerCase();
  }
  return null;
}

function assertValidVisibilityMode(mode: SharedVisibilityMode): void {
  if (mode !== 'globalSearch' && mode !== 'firmAccessible') {
    throw AppError.validationError('Invalid shared-directory visibility mode');
  }
}

function isPlatformContext(
  ctx: Readonly<TenantContext> | Readonly<PlatformContext>,
): ctx is Readonly<PlatformContext> {
  return ctx.scope === 'platform' && ctx.actorType === 'platformAdmin' && ctx.firmId === null;
}

/**
 * Validates that a collection name belongs to `COLLECTION_REGISTRY`, has
 * `'global'` scope, and is explicitly allowlisted for shared-directory reads.
 * Rejects private, platform-secret, non-allowlisted global, and unknown
 * collections with `403 TENANT_ISOLATION_VIOLATION`.
 */
export function assertSharedDirectoryReadCollection(collectionName: string): CollectionMetadata {
  const metadata = COLLECTION_METADATA_MAP.get(collectionName);
  if (!metadata) {
    throw AppError.forbidden(
      `Collection "${collectionName}" is not registered for shared-directory read access`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (metadata.scope !== 'global' || !SHARED_DIRECTORY_READ_COLLECTION_SET.has(collectionName)) {
    throw AppError.forbidden(
      `Collection "${collectionName}" is not permitted on the shared-directory global-read path`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  return metadata;
}

/**
 * Resolves either a verified firm `TenantContext` or an explicit `platformRead`
 * `PlatformContext` (Hold `H-05`: `allowRestrictedForPlatform` defaults to `false`).
 * Fails closed on missing context or mismatched/smuggled flags.
 */
export function resolveSharedReadContext(
  options: SharedDirectoryReadContextOptions = {},
): ResolvedSharedReadContext {
  const active = getExecutionContext();

  if (options.platformRead === true) {
    if (options.context !== undefined) {
      throw AppError.forbidden(
        'Firm tenant context cannot be combined with platformRead mode',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    if (!active || active.scope !== 'platform' || active.firmId !== null) {
      throw AppError.forbidden(
        'Platform administrator context is required for platformRead access',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    return {
      scope: 'platform',
      context: active,
      allowRestrictedForPlatform: options.allowRestrictedForPlatform === true,
      includeNonActiveForPlatform: options.includeNonActiveForPlatform === true,
    };
  }

  if (options.allowRestrictedForPlatform === true || options.includeNonActiveForPlatform === true) {
    throw AppError.forbidden(
      'Platform visibility overrides are forbidden for firm callers',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const tenantContext = resolveServiceTenantContext(options.context);
  return {
    scope: 'firm',
    context: tenantContext,
    allowRestrictedForPlatform: false,
    includeNonActiveForPlatform: false,
  };
}

/**
 * Builds the authoritative MongoDB visibility filter for `shared_clients`
 * (`TEN-003`, `TEN-004`, `SDIR-05`).
 */
export function buildSharedClientVisibilityFilter(
  ctx: Readonly<TenantContext> | Readonly<PlatformContext>,
  mode: SharedVisibilityMode,
  options: SharedVisibilityFilterOptions = {},
): Record<string, unknown> {
  assertValidVisibilityMode(mode);

  if (isPlatformContext(ctx)) {
    const includeNonActive = options.includeNonActiveForPlatform === true;
    if (mode === 'globalSearch') {
      return includeNonActive
        ? { sharingConsent: true }
        : { sharingConsent: true, status: 'active' };
    }
    return includeNonActive ? {} : { status: 'active' };
  }

  if (options.includeNonActiveForPlatform === true) {
    throw AppError.forbidden(
      'Platform visibility overrides are forbidden for firm callers',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (mode === 'globalSearch') {
    return { sharingConsent: true, status: 'active' };
  }

  return {
    status: 'active',
    $or: [{ sharingConsent: true }, { sharingConsent: false, privateOwnerFirmId: ctx.firmId }],
  };
}

/**
 * Pure visibility predicate for `shared_clients` (`TEN-003`, `TEN-004`).
 * Honors `allowNonActive` only for historical reference preservation checks.
 */
export function isSharedClientVisibleToFirm(
  record: SharedClientVisibilityRecord | null | undefined,
  firmId: string | Types.ObjectId,
  options: SharedVisibilityCheckOptions = {},
): boolean {
  if (!record || typeof record !== 'object') {
    return false;
  }

  if (options.allowNonActive !== true && record.status !== 'active') {
    return false;
  }

  if (record.sharingConsent === true) {
    return true;
  }

  if (record.sharingConsent === false) {
    const targetFirmHex = extractObjectIdHex(firmId);
    const ownerFirmHex = extractObjectIdHex(record.privateOwnerFirmId);
    return targetFirmHex !== null && ownerFirmHex !== null && ownerFirmHex === targetFirmHex;
  }

  return false;
}

/**
 * Asserts a fetched `shared_clients` document is visible to the active verified
 * `TenantContext`. Throws neutral `404 NOT_FOUND` with zero existence disclosure.
 */
export function assertSharedClientVisible<T extends SharedClientVisibilityRecord>(
  record: T | null | undefined,
  explicitContext?: Readonly<TenantContext>,
  options: SharedVisibilityCheckOptions = {},
): asserts record is T {
  const ctx = resolveServiceTenantContext(explicitContext);
  if (!isSharedClientVisibleToFirm(record, ctx.firmId, options)) {
    throw AppError.notFound('Resource not found');
  }
}

/**
 * Strictly allowlists public fields from a `shared_clients` document, omitting
 * all private firm metadata, overrides, PAN/GSTIN, and link graphs.
 */
export function toSharedClientPublicDto(record: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const field of SHARED_CLIENT_PUBLIC_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(record, field) && record[field] !== undefined) {
      output[field] = record[field];
    }
  }
  return output;
}

/**
 * Builds the authoritative MongoDB visibility filter for `shared_cases`
 * (`TEN-005`, `TEN-006`, `CASE-04`). Preserves Hold `H-05` fail-closed default
 * for `PlatformContext` (`allowRestrictedForPlatform: false`).
 */
export function buildSharedCaseVisibilityFilter(
  ctx: Readonly<TenantContext> | Readonly<PlatformContext>,
  mode: SharedVisibilityMode,
  options: SharedVisibilityFilterOptions = {},
): Record<string, unknown> {
  assertValidVisibilityMode(mode);

  if (isPlatformContext(ctx)) {
    const includeNonActive = options.includeNonActiveForPlatform === true;
    const statusClause = includeNonActive ? {} : { status: 'active' };
    if (mode === 'globalSearch' || options.allowRestrictedForPlatform !== true) {
      return { isRestricted: false, ...statusClause };
    }
    return statusClause;
  }

  if (options.includeNonActiveForPlatform === true || options.allowRestrictedForPlatform === true) {
    throw AppError.forbidden(
      'Platform visibility overrides are forbidden for firm callers',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (mode === 'globalSearch') {
    return { isRestricted: false, status: 'active' };
  }

  return {
    status: 'active',
    $or: [
      { isRestricted: false },
      { isRestricted: true, creatorFirmId: ctx.firmId },
      { isRestricted: true, authorizedFirmIds: ctx.firmId },
    ],
  };
}

/**
 * Builds the mandatory first-stage `$match` predicate for every
 * `case_search_aliases` query/pipeline (`docs/06` Sec. G #7 & `CASE-04`).
 */
export function buildCaseSearchAliasesFirstStageMatch(
  ctx: Readonly<TenantContext> | Readonly<PlatformContext>,
  options: AliasFirstStageMatchOptions = {},
): Record<string, unknown> {
  const mode = options.mode ?? 'firmAccessible';
  assertValidVisibilityMode(mode);
  const includeActiveStatus = options.includeActiveStatus === true;

  if (isPlatformContext(ctx)) {
    const allowRestricted = options.allowRestrictedForPlatform === true;
    const statusGuard =
      includeActiveStatus && options.includeNonActiveForPlatform !== true
        ? { status: 'active' }
        : {};
    if (mode === 'globalSearch' || !allowRestricted) {
      return { isRestricted: false, ...statusGuard };
    }
    return statusGuard;
  }

  if (options.includeNonActiveForPlatform === true || options.allowRestrictedForPlatform === true) {
    throw AppError.forbidden(
      'Platform visibility overrides are forbidden for firm callers',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const statusGuard = includeActiveStatus ? { status: 'active' } : {};
  if (mode === 'globalSearch') {
    return { isRestricted: false, ...statusGuard };
  }

  return {
    $or: [
      { isRestricted: false },
      { creatorFirmId: ctx.firmId },
      { authorizedFirmIds: ctx.firmId },
    ],
    ...statusGuard,
  };
}

/**
 * Pure visibility predicate for `shared_cases` (`TEN-005`, `TEN-006`, `CASE-04`).
 */
export function isSharedCaseVisibleToFirm(
  record: SharedCaseVisibilityRecord | null | undefined,
  firmId: string | Types.ObjectId,
  options: SharedVisibilityCheckOptions = {},
): boolean {
  if (!record || typeof record !== 'object') {
    return false;
  }

  if (options.allowNonActive !== true && record.status !== 'active') {
    return false;
  }

  if (record.isRestricted === false) {
    return true;
  }

  if (record.isRestricted === true) {
    const targetFirmHex = extractObjectIdHex(firmId);
    if (targetFirmHex === null) {
      return false;
    }

    const creatorHex = extractObjectIdHex(record.creatorFirmId);
    if (creatorHex !== null && creatorHex === targetFirmHex) {
      return true;
    }

    if (Array.isArray(record.authorizedFirmIds)) {
      return record.authorizedFirmIds.some((entry) => extractObjectIdHex(entry) === targetFirmHex);
    }

    return false;
  }

  return false;
}

/**
 * Asserts a fetched `shared_cases` document is visible to the active verified
 * `TenantContext`. Throws neutral `404 NOT_FOUND` with zero existence disclosure.
 */
export function assertSharedCaseVisible<T extends SharedCaseVisibilityRecord>(
  record: T | null | undefined,
  explicitContext?: Readonly<TenantContext>,
  options: SharedVisibilityCheckOptions = {},
): asserts record is T {
  const ctx = resolveServiceTenantContext(explicitContext);
  if (!isSharedCaseVisibleToFirm(record, ctx.firmId, options)) {
    throw AppError.notFound('Resource not found');
  }
}

function lookupEndpointCase(
  endpointCases: SharedCaseEndpointLookup,
  caseIdHex: string,
): SharedCaseVisibilityRecord | null | undefined {
  if (endpointCases instanceof Map) {
    return endpointCases.get(caseIdHex) ?? endpointCases.get(caseIdHex.toUpperCase());
  }
  const record = endpointCases as Record<string, SharedCaseVisibilityRecord | null | undefined>;
  if (Object.prototype.hasOwnProperty.call(record, caseIdHex)) {
    return record[caseIdHex];
  }
  const upperKey = caseIdHex.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(record, upperKey)) {
    return record[upperKey];
  }
  return undefined;
}

function areLinkEndpointsVisible(
  link: CaseRelatedLinkRecord | null | undefined,
  endpointCases: SharedCaseEndpointLookup,
  firmId: Types.ObjectId,
  options: SharedVisibilityCheckOptions,
): boolean {
  if (!link || typeof link !== 'object') {
    return false;
  }
  const fromHex = extractObjectIdHex(link.fromSharedCaseId);
  const toHex = extractObjectIdHex(link.toSharedCaseId);
  if (fromHex === null || toHex === null) {
    return false;
  }

  const fromCase = lookupEndpointCase(endpointCases, fromHex);
  const toCase = lookupEndpointCase(endpointCases, toHex);
  return (
    isSharedCaseVisibleToFirm(fromCase, firmId, options) &&
    isSharedCaseVisibleToFirm(toCase, firmId, options)
  );
}

/**
 * Verifies BOTH `fromSharedCaseId` and `toSharedCaseId` endpoints of a public
 * `case_related_links` row are visible to the active verified `TenantContext`
 * (`CASE-05`). Throws neutral `404 NOT_FOUND` if either endpoint is missing or
 * unauthorized.
 */
export function assertCaseRelatedLinkVisible<T extends CaseRelatedLinkRecord>(
  link: T | null | undefined,
  endpointCases: SharedCaseEndpointLookup,
  explicitContext?: Readonly<TenantContext>,
  options: SharedVisibilityCheckOptions = {},
): asserts link is T {
  const ctx = resolveServiceTenantContext(explicitContext);
  if (!areLinkEndpointsVisible(link, endpointCases, ctx.firmId, options)) {
    throw AppError.notFound('Resource not found');
  }
}

/**
 * Filters a list of `case_related_links` keeping ONLY rows where BOTH endpoint
 * shared cases are visible to the active verified `TenantContext` (`CASE-05`).
 */
export function filterVisibleCaseRelatedLinks<T extends CaseRelatedLinkRecord>(
  links: readonly T[],
  endpointCases: SharedCaseEndpointLookup,
  explicitContext?: Readonly<TenantContext>,
  options: SharedVisibilityCheckOptions = {},
): T[] {
  const ctx = resolveServiceTenantContext(explicitContext);
  return links.filter((link) => areLinkEndpointsVisible(link, endpointCases, ctx.firmId, options));
}

/**
 * Strictly allowlists public fields from a `shared_cases` document, omitting
 * `creatorFirmId`, `authorizedFirmIds`, and all private firm/project fields.
 */
export function toSharedCasePublicDto(record: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const field of SHARED_CASE_PUBLIC_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(record, field) && record[field] !== undefined) {
      output[field] = record[field];
    }
  }
  return output;
}

/**
 * Builds the read filter for `global_reference_masters` (`SDIR-01`, `RC-07`).
 * Defaults to `{ status: 'active' }` for firm pickers and rejects any
 * tenant-spoof keys (`firmId`, `firm_id`, `tenantId`, `tenant_id`).
 */
export function buildGlobalReferenceReadFilter(
  rawFilter: Record<string, unknown> = {},
  options: GlobalReferenceReadFilterOptions = {},
): Record<string, unknown> {
  if (!isPlainRecord(rawFilter)) {
    throw AppError.forbidden(
      'Global reference filter must be a plain object',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  assertNoTenantFieldMutation(rawFilter, {
    pathPrefix: 'filter',
    checkDollarRefs: true,
    message: 'Tenant scope cannot be supplied on global reference queries',
  });

  if (options.includeInactive === true) {
    const resolved = resolveSharedReadContext({
      platformRead: options.platformRead,
      includeNonActiveForPlatform: options.platformRead === true,
      context: options.context,
    });
    if (resolved.scope !== 'platform') {
      throw AppError.forbidden(
        'Inactive global reference masters require platform administrator context',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    return { ...rawFilter };
  }

  const callerKeys = Object.keys(rawFilter);
  if (callerKeys.length === 0) {
    return { status: 'active' };
  }

  if ('$or' in rawFilter || '$nor' in rawFilter || '$and' in rawFilter || 'status' in rawFilter) {
    return {
      $and: [{ status: 'active' }, { ...rawFilter }],
    };
  }

  return {
    ...rawFilter,
    status: 'active',
  };
}
