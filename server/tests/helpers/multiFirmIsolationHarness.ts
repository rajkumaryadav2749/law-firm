import express, { type Express } from 'express';
import { type Model, type PipelineStage, type PopulateOptions, Types } from 'mongoose';

import { createLogger } from '@/config/logger.js';
import { InProcessJobQueue } from '@/config/queue.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { type AccountStatus, type FirmStatus, type UserType } from '@/constants/enums.js';
import {
  createTenantJobHandler,
  enqueueTenantJob,
  type TenantJobIdentityVerifier,
  type TenantJobPayloadWrapper,
} from '@/jobs/tenantJobContext.js';
import { requireFirmAuth, requirePlatformAdminAuth } from '@/middlewares/authenticate.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import {
  requireFirmTenantContext,
  requirePlatformAdminContext,
} from '@/middlewares/tenantContext.js';
import {
  type BaseTenantRepository,
  createTenantRepository,
} from '@/repositories/baseTenantRepository.js';
import {
  createSharedDirectoryGlobalRefVerifier,
  createSharedDirectoryRepository,
  type SharedDirectoryRepository,
} from '@/repositories/sharedDirectoryRepository.js';
import { type JwtConfig, signFirmAccessToken, signPlatformAccessToken } from '@/utils/jwt.js';
import {
  filterVisibleCaseRelatedLinks,
  type SharedCaseVisibilityRecord,
  type SharedVisibilityMode,
} from '@/utils/sharedDirectoryGuard.js';
import {
  buildPlatformContextFromAuth,
  buildTenantContextFromAuth,
  type PlatformContext,
  requireTenantContext,
  type TenantContext,
} from '@/utils/tenantContext.js';
import { assertSameFirmReferences, type ReferenceCheck } from '@/utils/tenantScope.js';

export const TEST_JWT_CONFIG: JwtConfig = {
  firmAccessSecret: '1'.repeat(64),
  firmRefreshSecret: '2'.repeat(64),
  platformAccessSecret: '3'.repeat(64),
  platformRefreshSecret: '4'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

export const HARNESS_IDS = {
  firms: {
    A: '65f100000000000000000001',
    B: '65f100000000000000000002',
    C: '65f100000000000000000003',
  },
  users: {
    A: '65f100000000000000000101',
    B: '65f100000000000000000102',
    C: '65f100000000000000000103',
    superAdmin: '65f100000000000000000901',
  },
  roleTemplateId: '65f100000000000000000010',
  sessionId: '65f100000000000000000777',
  nonexistentId: '65f10000000000000000ffff',
  private: {
    firmA: {
      project: '65f1000000000000000a0001',
      projectDeleted: '65f1000000000000000a0002',
      projectWithCrossFirmRef: '65f1000000000000000a0003',
      clientProfile: '65f1000000000000000a0011',
      counselProfile: '65f1000000000000000a0021',
      invoice: '65f1000000000000000a0031',
      clientPayment: '65f1000000000000000a0041',
      counselPayment: '65f1000000000000000a0051',
      document: '65f1000000000000000a0061',
      journalEntry: '65f1000000000000000a0071',
    },
    firmB: {
      project: '65f1000000000000000b0001',
      clientProfile: '65f1000000000000000b0011',
      counselProfile: '65f1000000000000000b0021',
      invoice: '65f1000000000000000b0031',
      clientPayment: '65f1000000000000000b0041',
      counselPayment: '65f1000000000000000b0051',
      document: '65f1000000000000000b0061',
      journalEntry: '65f1000000000000000b0071',
    },
    firmC: {
      project: '65f1000000000000000c0001',
      clientProfile: '65f1000000000000000c0011',
    },
  },
  shared: {
    clientPublicA: '65f1000000000000000d0001',
    clientPrivateA: '65f1000000000000000d0002',
    clientPrivateB: '65f1000000000000000d0003',
    casePublicA: '65f1000000000000000e0001',
    casePublicB: '65f1000000000000000e0002',
    caseRestrictedA: '65f1000000000000000e0003',
    aliasPublicA: '65f1000000000000000e1001',
    aliasRestrictedA: '65f1000000000000000e1002',
    aliasRestrictedCnrA: '65f1000000000000000e1003',
    linkPublicToPublic: '65f1000000000000000e2001',
    linkPublicToRestricted: '65f1000000000000000e2002',
    forumActive: '65f1000000000000000f0001',
    forumInactive: '65f1000000000000000f0002',
  },
} as const;

export interface HarnessDoc extends Record<string, unknown> {
  _id: Types.ObjectId;
}

export interface PrivateHarnessDoc extends HarnessDoc {
  firmId: Types.ObjectId;
  isDeleted?: boolean;
  deletedAt?: Date | null;
  deletedBy?: Types.ObjectId | null;
  archiveReason?: string | null;
}

export interface MutableFirmState {
  id: string;
  firmCode: string;
  status: FirmStatus;
}

export interface MutableUserState {
  id: string;
  firmId: string;
  userType: UserType;
  roleTemplateId: string;
  status: AccountStatus;
  authzVersion: number;
}

export interface ExportArtifactRecord {
  jobId: string;
  firmId: string;
  actorUserId: string;
  reportType: string;
  invoiceCount: number;
  invoiceIds: string[];
  projectIds: string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function cloneValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Types.ObjectId) {
    return new Types.ObjectId(value.toHexString());
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item));
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneValue(v);
    }
    return out;
  }
  return value;
}

function cloneDoc<T extends Record<string, unknown>>(doc: T): T {
  return cloneValue(doc) as T;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a instanceof Types.ObjectId && b instanceof Types.ObjectId) {
    return a.equals(b);
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  return a === b;
}

function collectValuesAtPath(
  current: unknown,
  segments: readonly string[],
  index: number,
): unknown[] {
  if (index >= segments.length) {
    return [current];
  }
  if (Array.isArray(current)) {
    const results: unknown[] = [];
    for (const item of current) {
      results.push(...collectValuesAtPath(item, segments, index));
    }
    return results;
  }
  if (!isPlainRecord(current)) {
    return [];
  }
  const segment = segments[index]!;
  if (!(segment in current)) {
    return [undefined];
  }
  return collectValuesAtPath(current[segment], segments, index + 1);
}

