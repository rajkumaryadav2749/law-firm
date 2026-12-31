import mongoose, { type ClientSession, type Types } from 'mongoose';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  type AuditEventActorType,
  AuditEventModel,
  FORBIDDEN_AUDIT_TRACKING_KEYS,
} from '@/models/documents-audit/auditEvent.model.js';
import { AppError } from '@/utils/appError.js';
import { sanitizeLogValue } from '@/utils/logRedaction.js';
import { toObjectId } from '@/utils/mongooseConventions.js';

const STRIPPED_SECRET_KEYS: ReadonlySet<string> = new Set([
  'password',
  'passwordhash',
  'newpassword',
  'oldpassword',
  'refreshtoken',
  'refreshtokenhash',
  'resettoken',
  'resettokenhash',
  'invitetoken',
  'invitetokenhash',
  'accesstoken',
]);

export interface AuditEventRecord {
  id: string;
  firmId: string | null;
  actorType: AuditEventActorType;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  requestId: string;
  createdAt: Date;
}

export interface RecordAuditEventInput {
  firmId: string | Types.ObjectId | null;
  actorType: AuditEventActorType;
  actorUserId: string | Types.ObjectId | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string | Types.ObjectId | null;
  summary: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  requestId: string;
  session?: ClientSession;
}

export interface AuditEventStore {
  append(input: {
    firmId: Types.ObjectId | null;
    actorType: AuditEventActorType;
    actorUserId: Types.ObjectId | null;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string | null;
    summary: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    requestId: string;
    createdAt: Date;
    session?: ClientSession;
  }): Promise<AuditEventRecord>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function stripForbiddenAuditKeys(value: unknown, depth: number, visited: WeakSet<object>): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date || value instanceof mongoose.Types.ObjectId || Buffer.isBuffer(value)) {
    return value;
  }
  if (visited.has(value)) {
    return '[Circular]';
  }
  visited.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => stripForbiddenAuditKeys(item, depth + 1, visited));
    }

    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (FORBIDDEN_AUDIT_TRACKING_KEYS.has(lower) || STRIPPED_SECRET_KEYS.has(lower)) {
        continue;
      }
      cleaned[key] = stripForbiddenAuditKeys(entry, depth + 1, visited);
    }
    return cleaned;
  } finally {
    visited.delete(value);
  }
}

/**
 * Removes IP/device tracking keys (`OOS-16`) and secret/password hashes, then
 * applies `sanitizeLogValue` redaction for PAN/GSTIN/bank/tokens before storage.
 */
export function sanitizeAuditSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!snapshot || !isPlainRecord(snapshot)) {
    return null;
  }
  const stripped = stripForbiddenAuditKeys(snapshot, 0, new WeakSet<object>());
  const redacted = sanitizeLogValue(stripped);
  return isPlainRecord(redacted) ? redacted : null;
}

/**
 * Default append-only Mongoose store for `audit_events`.
 * Intentionally exposes NO update or delete methods.
 */
export function createMongooseAuditEventStore(): AuditEventStore {
  return {
    async append(input) {
      const createOpts = input.session ? { session: input.session } : {};
      const [created] = await AuditEventModel.create(
        [
          {
            firmId: input.firmId,
            actorType: input.actorType,
            actorUserId: input.actorUserId,
            actorRole: input.actorRole,
            action: input.action,
            targetType: input.targetType,
            targetId: input.targetId,
            summary: input.summary,
            before: input.before,
            after: input.after,
            requestId: input.requestId,
            createdAt: input.createdAt,
          },
        ],
        createOpts,
      );

      if (!created) {
        throw AppError.internal('Failed to persist audit event');
      }

      return {
        id: created._id.toHexString(),
        firmId: created.firmId ? created.firmId.toHexString() : null,
        actorType: created.actorType,
        actorUserId: created.actorUserId ? created.actorUserId.toHexString() : null,
        actorRole: created.actorRole,
        action: created.action,
        targetType: created.targetType,
        targetId: created.targetId,
        summary: created.summary,
        before: created.before,
        after: created.after,
        requestId: created.requestId,
        createdAt: created.createdAt,
      };
    },
  };
}

/**
 * Append-only audit service factory enforcing actor/scope parity and `OOS-16`
 * + secret redaction before delegating to `AuditEventStore`.
 */
export function createAuditEventService(
  store: AuditEventStore = createMongooseAuditEventStore(),
  now: () => Date = () => new Date(),
) {
  return {
    async recordAuditEvent(input: RecordAuditEventInput): Promise<AuditEventRecord> {
      if (input.actorType === 'platformAdmin' && input.firmId !== null) {
        throw AppError.forbidden(
          'platformAdmin audit events must have firmId set to null',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      if (input.actorType === 'firmUser' && !input.firmId) {
        throw AppError.forbidden(
          'firmUser audit events require a non-null firmId',
          ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        );
      }
      if (input.actorType !== 'system' && !input.actorUserId) {
        throw AppError.validationError('actorUserId is required for non-system audit events');
      }

      const firmId = input.firmId ? toObjectId(input.firmId, 'firmId') : null;
      const actorUserId = input.actorUserId ? toObjectId(input.actorUserId, 'actorUserId') : null;
      const targetId =
        input.targetId === null || input.targetId === undefined
          ? null
          : input.targetId instanceof mongoose.Types.ObjectId
            ? input.targetId.toHexString()
            : input.targetId;

      return store.append({
        firmId,
        actorType: input.actorType,
        actorUserId,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType,
        targetId,
        summary: input.summary,
        before: sanitizeAuditSnapshot(input.before),
        after: sanitizeAuditSnapshot(input.after),
        requestId: input.requestId || 'unknown',
        createdAt: now(),
        ...(input.session ? { session: input.session } : {}),
      });
    },
  };
}

export type AuditEventService = ReturnType<typeof createAuditEventService>;
