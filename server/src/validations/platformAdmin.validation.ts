import { z } from 'zod';

import { ACCOUNT_STATUSES } from '@/constants/enums.js';
import { validatePasswordStrength } from '@/utils/password.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { objectIdHexSchema } from '@/validations/common.validation.js';

export const PLATFORM_ADMIN_SORT_FIELDS = [
  'adminName',
  'normalizedEmail',
  'status',
  'lastLoginAt',
  'createdAt',
  'updatedAt',
] as const;

export const PLATFORM_ADMIN_MUTABLE_STATUSES = ['active', 'inactive', 'locked'] as const;

/**
 * Strict partial schema over the 8 canonical `PlatformAdminPermissions` flags.
 */
export const platformPermissionsPatchSchema = z
  .object({
    manageFirms: z.boolean().optional(),
    managePlatformAdmins: z.boolean().optional(),
    manageGlobalMasters: z.boolean().optional(),
    approveSharedChanges: z.boolean().optional(),
    mergeSharedRecords: z.boolean().optional(),
    viewPlatformHealth: z.boolean().optional(),
    viewOptInFinanceSummary: z.boolean().optional(),
    viewPlatformAudit: z.boolean().optional(),
  })
  .strict();

export const platformAdminIdParamsSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const listPlatformAdminsQuerySchema = createPaginationQuerySchema({
  allowedSortFields: PLATFORM_ADMIN_SORT_FIELDS,
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
})
  .extend({
    status: z.enum(ACCOUNT_STATUSES).optional(),
    search: z
      .preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().min(1).max(120).optional(),
      )
      .optional(),
  })
  .strict();

const strongPasswordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(128, 'Password is too long')
  .superRefine((password, ctx) => {
    const result = validatePasswordStrength(password);
    if (!result.valid) {
      for (const violation of result.violations) {
        ctx.addIssue({
          code: 'custom',
          message: violation,
        });
      }
    }
  });

export const createPlatformAdminSchema = z
  .object({
    adminName: z.string().trim().min(2, 'Admin name must be at least 2 characters').max(120),
    email: z.string().trim().min(3).max(254).email('Must be a valid email address'),
    password: strongPasswordSchema,
    platformPermissions: platformPermissionsPatchSchema.optional(),
    mfaEnabled: z.boolean().optional(),
  })
  .strict();

export const updatePlatformAdminSchema = z
  .object({
    adminName: z
      .string()
      .trim()
      .min(2, 'Admin name must be at least 2 characters')
      .max(120)
      .optional(),
    platformPermissions: platformPermissionsPatchSchema.optional(),
    mfaEnabled: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.adminName !== undefined ||
      data.platformPermissions !== undefined ||
      data.mfaEnabled !== undefined,
    { message: 'At least one updatable field is required' },
  );

export const changePlatformAdminStatusSchema = z
  .object({
    status: z.enum(PLATFORM_ADMIN_MUTABLE_STATUSES),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type PlatformAdminIdParams = z.infer<typeof platformAdminIdParamsSchema>;
export type ListPlatformAdminsQuery = z.infer<typeof listPlatformAdminsQuerySchema>;
export type CreatePlatformAdminDto = z.infer<typeof createPlatformAdminSchema>;
export type UpdatePlatformAdminDto = z.infer<typeof updatePlatformAdminSchema>;
export type ChangePlatformAdminStatusDto = z.infer<typeof changePlatformAdminStatusSchema>;
