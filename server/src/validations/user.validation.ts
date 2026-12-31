import { z } from 'zod';

import { ACCOUNT_STATUSES, USER_TYPES } from '@/constants/enums.js';
import { USER_SORT_FIELDS } from '@/repositories/user.repository.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { objectIdHexSchema } from '@/validations/common.validation.js';

const USER_MODES = ['invite', 'direct'] as const;

const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'fullName must be at least 2 characters')
  .max(120, 'fullName must be at most 120 characters');

const emailSchema = z
  .string()
  .trim()
  .email('Invalid email address')
  .max(254, 'email must be at most 254 characters');

const mobileSchema = z
  .string()
  .trim()
  .min(10, 'mobile must be at least 10 characters')
  .max(24, 'mobile must be at most 24 characters');

const initialPasswordSchema = z
  .string()
  .min(10, 'initialPassword must be at least 10 characters')
  .max(128, 'initialPassword must be at most 128 characters');

function hasIdentifier(value: { email?: string | null; mobile?: string | null }): boolean {
  const hasEmail = typeof value.email === 'string' && value.email.trim().length > 0;
  const hasMobile = typeof value.mobile === 'string' && value.mobile.trim().length > 0;
  return hasEmail || hasMobile;
}

function validateCreateMode(
  data: {
    mode: 'invite' | 'direct';
    email?: string | null;
    mobile?: string | null;
    initialPassword?: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (!hasIdentifier(data)) {
    ctx.addIssue({
      code: 'custom',
      path: ['email'],
      message: 'At least one of email or mobile is required',
    });
  }
  if (data.mode === 'invite' && data.initialPassword !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['initialPassword'],
      message: 'initialPassword must not be supplied when mode is "invite"',
    });
  }
  if (data.mode === 'direct' && data.initialPassword === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['initialPassword'],
      message: 'initialPassword is required when mode is "direct"',
    });
  }
}

export const userIdParamsSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const listUsersQuerySchema = createPaginationQuerySchema({
  allowedSortFields: USER_SORT_FIELDS,
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
})
  .extend({
    status: z.enum(ACCOUNT_STATUSES).optional(),
    userType: z.enum(USER_TYPES).optional(),
    search: z
      .preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().min(1).max(120).optional(),
      )
      .optional(),
  })
  .strict();

export const createFirmUserSchema = z
  .object({
    fullName: fullNameSchema,
    userType: z.enum(USER_TYPES).default('user'),
    email: emailSchema.nullable().optional(),
    mobile: mobileSchema.nullable().optional(),
    mode: z.enum(USER_MODES).default('invite'),
    initialPassword: initialPasswordSchema.optional(),
    mustResetPassword: z.boolean().optional(),
    roleTemplateId: objectIdHexSchema.optional(),
  })
  .strict()
  .superRefine(validateCreateMode);

export const provisionFirmAdminSchema = z
  .object({
    fullName: fullNameSchema,
    email: emailSchema.nullable().optional(),
    mobile: mobileSchema.nullable().optional(),
    mode: z.enum(USER_MODES).default('invite'),
    initialPassword: initialPasswordSchema.optional(),
    mustResetPassword: z.boolean().optional(),
    roleTemplateId: objectIdHexSchema.optional(),
  })
  .strict()
  .superRefine(validateCreateMode);

export const updateFirmUserProfileSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    email: emailSchema.nullable().optional(),
    mobile: mobileSchema.nullable().optional(),
    userType: z.enum(USER_TYPES).optional(),
    roleTemplateId: objectIdHexSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.email !== undefined ||
      data.mobile !== undefined ||
      data.userType !== undefined ||
      data.roleTemplateId !== undefined,
    { message: 'At least one updatable field is required' },
  );

export const updateSelfProfileSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    email: emailSchema.nullable().optional(),
    mobile: mobileSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (data) => data.fullName !== undefined || data.email !== undefined || data.mobile !== undefined,
    { message: 'At least one updatable field is required' },
  );

export const userOptionalReasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const userRequiredReasonSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
  })
  .strict();

export type UserIdParams = z.infer<typeof userIdParamsSchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
export type CreateFirmUserDto = z.infer<typeof createFirmUserSchema>;
export type ProvisionFirmAdminDto = z.infer<typeof provisionFirmAdminSchema>;
export type UpdateFirmUserProfileDto = z.infer<typeof updateFirmUserProfileSchema>;
export type UpdateSelfProfileDto = z.infer<typeof updateSelfProfileSchema>;
export type UserOptionalReasonDto = z.infer<typeof userOptionalReasonSchema>;
export type UserRequiredReasonDto = z.infer<typeof userRequiredReasonSchema>;
