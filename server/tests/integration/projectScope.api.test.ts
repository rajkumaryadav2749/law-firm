import express from 'express';
import { type Model, type PipelineStage, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { InProcessJobQueue } from '@/config/queue.js';
import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { STARTER_ROLE_TEMPLATE_PRESETS } from '@/constants/permissions.js';
import {
  createTenantJobHandler,
  enqueueTenantJob,
  type TenantJobIdentityVerifier,
} from '@/jobs/tenantJobContext.js';
import { requireFirmAuth } from '@/middlewares/authenticate.js';
import { createErrorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import {
  createProjectScopedRbacJobAuthorizer,
  redactResponseForRequest,
  requirePermission,
} from '@/middlewares/requirePermission.js';
import {
  attachProjectScope,
  requireAssignedProjectAccess,
  requireProjectScopeForRequest,
} from '@/middlewares/requireProjectScope.js';
import { requireFirmTenantContext } from '@/middlewares/tenantContext.js';
import { BaseTenantRepository } from '@/repositories/baseTenantRepository.js';
import {
  type ActiveProjectAssignmentAuthzRecord,
  createPermissionEvaluationService,
  type PermissionEvaluationStore,
  type PermissionRoleTemplateRecord,
  type PermissionUserAuthzRecord,
} from '@/services/permissionEvaluation.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { type JwtConfig, signFirmAccessToken } from '@/utils/jwt.js';
import {
  buildProjectScopedFilter,
  filterExportRowsByProjectScope,
  filterRecordsByProjectScope,
  prependProjectScopedAggregationMatch,
  type ProjectScopeLookupPort,
  resolveScopedProjectFilterIds,
} from '@/utils/projectScope.js';
import { redactExportRows } from '@/utils/sensitiveFieldRedaction.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 'a'.repeat(64),
  firmRefreshSecret: 'b'.repeat(64),
  platformAccessSecret: 'c'.repeat(64),
  platformRefreshSecret: 'd'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '660000000000000000000001';
const FIRM_B = '660000000000000000000002';
const ADMIN_A = '660000000000000000000101';
const ASSOC_A = '660000000000000000000102';
const CLERK_A = '660000000000000000000103';

const TPL_ADMIN = '660000000000000000000801';
const TPL_ASSOC = '660000000000000000000802';
const TPL_CLERK = '660000000000000000000803';

const P1 = '660000000000000000000501';
const P2 = '660000000000000000000502';
const P3 = '660000000000000000000503';
const P4_FIRM_B = '660000000000000000000504';
const P_MISSING = '660000000000000000000599';

interface StoredDoc extends Record<string, unknown> {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  isDeleted?: boolean;
}

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function matchesCond(value: unknown, cond: unknown): boolean {
  if (cond instanceof Types.ObjectId) {
    return value instanceof Types.ObjectId && value.toHexString() === cond.toHexString();
  }
  if (cond instanceof RegExp) {
    return typeof value === 'string' && cond.test(value);
  }
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const obj = cond as Record<string, unknown>;
    if ('$ne' in obj) {
      return value !== obj.$ne;
    }
    if ('$in' in obj && Array.isArray(obj.$in)) {
      return obj.$in.some((item) => matchesCond(value, item));
    }
  }
  return value === cond;
}

function matchesFilter(doc: StoredDoc, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$and' && Array.isArray(v)) {
      if (!v.every((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    if (!matchesCond(doc[k], v)) return false;
  }
  return true;
}

function runInMemoryPipeline(
  docs: StoredDoc[],
  pipeline: PipelineStage[],
): Record<string, unknown>[] {
  let current: Record<string, unknown>[] = docs.map((d) => ({ ...d }));

  for (const stage of pipeline) {
    if ('$match' in stage && stage.$match) {
      current = current.filter((row) =>
        matchesFilter(row as StoredDoc, stage.$match as Record<string, unknown>),
      );
      continue;
    }
    if ('$group' in stage && stage.$group) {
      const spec = stage.$group as Record<string, unknown>;
      const groupKeySpec = spec._id;
      const groups = new Map<string, Record<string, unknown>>();
      for (const row of current) {
        const keyVal =
          typeof groupKeySpec === 'string' && groupKeySpec.startsWith('$')
            ? row[groupKeySpec.slice(1)]
            : groupKeySpec;
        const keyStr =
          keyVal instanceof Types.ObjectId ? keyVal.toHexString() : String(keyVal ?? 'null');
        const bucket = groups.get(keyStr) ?? { _id: keyVal };
        for (const [outField, expr] of Object.entries(spec)) {
          if (outField === '_id') continue;
          const sumExpr = (expr as { $sum?: unknown }).$sum;
          const prev = typeof bucket[outField] === 'number' ? (bucket[outField] as number) : 0;
          if (typeof sumExpr === 'number') {
            bucket[outField] = prev + sumExpr;
          } else if (typeof sumExpr === 'string' && sumExpr.startsWith('$')) {
            const val = Number(row[sumExpr.slice(1)] ?? 0);
            bucket[outField] = prev + val;
          }
        }
        groups.set(keyStr, bucket);
      }
      current = [...groups.values()];
    }
  }
  return current;
}

function makeChain(execFn: () => unknown) {
  const c = {
    sort: () => c,
    skip: () => c,
    limit: () => c,
    session: () => c,
    populate: () => c,
    lean: () => c,
    exec: async () => execFn(),
  };
  return c;
}

function makeRepo<TDoc extends { firmId: Types.ObjectId }>(
  collectionName: string,
  store: StoredDoc[],
  capturedPipelines?: PipelineStage[][],
) {
  const modelStub = {
    collection: { name: collectionName },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() => store.filter((r) => matchesFilter(r, filter)).map((r) => ({ ...r }))),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => store.filter((r) => matchesFilter(r, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      return docs.map((input) => {
        const row: StoredDoc = {
          ...input,
          _id: new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          isDeleted: false,
        };
        store.push(row);
        return { ...row };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = store.find((r) => matchesFilter(r, filter));
        if (!hit) return null;
        Object.assign(hit, update.$set ?? {});
        return { ...hit };
      }),
    aggregate: (pipeline: PipelineStage[]) => {
      capturedPipelines?.push(pipeline);
      return makeChain(() => runInMemoryPipeline(store, pipeline));
    },
  };

  return new BaseTenantRepository<TDoc>(modelStub as unknown as Model<TDoc>, {
    collectionName,
    supportsSoftDelete: true,
  });
}

function buildHarness() {
  const projectsStore: StoredDoc[] = [
    {
      _id: new Types.ObjectId(P1),
      firmId: new Types.ObjectId(FIRM_A),
      fileNumber: 'FA-26-001',
      title: 'Alpha Corp Appeal',
      billedTotalNumeric: 100,
      internalSynopsis: 'Secret P1 strategy',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(P2),
      firmId: new Types.ObjectId(FIRM_A),
      fileNumber: 'FA-26-002',
      title: 'Alpha Tax Writ',
      billedTotalNumeric: 200,
      internalSynopsis: 'Secret P2 strategy',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(P3),
      firmId: new Types.ObjectId(FIRM_A),
      fileNumber: 'FA-26-003',
      title: 'Beta Arbitration',
      billedTotalNumeric: 300,
      internalSynopsis: 'Secret P3 strategy',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(P4_FIRM_B),
      firmId: new Types.ObjectId(FIRM_B),
      fileNumber: 'FB-26-001',
      title: 'Alpha Rival Firm Matter',
      billedTotalNumeric: 999,
      internalSynopsis: 'Secret Firm B strategy',
      isDeleted: false,
    },
  ];

  const tx1Id = new Types.ObjectId('660000000000000000000701');
  const tx2Id = new Types.ObjectId('660000000000000000000702');
  const hearingsStore: StoredDoc[] = [
    {
      _id: tx1Id,
      firmId: new Types.ObjectId(FIRM_A),
      projectId: new Types.ObjectId(P1),
      clientSynopsis: 'P1 Hearing adjourned',
      internalSynopsis: 'P1 internal note',
      createdBy: ASSOC_A,
      isApproved: false,
      isDeleted: false,
    },
    {
      _id: tx2Id,
      firmId: new Types.ObjectId(FIRM_A),
      projectId: new Types.ObjectId(P2),
      clientSynopsis: 'P2 Hearing orders reserved',
      internalSynopsis: 'P2 internal note',
      createdBy: ADMIN_A,
      isApproved: false,
      isDeleted: false,
    },
  ];

  const capturedReportPipelines: PipelineStage[][] = [];
  const projectRepo = makeRepo<{ firmId: Types.ObjectId }>(
    COLLECTIONS.PROJECTS,
    projectsStore,
    capturedReportPipelines,
  );
  const hearingRepo = makeRepo<{ firmId: Types.ObjectId }>(
    COLLECTIONS.COURT_TRANSACTIONS,
    hearingsStore,
  );

  const templates = new Map<string, PermissionRoleTemplateRecord>([
    [
      TPL_ADMIN,
      {
        id: TPL_ADMIN,
        firmId: FIRM_A,
        name: 'Firm Admin',
        isActive: true,
        permissions: structuredClone(preset('firmAdmin').permissions),
        fieldVisibilityDefaults: { ...preset('firmAdmin').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_ASSOC,
      {
        id: TPL_ASSOC,
        firmId: FIRM_A,
        name: 'Senior Associate',
        isActive: true,
        permissions: structuredClone(preset('seniorAssociate').permissions),
        fieldVisibilityDefaults: { ...preset('seniorAssociate').fieldVisibilityDefaults },
      },
    ],
    [
      TPL_CLERK,
      {
        id: TPL_CLERK,
        firmId: FIRM_A,
        name: 'Court Clerk',
        isActive: true,
        permissions: structuredClone(preset('courtClerk').permissions),
        fieldVisibilityDefaults: { ...preset('courtClerk').fieldVisibilityDefaults },
      },
    ],
  ]);

  const users = new Map<string, PermissionUserAuthzRecord>([
    [
      ADMIN_A,
      {
        id: ADMIN_A,
        firmId: FIRM_A,
        userType: 'firmAdmin',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ADMIN,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
    [
      ASSOC_A,
      {
        id: ASSOC_A,
        firmId: FIRM_A,
        userType: 'user',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_ASSOC,
        permissionOverrides: {},
        assignedProjectIdsCache: [P1],
      },
    ],
    [
      CLERK_A,
      {
        id: CLERK_A,
        firmId: FIRM_A,
        userType: 'staff',
        status: 'active',
        authzVersion: 1,
        roleTemplateId: TPL_CLERK,
        permissionOverrides: {},
        assignedProjectIdsCache: [],
      },
    ],
  ]);

  // Live project_assignments map (initially Associate A assigned ONLY to P1; Clerk A has 0 assignments)
  const assignments = new Map<string, ActiveProjectAssignmentAuthzRecord>([
    [
      `${FIRM_A}:${ASSOC_A}:${P1}`,
      { id: 'pa-assoc-p1', assignmentRole: 'associate', permissionsOverride: null },
    ],
  ]);

  const projectScopeLookup: ProjectScopeLookupPort = {
    async listActiveProjectIdsForUser(firmId, userId) {
      const prefix = `${firmId}:${userId}:`;
      const result: string[] = [];
      for (const key of assignments.keys()) {
        if (key.startsWith(prefix)) {
          result.push(key.slice(prefix.length));
        }
      }
      return result;
    },
  };

  const evalStore: PermissionEvaluationStore = {
    async findFirmStatus(firmId) {
      return firmId === FIRM_A ? { id: FIRM_A, status: 'active' } : null;
    },
    async findUserAuthzRecord(firmId, userId) {
      const u = users.get(userId);
      return u && u.firmId === firmId ? { ...u } : null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      const t = templates.get(roleTemplateId);
      return t && t.firmId === firmId ? { ...t } : null;
    },
    async findActiveProjectAssignment(firmId, userId, projectId) {
      return assignments.get(`${firmId}:${userId}:${projectId}`) ?? null;
    },
  };

  const jobVerifier: TenantJobIdentityVerifier = {
    async findFirmById(firmId) {
      return firmId.toHexString() === FIRM_A
        ? { id: FIRM_A, firmCode: 'FA', status: 'active' }
        : null;
    },
    async findFirmUserById(firmId, userId) {
      const u = users.get(userId.toHexString());
      if (!u || u.firmId !== firmId.toHexString()) return null;
      return {
        id: u.id,
        firmId: u.firmId,
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        status: u.status,
        authzVersion: u.authzVersion,
      };
    },
  };

  const permissionService = createPermissionEvaluationService(evalStore);
  const logger = createLogger({ enabled: false });
  const app = express();
  app.use(express.json());
  app.use(requestContextMiddleware);

  const firmAuth = [requireFirmAuth({ jwtConfig: JWT_CONFIG }), requireFirmTenantContext()];

  // Helper check: accessor fails closed if attachProjectScope not mounted
  app.get('/api/v1/missing-scope-check', ...firmAuth, (req, res) => {
    const scope = requireProjectScopeForRequest(req);
    sendSuccess(res, { scope: scope.scope });
  });

  // 1. LIST endpoint
  app.get(
    '/api/v1/projects',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('PROJECT_MASTER', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const filter = buildProjectScopedFilter(scope, {}, { projectField: '_id' });
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const items = docs.map((d) =>
          redactResponseForRequest(req, {
            id: d._id.toHexString(),
            fileNumber: d.fileNumber,
            title: d.title,
            internalSynopsis: d.internalSynopsis,
          }),
        );
        sendSuccess(res, { items, total: items.length });
      } catch (err) {
        next(err);
      }
    },
  );

  // 2. DETAIL endpoint (neutral 404 on unassigned / cross-firm / nonexistent)
  app.get(
    '/api/v1/projects/:projectId',
    ...firmAuth,
    requireAssignedProjectAccess((req) => String(req.params.projectId), {
      lookup: projectScopeLookup,
    }),
    requirePermission('PROJECT_MASTER', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({ projectId: String(req.params.projectId) }),
    }),
    async (req, res, next) => {
      try {
        const doc = (await projectRepo.findByIdOrThrow(String(req.params.projectId), {
          context: req.tenant,
        })) as StoredDoc;
        sendSuccess(
          res,
          redactResponseForRequest(req, {
            id: doc._id.toHexString(),
            fileNumber: doc.fileNumber,
            title: doc.title,
            internalSynopsis: doc.internalSynopsis,
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // 3. TRANSACTION endpoints (list / create / edit with restrict-only override)
  app.get(
    '/api/v1/court-transactions',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('COURT_TRANSACTIONS', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const requestedProjectId =
          typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
        const callerFilter = requestedProjectId
          ? { projectId: new Types.ObjectId(requestedProjectId) }
          : {};
        const scopedFilter = buildProjectScopedFilter(scope, callerFilter);
        const docs = (await hearingRepo.findMany(scopedFilter, {
          context: req.tenant,
        })) as StoredDoc[];
        const safe = docs.map((d) =>
          redactResponseForRequest(req, {
            id: d._id.toHexString(),
            projectId: (d.projectId as Types.ObjectId).toHexString(),
            clientSynopsis: d.clientSynopsis,
            internalSynopsis: d.internalSynopsis,
          }),
        );
        sendSuccess(res, { items: safe, total: safe.length });
      } catch (err) {
        next(err);
      }
    },
  );

  app.post(
    '/api/v1/court-transactions',
    ...firmAuth,
    requireAssignedProjectAccess((req) => (req.body as { projectId?: string })?.projectId, {
      lookup: projectScopeLookup,
    }),
    requirePermission('COURT_TRANSACTIONS', 'ADD', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({ projectId: (req.body as { projectId?: string })?.projectId }),
    }),
    async (req, res, next) => {
      try {
        const body = req.body as { projectId: string; clientSynopsis: string };
        const created = (await hearingRepo.create(
          {
            projectId: new Types.ObjectId(body.projectId),
            clientSynopsis: body.clientSynopsis,
            internalSynopsis: 'Internal draft',
            createdBy: req.tenant!.actorIdHex,
            isApproved: false,
          },
          { context: req.tenant },
        )) as StoredDoc;
        sendSuccess(res, { id: created._id.toHexString(), projectId: body.projectId }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/v1/court-transactions/:id',
    ...firmAuth,
    requireAssignedProjectAccess(
      async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.id), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? (doc.projectId as Types.ObjectId) : null;
      },
      { lookup: projectScopeLookup },
    ),
    requirePermission('COURT_TRANSACTIONS', 'EDIT', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.id), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc
          ? {
              projectId: (doc.projectId as Types.ObjectId).toHexString(),
              createdBy: doc.createdBy as string,
              isApproved: Boolean(doc.isApproved),
            }
          : undefined;
      },
    }),
    async (req, res, next) => {
      try {
        const body = req.body as { clientSynopsis: string };
        const updated = (await hearingRepo.updateById(
          String(req.params.id),
          { $set: { clientSynopsis: body.clientSynopsis } },
          { context: req.tenant },
        )) as StoredDoc;
        sendSuccess(res, {
          id: updated._id.toHexString(),
          clientSynopsis: updated.clientSynopsis,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // 4. SEARCH endpoint (zero unassigned project titles/counts leak)
  app.get(
    '/api/v1/search/matters',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('PROJECT_MASTER', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        const filter = buildProjectScopedFilter(scope, q ? { title: new RegExp(q, 'i') } : {}, {
          projectField: '_id',
        });
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const safeDocs = filterRecordsByProjectScope(docs, scope, (d) => d._id);
        sendSuccess(res, {
          items: safeDocs.map((d) => ({
            id: d._id.toHexString(),
            fileNumber: d.fileNumber,
            title: d.title,
          })),
          total: safeDocs.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // 5. REPORT endpoint (BaseTenantRepository.aggregate + prependProjectScopedAggregationMatch)
  app.get(
    '/api/v1/reports/project-summary',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('REPORTS_LEDGERS', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const pipeline = prependProjectScopedAggregationMatch(
          scope,
          [
            {
              $group: {
                _id: null,
                projectCount: { $sum: 1 },
                totalBilledNumeric: { $sum: '$billedTotalNumeric' },
              },
            },
          ],
          { projectField: '_id' },
        );
        const rows = (await projectRepo.aggregate(pipeline, {
          context: req.tenant,
        })) as Array<{ projectCount?: number; totalBilledNumeric?: number }>;
        sendSuccess(res, {
          projectCount: rows[0]?.projectCount ?? 0,
          totalBilledNumeric: rows[0]?.totalBilledNumeric ?? 0,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // 6. SYNC EXPORT endpoint (project-scoped + field-redacted)
  app.get(
    '/api/v1/exports/projects',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('REPORTS_LEDGERS', 'EXPORT', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const rawRequested =
          typeof req.query.projectIds === 'string'
            ? req.query.projectIds.split(',').filter(Boolean)
            : undefined;
        const scopedIds = resolveScopedProjectFilterIds(scope, rawRequested);
        const filter = buildProjectScopedFilter(
          scope,
          scopedIds !== null ? { _id: { $in: scopedIds.map((id) => new Types.ObjectId(id)) } } : {},
          { projectField: '_id' },
        );
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const rawRows = docs.map((d) => ({
          projectId: d._id.toHexString(),
          fileNumber: d.fileNumber,
          title: d.title,
          internalSynopsis: d.internalSynopsis,
        }));
        const scopedRows = filterExportRowsByProjectScope(rawRows, scope, 'projectId');
        const redactedRows = redactExportRows(scopedRows, req.authz!.effectiveFieldVisibility);
        sendSuccess(res, { rows: redactedRows, total: redactedRows.length });
      } catch (err) {
        next(err);
      }
    },
  );

  // Optional projectId allowed route check
  app.get(
    '/api/v1/internal-activities-check',
    ...firmAuth,
    requireAssignedProjectAccess(
      (req) => (typeof req.query.projectId === 'string' ? req.query.projectId : undefined),
      { lookup: projectScopeLookup, allowMissingProjectId: true },
    ),
    (_req, res) => {
      sendSuccess(res, { ok: true });
    },
  );

  app.use(createErrorHandler(logger));

  const tokenFor = (userId: string) => {
    const u = users.get(userId)!;
    return signFirmAccessToken(
      {
        sub: u.id,
        firmId: u.firmId,
        firmCode: 'FA',
        sid: '660000000000000000000999',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
  };

  return {
    app,
    assignments,
    users,
    projectRepo,
    capturedReportPipelines,
    projectScopeLookup,
    permissionService,
    jobVerifier,
    tx1Id: tx1Id.toHexString(),
    tx2Id: tx2Id.toHexString(),
    tokenFor,
  };
}

describe('P018.2 cross-endpoint assigned-project scoping & async worker suite (TEN-007)', () => {
  it('enforces project scoping across list, detail, transaction, search, report, and sync export endpoints with neutral 404 & OOS-16 hygiene', async () => {
    const h = buildHarness();
    const adminToken = h.tokenFor(ADMIN_A);
    const assocToken = h.tokenFor(ASSOC_A);
    const clerkToken = h.tokenFor(CLERK_A);

    // Accessor fails closed when attachProjectScope was omitted
    expect(
      (
        await request(h.app)
          .get('/api/v1/missing-scope-check')
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(403);

    // Optional projectId allowed when omitted; denied 404 when unassigned
    expect(
      (
        await request(h.app)
          .get('/api/v1/internal-activities-check')
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(h.app)
          .get(`/api/v1/internal-activities-check?projectId=${P2}`)
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(404);

    // 1. LIST
    const adminList = await request(h.app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.total).toBe(3);

    const assocList = await request(h.app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocList.status).toBe(200);
    expect(assocList.body.data.total).toBe(1);
    expect(assocList.body.data.items[0].id).toBe(P1);

    const clerkList = await request(h.app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${clerkToken}`);
    expect(clerkList.status).toBe(200);
    expect(clerkList.body.data.total).toBe(0);
    expect(clerkList.body.data.items).toEqual([]);

    // 2. DETAIL (neutral 404 identical across unassigned P2, cross-firm P4, and nonexistent)
    const assocP1 = await request(h.app)
      .get(`/api/v1/projects/${P1}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocP1.status).toBe(200);

    const assocP2 = await request(h.app)
      .get(`/api/v1/projects/${P2}`)
      .set('Authorization', `Bearer ${assocToken}`);
    const assocP4 = await request(h.app)
      .get(`/api/v1/projects/${P4_FIRM_B}`)
      .set('Authorization', `Bearer ${assocToken}`);
    const assocMissing = await request(h.app)
      .get(`/api/v1/projects/${P_MISSING}`)
      .set('Authorization', `Bearer ${assocToken}`);

    for (const res of [assocP2, assocP4, assocMissing]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
      expect(res.body.error.message).toBe('Resource not found');
    }

    // 3. TRANSACTIONS (list, create, edit + restrict-only override)
    const assocTxList = await request(h.app)
      .get('/api/v1/court-transactions')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocTxList.status).toBe(200);
    expect(assocTxList.body.data.total).toBe(1);
    expect(assocTxList.body.data.items[0].projectId).toBe(P1);

    const assocTxProbeP2 = await request(h.app)
      .get(`/api/v1/court-transactions?projectId=${P2}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocTxProbeP2.status).toBe(200);
    expect(assocTxProbeP2.body.data.total).toBe(0);

    expect(
      (
        await request(h.app)
          .post('/api/v1/court-transactions')
          .set('Authorization', `Bearer ${assocToken}`)
          .send({ projectId: P1, clientSynopsis: 'P1 filing' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(h.app)
          .post('/api/v1/court-transactions')
          .set('Authorization', `Bearer ${assocToken}`)
          .send({ projectId: P2, clientSynopsis: 'Unauthorized P2' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/court-transactions/${h.tx2Id}`)
          .set('Authorization', `Bearer ${assocToken}`)
          .send({ clientSynopsis: 'Tamper P2' })
      ).status,
    ).toBe(404);

    // Apply project-level restrict-only override { COURT_TRANSACTIONS: { EDIT: false } } on P1
    h.assignments.set(`${FIRM_A}:${ASSOC_A}:${P1}`, {
      id: 'pa-assoc-p1',
      assignmentRole: 'associate',
      permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
    });
    const restrictedPatch = await request(h.app)
      .patch(`/api/v1/court-transactions/${h.tx1Id}`)
      .set('Authorization', `Bearer ${assocToken}`)
      .send({ clientSynopsis: 'Blocked edit' });
    expect(restrictedPatch.status).toBe(403);
    expect(restrictedPatch.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

    // GET still works cleanly on P1
    expect(
      (
        await request(h.app)
          .get('/api/v1/court-transactions')
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(200);

    // 4. SEARCH (matching keyword "Alpha" across P1, P2, and Firm B P4)
    const adminSearch = await request(h.app)
      .get('/api/v1/search/matters?q=Alpha')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminSearch.status).toBe(200);
    expect(adminSearch.body.data.total).toBe(2);

    const assocSearch = await request(h.app)
      .get('/api/v1/search/matters?q=Alpha')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocSearch.status).toBe(200);
    expect(assocSearch.body.data.total).toBe(1);
    expect(assocSearch.body.data.items[0].title).toBe('Alpha Corp Appeal');
    expect(JSON.stringify(assocSearch.body)).not.toContain('Alpha Tax Writ');
    expect(JSON.stringify(assocSearch.body)).not.toContain('Alpha Rival Firm');

    // 5. REPORT (BaseTenantRepository.aggregate + prependProjectScopedAggregationMatch)
    const adminReport = await request(h.app)
      .get('/api/v1/reports/project-summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminReport.status).toBe(200);
    expect(adminReport.body.data).toEqual({ projectCount: 3, totalBilledNumeric: 600 });

    const assocReport = await request(h.app)
      .get('/api/v1/reports/project-summary')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocReport.status).toBe(200);
    expect(assocReport.body.data).toEqual({ projectCount: 1, totalBilledNumeric: 100 });

    // Confirm exact pipeline order: firmId match BEFORE projectId $in match BEFORE $group
    const assocPipeline = h.capturedReportPipelines[1] as unknown as Array<Record<string, unknown>>;
    expect(assocPipeline[0]).toHaveProperty('$match.firmId');
    expect(assocPipeline[1]).toHaveProperty('$match._id.$in');
    expect(assocPipeline[2]).toHaveProperty('$group');

    // 6a. SYNC EXPORT (passing P1,P2 strictly returns P1 only)
    const assocExport = await request(h.app)
      .get(`/api/v1/exports/projects?projectIds=${P1},${P2}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocExport.status).toBe(200);
    expect(assocExport.body.data.total).toBe(1);
    expect(assocExport.body.data.rows[0].projectId).toBe(P1);

    // OOS-16 hygiene check across responses & errors
    for (const sample of [assocList.body, assocP2.body, assocSearch.body, assocExport.body]) {
      expect(JSON.stringify(sample).toLowerCase()).not.toMatch(
        /ipaddress|useragent|deviceid|passwordhash/,
      );
    }
  });

  it('re-verifies live project_assignments inside async export worker and fails closed when unassigned post-enqueue', async () => {
    const h = buildHarness();
    const queue = new InProcessJobQueue();
    const artifacts: Array<Record<string, unknown>[]> = [];

    const assocCtx = buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        firmId: FIRM_A,
        firmCode: 'FA',
        actorId: ASSOC_A,
        sessionId: 'sess-job-ps',
        userType: 'user',
        roleTemplateId: TPL_ASSOC,
        authzVersion: 1,
        mustResetPassword: false,
      },
      { requestId: 'req-job-ps', correlationId: 'corr-job-ps' },
    );

    const handler = createTenantJobHandler<{ projectIds: string[] }>(
      async (data, context) => {
        const docs = (await h.projectRepo.findMany(
          { _id: { $in: data.projectIds.map((id) => new Types.ObjectId(id)) } },
          { context },
        )) as StoredDoc[];
        artifacts.push(
          docs.map((d) => ({ projectId: d._id.toHexString(), fileNumber: d.fileNumber })),
        );
      },
      {
        verifier: h.jobVerifier,
        authorizeJob: createProjectScopedRbacJobAuthorizer(h.permissionService, {
          module: 'REPORTS_LEDGERS',
          action: 'EXPORT',
          projectScopeLookup: h.projectScopeLookup,
          getProjectIds: (data) => data.projectIds,
          requireExplicitProjectIds: true,
        }),
      },
    );

    queue.registerHandler('export.excel', handler);

    // 1. Authorized single-project export succeeds
    const okJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [P1] },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(okJob.jobId))?.status).toBe('completed');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toEqual([{ projectId: P1, fileNumber: 'FA-26-001' }]);

    // 2. Multi-project export including unassigned P2 fails closed (zero artifact)
    const mixedJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [P1, P2] },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(mixedJob.jobId))?.status).toBe('failed');
    expect(artifacts).toHaveLength(1);

    // 3. Unassigning P1 post-enqueue fails closed (zero artifact) — same authzVersion live check
    h.assignments.delete(`${FIRM_A}:${ASSOC_A}:${P1}`);
    const revokedLiveJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [P1] },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(revokedLiveJob.jobId))?.status).toBe('failed');
    expect(artifacts).toHaveLength(1);

    // 4. With authzVersion bump also fails closed (zero artifact)
    h.users.get(ASSOC_A)!.authzVersion = 2;
    const revokedBumpedJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [P1] },
      { context: assocCtx },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await queue.getJobStatus(revokedBumpedJob.jobId))?.status).toBe('failed');
    expect(artifacts).toHaveLength(1);

    await queue.close();
  });
});
