import { z } from 'zod';

import { USER_TYPES } from '@/constants/enums.js';
import { ROLE_TEMPLATE_SORT_FIELDS } from '@/repositories/roleTemplate.repository.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { objectIdHexSchema } from '@/validations/common.validation.js';
import {
  permissionMatrixSchema,
  permissionOverridesSchema,
} from '@/validations/permissionMatrix.validation.js';

const templateNameSchema = z
  .string()
  .trim()
  .min(2, 'name must be at least 2 characters')
  .max(100, 'name must be at most 100 characters');

const templateDescriptionSchema = z
  .string()
  .trim()
  .max(500, 'description must be at most 500 characters');

export const fieldVisibilityDefaultsSchema = z
  .object({
    canViewInternalSynopsis: z.boolean().optional(),
    canViewBillingTotals: z.boolean().optional(),
    canViewProjectProfitLoss: z.boolean().optional(),
    canViewCounselFees: z.boolean().optional(),
    canViewTaxAndBankDetails: z.boolean().optional(),
    canViewAuditDiffs: z.boolean().optional(),
  })
  .strict();

export const roleTemplateIdParamsSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const listRoleTemplatesQuerySchema = createPaginationQuerySchema({
  allowedSortFields: ROLE_TEMPLATE_SORT_FIELDS,
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
})
  .extend({
    isActive: z
      .preprocess((value) => {
        if (value === undefined || value === null || value === '') return undefined;
        if (typeof value === 'boolean') return value;
        if (typeof value === 'string') {
          const normalized = value.trim().toLowerCase();
          if (normalized === 'true' || normalized === '1') return true;
          if (normalized === 'false' || normalized === '0') return false;
        }
        return value;
      }, z.boolean().optional())
      .optional(),
    targetUserType: z.enum(USER_TYPES).optional(),
    search: z
      .preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().min(1).max(120).optional(),
      )
      .optional(),
  })
  .strict();

export const createRoleTemplateSchema = z
  .object({
    name: templateNameSchema,
    description: templateDescriptionSchema.optional(),
    targetUserType: z.enum(USER_TYPES).default('user'),
    permissions: permissionMatrixSchema,
    fieldVisibilityDefaults: fieldVisibilityDefaultsSchema.optional(),
  })
  .strict();

export const updateRoleTemplateSchema = z
  .object({
    name: templateNameSchema.optional(),
    description: templateDescriptionSchema.optional(),
    targetUserType: z.enum(USER_TYPES).optional(),
    permissions: permissionMatrixSchema.optional(),
    fieldVisibilityDefaults: fieldVisibilityDefaultsSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.targetUserType !== undefined ||
      data.permissions !== undefined ||
      data.fieldVisibilityDefaults !== undefined,
    { message: 'At least one updatable field is required' },
  );

export const roleTemplateOptionalReasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const roleTemplateRequiredReasonSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
  })
  .strict();

/**
 * Strictly enforces single-template assignment (`RBAC-001`) and sparse
 * per-user override updates (`RBAC-002`). Multi-template arrays (e.g.,
 * `roleTemplateIds`) are unconditionally rejected via `.strict()`.
 */
export const assignUserRolePermissionsSchema = z
  .object({
    roleTemplateId: objectIdHexSchema.optional(),
    permissionOverrides: permissionOverridesSchema.optional(),
    resetOverrides: z.boolean().optional(),
    fieldVisibility: fieldVisibilityDefaultsSchema.optional(),
    resetFieldVisibilityToTemplate: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.roleTemplateId !== undefined ||
      data.permissionOverrides !== undefined ||
      data.resetOverrides === true ||
      data.fieldVisibility !== undefined ||
      data.resetFieldVisibilityToTemplate === true,
    {
      message:
        'Provide roleTemplateId, permissionOverrides, resetOverrides: true, fieldVisibility, or resetFieldVisibilityToTemplate: true',
    },
  );

export type RoleTemplateIdParams = z.infer<typeof roleTemplateIdParamsSchema>;
export type ListRoleTemplatesQueryDto = z.infer<typeof listRoleTemplatesQuerySchema>;
export type CreateRoleTemplateDto = z.infer<typeof createRoleTemplateSchema>;
export type UpdateRoleTemplateDto = z.infer<typeof updateRoleTemplateSchema>;
export type RoleTemplateOptionalReasonDto = z.infer<typeof roleTemplateOptionalReasonSchema>;
export type RoleTemplateRequiredReasonDto = z.infer<typeof roleTemplateRequiredReasonSchema>;
export type AssignUserRolePermissionsDto = z.infer<typeof assignUserRolePermissionsSchema>;
