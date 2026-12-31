import type { PipelineStage, Types } from 'mongoose';

import { type UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { ProjectAssignmentModel } from '@/models/access/projectAssignment.model.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

export interface AllFirmProjectsScope {
  readonly scope: 'allFirmProjects';
  readonly firmId: Types.ObjectId;
  readonly actorId: Types.ObjectId;
  readonly userType: 'firmAdmin';
}

export interface AssignedOnlyProjectScope {
  readonly scope: 'assignedOnly';
  readonly firmId: Types.ObjectId;
  readonly actorId: Types.ObjectId;
  readonly userType: Exclude<UserType, 'firmAdmin'>;
  readonly allowedProjectIds: readonly Types.ObjectId[];
  readonly allowedProjectIdStrings: readonly string[];
}

export type AssignedProjectScope =
  Readonly<AllFirmProjectsScope> | Readonly<AssignedOnlyProjectScope>;

/**
 * Injectable live-assignment lookup port for `project_assignments` (`AUTH-05`, `TEN-007`).
 * Always scoped strictly to verified server `firmId` and `actorId`.
 */
export interface ProjectScopeLookupPort {
  listActiveProjectIdsForUser(firmId: string, userId: string): Promise<readonly string[]>;
}

export interface AssertProjectInScopeOptions {
  notFoundBehavior?: 'notFound' | 'forbidden';
}

export interface ProjectScopedFilterOptions {
  projectField?: string;
  includeNullProject?: boolean;
}

export interface ResolveScopedProjectFilterIdsOptions extends AssertProjectInScopeOptions {
  rejectOutOfScope?: boolean;
}

export interface FilterRecordsByProjectScopeOptions {
  includeNullProject?: boolean;
}

const SAFE_FIELD_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function normalizeProjectIdHex(value: string | Types.ObjectId | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return isValidObjectIdHex(trimmed) ? trimmed.toLowerCase() : null;
  }
  if (typeof value === 'object' && typeof value.toHexString === 'function') {
    return value.toHexString().toLowerCase();
  }
  return null;
}

function validateProjectFieldName(projectField: string): string {
  if (
    !SAFE_FIELD_NAME_PATTERN.test(projectField) ||
    projectField.startsWith('.') ||
    projectField.endsWith('.') ||
    projectField.includes('..')
  ) {
    throw AppError.validationError('Invalid projectField name for project scoping');
  }
  return projectField;
}

function filterHasOperatorOrFieldConflict(
  filter: Record<string, unknown>,
  projectField: string,
): boolean {
  for (const key of Object.keys(filter)) {
    if (key === '$or' || key === '$nor' || key === '$and') {
      return true;
    }
    if (key === projectField || key.startsWith(`${projectField}.`)) {
      return true;
    }
  }
  return false;
}

/**
 * Default live Mongoose lookup querying active `project_assignments`
 * (`unassignedAt: null`) strictly scoped to `firmId` and `userId`.
 */
export function createMongooseProjectScopeLookup(): ProjectScopeLookupPort {
  return {
    async listActiveProjectIdsForUser(firmId, userId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) {
        return [];
      }
      const rows = await ProjectAssignmentModel.find({
        firmId: toObjectId(firmId, 'firmId'),
        userId: toObjectId(userId, 'userId'),
        unassignedAt: null,
      })
        .select({ projectId: 1 })
        .lean()
        .exec();

      const unique = new Set<string>();
      for (const row of rows) {
        const hex = normalizeProjectIdHex(row.projectId);
        if (hex) {
          unique.add(hex);
        }
      }
      return [...unique];
    },
  };
}

const defaultProjectScopeLookup = createMongooseProjectScopeLookup();

/**
 * Resolves the authoritative, immutable `AssignedProjectScope` strictly from
 * verified server `TenantContext` (`docs/04` Sec. C Step 7, `AUTH-05`, `TEN-007`).
 * - Rejects missing context, `PlatformContext`, or mismatched `firmId` (`403 TENANT_ISOLATION_VIOLATION`).
 * - `firmAdmin` receives `allFirmProjects` without hitting `project_assignments`.
 * - `user` / `staff` receive `assignedOnly` populated from live active assignments.
 */
