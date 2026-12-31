import { z } from 'zod';

import { evaluatePasswordRequirements } from '@/features/auth/authSchemas';
import type { FirmUserType } from '@/store/authStore';

export const USER_STATUS_VALUES = ['invited', 'active', 'inactive', 'locked'] as const;
export type UserAccountStatus = (typeof USER_STATUS_VALUES)[number];

export const USER_TYPE_VALUES: readonly FirmUserType[] = ['firmAdmin', 'user', 'staff'] as const;

export const USER_SORT_OPTIONS = [
  { value: 'createdAt', label: 'Newest' },
  { value: 'fullName', label: 'Name (A–Z)' },
  { value: 'lastLoginAt', label: 'Last Login' },
  { value: 'status', label: 'Status' },
  { value: 'userType', label: 'Role' },
] as const;

export type UserSortField = (typeof USER_SORT_OPTIONS)[number]['value'];

const EMAIL_SCHEMA = z
  .string()
  .trim()
  .max(254, 'Email must be at most 254 characters.')
  .refine(
    (val) => val.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    'Enter a valid email address.',
  );

const MOBILE_SCHEMA = z
  .string()
  .trim()
  .max(24, 'Mobile must be at most 24 characters.')
  .refine(
    (val) => val.length === 0 || (val.length >= 10 && /^[+\d\s()-]+$/.test(val)),
    'Enter a valid mobile number (10–24 characters).',
  );

const FULL_NAME_SCHEMA = z
  .string()
  .trim()
  .min(2, 'Full Name must be at least 2 characters.')
  .max(120, 'Full Name must be at most 120 characters.');

function validateContactPresence(
  data: { email: string; mobile: string },
  ctx: z.RefinementCtx,
): void {
  if (data.email.trim().length === 0 && data.mobile.trim().length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['email'],
      message: 'Provide at least an email address or a mobile number.',
    });
  }
}

export const createUserFormSchema = z
  .object({
    fullName: FULL_NAME_SCHEMA,
    userType: z.enum(['firmAdmin', 'user', 'staff']),
    email: EMAIL_SCHEMA,
    mobile: MOBILE_SCHEMA,
    mode: z.enum(['invite', 'direct']),
    initialPassword: z.string(),
    mustResetPassword: z.boolean(),
  })
  .superRefine((data, ctx) => {
    validateContactPresence(data, ctx);
    if (data.mode === 'direct') {
      const checks = evaluatePasswordRequirements(data.initialPassword);
      const firstUnmet = checks.find((check) => !check.met);
      if (firstUnmet) {
        ctx.addIssue({
          code: 'custom',
          path: ['initialPassword'],
          message: `Temporary password requirement not met: ${firstUnmet.label}.`,
        });
      }
    }
  });

export type CreateUserFormInput = z.input<typeof createUserFormSchema>;
export type CreateUserFormValues = z.output<typeof createUserFormSchema>;

export const editUserProfileFormSchema = z
  .object({
    fullName: FULL_NAME_SCHEMA,
    email: EMAIL_SCHEMA,
    mobile: MOBILE_SCHEMA,
    userType: z.enum(['firmAdmin', 'user', 'staff']),
  })
  .superRefine(validateContactPresence);

export type EditUserProfileFormValues = z.infer<typeof editUserProfileFormSchema>;

export const selfProfileFormSchema = z
  .object({
    fullName: FULL_NAME_SCHEMA,
    email: EMAIL_SCHEMA,
    mobile: MOBILE_SCHEMA,
  })
  .superRefine(validateContactPresence);

export type SelfProfileFormValues = z.infer<typeof selfProfileFormSchema>;

export const userActionReasonFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters.')
    .max(500, 'Reason must be at most 500 characters.'),
});

export type UserActionReasonFormValues = z.infer<typeof userActionReasonFormSchema>;

export const optionalUserActionReasonFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(500, 'Reason must be at most 500 characters.')
    .refine(
      (val) => val.length === 0 || val.length >= 3,
      'Reason must be at least 3 characters when provided.',
    ),
});

export type OptionalUserActionReasonFormValues = z.infer<typeof optionalUserActionReasonFormSchema>;
