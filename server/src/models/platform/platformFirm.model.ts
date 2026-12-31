import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { FIRM_STATUSES, type FirmStatus } from '@/constants/enums.js';
import { applyStandardSchemaOptions } from '@/utils/mongooseConventions.js';

export interface PlatformFirmDocument {
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  adminUserIds: mongoose.Types.ObjectId[];
  onboardedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const platformFirmSchema = new Schema<PlatformFirmDocument>(
  {
    firmCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 20,
      immutable: function (this: PlatformFirmDocument) {
        return this.status !== 'pending';
      },
    },
    shortCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 12,
      immutable: function (this: PlatformFirmDocument) {
        return this.status !== 'pending';
      },
    },
    legalName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 200,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    status: {
      type: String,
      required: true,
      enum: [...FIRM_STATUSES],
      default: 'pending',
    },
    adminUserIds: {
      type: [Schema.Types.ObjectId],
      default: [],
    },
    onboardedAt: {
      type: Date,
      default: null,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.PLATFORM_FIRMS,
    timestamps: true,
  },
);

platformFirmSchema.index({ firmCode: 1 }, { name: 'uq_platform_firms_firm_code', unique: true });
platformFirmSchema.index({ shortCode: 1 }, { name: 'uq_platform_firms_short_code', unique: true });
platformFirmSchema.index(
  { status: 1, createdAt: -1 },
  { name: 'idx_platform_firms_status_created' },
);

applyStandardSchemaOptions(platformFirmSchema);

export const PlatformFirmModel: Model<PlatformFirmDocument> =
  (mongoose.models.PlatformFirm as Model<PlatformFirmDocument> | undefined) ??
  mongoose.model<PlatformFirmDocument>('PlatformFirm', platformFirmSchema);
