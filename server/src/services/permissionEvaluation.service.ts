import type { Types } from 'mongoose';

import type {
  AccountStatus,
  FirmStatus,
  ProjectAssignmentRole,
  UserType,
} from '@/constants/enums.js';
import { ERROR_CODES, type ErrorCode } from '@/constants/errorCodes.js';
import {
  isActionApplicable,
  isPermissionActionCode,
  isPermissionModuleCode,
  type PermissionActionCode,
  type PermissionMatrix,
  type PermissionModuleCode,
} from '@/constants/permissions.js';
import {
  ProjectAssignmentModel,
  type ProjectRestrictOnlyOverrides,
} from '@/models/access/projectAssignment.model.js';
import { RoleTemplateModel } from '@/models/access/roleTemplate.model.js';
import { type UserFieldVisibility, UserModel } from '@/models/access/user.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import {
  isBlockedByPanelCeiling,
  resolveEffectivePermissionMatrix,
} from '@/utils/permissionResolution.js';
import {
  type FieldVisibilityFlags,
  redactSensitiveFields,
  type RedactSensitiveOptions,
  resolveEffectiveFieldVisibility,
} from '@/utils/sensitiveFieldRedaction.js';
import { getExecutionContext, type TenantContext } from '@/utils/tenantContext.js';
import { resolveServiceTenantContext } from '@/utils/tenantScope.js';

export type PermissionDenyReason =
  | 'UNAUTHENTICATED'
  | 'PLATFORM_CONTEXT_FORBIDDEN'
  | 'FIRM_INACTIVE'
  | 'USER_INACTIVE'
  | 'STALE_AUTHZ_VERSION'
  | 'MISSING_OR_INACTIVE_ROLE_TEMPLATE'
  | 'ACTION_NOT_APPLICABLE'
  | 'PANEL_CEILING_DENIED'
  | 'TENANT_MISMATCH'
  | 'PROJECT_NOT_ASSIGNED'
  | 'PROJECT_ASSIGNMENT_RESTRICTED'
  | 'RECORD_LOCKED'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'PERMISSION_DENIED';

export type PermissionGrantSource = 'template' | 'userAllowOverride' | 'creatorEditException';

export interface PermissionRecordContext {
  firmId?: string | Types.ObjectId | null;
  projectId?: string | Types.ObjectId | null;
  createdBy?: string | Types.ObjectId | null;
  requestedBy?: string | Types.ObjectId | null;
  isApproved?: boolean;
  isFinalized?: boolean;
  isInvoiceLocked?: boolean;
  isPosted?: boolean;
}

export interface EvaluatePermissionInput {
  module: PermissionModuleCode;
  action: PermissionActionCode;
  record?: PermissionRecordContext;
  requireAssignedProject?: boolean;
  allowCreatorEditException?: boolean;
  explicitContext?: Readonly<TenantContext>;
}

export interface PermissionFirmStatusRecord {
  id: string;
  status: FirmStatus;
}

export interface PermissionUserAuthzRecord {
  id: string;
  firmId: string;
  userType: UserType;
  status: AccountStatus;
  authzVersion: number;
  roleTemplateId: string;
  permissionOverrides: Record<string, Record<string, boolean>>;
  fieldVisibility?: Partial<UserFieldVisibility>;
  assignedProjectIdsCache: string[];
}

export interface PermissionRoleTemplateRecord {
  id: string;
  firmId: string;
  name: string;
  isActive: boolean;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults?: Partial<UserFieldVisibility>;
}

export interface ActiveProjectAssignmentAuthzRecord {
  id: string;
  assignmentRole: ProjectAssignmentRole;
  permissionsOverride: ProjectRestrictOnlyOverrides | null;
}

/**
 * Injectable live-state read port for the 9-step deterministic authorization
 * engine (`docs/04` Sec. C). Never loads `passwordHash` or token hashes.
 */