function matchesCondition(actuals: readonly unknown[], expected: unknown): boolean {
  if (isPlainRecord(expected)) {
    const keys = Object.keys(expected);
    const hasOps = keys.some((k) => k.startsWith('$'));
    if (hasOps) {
      for (const [op, operand] of Object.entries(expected)) {
        switch (op) {
          case '$ne':
            if (actuals.some((a) => valuesEqual(a, operand))) {
              return false;
            }
            break;
          case '$eq':
            if (!actuals.some((a) => valuesEqual(a, operand))) {
              return false;
            }
            break;
          case '$in':
            if (
              !Array.isArray(operand) ||
              !actuals.some((a) => operand.some((opt) => valuesEqual(a, opt)))
            ) {
              return false;
            }
            break;
          case '$nin':
            if (
              !Array.isArray(operand) ||
              actuals.some((a) => operand.some((opt) => valuesEqual(a, opt)))
            ) {
              return false;
            }
            break;
          case '$exists': {
            const exists = actuals.some((a) => a !== undefined);
            if (exists !== Boolean(operand)) {
              return false;
            }
            break;
          }
          case '$not':
            if (matchesCondition(actuals, operand)) {
              return false;
            }
            break;
          default:
            return false;
        }
      }
      return true;
    }
  }

  for (const actual of actuals) {
    if (Array.isArray(actual)) {
      if (actual.some((elem) => valuesEqual(elem, expected))) {
        return true;
      }
    } else if (valuesEqual(actual, expected)) {
      return true;
    }
  }
  return false;
}

export function matchesMongoFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown>,
): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(value)) {
        return false;
      }
      if (!value.every((sub) => isPlainRecord(sub) && matchesMongoFilter(doc, sub))) {
        return false;
      }
      continue;
    }
    if (key === '$or') {
      if (!Array.isArray(value)) {
        return false;
      }
      if (!value.some((sub) => isPlainRecord(sub) && matchesMongoFilter(doc, sub))) {
        return false;
      }
      continue;
    }
    if (key === '$nor') {
      if (!Array.isArray(value)) {
        return false;
      }
      if (value.some((sub) => isPlainRecord(sub) && matchesMongoFilter(doc, sub))) {
        return false;
      }
      continue;
    }
    const segments = key.split('.');
    const actuals = collectValuesAtPath(doc, segments, 0);
    const expanded = actuals.flatMap((v) => (Array.isArray(v) ? v : [v]));
    const candidates = expanded.length > 0 ? expanded : [undefined];
    if (!matchesCondition(candidates, value)) {
      return false;
    }
  }
  return true;
}

function applyProjection(
  doc: Record<string, unknown>,
  projection?: unknown,
): Record<string, unknown> {
  if (projection === undefined || projection === null) {
    return cloneDoc(doc);
  }
  const spec: Record<string, 0 | 1> = {};
  if (typeof projection === 'string') {
    for (const token of projection.trim().split(/\s+/).filter(Boolean)) {
      if (token.startsWith('-')) {
        spec[token.slice(1)] = 0;
      } else {
        spec[token.startsWith('+') ? token.slice(1) : token] = 1;
      }
    }
  } else if (Array.isArray(projection)) {
    for (const item of projection) {
      if (typeof item === 'string' && item.trim()) {
        const trimmed = item.trim();
        if (trimmed.startsWith('-')) {
          spec[trimmed.slice(1)] = 0;
        } else {
          spec[trimmed.startsWith('+') ? trimmed.slice(1) : trimmed] = 1;
        }
      }
    }
  } else if (isPlainRecord(projection)) {
    for (const [k, v] of Object.entries(projection)) {
      if (v === 1 || v === true) spec[k] = 1;
      else if (v === 0 || v === false) spec[k] = 0;
    }
  } else {
    return cloneDoc(doc);
  }

  const keys = Object.keys(spec);
  if (keys.length === 0) {
    return cloneDoc(doc);
  }
  const hasInclusion = Object.entries(spec).some(([k, v]) => k !== '_id' && v === 1);
  if (hasInclusion) {
    const out: Record<string, unknown> = {};
    if (spec._id !== 0 && '_id' in doc) {
      out._id = cloneValue(doc._id);
    }
    for (const [k, v] of Object.entries(spec)) {
      if (v === 1 && k in doc) {
        out[k] = cloneValue(doc[k]);
      }
    }
    return out;
  }

  const out = cloneDoc(doc);
  for (const [k, v] of Object.entries(spec)) {
    if (v === 0) {
      delete out[k];
    }
  }
  return out;
}

function applySort(
  docs: Array<Record<string, unknown>>,
  sortSpec?: Record<string, 1 | -1>,
): Array<Record<string, unknown>> {
  if (!sortSpec) {
    return docs;
  }
  const entries = Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const av = a[field];
      const bv = b[field];
      if (av === bv) continue;
      const as = av instanceof Types.ObjectId ? av.toHexString() : String(av ?? '');
      const bs = bv instanceof Types.ObjectId ? bv.toHexString() : String(bv ?? '');
      if (as < bs) return -1 * dir;
      if (as > bs) return 1 * dir;
    }
    return 0;
  });
}

function applyUpdateDoc(
  doc: Record<string, unknown>,
  update: Record<string, unknown>,
): Record<string, unknown> {
  const next = cloneDoc(doc);
  if (isPlainRecord(update.$set)) {
    for (const [k, v] of Object.entries(update.$set)) {
      next[k] = cloneValue(v);
    }
  }
  if (isPlainRecord(update.$unset)) {
    for (const k of Object.keys(update.$unset)) {
      delete next[k];
    }
  }
  if (isPlainRecord(update.$inc)) {
    for (const [k, delta] of Object.entries(update.$inc)) {
      if (typeof delta === 'number') {
        const current = typeof next[k] === 'number' ? (next[k] as number) : 0;
        next[k] = current + delta;
      }
    }
  }
  for (const [k, v] of Object.entries(update)) {
    if (!k.startsWith('$')) {
      next[k] = cloneValue(v);
    }
  }
  return next;
}

