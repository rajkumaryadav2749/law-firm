import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { SESSION_ACTOR_TYPES, type SessionActorType } from '@/constants/enums.js';
import { applyStandardSchemaOptions } from '@/utils/mongooseConventions.js';

export const SESSION_REVOCATION_REASONS = [
  'logout',
  'rotated',
  'tokenReuseDetected',
  'concurrentCapExceeded',
  'passwordChanged',
  'passwordReset',
  'adminRevoked',
  'expired',
] as const;

export type SessionRevocationReason = (typeof SESSION_REVOCATION_REASONS)[number];

export interface LoginSessionDocument {
  actorType: SessionActorType;
  actorId: mongoose.Types.ObjectId;
  firmId: mongoose.Types.ObjectId | null;
  familyId: string;
  refreshTokenHash: string;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revocationReason: SessionRevocationReason | null;
  rotatedToSessionId: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const REDACTED_SECRET_FIELDS = ['refreshTokenHash'] as const;

/**
 * Unified server-side session schema (`login_sessions`, `documents-audit/` domain
 * per docs/06 Sec. B.2). Enforces `platformAdmin => firmId === null` and
 * `firmUser => firmId instanceof ObjectId` matching the `012.4` `$jsonSchema`
 * `oneOf` validator. Stores ZERO IP address or device fingerprints (`OOS-16`).
 */
const loginSessionSchema = new Schema<LoginSessionDocument>(
  {
    actorType: {
      type: String,
      required: true,
      enum: [...SESSION_ACTOR_TYPES],
    },
    actorId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    firmId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    familyId: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: 128,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      minlength: 16,
      select: false,
    },
    lastActivityAt: {
      type: Date,
      required: true,
    },
    idleExpiresAt: {
      type: Date,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revocationReason: {
      type: String,
      enum: [...SESSION_REVOCATION_REASONS, null],
      default: null,
    },
    rotatedToSessionId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.LOGIN_SESSIONS,
    timestamps: true,
  },
);

loginSessionSchema.pre(
  'validate',
  function (this: mongoose.HydratedDocument<LoginSessionDocument>) {
    if (this.actorType === 'platformAdmin' && this.firmId !== null && this.firmId !== undefined) {
      this.invalidate('firmId', 'platformAdmin sessions must have firmId strictly set to null');
    }
    if (this.actorType === 'firmUser' && !this.firmId) {
      this.invalidate('firmId', 'firmUser sessions require a non-null firmId ObjectId');
    }
  },
);

loginSessionSchema.index(
  { actorType: 1, actorId: 1, expiresAt: -1 },
  { name: 'idx_login_sessions_actor_expires' },
);
loginSessionSchema.index(
  { firmId: 1, actorId: 1, expiresAt: -1 },
  {
    name: 'idx_login_sessions_firm_actor_expires',
    partialFilterExpression: { actorType: 'firmUser' },
  },
);
loginSessionSchema.index({ familyId: 1 }, { name: 'idx_login_sessions_family_id' });

applyStandardSchemaOptions(loginSessionSchema);

for (const key of ['toJSON', 'toObject'] as const) {
  const existing = loginSessionSchema.get(key) as {
    virtuals?: boolean;
    transform?: (doc: unknown, ret: Record<string, unknown>) => Record<string, unknown>;
  };
  loginSessionSchema.set(key, {
    ...existing,
    transform: (doc: unknown, ret: unknown) => {
      const record = ret as Record<string, unknown>;
      const output = existing.transform ? existing.transform(doc, record) : record;
      for (const secretField of REDACTED_SECRET_FIELDS) {
        delete output[secretField];
      }
      return output;
    },
  });
}

export const LoginSessionModel: Model<LoginSessionDocument> =
  (mongoose.models.LoginSession as Model<LoginSessionDocument> | undefined) ??
  mongoose.model<LoginSessionDocument>('LoginSession', loginSessionSchema);
