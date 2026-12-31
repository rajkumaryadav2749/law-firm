import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { USER_TYPES, type UserType } from '@/constants/enums.js';
import { type PermissionMatrix, validatePermissionMatrix } from '@/constants/permissions.js';
import type { UserFieldVisibility } from '@/models/access/user.model.js';
import { applyStandardSchemaOptions, createTenantField } from '@/utils/mongooseConventions.js';

export interface RoleTemplateDocument {
  firmId: mongoose.Types.ObjectId;
  name: string;
  normalizedName: string;
  description: string;
  targetUserType: UserType;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults: UserFieldVisibility;
  isSystemDefault: boolean;
  isActive: boolean;
  createdBy: mongoose.Types.ObjectId | null;
  updatedBy: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const fieldVisibilityDefaultsSchema = new Schema<UserFieldVisibility>(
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
 * Firm-scoped role template schema (`role_templates`, collection #6).
 * Enforces immutable `firmId`, case-insensitive unique template name per firm,
 * full 16×6 matrix validation rejecting any `N/A: true` cell (`RBAC-006`),
 * and zero IP/device tracking fields (`OOS-16`).
 */
const roleTemplateSchema = new Schema<RoleTemplateDocument>(
  {
    firmId: createTenantField(),
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    targetUserType: {
      type: String,
      required: true,
      enum: [...USER_TYPES],
      default: 'user',
    },
    permissions: {
      type: Schema.Types.Mixed,
      required: true,
    },
    fieldVisibilityDefaults: {
      type: fieldVisibilityDefaultsSchema,
      default: () => ({}),
    },
    isSystemDefault: {
      type: Boolean,
      required: true,
      default: false,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.ROLE_TEMPLATES,
    timestamps: true,
  },
);

roleTemplateSchema.pre(
  'validate',
  function (this: mongoose.HydratedDocument<RoleTemplateDocument>) {
    if (typeof this.name === 'string') {
      const trimmed = this.name.trim();
      this.name = trimmed;
      this.normalizedName = trimmed.toLowerCase();
    }
    try {
      this.permissions = validatePermissionMatrix(this.permissions);
    } catch (err) {
      this.invalidate(
        'permissions',
        err instanceof Error ? err.message : 'Invalid 16x6 permission matrix',
      );
    }
  },
);

roleTemplateSchema.index(
  { firmId: 1, name: 1 },
  { name: 'uq_role_templates_firm_name', unique: true },
);
roleTemplateSchema.index(
  { firmId: 1, normalizedName: 1 },
  { name: 'uq_role_templates_firm_normalized_name', unique: true },
);
roleTemplateSchema.index({ firmId: 1, isActive: 1 }, { name: 'idx_role_templates_firm_active' });

applyStandardSchemaOptions(roleTemplateSchema);

export const RoleTemplateModel: Model<RoleTemplateDocument> =
  (mongoose.models.RoleTemplate as Model<RoleTemplateDocument> | undefined) ??
  mongoose.model<RoleTemplateDocument>('RoleTemplate', roleTemplateSchema);