function executeAggregate(
  sourceDocs: Array<Record<string, unknown>>,
  pipeline: readonly PipelineStage[],
  allStores: ReadonlyMap<string, Array<Record<string, unknown>>>,
): Array<Record<string, unknown>> {
  let rows = sourceDocs.map((d) => cloneDoc(d));

  for (const rawStage of pipeline) {
    const stage = rawStage as unknown as Record<string, unknown>;
    if ('$match' in stage && isPlainRecord(stage.$match)) {
      rows = rows.filter((row) => matchesMongoFilter(row, stage.$match as Record<string, unknown>));
      continue;
    }
    if ('$sort' in stage && isPlainRecord(stage.$sort)) {
      rows = applySort(rows, stage.$sort as Record<string, 1 | -1>);
      continue;
    }
    if ('$skip' in stage && typeof stage.$skip === 'number') {
      rows = rows.slice(stage.$skip);
      continue;
    }
    if ('$limit' in stage && typeof stage.$limit === 'number') {
      rows = rows.slice(0, stage.$limit);
      continue;
    }
    if ('$count' in stage && typeof stage.$count === 'string') {
      rows = rows.length === 0 ? [] : [{ [stage.$count]: rows.length }];
      continue;
    }
    if ('$project' in stage && isPlainRecord(stage.$project)) {
      const spec = stage.$project;
      rows = rows.map((row) => {
        const projected = applyProjection(row, spec);
        for (const [k, v] of Object.entries(spec)) {
          if (typeof v === 'string' && v.startsWith('$')) {
            projected[k] = cloneValue(row[v.slice(1)]);
          }
        }
        return projected;
      });
      continue;
    }
    if ('$group' in stage && isPlainRecord(stage.$group)) {
      const groupSpec = stage.$group;
      const groups = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const rawGroupId = groupSpec._id;
        const resolvedId =
          typeof rawGroupId === 'string' && rawGroupId.startsWith('$')
            ? row[rawGroupId.slice(1)]
            : rawGroupId;
        const groupKey =
          resolvedId instanceof Types.ObjectId ? resolvedId.toHexString() : String(resolvedId);
        let acc = groups.get(groupKey);
        if (!acc) {
          acc = { _id: cloneValue(resolvedId) };
          for (const field of Object.keys(groupSpec)) {
            if (field !== '_id') acc[field] = 0;
          }
          groups.set(groupKey, acc);
        }
        for (const [field, expr] of Object.entries(groupSpec)) {
          if (field === '_id' || !isPlainRecord(expr)) continue;
          if ('$sum' in expr) {
            const sumExpr = expr.$sum;
            const prev = typeof acc[field] === 'number' ? (acc[field] as number) : 0;
            if (typeof sumExpr === 'number') {
              acc[field] = prev + sumExpr;
            } else if (typeof sumExpr === 'string' && sumExpr.startsWith('$')) {
              const v = row[sumExpr.slice(1)];
              acc[field] = prev + (typeof v === 'number' ? v : 0);
            }
          }
        }
      }
      rows = [...groups.values()];
      continue;
    }
    if ('$lookup' in stage && isPlainRecord(stage.$lookup)) {
      const lookup = stage.$lookup;
      const targetName = String(lookup.from ?? '');
      const asField = String(lookup.as ?? 'joined');
      const targetRows = allStores.get(targetName) ?? [];
      rows = rows.map((row) => {
        let joined: Array<Record<string, unknown>>;
        if (Array.isArray(lookup.pipeline)) {
          joined = executeAggregate(targetRows, lookup.pipeline as PipelineStage[], allStores);
        } else {
          const localVal = row[String(lookup.localField ?? '')];
          const foreignField = String(lookup.foreignField ?? '_id');
          joined = targetRows
            .filter((t) => valuesEqual(t[foreignField], localVal))
            .map((t) => cloneDoc(t));
        }
        return { ...row, [asField]: joined };
      });
    }
  }

  return rows;
}

function applyPopulate(
  doc: Record<string, unknown>,
  populateSpec: PopulateOptions | PopulateOptions[],
  allStores: ReadonlyMap<string, Array<Record<string, unknown>>>,
): Record<string, unknown> {
  const specs = Array.isArray(populateSpec) ? populateSpec : [populateSpec];
  const out = cloneDoc(doc);

  for (const spec of specs) {
    const path = spec.path;
    const rawRef = out[path];
    if (!rawRef) {
      continue;
    }
    const targetCollection = typeof spec.model === 'string' ? spec.model : path;
    const targetDocs = allStores.get(targetCollection) ?? [];
    const matchObj = isPlainRecord(spec.match) ? spec.match : {};
    const found = targetDocs.find(
      (candidate) => valuesEqual(candidate._id, rawRef) && matchesMongoFilter(candidate, matchObj),
    );
    out[path] = found ? applyProjection(found, spec.select) : null;
  }

  return out;
}

