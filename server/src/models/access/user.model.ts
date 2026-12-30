import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import {
  ACCOUNT_STATUSES,
  type AccountStatus,
  USER_TYPES,
  type UserType,
} from '@/constants/enums.js';
import { applyStandardSchemaOptions, createTenantField } from '@/utils/mongooseConventions.js';

export interface UserFieldVisibility {
  canViewInternalSynopsis: boolean;
  canViewBillingTotals: boolean;
  canViewProjectProfitLoss: boolean;
  canViewCounselFees: boolean;
  canViewTaxAndBankDetails: boolean;
  canViewAuditDiffs: boolean;
}

export interface UserDocument {
  firmId: mongoose.Types.ObjectId;
  userType: UserType;
  fullName: string;
  email: string | null;
  normalizedEmail: string | null;
  mobile: string | null;
  normalizedMobile: string | null;
  passwordHash: string;
  roleTemplateId: mongoose.Types.ObjectId;
  permissionOverrides: Record<string, Record<string, boolean>>;
  fieldVisibility: UserFieldVisibility;
  status: AccountStatus;
  authzVersion: number;
  assignedProjectIdsCache: mongoose.Types.ObjectId[];
  mustResetPassword: boolean;
  failedLoginAttempts: number;
  lockoutUntil: Date | null;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  inviteTokenHash: string | null;
  inviteTokenExpiresAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const REDACTED_SECRET_FIELDS = ['passwordHash', 'resetTokenHash', 'inviteTokenHash'] as const;

const fieldVisibilitySchema = new Schema<UserFieldVisibility>(
  {
    canViewInternalSynopsis: { type: Boolean, default: false },
    canViewBillingTotals: { type: Boolean, default: false },
    canViewProjectProfitLoss: { type: Boolean, default: false },
    canViewCounselFees: { type: Boolean, default: false },
    canViewTaxAndBankDetails: { type: Boolean, default: false },
    canViewAuditDiffs: { type: Boolean, default: false },
  },
  { _id: false },
);

/**
 * Firm-scoped user & staff identity schema (`users`).
 * Same normalized email/mobile may exist across different firms (`L-07`).
 * Zero IP address or device fingerprint fields (`OOS-16`).
 */
const userSchema = new Schema<UserDocument>(
  {
    firmId: createTenantField(),
    userType: {
      type: String,
      required: true,
      enum: [...USER_TYPES],
      default: 'user',
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    email: {
      type: String,
      trim: true,
      maxlength: 254,
      default: null,
    },
    normalizedEmail: {
      type: String,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 254,
      default: null,
    },
    mobile: {
      type: String,
      trim: true,
      maxlength: 24,
      default: null,
    },
    normalizedMobile: {
      type: String,
      trim: true,
      minlength: 10,
      maxlength: 16,
      default: null,
    },
    passwordHash: {
      type: String,
      required: true,
      minlength: 20,
      select: false,
    },
    roleTemplateId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    permissionOverrides: {
      type: Schema.Types.Mixed,
      default: () => ({}),
    },
    fieldVisibility: {
      type: fieldVisibilitySchema,
      default: () => ({}),
    },
    status: {
      type: String,
      required: true,
      enum: [...ACCOUNT_STATUSES],
      default: 'active',
    },
    authzVersion: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    assignedProjectIdsCache: {
      type: [Schema.Types.ObjectId],
      default: [],
    },
    mustResetPassword: {
      type: Boolean,
      required: true,
      default: true,
    },
    failedLoginAttempts: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lockoutUntil: {
      type: Date,
      default: null,
    },
    resetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    resetTokenExpiresAt: {
      type: Date,
      default: null,
    },
    inviteTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    inviteTokenExpiresAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.USERS,
    timestamps: true,
  },
);

userSchema.pre('validate', function (this: mongoose.HydratedDocument<UserDocument>) {
  const hasEmail = typeof this.normalizedEmail === 'string' && this.normalizedEmail.length > 0;
  const hasMobile = typeof this.normalizedMobile === 'string' && this.normalizedMobile.length > 0;
  if (!hasEmail && !hasMobile) {
    this.invalidate(
      'normalizedEmail',
      'At least one of normalizedEmail or normalizedMobile is required',
    );
  }
});

userSchema.index(
  { firmId: 1, normalizedEmail: 1 },
  {
    name: 'uq_users_firm_normalized_email',
    unique: true,
    partialFilterExpression: { normalizedEmail: { $type: 'string' } },
  },
);
userSchema.index(
  { firmId: 1, normalizedMobile: 1 },
  {
    name: 'uq_users_firm_normalized_mobile',
    unique: true,
    partialFilterExpression: { normalizedMobile: { $type: 'string' } },
  },
);
userSchema.index({ firmId: 1, status: 1, userType: 1 }, { name: 'idx_users_firm_status_type' });
userSchema.index({ firmId: 1, roleTemplateId: 1 }, { name: 'idx_users_firm_role_template' });

applyStandardSchemaOptions(userSchema);

for (const key of ['toJSON', 'toObject'] as const) {
  const existing = userSchema.get(key) as {
    virtuals?: boolean;
    transform?: (doc: unknown, ret: Record<string, unknown>) => Record<string, unknown>;
  };
  userSchema.set(key, {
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

export const UserModel: Model<UserDocument> =
  (mongoose.models.User as Model<UserDocument> | undefined) ??
  mongoose.model<UserDocument>('User', userSchema);
