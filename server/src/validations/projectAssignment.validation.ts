import { z } from 'zod';

import { PROJECT_ASSIGNMENT_ROLES } from '@/constants/enums.js';
import {
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/constants/permissions.js';
import { PROJECT_RESTRICT_ONLY_ERROR_MESSAGE } from '@/models/access/projectAssignment.model.js';
import {
  PROJECT_ASSIGNMENT_SORT_FIELDS,
  PROJECT_ASSIGNMENT_STATUS_FILTERS,
} from '@/repositories/projectAssignment.repository.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { objectIdHexSchema } from '@/validations/common.validation.js';

const isoDateTimeSchema = z.iso.datetime({
  offset: true,
  message: 'Must be a valid ISO-8601 datetime string (with Z or timezone offset)',
});

function buildRestrictOnlyModuleRowSchema() {
  const shape = {} as Record<PermissionActionCode, z.ZodOptional<z.ZodType<boolean | null>>>;
  for (const action of PERMISSION_ACTIONS) {
    shape[action] = z
      .union([z.boolean(), z.null()])
      .refine((val) => val !== true, {
        message: PROJECT_RESTRICT_ONLY_ERROR_MESSAGE,
      })
      .optional();
  }
  return z.object(shape).strict();
}

const restrictOnlyOverridesShape = {} as Record<
  PermissionModuleCode,
  z.ZodOptional<ReturnType<typeof buildRestrictOnlyModuleRowSchema>>
>;

for (const mod of PERMISSION_MODULES) {
  restrictOnlyOverridesShape[mod] = buildRestrictOnlyModuleRowSchema().optional();
}

/**
 * Strict Zod validator for project-level restrict-only `permissionsOverride`.
 * Permits ONLY `false` or `null` per cell (`null` clears a cell restriction),
 * rejects ANY `true` elevation with the canonical restriction error message,
 * and rejects unknown module/action keys.
 */
export const projectRestrictOnlyOverridesSchema = z
  .object(restrictOnlyOverridesShape)
  .strict()
  .nullable();

export const projectAssignmentIdParamsSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const listProjectAssignmentsQuerySchema = createPaginationQuerySchema({
  allowedSortFields: PROJECT_ASSIGNMENT_SORT_FIELDS,
  defaultSortField: 'assignedAt',
  defaultSortOrder: 'desc',
})
  .extend({
    projectId: objectIdHexSchema.optional(),
    userId: objectIdHexSchema.optional(),
    status: z.enum(PROJECT_ASSIGNMENT_STATUS_FILTERS).default('active'),
    assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES).optional(),
  })
  .strict();

export const listMyProjectAssignmentsQuerySchema = createPaginationQuerySchema({
  allowedSortFields: PROJECT_ASSIGNMENT_SORT_FIELDS,
  defaultSortField: 'assignedAt',
  defaultSortOrder: 'desc',
})
  .extend({
    projectId: objectIdHexSchema.optional(),
    status: z.enum(PROJECT_ASSIGNMENT_STATUS_FILTERS).default('active'),
    assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES).optional(),
  })
  .strict();

export const createProjectAssignmentSchema = z
  .object({
    projectId: objectIdHexSchema,
    userId: objectIdHexSchema,
    assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES).default('associate'),
    permissionsOverride: projectRestrictOnlyOverridesSchema.optional(),
    assignedAt: isoDateTimeSchema.optional(),
  })
  .strict();

export const updateProjectAssignmentSchema = z
  .object({
    assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES).optional(),
    permissionsOverride: projectRestrictOnlyOverridesSchema.optional(),
  })
  .strict()
  .refine((data) => data.assignmentRole !== undefined || data.permissionsOverride !== undefined, {
    message: 'At least one updatable field (assignmentRole or permissionsOverride) is required',
  });

export const unassignProjectAssignmentSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
    unassignedAt: isoDateTimeSchema.optional(),
  })
  .strict();

export type ProjectAssignmentIdParams = z.infer<typeof projectAssignmentIdParamsSchema>;
export type ListProjectAssignmentsQueryDto = z.infer<typeof listProjectAssignmentsQuerySchema>;
export type ListMyProjectAssignmentsQueryDto = z.infer<typeof listMyProjectAssignmentsQuerySchema>;
export type CreateProjectAssignmentDto = z.infer<typeof createProjectAssignmentSchema>;
export type UpdateProjectAssignmentDto = z.infer<typeof updateProjectAssignmentSchema>;
export type UnassignProjectAssignmentDto = z.infer<typeof unassignProjectAssignmentSchema>;