export async function resolveAssignedProjectScope(
  lookup: ProjectScopeLookupPort = defaultProjectScopeLookup,
  explicitContext?: Readonly<TenantContext>,
): Promise<AssignedProjectScope> {
  const ctx = resolveServiceTenantContext(explicitContext);

  if (ctx.userType === 'firmAdmin') {
    return Object.freeze({
      scope: 'allFirmProjects' as const,
      firmId: ctx.firmId,
      actorId: ctx.actorId,
      userType: 'firmAdmin' as const,
    });
  }

  const rawIds = await lookup.listActiveProjectIdsForUser(ctx.firmIdHex, ctx.actorIdHex);
  const uniqueStrings = new Set<string>();
  const objectIds: Types.ObjectId[] = [];

  for (const rawId of rawIds) {
    const normalized = normalizeProjectIdHex(rawId);
    if (!normalized || uniqueStrings.has(normalized)) {
      continue;
    }
    uniqueStrings.add(normalized);
    objectIds.push(toObjectId(normalized, 'projectId'));
  }

  return Object.freeze({
    scope: 'assignedOnly' as const,
    firmId: ctx.firmId,
    actorId: ctx.actorId,
    userType: ctx.userType,
    allowedProjectIds: Object.freeze(objectIds),
    allowedProjectIdStrings: Object.freeze([...uniqueStrings]),
  });
}

/**
 * Checks whether a candidate `projectId` is permitted inside `scope`.
 * Always returns `false` for missing or malformed IDs.
 */
export function isProjectIdInScope(
  scope: AssignedProjectScope,
  projectId: string | Types.ObjectId | null | undefined,
): boolean {
  const normalized = normalizeProjectIdHex(projectId);
  if (!normalized) {
    return false;
  }
  if (scope.scope === 'allFirmProjects') {
    return true;
  }
  return scope.allowedProjectIdStrings.includes(normalized);
}

/**
 * Asserts a target `projectId` falls inside `scope`.
 * Defaults to neutral `404 NOT_FOUND` to prevent unassigned project existence
 * side-channels (`TEN-007`). Pass `{ notFoundBehavior: 'forbidden' }` for `403`.
 */
export function assertProjectInScope(
  scope: AssignedProjectScope,
  projectId: string | Types.ObjectId | null | undefined,
  options: AssertProjectInScopeOptions = {},
): void {
  if (isProjectIdInScope(scope, projectId)) {
    return;
  }
  if (options.notFoundBehavior === 'forbidden') {
    throw AppError.forbidden('You are not assigned to this project');
  }
  throw AppError.notFound('Resource not found');
}

/**
 * Builds a fail-closed MongoDB filter constrained by `AssignedProjectScope`.
 * - Rejects spoofed tenant keys (`firmId`/`firm_id`/`tenantId`/`tenant_id`) with `403`.
 * - Defaults `projectField` to `'projectId'` (pass `'_id'` for `projects` queries).
 * - Defaults `includeNullProject` to `false` (fail-closed).
 * - Uses root `$and` whenever caller filter has `$or`, `$nor`, `$and`, already
 *   specifies `[projectField]`, or `includeNullProject` is `true` so callers can
 *   never bypass project scope through operator precedence.
 */
