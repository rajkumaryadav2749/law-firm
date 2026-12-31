import type { Types } from 'mongoose';

import type {
  JobEnvelope,
  JobHandler,
  JobName,
  JobQueueProvider,
  JobSecurityContext,
  JobStatusRecord,
} from '@/config/queue.js';
import {
  type AccountStatus,
  type FirmStatus,
  USER_TYPES,
  type UserType,
} from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { UserModel } from '@/models/access/user.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import { AppError } from '@/utils/appError.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';
import { runWithTenantContext, type TenantContext } from '@/utils/tenantContext.js';
import { assertNoTenantFieldMutation, resolveServiceTenantContext } from '@/utils/tenantScope.js';

const ALLOWED_ACTOR_PANELS = new Set<string>(USER_TYPES);

/**
 * Mandatory security envelope carried by every tenant-scoped background job
 * (docs/06 Sec. C.3 / ADR-009). Re-verified from authoritative DB state before
 * any worker handler executes business logic.
 */
export interface TenantJobSecurityEnvelope {
  readonly firmId: string;
  readonly actorUserId: string;
  readonly actorPanel: UserType;
  readonly authzVersionSnapshot: number;
  readonly requestId: string;
}

/**
 * Wrapper stored inside `JobEnvelope.payload` so `config/queue.ts` remains
 * completely unchanged while preserving the full `TenantJobSecurityEnvelope`.
 */
export interface TenantJobPayloadWrapper<TPayload> {
  readonly tenantEnvelope: TenantJobSecurityEnvelope;
  readonly data: TPayload;
}

export interface VerifiedJobFirmRecord {
  id: string;
  firmCode: string;
  status: FirmStatus;
}

export interface VerifiedJobUserRecord {
  id: string;
  firmId: string;
  userType: UserType;
  roleTemplateId: string;
  status: AccountStatus;
  authzVersion: number;
}

/**
 * Injectable port for live firm & user re-verification inside background workers.
 * Never loads or returns `passwordHash`, reset tokens, or IP/device fields (`OOS-16`).
 */
export interface TenantJobIdentityVerifier {
  findFirmById(firmId: Types.ObjectId): Promise<VerifiedJobFirmRecord | null>;
  findFirmUserById(
    firmId: Types.ObjectId,
    actorUserId: Types.ObjectId,
  ): Promise<VerifiedJobUserRecord | null>;
}

export interface EnqueueTenantJobOptions {
  context?: Readonly<TenantContext>;
  maxAttempts?: number;
}

export interface TenantJobAuthorizeHook<TPayload> {
  (context: Readonly<TenantContext>, data: TPayload): Promise<boolean | void>;
}

