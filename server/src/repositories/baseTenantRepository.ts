import type {
  ClientSession,
  Model,
  PipelineStage,
  PopulateOptions,
  ProjectionType,
  QueryFilter,
  Types,
  UpdateQuery,
} from 'mongoose';
import mongoose from 'mongoose';

import {
  COLLECTION_REGISTRY,
  type CollectionMetadata,
  COLLECTIONS,
} from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import { toObjectId } from '@/utils/mongooseConventions.js';
import type { TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

const COLLECTION_METADATA_MAP = new Map<string, CollectionMetadata>(
  COLLECTION_REGISTRY.map((entry) => [entry.name, entry]),
);

const SOFT_DELETE_GUARD: Record<string, unknown> = { isDeleted: { $ne: true } };

/**
 * Aggregation stages that can write cross-collection, union external data,
 * traverse graphs without tenant boundaries, or expose server/cluster state.
 */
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

/**
 * Global collections that carry visibility/consent/restriction contracts
 * enforced in Sub-phase `014.3` — NEVER freely `$lookup`-able or populated
 * through `BaseTenantRepository`.
 */
const PROTECTED_SHARED_COLLECTIONS = new Set<string>([
  COLLECTIONS.SHARED_CLIENTS,
  COLLECTIONS.SHARED_CASES,
  COLLECTIONS.CASE_SEARCH_ALIASES,
]);

export interface TenantFilterOptions {
  context?: Readonly<TenantContext>;
  includeDeleted?: boolean;
  supportsSoftDelete?: boolean;
}

export interface TenantPopulateSpec {
  path: string;
  model?: string;
  collectionName?: string;
  select?: string | string[] | Record<string, 0 | 1 | boolean>;
  match?: Record<string, unknown>;
  includeDeleted?: boolean;
  supportsSoftDelete?: boolean;
  options?: Record<string, unknown>;
  populate?: TenantPopulateSpec | TenantPopulateSpec[];
}

export interface TenantQueryBaseOptions {
  context?: Readonly<TenantContext>;
  includeDeleted?: boolean;
  session?: ClientSession;
}

export interface TenantFindOneOptions<TDoc> extends TenantQueryBaseOptions {
  projection?: ProjectionType<TDoc>;
  lean?: boolean;
  populate?: TenantPopulateSpec | TenantPopulateSpec[];
}

export interface TenantFindManyOptions<TDoc> extends TenantFindOneOptions<TDoc> {
  sort?: Record<string, 1 | -1>;
  limit?: number;
  skip?: number;
}

export interface TenantWriteOptions {
  context?: Readonly<TenantContext>;
  session?: ClientSession;
}

export interface TenantUpdateOptions<TDoc> extends TenantQueryBaseOptions {
  projection?: ProjectionType<TDoc>;
  runValidators?: boolean;
  lean?: boolean;
  returnDocument?: 'before' | 'after';
}

export interface TenantSoftDeleteOptions extends TenantWriteOptions {
  deletedAt?: Date;
  archiveReason?: string | null;
  lean?: boolean;
}

export interface TenantAggregateOptions {
  context?: Readonly<TenantContext>;
  includeDeleted?: boolean;
  session?: ClientSession;
  allowedGlobalLookups?: readonly string[];
}

export interface BaseTenantRepositoryOptions {
  /**
   * Explicitly override the bound collection name check (must still match the
   * Mongoose model's actual collection name — fails closed on mismatch).
   */
  collectionName?: string;
  /**
   * Defaults to `true` (applies `{ isDeleted: { $ne: true } }` aligned with
   * `createSoftDeleteFields()`). Set `false` for append-only/immutable collections
   * that do not support soft deletion.
   */
  supportsSoftDelete?: boolean;
  /**
   * Explicit allow-list of non-protected `'global'` collections (such as
   * `global_reference_masters`) permitted in `$lookup`. Protected shared collections
   * (`shared_clients`, `shared_cases`, `case_search_aliases`) are always blocked here.
   */
  allowedGlobalLookups?: readonly string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Looks up canonical metadata from the 46-collection registry (`collections.ts`).
 */
export function getCollectionMetadata(collectionName: string): CollectionMetadata | undefined {
  return COLLECTION_METADATA_MAP.get(collectionName);
}

/**
 * Verifies a collection name exists in the 46-collection registry and is either
 * strictly `'private'` or firm-scoped conditional (`'platform'`: `audit_events`,
 * `sequence_counters`, `login_sessions`). Rejects `'global'`-only and unknown
 * collections fail-closed with `403 TENANT_ISOLATION_VIOLATION`.
 */
export function assertPrivateOrScopedCollection(collectionName: string): CollectionMetadata {
  const metadata = getCollectionMetadata(collectionName);
  if (!metadata) {
    throw AppError.forbidden(
      `Collection "${collectionName}" is not registered for tenant-scoped repository access`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (metadata.scope === 'global') {
    throw AppError.forbidden(
      `Global collection "${collectionName}" cannot be bound to BaseTenantRepository`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  return metadata;
}

function hasLogicalOrConflictKey(
  filter: Record<string, unknown>,
  applySoftDelete: boolean,
): boolean {
  if ('$or' in filter || '$nor' in filter || '$and' in filter) {
    return true;
  }
  if (applySoftDelete && 'isDeleted' in filter) {
    return true;
  }
  return false;
}

function assertCleanFilterInput(filter: Record<string, unknown>): void {
  if (!isPlainRecord(filter)) {
    throw AppError.forbidden(
      'Repository filter must be a plain object',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  assertNoTenantFieldMutation(filter, {
    pathPrefix: 'filter',
    checkDollarRefs: true,
    message: 'Tenant scope cannot be supplied in query filters',
  });
}

function assertCleanUpdateInput(update: unknown): asserts update is Record<string, unknown> {
  if (Array.isArray(update)) {
    throw AppError.forbidden(
      'Aggregation update pipelines are not permitted in BaseTenantRepository',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (!isPlainRecord(update)) {
    throw AppError.forbidden(
      'Repository update payload must be a plain object',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  assertNoTenantFieldMutation(update, {
    pathPrefix: 'update',
    checkDollarRefs: true,
    checkRenameTargets: true,
    message: 'Tenant scope cannot be modified in update payloads',
  });
}

function buildAuthoritativeScopeGuard(
  ctx: Readonly<TenantContext>,
  applySoftDelete: boolean,
): Record<string, unknown> {
  return applySoftDelete ? { firmId: ctx.firmId, ...SOFT_DELETE_GUARD } : { firmId: ctx.firmId };
}

/**
 * Sanitizes a caller filter by rejecting any attempt to specify `firmId`,
 * `firm_id`, `tenantId`, or `tenant_id` (including nested operators, dot-paths,
 * and `$expr` refs) and injecting authoritative `{ firmId: ctx.firmId }` plus
 * default soft-delete guard (`isDeleted: { $ne: true }`).
 * Uses `$and` whenever the caller filter contains top-level `$or`/`$nor`/`$and`
 * or `isDeleted` to prevent operator precedence bypass.
 */
export function buildTenantFilter<TDoc = Record<string, unknown>>(
  rawFilter: QueryFilter<TDoc> | Record<string, unknown> = {},
  options: TenantFilterOptions = {},
): Record<string, unknown> {
  const ctx = resolveServiceTenantContext(options.context);
  const filterRecord = rawFilter as Record<string, unknown>;
  assertCleanFilterInput(filterRecord);

  const supportsSoftDelete = options.supportsSoftDelete ?? true;
  const applySoftDelete = supportsSoftDelete && options.includeDeleted !== true;
  const baseGuard = buildAuthoritativeScopeGuard(ctx, applySoftDelete);
  const callerKeys = Object.keys(filterRecord);

  if (callerKeys.length === 0) {
    return baseGuard;
  }

  const clonedCaller: Record<string, unknown> = { ...filterRecord };
  if (hasLogicalOrConflictKey(clonedCaller, applySoftDelete)) {
    return {
      $and: [baseGuard, clonedCaller],
    };
  }

  return {
    ...clonedCaller,
    ...baseGuard,
  };
}

/**
 * Builds tenant-scoped Mongoose populate option(s) that unconditionally enforce
 * `match: { firmId: ctx.firmId }` (and default soft-delete guard) so `.populate()`
 * can never hydrate cross-firm documents. Global collections are rejected here
 * and must be loaded via dedicated visibility-checked helpers (`014.3`).
 */
export function buildTenantScopedPopulate(
  input: TenantPopulateSpec | TenantPopulateSpec[],
  context?: Readonly<TenantContext>,
): PopulateOptions | PopulateOptions[] {
  const ctx = resolveServiceTenantContext(context);

  const buildOne = (spec: TenantPopulateSpec): PopulateOptions => {
    if (!spec || typeof spec.path !== 'string' || spec.path.trim() === '') {
      throw AppError.validationError('Populate path must be a non-empty string');
    }

    if (spec.collectionName !== undefined) {
      assertPrivateOrScopedCollection(spec.collectionName);
    }

    const baseMatch = spec.match ?? {};
    const scopedMatch = buildTenantFilter(baseMatch, {
      context: ctx,
      includeDeleted: spec.includeDeleted,
      supportsSoftDelete: spec.supportsSoftDelete ?? true,
    });

    const populateOption: PopulateOptions = {
      path: spec.path,
      match: scopedMatch,
      ...(spec.model !== undefined ? { model: spec.model } : {}),
      ...(spec.select !== undefined ? { select: spec.select } : {}),
      ...(spec.options !== undefined ? { options: spec.options } : {}),
    };

    if (spec.populate !== undefined) {
      populateOption.populate = buildTenantScopedPopulate(spec.populate, ctx);
    }

    return populateOption;
  };

  return Array.isArray(input) ? input.map(buildOne) : buildOne(input);
}

function assertSafeLookupStage(
  lookupConfig: unknown,
  ctx: Readonly<TenantContext>,
  allowedGlobalLookups: ReadonlySet<string>,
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

  const targetMeta = getCollectionMetadata(fromCollection);
  if (!targetMeta) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: unregistered collection "${fromCollection}"`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (targetMeta.scope === 'global') {
    if (
      PROTECTED_SHARED_COLLECTIONS.has(fromCollection) ||
      !allowedGlobalLookups.has(fromCollection)
    ) {
      throw AppError.forbidden(
        `Unsafe $lookup stage: global collection "${fromCollection}" is not permitted in tenant aggregation`,
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    if (lookupConfig.pipeline !== undefined) {
      if (!Array.isArray(lookupConfig.pipeline)) {
        throw AppError.forbidden(
          'Unsafe $lookup pipeline configuration rejected',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      validateAggregationStages(lookupConfig.pipeline, ctx, allowedGlobalLookups);
    }
    return;
  }

  // Target is 'private' or firm-scoped conditional 'platform': require pipeline with
  // authoritative first-stage `$match: { firmId: <exact ctx.firmId ObjectId> }`.
  const subPipeline = lookupConfig.pipeline;
  if (!Array.isArray(subPipeline) || subPipeline.length === 0) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: private collection "${fromCollection}" requires a tenant-scoped pipeline`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const firstStage = subPipeline[0];
  if (!isPlainRecord(firstStage) || !isPlainRecord(firstStage.$match)) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: first stage for "${fromCollection}" must be $match with firmId`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const matchFirmId = firstStage.$match.firmId;
  if (
    !(matchFirmId instanceof mongoose.Types.ObjectId) ||
    matchFirmId.toHexString() !== ctx.firmIdHex
  ) {
    throw AppError.forbidden(
      `Unsafe $lookup stage: first $match stage for "${fromCollection}" must pin active firmId`,
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  // Inspect remaining keys of firstStage.$match (excluding the verified `firmId` ObjectId).
  const firstMatchRest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(firstStage.$match)) {
    if (key !== 'firmId') {
      firstMatchRest[key] = value;
    }
  }
  assertNoTenantFieldMutation(firstMatchRest, {
    pathPrefix: '$lookup.pipeline[0].$match',
    checkDollarRefs: true,
    message: 'Tenant scope cannot be tampered with inside $lookup pipeline',
  });

  // Validate all subsequent stages of the sub-pipeline recursively.
  validateAggregationStages(subPipeline.slice(1), ctx, allowedGlobalLookups);
}

function validateAggregationStages(
  stages: readonly unknown[],
  ctx: Readonly<TenantContext>,
  allowedGlobalLookups: ReadonlySet<string>,
): void {
  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i];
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
          `Aggregation stage "${operator}" is forbidden in tenant-scoped queries`,
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }

      if (operator === '$lookup') {
        assertSafeLookupStage(stage.$lookup, ctx, allowedGlobalLookups);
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
          validateAggregationStages(facetPipeline, ctx, allowedGlobalLookups);
        }
        continue;
      }

      assertNoTenantFieldMutation(stage[operator], {
        pathPrefix: `pipeline[${i}].${operator}`,
        checkDollarRefs: true,
        message: 'Tenant scope cannot be supplied inside aggregation stages',
      });
    }
  }
}

/**
 * Sanitizes an aggregation pipeline and prepends an authoritative first-stage
 * `{ $match: { firmId: ctx.firmId, ...softDeleteGuard } }` while blocking
 * cross-tenant/write stages and unscoped `$lookup` operations.
 */
export function buildTenantAggregationPipeline(
  pipeline: readonly PipelineStage[],
  ctx: Readonly<TenantContext>,
  options: {
    includeDeleted?: boolean;
    supportsSoftDelete?: boolean;
    allowedGlobalLookups?: readonly string[];
  } = {},
): PipelineStage[] {
  if (!Array.isArray(pipeline)) {
    throw AppError.forbidden(
      'Aggregation pipeline must be an array',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const allowedSet = new Set<string>(options.allowedGlobalLookups ?? []);
  for (const col of allowedSet) {
    if (PROTECTED_SHARED_COLLECTIONS.has(col)) {
      throw AppError.forbidden(
        `Protected shared collection "${col}" cannot be allow-listed for tenant $lookup`,
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    const meta = getCollectionMetadata(col);
    if (!meta || meta.scope !== 'global') {
      throw AppError.forbidden(
        `Only registered non-protected global collections may be listed in allowedGlobalLookups`,
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
  }

  validateAggregationStages(pipeline, ctx, allowedSet);

  const supportsSoftDelete = options.supportsSoftDelete ?? true;
  const applySoftDelete = supportsSoftDelete && options.includeDeleted !== true;
  const rootMatch: PipelineStage = {
    $match: buildAuthoritativeScopeGuard(ctx, applySoftDelete),
  };

  return [rootMatch, ...pipeline];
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
 * Reusable, strictly typed persistence-layer repository enforcing `firmId`
 * tenant isolation for firm-private and firm-scoped conditional Mongoose models.
 *
 * Intentionally omits any `deleteMany`, hard-delete, or unscoped `updateMany` methods.
 */
export class BaseTenantRepository<TDoc extends { firmId: Types.ObjectId }> {
  readonly model: Model<TDoc>;
  readonly collectionMetadata: CollectionMetadata;
  readonly supportsSoftDelete: boolean;
  private readonly allowedGlobalLookups: readonly string[];

  constructor(model: Model<TDoc>, options: BaseTenantRepositoryOptions = {}) {
    const modelCollectionName = model.collection?.name ?? '';
    if (!modelCollectionName) {
      throw AppError.forbidden(
        'Model collection name is required to construct BaseTenantRepository',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    if (options.collectionName !== undefined && options.collectionName !== modelCollectionName) {
      throw AppError.forbidden(
        'Repository collectionName does not match the bound Mongoose model',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }

    this.collectionMetadata = assertPrivateOrScopedCollection(modelCollectionName);
    this.model = model;
    this.supportsSoftDelete = options.supportsSoftDelete ?? true;

    const configuredGlobals = options.allowedGlobalLookups ?? [];
    for (const col of configuredGlobals) {
      if (PROTECTED_SHARED_COLLECTIONS.has(col)) {
        throw AppError.forbidden(
          `Protected shared collection "${col}" cannot be allow-listed for tenant $lookup`,
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      const meta = getCollectionMetadata(col);
      if (!meta || meta.scope !== 'global') {
        throw AppError.forbidden(
          `Collection "${col}" is not a valid global lookup collection`,
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
    }
    this.allowedGlobalLookups = [...configuredGlobals];
  }

  protected resolveContext(explicitContext?: Readonly<TenantContext>): Readonly<TenantContext> {
    return resolveServiceTenantContext(explicitContext);
  }

  buildFilter(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: Pick<TenantFilterOptions, 'context' | 'includeDeleted'> = {},
  ): Record<string, unknown> {
    return buildTenantFilter<TDoc>(filter, {
      context: options.context,
      includeDeleted: options.includeDeleted,
      supportsSoftDelete: this.supportsSoftDelete,
    });
  }

  async findById(
    id: string | Types.ObjectId,
    options: TenantFindOneOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const ctx = this.resolveContext(options.context);
    const objectId = toObjectId(id, 'id');
    const filter = this.buildFilter(
      { _id: objectId },
      { context: ctx, includeDeleted: options.includeDeleted },
    );

    let query = this.model.findOne(filter as QueryFilter<TDoc>, options.projection);
    if (options.session) {
      query = query.session(options.session);
    }
    if (options.populate) {
      query = query.populate(buildTenantScopedPopulate(options.populate, ctx));
    }
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async findByIdOrThrow(
    id: string | Types.ObjectId,
    options: TenantFindOneOptions<TDoc> = {},
  ): Promise<unknown> {
    const doc = await this.findById(id, options);
    if (!doc) {
      throw AppError.notFound('Resource not found');
    }
    return doc;
  }

  async findOne(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: TenantFindOneOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const ctx = this.resolveContext(options.context);
    const scopedFilter = this.buildFilter(filter, {
      context: ctx,
      includeDeleted: options.includeDeleted,
    });

    let query = this.model.findOne(scopedFilter as QueryFilter<TDoc>, options.projection);
    if (options.session) {
      query = query.session(options.session);
    }
    if (options.populate) {
      query = query.populate(buildTenantScopedPopulate(options.populate, ctx));
    }
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async findMany(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: TenantFindManyOptions<TDoc> = {},
  ): Promise<unknown[]> {
    const ctx = this.resolveContext(options.context);
    validatePaginationBounds(options.limit, options.skip);

    const scopedFilter = this.buildFilter(filter, {
      context: ctx,
      includeDeleted: options.includeDeleted,
    });

    let query = this.model.find(scopedFilter as QueryFilter<TDoc>, options.projection);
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
      query = query.populate(buildTenantScopedPopulate(options.populate, ctx));
    }
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async count(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: TenantQueryBaseOptions = {},
  ): Promise<number> {
    const ctx = this.resolveContext(options.context);
    const scopedFilter = this.buildFilter(filter, {
      context: ctx,
      includeDeleted: options.includeDeleted,
    });

    let query = this.model.countDocuments(scopedFilter as QueryFilter<TDoc>);
    if (options.session) {
      query = query.session(options.session);
    }
    return query.exec();
  }

  async exists(
    filter: QueryFilter<TDoc> | Record<string, unknown> = {},
    options: TenantQueryBaseOptions = {},
  ): Promise<boolean> {
    const ctx = this.resolveContext(options.context);
    const scopedFilter = this.buildFilter(filter, {
      context: ctx,
      includeDeleted: options.includeDeleted,
    });

    let query = this.model.exists(scopedFilter as QueryFilter<TDoc>);
    if (options.session) {
      query = query.session(options.session);
    }
    const found = await query.exec();
    return Boolean(found);
  }

  async create(
    payload: Omit<Partial<TDoc>, 'firmId'> & Record<string, unknown>,
    options: TenantWriteOptions = {},
  ): Promise<unknown> {
    const ctx = this.resolveContext(options.context);
    if (!isPlainRecord(payload)) {
      throw AppError.forbidden(
        'Create payload must be a plain object',
        ERROR_CODES.TENANT_ISOLATION_VIOLATION,
      );
    }
    assertNoTenantFieldMutation(payload, {
      pathPrefix: 'payload',
      message: 'Tenant scope cannot be supplied when creating records',
    });

    const stamped = {
      ...payload,
      firmId: ctx.firmId,
    };

    const createOptions = options.session ? { session: options.session } : {};
    const createWithArray = this.model.create.bind(this.model) as (
      docs: Record<string, unknown>[],
      opts?: { session?: ClientSession },
    ) => Promise<unknown[]>;
    const created = await createWithArray([stamped], createOptions);
    return created[0];
  }

  async updateById(
    id: string | Types.ObjectId,
    update: UpdateQuery<TDoc> | Record<string, unknown>,
    options: TenantUpdateOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const ctx = this.resolveContext(options.context);
    const objectId = toObjectId(id, 'id');
    assertCleanUpdateInput(update);

    const scopedFilter = this.buildFilter(
      { _id: objectId },
      { context: ctx, includeDeleted: options.includeDeleted },
    );

    const query = this.model.findOneAndUpdate(
      scopedFilter as QueryFilter<TDoc>,
      update as UpdateQuery<TDoc>,
      {
        returnDocument: options.returnDocument ?? 'after',
        runValidators: options.runValidators ?? true,
        ...(options.projection !== undefined ? { projection: options.projection } : {}),
        ...(options.session ? { session: options.session } : {}),
      },
    );
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async updateOne(
    filter: QueryFilter<TDoc> | Record<string, unknown>,
    update: UpdateQuery<TDoc> | Record<string, unknown>,
    options: TenantUpdateOptions<TDoc> = {},
  ): Promise<unknown | null> {
    const ctx = this.resolveContext(options.context);
    assertCleanUpdateInput(update);

    const scopedFilter = this.buildFilter(filter, {
      context: ctx,
      includeDeleted: options.includeDeleted,
    });

    const query = this.model.findOneAndUpdate(
      scopedFilter as QueryFilter<TDoc>,
      update as UpdateQuery<TDoc>,
      {
        returnDocument: options.returnDocument ?? 'after',
        runValidators: options.runValidators ?? true,
        ...(options.projection !== undefined ? { projection: options.projection } : {}),
        ...(options.session ? { session: options.session } : {}),
      },
    );
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async softDeleteById(
    id: string | Types.ObjectId,
    actorUserId: string | Types.ObjectId,
    options: TenantSoftDeleteOptions = {},
  ): Promise<unknown | null> {
    if (!this.supportsSoftDelete) {
      throw AppError.forbidden(
        'Soft deletion is disabled for this repository',
        ERROR_CODES.FORBIDDEN,
      );
    }

    const ctx = this.resolveContext(options.context);
    const objectId = toObjectId(id, 'id');
    const deletedById = toObjectId(actorUserId, 'actorUserId');

    const scopedFilter = this.buildFilter(
      { _id: objectId },
      { context: ctx, includeDeleted: false },
    );

    const updateDoc: Record<string, unknown> = {
      $set: {
        isDeleted: true,
        deletedAt: options.deletedAt ?? new Date(),
        deletedBy: deletedById,
        ...(options.archiveReason !== undefined ? { archiveReason: options.archiveReason } : {}),
      },
    };

    const query = this.model.findOneAndUpdate(
      scopedFilter as QueryFilter<TDoc>,
      updateDoc as UpdateQuery<TDoc>,
      {
        returnDocument: 'after',
        runValidators: true,
        ...(options.session ? { session: options.session } : {}),
      },
    );
    if (options.lean ?? true) {
      return query.lean().exec();
    }
    return query.exec();
  }

  async aggregate<TResult = unknown>(
    pipeline: readonly PipelineStage[],
    options: TenantAggregateOptions = {},
  ): Promise<TResult[]> {
    const ctx = this.resolveContext(options.context);
    const allowedGlobals = options.allowedGlobalLookups ?? this.allowedGlobalLookups;

    const guardedPipeline = buildTenantAggregationPipeline(pipeline, ctx, {
      includeDeleted: options.includeDeleted,
      supportsSoftDelete: this.supportsSoftDelete,
      allowedGlobalLookups: allowedGlobals,
    });

    const aggregation = this.model.aggregate<TResult>(guardedPipeline);
    if (options.session) {
      aggregation.session(options.session);
    }
    return aggregation.exec();
  }
}

/**
 * Factory helper for constructing a `BaseTenantRepository<TDoc>`.
 */
export function createTenantRepository<TDoc extends { firmId: Types.ObjectId }>(
  model: Model<TDoc>,
  options?: BaseTenantRepositoryOptions,
): BaseTenantRepository<TDoc> {
  return new BaseTenantRepository<TDoc>(model, options);
}
