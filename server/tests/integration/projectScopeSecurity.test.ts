import express from 'express';
import { type Model, type PipelineStage, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createLogger } from '@/config/logger.js';
import { InProcessJobQueue, type JobStatusRecord } from '@/config/queue.js';
import { COLLECTIONS } from '@/constants/collections.js';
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
  resolveAssignedProjectScope,
  resolveScopedProjectFilterIds,
} from '@/utils/projectScope.js';
import {
  type ExportColumnMeta,
  filterExportColumns,
  redactExportRows,
} from '@/utils/sensitiveFieldRedaction.js';
import { buildTenantContextFromAuth } from '@/utils/tenantContext.js';

import { matchesMongoFilter } from '../helpers/multiFirmIsolationHarness.js';

const JWT_CONFIG: JwtConfig = {
  firmAccessSecret: 's'.repeat(64),
  firmRefreshSecret: 't'.repeat(64),
  platformAccessSecret: 'u'.repeat(64),
  platformRefreshSecret: 'v'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const FIRM_A = '670000000000000000000001';
const FIRM_B = '670000000000000000000002';

const ADMIN_A = '670000000000000000000101';
const ASSOC_A = '670000000000000000000102';
const CLERK_A = '670000000000000000000103';

const TPL_ADMIN = '670000000000000000000801';
const TPL_ASSOC = '670000000000000000000802';
const TPL_CLERK = '670000000000000000000803';

const A1 = '670000000000000000000501';
const A2 = '670000000000000000000502';
const A3 = '670000000000000000000503';
const B1 = '670000000000000000000504';
const RANDOM_MISSING = '6700000000000000000005ff';

const TX_A1 = '670000000000000000000701';
const TX_A2 = '670000000000000000000702';
const TX_A3 = '670000000000000000000703';
const TX_B1 = '670000000000000000000704';
const TX_MISSING = '6700000000000000000007ff';

const DOC_A1 = '670000000000000000000601';
const DOC_A2 = '670000000000000000000602';
const DOC_A3 = '670000000000000000000603';
const DOC_B1 = '670000000000000000000604';
const DOC_MISSING = '6700000000000000000006ff';

const UNIQUE_TITLE_A1 = 'Orion Solar Assigned Writ';
const UNIQUE_TITLE_A2 = 'Zephyr Secret Merger Injunction';
const UNIQUE_TITLE_A3 = 'Quasar Former Assignment Appeal';
const UNIQUE_TITLE_B1 = 'Valkyrie CrossFirm Rival Dispute';

const SENSITIVE_EXPORT_KEYS = [
  'internalSynopsis',
  'counselPayableAmount',
  'feeSnapshot',
  'grandTotal',
  'accrualProfitLoss',
  'pan',
  'gstin',
  'bankAccountNumber',
] as const;

const EXPORT_COLUMNS: readonly ExportColumnMeta[] = [
  { key: 'projectId', label: 'Project ID' },
  { key: 'fileNumber', label: 'File Number' },
  { key: 'title', label: 'Title' },
  { key: 'internalSynopsis', label: 'Internal Synopsis' },
  { key: 'counselPayableAmount', label: 'Counsel Payable' },
  { key: 'feeSnapshot', label: 'Fee Snapshot' },
  { key: 'grandTotal', label: 'Grand Total' },
  { key: 'accrualProfitLoss', label: 'Accrual P&L' },
  { key: 'pan', label: 'PAN' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'bankAccountNumber', label: 'Bank Account' },
];

const FORBIDDEN_HYGIENE_KEYS = [
  'ip',
  'ipAddress',
  'userAgent',
  'deviceId',
  'passwordHash',
] as const;

interface StoredDoc extends Record<string, unknown> {
  _id: Types.ObjectId;
  firmId: Types.ObjectId;
  projectId?: Types.ObjectId | null;
  isDeleted?: boolean;
}

interface AssignmentHistoryRow {
  id: string;
  firmId: string;
  userId: string;
  projectId: string;
  assignmentRole: 'caseManager' | 'associate' | 'clerk';
  permissionsOverride: ActiveProjectAssignmentAuthzRecord['permissionsOverride'];
  assignedAt: Date;
  unassignedAt: Date | null;
  unassignReason: string | null;
}

interface WorkerExportArtifact {
  jobId: string;
  actorId: string;
  firmId: string;
  columns: ExportColumnMeta[];
  rows: Array<Record<string, unknown>>;
}

function preset(key: (typeof STARTER_ROLE_TEMPLATE_PRESETS)[number]['key']) {
  return STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === key)!;
}

function runInMemoryPipeline(
  docs: StoredDoc[],
  pipeline: PipelineStage[],
): Record<string, unknown>[] {
  let rows: Record<string, unknown>[] = docs.map((d) => ({ ...d }));

  for (const rawStage of pipeline) {
    const stage = rawStage as unknown as Record<string, unknown>;
    if ('$match' in stage && stage.$match && typeof stage.$match === 'object') {
      const matchSpec = stage.$match as Record<string, unknown>;
      rows = rows.filter((row) => matchesMongoFilter(row, matchSpec));
      continue;
    }
    if ('$group' in stage && stage.$group && typeof stage.$group === 'object') {
      const spec = stage.$group as Record<string, unknown>;
      const groups = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const keySpec = spec._id;
        const keyVal =
          typeof keySpec === 'string' && keySpec.startsWith('$') ? row[keySpec.slice(1)] : keySpec;
        const groupKey =
          keyVal instanceof Types.ObjectId ? keyVal.toHexString() : String(keyVal ?? 'null');
        const bucket = groups.get(groupKey) ?? { _id: keyVal };
        for (const [outField, expr] of Object.entries(spec)) {
          if (outField === '_id') continue;
          const sumExpr = (expr as { $sum?: unknown }).$sum;
          const prev = typeof bucket[outField] === 'number' ? (bucket[outField] as number) : 0;
          if (typeof sumExpr === 'number') {
            bucket[outField] = prev + sumExpr;
          } else if (typeof sumExpr === 'string' && sumExpr.startsWith('$')) {
            const rawVal = row[sumExpr.slice(1)];
            bucket[outField] = prev + (typeof rawVal === 'number' ? rawVal : 0);
          }
        }
        groups.set(groupKey, bucket);
      }
      rows = [...groups.values()];
    }
  }

  return rows;
}

function makeChain(execFn: () => unknown) {
  const chain = {
    sort: () => chain,
    skip: () => chain,
    limit: () => chain,
    session: () => chain,
    populate: () => chain,
    lean: () => chain,
    exec: async () => execFn(),
  };
  return chain;
}