export function createInMemoryModel<TDoc extends HarnessDoc = HarnessDoc>(
  collectionName: string,
  allStores: Map<string, Array<Record<string, unknown>>>,
): { model: Model<TDoc>; store: Array<Record<string, unknown>> } {
  const existing = allStores.get(collectionName) ?? [];
  allStores.set(collectionName, existing);

  const buildQuery = (
    executor: (state: {
      sort?: Record<string, 1 | -1>;
      skip?: number;
      limit?: number;
      populate?: PopulateOptions | PopulateOptions[];
    }) => unknown,
  ) => {
    const state: {
      sort?: Record<string, 1 | -1>;
      skip?: number;
      limit?: number;
      populate?: PopulateOptions | PopulateOptions[];
    } = {};
    const chain = {
      session: () => chain,
      sort: (spec: Record<string, 1 | -1>) => {
        state.sort = spec;
        return chain;
      },
      skip: (n: number) => {
        state.skip = n;
        return chain;
      },
      limit: (n: number) => {
        state.limit = n;
        return chain;
      },
      populate: (spec: PopulateOptions | PopulateOptions[]) => {
        state.populate = spec;
        return chain;
      },
      lean: () => chain,
      exec: async () => executor(state),
    };
    return chain;
  };

  const model = {
    collection: { name: collectionName },
    findOne: (filter: Record<string, unknown>, projection?: unknown) =>
      buildQuery((state) => {
        const hit = existing.find((d) => matchesMongoFilter(d, filter));
        if (!hit) return null;
        const hydrated = state.populate ? applyPopulate(hit, state.populate, allStores) : hit;
        return applyProjection(hydrated, projection);
      }),
    find: (filter: Record<string, unknown>, projection?: unknown) =>
      buildQuery((state) => {
        let hits = existing.filter((d) => matchesMongoFilter(d, filter));
        hits = applySort(hits, state.sort);
        if (state.skip !== undefined) hits = hits.slice(state.skip);
        if (state.limit !== undefined) hits = hits.slice(0, state.limit);
        return hits.map((hit) => {
          const hydrated = state.populate ? applyPopulate(hit, state.populate, allStores) : hit;
          return applyProjection(hydrated, projection);
        });
      }),
    countDocuments: (filter: Record<string, unknown>) =>
      buildQuery(() => existing.filter((d) => matchesMongoFilter(d, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      buildQuery(() => {
        const hit = existing.find((d) => matchesMongoFilter(d, filter));
        return hit ? { _id: cloneValue(hit._id) } : null;
      }),
    create: async (docs: Array<Record<string, unknown>>) => {
      const created: Array<Record<string, unknown>> = [];
      for (const input of docs) {
        const stored: Record<string, unknown> = {
          _id: input._id instanceof Types.ObjectId ? input._id : new Types.ObjectId(),
          ...cloneDoc(input),
        };
        existing.push(stored);
        created.push(cloneDoc(stored));
      }
      return created;
    },
    findOneAndUpdate: (filter: Record<string, unknown>, update: Record<string, unknown>) =>
      buildQuery(() => {
        const idx = existing.findIndex((d) => matchesMongoFilter(d, filter));
        if (idx === -1) return null;
        const updated = applyUpdateDoc(existing[idx]!, update);
        existing[idx] = updated;
        return cloneDoc(updated);
      }),
    aggregate: (pipeline: PipelineStage[]) =>
      buildQuery(() => executeAggregate(existing, pipeline, allStores)),
  } as unknown as Model<TDoc>;

  return { model, store: existing };
}

export interface MultiFirmIsolationHarness {
  readonly app: Express;
  readonly queue: InProcessJobQueue;
  readonly stores: Map<string, Array<Record<string, unknown>>>;
  readonly tokens: {
    readonly firmA: string;
    readonly firmB: string;
    readonly firmC: string;
    readonly platformAdmin: string;
  };
  readonly contexts: {
    readonly firmA: Readonly<TenantContext>;
    readonly firmB: Readonly<TenantContext>;
    readonly firmC: Readonly<TenantContext>;
    readonly platformAdmin: Readonly<PlatformContext>;
  };
  readonly privateRepos: {
    readonly projects: BaseTenantRepository<PrivateHarnessDoc>;
    readonly clientProfiles: BaseTenantRepository<PrivateHarnessDoc>;
    readonly counselProfiles: BaseTenantRepository<PrivateHarnessDoc>;
    readonly invoices: BaseTenantRepository<PrivateHarnessDoc>;
    readonly clientPayments: BaseTenantRepository<PrivateHarnessDoc>;
    readonly counselPayments: BaseTenantRepository<PrivateHarnessDoc>;
    readonly documents: BaseTenantRepository<PrivateHarnessDoc>;
    readonly journalEntries: BaseTenantRepository<PrivateHarnessDoc>;
  };
  readonly sharedRepos: {
    readonly globalReferenceMasters: SharedDirectoryRepository<HarnessDoc>;
    readonly sharedClients: SharedDirectoryRepository<HarnessDoc>;
    readonly sharedCases: SharedDirectoryRepository<HarnessDoc>;
    readonly caseSearchAliases: SharedDirectoryRepository<HarnessDoc>;
    readonly caseRelatedLinks: SharedDirectoryRepository<HarnessDoc>;
  };
  readonly mutableFirms: Map<string, MutableFirmState>;
  readonly mutableUsers: Map<string, MutableUserState>;
  readonly jobVerifier: TenantJobIdentityVerifier;
  readonly exportArtifacts: ExportArtifactRecord[];
  readonly globalRefVerifier: ReturnType<typeof createSharedDirectoryGlobalRefVerifier>;
  readonly privateRefVerifier: (
    ref: { field: string; id: Types.ObjectId },
    ctx: Readonly<TenantContext>,
  ) => Promise<boolean>;
  close(): Promise<void>;
}

const PRIVATE_COLLECTION_SLUGS: ReadonlyArray<{ slug: string; collection: string }> = [
  { slug: 'projects', collection: COLLECTIONS.PROJECTS },
  { slug: 'client-profiles', collection: COLLECTIONS.CLIENT_PROFILES },
  { slug: 'counsel-profiles', collection: COLLECTIONS.COUNSEL_PROFILES },
  { slug: 'invoices', collection: COLLECTIONS.INVOICES },
  { slug: 'client-payments', collection: COLLECTIONS.CLIENT_PAYMENTS },
  { slug: 'counsel-payments', collection: COLLECTIONS.COUNSEL_PAYMENTS },
  { slug: 'documents', collection: COLLECTIONS.DOCUMENTS },
  { slug: 'journal-entries', collection: COLLECTIONS.JOURNAL_ENTRIES },
];

export function createMultiFirmIsolationHarness(): MultiFirmIsolationHarness {
  const stores = new Map<string, Array<Record<string, unknown>>>();

  const oid = (hex: string) => new Types.ObjectId(hex);
  const firmAId = oid(HARNESS_IDS.firms.A);
  const firmBId = oid(HARNESS_IDS.firms.B);
  const firmCId = oid(HARNESS_IDS.firms.C);

  stores.set(COLLECTIONS.PROJECTS, [
    {
      _id: oid(HARNESS_IDS.private.firmA.project),
      firmId: firmAId,
      title: 'Firm A Active Project',
      fileNumber: 'FA/2026-27/001',
      numericAmount: 500,
      clientProfileId: oid(HARNESS_IDS.private.firmA.clientProfile),
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmA.projectDeleted),
      firmId: firmAId,
      title: 'Firm A Deleted Project',
      fileNumber: 'FA/2026-27/002',
      numericAmount: 999,
      isDeleted: true,
    },
    {
      _id: oid(HARNESS_IDS.private.firmA.projectWithCrossFirmRef),
      firmId: firmAId,
      title: 'Firm A Project With Bad B FK',
      fileNumber: 'FA/2026-27/003',
      numericAmount: 100,
      clientProfileId: oid(HARNESS_IDS.private.firmB.clientProfile),
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.project),
      firmId: firmBId,
      title: 'Firm B Secret Project',
      fileNumber: 'FB/2026-27/001',
      numericAmount: 7777,
      clientProfileId: oid(HARNESS_IDS.private.firmB.clientProfile),
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmC.project),
      firmId: firmCId,
      title: 'Firm C Matter',
      fileNumber: 'FC/2026-27/001',
      numericAmount: 300,
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.CLIENT_PROFILES, [
    {
      _id: oid(HARNESS_IDS.private.firmA.clientProfile),
      firmId: firmAId,
      internalClientCode: 'FA-CL-001',
      billingNameOverride: 'Alpha Billing Private',
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.clientProfile),
      firmId: firmBId,
      internalClientCode: 'FB-CL-001',
      billingNameOverride: 'Beta Billing Secret',
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmC.clientProfile),
      firmId: firmCId,
      internalClientCode: 'FC-CL-001',
      billingNameOverride: 'Gamma Billing',
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.COUNSEL_PROFILES, [
    {
      _id: oid(HARNESS_IDS.private.firmA.counselProfile),
      firmId: firmAId,
      counselCode: 'FA-CN-001',
      counselName: 'Adv Alpha',
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.counselProfile),
      firmId: firmBId,
      counselCode: 'FB-CN-001',
      counselName: 'Adv Beta Secret',
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.INVOICES, [
    {
      _id: oid(HARNESS_IDS.private.firmA.invoice),
      firmId: firmAId,
      invoiceNumber: 'FA/INV/001',
      numericAmount: 1000,
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.invoice),
      firmId: firmBId,
      invoiceNumber: 'FB/INV/001',
      numericAmount: 9500,
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.CLIENT_PAYMENTS, [
    {
      _id: oid(HARNESS_IDS.private.firmA.clientPayment),
      firmId: firmAId,
      receiptNumber: 'FA/RCPT/001',
      numericAmount: 1000,
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.clientPayment),
      firmId: firmBId,
      receiptNumber: 'FB/RCPT/001',
      numericAmount: 5000,
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.COUNSEL_PAYMENTS, [
    {
      _id: oid(HARNESS_IDS.private.firmA.counselPayment),
      firmId: firmAId,
      paymentNumber: 'FA/CPAY/001',
      numericAmount: 400,
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.counselPayment),
      firmId: firmBId,
      paymentNumber: 'FB/CPAY/001',
      numericAmount: 4200,
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.DOCUMENTS, [
    {
      _id: oid(HARNESS_IDS.private.firmA.document),
      firmId: firmAId,
      fileName: 'alpha-brief.pdf',
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.document),
      firmId: firmBId,
      fileName: 'beta-privileged.pdf',
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.JOURNAL_ENTRIES, [
    {
      _id: oid(HARNESS_IDS.private.firmA.journalEntry),
      firmId: firmAId,
      journalNumber: 'FA/JE/001',
      numericAmount: 1000,
      isDeleted: false,
    },
    {
      _id: oid(HARNESS_IDS.private.firmB.journalEntry),
      firmId: firmBId,
      journalNumber: 'FB/JE/001',
      numericAmount: 9500,
      isDeleted: false,
    },
  ]);

  stores.set(COLLECTIONS.GLOBAL_REFERENCE_MASTERS, [
    {
      _id: oid(HARNESS_IDS.shared.forumActive),
      masterType: 'forum',
      name: 'High Court',
      status: 'active',
    },
    {
      _id: oid(HARNESS_IDS.shared.forumInactive),
      masterType: 'forum',
      name: 'Legacy Forum',
      status: 'inactive',
    },
  ]);

  stores.set(COLLECTIONS.SHARED_CLIENTS, [
    {
      _id: oid(HARNESS_IDS.shared.clientPublicA),
      sharedClientCode: 'SC-0001',
      clientType: 'corporate',
      clientName: 'Public Alpha Corp',
      phones: [{ normalized: '9000000001', raw: '+91-9000000001' }],
      emails: [{ normalized: 'public@alpha.example', raw: 'public@alpha.example' }],
      sharingConsent: true,
      status: 'active',
      // Sentinels proving DTO sanitizer & projection strip private fields
      privateOwnerFirmId: firmAId,
      createdByFirmId: firmAId,
      gstin: '27AAAAA0000A1Z5',
      pan: 'AAAAA0000A',
      billingNameOverride: 'SECRET-OVERRIDE-A',
      client_profiles: ['LEAK-PROFILE'],
    },
    {
      _id: oid(HARNESS_IDS.shared.clientPrivateA),
      sharedClientCode: 'SC-0002',
      clientType: 'individual',
      clientName: 'Stealth Holdings Pvt Ltd',
      phones: [{ normalized: '9876543210', raw: '+91-9876543210' }],
      emails: [{ normalized: 'stealth@private.example', raw: 'stealth@private.example' }],
      sharingConsent: false,
      privateOwnerFirmId: firmAId,
      status: 'active',
      gstin: '27BBBBB0000B1Z5',
    },
    {
      _id: oid(HARNESS_IDS.shared.clientPrivateB),
      sharedClientCode: 'SC-0003',
      clientType: 'corporate',
      clientName: 'Beta Stealth Client',
      phones: [{ normalized: '9111111111', raw: '+91-9111111111' }],
      emails: [{ normalized: 'beta@stealth.example', raw: 'beta@stealth.example' }],
      sharingConsent: false,
      privateOwnerFirmId: firmBId,
      status: 'active',
    },
  ]);

  stores.set(COLLECTIONS.SHARED_CASES, [
    {
      _id: oid(HARNESS_IDS.shared.casePublicA),
      sharedCaseCode: 'SCA-0001',
      causeTitle: 'Public Alpha v State',
      forumId: oid(HARNESS_IDS.shared.forumActive),
      cnrNumber: 'MHHC010000012026',
      isRestricted: false,
      status: 'active',
      creatorFirmId: firmAId,
      authorizedFirmIds: [],
      internalSynopsis: 'LEAK-SYN-PUBLIC-A',
      projects: [HARNESS_IDS.private.firmA.project],
    },
    {
      _id: oid(HARNESS_IDS.shared.casePublicB),
      sharedCaseCode: 'SCA-0002',
      causeTitle: 'Public Beta v Union',
      forumId: oid(HARNESS_IDS.shared.forumActive),
      cnrNumber: 'MHHC010000022026',
      isRestricted: false,
      status: 'active',
      creatorFirmId: firmBId,
      authorizedFirmIds: [],
    },
    {
      _id: oid(HARNESS_IDS.shared.caseRestrictedA),
      sharedCaseCode: 'SCA-0003',
      causeTitle: 'In-Camera Secret Alpha',
      forumId: oid(HARNESS_IDS.shared.forumActive),
      cnrNumber: 'MHHC010009992026',
      isRestricted: true,
      status: 'active',
      creatorFirmId: firmAId,
      authorizedFirmIds: [firmCId],
      // Sentinels proving Firm C NEVER sees Firm A private metadata or auth list
      fileNumber: 'FA/2026-27/001',
      internalSynopsis: 'TOP-SECRET-STRATEGY-A',
      projects: [HARNESS_IDS.private.firmA.project],
    },
  ]);

  stores.set(COLLECTIONS.CASE_SEARCH_ALIASES, [
    {
      _id: oid(HARNESS_IDS.shared.aliasPublicA),
      sharedCaseId: oid(HARNESS_IDS.shared.casePublicA),
      aliasType: 'causeTitle',
      aliasValue: 'Public Alpha v State',
      normalizedValue: 'public alpha',
      isRestricted: false,
      creatorFirmId: firmAId,
      authorizedFirmIds: [],
      status: 'active',
    },
    {
      _id: oid(HARNESS_IDS.shared.aliasRestrictedA),
      sharedCaseId: oid(HARNESS_IDS.shared.caseRestrictedA),
      aliasType: 'causeTitle',
      aliasValue: 'In-Camera Secret Alpha',
      normalizedValue: 'in-camera secret alpha',
      isRestricted: true,
      creatorFirmId: firmAId,
      authorizedFirmIds: [firmCId],
      status: 'active',
    },
    {
      _id: oid(HARNESS_IDS.shared.aliasRestrictedCnrA),
      sharedCaseId: oid(HARNESS_IDS.shared.caseRestrictedA),
      aliasType: 'cnr',
      aliasValue: 'MHHC010009992026',
      normalizedValue: 'secret-cnr-999',
      isRestricted: true,
      creatorFirmId: firmAId,
      authorizedFirmIds: [firmCId],
      status: 'active',
    },
  ]);

  stores.set(COLLECTIONS.CASE_RELATED_LINKS, [
    {
      _id: oid(HARNESS_IDS.shared.linkPublicToPublic),
      fromSharedCaseId: oid(HARNESS_IDS.shared.casePublicA),
      toSharedCaseId: oid(HARNESS_IDS.shared.casePublicB),
      linkType: 'connected',
      status: 'active',
    },
    {
      _id: oid(HARNESS_IDS.shared.linkPublicToRestricted),
      fromSharedCaseId: oid(HARNESS_IDS.shared.casePublicA),
      toSharedCaseId: oid(HARNESS_IDS.shared.caseRestrictedA),
      linkType: 'appealOf',
      status: 'active',
    },
  ]);

  const privateRepos = {
    projects: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.PROJECTS, stores).model,
    ),
    clientProfiles: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.CLIENT_PROFILES, stores).model,
    ),
    counselProfiles: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.COUNSEL_PROFILES, stores).model,
    ),
    invoices: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.INVOICES, stores).model,
    ),
    clientPayments: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.CLIENT_PAYMENTS, stores).model,
    ),
    counselPayments: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.COUNSEL_PAYMENTS, stores).model,
    ),
    documents: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.DOCUMENTS, stores).model,
    ),
    journalEntries: createTenantRepository<PrivateHarnessDoc>(
      createInMemoryModel<PrivateHarnessDoc>(COLLECTIONS.JOURNAL_ENTRIES, stores).model,
    ),
  };

  const sharedRepos = {
    globalReferenceMasters: createSharedDirectoryRepository<HarnessDoc>(
      createInMemoryModel<HarnessDoc>(COLLECTIONS.GLOBAL_REFERENCE_MASTERS, stores).model,
    ),
    sharedClients: createSharedDirectoryRepository<HarnessDoc>(
      createInMemoryModel<HarnessDoc>(COLLECTIONS.SHARED_CLIENTS, stores).model,
    ),
    sharedCases: createSharedDirectoryRepository<HarnessDoc>(
      createInMemoryModel<HarnessDoc>(COLLECTIONS.SHARED_CASES, stores).model,
    ),
    caseSearchAliases: createSharedDirectoryRepository<HarnessDoc>(
      createInMemoryModel<HarnessDoc>(COLLECTIONS.CASE_SEARCH_ALIASES, stores).model,
    ),
    caseRelatedLinks: createSharedDirectoryRepository<HarnessDoc>(
      createInMemoryModel<HarnessDoc>(COLLECTIONS.CASE_RELATED_LINKS, stores).model,
    ),
  };

  const repoBySlug = new Map<string, BaseTenantRepository<PrivateHarnessDoc>>([
    ['projects', privateRepos.projects],
    ['client-profiles', privateRepos.clientProfiles],
    ['counsel-profiles', privateRepos.counselProfiles],
    ['invoices', privateRepos.invoices],
    ['client-payments', privateRepos.clientPayments],
    ['counsel-payments', privateRepos.counselPayments],
    ['documents', privateRepos.documents],
    ['journal-entries', privateRepos.journalEntries],
  ]);

  const globalRefVerifier = createSharedDirectoryGlobalRefVerifier({
    sharedClients: sharedRepos.sharedClients,
    sharedCases: sharedRepos.sharedCases,
    globalReferenceMasters: sharedRepos.globalReferenceMasters,
  });

  const privateRefVerifier = async (
    ref: { field: string; id: Types.ObjectId },
    ctx: Readonly<TenantContext>,
  ): Promise<boolean> => {
    if (ref.field === 'clientProfileId') {
      return privateRepos.clientProfiles.exists({ _id: ref.id }, { context: ctx });
    }
    if (ref.field === 'counselProfileId') {
      return privateRepos.counselProfiles.exists({ _id: ref.id }, { context: ctx });
    }
    if (ref.field === 'projectId') {
      return privateRepos.projects.exists({ _id: ref.id }, { context: ctx });
    }
    return false;
  };

  const mutableFirms = new Map<string, MutableFirmState>([
    [HARNESS_IDS.firms.A, { id: HARNESS_IDS.firms.A, firmCode: 'FA', status: 'active' }],
    [HARNESS_IDS.firms.B, { id: HARNESS_IDS.firms.B, firmCode: 'FB', status: 'active' }],
    [HARNESS_IDS.firms.C, { id: HARNESS_IDS.firms.C, firmCode: 'FC', status: 'active' }],
  ]);

  const mutableUsers = new Map<string, MutableUserState>([
    [
      `${HARNESS_IDS.firms.A}:${HARNESS_IDS.users.A}`,
      {
        id: HARNESS_IDS.users.A,
        firmId: HARNESS_IDS.firms.A,
        userType: 'firmAdmin',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        status: 'active',
        authzVersion: 2,
      },
    ],
    [
      `${HARNESS_IDS.firms.B}:${HARNESS_IDS.users.B}`,
      {
        id: HARNESS_IDS.users.B,
        firmId: HARNESS_IDS.firms.B,
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        status: 'active',
        authzVersion: 1,
      },
    ],
    [
      `${HARNESS_IDS.firms.C}:${HARNESS_IDS.users.C}`,
      {
        id: HARNESS_IDS.users.C,
        firmId: HARNESS_IDS.firms.C,
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        status: 'active',
        authzVersion: 1,
      },
    ],
  ]);

  const jobVerifier: TenantJobIdentityVerifier = {
    async findFirmById(firmId) {
      const f = mutableFirms.get(firmId.toHexString());
      return f ? { ...f } : null;
    },
    async findFirmUserById(firmId, actorUserId) {
      const u = mutableUsers.get(`${firmId.toHexString()}:${actorUserId.toHexString()}`);
      return u ? { ...u } : null;
    },
  };

  const queue = new InProcessJobQueue();
  const exportArtifacts: ExportArtifactRecord[] = [];
  queue.registerHandler<TenantJobPayloadWrapper<{ reportType: string; delayMs?: number }>>(
    'export.excel',
    createTenantJobHandler(
      async (data, ctx, job) => {
        if (data.delayMs) {
          await new Promise((resolve) => setTimeout(resolve, data.delayMs));
        }
        const active = requireTenantContext();
        const invoices = (await privateRepos.invoices.findMany({})) as Array<{
          _id: Types.ObjectId;
        }>;
        const projects = (await privateRepos.projects.findMany({})) as Array<{
          _id: Types.ObjectId;
        }>;
        exportArtifacts.push({
          jobId: job.jobId,
          firmId: active.firmIdHex,
          actorUserId: ctx.actorIdHex,
          reportType: data.reportType,
          invoiceCount: invoices.length,
          invoiceIds: invoices.map((i) => i._id.toHexString()),
          projectIds: projects.map((p) => p._id.toHexString()),
        });
      },
      { verifier: jobVerifier },
    ),
  );

  const tokens = {
    firmA: signFirmAccessToken(
      {
        sub: HARNESS_IDS.users.A,
        sid: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.A,
        firmCode: 'FA',
        userType: 'firmAdmin',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 2,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    ),
    firmB: signFirmAccessToken(
      {
        sub: HARNESS_IDS.users.B,
        sid: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.B,
        firmCode: 'FB',
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    ),
    firmC: signFirmAccessToken(
      {
        sub: HARNESS_IDS.users.C,
        sid: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.C,
        firmCode: 'FC',
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    ),
    platformAdmin: signPlatformAccessToken(
      {
        sub: HARNESS_IDS.users.superAdmin,
        sid: HARNESS_IDS.sessionId,
        authzVersion: 1,
        mustResetPassword: false,
      },
      TEST_JWT_CONFIG,
    ),
  };

  const contexts = {
    firmA: buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: HARNESS_IDS.users.A,
        sessionId: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.A,
        firmCode: 'FA',
        userType: 'firmAdmin',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 2,
        mustResetPassword: false,
      },
      { requestId: 'req-harness-a', correlationId: 'corr-harness-a' },
    ),
    firmB: buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: HARNESS_IDS.users.B,
        sessionId: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.B,
        firmCode: 'FB',
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-harness-b', correlationId: 'corr-harness-b' },
    ),
    firmC: buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: HARNESS_IDS.users.C,
        sessionId: HARNESS_IDS.sessionId,
        firmId: HARNESS_IDS.firms.C,
        firmCode: 'FC',
        userType: 'user',
        roleTemplateId: HARNESS_IDS.roleTemplateId,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-harness-c', correlationId: 'corr-harness-c' },
    ),
    platformAdmin: buildPlatformContextFromAuth(
      {
        actorType: 'platformAdmin',
        actorId: HARNESS_IDS.users.superAdmin,
        sessionId: HARNESS_IDS.sessionId,
        firmId: null,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-harness-p', correlationId: 'corr-harness-p' },
    ),
  };

  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());

  const firmGuard = [requireFirmAuth({ jwtConfig: TEST_JWT_CONFIG }), requireFirmTenantContext()];
  const platformGuard = [
    requirePlatformAdminAuth({ jwtConfig: TEST_JWT_CONFIG }),
    requirePlatformAdminContext(),
  ];

  // Ensure slug list matches map cleanly
  for (const { slug } of PRIVATE_COLLECTION_SLUGS) {
    if (!repoBySlug.has(slug)) {
      throw new Error(`Missing repository mapping for ${slug}`);
    }
  }

  app.get('/api/v1/private/:collection', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const delayMs = Number(req.query.delayMs ?? 0);
      if (delayMs > 0 && Number.isFinite(delayMs)) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(delayMs, 50)));
      }
      const includeDeleted = req.query.includeDeleted === 'true';
      const items = await repo.findMany({}, { includeDeleted });
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/private/:collection/search', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const filter = isPlainRecord(req.body?.filter) ? req.body.filter : {};
      const items = await repo.findMany(filter);
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/private/:collection/meta/stats', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const count = await repo.count({});
      const probeId = typeof req.query.existsId === 'string' ? req.query.existsId : undefined;
      const exists = probeId ? await repo.exists({ _id: oid(probeId) }) : false;
      const totals = await repo.aggregate<{
        _id: Types.ObjectId;
        totalAmount: number;
        count: number;
      }>([
        { $group: { _id: '$firmId', totalAmount: { $sum: '$numericAmount' }, count: { $sum: 1 } } },
      ]);
      res.status(200).json({ success: true, data: { count, exists, totals } });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/private/:collection/:id', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const doc = await repo.findByIdOrThrow(String(req.params.id));
      res.status(200).json({ success: true, data: doc });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/private/:collection', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const payload = isPlainRecord(req.body) ? req.body : {};
      const refs: ReferenceCheck[] = [];
      for (const field of ['clientProfileId', 'counselProfileId', 'projectId'] as const) {
        if (typeof payload[field] === 'string') {
          refs.push({ field, id: payload[field] });
        }
      }
      for (const field of ['sharedClientId', 'sharedCaseId', 'globalReferenceId'] as const) {
        if (typeof payload[field] === 'string') {
          refs.push({ scope: 'global', field, id: payload[field] });
        }
      }
      if (refs.length > 0) {
        await assertSameFirmReferences(refs, privateRefVerifier, {
          globalVerifier: globalRefVerifier,
        });
      }
      const created = await repo.create(payload);
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/v1/private/:collection/:id', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const updated = await repo.updateById(String(req.params.id), req.body);
      if (!updated) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Resource not found', retryable: false },
          requestId: req.requestId ?? '',
        });
        return;
      }
      res.status(200).json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/v1/private/:collection/:id', ...firmGuard, async (req, res, next) => {
    try {
      const repo = repoBySlug.get(String(req.params.collection));
      if (!repo) {
        res
          .status(404)
          .json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
        return;
      }
      const active = requireTenantContext();
      const deleted = await repo.softDeleteById(String(req.params.id), active.actorId);
      if (!deleted) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Resource not found', retryable: false },
          requestId: req.requestId ?? '',
        });
        return;
      }
      res.status(200).json({ success: true, data: deleted });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/exports/bundle', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.body?.sharedMode === 'firmAccessible' ? 'firmAccessible' : 'globalSearch';
      const [invoices, projects, sharedClients, sharedCases] = await Promise.all([
        privateRepos.invoices.findMany({}),
        privateRepos.projects.findMany({}),
        sharedRepos.sharedClients.findMany({}, { mode }),
        sharedRepos.sharedCases.findMany({}, { mode }),
      ]);
      res.status(200).json({
        success: true,
        data: { invoices, projects, sharedClients, sharedCases },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/v1/exports/async', ...firmGuard, async (req, res, next) => {
    try {
      const payload = isPlainRecord(req.body) ? req.body : { reportType: 'ledger' };
      const status = await enqueueTenantJob(queue, 'export.excel', payload);
      res.status(202).json({ success: true, data: status });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/clients', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.query.mode === 'firmAccessible' ? 'firmAccessible' : 'globalSearch';
      const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim() : '';
      const filter: Record<string, unknown> = q
        ? {
            $or: [
              { clientName: q },
              { sharedClientCode: q },
              { 'phones.normalized': q },
              { 'emails.normalized': q },
            ],
          }
        : {};
      const [items, count] = await Promise.all([
        sharedRepos.sharedClients.findMany(filter, { mode }),
        sharedRepos.sharedClients.count(filter, { mode }),
      ]);
      res.status(200).json({ success: true, data: { items, count } });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/clients/:id', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.query.mode === 'globalSearch' ? 'globalSearch' : 'firmAccessible';
      const doc = await sharedRepos.sharedClients.findByIdOrThrow(String(req.params.id), { mode });
      res.status(200).json({ success: true, data: doc });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/cases', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.query.mode === 'firmAccessible' ? 'firmAccessible' : 'globalSearch';
      const [items, count] = await Promise.all([
        sharedRepos.sharedCases.findMany({}, { mode }),
        sharedRepos.sharedCases.count({}, { mode }),
      ]);
      res.status(200).json({ success: true, data: { items, count } });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/cases/:id', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.query.mode === 'globalSearch' ? 'globalSearch' : 'firmAccessible';
      const doc = await sharedRepos.sharedCases.findByIdOrThrow(String(req.params.id), { mode });
      res.status(200).json({ success: true, data: doc });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/case-aliases', ...firmGuard, async (req, res, next) => {
    try {
      const mode: SharedVisibilityMode =
        req.query.mode === 'firmAccessible' ? 'firmAccessible' : 'globalSearch';
      const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim() : '';
      const callerStages: PipelineStage[] = [];
      if (q) {
        callerStages.push({ $match: { normalizedValue: q } });
      }
      const items = await sharedRepos.caseSearchAliases.aggregate(
        [...callerStages, { $sort: { aliasValue: 1 } }, { $limit: 20 }],
        { mode },
      );
      const countRows = await sharedRepos.caseSearchAliases.aggregate<{ total: number }>(
        [...callerStages, { $count: 'total' }],
        { mode },
      );
      res.status(200).json({
        success: true,
        data: { items, total: countRows[0]?.total ?? 0 },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/shared/case-links', ...firmGuard, async (_req, res, next) => {
    try {
      const rawLinks = (await sharedRepos.caseRelatedLinks.findMany({})) as Array<{
        _id: Types.ObjectId;
        fromSharedCaseId: Types.ObjectId;
        toSharedCaseId: Types.ObjectId;
        linkType: string;
      }>;
      const endpointMap = new Map<string, SharedCaseVisibilityRecord>();
      for (const c of stores.get(COLLECTIONS.SHARED_CASES) ?? []) {
        if (c._id instanceof Types.ObjectId) {
          endpointMap.set(c._id.toHexString(), c as SharedCaseVisibilityRecord);
        }
      }
      const visibleLinks = filterVisibleCaseRelatedLinks(rawLinks, endpointMap);
      res.status(200).json({ success: true, data: { items: visibleLinks } });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/platform/shared-cases', ...platformGuard, async (req, res, next) => {
    try {
      const allowRestrictedForPlatform = req.query.allowRestricted === 'true';
      const items = await sharedRepos.sharedCases.findMany(
        {},
        {
          platformRead: true,
          mode: 'firmAccessible',
          allowRestrictedForPlatform,
        },
      );
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  });

  app.use(createErrorHandler(createLogger({ enabled: false })));

  return {
    app,
    queue,
    stores,
    tokens,
    contexts,
    privateRepos,
    sharedRepos,
    mutableFirms,
    mutableUsers,
    jobVerifier,
    exportArtifacts,
    globalRefVerifier,
    privateRefVerifier,
    async close() {
      await queue.close();
    },
  };
}
