import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import { PROJECT_ASSIGNMENT_ROLES, type ProjectAssignmentRole } from '@/constants/enums.js';
import {
  isPermissionActionCode,
  isPermissionModuleCode,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/constants/permissions.js';
import { AppError } from '@/utils/appError.js';
import { applyStandardSchemaOptions, createTenantField } from '@/utils/mongooseConventions.js';

export const PROJECT_RESTRICT_ONLY_ERROR_MESSAGE =
  'Project-level overrides may only restrict permissions (false) and cannot elevate module grants' as const;

export type ProjectRestrictOnlyOverrides = Partial<
  Record<PermissionModuleCode, Partial<Record<PermissionActionCode, false>>>
>;

export type ProjectRestrictOnlyOverridesInput = Partial<
  Record<PermissionModuleCode, Partial<Record<PermissionActionCode, boolean | null>>>
>;

export interface ProjectAssignmentDocument {
  firmId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  assignmentRole: ProjectAssignmentRole;
  permissionsOverride: ProjectRestrictOnlyOverrides | null;
  assignedAt: Date;
  unassignedAt: Date | null;
  assignedBy: mongoose.Types.ObjectId;
  unassignedBy: mongoose.Types.ObjectId | null;
  unassignReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Validates and normalizes project-level `permissionsOverride` strictly as
 * restrict-only denials (`false` only; `null`/`undefined` cells dropped; empty
 * map normalized to `null`). Rejects ANY `true` elevation and unknown keys.
 */
export function validateProjectRestrictOnlyOverrides(
  input: unknown,
): ProjectRestrictOnlyOverrides | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (!isPlainRecord(input)) {
    throw AppError.validationError('permissionsOverride must be a plain object or null');
  }

  const normalized: ProjectRestrictOnlyOverrides = {};

  for (const [modKey, rawRow] of Object.entries(input)) {
    if (!isPermissionModuleCode(modKey)) {
      throw AppError.validationError(`Unknown permission module "${modKey}"`);
    }
    if (rawRow === undefined) {
      continue;
    }
    if (!isPlainRecord(rawRow)) {
      throw AppError.validationError(`Override row for module "${modKey}" must be an object`);
    }

    const row: Partial<Record<PermissionActionCode, false>> = {};
    for (const [actionKey, rawVal] of Object.entries(rawRow)) {
      if (!isPermissionActionCode(actionKey)) {
        throw AppError.validationError(`Unknown action "${actionKey}" in module "${modKey}"`);
      }
      if (rawVal === undefined || rawVal === null) {
        continue;
      }
      if (rawVal === true) {
        throw AppError.validationError(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);
      }
      if (rawVal !== false) {
        throw AppError.validationError(
          `Project override value for "${modKey}.${actionKey}" must be false or null`,
        );
      }
      row[actionKey] = false;
    }

    if (Object.keys(row).length > 0) {
      normalized[modKey] = row;
    }
  }

  return Object.keys(normalized).length > 0 ? normalized : null;
}

/**
 * Merges a sparse restrict-only override patch onto existing restrictions:
 * - `patch === null` clears ALL project restrictions (`null`)
 * - `false` adds/retains a denial on that cell
 * - `null` clears that cell's restriction
 * - ANY `true` value or unknown module/action key throws `400 VALIDATION_ERROR`
 */
export function mergeProjectRestrictOnlyOverrides(
  existing: ProjectRestrictOnlyOverrides | null | undefined,
  patch: unknown,
): ProjectRestrictOnlyOverrides | null {
  if (patch === null) {
    return null;
  }
  if (!isPlainRecord(patch)) {
    throw AppError.validationError('permissionsOverride must be a plain object or null');
  }

  const merged: Partial<
    Record<PermissionModuleCode, Partial<Record<PermissionActionCode, false>>>
  > = {};

  if (existing) {
    for (const [modKey, row] of Object.entries(existing)) {
      if (!isPermissionModuleCode(modKey) || !row) continue;
      const bucket: Partial<Record<PermissionActionCode, false>> = {};
      for (const [actionKey, val] of Object.entries(row)) {
        if (isPermissionActionCode(actionKey) && val === false) {
          bucket[actionKey] = false;
        }
      }
      if (Object.keys(bucket).length > 0) {
        merged[modKey] = bucket;
      }
    }
  }

  for (const [modKey, rawRow] of Object.entries(patch)) {
    if (!isPermissionModuleCode(modKey)) {
      throw AppError.validationError(`Unknown permission module "${modKey}"`);
    }
    if (rawRow === undefined) {
      continue;
    }
    if (!isPlainRecord(rawRow)) {
      throw AppError.validationError(`Override row for module "${modKey}" must be an object`);
    }

    const bucket: Partial<Record<PermissionActionCode, false>> = merged[modKey]
      ? { ...merged[modKey] }
      : {};

    for (const [actionKey, rawVal] of Object.entries(rawRow)) {
      if (!isPermissionActionCode(actionKey)) {
        throw AppError.validationError(`Unknown action "${actionKey}" in module "${modKey}"`);
      }
      if (rawVal === undefined) {
        continue;
      }
      if (rawVal === true) {
        throw AppError.validationError(PROJECT_RESTRICT_ONLY_ERROR_MESSAGE);
      }
      if (rawVal === null) {
        delete bucket[actionKey];
        continue;
      }
      if (rawVal !== false) {
        throw AppError.validationError(
          `Project override value for "${modKey}.${actionKey}" must be false or null`,
        );
      }
      bucket[actionKey] = false;
    }

    if (Object.keys(bucket).length > 0) {
      merged[modKey] = bucket;
    } else {
      delete merged[modKey];
    }
  }

  return Object.keys(merged).length > 0 ? merged : null;
}

/**
 * Firm-scoped project assignment schema (`project_assignments`, collection #7, ERD 5.5).
 * Tracks dated active and historical user-to-project assignments (`unassignedAt === null`
 * denotes active; ended rows remain preserved forever with actor + reason — `AUTH-05`).
 * Zero IP address or device fingerprint fields (`OOS-16`).
 */
const projectAssignmentSchema = new Schema<ProjectAssignmentDocument>(
  {
    firmId: createTenantField(),
    projectId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    assignmentRole: {
      type: String,
      required: true,
      enum: [...PROJECT_ASSIGNMENT_ROLES],
      default: 'associate',
    },
    permissionsOverride: {
      type: Schema.Types.Mixed,
      default: null,
    },
    assignedAt: {
      type: Date,
      required: true,
      immutable: true,
      default: Date.now,
    },
    unassignedAt: {
      type: Date,
      default: null,
    },
    assignedBy: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    unassignedBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    unassignReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.PROJECT_ASSIGNMENTS,
    timestamps: true,
  },
);

projectAssignmentSchema.pre(
  'validate',
  function (this: mongoose.HydratedDocument<ProjectAssignmentDocument>) {
    try {
      this.permissionsOverride = validateProjectRestrictOnlyOverrides(this.permissionsOverride);
    } catch (err) {
      this.invalidate(
        'permissionsOverride',
        err instanceof Error ? err.message : PROJECT_RESTRICT_ONLY_ERROR_MESSAGE,
      );
    }

    const hasUnassignedAt = this.unassignedAt !== null && this.unassignedAt !== undefined;
    const hasUnassignedBy = this.unassignedBy !== null && this.unassignedBy !== undefined;
    const hasUnassignReason = this.unassignReason !== null && this.unassignReason !== undefined;

    if (hasUnassignedAt) {
      const assignedMs = this.assignedAt instanceof Date ? this.assignedAt.getTime() : Number.NaN;
      const unassignedMs =
        this.unassignedAt instanceof Date ? this.unassignedAt.getTime() : Number.NaN;
      if (Number.isNaN(unassignedMs) || Number.isNaN(assignedMs) || unassignedMs < assignedMs) {
        this.invalidate('unassignedAt', 'unassignedAt must be greater than or equal to assignedAt');
      }
      if (!hasUnassignedBy) {
        this.invalidate('unassignedBy', 'unassignedBy is required when unassignedAt is set');
      }
    } else {
      if (hasUnassignedBy) {
        this.invalidate('unassignedBy', 'unassignedBy must be null while assignment is active');
      }
      if (hasUnassignReason) {
        this.invalidate('unassignReason', 'unassignReason must be null while assignment is active');
      }
    }
  },
);

projectAssignmentSchema.index(
  { firmId: 1, projectId: 1, userId: 1 },
  {
    name: 'uq_project_assignments_active_firm_project_user',
    unique: true,
    partialFilterExpression: { unassignedAt: null },
  },
);
projectAssignmentSchema.index(
  { firmId: 1, projectId: 1, userId: 1, unassignedAt: 1 },
  { name: 'idx_project_assignments_firm_project_user_unassigned' },
);
projectAssignmentSchema.index(
  { firmId: 1, userId: 1, unassignedAt: 1 },
  { name: 'idx_project_assignments_firm_user_unassigned' },
);

applyStandardSchemaOptions(projectAssignmentSchema);

export const ProjectAssignmentModel: Model<ProjectAssignmentDocument> =
  (mongoose.models.ProjectAssignment as Model<ProjectAssignmentDocument> | undefined) ??
  mongoose.model<ProjectAssignmentDocument>('ProjectAssignment', projectAssignmentSchema);
