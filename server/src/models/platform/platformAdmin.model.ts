import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { ACCOUNT_STATUSES, type AccountStatus } from '@/constants/enums.js';
import { applyStandardSchemaOptions } from '@/utils/mongooseConventions.js';

export const PLATFORM_PERMISSION_KEYS = [
  'manageFirms',
  'managePlatformAdmins',
  'manageGlobalMasters',
  'approveSharedChanges',
  'mergeSharedRecords',
  'viewPlatformHealth',
  'viewOptInFinanceSummary',
  'viewPlatformAudit',
] as const;

export type PlatformPermissionKey = (typeof PLATFORM_PERMISSION_KEYS)[number];

export interface PlatformAdminPermissions {
  manageFirms: boolean;
  managePlatformAdmins: boolean;
  manageGlobalMasters: boolean;
  approveSharedChanges: boolean;
  mergeSharedRecords: boolean;
  viewPlatformHealth: boolean;
  viewOptInFinanceSummary: boolean;
  viewPlatformAudit: boolean;
}

/**
 * Returns least-privilege defaults (every platform capability `false`).
 */
export function createDefaultPlatformPermissions(
  overrides: Partial<PlatformAdminPermissions> = {},
): PlatformAdminPermissions {
  return {
    manageFirms: overrides.manageFirms === true,
    managePlatformAdmins: overrides.managePlatformAdmins === true,
    manageGlobalMasters: overrides.manageGlobalMasters === true,
    approveSharedChanges: overrides.approveSharedChanges === true,
    mergeSharedRecords: overrides.mergeSharedRecords === true,
    viewPlatformHealth: overrides.viewPlatformHealth === true,
    viewOptInFinanceSummary: overrides.viewOptInFinanceSummary === true,
    viewPlatformAudit: overrides.viewPlatformAudit === true,
  };
}

export interface PlatformAdminDocument {
  adminName: string;
  email: string;
  normalizedEmail: string;
  passwordHash: string;
  platformPermissions: PlatformAdminPermissions;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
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

const platformPermissionsSchema = new Schema<PlatformAdminPermissions>(
  {
    manageFirms: { type: Boolean, default: false },
    managePlatformAdmins: { type: Boolean, default: false },
    manageGlobalMasters: { type: Boolean, default: false },
    approveSharedChanges: { type: Boolean, default: false },
    mergeSharedRecords: { type: Boolean, default: false },
    viewPlatformHealth: { type: Boolean, default: false },
    viewOptInFinanceSummary: { type: Boolean, default: false },
    viewPlatformAudit: { type: Boolean, default: false },
  },
  { _id: false },
);

/**
 * Super Admin platform identity schema (`platform_admins`).
 * Deliberately defines NO `firmId` path to preserve strict separation from
 * firm-private accounts and match the `012.4` `$jsonSchema` validator.
 */
const platformAdminSchema = new Schema<PlatformAdminDocument>(
  {
    adminName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 254,
    },
    normalizedEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 254,
    },
    passwordHash: {
      type: String,
      required: true,
      minlength: 20,
      select: false,
    },
    platformPermissions: {
      type: platformPermissionsSchema,
      default: () => ({}),
    },
    mfaEnabled: {
      type: Boolean,
      required: true,
      default: true,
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
    mustResetPassword: {
      type: Boolean,
      required: true,
      default: false,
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
    collection: COLLECTIONS.PLATFORM_ADMINS,
    timestamps: true,
  },
);

platformAdminSchema.index(
  { normalizedEmail: 1 },
  { name: 'uq_platform_admins_normalized_email', unique: true },
);
platformAdminSchema.index({ status: 1 }, { name: 'idx_platform_admins_status' });

applyStandardSchemaOptions(platformAdminSchema);

for (const key of ['toJSON', 'toObject'] as const) {
  const existing = platformAdminSchema.get(key) as {
    virtuals?: boolean;
    transform?: (doc: unknown, ret: Record<string, unknown>) => Record<string, unknown>;
  };
  platformAdminSchema.set(key, {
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

export const PlatformAdminModel: Model<PlatformAdminDocument> =
  (mongoose.models.PlatformAdmin as Model<PlatformAdminDocument> | undefined) ??
  mongoose.model<PlatformAdminDocument>('PlatformAdmin', platformAdminSchema);