export interface PermissionEvaluationStore {
  findFirmStatus(firmId: string): Promise<PermissionFirmStatusRecord | null>;
  findUserAuthzRecord(firmId: string, userId: string): Promise<PermissionUserAuthzRecord | null>;
  findRoleTemplate(
    firmId: string,
    roleTemplateId: string,
  ): Promise<PermissionRoleTemplateRecord | null>;
  /**
   * Authoritative live `project_assignments` hook (wired in `P018.2`).
   * Supersedes `isProjectAssigned` and `users.assignedProjectIdsCache` when
   * supplied, and enforces restrict-only `permissionsOverride` denials.
   */
  findActiveProjectAssignment?(
    firmId: string,
    userId: string,
    projectId: string,
  ): Promise<ActiveProjectAssignmentAuthzRecord | null>;
  /**
   * Legacy fallback hook (`017.4` compatibility). Superseded whenever
   * `findActiveProjectAssignment` is implemented on the store.
   */
  isProjectAssigned?(firmId: string, userId: string, projectId: string): Promise<boolean>;
}

export interface PermissionEvaluationResult {
  allowed: boolean;
  module: PermissionModuleCode;
  action: PermissionActionCode;
  source?: PermissionGrantSource;
  denyReason?: PermissionDenyReason;
  errorCode?: ErrorCode;
  httpStatus?: number;
  firmId: string;
  actorId: string;
  userType: UserType;
  roleTemplateId?: string;
  authzVersion?: number;
  effectivePermissions?: PermissionMatrix;
  effectiveFieldVisibility?: FieldVisibilityFlags;
}

export interface ActorAuthzSnapshot {
  firmId: string;
  actorId: string;
  userType: UserType;
  roleTemplateId: string;
  authzVersion: number;
  effectivePermissions: PermissionMatrix;
  effectiveFieldVisibility: FieldVisibilityFlags;
}

export interface AuthorizedEvaluationSnapshot extends ActorAuthzSnapshot {
  source: PermissionGrantSource;
}

interface ResolvedStep1State {
  ctx: Readonly<TenantContext>;
  user: PermissionUserAuthzRecord;
}

interface ResolvedTemplateState extends ResolvedStep1State {
  roleTemplate: PermissionRoleTemplateRecord;
  effectivePermissions: PermissionMatrix;
  resolvedMatrix: ReturnType<typeof resolveEffectivePermissionMatrix>['resolvedMatrix'];
  effectiveFieldVisibility: FieldVisibilityFlags;
}

const DENY_DEFAULT_MESSAGES: Readonly<Record<PermissionDenyReason, string>> = Object.freeze({
  UNAUTHENTICATED: 'Authentication required',
  PLATFORM_CONTEXT_FORBIDDEN: 'Firm tenant context is required for private operations',
  FIRM_INACTIVE: 'Firm workspace is suspended or unavailable.',
  USER_INACTIVE: 'Account is inactive or unavailable.',
  STALE_AUTHZ_VERSION: 'Authorization state has changed. Please sign in again.',
  MISSING_OR_INACTIVE_ROLE_TEMPLATE: 'Assigned role template is missing or inactive.',
  ACTION_NOT_APPLICABLE: 'Requested action is not applicable for this module.',
  PANEL_CEILING_DENIED: 'Action is blocked by your panel security ceiling.',
  TENANT_MISMATCH: 'Resource does not belong to the active firm tenant.',
  PROJECT_NOT_ASSIGNED: 'Access denied: project is not assigned to this user.',
  PROJECT_ASSIGNMENT_RESTRICTED:
    'Access denied: project assignment restricts this action on the requested project.',
  RECORD_LOCKED: 'Record is approved, finalized, locked, or posted and cannot be modified.',
  SELF_APPROVAL_FORBIDDEN: 'Creators cannot approve their own records.',
  PERMISSION_DENIED: 'You do not have permission to perform this action.',
});

function normalizeIdHex(value: string | Types.ObjectId | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    return isValidObjectIdHex(value) ? value.toLowerCase() : null;
  }
  if (typeof value === 'object' && typeof value.toHexString === 'function') {
    return value.toHexString().toLowerCase();
  }
  return null;
}

function freezePermissionMatrix(matrix: PermissionMatrix): PermissionMatrix {
  const clone = {} as PermissionMatrix;
  for (const [mod, row] of Object.entries(matrix)) {
    clone[mod as PermissionModuleCode] = Object.freeze({ ...row });
  }
  return Object.freeze(clone);
}