export function buildProjectScopedFilter(
  scope: AssignedProjectScope,
  rawFilter: Record<string, unknown> = {},
  options: ProjectScopedFilterOptions = {},
): Record<string, unknown> {
  if (!isPlainRecord(rawFilter)) {
    throw AppError.forbidden(
      'Project-scoped query filter must be a plain object',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  assertNoTenantFieldMutation(rawFilter, {
    pathPrefix: 'filter',
    checkDollarRefs: true,
    message: 'Tenant scope cannot be supplied in query filters',
  });

  const projectField = validateProjectFieldName(options.projectField ?? 'projectId');
  const includeNullProject = options.includeNullProject ?? false;

  if (scope.scope === 'allFirmProjects') {
    return { ...rawFilter };
  }

  const inClause: Record<string, unknown> = {
    [projectField]: { $in: [...scope.allowedProjectIds] },
  };
  const scopePredicate: Record<string, unknown> = includeNullProject
    ? { $or: [inClause, { [projectField]: null }] }
    : inClause;

  const callerKeys = Object.keys(rawFilter);
  if (callerKeys.length === 0) {
    return scopePredicate;
  }

  const clonedCaller = { ...rawFilter };
  if (includeNullProject || filterHasOperatorOrFieldConflict(clonedCaller, projectField)) {
    return {
      $and: [scopePredicate, clonedCaller],
    };
  }

  return {
    ...clonedCaller,
    ...scopePredicate,
  };
}

/**
 * Prepends `{ $match: scopePredicate }` as stage `[0]` for `assignedOnly`
 * scopes. Designed to pass straight into `BaseTenantRepository.aggregate(...)`,
 * which prepends `{ $match: { firmId } }` ahead of it so every `$group`,
 * `$count`, `$sort`, `$limit`, or `$project` runs strictly on assigned matters.
 */
export function prependProjectScopedAggregationMatch(
  scope: AssignedProjectScope,
  pipeline: readonly PipelineStage[],
  options: ProjectScopedFilterOptions = {},
): PipelineStage[] {
  if (scope.scope === 'allFirmProjects') {
    return [...pipeline];
  }
  const scopePredicate = buildProjectScopedFilter(scope, {}, options);
  return [{ $match: scopePredicate }, ...pipeline];
}

/**
 * Resolves optional caller-supplied `projectId` / `projectIds[]` filters for
 * search, report, and export endpoints against `AssignedProjectScope`.
 * - `allFirmProjects`: returns `null` when omitted (all firm projects), or the
 *   validated deduplicated list when supplied.
 * - `assignedOnly`: returns `allowedProjectIdStrings` when omitted; otherwise
 *   strictly intersects (or throws neutral `404`/`403` when `rejectOutOfScope: true`).
 */
export function resolveScopedProjectFilterIds(
  scope: AssignedProjectScope,
  requestedProjectIds?: readonly (string | Types.ObjectId)[] | string | Types.ObjectId | null,
  options: ResolveScopedProjectFilterIdsOptions = {},
): readonly string[] | null {
  if (requestedProjectIds === undefined || requestedProjectIds === null) {
    return scope.scope === 'allFirmProjects' ? null : scope.allowedProjectIdStrings;
  }

  const rawList = Array.isArray(requestedProjectIds) ? requestedProjectIds : [requestedProjectIds];
  const uniqueNormalized = new Set<string>();

  for (const candidate of rawList) {
    const normalized = normalizeProjectIdHex(candidate);
    if (!normalized) {
      throw AppError.validationError(
        'Invalid projectId filter: expected 24-character hex ObjectId',
      );
    }
    uniqueNormalized.add(normalized);
  }

  const normalizedList = [...uniqueNormalized];
  if (scope.scope === 'allFirmProjects') {
    return Object.freeze(normalizedList);
  }

  if (options.rejectOutOfScope === true) {
    for (const id of normalizedList) {
      assertProjectInScope(scope, id, { notFoundBehavior: options.notFoundBehavior });
    }
    return Object.freeze(normalizedList);
  }

  return Object.freeze(normalizedList.filter((id) => scope.allowedProjectIdStrings.includes(id)));
}

/**
 * Pure defense-in-depth post-filter for search results, timelines, and reports
 * ensuring zero unassigned project rows ever reach callers (`TEN-007`).
 */
export function filterRecordsByProjectScope<T>(
  records: readonly T[],
  scope: AssignedProjectScope,
  getProjectId: (record: T) => string | Types.ObjectId | null | undefined,
  options: FilterRecordsByProjectScopeOptions = {},
): T[] {
  if (scope.scope === 'allFirmProjects') {
    return [...records];
  }
  const includeNullProject = options.includeNullProject ?? false;
  return records.filter((record) => {
    const projectId = getProjectId(record);
    if (projectId === null || projectId === undefined) {
      return includeNullProject;
    }
    return isProjectIdInScope(scope, projectId);
  });
}

/**
 * Pure defense-in-depth post-filter for PDF/Excel export rows ensuring zero
 * unassigned project rows ever leak into exported artifacts (`TEN-007`).
 */
export function filterExportRowsByProjectScope<T extends Record<string, unknown>>(
  rows: readonly T[],
  scope: AssignedProjectScope,
  projectIdField = 'projectId',
  options: FilterRecordsByProjectScopeOptions = {},
): T[] {
  validateProjectFieldName(projectIdField);
  return filterRecordsByProjectScope(
    rows,
    scope,
    (row) => row[projectIdField] as string | Types.ObjectId | null | undefined,
    options,
  );
}