function makeTenantRepo<TDoc extends { firmId: Types.ObjectId }>(
  collectionName: string,
  store: StoredDoc[],
  capturedPipelines?: PipelineStage[][],
) {
  const modelStub = {
    collection: { name: collectionName },
    findOne: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((row) => matchesMongoFilter(row, filter));
        return hit ? { ...hit } : null;
      }),
    find: (filter: Record<string, unknown>) =>
      makeChain(() =>
        store.filter((row) => matchesMongoFilter(row, filter)).map((r) => ({ ...r })),
      ),
    countDocuments: (filter: Record<string, unknown>) =>
      makeChain(() => store.filter((row) => matchesMongoFilter(row, filter)).length),
    exists: (filter: Record<string, unknown>) =>
      makeChain(() => {
        const hit = store.find((row) => matchesMongoFilter(row, filter));
        return hit ? { _id: hit._id } : null;
      }),
    async create(docs: Record<string, unknown>[]) {
      return docs.map((input) => {
        const created: StoredDoc = {
          ...input,
          _id: input._id instanceof Types.ObjectId ? input._id : new Types.ObjectId(),
          firmId: input.firmId as Types.ObjectId,
          isDeleted: false,
        };
        store.push(created);
        return { ...created };
      });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) =>
      makeChain(() => {
        const hit = store.find((row) => matchesMongoFilter(row, filter));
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

function assertNoForbiddenHygieneKeys(value: unknown, path = 'root'): void {
  if (value === null || value === undefined || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoForbiddenHygieneKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    expect(
      FORBIDDEN_HYGIENE_KEYS.includes(key as (typeof FORBIDDEN_HYGIENE_KEYS)[number]),
      `Forbidden key "${key}" found at ${path}.${key}`,
    ).toBe(false);
    assertNoForbiddenHygieneKeys(entry, `${path}.${key}`);
  }
}

async function waitForJobTerminal(
  queue: InProcessJobQueue,
  jobId: string,
): Promise<JobStatusRecord> {
  for (let i = 0; i < 60; i += 1) {
    const status = await queue.getJobStatus(jobId);
    if (status && (status.status === 'completed' || status.status === 'failed')) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

function buildSecurityHarness() {
  const firmAId = new Types.ObjectId(FIRM_A);
  const firmBId = new Types.ObjectId(FIRM_B);

  const projectsStore: StoredDoc[] = [
    {
      _id: new Types.ObjectId(A1),
      firmId: firmAId,
      fileNumber: 'FA/2026-27/001',
      title: UNIQUE_TITLE_A1,
      status: 'active',
      summaryNumeric: 1000,
      internalSynopsis: 'A1 privileged strategy',
      counselPayableAmount: '25000.00',
      feeSnapshot: { head: 'appearance', amount: '25000.00' },
      grandTotal: '118000.00',
      accrualProfitLoss: '73000.00',
      pan: 'ABCDE1234F',
      gstin: '27ABCDE1234F1Z5',
      bankAccountNumber: '123456789012',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(A2),
      firmId: firmAId,
      fileNumber: 'FA/2026-27/002',
      title: UNIQUE_TITLE_A2,
      status: 'active',
      summaryNumeric: 2000,
      internalSynopsis: 'A2 ultra secret strategy',
      counselPayableAmount: '60000.00',
      feeSnapshot: { head: 'appearance', amount: '60000.00' },
      grandTotal: '236000.00',
      accrualProfitLoss: '140000.00',
      pan: 'BCDEF2345G',
      gstin: '27BCDEF2345G1Z6',
      bankAccountNumber: '223456789012',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(A3),
      firmId: firmAId,
      fileNumber: 'FA/2026-27/003',
      title: UNIQUE_TITLE_A3,
      status: 'active',
      summaryNumeric: 3000,
      internalSynopsis: 'A3 historical confidential strategy',
      counselPayableAmount: '40000.00',
      feeSnapshot: { head: 'drafting', amount: '40000.00' },
      grandTotal: '354000.00',
      accrualProfitLoss: '200000.00',
      pan: 'CDEFG3456H',
      gstin: '27CDEFG3456H1Z7',
      bankAccountNumber: '323456789012',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(B1),
      firmId: firmBId,
      fileNumber: 'FB/2026-27/001',
      title: UNIQUE_TITLE_B1,
      status: 'active',
      summaryNumeric: 99999,
      internalSynopsis: 'B1 rival firm secret',
      counselPayableAmount: '99999.00',
      feeSnapshot: { head: 'appearance', amount: '99999.00' },
      grandTotal: '999999.00',
      accrualProfitLoss: '888888.00',
      pan: 'ZZZZZ9999Z',
      gstin: '07ZZZZZ9999Z1Z9',
      bankAccountNumber: '999988887777',
      isDeleted: false,
    },
  ];

  const hearingsStore: StoredDoc[] = [
    {
      _id: new Types.ObjectId(TX_A1),
      firmId: firmAId,
      projectId: new Types.ObjectId(A1),
      status: 'active',
      title: UNIQUE_TITLE_A1,
      clientSynopsis: 'A1 hearing adjourned',
      internalSynopsis: 'A1 hearing privileged note',
      counselPayableAmount: '25000.00',
      feeSnapshot: { head: 'appearance', amount: '25000.00' },
      grandTotal: '118000.00',
      accrualProfitLoss: '73000.00',
      pan: 'ABCDE1234F',
      gstin: '27ABCDE1234F1Z5',
      bankAccountNumber: '123456789012',
      createdBy: ASSOC_A,
      isApproved: false,
      summaryNumeric: 100,
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(TX_A2),
      firmId: firmAId,
      projectId: new Types.ObjectId(A2),
      status: 'active',
      title: UNIQUE_TITLE_A2,
      clientSynopsis: 'A2 secret hearing',
      internalSynopsis: 'A2 hearing secret note',
      counselPayableAmount: '60000.00',
      feeSnapshot: { head: 'appearance', amount: '60000.00' },
      grandTotal: '236000.00',
      accrualProfitLoss: '140000.00',
      pan: 'BCDEF2345G',
      gstin: '27BCDEF2345G1Z6',
      bankAccountNumber: '223456789012',
      createdBy: ADMIN_A,
      isApproved: false,
      summaryNumeric: 200,
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(TX_A3),
      firmId: firmAId,
      projectId: new Types.ObjectId(A3),
      status: 'active',
      title: UNIQUE_TITLE_A3,
      clientSynopsis: 'A3 former hearing',
      internalSynopsis: 'A3 hearing former note',
      counselPayableAmount: '40000.00',
      feeSnapshot: { head: 'drafting', amount: '40000.00' },
      grandTotal: '354000.00',
      accrualProfitLoss: '200000.00',
      pan: 'CDEFG3456H',
      gstin: '27CDEFG3456H1Z7',
      bankAccountNumber: '323456789012',
      createdBy: ADMIN_A,
      isApproved: false,
      summaryNumeric: 300,
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(TX_B1),
      firmId: firmBId,
      projectId: new Types.ObjectId(B1),
      status: 'active',
      title: UNIQUE_TITLE_B1,
      clientSynopsis: 'B1 rival hearing',
      internalSynopsis: 'B1 rival secret note',
      counselPayableAmount: '99999.00',
      createdBy: '670000000000000000000201',
      isApproved: false,
      summaryNumeric: 9000,
      isDeleted: false,
    },
    // Null-project row (e.g., internal activity without linked project)
    {
      _id: new Types.ObjectId('670000000000000000000790'),
      firmId: firmAId,
      projectId: null,
      status: 'active',
      title: 'Firm-wide unlinked internal note',
      clientSynopsis: 'Internal only',
      summaryNumeric: 50,
      isDeleted: false,
    },
  ];

  const documentsStore: StoredDoc[] = [
    {
      _id: new Types.ObjectId(DOC_A1),
      firmId: firmAId,
      projectId: new Types.ObjectId(A1),
      fileName: 'a1-petition.pdf',
      storageKey: 'firm-a/a1-petition.pdf',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(DOC_A2),
      firmId: firmAId,
      projectId: new Types.ObjectId(A2),
      fileName: 'a2-secret-brief.pdf',
      storageKey: 'firm-a/a2-secret-brief.pdf',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(DOC_A3),
      firmId: firmAId,
      projectId: new Types.ObjectId(A3),
      fileName: 'a3-former-order.pdf',
      storageKey: 'firm-a/a3-former-order.pdf',
      isDeleted: false,
    },
    {
      _id: new Types.ObjectId(DOC_B1),
      firmId: firmBId,
      projectId: new Types.ObjectId(B1),
      fileName: 'b1-rival-doc.pdf',
      storageKey: 'firm-b/b1-rival-doc.pdf',
      isDeleted: false,
    },
  ];

  const capturedPipelines: PipelineStage[][] = [];
  const projectRepo = makeTenantRepo<{ firmId: Types.ObjectId }>(
    COLLECTIONS.PROJECTS,
    projectsStore,
    capturedPipelines,
  );
  const hearingRepo = makeTenantRepo<{ firmId: Types.ObjectId }>(
    COLLECTIONS.COURT_TRANSACTIONS,
    hearingsStore,
  );
  const documentRepo = makeTenantRepo<{ firmId: Types.ObjectId }>(
    COLLECTIONS.DOCUMENTS,
    documentsStore,
  );

  // Explicit least-privilege templates with all 6 sensitive flags FALSE for Associate A & Clerk A
  const assocPerms = structuredClone(preset('seniorAssociate').permissions);
  assocPerms.COURT_TRANSACTIONS.EDIT = false; // enables genuine L-08 creatorEditException test
  assocPerms.REPORTS_LEDGERS.EXPORT = true;
  assocPerms.REPORTS_LEDGERS.VIEW = true;
  assocPerms.CLIENT_BILLING.APPROVE = false;

  const clerkPerms = structuredClone(preset('courtClerk').permissions);
  clerkPerms.REPORTS_LEDGERS.VIEW = true;
  clerkPerms.REPORTS_LEDGERS.EXPORT = true;
  clerkPerms.DOCUMENTS.VIEW = true;

  const allFalseVisibility = {
    canViewInternalSynopsis: false,
    canViewCounselFees: false,
    canViewBillingTotals: false,
    canViewProjectProfitLoss: false,
    canViewTaxAndBankDetails: false,
    canViewAuditDiffs: false,
  };

  const templates = new Map<string, PermissionRoleTemplateRecord>([
    [
      TPL_ADMIN,
      {
        id: TPL_ADMIN,
        firmId: FIRM_A,
        name: 'Firm Admin',
        isActive: true,
        permissions: structuredClone(preset('firmAdmin').permissions),
        fieldVisibilityDefaults: {
          canViewInternalSynopsis: true,
          canViewCounselFees: true,
          canViewBillingTotals: true,
          canViewProjectProfitLoss: true,
          canViewTaxAndBankDetails: true,
          canViewAuditDiffs: true,
        },
      },
    ],
    [
      TPL_ASSOC,
      {
        id: TPL_ASSOC,
        firmId: FIRM_A,
        name: 'Associate Restricted',
        isActive: true,
        permissions: assocPerms,
        fieldVisibilityDefaults: { ...allFalseVisibility },
      },
    ],
    [
      TPL_CLERK,
      {
        id: TPL_CLERK,
        firmId: FIRM_A,
        name: 'Clerk Zero Assignments',
        isActive: true,
        permissions: clerkPerms,
        fieldVisibilityDefaults: { ...allFalseVisibility },
      },
    ],
  ]);

  // Deliberately poison Associate A's `assignedProjectIdsCache` with [A1, A2, A3]
  // to prove live `project_assignments` strictly supersedes stale cache!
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
        fieldVisibility: { ...allFalseVisibility },
        assignedProjectIdsCache: [A1, A2, A3],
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
        fieldVisibility: { ...allFalseVisibility },
        assignedProjectIdsCache: [A1, A2],
      },
    ],
  ]);

  // Live project_assignments history:
  // - Associate A: ACTIVE on A1; ENDED historical row on A3; NEVER assigned A2.
  // - Clerk A: ZERO active assignments.
  const assignmentHistory: AssignmentHistoryRow[] = [
    {
      id: 'pa-assoc-a1-active',
      firmId: FIRM_A,
      userId: ASSOC_A,
      projectId: A1,
      assignmentRole: 'associate',
      permissionsOverride: null,
      assignedAt: new Date('2026-12-01T08:00:00.000Z'),
      unassignedAt: null,
      unassignReason: null,
    },
    {
      id: 'pa-assoc-a3-ended',
      firmId: FIRM_A,
      userId: ASSOC_A,
      projectId: A3,
      assignmentRole: 'associate',
      permissionsOverride: null,
      assignedAt: new Date('2026-11-01T08:00:00.000Z'),
      unassignedAt: new Date('2026-12-10T08:00:00.000Z'),
      unassignReason: 'Transferred to another desk',
    },
  ];

  const projectScopeLookup: ProjectScopeLookupPort = {
    async listActiveProjectIdsForUser(firmId, userId) {
      return [
        ...new Set(
          assignmentHistory
            .filter(
              (row) => row.firmId === firmId && row.userId === userId && row.unassignedAt === null,
            )
            .map((row) => row.projectId),
        ),
      ];
    },
  };

  const evalStore: PermissionEvaluationStore = {
    async findFirmStatus(firmId) {
      return firmId === FIRM_A || firmId === FIRM_B ? { id: firmId, status: 'active' } : null;
    },
    async findUserAuthzRecord(firmId, userId) {
      const user = users.get(userId);
      return user && user.firmId === firmId ? { ...user } : null;
    },
    async findRoleTemplate(firmId, roleTemplateId) {
      const tpl = templates.get(roleTemplateId);
      return tpl && tpl.firmId === firmId ? { ...tpl } : null;
    },
    async findActiveProjectAssignment(firmId, userId, projectId) {
      const active = assignmentHistory.find(
        (row) =>
          row.firmId === firmId &&
          row.userId === userId &&
          row.projectId === projectId &&
          row.unassignedAt === null,
      );
      if (!active) return null;
      return {
        id: active.id,
        assignmentRole: active.assignmentRole,
        permissionsOverride: active.permissionsOverride,
      };
    },
  };

  const jobVerifier: TenantJobIdentityVerifier = {
    async findFirmById(firmId) {
      const hex = firmId.toHexString();
      return hex === FIRM_A ? { id: FIRM_A, firmCode: 'FA', status: 'active' } : null;
    },
    async findFirmUserById(firmId, actorUserId) {
      const u = users.get(actorUserId.toHexString());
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

  const toProjectExportRow = (d: StoredDoc) => ({
    projectId: d._id.toHexString(),
    fileNumber: d.fileNumber,
    title: d.title,
    internalSynopsis: d.internalSynopsis,
    counselPayableAmount: d.counselPayableAmount,
    feeSnapshot: d.feeSnapshot,
    grandTotal: d.grandTotal,
    accrualProfitLoss: d.accrualProfitLoss,
    pan: d.pan,
    gstin: d.gstin,
    bankAccountNumber: d.bankAccountNumber,
  });

  // LIST / DETAIL / NESTED / SEARCH
  app.get(
    '/api/v1/projects',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('PROJECT_MASTER', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const requestedProjectId =
          typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
        const rawFilter = requestedProjectId ? { _id: new Types.ObjectId(requestedProjectId) } : {};
        const filter = buildProjectScopedFilter(scope, rawFilter, { projectField: '_id' });
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const safe = filterRecordsByProjectScope(docs, scope, (d) => d._id);
        sendSuccess(res, {
          items: safe.map((d) => redactResponseForRequest(req, toProjectExportRow(d))),
          total: safe.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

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
        sendSuccess(res, redactResponseForRequest(req, toProjectExportRow(doc)));
      } catch (err) {
        next(err);
      }
    },
  );

  app.get(
    '/api/v1/projects/:projectId/hearings',
    ...firmAuth,
    requireAssignedProjectAccess((req) => String(req.params.projectId), {
      lookup: projectScopeLookup,
    }),
    requirePermission('COURT_TRANSACTIONS', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({ projectId: String(req.params.projectId) }),
    }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const filter = buildProjectScopedFilter(scope, {
          projectId: new Types.ObjectId(String(req.params.projectId)),
        });
        const docs = (await hearingRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        sendSuccess(res, {
          items: docs.map((d) =>
            redactResponseForRequest(req, {
              id: d._id.toHexString(),
              projectId: (d.projectId as Types.ObjectId).toHexString(),
              clientSynopsis: d.clientSynopsis,
              internalSynopsis: d.internalSynopsis,
            }),
          ),
          total: docs.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  app.get(
    '/api/v1/projects/:projectId/documents',
    ...firmAuth,
    requireAssignedProjectAccess((req) => String(req.params.projectId), {
      lookup: projectScopeLookup,
    }),
    requirePermission('DOCUMENTS', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({ projectId: String(req.params.projectId) }),
    }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const filter = buildProjectScopedFilter(scope, {
          projectId: new Types.ObjectId(String(req.params.projectId)),
        });
        const docs = (await documentRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        sendSuccess(res, {
          items: docs.map((d) => ({ id: d._id.toHexString(), fileName: d.fileName })),
          total: docs.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  app.get(
    '/api/v1/projects/:projectId/timeline',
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
        const scope = requireProjectScopeForRequest(req);
        const filter = buildProjectScopedFilter(scope, {
          projectId: new Types.ObjectId(String(req.params.projectId)),
        });
        const docs = (await hearingRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        sendSuccess(res, {
          events: docs.map((d) =>
            redactResponseForRequest(req, {
              id: d._id.toHexString(),
              summary: d.clientSynopsis,
              internalSynopsis: d.internalSynopsis,
            }),
          ),
          total: docs.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // TRANSACTIONS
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
        const rawFilter = requestedProjectId
          ? { projectId: new Types.ObjectId(requestedProjectId) }
          : {};
        const filter = buildProjectScopedFilter(scope, rawFilter);
        const docs = (await hearingRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        sendSuccess(res, {
          items: docs.map((d) => ({ id: d._id.toHexString() })),
          total: docs.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  app.get(
    '/api/v1/court-transactions/:txId',
    ...firmAuth,
    requireAssignedProjectAccess(
      async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.txId), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? (doc.projectId as Types.ObjectId | null) : null;
      },
      { lookup: projectScopeLookup },
    ),
    requirePermission('COURT_TRANSACTIONS', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.txId), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? { projectId: (doc.projectId as Types.ObjectId).toHexString() } : undefined;
      },
    }),
    async (req, res, next) => {
      try {
        const doc = (await hearingRepo.findByIdOrThrow(String(req.params.txId), {
          context: req.tenant,
        })) as StoredDoc;
        sendSuccess(
          res,
          redactResponseForRequest(req, {
            id: doc._id.toHexString(),
            projectId: (doc.projectId as Types.ObjectId).toHexString(),
            clientSynopsis: doc.clientSynopsis,
            internalSynopsis: doc.internalSynopsis,
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  app.patch(
    '/api/v1/court-transactions/:txId',
    ...firmAuth,
    requireAssignedProjectAccess(
      async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.txId), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? (doc.projectId as Types.ObjectId | null) : null;
      },
      { lookup: projectScopeLookup },
    ),
    requirePermission('COURT_TRANSACTIONS', 'EDIT', {
      permissionService,
      requireAssignedProject: true,
      allowCreatorEditException: true,
      resolveRecord: async (req) => {
        const doc = (await hearingRepo.findById(String(req.params.txId), {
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
        const updated = (await hearingRepo.updateById(
          String(req.params.txId),
          { $set: { clientSynopsis: (req.body as { clientSynopsis: string }).clientSynopsis } },
          { context: req.tenant },
        )) as StoredDoc;
        sendSuccess(res, { id: updated._id.toHexString(), clientSynopsis: updated.clientSynopsis });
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
            createdBy: req.tenant!.actorIdHex,
            isApproved: false,
            summaryNumeric: 1,
          },
          { context: req.tenant },
        )) as StoredDoc;
        sendSuccess(res, { id: created._id.toHexString(), projectId: body.projectId }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  // DOCUMENT DOWNLOAD
  app.get(
    '/api/v1/documents/:docId/download',
    ...firmAuth,
    requireAssignedProjectAccess(
      async (req) => {
        const doc = (await documentRepo.findById(String(req.params.docId), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? (doc.projectId as Types.ObjectId | null) : null;
      },
      { lookup: projectScopeLookup },
    ),
    requirePermission('DOCUMENTS', 'VIEW', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: async (req) => {
        const doc = (await documentRepo.findById(String(req.params.docId), {
          context: req.tenant,
        })) as StoredDoc | null;
        return doc ? { projectId: (doc.projectId as Types.ObjectId).toHexString() } : undefined;
      },
    }),
    async (req, res, next) => {
      try {
        const doc = (await documentRepo.findByIdOrThrow(String(req.params.docId), {
          context: req.tenant,
        })) as StoredDoc;
        sendSuccess(res, { id: doc._id.toHexString(), fileName: doc.fileName });
      } catch (err) {
        next(err);
      }
    },
  );

  // SEARCH
  app.get(
    '/api/v1/search',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('PROJECT_MASTER', 'VIEW', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
        const filter = buildProjectScopedFilter(scope, {}, { projectField: '_id' });
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const hits = filterRecordsByProjectScope(docs, scope, (d) => d._id).filter((d) =>
          q
            ? String(d.title ?? '')
                .toLowerCase()
                .includes(q)
            : true,
        );
        sendSuccess(res, {
          items: hits.map((d) => ({ id: d._id.toHexString(), title: d.title })),
          total: hits.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // CLIENT BILLING APPROVE (non-elevation test)
  app.post(
    '/api/v1/invoices/:projectId/approve',
    ...firmAuth,
    requireAssignedProjectAccess((req) => String(req.params.projectId), {
      lookup: projectScopeLookup,
    }),
    requirePermission('CLIENT_BILLING', 'APPROVE', {
      permissionService,
      requireAssignedProject: true,
      resolveRecord: (req) => ({
        projectId: String(req.params.projectId),
        createdBy: ADMIN_A,
      }),
    }),
    (_req, res) => {
      sendSuccess(res, { approved: true });
    },
  );

  // SYNC BULK EXPORTS (projects + transactions, intersect & strict modes, RBAC-007 columns+rows)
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
        const rejectOutOfScope = req.query.strict === 'true';
        const scopedIds = resolveScopedProjectFilterIds(scope, rawRequested, {
          rejectOutOfScope,
          notFoundBehavior: 'notFound',
        });
        const rawFilter =
          scopedIds !== null ? { _id: { $in: scopedIds.map((id) => new Types.ObjectId(id)) } } : {};
        const filter = buildProjectScopedFilter(scope, rawFilter, { projectField: '_id' });
        const docs = (await projectRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const scopedRows = filterExportRowsByProjectScope(
          docs.map(toProjectExportRow),
          scope,
          'projectId',
        );
        const flags = req.authz!.effectiveFieldVisibility;
        sendSuccess(res, {
          columns: filterExportColumns(EXPORT_COLUMNS, flags),
          rows: redactExportRows(scopedRows, flags),
          total: scopedRows.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  app.get(
    '/api/v1/exports/transactions',
    ...firmAuth,
    attachProjectScope(projectScopeLookup),
    requirePermission('REPORTS_LEDGERS', 'EXPORT', { permissionService }),
    async (req, res, next) => {
      try {
        const scope = requireProjectScopeForRequest(req);
        const filter = buildProjectScopedFilter(scope, {});
        const docs = (await hearingRepo.findMany(filter, { context: req.tenant })) as StoredDoc[];
        const rawRows = docs.map((d) => ({
          projectId: d.projectId instanceof Types.ObjectId ? d.projectId.toHexString() : null,
          fileNumber: d._id.toHexString(),
          title: d.title,
          internalSynopsis: d.internalSynopsis,
          counselPayableAmount: d.counselPayableAmount,
          feeSnapshot: d.feeSnapshot,
          grandTotal: d.grandTotal,
          accrualProfitLoss: d.accrualProfitLoss,
          pan: d.pan,
          gstin: d.gstin,
          bankAccountNumber: d.bankAccountNumber,
        }));
        const scopedRows = filterExportRowsByProjectScope(rawRows, scope, 'projectId');
        const flags = req.authz!.effectiveFieldVisibility;
        sendSuccess(res, {
          columns: filterExportColumns(EXPORT_COLUMNS, flags),
          rows: redactExportRows(scopedRows, flags),
          total: scopedRows.length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // KPI / FINANCIAL SUMMARY AGGREGATION
  app.get(
    '/api/v1/dashboard/kpi-summary',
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
                totalSummaryNumeric: { $sum: '$summaryNumeric' },
              },
            },
          ],
          { projectField: '_id' },
        );
        const rows = (await projectRepo.aggregate(pipeline, {
          context: req.tenant,
        })) as Array<{ projectCount?: number; totalSummaryNumeric?: number }>;
        sendSuccess(res, {
          projectCount: rows[0]?.projectCount ?? 0,
          totalSummaryNumeric: rows[0]?.totalSummaryNumeric ?? 0,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Assignment history read check (for re-assignment test)
  app.get('/api/v1/test-assignment-history', ...firmAuth, (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'active';
    const userId = typeof req.query.userId === 'string' ? req.query.userId : req.tenant!.actorIdHex;
    const rows = assignmentHistory.filter(
      (r) =>
        r.firmId === req.tenant!.firmIdHex &&
        r.userId === userId &&
        (status === 'all' ||
          (status === 'active' ? r.unassignedAt === null : r.unassignedAt !== null)),
    );
    sendSuccess(res, { items: rows, total: rows.length });
  });

  app.use(createErrorHandler(logger));

  const tokenFor = (userId: string) => {
    const u = users.get(userId)!;
    return signFirmAccessToken(
      {
        sub: u.id,
        firmId: u.firmId,
        firmCode: 'FA',
        sid: '670000000000000000000999',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      JWT_CONFIG,
    );
  };

  const contextFor = (userId: string) => {
    const u = users.get(userId)!;
    return buildTenantContextFromAuth(
      {
        actorType: 'firmUser',
        actorId: u.id,
        firmId: u.firmId,
        firmCode: 'FA',
        sessionId: '670000000000000000000999',
        userType: u.userType,
        roleTemplateId: u.roleTemplateId,
        authzVersion: u.authzVersion,
        mustResetPassword: false,
      },
      {
        requestId: `req-sec-${userId.slice(-3)}`,
        correlationId: `req-sec-${userId.slice(-3)}`,
        source: 'httpSession',
      },
    );
  };

  return {
    app,
    users,
    assignmentHistory,
    projectRepo,
    hearingRepo,
    capturedPipelines,
    projectScopeLookup,
    permissionService,
    jobVerifier,
    toProjectExportRow,
    tokenFor,
    contextFor,
  };
}

describe('P018.4 adversarial negative security suite — unassigned ID guessing & bulk export leakage (TEN-007, RBAC-007, RPT-03, OOS-16)', () => {
  it('Group 1 — returns identical neutral 404 across A2, A3 (former), B1 (cross-firm), and random missing IDs with zero existence side-channel', async () => {
    const h = buildSecurityHarness();
    const assocToken = h.tokenFor(ASSOC_A);
    const clerkToken = h.tokenFor(CLERK_A);

    // Sanity check: Associate A CAN access actively assigned A1 despite poisoned cache [A1, A2, A3]
    const a1Ok = await request(h.app)
      .get(`/api/v1/projects/${A1}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(a1Ok.status).toBe(200);
    expect(a1Ok.body.data.projectId).toBe(A1);

    const projectProbes = [A2, A3, B1, RANDOM_MISSING];
    const txProbes = [TX_A2, TX_A3, TX_B1, TX_MISSING];
    const docProbes = [DOC_A2, DOC_A3, DOC_B1, DOC_MISSING];

    for (const [label, token] of [
      ['Associate A', assocToken],
      ['Clerk A', clerkToken],
    ] as const) {
      const baselines: string[] = [];

      for (const targetProjectId of projectProbes) {
        const detail = await request(h.app)
          .get(`/api/v1/projects/${targetProjectId}`)
          .set('Authorization', `Bearer ${token}`);
        const hearings = await request(h.app)
          .get(`/api/v1/projects/${targetProjectId}/hearings`)
          .set('Authorization', `Bearer ${token}`);
        const docs = await request(h.app)
          .get(`/api/v1/projects/${targetProjectId}/documents`)
          .set('Authorization', `Bearer ${token}`);
        const timeline = await request(h.app)
          .get(`/api/v1/projects/${targetProjectId}/timeline`)
          .set('Authorization', `Bearer ${token}`);
        const createTx = await request(h.app)
          .post('/api/v1/court-transactions')
          .set('Authorization', `Bearer ${token}`)
          .send({ projectId: targetProjectId, clientSynopsis: 'Probe insert' });

        for (const res of [detail, hearings, docs, timeline, createTx]) {
          expect(res.status, `${label} ${targetProjectId}`).toBe(404);
          expect(res.body.error.code).toBe('NOT_FOUND');
          expect(res.body.error.message).toBe('Resource not found');
          assertNoForbiddenHygieneKeys(res.body);
          const raw = JSON.stringify(res.body);
          expect(raw).not.toContain(UNIQUE_TITLE_A2);
          expect(raw).not.toContain(UNIQUE_TITLE_A3);
          expect(raw).not.toContain(UNIQUE_TITLE_B1);
        }
        baselines.push(`${detail.status}:${detail.body.error.code}:${detail.body.error.message}`);
      }

      // Exact identical neutral fingerprint across unassigned, former, cross-firm, and nonexistent
      expect(new Set(baselines).size).toBe(1);

      for (const txId of txProbes) {
        const getTx = await request(h.app)
          .get(`/api/v1/court-transactions/${txId}`)
          .set('Authorization', `Bearer ${token}`);
        const patchTx = await request(h.app)
          .patch(`/api/v1/court-transactions/${txId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ clientSynopsis: 'Tamper' });
        for (const res of [getTx, patchTx]) {
          expect(res.status).toBe(404);
          expect(res.body.error.code).toBe('NOT_FOUND');
          expect(res.body.error.message).toBe('Resource not found');
          assertNoForbiddenHygieneKeys(res.body);
        }
      }

      for (const docId of docProbes) {
        const dl = await request(h.app)
          .get(`/api/v1/documents/${docId}/download`)
          .set('Authorization', `Bearer ${token}`);
        expect(dl.status).toBe(404);
        expect(dl.body.error.code).toBe('NOT_FOUND');
        expect(dl.body.error.message).toBe('Resource not found');
        assertNoForbiddenHygieneKeys(dl.body);
      }

      // Query & search tampering return 0 hits without leaking total firm count
      const qProj = await request(h.app)
        .get(`/api/v1/projects?projectId=${A2}`)
        .set('Authorization', `Bearer ${token}`);
      expect(qProj.status).toBe(200);
      expect(qProj.body.data).toEqual({ items: [], total: 0 });

      const qTx = await request(h.app)
        .get(`/api/v1/court-transactions?projectId=${A2}`)
        .set('Authorization', `Bearer ${token}`);
      expect(qTx.status).toBe(200);
      expect(qTx.body.data).toEqual({ items: [], total: 0 });

      for (const secretTitle of [UNIQUE_TITLE_A2, UNIQUE_TITLE_A3, UNIQUE_TITLE_B1]) {
        const search = await request(h.app)
          .get(`/api/v1/search?q=${encodeURIComponent(secretTitle)}`)
          .set('Authorization', `Bearer ${token}`);
        expect(search.status).toBe(200);
        expect(search.body.data).toEqual({ items: [], total: 0 });
      }
    }

    // Clerk A (0 active assignments) gets [] / total 0 on every list/search endpoint (never firm-wide fallback)
    expect(
      (await request(h.app).get('/api/v1/projects').set('Authorization', `Bearer ${clerkToken}`))
        .body.data,
    ).toEqual({ items: [], total: 0 });
    expect(
      (
        await request(h.app)
          .get('/api/v1/court-transactions')
          .set('Authorization', `Bearer ${clerkToken}`)
      ).body.data,
    ).toEqual({ items: [], total: 0 });
    expect(
      (await request(h.app).get('/api/v1/search').set('Authorization', `Bearer ${clerkToken}`)).body
        .data,
    ).toEqual({ items: [], total: 0 });
  });

  it('Group 2 — blocks sync & async bulk export leakage, enforces RBAC-007 redaction on rows+columns, and stops post-enqueue races', async () => {
    const h = buildSecurityHarness();
    const adminToken = h.tokenFor(ADMIN_A);
    const assocToken = h.tokenFor(ASSOC_A);
    const clerkToken = h.tokenFor(CLERK_A);

    // Sync unfiltered bulk exports
    const assocProjExp = await request(h.app)
      .get('/api/v1/exports/projects')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocProjExp.status).toBe(200);
    expect(assocProjExp.body.data.total).toBe(1);
    expect(assocProjExp.body.data.rows.map((r: { projectId: string }) => r.projectId)).toEqual([
      A1,
    ]);
    const assocColKeys = (assocProjExp.body.data.columns as ExportColumnMeta[]).map((c) => c.key);
    for (const sensitiveKey of SENSITIVE_EXPORT_KEYS) {
      expect(assocColKeys).not.toContain(sensitiveKey);
      expect(assocProjExp.body.data.rows[0]).not.toHaveProperty(sensitiveKey);
    }
    const assocRaw = JSON.stringify(assocProjExp.body);
    expect(assocRaw).not.toContain(UNIQUE_TITLE_A2);
    expect(assocRaw).not.toContain(UNIQUE_TITLE_A3);
    expect(assocRaw).not.toContain(UNIQUE_TITLE_B1);
    expect(assocRaw).not.toContain('236000.00');
    expect(assocRaw).not.toContain('354000.00');
    expect(assocRaw).not.toContain('999999.00');
    assertNoForbiddenHygieneKeys(assocProjExp.body);

    const assocTxExp = await request(h.app)
      .get('/api/v1/exports/transactions')
      .set('Authorization', `Bearer ${assocToken}`);
    expect(assocTxExp.status).toBe(200);
    expect(assocTxExp.body.data.total).toBe(1);
    expect(assocTxExp.body.data.rows[0].projectId).toBe(A1);
    for (const sensitiveKey of SENSITIVE_EXPORT_KEYS) {
      expect(assocTxExp.body.data.rows[0]).not.toHaveProperty(sensitiveKey);
    }

    // Clerk A (0 assignments) receives 0 rows on unfiltered bulk exports
    const clerkProjExp = await request(h.app)
      .get('/api/v1/exports/projects')
      .set('Authorization', `Bearer ${clerkToken}`);
    expect(clerkProjExp.status).toBe(200);
    expect(clerkProjExp.body.data.total).toBe(0);
    expect(clerkProjExp.body.data.rows).toEqual([]);

    const clerkTxExp = await request(h.app)
      .get('/api/v1/exports/transactions')
      .set('Authorization', `Bearer ${clerkToken}`);
    expect(clerkTxExp.status).toBe(200);
    expect(clerkTxExp.body.data.total).toBe(0);
    expect(clerkTxExp.body.data.rows).toEqual([]);

    // Firm Admin A receives all 3 Firm A projects & full sensitive columns/fields, ZERO Firm B
    const adminProjExp = await request(h.app)
      .get('/api/v1/exports/projects')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminProjExp.status).toBe(200);
    expect(adminProjExp.body.data.total).toBe(3);
    const adminIds = (adminProjExp.body.data.rows as Array<{ projectId: string }>).map(
      (r) => r.projectId,
    );
    expect(adminIds.sort()).toEqual([A1, A2, A3].sort());
    expect(JSON.stringify(adminProjExp.body)).not.toContain(UNIQUE_TITLE_B1);
    const adminColKeys = (adminProjExp.body.data.columns as ExportColumnMeta[]).map((c) => c.key);
    for (const sensitiveKey of SENSITIVE_EXPORT_KEYS) {
      expect(adminColKeys).toContain(sensitiveKey);
      expect(adminProjExp.body.data.rows[0]).toHaveProperty(sensitiveKey);
    }

    // Sync mixed/tampered IDs: intersect mode vs strict rejectOutOfScope mode
    const mixedIntersect = await request(h.app)
      .get(`/api/v1/exports/projects?projectIds=${A1},${A2},${A3},${B1}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(mixedIntersect.status).toBe(200);
    expect(mixedIntersect.body.data.total).toBe(1);
    expect(mixedIntersect.body.data.rows[0].projectId).toBe(A1);

    const mixedStrict = await request(h.app)
      .get(`/api/v1/exports/projects?projectIds=${A1},${A2},${A3},${B1}&strict=true`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(mixedStrict.status).toBe(404);
    expect(mixedStrict.body.error.code).toBe('NOT_FOUND');
    expect(mixedStrict.body.error.message).toBe('Resource not found');

    // Async InProcessJobQueue worker bulk export checks
    const queue = new InProcessJobQueue();
    const artifacts: WorkerExportArtifact[] = [];

    const workerHandler = createTenantJobHandler<{ projectIds?: string[] }>(
      async (data, ctx, job) => {
        const snapshot = await h.permissionService.loadActorAuthzSnapshot(ctx);
        const scope = await resolveAssignedProjectScope(h.projectScopeLookup, ctx);
        const scopedIds = resolveScopedProjectFilterIds(scope, data.projectIds, {
          rejectOutOfScope: true,
          notFoundBehavior: 'forbidden',
        });
        const rawFilter =
          scopedIds !== null ? { _id: { $in: scopedIds.map((id) => new Types.ObjectId(id)) } } : {};
        const filter = buildProjectScopedFilter(scope, rawFilter, { projectField: '_id' });
        const docs = (await h.projectRepo.findMany(filter, { context: ctx })) as StoredDoc[];
        const safeDocs: StoredDoc[] = [];
        for (const doc of docs) {
          if (ctx.userType === 'firmAdmin') {
            safeDocs.push(doc);
            continue;
          }
          const evalRes = await h.permissionService.evaluate({
            module: 'REPORTS_LEDGERS',
            action: 'EXPORT',
            record: { projectId: doc._id.toHexString() },
            requireAssignedProject: true,
            explicitContext: ctx,
          });
          if (evalRes.allowed) {
            safeDocs.push(doc);
          }
        }
        const scopedRows = filterExportRowsByProjectScope(
          safeDocs.map(h.toProjectExportRow),
          scope,
          'projectId',
        );
        artifacts.push({
          jobId: job.jobId,
          actorId: ctx.actorIdHex,
          firmId: ctx.firmIdHex,
          columns: filterExportColumns(EXPORT_COLUMNS, snapshot.effectiveFieldVisibility),
          rows: redactExportRows(scopedRows, snapshot.effectiveFieldVisibility) as Array<
            Record<string, unknown>
          >,
        });
      },
      {
        verifier: h.jobVerifier,
        authorizeJob: createProjectScopedRbacJobAuthorizer<{ projectIds?: string[] }>(
          h.permissionService,
          {
            module: 'REPORTS_LEDGERS',
            action: 'EXPORT',
            projectScopeLookup: h.projectScopeLookup,
            getProjectIds: (data) => data.projectIds,
          },
        ),
      },
    );

    queue.registerHandler('export.excel', workerHandler);

    // 1. Unfiltered worker export for Associate A (ignores poisoned cache [A1, A2, A3] -> strictly redacted A1)
    const unfilteredJob = await enqueueTenantJob(
      queue,
      'export.excel',
      {},
      { context: h.contextFor(ASSOC_A) },
    );
    expect((await waitForJobTerminal(queue, unfilteredJob.jobId)).status).toBe('completed');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.rows.map((r) => r.projectId)).toEqual([A1]);
    for (const sensitiveKey of SENSITIVE_EXPORT_KEYS) {
      expect(artifacts[0]!.columns.map((c) => c.key)).not.toContain(sensitiveKey);
      expect(artifacts[0]!.rows[0]).not.toHaveProperty(sensitiveKey);
    }
    assertNoForbiddenHygieneKeys(artifacts[0]);

    // 2. Mixed worker exports [A1, A2], [A1, A3], [A1, B1] -> fail closed, 0 new artifacts
    const countBeforeMixed = artifacts.length;
    for (const badIds of [
      [A1, A2],
      [A1, A3],
      [A1, B1],
    ]) {
      const mixedJob = await enqueueTenantJob(
        queue,
        'export.excel',
        { projectIds: badIds },
        { context: h.contextFor(ASSOC_A) },
      );
      expect((await waitForJobTerminal(queue, mixedJob.jobId)).status).toBe('failed');
    }
    expect(artifacts).toHaveLength(countBeforeMixed);

    // 3. Clerk A (0 active assignments) unfiltered worker export -> strictly 0 rows (zero leakage)
    const clerkJob = await enqueueTenantJob(
      queue,
      'export.excel',
      {},
      { context: h.contextFor(CLERK_A) },
    );
    expect((await waitForJobTerminal(queue, clerkJob.jobId)).status).toBe('completed');
    const clerkArtifact = artifacts.find((a) => a.jobId === clerkJob.jobId)!;
    expect(clerkArtifact.rows).toEqual([]);

    // 4a. Post-enqueue race A (explicit projectIds): restrict-only override WITHOUT authzVersion bump -> fails closed (0 artifacts)
    const countBeforeRestrictNoBump = artifacts.length;
    const a1Row = h.assignmentHistory.find((r) => r.id === 'pa-assoc-a1-active')!;
    a1Row.permissionsOverride = { REPORTS_LEDGERS: { EXPORT: false } };
    const restrictJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [A1] },
      { context: h.contextFor(ASSOC_A) },
    );
    expect((await waitForJobTerminal(queue, restrictJob.jobId)).status).toBe('failed');
    expect(artifacts).toHaveLength(countBeforeRestrictNoBump);

    // 4b. Post-enqueue race A (unfiltered {}): restrict-only override WITHOUT authzVersion bump -> 0 A1 rows emitted
    const unfilteredRestrictJob = await enqueueTenantJob(
      queue,
      'export.excel',
      {},
      { context: h.contextFor(ASSOC_A) },
    );
    expect((await waitForJobTerminal(queue, unfilteredRestrictJob.jobId)).status).toBe('completed');
    const unfilteredRestrictArtifact = artifacts.find(
      (a) => a.jobId === unfilteredRestrictJob.jobId,
    )!;
    expect(unfilteredRestrictArtifact.rows).toEqual([]);
    a1Row.permissionsOverride = null;

    // 5. Post-enqueue race B: live unassignment WITHOUT authzVersion bump -> fails closed (0 artifacts)
    const countBeforeUnassignNoBump = artifacts.length;
    a1Row.unassignedAt = new Date('2026-12-31T09:00:00.000Z');
    a1Row.unassignReason = 'Race test without authz bump';
    const unassignRaceJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [A1] },
      { context: h.contextFor(ASSOC_A) },
    );
    expect((await waitForJobTerminal(queue, unassignRaceJob.jobId)).status).toBe('failed');
    expect(artifacts).toHaveLength(countBeforeUnassignNoBump);

    // 6. Post-enqueue race C: restore A1, enqueue, then bump authzVersion (real service lifecycle) -> fails closed (0 artifacts)
    a1Row.unassignedAt = null;
    a1Row.unassignReason = null;
    const ctxBeforeBump = h.contextFor(ASSOC_A);
    const staleJob = await enqueueTenantJob(
      queue,
      'export.excel',
      { projectIds: [A1] },
      { context: ctxBeforeBump },
    );
    // Simulate Firm Admin unassigning A1 (retains history + increments authzVersion)
    a1Row.unassignedAt = new Date('2026-12-31T09:30:00.000Z');
    a1Row.unassignReason = 'Real unassign lifecycle';
    h.users.get(ASSOC_A)!.authzVersion += 1;

    expect((await waitForJobTerminal(queue, staleJob.jobId)).status).toBe('failed');
    expect(artifacts).toHaveLength(countBeforeUnassignNoBump);
    const finalStatus = await queue.getJobStatus(staleJob.jobId);
    assertNoForbiddenHygieneKeys(finalStatus);

    await queue.close();
  });

  it('Group 3 — resists query-operator escapes ($or/$ne/$nin/$nor), excludes null-project rows by default, and scopes KPI aggregations', async () => {
    const h = buildSecurityHarness();
    const assocCtx = h.contextFor(ASSOC_A);
    const assocScope = await resolveAssignedProjectScope(h.projectScopeLookup, assocCtx);

    const adversarialFilters: Array<Record<string, unknown>> = [
      { $or: [{ projectId: new Types.ObjectId(A2) }, { status: 'active' }] },
      { projectId: { $ne: new Types.ObjectId(A1) } },
      { projectId: { $nin: [] } },
      { $nor: [{ projectId: new Types.ObjectId(A1) }] },
    ];

    for (const callerFilter of adversarialFilters) {
      const scoped = buildProjectScopedFilter(assocScope, callerFilter);
      const rows = (await h.hearingRepo.findMany(scoped, { context: assocCtx })) as StoredDoc[];
      for (const row of rows) {
        expect(row.projectId).toBeInstanceOf(Types.ObjectId);
        expect((row.projectId as Types.ObjectId).toHexString()).toBe(A1);
      }
      // Explicitly verify zero A2, A3, B1, or null-project rows returned
      expect(
        rows.some(
          (r) =>
            r.projectId === null ||
            (r.projectId instanceof Types.ObjectId &&
              [A2, A3, B1].includes(r.projectId.toHexString())),
        ),
      ).toBe(false);
    }

    // Default includeNullProject: false excludes the null-project row from Associate A
    const defaultScopedHearings = (await h.hearingRepo.findMany(
      buildProjectScopedFilter(assocScope, {}),
      { context: assocCtx },
    )) as StoredDoc[];
    expect(defaultScopedHearings.map((r) => r._id.toHexString())).toEqual([TX_A1]);

    // KPI / financial summary aggregation strictly scoped per persona
    const assocKpi = await request(h.app)
      .get('/api/v1/dashboard/kpi-summary')
      .set('Authorization', `Bearer ${h.tokenFor(ASSOC_A)}`);
    expect(assocKpi.status).toBe(200);
    expect(assocKpi.body.data).toEqual({ projectCount: 1, totalSummaryNumeric: 1000 });

    const clerkKpi = await request(h.app)
      .get('/api/v1/dashboard/kpi-summary')
      .set('Authorization', `Bearer ${h.tokenFor(CLERK_A)}`);
    expect(clerkKpi.status).toBe(200);
    expect(clerkKpi.body.data).toEqual({ projectCount: 0, totalSummaryNumeric: 0 });

    const adminKpi = await request(h.app)
      .get('/api/v1/dashboard/kpi-summary')
      .set('Authorization', `Bearer ${h.tokenFor(ADMIN_A)}`);
    expect(adminKpi.status).toBe(200);
    expect(adminKpi.body.data).toEqual({ projectCount: 3, totalSummaryNumeric: 6000 });

    // First stage of Firm Admin / Associate pipeline is authoritative firmId match, followed by project scope for Associate
    const assocPipeline = h.capturedPipelines[0]!;
    expect(assocPipeline[0]).toEqual({
      $match: { firmId: new Types.ObjectId(FIRM_A), isDeleted: { $ne: true } },
    });
    expect(assocPipeline[1]).toEqual({
      $match: { _id: { $in: [new Types.ObjectId(A1)] } },
    });
  });

  it('Group 4 — enforces restrict-only override over L-08 creator edit, blocks tampered true elevation, restores re-assigned A3 keeping history, and maintains OOS-16 hygiene', async () => {
    const h = buildSecurityHarness();
    const assocToken = h.tokenFor(ASSOC_A);

    // Confirm creator edit (L-08) works BEFORE restrict-only override is added
    const editOk = await request(h.app)
      .patch(`/api/v1/court-transactions/${TX_A1}`)
      .set('Authorization', `Bearer ${assocToken}`)
      .send({ clientSynopsis: 'Creator updated draft' });
    expect(editOk.status).toBe(200);

    // Apply restrict-only override { COURT_TRANSACTIONS: { EDIT: false } } on A1 -> blocks even creator (L-08)
    const a1Row = h.assignmentHistory.find((r) => r.id === 'pa-assoc-a1-active')!;
    a1Row.permissionsOverride = {
      COURT_TRANSACTIONS: { EDIT: false },
      // Simulate tampered DB `true` grant on denied CLIENT_BILLING.APPROVE
      CLIENT_BILLING: { APPROVE: true as unknown as false },
    };

    const editBlocked = await request(h.app)
      .patch(`/api/v1/court-transactions/${TX_A1}`)
      .set('Authorization', `Bearer ${assocToken}`)
      .send({ clientSynopsis: 'Should be blocked' });
    expect(editBlocked.status).toBe(403);
    expect(editBlocked.body.error.code).toBe('FORBIDDEN');
    assertNoForbiddenHygieneKeys(editBlocked.body);

    // Tampered DB `true` never elevates denied CLIENT_BILLING.APPROVE
    const approveBlocked = await request(h.app)
      .post(`/api/v1/invoices/${A1}/approve`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(approveBlocked.status).toBe(403);
    expect(approveBlocked.body.error.code).toBe('FORBIDDEN');
    assertNoForbiddenHygieneKeys(approveBlocked.body);

    // Before re-assignment, A3 is still denied 404
    expect(
      (
        await request(h.app)
          .get(`/api/v1/projects/${A3}`)
          .set('Authorization', `Bearer ${assocToken}`)
      ).status,
    ).toBe(404);

    // Re-assign Associate A to A3 with a NEW active row while preserving the ended historical row
    h.assignmentHistory.push({
      id: 'pa-assoc-a3-reassigned',
      firmId: FIRM_A,
      userId: ASSOC_A,
      projectId: A3,
      assignmentRole: 'associate',
      permissionsOverride: null,
      assignedAt: new Date('2026-12-31T10:00:00.000Z'),
      unassignedAt: null,
      unassignReason: null,
    });

    const a3Restored = await request(h.app)
      .get(`/api/v1/projects/${A3}`)
      .set('Authorization', `Bearer ${assocToken}`);
    expect(a3Restored.status).toBe(200);
    expect(a3Restored.body.data.projectId).toBe(A3);
    assertNoForbiddenHygieneKeys(a3Restored.body);

    // Historical ended row for A3 is permanently retained alongside the new active row
    const historyRes = await request(h.app)
      .get(`/api/v1/test-assignment-history?status=all&userId=${ASSOC_A}`)
      .set('Authorization', `Bearer ${h.tokenFor(ADMIN_A)}`);
    expect(historyRes.status).toBe(200);
    const a3Rows = (historyRes.body.data.items as AssignmentHistoryRow[]).filter(
      (r) => r.projectId === A3,
    );
    expect(a3Rows).toHaveLength(2);
    expect(a3Rows.filter((r) => r.unassignedAt !== null)).toHaveLength(1);
    expect(a3Rows.filter((r) => r.unassignedAt === null)).toHaveLength(1);
    assertNoForbiddenHygieneKeys(historyRes.body);
  });
});