function isRecordLocked(record: PermissionRecordContext | undefined): boolean {
  if (!record) return false;
  return (
    record.isApproved === true ||
    record.isFinalized === true ||
    record.isInvoiceLocked === true ||
    record.isPosted === true
  );
}

/**
 * Default Mongoose-backed store selecting strictly minimal authorization
 * metadata with `.lean()`. Never fetches `passwordHash` or token hashes (`OOS-16`).
 */
export function createMongoosePermissionEvaluationStore(): PermissionEvaluationStore {
  return {
    async findFirmStatus(firmId) {
      if (!isValidObjectIdHex(firmId)) return null;
      const firm = await PlatformFirmModel.findOne({ _id: toObjectId(firmId, 'firmId') })
        .select({ _id: 1, status: 1 })
        .lean()
        .exec();
      if (!firm) return null;
      return {
        id: firm._id.toHexString(),
        status: firm.status,
      };
    },

    async findUserAuthzRecord(firmId, userId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(userId)) return null;
      const user = await UserModel.findOne({
        _id: toObjectId(userId, 'userId'),
        firmId: toObjectId(firmId, 'firmId'),
      })
        .select({
          _id: 1,
          firmId: 1,
          userType: 1,
          status: 1,
          authzVersion: 1,
          roleTemplateId: 1,
          permissionOverrides: 1,
          fieldVisibility: 1,
          assignedProjectIdsCache: 1,
        })
        .lean()
        .exec();
      if (!user) return null;
      return {
        id: user._id.toHexString(),
        firmId: user.firmId.toHexString(),
        userType: user.userType,
        status: user.status,
        authzVersion: user.authzVersion,
        roleTemplateId: user.roleTemplateId.toHexString(),
        permissionOverrides: (user.permissionOverrides ?? {}) as Record<
          string,
          Record<string, boolean>
        >,
        fieldVisibility: user.fieldVisibility,
        assignedProjectIdsCache: (user.assignedProjectIdsCache ?? []).map((id) =>
          id.toHexString().toLowerCase(),
        ),
      };
    },

    async findRoleTemplate(firmId, roleTemplateId) {
      if (!isValidObjectIdHex(firmId) || !isValidObjectIdHex(roleTemplateId)) return null;
      const tpl = await RoleTemplateModel.findOne({
        _id: toObjectId(roleTemplateId, 'roleTemplateId'),
        firmId: toObjectId(firmId, 'firmId'),
      })
        .select({
          _id: 1,
          firmId: 1,
          name: 1,
          isActive: 1,
          permissions: 1,
          fieldVisibilityDefaults: 1,
        })
        .lean()
        .exec();
      if (!tpl) return null;
      return {
        id: tpl._id.toHexString(),
        firmId: tpl.firmId.toHexString(),
        name: tpl.name,
        isActive: tpl.isActive,
        permissions: tpl.permissions,
        fieldVisibilityDefaults: tpl.fieldVisibilityDefaults,
      };
    },

    async findActiveProjectAssignment(firmId, userId, projectId) {
      if (
        !isValidObjectIdHex(firmId) ||
        !isValidObjectIdHex(userId) ||
        !isValidObjectIdHex(projectId)
      ) {
        return null;
      }
      const assignment = await ProjectAssignmentModel.findOne({
        firmId: toObjectId(firmId, 'firmId'),
        userId: toObjectId(userId, 'userId'),
        projectId: toObjectId(projectId, 'projectId'),
        unassignedAt: null,
      })
        .select({ _id: 1, assignmentRole: 1, permissionsOverride: 1 })
        .lean()
        .exec();
      if (!assignment) {
        return null;
      }
      return {
        id: assignment._id.toHexString(),
        assignmentRole: assignment.assignmentRole,
        permissionsOverride: assignment.permissionsOverride ?? null,
      };
    },
  };
}

function buildDenyAppError(result: PermissionEvaluationResult): AppError {
  const errorCode = result.errorCode ?? ERROR_CODES.FORBIDDEN;
  const httpStatus = result.httpStatus ?? 403;
  const reason = result.denyReason ?? 'PERMISSION_DENIED';
  return new AppError({
    code: errorCode,
    message: DENY_DEFAULT_MESSAGES[reason],
    statusCode: httpStatus,
  });
}