export interface ReverifyTenantJobOptions<TPayload = unknown> {
  verifier?: TenantJobIdentityVerifier;
  authorizeJob?: TenantJobAuthorizeHook<TPayload>;
  sessionId?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Strictly validates a `TenantJobSecurityEnvelope` at runtime, rejecting:
 * - missing/malformed objects or fields (`400 VALIDATION_ERROR`)
 * - invalid 24-hex ObjectIds for `firmId` / `actorUserId` (`400 VALIDATION_ERROR`)
 * - negative or non-integer `authzVersionSnapshot` (`400 VALIDATION_ERROR`)
 * - `actorPanel === 'platformAdmin'` or unsupported panels (`403 TENANT_ISOLATION_VIOLATION`)
 */
export function validateTenantJobSecurityEnvelope(
  raw: unknown,
): Readonly<TenantJobSecurityEnvelope> {
  if (!isPlainRecord(raw)) {
    throw AppError.validationError('Job security envelope must be a plain object');
  }

  if (raw.actorPanel === 'platformAdmin') {
    throw AppError.forbidden(
      'Platform administrator envelopes cannot execute tenant background jobs',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (typeof raw.actorPanel !== 'string' || !ALLOWED_ACTOR_PANELS.has(raw.actorPanel)) {
    throw AppError.validationError('Invalid actorPanel in job security envelope');
  }

  if (!isValidObjectIdHex(raw.firmId)) {
    throw AppError.validationError('Invalid firmId in job security envelope');
  }

  if (!isValidObjectIdHex(raw.actorUserId)) {
    throw AppError.validationError('Invalid actorUserId in job security envelope');
  }

  if (
    typeof raw.authzVersionSnapshot !== 'number' ||
    !Number.isSafeInteger(raw.authzVersionSnapshot) ||
    raw.authzVersionSnapshot < 0
  ) {
    throw AppError.validationError(
      'Invalid authzVersionSnapshot in job security envelope: expected non-negative integer',
    );
  }

  if (typeof raw.requestId !== 'string' || raw.requestId.trim() === '') {
    throw AppError.validationError('Invalid requestId in job security envelope');
  }

  return Object.freeze({
    firmId: raw.firmId.toLowerCase(),
    actorUserId: raw.actorUserId.toLowerCase(),
    actorPanel: raw.actorPanel as UserType,
    authzVersionSnapshot: raw.authzVersionSnapshot,
    requestId: raw.requestId.trim(),
  });
}

/**
 * Default Mongoose-backed `TenantJobIdentityVerifier` querying only minimal
 * active-status & authorization metadata with `.lean()`. Never loads `passwordHash`
 * or token hashes and never logs sensitive data (`OOS-16`).
 */
export function createMongooseTenantJobIdentityVerifier(): TenantJobIdentityVerifier {
  return {
    async findFirmById(firmId) {
      const firm = await PlatformFirmModel.findOne({ _id: firmId })
        .select({ _id: 1, firmCode: 1, status: 1 })
        .lean()
        .exec();

      if (!firm) {
        return null;
      }

      return {
        id: firm._id.toHexString(),
        firmCode: firm.firmCode,
        status: firm.status,
      };
    },

    async findFirmUserById(firmId, actorUserId) {
      const user = await UserModel.findOne({ _id: actorUserId, firmId })
        .select({ _id: 1, firmId: 1, userType: 1, roleTemplateId: 1, status: 1, authzVersion: 1 })
        .lean()
        .exec();

      if (!user) {
        return null;
      }

      return {
        id: user._id.toHexString(),
        firmId: user.firmId.toHexString(),
        userType: user.userType,
        roleTemplateId: user.roleTemplateId.toHexString(),
        status: user.status,
        authzVersion: user.authzVersion,
      };
    },
  };
}

/**
 * Enqueues a firm-scoped background job deriving the security envelope and
 * `JobQueueProvider` `JobSecurityContext` strictly from the verified active
 * `TenantContext`. Rejects spoofed tenant keys inside business `data`.
 */
export async function enqueueTenantJob<TPayload>(
  queue: JobQueueProvider,
  name: JobName,
  data: TPayload,
  options: EnqueueTenantJobOptions = {},
): Promise<JobStatusRecord> {
  const ctx = resolveServiceTenantContext(options.context);

  assertNoTenantFieldMutation(data, {
    pathPrefix: 'jobPayload',
    message: 'Tenant scope cannot be supplied inside background job payload',
  });

  const tenantEnvelope: Readonly<TenantJobSecurityEnvelope> = Object.freeze({
    firmId: ctx.firmIdHex.toLowerCase(),
    actorUserId: ctx.actorIdHex.toLowerCase(),
    actorPanel: ctx.userType,
    authzVersionSnapshot: ctx.authzVersion,
    requestId: ctx.requestId,
  });

  const queueSecurityContext: JobSecurityContext = {
    actorType: 'firmUser',
    actorId: ctx.actorIdHex.toLowerCase(),
    firmId: ctx.firmIdHex.toLowerCase(),
    authzVersionSnapshot: ctx.authzVersion,
    requestId: ctx.requestId,
  };

  const wrappedPayload: TenantJobPayloadWrapper<TPayload> = {
    tenantEnvelope,
    data,
  };

  return queue.enqueue<TenantJobPayloadWrapper<TPayload>>(
    name,
    wrappedPayload,
    queueSecurityContext,
    options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : undefined,
  );
}

function assertQueueContextMatchesEnvelope(
  queueCtx: JobSecurityContext,
  envelope: Readonly<TenantJobSecurityEnvelope>,
): void {
  if (queueCtx.actorType !== 'firmUser') {
    throw AppError.forbidden(
      'Platform administrator jobs cannot execute tenant background handlers',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (
    typeof queueCtx.firmId !== 'string' ||
    queueCtx.firmId.toLowerCase() !== envelope.firmId ||
    queueCtx.actorId.toLowerCase() !== envelope.actorUserId ||
    queueCtx.authzVersionSnapshot !== envelope.authzVersionSnapshot ||
    queueCtx.requestId.trim() !== envelope.requestId
  ) {
    throw AppError.forbidden(
      'Job security metadata mismatch detected',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

/**
 * Re-verifies firm status, same-firm user status, actor panel, and `authzVersion`
 * against live database state, constructs a fresh immutable `TenantContext`
 * (`source: 'backgroundJob'`), runs optional `authorizeJob` hook inside that
 * context, and only then invokes `work`. Fails closed on any mismatch or denial.
 */
export async function executeWithReverifiedTenantJobContext<TResult, TPayload = undefined>(
  rawEnvelope: TenantJobSecurityEnvelope,
  work: (context: Readonly<TenantContext>) => Promise<TResult>,
  options: ReverifyTenantJobOptions<TPayload> = {},
  payloadData?: TPayload,
): Promise<TResult> {
  const envelope = validateTenantJobSecurityEnvelope(rawEnvelope);
  const firmObjectId = toObjectId(envelope.firmId, 'firmId');
  const actorObjectId = toObjectId(envelope.actorUserId, 'actorUserId');
  const verifier = options.verifier ?? createMongooseTenantJobIdentityVerifier();

  const firm = await verifier.findFirmById(firmObjectId);
  if (!firm || firm.status !== 'active') {
    throw AppError.forbidden(
      'Firm workspace is suspended or unavailable.',
      ERROR_CODES.FIRM_SUSPENDED,
    );
  }

  const user = await verifier.findFirmUserById(firmObjectId, actorObjectId);
  if (!user || user.status !== 'active') {
    throw new AppError({
      code: ERROR_CODES.ACCOUNT_INACTIVE,
      message: 'Account is inactive or unavailable for background execution.',
      statusCode: 401,
    });
  }

  if (user.firmId.toLowerCase() !== envelope.firmId) {
    throw AppError.forbidden(
      'Job actor does not belong to the target firm tenant',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (user.userType !== envelope.actorPanel) {
    throw AppError.forbidden(
      'Job actor panel no longer matches live account role',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  if (user.authzVersion !== envelope.authzVersionSnapshot) {
    throw AppError.unauthorized('Job authorization snapshot is stale');
  }

  const verifiedFirmId = toObjectId(firm.id, 'firmId');
  const verifiedActorId = toObjectId(user.id, 'actorId');
  const verifiedRoleTemplateId = toObjectId(user.roleTemplateId, 'roleTemplateId');

  if (
    verifiedFirmId.toHexString().toLowerCase() !== envelope.firmId ||
    verifiedActorId.toHexString().toLowerCase() !== envelope.actorUserId
  ) {
    throw AppError.forbidden(
      'Job identity verification mismatch',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }

  const verifiedContext: Readonly<TenantContext> = Object.freeze({
    scope: 'firm',
    actorType: 'firmUser',
    firmId: verifiedFirmId,
    firmIdHex: verifiedFirmId.toHexString(),
    firmCode: firm.firmCode,
    actorId: verifiedActorId,
    actorIdHex: verifiedActorId.toHexString(),
    userType: user.userType,
    roleTemplateId: verifiedRoleTemplateId,
    roleTemplateIdHex: verifiedRoleTemplateId.toHexString(),
    authzVersion: user.authzVersion,
    sessionId: options.sessionId ?? 'backgroundJob',
    requestId: envelope.requestId,
    correlationId: envelope.requestId,
    source: 'backgroundJob',
  });

  return runWithTenantContext(verifiedContext, async () => {
    if (options.authorizeJob) {
      const decision = await options.authorizeJob(verifiedContext, payloadData as TPayload);
      if (decision === false) {
        throw AppError.forbidden('Background job authorization denied');
      }
    }
    return work(verifiedContext);
  });
}

/**
 * Wraps a domain background job handler with mandatory envelope validation,
 * queue-context cross-verification, live DB firm/user/`authzVersion` re-check,
 * optional `authorizeJob` hook, and `AsyncLocalStorage` `TenantContext` binding.
 */
export function createTenantJobHandler<TPayload>(
  handler: (
    data: TPayload,
    context: Readonly<TenantContext>,
    job: JobEnvelope<TenantJobPayloadWrapper<TPayload>>,
  ) => Promise<void>,
  options: ReverifyTenantJobOptions<TPayload> = {},
): JobHandler<TenantJobPayloadWrapper<TPayload>> {
  return async (job) => {
    if (!job || !isPlainRecord(job.payload)) {
      throw AppError.validationError('Job payload wrapper is missing or malformed');
    }

    const envelope = validateTenantJobSecurityEnvelope(job.payload.tenantEnvelope);
    assertQueueContextMatchesEnvelope(job.securityContext, envelope);

    assertNoTenantFieldMutation(job.payload.data, {
      pathPrefix: 'jobPayload',
      message: 'Tenant scope cannot be supplied inside background job payload',
    });

    await executeWithReverifiedTenantJobContext<void, TPayload>(
      envelope,
      (verifiedContext) => handler(job.payload.data, verifiedContext, job),
      {
        ...options,
        sessionId: options.sessionId ?? `job:${job.jobId}`,
      },
      job.payload.data,
    );
  };
}
