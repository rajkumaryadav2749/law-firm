import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { AppError } from '@/utils/appError.js';
import { applyStandardSchemaOptions } from '@/utils/mongooseConventions.js';

export const AUDIT_EVENT_ACTOR_TYPES = ['platformAdmin', 'firmUser', 'system'] as const;
export type AuditEventActorType = (typeof AUDIT_EVENT_ACTOR_TYPES)[number];

export const FORBIDDEN_AUDIT_TRACKING_KEYS: ReadonlySet<string> = new Set([
  'ip',
  'ipaddress',
  'useragent',
  'deviceid',
]);

export interface AuditEventDocument {
  firmId: mongoose.Types.ObjectId | null;
  actorType: AuditEventActorType;
  actorUserId: mongoose.Types.ObjectId | null;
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

function containsTrackingKey(value: unknown, depth: number, visited: WeakSet<object>): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return false;
  }
  if (value instanceof Date || value instanceof mongoose.Types.ObjectId || Buffer.isBuffer(value)) {
    return false;
  }
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    return value.some((item) => containsTrackingKey(item, depth + 1, visited));
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_AUDIT_TRACKING_KEYS.has(key.toLowerCase())) {
      return true;
    }
    if (containsTrackingKey(entry, depth + 1, visited)) {
      return true;
    }
  }
  return false;
}

/**
 * Append-only governance & operational audit trail (`audit_events`).
 * - `firmId: null` strictly for global platform governance events; `ObjectId` for firm events.
 * - Zero IP address, user-agent, or device fingerprint fields (`OOS-16`).
 * - Zero TTL expiry index on governance/financial audits (`H-10`).
 */
const auditEventSchema = new Schema<AuditEventDocument>(
  {
    firmId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    actorType: {
      type: String,
      required: true,
      enum: [...AUDIT_EVENT_ACTOR_TYPES],
    },
    actorUserId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    actorRole: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 64,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    targetType: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    targetId: {
      type: String,
      trim: true,
      maxlength: 120,
      default: null,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 500,
    },
    before: {
      type: Schema.Types.Mixed,
      default: null,
    },
    after: {
      type: Schema.Types.Mixed,
      default: null,
    },
    requestId: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 128,
    },
    createdAt: {
      type: Date,
      required: true,
      default: () => new Date(),
      immutable: true,
    },
  },
  {
    collection: COLLECTIONS.AUDIT_EVENTS,
    timestamps: false,
  },
);

auditEventSchema.pre('validate', function (this: mongoose.HydratedDocument<AuditEventDocument>) {
  if (this.actorType === 'platformAdmin' && this.firmId !== null && this.firmId !== undefined) {
    this.invalidate('firmId', 'platformAdmin audit events must have firmId set to null');
  }
  if (this.actorType === 'firmUser' && !this.firmId) {
    this.invalidate('firmId', 'firmUser audit events require a non-null firmId ObjectId');
  }
  if (this.actorType !== 'system' && !this.actorUserId) {
    this.invalidate('actorUserId', 'actorUserId is required for non-system audit events');
  }
  if (containsTrackingKey(this.before, 0, new WeakSet<object>())) {
    this.invalidate('before', 'IP and device tracking fields are forbidden in audit_events');
  }
  if (containsTrackingKey(this.after, 0, new WeakSet<object>())) {
    this.invalidate('after', 'IP and device tracking fields are forbidden in audit_events');
  }
});

// Reject any mutation/deletion to guarantee append-only semantics (AUDIT-01, H-10).
const IMMUTABLE_MUTATION_OPS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const;

for (const op of IMMUTABLE_MUTATION_OPS) {
  auditEventSchema.pre(op, function () {
    throw AppError.forbidden(
      'Audit events are append-only and cannot be modified or deleted',
      ERROR_CODES.FORBIDDEN,
    );
  });
}

// Governance & firm query indexes (no TTL index per H-10).
auditEventSchema.index(
  { firmId: 1, targetType: 1, targetId: 1, createdAt: -1 },
  { name: 'idx_audit_events_firm_target_created' },
);
auditEventSchema.index(
  { firmId: 1, actorUserId: 1, createdAt: -1 },
  { name: 'idx_audit_events_firm_actor_created' },
);

applyStandardSchemaOptions(auditEventSchema);

export const AuditEventModel: Model<AuditEventDocument> =
  (mongoose.models.AuditEvent as Model<AuditEventDocument> | undefined) ??
  mongoose.model<AuditEventDocument>('AuditEvent', auditEventSchema);