function denyResult(params: {
  module: PermissionModuleCode;
  action: PermissionActionCode;
  denyReason: PermissionDenyReason;
  errorCode: ErrorCode;
  httpStatus: number;
  firmId: string;
  actorId: string;
  userType: UserType;
  roleTemplateId?: string;
  authzVersion?: number;
  effectivePermissions?: PermissionMatrix;
  effectiveFieldVisibility?: FieldVisibilityFlags;
}): PermissionEvaluationResult {
  return {
    allowed: false,
    module: params.module,
    action: params.action,
    denyReason: params.denyReason,
    errorCode: params.errorCode,
    httpStatus: params.httpStatus,
    firmId: params.firmId,
    actorId: params.actorId,
    userType: params.userType,
    ...(params.roleTemplateId !== undefined ? { roleTemplateId: params.roleTemplateId } : {}),
    ...(params.authzVersion !== undefined ? { authzVersion: params.authzVersion } : {}),
    ...(params.effectivePermissions !== undefined
      ? { effectivePermissions: params.effectivePermissions }
      : {}),
    ...(params.effectiveFieldVisibility !== undefined
      ? { effectiveFieldVisibility: params.effectiveFieldVisibility }
      : {}),
  };
}

/**
 * Deterministic 9-step fail-closed RBAC evaluation service implementing
 * `docs/04-personas-access-matrix-and-journeys.md` Section C (`AUTH-04`,
 * `AUTH-06`–`AUTH-08`, `RBAC-001`–`RBAC-007`, `TEN-007`, `L-08`, `L-11`).
 */
export function createPermissionEvaluationService(
  store: PermissionEvaluationStore = createMongoosePermissionEvaluationStore(),
) {
  function resolveContextForEval(
    explicitContext?: Readonly<TenantContext>,
  ):
    | { ok: true; ctx: Readonly<TenantContext> }
    | { ok: false; denyReason: PermissionDenyReason; errorCode: ErrorCode; httpStatus: number } {
    const active = getExecutionContext();
    if (active?.scope === 'platform') {
      return {
        ok: false,
        denyReason: 'PLATFORM_CONTEXT_FORBIDDEN',
        errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        httpStatus: 403,
      };
    }

    if (explicitContext !== undefined) {
      try {
        const ctx = resolveServiceTenantContext(explicitContext);
        return { ok: true, ctx };
      } catch {
        return {
          ok: false,
          denyReason: 'TENANT_MISMATCH',
          errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          httpStatus: 403,
        };
      }
    }

    if (!active) {
      return {
        ok: false,
        denyReason: 'UNAUTHENTICATED',
        errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        httpStatus: 403,
      };
    }

    try {
      const ctx = resolveServiceTenantContext();
      return { ok: true, ctx };
    } catch {
      return {
        ok: false,
        denyReason: 'TENANT_MISMATCH',
        errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        httpStatus: 403,
      };
    }
  }

  async function verifyStep1LiveIdentity(
    ctx: Readonly<TenantContext>,
  ): Promise<
    | { ok: true; state: ResolvedStep1State }
    | { ok: false; denyReason: PermissionDenyReason; errorCode: ErrorCode; httpStatus: number }
  > {
    const firmId = ctx.firmIdHex.toLowerCase();
    const actorId = ctx.actorIdHex.toLowerCase();

    const firm = await store.findFirmStatus(firmId);
    if (!firm || firm.id.toLowerCase() !== firmId || firm.status !== 'active') {
      return {
        ok: false,
        denyReason: 'FIRM_INACTIVE',
        errorCode: ERROR_CODES.FIRM_SUSPENDED,
        httpStatus: 403,
      };
    }

    const user = await store.findUserAuthzRecord(firmId, actorId);
    if (
      !user ||
      user.firmId.toLowerCase() !== firmId ||
      user.id.toLowerCase() !== actorId ||
      user.status !== 'active'
    ) {
      return {
        ok: false,
        denyReason: 'USER_INACTIVE',
        errorCode: ERROR_CODES.ACCOUNT_INACTIVE,
        httpStatus: 401,
      };
    }

    if (user.authzVersion !== ctx.authzVersion) {
      return {
        ok: false,
        denyReason: 'STALE_AUTHZ_VERSION',
        errorCode: ERROR_CODES.UNAUTHORIZED,
        httpStatus: 401,
      };
    }

    return { ok: true, state: { ctx, user } };
  }

  async function loadAndResolveTemplate(
    step1: ResolvedStep1State,
  ): Promise<
    | { ok: true; state: ResolvedTemplateState }
    | { ok: false; denyReason: PermissionDenyReason; errorCode: ErrorCode; httpStatus: number }
  > {
    const firmId = step1.ctx.firmIdHex.toLowerCase();
    const roleTemplate = await store.findRoleTemplate(firmId, step1.user.roleTemplateId);

    if (
      !roleTemplate ||
      roleTemplate.firmId.toLowerCase() !== firmId ||
      roleTemplate.isActive !== true
    ) {
      return {
        ok: false,
        denyReason: 'MISSING_OR_INACTIVE_ROLE_TEMPLATE',
        errorCode: ERROR_CODES.FORBIDDEN,
        httpStatus: 403,
      };
    }

    const { effectivePermissions, resolvedMatrix } = resolveEffectivePermissionMatrix({
      userType: step1.user.userType,
      templateMatrix: roleTemplate.permissions,
      overrides: step1.user.permissionOverrides,
    });

    const effectiveFieldVisibility = resolveEffectiveFieldVisibility({
      userType: step1.user.userType,
      templateDefaults: roleTemplate.fieldVisibilityDefaults,
      userFieldVisibility: step1.user.fieldVisibility,
    });

    return {
      ok: true,
      state: {
        ...step1,
        roleTemplate,
        effectivePermissions: freezePermissionMatrix(effectivePermissions),
        resolvedMatrix,
        effectiveFieldVisibility,
      },
    };
  }

  async function loadActorAuthzSnapshot(
    explicitContext?: Readonly<TenantContext>,
  ): Promise<Readonly<ActorAuthzSnapshot>> {
    const ctxResult = resolveContextForEval(explicitContext);
    if (!ctxResult.ok) {
      throw new AppError({
        code: ctxResult.errorCode,
        message: DENY_DEFAULT_MESSAGES[ctxResult.denyReason],
        statusCode: ctxResult.httpStatus,
      });
    }

    const step1 = await verifyStep1LiveIdentity(ctxResult.ctx);
    if (!step1.ok) {
      throw new AppError({
        code: step1.errorCode,
        message: DENY_DEFAULT_MESSAGES[step1.denyReason],
        statusCode: step1.httpStatus,
      });
    }

    const resolved = await loadAndResolveTemplate(step1.state);
    if (!resolved.ok) {
      throw new AppError({
        code: resolved.errorCode,
        message: DENY_DEFAULT_MESSAGES[resolved.denyReason],
        statusCode: resolved.httpStatus,
      });
    }

    return Object.freeze({
      firmId: ctxResult.ctx.firmIdHex.toLowerCase(),
      actorId: ctxResult.ctx.actorIdHex.toLowerCase(),
      userType: resolved.state.user.userType,
      roleTemplateId: resolved.state.roleTemplate.id,
      authzVersion: resolved.state.user.authzVersion,
      effectivePermissions: resolved.state.effectivePermissions,
      effectiveFieldVisibility: resolved.state.effectiveFieldVisibility,
    });
  }

  async function evaluate(input: EvaluatePermissionInput): Promise<PermissionEvaluationResult> {
    const { module, action, record } = input;

    // Step 1a: Verified firm execution context (fail closed)
    const ctxResult = resolveContextForEval(input.explicitContext);
    if (!ctxResult.ok) {
      return denyResult({
        module,
        action,
        denyReason: ctxResult.denyReason,
        errorCode: ctxResult.errorCode,
        httpStatus: ctxResult.httpStatus,
        firmId: '',
        actorId: '',
        userType: 'staff',
      });
    }

    const ctx = ctxResult.ctx;
    const firmId = ctx.firmIdHex.toLowerCase();
    const actorId = ctx.actorIdHex.toLowerCase();

    // Step 1b: Live firm status, user status, and authzVersion verification
    const step1 = await verifyStep1LiveIdentity(ctx);
    if (!step1.ok) {
      return denyResult({
        module,
        action,
        denyReason: step1.denyReason,
        errorCode: step1.errorCode,
        httpStatus: step1.httpStatus,
        firmId,
        actorId,
        userType: ctx.userType,
      });
    }

    const { user } = step1.state;

    // Step 2 & Step 4: Canonical code + N/A applicability (RBAC-006) + Panel hard ceiling (RBAC-005)
    if (
      !isPermissionModuleCode(module) ||
      !isPermissionActionCode(action) ||
      !isActionApplicable(module, action)
    ) {
      return denyResult({
        module,
        action,
        denyReason: 'ACTION_NOT_APPLICABLE',
        errorCode: ERROR_CODES.ACTION_NOT_APPLICABLE,
        httpStatus: 403,
        firmId,
        actorId,
        userType: user.userType,
        authzVersion: user.authzVersion,
      });
    }

    if (isBlockedByPanelCeiling(user.userType, module)) {
      return denyResult({
        module,
        action,
        denyReason: 'PANEL_CEILING_DENIED',
        errorCode: ERROR_CODES.PANEL_CEILING_DENIED,
        httpStatus: 403,
        firmId,
        actorId,
        userType: user.userType,
        authzVersion: user.authzVersion,
      });
    }

    // Step 3, 4, 5 & 8: Single active role template (RBAC-001), override precedence (RBAC-002),
    // and resolved sensitive-field visibility snapshot (RBAC-007)
    const templateState = await loadAndResolveTemplate(step1.state);
    if (!templateState.ok) {
      return denyResult({
        module,
        action,
        denyReason: templateState.denyReason,
        errorCode: templateState.errorCode,
        httpStatus: templateState.httpStatus,
        firmId,
        actorId,
        userType: user.userType,
        authzVersion: user.authzVersion,
      });
    }

    const { roleTemplate, effectivePermissions, resolvedMatrix, effectiveFieldVisibility } =
      templateState.state;

    const commonMeta = {
      module,
      action,
      firmId,
      actorId,
      userType: user.userType,
      roleTemplateId: roleTemplate.id,
      authzVersion: user.authzVersion,
      effectivePermissions,
      effectiveFieldVisibility,
    };

    // Step 6: Mandatory record tenant boundary
    if (record?.firmId !== undefined && record.firmId !== null) {
      const recordFirmIdHex = normalizeIdHex(record.firmId);
      if (!recordFirmIdHex || recordFirmIdHex !== firmId) {
        return denyResult({
          ...commonMeta,
          denyReason: 'TENANT_MISMATCH',
          errorCode: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
          httpStatus: 403,
        });
      }
    }

    // Step 7: Assigned-project scope check (TEN-007, P018-ready)
    const shouldCheckProjectScope =
      user.userType !== 'firmAdmin' &&
      (input.requireAssignedProject === true ||
        (record?.projectId !== undefined &&
          record.projectId !== null &&
          input.requireAssignedProject !== false));

    if (shouldCheckProjectScope) {
      const projectIdHex = normalizeIdHex(record?.projectId);
      if (!projectIdHex) {
        return denyResult({
          ...commonMeta,
          denyReason: 'PROJECT_NOT_ASSIGNED',
          errorCode: ERROR_CODES.FORBIDDEN,
          httpStatus: 403,
        });
      }

      if (store.findActiveProjectAssignment) {
        const activeAssignment = await store.findActiveProjectAssignment(
          firmId,
          actorId,
          projectIdHex,
        );
        if (!activeAssignment) {
          return denyResult({
            ...commonMeta,
            denyReason: 'PROJECT_NOT_ASSIGNED',
            errorCode: ERROR_CODES.FORBIDDEN,
            httpStatus: 403,
          });
        }
        // Project-level overrides are strictly restrict-only (ERD 5.5):
        // explicit `false` denies unconditionally (even over template, user allow,
        // and creatorEditException). Any tampered `true` value is ignored.
        const rawOverrideMap = activeAssignment.permissionsOverride as
          Record<string, Record<string, unknown> | undefined> | null | undefined;
        if (rawOverrideMap && typeof rawOverrideMap === 'object') {
          const moduleRow = rawOverrideMap[module];
          if (moduleRow && typeof moduleRow === 'object' && moduleRow[action] === false) {
            return denyResult({
              ...commonMeta,
              denyReason: 'PROJECT_ASSIGNMENT_RESTRICTED',
              errorCode: ERROR_CODES.FORBIDDEN,
              httpStatus: 403,
            });
          }
        }
      } else {
        const assigned = store.isProjectAssigned
          ? await store.isProjectAssigned(firmId, actorId, projectIdHex)
          : user.assignedProjectIdsCache.some((id) => id.toLowerCase() === projectIdHex);

        if (!assigned) {
          return denyResult({
            ...commonMeta,
            denyReason: 'PROJECT_NOT_ASSIGNED',
            errorCode: ERROR_CODES.FORBIDDEN,
            httpStatus: 403,
          });
        }
      }
    }

    // Step 9a: Immutability / lock guard for EDIT and DELETE (applies even to firmAdmin & creator)
    const locked = isRecordLocked(record);
    if ((action === 'EDIT' || action === 'DELETE') && locked) {
      return denyResult({
        ...commonMeta,
        denyReason: 'RECORD_LOCKED',
        errorCode: ERROR_CODES.ACTIVITY_ALREADY_LOCKED,
        httpStatus: 409,
      });
    }

    // Step 9b: Creator cannot self-approve (L-11 / RBAC-004, applies even to firmAdmin)
    if (action === 'APPROVE' && record) {
      const createdByHex = normalizeIdHex(record.createdBy);
      const requestedByHex = normalizeIdHex(record.requestedBy);
      if (createdByHex === actorId || requestedByHex === actorId) {
        return denyResult({
          ...commonMeta,
          denyReason: 'SELF_APPROVAL_FORBIDDEN',
          errorCode: ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
          httpStatus: 403,
        });
      }
    }

    // Step 9c: Resolved template/override grant vs. Creator Edit Exception (L-08 / RBAC-003)
    const cell = resolvedMatrix[module][action];
    if (cell.allowed) {
      return {
        allowed: true,
        source: cell.source === 'userAllowOverride' ? 'userAllowOverride' : 'template',
        ...commonMeta,
      };
    }

    if (
      action === 'EDIT' &&
      input.allowCreatorEditException !== false &&
      !locked &&
      record?.createdBy !== undefined &&
      record.createdBy !== null &&
      normalizeIdHex(record.createdBy) === actorId
    ) {
      return {
        allowed: true,
        source: 'creatorEditException',
        ...commonMeta,
      };
    }

    return denyResult({
      ...commonMeta,
      denyReason: 'PERMISSION_DENIED',
      errorCode: ERROR_CODES.FORBIDDEN,
      httpStatus: 403,
    });
  }

  async function assertAllowed(
    input: EvaluatePermissionInput,
  ): Promise<Readonly<AuthorizedEvaluationSnapshot>> {
    const result = await evaluate(input);
    if (!result.allowed) {
      throw buildDenyAppError(result);
    }

    return Object.freeze({
      firmId: result.firmId,
      actorId: result.actorId,
      userType: result.userType,
      roleTemplateId: result.roleTemplateId!,
      authzVersion: result.authzVersion!,
      effectivePermissions: result.effectivePermissions!,
      effectiveFieldVisibility: result.effectiveFieldVisibility!,
      source: result.source!,
    });
  }

  async function redactForActor<T>(
    data: T,
    explicitContext?: Readonly<TenantContext>,
    options?: RedactSensitiveOptions,
  ): Promise<Partial<T>> {
    const snapshot = await loadActorAuthzSnapshot(explicitContext);
    return redactSensitiveFields(data, snapshot.effectiveFieldVisibility, options);
  }

  return {
    evaluate,
    assertAllowed,
    loadActorAuthzSnapshot,
    redactForActor,
  };
}

export type PermissionEvaluationService = ReturnType<typeof createPermissionEvaluationService>;
